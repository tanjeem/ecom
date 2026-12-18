import { NextRequest, NextResponse } from 'next/server';
import { dashboardCache } from '@/lib/cache';
import { addWebsiteOrderNote, getWebsiteOrderForPricing, putWebsiteOrderPrices } from '@/lib/integrations/website';
import { getPathaoBookedAmount } from '@/lib/integrations/pathao';
import { expectedTotal, priceNote, pricePayload, priceProblems, pricingView, STALE_ITEM, type PriceChange, type WebsitePricingOrder } from '@/lib/orders/priceEdit';

export const dynamic = 'force-dynamic';

const idOf = async (params: Promise<{ id: string }>) => Number((await params).id.replace(/^#/, ''));
const metaOf = (o: WebsitePricingOrder, key: string) => String(o.meta_data.find(m => m.key === key)?.value ?? '');
// Once Pathao has the parcel's fate, its collect amount no longer matters
const SETTLED = /delivered|return|cancel|paid/i;

/** What Pathao will collect for this order's parcel, if it's booked and still open. */
async function pathaoInfo(o: WebsitePricingOrder) {
  const consignment = metaOf(o, 'ptc_consignment_id') || metaOf(o, 'pathao_consignment_id');
  if (!consignment) return null;
  const status = metaOf(o, 'ptc_status') || metaOf(o, 'pathao_status');
  const amount = SETTLED.test(status) ? null : await getPathaoBookedAmount(consignment);
  return { consignment, status, amount };
}

/** The order's prices, fresh from the website, for the price editor. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await idOf(params);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Invalid order ID' }, { status: 400 });
  try {
    const o = await getWebsiteOrderForPricing(id);
    return NextResponse.json({ ...pricingView(o), status: o.status, pathao: await pathaoInfo(o) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not load the order' }, { status: 502 });
  }
}

/**
 * Change items (price, quantity, remove, add), delivery charge and discount. Refuses if the order's total
 * changed since the editor opened (`totalWas`), and checks the website arrives at
 * the expected total. Leaves a private note with what changed and who changed it.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await idOf(params);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Invalid order ID' }, { status: 400 });
  let body: PriceChange & { totalWas?: number };
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid request body' }, { status: 400 }); }
  const change: PriceChange = {
    items: Array.isArray(body.items)
      ? body.items.map(i => ({ id: Number(i.id), unitPrice: Number(i.unitPrice), ...(i.quantity != null ? { quantity: Number(i.quantity) } : {}) }))
      : [],
    added: Array.isArray(body.added)
      ? body.added.map(a => ({
          productId: Number(a.productId),
          ...(a.variationId != null ? { variationId: Number(a.variationId) } : {}),
          name: String(a.name ?? '').slice(0, 200),
          quantity: Number(a.quantity),
          unitPrice: Number(a.unitPrice),
        }))
      : [],
    delivery: Number(body.delivery),
    discount: Number(body.discount ?? 0),
  };

  try {
    const o = await getWebsiteOrderForPricing(id);
    const view = pricingView(o);
    if (view.blocked) return NextResponse.json({ error: view.blocked }, { status: 409 });
    if (body.totalWas != null && Number(body.totalWas) !== view.total) {
      return NextResponse.json({ error: `This order's total changed to ৳${view.total.toLocaleString('en-IN')} since you opened it. Close and open it again.` }, { status: 409 });
    }
    const problems = priceProblems(o, change);
    if (problems.length) return NextResponse.json({ error: problems[0], stale: problems[0] === STALE_ITEM }, { status: problems[0] === STALE_ITEM ? 409 : 400 });

    const payload = pricePayload(o, change);
    if (!payload) return NextResponse.json({ unchanged: true, total: view.total });
    const want = expectedTotal(o, change);
    const saved = await putWebsiteOrderPrices(id, payload);
    const got = Number(saved.total);
    dashboardCache.clear();

    let noted = true;
    try { await addWebsiteOrderNote(id, priceNote(o, change, req.headers.get('x-auth-user'))); } catch { noted = false; }

    if (Math.abs(got - want) > 0.01) {
      return NextResponse.json({ error: `The website saved a total of ৳${got.toLocaleString('en-IN')} instead of ৳${want.toLocaleString('en-IN')}. Check the order in the website admin.` }, { status: 502 });
    }
    return NextResponse.json({ total: got, totalWas: view.total, noted, pathao: await pathaoInfo(saved) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not change the order' }, { status: 502 });
  }
}
