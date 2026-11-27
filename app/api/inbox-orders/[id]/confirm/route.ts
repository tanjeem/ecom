import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { clearInboxCatalogCache, DRAFTS, loadInboxCatalog, type DraftRow } from '@/lib/inbox/scan';
import { draftEdits, draftProblems } from '@/lib/inbox/draftEdits';
import { bookInboxDraftsToPathao, inboxOrderNumber } from '@/lib/inbox/pathao';
import { deductWooStock } from '@/lib/integrations/woocommerce';
import { dashboardCache } from '@/lib/cache';

/**
 * POST { ...edits, allowDuplicate?, sendToPathao?, storeId? }
 * Confirms an inbox order without creating a WooCommerce order (so website
 * orders & ad ROAS metrics stay separate), deducts stock from WooCommerce,
 * and optionally books the parcel straight to Pathao.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const { data: current, error: loadErr } = await supabaseAdmin.from(DRAFTS).select('*').eq('id', id).maybeSingle();
  if (loadErr) return NextResponse.json({ error: loadErr.message }, { status: 500 });
  if (!current) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
  if (current.status !== 'pending') {
    const ref = current.order_number || (current.woo_order_id ? `#${current.woo_order_id}` : '');
    return NextResponse.json(
      { error: current.status === 'confirmed' ? `Already confirmed${ref ? ` (${ref})` : ''}.` : 'This draft is not pending.' },
      { status: 409 },
    );
  }

  const edits = draftEdits(body);
  const draft = { ...(current as DraftRow), ...edits } as DraftRow;
  const catalog = await loadInboxCatalog().catch(() => []);
  const problem = draftProblems(draft, (pid) => (catalog.find((p) => p.id === pid)?.variations.length ?? 0) > 0);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  if (draft.duplicate_of?.length && body.allowDuplicate !== true) {
    return NextResponse.json({ error: 'duplicate', duplicates: draft.duplicate_of }, { status: 409 });
  }

  // Claim the draft so a double-click or a second reviewer can't deduct stock twice
  const { data: claimed, error: claimErr } = await supabaseAdmin.from(DRAFTS)
    .update({ ...edits, ...(Object.keys(edits).length ? { edited: true } : {}), status: 'confirming', updated_at: new Date().toISOString() })
    .eq('id', id).eq('status', 'pending').select('id').maybeSingle();
  if (claimErr) return NextResponse.json({ error: claimErr.message }, { status: 500 });
  if (!claimed) return NextResponse.json({ error: 'Someone else is confirming this order — reload.' }, { status: 409 });

  try {
    await deductWooStock(draft.items);
    clearInboxCatalogCache();
  } catch (e) {
    await supabaseAdmin.from(DRAFTS).update({ status: 'pending' }).eq('id', id).eq('status', 'confirming');
    return NextResponse.json(
      { error: e instanceof Error ? `Could not update WooCommerce stock: ${e.message}` : 'Could not update WooCommerce stock' },
      { status: 502 },
    );
  }

  const now = new Date().toISOString();
  const orderNumber = draft.order_number || inboxOrderNumber(id);
  const { data: done, error: doneErr } = await supabaseAdmin.from(DRAFTS).update({
    status: 'confirmed',
    woo_order_id: null,
    order_number: orderNumber,
    stock_deducted: true,
    confirmed_by: req.headers.get('x-auth-user'),
    confirmed_at: now,
    updated_at: now,
  }).eq('id', id).select().maybeSingle();
  dashboardCache.clear();

  if (doneErr || !done) {
    return NextResponse.json({ error: `Stock was deducted, but saving confirmation failed: ${doneErr?.message ?? 'unknown error'}` }, { status: 500 });
  }

  let finalDraft = done as DraftRow;
  let pathaoError: string | null = null;
  if (body.sendToPathao === true) {
    const storeId = typeof body.storeId === 'number' && body.storeId > 0 ? body.storeId : undefined;
    const booked = await bookInboxDraftsToPathao([id], storeId).catch((e) => ({
      succeeded: [],
      failed: [{ id, error: e instanceof Error ? e.message : 'Pathao booking failed' }],
      drafts: [],
    }));
    if (booked.drafts[0]) finalDraft = booked.drafts[0];
    if (booked.failed[0]) pathaoError = booked.failed[0].error;
  }

  return NextResponse.json({ draft: finalDraft, pathaoError });
}
