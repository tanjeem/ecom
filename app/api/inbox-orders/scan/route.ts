import { NextRequest, NextResponse } from 'next/server';
import { scanInboxDay } from '@/lib/inbox/scan';
import { hasMessengerAccess } from '@/lib/integrations/messenger';

export const maxDuration = 300;

/** POST { date: "YYYY-MM-DD" } — read the Facebook inbox and refresh that day's pending drafts. */
export async function POST(req: NextRequest) {
  const { date } = (await req.json().catch(() => ({}))) as { date?: string };
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: 'Pick a date' }, { status: 400 });
  if (!hasMessengerAccess()) return NextResponse.json({ error: 'Facebook is not connected' }, { status: 503 });
  try {
    return NextResponse.json(await scanInboxDay(date));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not read the inbox' }, { status: 500 });
  }
}
