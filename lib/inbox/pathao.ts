import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { createPathaoOrder, getPathaoConsignmentInfo, getPathaoPortalOrders, type PathaoPortalOrder } from '@/lib/integrations/pathao';
import { pathaoLabel } from '@/lib/orders/pathaoStatus';
import { dashboardCache } from '@/lib/cache';
import type { CommerceOrder } from '@/lib/types/commerce';
import { draftCodTotal } from './draftEdits';
import { findPortalMatchForDraft, shiftIsoDay } from './portalMatch';
import { DRAFTS, type DraftRow } from './scan';

export function inboxOrderNumber(id: string): string {
  return `IBX-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

function toCommerceOrder(draft: DraftRow): CommerceOrder {
  const items = Array.isArray(draft.items) ? draft.items : [];
  const delivery = Number(draft.delivery_charge || 0);
  const total = draftCodTotal(draft);
  const orderNumber = draft.order_number || inboxOrderNumber(draft.id);

  return {
    id: orderNumber,
    websiteId: 0, // ensures Pathao receives merchant_order_id = "IBX-..." instead of a numeric Website ID
    dateCreated: draft.order_date,
    customer: (draft.name || '').trim(),
    phone: (draft.phone || '').trim(),
    address: (draft.address || '').trim(),
    city: (draft.city || '').trim(),
    items: items.map((i) => `${i.product}${Number(i.qty) > 1 ? ` ×${i.qty}` : ''}`).filter(Boolean).join(', '),
    payment: 'COD',
    courier: 'Pathao',
    margin: '',
    total,
    payable: total,
    deliveryFee: delivery || undefined,
    status: 'packed',
    pathaoStatus: 'Ready',
    pathaoConsignment: '',
    source: draft.order_type === 'exchange' ? 'Inbox Exchange' : 'Inbox',
    notes: draft.order_type === 'exchange' ? 'Exchange parcel' : 'Inbox order',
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

const TERMINAL = new Set(['Delivered', 'Returned', 'Paid Return', 'Pickup Cancelled']);

export { findPortalMatchForDraft };

/**
 * Pull fresh Pathao statuses for confirmed inbox orders AND auto-attach parcels that
 * were created directly on the Pathao Portal (e.g. manual bookings or exchange orders).
 */
export async function refreshInboxPathaoStatuses(): Promise<{ checked: number; updated: number; matched: number; drafts: DraftRow[] }> {
  const { data, error } = await supabaseAdmin.from(DRAFTS)
    .select('*')
    .in('status', ['confirmed', 'cancelled', 'trash'])
    .order('confirmed_at', { ascending: false, nullsFirst: false })
    .limit(400);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as DraftRow[];
  const claimed = new Set(rows.map((r) => r.pathao_consignment_id).filter((x): x is string => Boolean(x)));
  const confirmed = rows.filter((r) => r.status === 'confirmed');
  const unbooked = confirmed.filter((r) => !r.pathao_consignment_id);
  const activeBooked = confirmed.filter((r) => r.pathao_consignment_id && !TERMINAL.has(r.pathao_status || ''));

  const updatedById = new Map<string, DraftRow>();
  let matched = 0;

  // Fetch recent Pathao portal orders once when needed for unbooked matching or active status checks
  let portalByConsignment = new Map<string, PathaoPortalOrder>();
  let portalParcels: PathaoPortalOrder[] = [];
  if (unbooked.length || activeBooked.length) {
    try {
      const dates = unbooked.map((d) => d.order_date).filter(Boolean).sort();
      const earliest = dates[0] ? shiftIsoDay(dates[0], -1) : shiftIsoDay(new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10), -14);
      const minWindow = shiftIsoDay(new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10), -30);
      const fromDate = earliest < minWindow ? minWindow : earliest;
      const toDate = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
      portalParcels = await getPathaoPortalOrders(fromDate, toDate);
      portalByConsignment = new Map(portalParcels.map((p) => [p.order_consignment_id, p]));
    } catch {
      // Fall back to direct per-consignment checks if portal list fails
    }
  }

  // 1. Attach manually booked / exchange parcels to unbooked confirmed inbox orders
  if (unbooked.length && portalParcels.length) {
    for (const d of unbooked) {
      const hit = findPortalMatchForDraft(d, portalParcels, claimed);
      if (!hit) continue;
      claimed.add(hit.order_consignment_id);
      const label = pathaoLabel(hit.order_status || 'Pickup Requested') || hit.order_status || 'Booked';
      const now = new Date().toISOString();
      const { data: saved } = await supabaseAdmin.from(DRAFTS)
        .update({
          pathao_consignment_id: hit.order_consignment_id,
          pathao_status: label,
          pathao_delivery_fee: hit.delivery_fee || null,
          pathao_booked_at: hit.order_created_at ? hit.order_created_at.replace(' ', 'T') : now,
          updated_at: now,
        })
        .eq('id', d.id)
        .is('pathao_consignment_id', null)
        .select()
        .maybeSingle();
      if (saved) {
        matched++;
        updatedById.set(d.id, saved as DraftRow);
      }
    }
  }

  // 2. Refresh active booked parcels using portal snapshot first, falling back to consignment API
  for (let i = 0; i < activeBooked.length; i += 6) {
    await Promise.all(activeBooked.slice(i, i + 6).map(async (d) => {
      try {
        const portalHit = portalByConsignment.get(d.pathao_consignment_id!);
        let nextLabel = '';
        if (portalHit?.order_status) {
          nextLabel = pathaoLabel(portalHit.order_status) || portalHit.order_status;
        } else {
          const info = await getPathaoConsignmentInfo(d.pathao_consignment_id!);
          nextLabel = pathaoLabel(info.statusSlug || info.status) || info.status;
        }
        if (nextLabel && nextLabel !== d.pathao_status) {
          const { data: saved } = await supabaseAdmin.from(DRAFTS)
            .update({ pathao_status: nextLabel, updated_at: new Date().toISOString() })
            .eq('id', d.id)
            .select()
            .maybeSingle();
          if (saved) updatedById.set(d.id, saved as DraftRow);
        }
      } catch {
        // Ignore single consignment lookup failures
      }
    }));
  }

  return { checked: activeBooked.length + unbooked.length, updated: updatedById.size, matched, drafts: [...updatedById.values()] };
}

const INBOX_SYNC_KEY = 'inbox_pathao_sync_at';
const INBOX_SYNC_TTL_MS = 2 * 60 * 1000;
let inboxSyncRunning: Promise<unknown> | null = null;

/**
 * Throttled Pathao sync for Inbox Orders (runs at most every 2 minutes).
 * Never throws; caps wait time so Inbox page loads stay snappy even if Pathao is slow.
 */
export async function syncInboxPathaoIfStale(timeoutMs = 4500): Promise<void> {
  const lastAt = dashboardCache.get<number>(INBOX_SYNC_KEY);
  if (lastAt && Date.now() - lastAt < INBOX_SYNC_TTL_MS) return;

  if (!inboxSyncRunning) {
    inboxSyncRunning = refreshInboxPathaoStatuses()
      .then((res) => { dashboardCache.set(INBOX_SYNC_KEY, Date.now(), INBOX_SYNC_TTL_MS); return res; })
      .catch((e) => { console.warn('[Inbox Pathao sync]', e); return null; })
      .finally(() => { inboxSyncRunning = null; });
  }

  await Promise.race([
    inboxSyncRunning,
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}
