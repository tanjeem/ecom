'use client';

import React, { useEffect, useState } from 'react';
import { X, Save, AlertTriangle, ExternalLink } from 'lucide-react';
import { Spinner } from '@/components/Finance/ui';
import type { PricingView } from '@/lib/orders/priceEdit';

type Pathao = { consignment: string; status: string; amount: number | null } | null;
type Loaded = PricingView & { status: string; pathao: Pathao };

const tk = (n: number) => `৳${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const clean = (v: string) => v.replace(/[^\d.]/g, '');
const n = (v: string) => Number(v) || 0;

/**
 * Change what a WooCommerce order costs: each item's price, the delivery charge
 * and a discount. The total follows; typing a total sets the discount.
 */
export function PriceEditor({ orderId, wooId, onClose, onSaved }: {
  readonly orderId: string;
  readonly wooId: number;
  readonly onClose: () => void;
  readonly onSaved: (msg: string, total: number) => void;
}) {
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<number, string>>({});
  const [delivery, setDelivery] = useState('');
  const [discount, setDiscount] = useState('');
  const [totalText, setTotalText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/orders/${wooId}/price`)
      .then(async r => { const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || `Could not load (${r.status})`); return j as Loaded; })
      .then(j => {
        if (!live) return;
        setData(j);
        setPrices(Object.fromEntries(j.items.map(i => [i.id, String(i.unitPrice)])));
        setDelivery(String(j.delivery));
        setDiscount(j.discount ? String(j.discount) : '');
      })
      .catch(e => { if (live) setLoadError(e.message); });
    return () => { live = false; };
  }, [wooId]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [busy, onClose]);

  const itemsSum = data ? data.items.reduce((s, i) => s + n(prices[i.id]) * i.quantity, 0) : 0;
  const before = itemsSum + n(delivery) + (data?.otherFees || 0);
  const total = Math.round((before - n(discount)) * 100) / 100;

  /** Typing the total works out the discount; a total above items + delivery isn't a discount. */
  const setTotal = (v: string) => {
    setTotalText(v);
    const t = n(clean(v));
    if (clean(v) !== '' && t <= before) setDiscount(String(Math.round((before - t) * 100) / 100 || ''));
  };
  const totalTooHigh = totalText != null && clean(totalText) !== '' && n(clean(totalText)) > before;

  const changed = !!data && (
    data.items.some(i => n(prices[i.id]) !== i.unitPrice) || n(delivery) !== data.delivery || n(discount) !== data.discount
  );
  const problem = !data ? null
    : data.items.some(i => prices[i.id] === '') ? 'Every item needs a price.'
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
      const res = await fetch(`/api/orders/${wooId}/price`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: data.items.map(i => ({ id: i.id, unitPrice: n(prices[i.id]) })),
          delivery: n(delivery), discount: n(discount), totalWas: data.total,
        }),
      });
      const j = await res.json();
      if (!res.ok || j.error) throw new Error(j.error || `Save failed (${res.status})`);
      const p: Pathao = j.pathao;
      const pathaoNote = p?.amount != null && Math.abs(p.amount - j.total) > 0.01
        ? ` Pathao is still set to collect ${tk(p.amount)} for parcel ${p.consignment}; change it in the Pathao merchant panel.`
        : '';
      onSaved(`${orderId}: total changed from ${tk(j.totalWas)} to ${tk(j.total)}.${pathaoNote}`, j.total);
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
    <div role="dialog" aria-modal="true" aria-label={`Edit price of ${orderId}`}
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(15,23,42,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
      <div style={{ width: 'min(520px, 100%)', maxHeight: '100%', background: '#fff', borderRadius: 12, display: 'flex', flexDirection: 'column', boxShadow: '0 20px 50px rgba(15,23,42,0.25)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid #f0f2f5' }}>
          <div>
            <div style={{ fontSize: '0.98rem', fontWeight: 800, color: '#111827' }}>Edit price · {orderId}</div>
            <div style={{ fontSize: '0.74rem', color: '#6b7280', marginTop: 2 }}>Changes the order in WooCommerce. Stock isn’t touched and the customer isn’t emailed.</div>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9ca3af', padding: 4 }}><X size={18} /></button>
        </div>

        <div style={{ padding: '14px 18px', overflowY: 'auto', flex: 1 }}>
          {loadError ? <div style={{ color: '#b91c1c', fontSize: '0.85rem' }}>{loadError}</div>
          : !data ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#64748b', fontSize: '0.85rem' }}><Spinner size={14} /> Loading the order…</div>
          : data.blocked ? <div style={{ color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '10px 12px', fontSize: '0.84rem' }}>{data.blocked}</div>
          : <>
            <div style={{ ...label, marginBottom: 6 }}>Items · price per piece</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
              {data.items.map(i => {
                const v = prices[i.id] ?? '';
                return (
                  <div key={i.id} style={{ display: 'grid', gridTemplateColumns: '40px 1fr 110px', gap: 10, alignItems: 'center' }}>
                    {i.image
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={i.image} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6 }} />
                      : <div style={{ width: 40, height: 40, borderRadius: 6, background: '#eef1f5' }} />}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#111827', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.name}</div>
                      <div style={{ fontSize: '0.72rem', color: '#6b7280', marginTop: 2 }}>
                        Qty {i.quantity}{i.quantity > 1 ? ` · line ${tk(n(v) * i.quantity)}` : ''}
                        {n(v) !== i.unitPrice && <> · was {tk(i.unitPrice)}</>}
                      </div>
                    </div>
                    <input value={v} inputMode="decimal" aria-label={`${i.name} price per piece`}
                      onChange={e => { setPrices(p => ({ ...p, [i.id]: clean(e.target.value) })); setTotalText(null); }}
                      style={input(n(v) !== i.unitPrice, v === '')} />
                  </div>
                );
              })}
            </div>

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
                    : <>Parcel {data.pathao.consignment} is {data.pathao.status || 'booked'} with Pathao. This changes the WooCommerce record only.</>}
                  {' '}<a href={`https://merchant.pathao.com/courier/orders/${encodeURIComponent(data.pathao.consignment)}`} target="_blank" rel="noopener noreferrer"
                    style={{ color: '#2563eb', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3 }}>Open in Pathao <ExternalLink size={11} /></a>
                </div>
              </div>
            )}
            {['completed', 'cancelled', 'refunded'].includes(data.status) && (
              <div style={{ marginTop: 10, fontSize: '0.76rem', color: '#6b7280' }}>This order is {data.status}. The new total will show in WooCommerce reports for the order’s month.</div>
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
            {busy ? <Spinner size={13} /> : <Save size={13} />} Save price
          </button>
        </div>
      </div>
    </div>
  );
}
