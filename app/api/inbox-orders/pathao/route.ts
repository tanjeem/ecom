import { NextRequest, NextResponse } from 'next/server';
import { bookInboxDraftsToPathao, refreshInboxPathaoStatuses } from '@/lib/inbox/pathao';
import { dashboardCache } from '@/lib/cache';

/** GET — refresh live Pathao tracking statuses for active confirmed inbox orders. */
export async function GET() {
  try {
    return NextResponse.json(await refreshInboxPathaoStatuses());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not refresh Pathao statuses' }, { status: 500 });
  }
}

/** POST { ids: string[], storeId?: number } — book confirmed inbox orders with Pathao. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { ids?: unknown; storeId?: unknown };
  const ids = Array.isArray(body.ids)
    ? body.ids.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))
    : [];
  if (!ids.length) return NextResponse.json({ error: 'Pick at least one confirmed order' }, { status: 400 });

  const storeId = typeof body.storeId === 'number' && body.storeId > 0 ? body.storeId : undefined;
  try {
    const res = await bookInboxDraftsToPathao(ids, storeId);
    if (res.succeeded.length === 0) {
      return NextResponse.json({ error: res.failed[0]?.error ?? 'Pathao booking failed', ...res }, { status: 400 });
    }
    dashboardCache.clear();
    return NextResponse.json(res, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Pathao booking failed' }, { status: 500 });
  }
}
