import type { PathaoPortalOrder } from '../integrations/pathao';
import { pathaoStage } from '../orders/pathaoStatus';
import { isCodOf } from '../orders/codAmount';
import { draftCodTotal } from './draftEdits';
import type { DraftRow } from './scan';

const phone10 = (p?: string | null) => (p || '').replace(/\D/g, '').slice(-10);
const isReverseParcel = (p: PathaoPortalOrder) =>
  p.order_type === 'Return' || /^R[SE]/.test(p.order_consignment_id || '');
const dhakaDayOf = (ts: string) =>
  new Date(Date.parse(ts.replace(' ', 'T') + (ts.includes('T') || ts.endsWith('Z') ? '' : '+06:00')) + 6 * 3600_000)
    .toISOString()
    .slice(0, 10);
export const shiftIsoDay = (iso: string, delta: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);

/**
 * Find the Pathao portal parcel corresponding to an unbooked confirmed inbox order.
 * Handles direct IBX-* bookings as well as manual or exchange parcels created directly
 * in the Pathao Merchant Portal (where merchant_order_id may be blank or carry an older
 * WooCommerce order ID converted to an exchange).
 */
export function findPortalMatchForDraft(
  draft: Pick<DraftRow, 'order_number' | 'order_date' | 'phone' | 'order_type' | 'items' | 'delivery_charge' | 'custom_total'>,
  parcels: PathaoPortalOrder[],
  claimedConsignments: Set<string>,
): PathaoPortalOrder | null {
  const usable = parcels.filter((p) => {
    if (!p.order_consignment_id || claimedConsignments.has(p.order_consignment_id)) return false;
    if (isReverseParcel(p)) return false;
    if (pathaoStage(p.order_status || '') === 'pickup_cancelled') return false;
    return true;
  });

  const dPhone = phone10(draft.phone);

  // 1. Exact IBX-* merchant_order_id match
  if (draft.order_number) {
    const byOrder = usable
      .filter((p) => String(p.merchant_order_id || '').trim().toUpperCase() === draft.order_number!.toUpperCase())
      .filter((p) => !phone10(p.recipient_phone) || !dPhone || phone10(p.recipient_phone) === dPhone)
      .sort((a, b) => b.order_created_at.localeCompare(a.order_created_at));
    if (byOrder.length) return byOrder[0];
  }

  // 2. Match manually booked / exchange parcels by customer phone + date window
  if (!dPhone || dPhone.length < 10) return null;
  const minDay = shiftIsoDay(draft.order_date, -1);
  const maxDay = shiftIsoDay(draft.order_date, 14);
  const cod = draftCodTotal(draft);

  const phoneCandidates = usable.filter((p) => {
    if (phone10(p.recipient_phone) !== dPhone) return false;
    const mid = String(p.merchant_order_id || '').trim();
    // Never steal a parcel stamped with a different inbox order's IBX-* id
    if (/^IBX-/i.test(mid) && mid.toUpperCase() !== (draft.order_number || '').toUpperCase()) return false;
    // Normal orders shouldn't claim numeric WooCommerce parcels; converted exchanges may keep the original Woo ID
    if (draft.order_type !== 'exchange' && /^\d+$/.test(mid)) return false;
    const day = Number.isNaN(Date.parse(p.order_created_at.replace(' ', 'T')))
      ? p.order_created_at.slice(0, 10)
      : dhakaDayOf(p.order_created_at);
    return day >= minDay && day <= maxDay;
  });

  if (!phoneCandidates.length) return null;
  const sorted = [...phoneCandidates].sort((a, b) => b.order_created_at.localeCompare(a.order_created_at));
  const exactCod = sorted.filter((p) => isCodOf(Number(p.order_amount) || 0, cod));
  if (exactCod.length) return exactCod[0];
  return sorted.length === 1 || draft.order_type === 'exchange' ? sorted[0] : null;
}
