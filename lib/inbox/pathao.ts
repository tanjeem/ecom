import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { createPathaoOrder } from '@/lib/integrations/pathao';
import { pathaoLabel } from '@/lib/orders/pathaoStatus';
import type { CommerceOrder } from '@/lib/types/commerce';
import { DRAFTS, type DraftRow } from './scan';

export function inboxOrderNumber(id: string): string {
  return `IBX-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

function toCommerceOrder(draft: DraftRow): CommerceOrder {
  const items = Array.isArray(draft.items) ? draft.items : [];
  const itemsTotal = items.reduce((s, i) => s + Number(i.price || 0) * Number(i.qty || 1), 0);
  const delivery = Number(draft.delivery_charge || 0);
  const total = itemsTotal + delivery;
  const orderNumber = draft.order_number || inboxOrderNumber(draft.id);

  return {
    id: orderNumber,
    wooId: 0, // ensures Pathao receives merchant_order_id = "IBX-..." instead of a numeric Woo ID
    dateCreated: draft.order_date,
    customer: (draft.name || '').trim(),
    phone: (draft.phone || '').trim(),
    address: (draft.address || '').trim(),
    city: (draft.city || '').trim(),
    items: items.map((i) => `${i.product}${Number(i.qty) > 1 ? ` ×${i.qty}` : ''}`).filter(Boolean).join(', '),
    payment: 'COD',
    courier: 'Pathao',
    margin: '',
    total: total,
    payable: total,
    deliveryFee: delivery || undefined,
    status: 'packed',
    pathaoStatus: 'Ready',
    pathaoConsignment: '',
    source: 'Inbox',
    notes: '',
  };
}

export type PathaoBookResult = {
  succeeded: { id: string; orderNumber: string; consignmentId: string; status: string; deliveryFee: number }[];
  failed: { id: string; error: string }[];
  drafts: DraftRow[];
};

/** Book one or more confirmed inbox orders with Pathao and store their consignment details. */
export async function bookInboxDraftsToPathao(ids: string[], storeId?: number): Promise<PathaoBookResult> {
  const unique = [...new Set(ids)].slice(0, 50);
  if (!unique.length) return { succeeded: [], failed: [], drafts: [] };

  const { data, error } = await supabaseAdmin.from(DRAFTS).select('*').in('id', unique);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as DraftRow[];
  const byId = new Map(rows.map((r) => [r.id, r]));

  const succeeded: PathaoBookResult['succeeded'] = [];
  const failed: PathaoBookResult['failed'] = [];
  const updatedDrafts: DraftRow[] = [];

  for (const id of unique) {
    const draft = byId.get(id);
    if (!draft) { failed.push({ id, error: 'Order not found' }); continue; }
    if (draft.status !== 'confirmed') { failed.push({ id, error: 'Confirm the order first' }); continue; }
    if (draft.pathao_consignment_id) { failed.push({ id, error: `Already booked (${draft.pathao_consignment_id})` }); continue; }

    try {
      const order = toCommerceOrder(draft);
      const booked = await createPathaoOrder(order, storeId);
      const label = pathaoLabel(booked.status) || booked.status;
      const now = new Date().toISOString();
      const { data: saved, error: saveErr } = await supabaseAdmin.from(DRAFTS)
        .update({
          order_number: order.id,
          pathao_consignment_id: booked.consignmentId,
          pathao_status: label,
          pathao_delivery_fee: booked.deliveryFee,
          pathao_booked_at: now,
          updated_at: now,
        })
        .eq('id', id)
        .select()
        .maybeSingle();

      if (saveErr) throw new Error(saveErr.message);
      if (saved) updatedDrafts.push(saved as DraftRow);
      succeeded.push({
        id,
        orderNumber: order.id,
        consignmentId: booked.consignmentId,
        status: label,
        deliveryFee: booked.deliveryFee,
      });
    } catch (e) {
      failed.push({ id, error: e instanceof Error ? e.message : 'Pathao booking failed' });
    }
  }

  return { succeeded, failed, drafts: updatedDrafts };
}
