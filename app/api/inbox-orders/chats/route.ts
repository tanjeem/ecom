import { NextRequest, NextResponse } from 'next/server';
import { recentChats, setChatDate } from '@/lib/inbox/scan';

export const maxDuration = 300;

/** GET ?days=3 — recent chats with what the reader found and the date each is on. */
export async function GET(req: NextRequest) {
  const days = Math.min(14, Math.max(1, Number(req.nextUrl.searchParams.get('days')) || 3));
  try {
    return NextResponse.json({ chats: await recentChats(days) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not read the inbox' }, { status: 500 });
  }
}

/** POST { conversationId, date: "YYYY-MM-DD" | null } — put a chat's order on a date (null takes it off). */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { conversationId?: string; date?: string | null };
  if (!body.conversationId || !/^t_\d+$/.test(body.conversationId)) return NextResponse.json({ error: 'Which chat?' }, { status: 400 });
  if (body.date !== null && !(typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date))) {
    return NextResponse.json({ error: 'Pick a date' }, { status: 400 });
  }
  try {
    return NextResponse.json(await setChatDate(body.conversationId, body.date ?? null, req.headers.get('x-auth-user')));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not set the date' }, { status: 500 });
  }
}
