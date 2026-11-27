import { NextRequest, NextResponse } from 'next/server';
import { labelEventsFrom, saveLabelEvents, validSignature } from '@/lib/inbox/labels';

// Facebook Page webhook. Public (see proxy.ts): Facebook proves itself with
// the verify token (setup) and the app-secret signature (every delivery).

/** Facebook's one-time check when the callback URL is saved in the app dashboard. */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const token = process.env.META_WEBHOOK_VERIFY_TOKEN;
  if (sp.get('hub.mode') === 'subscribe' && token && sp.get('hub.verify_token') === token) {
    return new NextResponse(sp.get('hub.challenge') ?? '', { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }
  return NextResponse.json({ error: 'Verification failed' }, { status: 403 });
}

/** Label added to / removed from a chat in the Business Suite inbox. */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!validSignature(raw, req.headers.get('x-hub-signature-256'))) {
    return NextResponse.json({ error: 'Bad signature' }, { status: 401 });
  }
  try {
    const events = labelEventsFrom(JSON.parse(raw));
    await saveLabelEvents(events);
    return NextResponse.json({ saved: events.length });
  } catch (e) {
    console.error('facebook webhook:', e);
    // 500 makes Facebook retry the delivery later
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
}
