import { normalisePhone, type DraftLine } from './extract';

/** The editable fields of a draft, taken from a request body (unknown keys are dropped). */
export function draftEdits(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ['name', 'address', 'city', 'email'] as const) {
    if (typeof body[k] === 'string') out[k] = (body[k] as string).trim();
  }
  if (typeof body.phone === 'string') out.phone = normalisePhone(body.phone) ?? body.phone.trim();
  if (body.delivery_charge !== undefined) out.delivery_charge = Math.max(0, Number(body.delivery_charge) || 0);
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

/** Why a draft can't be placed yet, or null when it's ready. */
export function draftProblems(d: {
  name?: string | null; phone?: string | null; address?: string | null; delivery_charge?: number | null;
  items?: DraftLine[] | null;
}, hasSizes: (productId: number) => boolean): string | null {
  if (!d.name?.trim()) return 'Add the customer name.';
  if (!d.phone || !/^01[3-9]\d{8}$/.test(d.phone)) return 'The phone number must be 11 digits starting with 01.';
  if (!d.address?.trim()) return 'Add the address.';
  if (!Number(d.delivery_charge)) return 'Choose the delivery charge.';
  const items = d.items ?? [];
  if (!items.length) return 'Add a product.';
  for (const i of items) {
    if (!i.productId) return `Pick "${i.product || 'the product'}" from the website list.`;
    if (hasSizes(i.productId) && !i.variationId) return `Pick a size for ${i.product}.`;
    if (!(i.price > 0)) return `Set a price for ${i.product}.`;
  }
  return null;
}
