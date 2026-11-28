import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { clearInboxCatalogCache, DRAFTS, type DraftRow } from '@/lib/inbox/scan';
import { draftEdits } from '@/lib/inbox/draftEdits';
import { deductWooStock, restoreWooStock } from '@/lib/integrations/woocommerce';
import { dashboardCache } from '@/lib/cache';

const ALLOWED_STATUSES = new Set(['pending', 'skipped', 'confirmed', 'cancelled', 'trash']);

/**
 * PATCH — save edits to a pending draft, update Pathao parcel status / clear consignment,
 * or transition order status (including cancelled / trash with automatic WooCommerce stock sync).
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const { data: current, error: loadErr } = await supabaseAdmin.from(DRAFTS).select('*').eq('id', id).maybeSingle();
  if (loadErr) return NextResponse.json({ error: loadErr.message }, { status: 500 });
  if (!current) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });

  const existing = current as DraftRow;
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };

  // Draft field edits are allowed while still pending
  const edits = draftEdits(body);
  if (Object.keys(edits).length) {
    if (existing.status !== 'pending') {
      return NextResponse.json({ error: 'This order was already confirmed or changed — reload.' }, { status: 409 });
    }
    Object.assign(update, edits, { edited: true });
  }

  // Pathao parcel status or clear booking
  if (body.clearPathao === true) {
    update.pathao_consignment_id = null;
    update.pathao_status = null;
    update.pathao_delivery_fee = null;
    update.pathao_booked_at = null;
  } else if (typeof body.pathaoStatus === 'string') {
    const val = body.pathaoStatus.trim();
    update.pathao_status = (!val || val === 'Not Booked') && !existing.pathao_consignment_id ? null : (val || null);
  }

  // Status transitions & WooCommerce stock synchronization
  const targetStatus = typeof body.status === 'string' ? body.status : undefined;
  if (targetStatus !== undefined) {
    if (!ALLOWED_STATUSES.has(targetStatus)) {
      return NextResponse.json({ error: `Invalid status: ${targetStatus}` }, { status: 400 });
    }
    if (targetStatus !== existing.status) {
      update.status = targetStatus;

      // Leaving active confirmed state -> restore stock if it was deducted
      if (existing.stock_deducted && targetStatus !== 'confirmed') {
        try {
          await restoreWooStock(existing.items ?? []);
          clearInboxCatalogCache();
          update.stock_deducted = false;
        } catch (e) {
          return NextResponse.json(
            { error: e instanceof Error ? `Could not restore WooCommerce stock: ${e.message}` : 'Could not restore WooCommerce stock' },
            { status: 502 },
          );
        }
      }

      // Moving into confirmed state -> deduct stock if not currently deducted
      if (targetStatus === 'confirmed' && !existing.stock_deducted) {
        try {
          await deductWooStock(existing.items ?? []);
          clearInboxCatalogCache();
          update.stock_deducted = true;
          if (!existing.confirmed_at) update.confirmed_at = new Date().toISOString();
        } catch (e) {
          return NextResponse.json(
            { error: e instanceof Error ? `Could not deduct WooCommerce stock: ${e.message}` : 'Could not deduct WooCommerce stock' },
            { status: 502 },
          );
        }
      }
    }
  }

  const { data, error } = await supabaseAdmin.from(DRAFTS).update(update).eq('id', id).select().maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
  dashboardCache.clear();
  return NextResponse.json({ draft: data });
}
