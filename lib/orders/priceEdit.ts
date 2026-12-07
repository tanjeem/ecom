// Pure maths for changing an order's prices: what to send WooCommerce, and the
// total it should come back with. No I/O, so it can be tested.

export const DISCOUNT_FEE = 'Discount';

export type WooPricingOrder = {
  id: number;
  status: string;
  total: string;
  total_tax: string;
  line_items: { id: number; name: string; quantity: number; subtotal: string; total: string; image?: { src?: string } | null; meta_data?: { key?: string; display_key?: string; value?: unknown; display_value?: unknown }[] }[];
  shipping_lines: { id: number; method_title: string; total: string }[];
  fee_lines: { id: number; name: string; total: string }[];
  meta_data: { key: string; value: unknown }[];
};

export type PriceChange = {
  /** Price per piece for each line item, by line item id */
  items: { id: number; unitPrice: number }[];
  delivery: number;
  discount: number;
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

/** The order's prices as the editor shows them. */
export function pricingView(o: WooPricingOrder): PricingView {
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
export function priceProblems(o: WooPricingOrder, c: PriceChange): string[] {
  const out: string[] = [];
  const ids = new Set(o.line_items.map(li => li.id));
  for (const it of c.items) {
    if (!ids.has(it.id)) out.push('An item on this order has changed. Reload the order and try again.');
    else if (!Number.isFinite(it.unitPrice) || it.unitPrice < 0) out.push('Prices must be 0 or more.');
  }
  if (!Number.isFinite(c.delivery) || c.delivery < 0) out.push('Delivery charge must be 0 or more.');
  if (!Number.isFinite(c.discount) || c.discount < 0) out.push('Discount must be 0 or more.');
  if (!out.length && expectedTotal(o, c) < 0) out.push('The discount is bigger than the order.');
  return [...new Set(out)];
}

/** The total WooCommerce should arrive at after the change. */
export function expectedTotal(o: WooPricingOrder, c: PriceChange): number {
  const v = pricingView(o);
  const price = new Map(c.items.map(i => [i.id, i.unitPrice]));
  const items = o.line_items.reduce((s, li) => s + money((price.get(li.id) ?? (li.quantity ? num(li.total) / li.quantity : 0)) * li.quantity), 0);
  return money(items + c.delivery + v.otherFees - c.discount);
}

/** The WooCommerce order update for a change (only what differs), or null if nothing changes. */
export function pricePayload(o: WooPricingOrder, c: PriceChange): Record<string, unknown> | null {
  const v = pricingView(o);
  const payload: Record<string, unknown> = {};

  const lineItems = c.items.flatMap(it => {
    const li = o.line_items.find(x => x.id === it.id)!;
    const line = money(it.unitPrice * li.quantity);
    return line === num(li.total) && line === num(li.subtotal) ? [] : [{ id: li.id, subtotal: line.toFixed(2), total: line.toFixed(2) }];
  });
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
export function priceNote(o: WooPricingOrder, c: PriceChange, user: string | null): string {
  const v = pricingView(o);
  const parts: string[] = [];
  for (const it of c.items) {
    const was = v.items.find(x => x.id === it.id)!;
    if (money(was.unitPrice) !== money(it.unitPrice)) parts.push(`${was.name}: ${tk(was.unitPrice)} → ${tk(it.unitPrice)}${was.quantity > 1 ? ' each' : ''}`);
  }
  if (money(c.delivery) !== money(v.delivery)) parts.push(`delivery ${tk(v.delivery)} → ${tk(c.delivery)}`);
  if (money(c.discount) !== money(v.discount)) parts.push(`discount ${tk(v.discount)} → ${tk(c.discount)}`);
  parts.push(`total ${tk(v.total)} → ${tk(expectedTotal(o, c))}`);
  return `Price changed in the ThreadOps app${user ? ` by ${user}` : ''}: ${parts.join('; ')}.`;
}
