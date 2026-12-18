'use client';

import React, { useEffect, useRef, useState } from 'react';
import { X, Save, AlertTriangle, ExternalLink, Plus, Minus, Trash2, Undo2 } from 'lucide-react';
import { Spinner } from '@/components/Finance/ui';
import { ProductSearch, VariationPicker } from '@/components/Orders/InboxOrderForm';
import type { PricingView } from '@/lib/orders/priceEdit';

type Pathao = { consignment: string; status: string; amount: number | null } | null;
type Loaded = PricingView & { status: string; pathao: Pathao };

const ROW_COLS = '40px minmax(0, 1fr) 96px 92px 28px';
const stepBtn = (off: boolean): React.CSSProperties => ({
  border: 'none', background: 'none', padding: '0 7px', height: 32, display: 'flex', alignItems: 'center',
  color: off ? '#d1d5db' : '#374151', cursor: off ? 'default' : 'pointer', flexShrink: 0,
});
const tk = (n: number) => `৳${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const clean = (v: string) => v.replace(/[^\d.]/g, '');
const n = (v: string) => Number(v) || 0;

/** One item line in the editor: an item already on the order (has `id`) or one being added. */
type Row = {
  key: string;
  id?: number;
  name: string;
  size: string | null;
  image: string | null;
  wasQty?: number;
  wasPrice?: number;
  qty: number;
  price: string;
  removed: boolean;
  productId?: number;
  hasVariations?: boolean;
  variationId?: number;
  variantLabel?: string;
};

const isNew = (r: Row) => r.id == null;

/**
 * Change a website order: add, remove and change items (quantity and price per
 * piece), the delivery charge and a discount. The total follows; typing a total
 * sets the discount.
 */
export function PriceEditor({ orderId, websiteId, onClose, onSaved }: {
  readonly orderId: string;
  readonly websiteId: number;
  readonly onClose: () => void;
  readonly onSaved: (msg: string, total: number) => void;
}) {
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const newKey = useRef(0);
  const [delivery, setDelivery] = useState('');
  const [discount, setDiscount] = useState('');
  const [totalText, setTotalText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = React.useCallback(async (isLive: () => boolean = () => true) => {
    try {
      const r = await fetch(`/api/orders/${websiteId}/price`, { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(j.error || `Could not load (${r.status})`);
      if (!isLive()) return;
      const d = j as Loaded;
      setData(d);
      setRows(d.items.map(i => ({
        key: `item-${i.id}`, id: i.id, name: i.name, size: i.size, image: i.image,
        wasQty: i.quantity, wasPrice: i.unitPrice, qty: i.quantity, price: String(i.unitPrice), removed: false,
      })));
      setDelivery(String(d.delivery));
      setDiscount(d.discount ? String(d.discount) : '');
      setTotalText(null);
      setLoadError(null);
    } catch (e) { if (isLive()) setLoadError(e instanceof Error ? e.message : 'Could not load the order'); }
  }, [websiteId]);

  useEffect(() => {
    let live = true;
    load(() => live);
    return () => { live = false; };
  }, [load]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [busy, onClose]);

  const setRow = (key: string, patch: Partial<Row>) => { setRows(rs => rs.map(r => r.key === key ? { ...r, ...patch } : r)); setTotalText(null); };
  const dropRow = (r: Row) => {
    if (isNew(r)) setRows(rs => rs.filter(x => x.key !== r.key));
    else setRow(r.key, { removed: !r.removed });
    setTotalText(null);
  };
  const addRow = () => setRows(rs => [...rs, { key: `new-${++newKey.current}`, name: '', size: null, image: null, qty: 1, price: '', removed: false }]);

  const kept = rows.filter(r => !r.removed);
  const itemsSum = kept.reduce((s, r) => s + n(r.price) * r.qty, 0);
  const before = itemsSum + n(delivery) + (data?.otherFees || 0);
  const total = Math.round((before - n(discount)) * 100) / 100;

  /** Typing the total works out the discount; a total above items + delivery isn't a discount. */
  const setTotal = (v: string) => {
    setTotalText(v);
    const t = n(clean(v));
    if (clean(v) !== '' && t <= before) setDiscount(String(Math.round((before - t) * 100) / 100 || ''));
  };
  const totalTooHigh = totalText != null && clean(totalText) !== '' && n(clean(totalText)) > before;

  const rowChanged = (r: Row) => isNew(r) || r.removed || r.qty !== r.wasQty || n(r.price) !== r.wasPrice;
  const changed = !!data && (
    rows.some(rowChanged) || n(delivery) !== data.delivery || n(discount) !== data.discount
  );
  const unpicked = kept.find(r => isNew(r) && !r.productId);
  const noSize = kept.find(r => isNew(r) && r.hasVariations && !r.variationId);
  const problem = !data ? null
    : kept.length === 0 ? 'An order needs at least one item.'
    : unpicked ? (unpicked.name ? `Pick “${unpicked.name}” from the search list.` : 'Search for the new product, or remove the empty line.')
    : noSize ? `Pick a size for ${noSize.name}.`
    : kept.some(r => r.price === '') ? 'Every item needs a price.'
    : delivery === '' ? 'Delivery charge is empty (use 0 for free delivery).'
    : totalTooHigh ? `That's more than items + delivery (${tk(before)}). Raise an item's price instead.`
    : total < 0 ? 'The discount is bigger than the order.'
    : null;

  const pathaoOpen = data?.pathao && data.pathao.amount != null;

  const save = async () => {
    if (!data) return;
    setBusy(true);
    setSaveError(null);
    try {
      const res = await fetch(`/api/orders/${websiteId}/price`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: rows.filter(r => !isNew(r)).map(r => ({ id: r.id, unitPrice: n(r.price), quantity: r.removed ? 0 : r.qty })),
          added: kept.filter(isNew).map(r => ({
            productId: r.productId, variationId: r.variationId, quantity: r.qty, unitPrice: n(r.price),
            name: r.variantLabel ? `${r.name} (${r.variantLabel})` : r.name,
          })),
          delivery: n(delivery), discount: n(discount), totalWas: data.total,
        }),
      });
      const j = await res.json();
      if (!res.ok || j.error) {
        // The order moved on (items changed, or a save partly went through): show its current state
        if (res.status === 409 || res.status === 502) await load();
        throw new Error(res.status === 409 && j.stale ? 'This order was changed elsewhere. It has been reloaded; check it and make your changes again.' : (j.error || `Save failed (${res.status})`));
      }
      const p: Pathao = j.pathao;
      const pathaoNote = p?.amount != null && Math.abs(p.amount - j.total) > 0.01
        ? ` Pathao is still set to collect ${tk(p.amount)} for parcel ${p.consignment}; change it in the Pathao merchant panel.`
        : '';
      const what = j.unchanged ? `${orderId}: nothing to change.`
        : j.total === j.totalWas ? `${orderId} updated; total still ${tk(j.total)}.`
        : `${orderId} updated; total changed from ${tk(j.totalWas)} to ${tk(j.total)}.`;
      onSaved(`${what}${pathaoNote}`, j.total);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Save failed');
      setBusy(false);
    }
  };

  const label: React.CSSProperties = { fontSize: '0.65rem', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.07em' };
  const input = (isChanged: boolean, bad = false): React.CSSProperties => ({
    width: '100%', minWidth: 0, border: `1px solid ${bad ? '#f87171' : isChanged ? '#f59e0b' : '#d1d5db'}`, background: isChanged ? '#fffbeb' : '#fff',
    borderRadius: 7, padding: '7px 9px', fontSize: '0.86rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: '#111827', fontFamily: 'inherit',
  });

  return (
    <div role="dialog" aria-modal="true" aria-label={`Edit order ${orderId}`}
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(15,23,42,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
      <div style={{ width: 'min(640px, 100%)', maxHeight: '100%', background: '#fff', borderRadius: 12, display: 'flex', flexDirection: 'column', boxShadow: '0 20px 50px rgba(15,23,42,0.25)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid #f0f2f5' }}>
          <div>
            <div style={{ fontSize: '0.98rem', fontWeight: 800, color: '#111827' }}>Edit order · {orderId}</div>
            <div style={{ fontSize: '0.74rem', color: '#6b7280', marginTop: 2 }}>Add, remove or change items and prices on the website. The customer isn’t emailed.</div>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9ca3af', padding: 4 }}><X size={18} /></button>
        </div>

        <div style={{ padding: '14px 18px', overflowY: 'auto', flex: 1 }}>
          {loadError ? <div style={{ color: '#b91c1c', fontSize: '0.85rem' }}>{loadError}</div>
          : !data ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#64748b', fontSize: '0.85rem' }}><Spinner size={14} /> Loading the order…</div>
          : data.blocked ? <div style={{ color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '10px 12px', fontSize: '0.84rem' }}>{data.blocked}</div>
          : <>
            <div style={{ display: 'grid', gridTemplateColumns: ROW_COLS, gap: 10, marginBottom: 6 }}>
              <div style={{ ...label, gridColumn: '1 / 3' }}>Items</div>
              <div style={label}>Qty</div>
              <div style={label}>Price each</div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 10 }}>
              {rows.map(r => {
                const fresh = isNew(r);
                const rowLabel = r.name || 'new product';
                return (
                  <div key={r.key} style={{ display: 'grid', gridTemplateColumns: ROW_COLS, gap: 10, alignItems: fresh ? 'start' : 'center', opacity: r.removed ? 0.55 : 1 }}>
                    {r.image
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={r.image} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6 }} />
                      : <div style={{ width: 40, height: 40, borderRadius: 6, background: fresh ? '#ecfdf5' : '#eef1f5', color: '#059669', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{fresh && <Plus size={16} />}</div>}
                    <div style={{ minWidth: 0 }}>
                      {fresh ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <ProductSearch value={r.name}
                            onChange={v => setRow(r.key, { name: v, productId: undefined, hasVariations: undefined, variationId: undefined, variantLabel: undefined })}
                            onSelect={p => setRow(r.key, { name: p.name, productId: p.id, hasVariations: p.hasVariations, variationId: undefined, variantLabel: undefined, price: String(p.price) })}
                            placeholder="Search products…" />
                          {r.productId && r.hasVariations && (
                            <VariationPicker productId={r.productId} selected={r.variationId}
                              onSelect={v => setRow(r.key, { variationId: v.id, variantLabel: v.label, price: String(v.price) })} />
                          )}
                        </div>
                      ) : (
                        <>
                          <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#111827', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: r.removed ? 'line-through' : 'none' }}>{r.name}</div>
                          <div style={{ fontSize: '0.72rem', color: r.removed ? '#b91c1c' : '#6b7280', marginTop: 2 }}>
                            {r.removed ? 'Will be removed' : <>
                              {r.qty > 1 ? `Line ${tk(n(r.price) * r.qty)}` : `Line ${tk(n(r.price))}`}
                              {r.qty !== r.wasQty && <> · was qty {r.wasQty}</>}
                              {n(r.price) !== r.wasPrice && <> · was {tk(r.wasPrice!)}</>}
                            </>}
                          </div>
                        </>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', border: `1px solid ${!fresh && !r.removed && r.qty !== r.wasQty ? '#f59e0b' : '#d1d5db'}`, borderRadius: 7, overflow: 'hidden', background: '#fff' }}>
                      <button type="button" aria-label={`One less ${rowLabel}`} disabled={r.removed || r.qty <= 1} onClick={() => setRow(r.key, { qty: r.qty - 1 })} style={stepBtn(r.removed || r.qty <= 1)}><Minus size={12} /></button>
                      <input value={r.qty} inputMode="numeric" disabled={r.removed} aria-label={`${rowLabel} quantity`}
                        onChange={e => { const q = Math.min(999, Math.max(1, parseInt(e.target.value.replace(/\D/g, ''), 10) || 1)); setRow(r.key, { qty: q }); }}
                        style={{ width: '100%', minWidth: 0, border: 'none', textAlign: 'center', fontSize: '0.86rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', padding: '7px 0', fontFamily: 'inherit', background: 'transparent' }} />
                      <button type="button" aria-label={`One more ${rowLabel}`} disabled={r.removed || r.qty >= 999} onClick={() => setRow(r.key, { qty: r.qty + 1 })} style={stepBtn(r.removed)}><Plus size={12} /></button>
                    </div>
                    <input value={r.price} inputMode="decimal" disabled={r.removed} aria-label={`${rowLabel} price per piece`} placeholder="0"
                      onChange={e => setRow(r.key, { price: clean(e.target.value) })}
                      style={input(!fresh && !r.removed && n(r.price) !== r.wasPrice, !r.removed && r.price === '')} />
                    <button type="button" onClick={() => dropRow(r)}
                      aria-label={r.removed ? `Keep ${rowLabel}` : `Remove ${rowLabel}`} title={r.removed ? 'Keep this item' : 'Remove this item'}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: r.removed ? '#2563eb' : '#9ca3af', padding: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', height: 34 }}>
                      {r.removed ? <Undo2 size={15} /> : <Trash2 size={15} />}
                    </button>
                  </div>
                );
              })}
            </div>
            <button type="button" onClick={addRow}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: '#fff', color: '#059669', border: '1px dashed #6ee7b7', borderRadius: 7, padding: '6px 12px', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', marginBottom: 16 }}>
              <Plus size={13} /> Add product
            </button>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
              <label>
                <div style={{ ...label, marginBottom: 4 }}>Delivery · {data.deliveryLabel}</div>
                <input value={delivery} inputMode="decimal" onChange={e => { setDelivery(clean(e.target.value)); setTotalText(null); }}
                  style={input(n(delivery) !== data.delivery, delivery === '')} />
              </label>
              <label>
                <div style={{ ...label, marginBottom: 4 }}>Discount</div>
                <input value={discount} inputMode="decimal" placeholder="None" onChange={e => { setDiscount(clean(e.target.value)); setTotalText(null); }}
                  style={input(n(discount) !== data.discount)} />
              </label>
            </div>
            {data.otherFees !== 0 && <div style={{ fontSize: '0.74rem', color: '#6b7280', marginBottom: 10 }}>Other charges on this order: {tk(data.otherFees)} (kept as they are)</div>}

            <div style={{ background: '#f8fafc', border: '1px solid #eef2f6', borderRadius: 10, padding: '10px 12px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 10, alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#111827' }}>Total to collect</div>
                  <div style={{ fontSize: '0.72rem', color: '#6b7280', marginTop: 2 }}>
                    Was {tk(data.total)}{total !== data.total && <> · <b style={{ color: total < data.total ? '#15803d' : '#b45309' }}>{total < data.total ? '−' : '+'}{tk(Math.abs(total - data.total))}</b></>}. Type a total to set the discount.
                  </div>
                </div>
                <input value={totalText ?? String(total)} inputMode="decimal" aria-label="Total to collect" onChange={e => setTotal(e.target.value)}
                  onBlur={() => setTotalText(null)}
                  style={{ ...input(total !== data.total, totalTooHigh), fontSize: '1rem', fontWeight: 800 }} />
              </div>
            </div>

            {data.pathao && (
              <div style={{ marginTop: 12, display: 'flex', gap: 8, fontSize: '0.78rem', lineHeight: 1.5, color: pathaoOpen ? '#92400e' : '#475569', background: pathaoOpen ? '#fffbeb' : '#f8fafc', border: `1px solid ${pathaoOpen ? '#fde68a' : '#eef2f6'}`, borderRadius: 8, padding: '8px 10px' }}>
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  {pathaoOpen
                    ? <>Already booked with Pathao to collect <b>{tk(data.pathao.amount!)}</b> ({data.pathao.status || 'booked'}). Saving here doesn’t change what the rider collects. Change that in the Pathao merchant panel too.</>
                    : <>Parcel {data.pathao.consignment} is {data.pathao.status || 'booked'} with Pathao. This changes the website record only.</>}
                  {' '}<a href={`https://merchant.pathao.com/courier/orders/${encodeURIComponent(data.pathao.consignment)}`} target="_blank" rel="noopener noreferrer"
                    style={{ color: '#2563eb', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3 }}>Open in Pathao <ExternalLink size={11} /></a>
                </div>
              </div>
            )}
            {['completed', 'cancelled', 'refunded'].includes(data.status) && (
              <div style={{ marginTop: 10, fontSize: '0.76rem', color: '#6b7280' }}>This order is {data.status}. The new total will show in the website’s reports for the order’s month.</div>
            )}
          </>}
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', padding: '12px 18px', borderTop: '1px solid #f0f2f5' }}>
          <span style={{ flex: 1, minWidth: 160, fontSize: '0.76rem', color: saveError || problem ? '#b91c1c' : '#6b7280' }}>
            {saveError || problem || (changed ? 'A private note with the change is added to the order.' : 'No changes yet')}
          </span>
          <button type="button" onClick={onClose} disabled={busy}
            style={{ border: '1px solid #d1d5db', background: '#fff', borderRadius: 8, padding: '8px 14px', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
          <button type="button" onClick={save} disabled={busy || !changed || !!problem || !data || !!data.blocked}
            style={{ border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: '0.82rem', fontWeight: 700, fontFamily: 'inherit', display: 'inline-flex', gap: 6, alignItems: 'center',
              background: changed && !problem ? '#111827' : '#f1f5f9', color: changed && !problem ? '#fff' : '#94a3b8', cursor: changed && !problem && !busy ? 'pointer' : 'default' }}>
            {busy ? <Spinner size={13} /> : <Save size={13} />} Save changes
          </button>
        </div>
      </div>
    </div>
  );
}
