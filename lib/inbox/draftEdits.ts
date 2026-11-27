import { normalisePhone, type DraftLine } from './extract';

/** The editable fields of a draft, taken from a request body (unknown keys are dropped). */
export function draftEdits(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ['name', 'address', 'city', 'email'] as const) {
    if (typeof body[k] === 'string') out[k] = (body[k] as string).trim();
  }
  if (typeof body.phone === 'string') out.phone = normalisePhone(body.phone) ?? body.phone.trim();
  if (body.delivery_charge !== undefined) out.delivery_charge = Math.max(0, Number(body.delivery_charge) || 0);
  if (body.order_type === 'new' || body.order_type === 'exchange') out.order_type = body.order_type;
  if (body.custom_total === null || body.custom_total === '') {
    out.custom_total = null;
  } else if (body.custom_total !== undefined) {
    const n = Number(body.custom_total);
    if (Number.isFinite(n) && n >= 0) out.custom_total = Math.round(n);
  }
  if (Array.isArray(body.items)) {
    out.items = (body.items as Partial<DraftLine>[]).map((i) => ({
      product: String(i.product ?? '').trim(),
      productId: i.productId ? Number(i.productId) : undefined,
      variationId: i.variationId ? Number(i.variationId) : undefined,
      size: i.size ? String(i.size) : undefined,
      qty: Math.max(1, Math.round(Number(i.qty) || 1)),
      price: Math.max(0, Number(i.price) || 0),
    }));
  }
  return out;
}

/** Total COD amount to collect from the customer for a draft. */
export function draftCodTotal(d: {
  order_type?: 'new' | 'exchange' | null;
  custom_total?: number | null;
  delivery_charge?: number | null;
  items?: Array<{ price?: number; qty?: number }> | null;
}): number {
  if (d.custom_total !== null && d.custom_total !== undefined && Number.isFinite(Number(d.custom_total))) {
    return Math.max(0, Number(d.custom_total));
  }
  const delivery = Math.max(0, Number(d.delivery_charge) || 0);
  if (d.order_type === 'exchange') return delivery;
  const itemsTotal = (d.items ?? []).reduce((s, i) => s + Number(i.price || 0) * Number(i.qty || 1), 0);
  return itemsTotal + delivery;
}

/** Why a draft can't be confirmed yet, or null when it's ready. */
export function draftProblems(d: {
  name?: string | null; phone?: string | null; address?: string | null; delivery_charge?: number | null;
  order_type?: 'new' | 'exchange' | null; custom_total?: number | null;
  items?: DraftLine[] | null;
}, hasSizes: (productId: number) => boolean): string | null {
  if (!d.name?.trim()) return 'Add the customer name.';
  if (!d.phone || !/^01[3-9]\d{8}$/.test(d.phone)) return 'The phone number must be 11 digits starting with 01.';
  if (!d.address?.trim()) return 'Add the address.';
  const isExchange = d.order_type === 'exchange';
  const hasCustom = d.custom_total !== null && d.custom_total !== undefined && Number.isFinite(Number(d.custom_total));
  if (!isExchange && !hasCustom && !Number(d.delivery_charge)) return 'Choose the delivery charge.';
  const items = d.items ?? [];
  if (!items.length) return 'Add a product.';
  for (const i of items) {
    if (!i.productId) return `Pick "${i.product || 'the product'}" from the website list.`;
    if (hasSizes(i.productId) && !i.variationId) return `Pick a size for ${i.product}.`;
    if (!isExchange && !hasCustom && !(i.price > 0)) return `Set a price for ${i.product}.`;
  }
  return null;
}
