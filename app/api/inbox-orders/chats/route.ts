import { NextRequest, NextResponse } from 'next/server';
import { inspectChats, recentChats, setChatDate } from '@/lib/inbox/scan';

export const maxDuration = 300;

const VALID_ID = /^[A-Za-z0-9_=-]{5,300}$/;

/** GET ?days=3 — fast list of recent chats with saved dates/drafts. */
export async function GET(req: NextRequest) {
  const days = Math.min(14, Math.max(1, Number(req.nextUrl.searchParams.get('days')) || 3));
  try {
    return NextResponse.json({ chats: await recentChats(days) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not read the inbox' }, { status: 500 });
  }
}

/**
 * POST { inspect: string[] } — read messages for a small batch of chats to extract order details.
 * POST { conversationId, date: "YYYY-MM-DD" | null } — put a chat's order on a date (null takes it off).
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    inspect?: unknown;
    conversationId?: string;
    date?: string | null;
  };

  if (Array.isArray(body.inspect)) {
    const ids = body.inspect.filter((id): id is string => typeof id === 'string' && VALID_ID.test(id)).slice(0, 20);
    try {
      return NextResponse.json({ inspected: await inspectChats(ids) });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not inspect chats' }, { status: 500 });
    }
  }

  if (!body.conversationId || !VALID_ID.test(body.conversationId)) return NextResponse.json({ error: 'Which chat?' }, { status: 400 });
  if (body.date !== null && !(typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date))) {
    return NextResponse.json({ error: 'Pick a date' }, { status: 400 });
  }
  try {
    return NextResponse.json(await setChatDate(body.conversationId, body.date ?? null, req.headers.get('x-auth-user')));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not set the date' }, { status: 500 });
  }
}
