import { NextRequest, NextResponse } from 'next/server';
import { getWebsiteProductSales, getWebsiteProductViews } from '@/lib/integrations/website';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const DAYS = new Set([7, 14, 30, 90]);
const TTL = 5 * 60_000;
const cache = new Map<string, { at: number; body: any }>();

const dhakaDate = (offsetDays = 0) => new Date(Date.now() + 6 * 3600_000 - offsetDays * 86_400_000).toISOString().slice(0, 10);

/**
 * Per product over the last N days: page views and website orders, for ranking the shop,
 * plus all-time views. The website began counting views on `views.since`; until that covers
 * the whole period (`views.covered`), orders ÷ views would be too high, so it isn't shown.
 */
export async function GET(req: NextRequest) {
  const days = Number(req.nextUrl.searchParams.get('days')) || 30;
  if (!DAYS.has(days)) return NextResponse.json({ error: 'days must be 7, 14, 30 or 90' }, { status: 400 });
  const fresh = req.nextUrl.searchParams.get('refresh') === '1';
  const key = String(days);
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL) return NextResponse.json(hit.body);

  const from = dhakaDate(days - 1);
  const to = dhakaDate();
  const [salesRes, viewsRes] = await Promise.allSettled([getWebsiteProductSales(from), getWebsiteProductViews(days)]);
  if (salesRes.status === 'rejected') {
    const e = salesRes.reason;
    return NextResponse.json({ error: `Could not load orders: ${e instanceof Error ? e.message : e}` }, { status: 502 });
  }
  const sales = salesRes.value.byProduct;
  const views = viewsRes.status === 'fulfilled' ? viewsRes.value : null;

  const products = [...new Set([...sales.keys(), ...(views?.byProduct.keys() ?? [])])].map(id => ({
    id,
    views: views?.byProduct.get(id)?.views ?? 0,
    totalViews: views?.byProduct.get(id)?.total ?? 0,
    orders: sales.get(id)?.orders ?? 0,
    units: sales.get(id)?.units ?? 0,
    revenue: Math.round(sales.get(id)?.revenue ?? 0),
  }));

  const body = {
    days, from, to, fetchedAt: new Date().toISOString(), orders: salesRes.value.orders,
    views: {
      ok: !!views,
      since: views?.since ?? null,
      covered: !!views?.since && views.since < from,
      error: viewsRes.status === 'rejected' ? String(viewsRes.reason?.message ?? viewsRes.reason) : null,
    },
    products,
  };
  // A failed views lookup is retried on the next load.
  if (views) cache.set(key, { at: Date.now(), body });
  return NextResponse.json(body);
}
