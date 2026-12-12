import { NextRequest, NextResponse } from 'next/server';
import { getWebsiteProductSales } from '@/lib/integrations/website';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const DAYS = new Set([7, 14, 30, 90]);
const TTL = 15 * 60_000;
const cache = new Map<string, { at: number; body: any }>();

const dhakaDate = (offsetDays = 0) => new Date(Date.now() + 6 * 3600_000 - offsetDays * 86_400_000).toISOString().slice(0, 10);

/**
 * Per product over the last N days: website orders, for ranking the shop.
 * Page views came from Jetpack on the old WordPress site; the new website has
 * no views source yet, so `views` is always reported as not connected.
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
  let salesRes: Awaited<ReturnType<typeof getWebsiteProductSales>>;
  try {
    salesRes = await getWebsiteProductSales(from);
  } catch (e) {
    return NextResponse.json({ error: `Could not load orders: ${e instanceof Error ? e.message : e}` }, { status: 502 });
  }
  const sales = salesRes.byProduct;

  const products = [...sales.keys()].map(id => ({
    id,
    views: 0,
    orders: sales.get(id)?.orders ?? 0,
    units: sales.get(id)?.units ?? 0,
    revenue: Math.round(sales.get(id)?.revenue ?? 0),
  }));

  const body = {
    days, from, to, fetchedAt: new Date().toISOString(), orders: salesRes.orders,
    views: { ok: false, connected: false, error: null },
    products,
  };
  cache.set(key, { at: Date.now(), body });
  return NextResponse.json(body);
}
