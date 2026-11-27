import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { DRAFTS, loadInboxCatalog, type DraftRow } from '@/lib/inbox/scan';
import { draftEdits, draftProblems } from '@/lib/inbox/draftEdits';
import { createInboxWooOrder } from '@/lib/integrations/woocommerce';
import { dashboardCache } from '@/lib/cache';

// The store's checkout delivery methods, so inbox orders look the same in reports
function shippingLine(charge: number) {
  if (charge === 80) return { title: 'Inside Dhaka', total: 80, methodId: 'flat_rate', instanceId: '2' };
  if (charge === 130) return { title: 'Outside Dhaka', total: 130, methodId: 'flat_rate', instanceId: '3' };
  return { title: 'Delivery', total: charge, methodId: 'flat_rate' };
}

/**
 * POST { ...edits, allowDuplicate? } — save the final edits and place the order
 * on the website. The only route that creates a WooCommerce order from a draft.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const { data: current, error: loadErr } = await supabaseAdmin.from(DRAFTS).select('*').eq('id', id).maybeSingle();
  if (loadErr) return NextResponse.json({ error: loadErr.message }, { status: 500 });
  if (!current) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
  if (current.status !== 'pending') {
    return NextResponse.json({ error: current.status === 'confirmed' ? `Already placed as order #${current.woo_order_id}.` : 'This draft is not pending.' }, { status: 409 });
  }

  const edits = draftEdits(body);
  const draft = { ...(current as DraftRow), ...edits } as DraftRow;
  const catalog = await loadInboxCatalog().catch(() => []);
  const problem = draftProblems(draft, (pid) => (catalog.find((p) => p.id === pid)?.variations.length ?? 0) > 0);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  if (draft.duplicate_of?.length && body.allowDuplicate !== true) {
    return NextResponse.json({ error: 'duplicate', duplicates: draft.duplicate_of }, { status: 409 });
  }

  // Claim the draft so a second click (or a second person) can't place it twice
  const { data: claimed, error: claimErr } = await supabaseAdmin.from(DRAFTS)
    .update({ ...edits, ...(Object.keys(edits).length ? { edited: true } : {}), status: 'confirming', updated_at: new Date().toISOString() })
    .eq('id', id).eq('status', 'pending').select('id').maybeSingle();
  if (claimErr) return NextResponse.json({ error: claimErr.message }, { status: 500 });
  if (!claimed) return NextResponse.json({ error: 'Someone else is placing this order — reload.' }, { status: 409 });

  let order;
  try {
    order = await createInboxWooOrder(
      {
        name: draft.name ?? '',
        phone: draft.phone ?? '',
        address: draft.address ?? '',
        city: draft.city ?? undefined,
        product: '',
        price: 0,
        items: draft.items.map((i) => ({ product: i.product, productId: i.productId, variationId: i.variationId, qty: i.qty, price: i.price })),
        deliveryCharge: Number(draft.delivery_charge),
      },
      {
        email: draft.email || undefined,
        shippingLine: shippingLine(Number(draft.delivery_charge)),
        meta: [
          { key: '_threadops_fb_conversation', value: draft.conversation_id },
          { key: '_threadops_inbox_draft', value: draft.id },
        ],
      },
    );
  } catch (e) {
    // Nothing was placed: hand the draft back
    await supabaseAdmin.from(DRAFTS).update({ status: 'pending' }).eq('id', id).eq('status', 'confirming');
    return NextResponse.json({ error: e instanceof Error ? e.message : 'The website refused the order' }, { status: 502 });
  }

  const { data: done, error: doneErr } = await supabaseAdmin.from(DRAFTS).update({
    status: 'confirmed',
    woo_order_id: order.wooId,
    confirmed_by: req.headers.get('x-auth-user'),
    confirmed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('id', id).select().maybeSingle();
  dashboardCache.clear();
  if (doneErr) {
    // The order exists; the draft stays "confirming" so it can't be placed again
    return NextResponse.json({ error: `Order #${order.wooId} was placed, but saving that here failed: ${doneErr.message}` }, { status: 500 });
  }
  return NextResponse.json({ draft: done, order });
}
