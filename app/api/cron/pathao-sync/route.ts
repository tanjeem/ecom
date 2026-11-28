import { NextResponse } from 'next/server';
import { rememberSyncReport, syncOrdersWithPathao } from '@/lib/orders/pathaoSync';
import { refreshInboxPathaoStatuses } from '@/lib/inbox/pathao';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Daily Pathao → WooCommerce & Inbox order sync (Vercel cron, see vercel.json). */
export async function GET() {
  try {
    const [r, inbox] = await Promise.all([
      syncOrdersWithPathao(),
      refreshInboxPathaoStatuses().catch(() => null),
    ]);
    rememberSyncReport(r);
    return NextResponse.json({
      ok: true,
      checked: r.checked,
      ...r.summary,
      inboxUpdated: inbox?.updated ?? 0,
      inboxMatched: inbox?.matched ?? 0,
      failed: r.applied?.failed.length ?? 0,
      ranAt: r.ranAt,
    });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e.message }, { status: 500 });
  }
}
