import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { SESSION_COOKIE, verifySession } from '@/lib/auth';
import { parseLabelDate } from '@/lib/inbox/extract';
import { syncListedChats, type ListedChat } from '@/lib/inbox/labelSync';

export const maxDuration = 300;

// Called by the ThreadOps Chrome add-on from Business Suite.
// Public in proxy.ts; accepts either INBOX_SYNC_KEY (Bearer token) or an active
// website session cookie (non-viewer).
async function authorisedUser(req: NextRequest): Promise<string | null> {
  const key = process.env.INBOX_SYNC_KEY;
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (key && given) {
    const a = Buffer.from(key), b = Buffer.from(given);
    if (a.length === b.length && timingSafeEqual(a, b)) return 'Chrome add-on';
  }
  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (session && session.role !== 'viewer') return `${session.user} (Chrome add-on)`;
  return null;
}

const isYmd = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

function resolveDay(date: unknown, labelName: unknown): string | null {
  if (isYmd(date)) return date;
  if (typeof labelName === 'string' && labelName.trim()) {
    return parseLabelDate(labelName.trim(), new Date().toISOString());
  }
  return null;
}

/** GET — lets the Chrome add-on verify the Server URL & Sync Key. */
export async function GET(req: NextRequest) {
  const user = await authorisedUser(req);
  if (!user) return NextResponse.json({ error: 'Wrong or missing add-on key' }, { status: 401 });
  return NextResponse.json({ ok: true, user });
}

type IncomingChat = Partial<ListedChat> & { labelName?: string | null };

/** POST { date?, labelName?, chats: IncomingChat[], dryRun?, force? } */
export async function POST(req: NextRequest) {
  const user = await authorisedUser(req);
  if (!user) return NextResponse.json({ error: 'Wrong or missing add-on key' }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as {
    date?: string;
    labelName?: string;
    chats?: IncomingChat[];
    dryRun?: boolean;
    force?: boolean;
  };

  const defaultDay = resolveDay(body.date, body.labelName);
  const rawChats = Array.isArray(body.chats) ? body.chats.slice(0, 300) : [];
  const chats: ListedChat[] = rawChats.map((c) => {
    const rowDay = resolveDay(c?.date, c?.labelName);
    return {
      platform: (['messenger', 'instagram'].includes(String(c?.platform)) ? c!.platform : 'unknown') as ListedChat['platform'],
      name: String(c?.name ?? '').slice(0, 200),
      snippet: String(c?.snippet ?? '').slice(0, 500),
      time: Number(c?.time) > 0 ? Number(c!.time) : null,
      threadId: typeof c?.threadId === 'string' && /^\d{5,60}$/.test(c.threadId) ? c.threadId : null,
      date: rowDay,
    };
  }).filter((c) => c.name && (c.date || defaultDay));

  if (!chats.length) {
    return NextResponse.json({ error: defaultDay ? 'No chats in the list' : 'Pick a date or label' }, { status: 400 });
  }

  try {
    return NextResponse.json(await syncListedChats(defaultDay, chats, user, { dryRun: body.dryRun === true, force: body.force === true }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not sync' }, { status: 500 });
  }
}
