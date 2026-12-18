// Pure maths for changing an order's items and prices: what to send the website,
// and the total it should come back with. No I/O, so it can be tested.

export const DISCOUNT_FEE = 'Discount';

export type WebsitePricingOrder = {
  id: number;
  status: string;
  total: string;
  total_tax: string;
  line_items: { id: number; name: string; quantity: number; product_id?: number; variation_id?: number; subtotal: string; total: string; image?: { src?: string } | null; meta_data?: { key?: string; display_key?: string; value?: unknown; display_value?: unknown }[] }[];
  shipping_lines: { id: number; method_title: string; total: string }[];
  fee_lines: { id: number; name: string; total: string }[];
  meta_data: { key: string; value: unknown }[];
};

export type PriceChange = {
  /** Price per piece for each line item, by line item id. quantity 0 removes the item; left out keeps it. */
  items: { id: number; unitPrice: number; quantity?: number }[];
  /** Products to add to the order */
  added?: AddedItem[];
  delivery: number;
  discount: number;
};

export type AddedItem = {
  productId: number;
  /** The size/variant, for products that have them */
  variationId?: number;
  /** For the history note; the website names the line itself */
  name: string;
  quantity: number;
  unitPrice: number;
};

export type PricingView = {
  items: { id: number; name: string; size: string | null; quantity: number; unitPrice: number; image: string | null }[];
  delivery: number;
  deliveryLabel: string;
  discount: number;
  /** Other fees on the order (not our discount), kept as they are */
  otherFees: number;
  total: number;
  /** Why the order can't be edited here, if it can't */
  blocked: string | null;
};

const money = (n: number) => Math.round(n * 100) / 100;
const num = (s: string | number | undefined | null) => Number(s) || 0;
const isQty = (q: number) => Number.isInteger(q) && q >= 0 && q <= 999;

/** Each existing line as it will be after the change. */
function linesAfter(o: WebsitePricingOrder, c: PriceChange) {
  const want = new Map(c.items.map(i => [i.id, i]));
  return o.line_items.map(li => {
    const w = want.get(li.id);
    const wasUnit = li.quantity ? num(li.total) / li.quantity : 0;
    return { li, quantity: w?.quantity ?? li.quantity, unitPrice: w ? w.unitPrice : wasUnit, wasUnit };
  });
}

/** The order's prices as the editor shows them. */
export function pricingView(o: WebsitePricingOrder): PricingView {
  const ours = o.fee_lines.find(f => f.name === DISCOUNT_FEE);
  const blocked =
    o.status === 'trash' ? 'This order is in the Trash.'
    : num(o.total_tax) > 0 ? 'This order has tax on it. Change its prices in the website admin.'
    : o.shipping_lines.length > 1 ? 'This order has more than one delivery line. Change its prices in the website admin.'
    : o.line_items.some(li => !li.quantity) ? 'This order has an item with no quantity. Change its prices in the website admin.'
    : null;
  return {
    items: o.line_items.map(li => {
      const size = li.meta_data?.find(m => /^(pa_)?size$/i.test(String(m.key ?? m.display_key ?? '')));
      const sizeVal = size ? String(size.display_value ?? size.value ?? '').trim() : '';
      return {
        id: li.id,
        name: li.name,
        size: sizeVal || null,
        quantity: li.quantity,
        unitPrice: li.quantity ? money(num(li.total) / li.quantity) : 0,
        image: li.image?.src || null,
      };
    }),
    delivery: o.shipping_lines.reduce((s, l) => s + num(l.total), 0),
    deliveryLabel: o.shipping_lines[0]?.method_title || 'Delivery',
    discount: ours ? -num(ours.total) : 0,
    otherFees: o.fee_lines.filter(f => f !== ours).reduce((s, f) => s + num(f.total), 0),
    total: num(o.total),
    blocked,
  };
}

/** Problems with a requested change, in plain words; empty when it's fine. */
export const STALE_ITEM = 'An item on this order has changed. Reload the order and try again.';

export function priceProblems(o: WebsitePricingOrder, c: PriceChange): string[] {
  const out: string[] = [];
  const ids = new Set(o.line_items.map(li => li.id));
  for (const it of c.items) {
    // Removing a line that's already gone is fine (e.g. a retry after a save that went through)
    if (!ids.has(it.id)) { if (it.quantity !== 0) out.push(STALE_ITEM); }
    else if (!Number.isFinite(it.unitPrice) || it.unitPrice < 0) out.push('Prices must be 0 or more.');
    else if (it.quantity != null && !isQty(it.quantity)) out.push('Quantities must be whole numbers.');
  }
  for (const a of c.added ?? []) {
    if (!Number.isInteger(a.productId) || a.productId <= 0) out.push('Pick each new product from the search.');
    else if (a.variationId != null && (!Number.isInteger(a.variationId) || a.variationId <= 0)) out.push('Pick a size for each new product.');
    else if (!isQty(a.quantity) || a.quantity < 1) out.push('Quantities must be whole numbers.');
    else if (!Number.isFinite(a.unitPrice) || a.unitPrice < 0) out.push('Prices must be 0 or more.');
  }
  const kept = linesAfter(o, c).filter(l => l.quantity > 0).length + (c.added?.length ?? 0);
  if (!out.length && kept === 0) out.push('An order needs at least one item.');
  if (!Number.isFinite(c.delivery) || c.delivery < 0) out.push('Delivery charge must be 0 or more.');
  if (!Number.isFinite(c.discount) || c.discount < 0) out.push('Discount must be 0 or more.');
  if (!out.length && expectedTotal(o, c) < 0) out.push('The discount is bigger than the order.');
  return [...new Set(out)];
}

/** The total the website should arrive at after the change. */
export function expectedTotal(o: WebsitePricingOrder, c: PriceChange): number {
  const v = pricingView(o);
  const items = linesAfter(o, c).reduce((s, l) => s + money(l.unitPrice * l.quantity), 0)
    + (c.added ?? []).reduce((s, a) => s + money(a.unitPrice * a.quantity), 0);
  return money(items + c.delivery + v.otherFees - c.discount);
}

/** The website order update for a change (only what differs), or null if nothing changes. */
export function pricePayload(o: WebsitePricingOrder, c: PriceChange): Record<string, unknown> | null {
  const v = pricingView(o);
  const payload: Record<string, unknown> = {};

  const lineItems: Record<string, unknown>[] = linesAfter(o, c).flatMap(({ li, quantity, unitPrice }): Record<string, unknown>[] => {
    // quantity 0 is how the website removes a line
    if (quantity === 0) return [{ id: li.id, quantity: 0 }];
    const line = money(unitPrice * quantity);
    if (quantity === li.quantity && line === num(li.total) && line === num(li.subtotal)) return [];
    return [{ id: li.id, ...(quantity !== li.quantity ? { quantity } : {}), subtotal: line.toFixed(2), total: line.toFixed(2) }];
  });
  for (const a of c.added ?? []) {
    const line = money(a.unitPrice * a.quantity).toFixed(2);
    lineItems.push({ product_id: a.productId, ...(a.variationId ? { variation_id: a.variationId } : {}), quantity: a.quantity, subtotal: line, total: line });
  }
  if (lineItems.length) payload.line_items = lineItems;

  if (money(c.delivery) !== money(v.delivery)) {
    payload.shipping_lines = o.shipping_lines.length
      ? [{ id: o.shipping_lines[0].id, total: money(c.delivery).toFixed(2) }]
      : [{ method_id: 'flat_rate', method_title: 'Delivery', total: money(c.delivery).toFixed(2) }];
  }

  if (money(c.discount) !== money(v.discount)) {
    const fee = o.fee_lines.find(f => f.name === DISCOUNT_FEE);
    payload.fee_lines = [
      c.discount === 0 ? { id: fee!.id, name: null }
      : fee ? { id: fee.id, total: (-money(c.discount)).toFixed(2) }
      : { name: DISCOUNT_FEE, total: (-money(c.discount)).toFixed(2), tax_status: 'none' },
    ];
  }

  if (!Object.keys(payload).length) return null;
  // Orders booked from the app keep the amount Pathao collects in this field; keep it in step
  if (o.meta_data.some(m => m.key === 'pathao_payable')) {
    payload.meta_data = [{ key: 'pathao_payable', value: String(expectedTotal(o, c)) }];
  }
  return payload;
}

const tk = (n: number) => `৳${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** A short private note for the order's history, e.g. "Hazel - L: ৳1,610 → ৳1,510 each; total ৳1,690 → ৳1,590". */
export function priceNote(o: WebsitePricingOrder, c: PriceChange, user: string | null): string {
  const v = pricingView(o);
  const parts: string[] = [];
  for (const { li, quantity, unitPrice, wasUnit } of linesAfter(o, c)) {
    if (quantity === 0) { parts.push(`removed ${li.name}${li.quantity > 1 ? ` ×${li.quantity}` : ''}`); continue; }
    const bits: string[] = [];
    if (quantity !== li.quantity) bits.push(`qty ${li.quantity} → ${quantity}`);
    if (money(wasUnit) !== money(unitPrice)) bits.push(`${tk(money(wasUnit))} → ${tk(unitPrice)}${quantity > 1 ? ' each' : ''}`);
    if (bits.length) parts.push(`${li.name}: ${bits.join(', ')}`);
  }
  for (const a of c.added ?? []) parts.push(`added ${a.name}${a.quantity > 1 ? ` ×${a.quantity}` : ''} at ${tk(a.unitPrice)}${a.quantity > 1 ? ' each' : ''}`);
  if (money(c.delivery) !== money(v.delivery)) parts.push(`delivery ${tk(v.delivery)} → ${tk(c.delivery)}`);
  if (money(c.discount) !== money(v.discount)) parts.push(`discount ${tk(v.discount)} → ${tk(c.discount)}`);
  parts.push(`total ${tk(v.total)} → ${tk(expectedTotal(o, c))}`);
  return `Order changed in the ThreadOps app${user ? ` by ${user}` : ''}: ${parts.join('; ')}.`;
}
