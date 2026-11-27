'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessageCircle, RefreshCw, Loader2, ExternalLink, CheckCircle, AlertTriangle, Trash2, Plus, Undo2, Save, Search, CalendarDays, X, Truck, Package } from 'lucide-react';

// ── Types (mirror lib/inbox) ─────────────────────────────────────────────────

type Variation = { id: number; size: string; price: number; inStock: boolean; stock: number | null };
type Product = { id: number; name: string; price: number; inStock: boolean; image?: string | null; variations: Variation[] };
type Line = { product: string; productId?: number; variationId?: number; size?: string; qty: number; price: number };
type Msg = { id: string; at: string; fromPage: boolean; text: string; images: string[]; links: { url: string; name?: string }[] };
type Draft = {
  id: string; conversation_id: string; order_date: string; date_source: 'auto' | 'tag'; details_at: string | null;
  fb_name: string | null; chat_link: string | null; status: 'pending' | 'confirming' | 'confirmed' | 'skipped';
  name: string | null; phone: string | null; address: string | null; city: string | null; email: string | null;
  items: Line[]; delivery_charge: number; order_type?: 'new' | 'exchange'; custom_total?: number | null; notes: string[]; excerpt: Msg[];
  duplicate_of: { id: number; status: string; total: string; date: string }[] | null;
  woo_order_id: number | null; order_number: string | null; stock_deducted: boolean;
  pathao_consignment_id: string | null; pathao_status: string | null; pathao_delivery_fee: number | null; pathao_booked_at: string | null;
  confirmed_by: string | null; confirmed_at: string | null; updated_at: string;
};
type PathaoStore = { storeId: number; storeName: string; isDefaultStore: boolean };
type DaySummary = Record<string, { pending: number; confirmed: number; skipped: number }>;
type ChatSummary = {
  id: string; platform: 'messenger' | 'instagram'; fbName: string; link: string; updatedAt: string; lastMessage: string; lastFromPage: boolean;
  chosenDate: string | null; orderDate: string | null; name: string; phone: string; address: string; products: string[];
  draftStatus: Draft['status'] | null; inspected: boolean;
};
type ChatInspection = {
  id: string; orderDate: string | null; name: string; phone: string; address: string; products: string[];
  draftStatus: Draft['status'] | null;
};

// ── Helpers ──────────────────────────────────────────────────────────────────

const C = { ink: '#202124', muted: '#68707a', line: '#e4e8ef', blue: '#2563eb', green: '#16864d', amber: '#b46a08', red: '#c23a3a' };
const input: React.CSSProperties = { width: '100%', padding: '8px 10px', border: '1px solid #d9dee6', borderRadius: 6, fontSize: '0.85rem', fontFamily: 'inherit', boxSizing: 'border-box', background: '#fff' };
const label: React.CSSProperties = { fontSize: '0.72rem', fontWeight: 600, color: C.muted, display: 'block', marginBottom: 3 };
const btn = (bg: string, fg = '#fff', border = bg): React.CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 7, border: `1px solid ${border}`,
  background: bg, color: fg, fontWeight: 700, fontSize: '0.83rem', cursor: 'pointer', fontFamily: 'inherit',
});

const dhakaTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', weekday: 'short' });
const shiftDay = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 864e5).toISOString().slice(0, 10);
const money = (n: number) => `৳${Math.round(n).toLocaleString()}`;

function problems(d: { name: string; phone: string; address: string; delivery: number; orderType: 'new' | 'exchange'; customTotal: string; items: Line[] }, catalog: Product[]): string | null {
  if (!d.name.trim()) return 'Add the customer name';
  if (!/^01[3-9]\d{8}$/.test(d.phone.replace(/\D/g, '').replace(/^880?(?=1)/, '0'))) return 'Phone must be 11 digits starting with 01';
  if (!d.address.trim()) return 'Add the address';
  const hasCustom = d.customTotal.trim() !== '' && Number.isFinite(Number(d.customTotal)) && Number(d.customTotal) >= 0;
  if (d.orderType !== 'exchange' && !hasCustom && !d.delivery) return 'Choose the delivery charge';
  if (!d.items.length) return 'Add a product';
  for (const i of d.items) {
    if (!i.productId) return 'Pick the product from the list';
    const p = catalog.find((x) => x.id === i.productId);
    if (p?.variations.length && !i.variationId) return `Pick a size for ${p.name}`;
  }
  return null;
}

function draftCod(d: Pick<Draft, 'items' | 'delivery_charge' | 'order_type' | 'custom_total'>): number {
  if (d.custom_total !== null && d.custom_total !== undefined && Number.isFinite(Number(d.custom_total))) {
    return Math.max(0, Number(d.custom_total));
  }
  const delivery = Number(d.delivery_charge || 0);
  if (d.order_type === 'exchange') return delivery;
  const itemsTotal = (d.items ?? []).reduce((s, i) => s + Number(i.price || 0) * Number(i.qty || 1), 0);
  return itemsTotal + delivery;
}

function resolveLineDisplay(line: Line, catalog: Product[]) {
  const raw = (line.product || '').trim();
  const suffix = raw.match(/\s+-\s+([A-Za-z0-9]{1,5})$/);
  const size = (line.size || suffix?.[1] || '').toUpperCase() || undefined;
  const name = suffix && size && suffix[1].toUpperCase() === size ? raw.slice(0, suffix.index).trim() : raw;
  const match = (line.productId ? catalog.find((p) => p.id === line.productId) : undefined)
    ?? catalog.find((p) => p.name.toLowerCase() === name.toLowerCase());
  return { name: name || 'Product', size, qty: Math.max(1, Number(line.qty) || 1), image: match?.image || null };
}

function InboxOrderItems({ items, catalog }: { items: Line[]; catalog: Product[] }) {
  if (!items.length) return <span style={{ color: C.muted, fontSize: '0.78rem' }}>—</span>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 210 }}>
      {items.map((line, i) => {
        const { name, size, qty, image } = resolveLineDisplay(line, catalog);
        return (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {image ? (
              <img src={image} alt={name} style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 6, border: '1px solid #e2e8f0', flexShrink: 0, background: '#f8fafc' }} />
            ) : (
              <div style={{ width: 38, height: 38, borderRadius: 6, border: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: '#94a3b8' }}>
                <Package size={15} />
              </div>
            )}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: '0.8rem', fontWeight: 600, color: '#1e293b', lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={name}>
                {name}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 2, flexWrap: 'wrap' }}>
                {size && (
                  <span style={{ fontSize: '0.67rem', fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#f1f5f9', color: '#334155', border: '1px solid #e2e8f0' }}>
                    {size}
                  </span>
                )}
                <span style={{
                  fontSize: '0.67rem', fontWeight: 700, padding: '1px 6px', borderRadius: 4,
                  background: qty > 1 ? '#fef3c7' : '#eff6ff',
                  color: qty > 1 ? '#92400e' : '#1d4ed8',
                }}>
                  Qty {qty}
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ConfirmedOrdersTable({
  orders, catalog, selected, onToggle, onToggleAll, onBookOne, busyId, showDate, onJumpDay,
}: {
  orders: Draft[];
  catalog: Product[];
  selected: string[];
  onToggle: (id: string) => void;
  onToggleAll: (ids: string[]) => void;
  onBookOne: (id: string) => void;
  busyId: string | null;
  showDate?: boolean;
  onJumpDay?: (day: string) => void;
}) {
  const readyIds = orders.filter((d) => !d.pathao_consignment_id).map((d) => d.id);
  const allReadySelected = readyIds.length > 0 && readyIds.every((id) => selected.includes(id));

  return (
    <>
      <div className="ibx-mobile-cards" style={{ background: '#fff', border: `1px solid ${C.line}`, borderRadius: 12, overflow: 'hidden' }}>
        {orders.map((d) => {
          const cod = draftCod(d);
          const canBook = !d.pathao_consignment_id;
          const isSel = selected.includes(d.id);
          const refLabel = d.order_number || (d.woo_order_id ? `#${d.woo_order_id}` : '');
          return (
            <div key={d.id} style={{ padding: 14, borderBottom: `1px solid ${C.line}`, background: isSel ? '#eff6ff' : undefined, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {canBook && <input type="checkbox" checked={isSel} onChange={() => onToggle(d.id)} style={{ width: 16, height: 16 }} />}
                <strong style={{ fontSize: '0.9rem', color: C.ink }}>{d.name || d.fb_name || 'Customer'}</strong>
                {refLabel && <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '1px 7px', borderRadius: 99, background: '#f1f5f9', color: '#334155' }}>{refLabel}</span>}
                {d.order_type === 'exchange' && <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '1px 7px', borderRadius: 99, background: '#fef3c7', color: '#92400e' }}>Exchange</span>}
                <span style={{ marginLeft: 'auto', fontWeight: 800, fontSize: '0.92rem', color: C.ink }}>{money(cod)}</span>
              </div>
              <div style={{ fontSize: '0.78rem', color: C.muted, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <a href={`tel:${d.phone}`} style={{ color: C.blue, fontFamily: 'monospace', textDecoration: 'none' }}>{d.phone || '—'}</a>
                <span>· {d.address || '—'}</span>
              </div>
              <InboxOrderItems items={d.items ?? []} catalog={catalog} />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 4 }}>
                <span style={{ fontSize: '0.72rem', color: C.green, fontWeight: 600 }}>
                  {d.stock_deducted ? 'Stock deducted' : 'Confirmed'}{showDate ? ` · ${dayLabel(d.order_date)}` : ''}
                </span>
                {d.pathao_consignment_id ? (
                  <span style={{ fontSize: '0.74rem', fontWeight: 700, padding: '4px 9px', borderRadius: 7, background: '#eef4ff', color: C.blue, border: '1px solid #bfdbfe', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Truck size={12} /> {d.pathao_status || 'Booked'} · {d.pathao_consignment_id}
                  </span>
                ) : (
                  <button type="button" onClick={() => onBookOne(d.id)} disabled={!!busyId} style={{ ...btn('#e11d48'), padding: '6px 12px', fontSize: '0.78rem' }}>
                    {busyId === d.id ? <Loader2 size={13} className="spin" /> : <Truck size={13} />} Send to Pathao
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="table-wrap ibx-desktop-table" style={{ background: '#fff', border: `1px solid ${C.line}`, borderRadius: 12, boxShadow: '0 1px 3px rgba(0,0,0,0.04)', overflowX: 'auto' }}>
        <table style={{ width: '100%', minWidth: 980, borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={{ width: 38, padding: '10px 12px' }}>
                {readyIds.length > 0 && (
                  <input type="checkbox" aria-label="Select all ready" checked={allReadySelected}
                    onChange={() => onToggleAll(allReadySelected ? [] : readyIds)} />
                )}
              </th>
              <th style={{ textAlign: 'left', padding: '10px 12px' }}>Order</th>
              <th style={{ textAlign: 'left', padding: '10px 12px' }}>Customer</th>
              <th style={{ textAlign: 'left', padding: '10px 12px' }}>Address</th>
              <th style={{ textAlign: 'left', padding: '10px 12px' }}>Products</th>
              <th style={{ textAlign: 'right', padding: '10px 12px' }}>COD</th>
              <th style={{ textAlign: 'right', padding: '10px 14px' }}>Pathao</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((d) => {
              const cod = draftCod(d);
              const canBook = !d.pathao_consignment_id;
              const isSel = selected.includes(d.id);
              const refLabel = d.order_number || (d.woo_order_id ? `#${d.woo_order_id}` : 'IBX');
              return (
                <tr key={d.id} style={{ borderTop: `1px solid ${C.line}`, background: isSel ? '#eff6ff' : undefined }}>
                  <td style={{ padding: '10px 12px', verticalAlign: 'middle' }}>
                    {canBook && (
                      <input type="checkbox" checked={isSel} onChange={() => onToggle(d.id)} aria-label={`Select ${refLabel}`} style={{ width: 15, height: 15, cursor: 'pointer' }} />
                    )}
                  </td>
                  <td style={{ padding: '10px 12px', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontWeight: 700, fontSize: '0.82rem', color: C.ink, fontFamily: 'monospace' }}>{refLabel}</span>
                      {d.order_type === 'exchange' && (
                        <span style={{ fontSize: '0.67rem', fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#fef3c7', color: '#92400e' }}>Exchange</span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: C.muted, marginTop: 2 }}>
                      {showDate && onJumpDay ? (
                        <button type="button" onClick={() => onJumpDay(d.order_date)}
                          style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: C.blue, fontSize: '0.72rem', fontWeight: 600, fontFamily: 'inherit' }}>
                          {dayLabel(d.order_date)}
                        </button>
                      ) : (d.confirmed_at ? dhakaTime(d.confirmed_at) : '')}
                    </div>
                  </td>
                  <td style={{ padding: '10px 12px', verticalAlign: 'middle', maxWidth: 180 }}>
                    <div style={{ fontWeight: 600, fontSize: '0.85rem', color: C.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={d.name || d.fb_name || ''}>
                      {d.name || d.fb_name || 'Customer'}
                    </div>
                    <a href={`tel:${d.phone}`} style={{ fontSize: '0.78rem', color: C.blue, fontFamily: 'monospace', textDecoration: 'none' }}>
                      {d.phone || '—'}
                    </a>
                  </td>
                  <td style={{ padding: '10px 12px', verticalAlign: 'middle', maxWidth: 230 }}>
                    <div style={{ fontSize: '0.79rem', color: '#374151', lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} title={d.address || ''}>
                      {d.address || '—'}
                    </div>
                  </td>
                  <td style={{ padding: '10px 12px', verticalAlign: 'middle', maxWidth: 270 }}>
                    <InboxOrderItems items={d.items ?? []} catalog={catalog} />
                  </td>
                  <td style={{ padding: '10px 12px', verticalAlign: 'middle', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <div style={{ fontWeight: 800, fontSize: '0.88rem', color: C.ink }}>{money(cod)}</div>
                    {d.stock_deducted && <div style={{ fontSize: '0.68rem', color: C.green, fontWeight: 600, marginTop: 2 }}>Stock deducted</div>}
                  </td>
                  <td style={{ padding: '10px 14px', verticalAlign: 'middle', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {d.pathao_consignment_id ? (
                      <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                        <span style={{ fontSize: '0.76rem', fontWeight: 700, color: C.blue }}>{d.pathao_status || 'Booked'}</span>
                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', fontFamily: 'monospace', marginTop: 1 }}>{d.pathao_consignment_id}</span>
                      </div>
                    ) : (
                      <button type="button" onClick={() => onBookOne(d.id)} disabled={!!busyId}
                        style={{ ...btn('#e11d48'), padding: '6px 12px', fontSize: '0.77rem' }}>
                        {busyId === d.id ? <Loader2 size={13} className="spin" /> : <Truck size={13} />} Send to Pathao
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { data, status: res.status });
  return data as T;
}

// ── Putting a chat on a date (the app's version of a Business Suite date label) ─

async function setChatDate(conversationId: string, date: string | null) {
  return api<{ draft: Draft | null; day: string | null }>('/api/inbox-orders/chats', {
    method: 'POST', body: JSON.stringify({ conversationId, date }),
  });
}

function DateSetter({ conversationId, current, today, onSet, compact = false, canClear = true }: {
  conversationId: string; current: string | null; today: string; compact?: boolean; canClear?: boolean;
  onSet: (r: { draft: Draft | null; day: string | null }, chosen: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = async (date: string | null) => {
    setBusy(true); setError('');
    try { onSet(await setChatDate(conversationId, date), date); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const chip = (d: string, t: string) => (
    <button type="button" disabled={busy} onClick={() => set(d)}
      style={{ ...btn(current === d ? '#ede9fe' : '#fff', current === d ? '#5b21b6' : C.ink, current === d ? '#c4b5fd' : C.line), padding: '4px 9px', fontSize: '0.76rem', fontWeight: current === d ? 700 : 500 }}>
      {t}
    </button>
  );
  return (
    <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
      {busy ? <Loader2 size={14} className="spin" color={C.muted} /> : <CalendarDays size={14} color="#5b21b6" />}
      {!compact && today && chip(today, 'Today')}
      {!compact && today && chip(shiftDay(today, 1), 'Tomorrow')}
      <input type="date" value={current ?? ''} disabled={busy} aria-label="Order date"
        onChange={(e) => e.target.value && set(e.target.value)}
        style={{ ...input, width: 'auto', padding: '3px 6px', fontSize: '0.78rem', borderColor: current ? '#c4b5fd' : '#d9dee6' }} />
      {current && canClear && (
        <button type="button" disabled={busy} onClick={() => set(null)} title="Take the date off" aria-label="Take the date off"
          style={{ border: 'none', background: 'none', cursor: 'pointer', color: C.muted, padding: 2, display: 'inline-flex' }}>
          <X size={14} />
        </button>
      )}
      {error && <span style={{ fontSize: '0.75rem', color: C.red, width: '100%' }}>{error}</span>}
    </div>
  );
}

// ── Product picker ───────────────────────────────────────────────────────────

function ProductPicker({ catalog, value, onPick }: { catalog: Product[]; value?: number; onPick: (p: Product) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const wrap = useRef<HTMLDivElement>(null);
  const current = catalog.find((p) => p.id === value);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const hits = catalog.filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div ref={wrap} style={{ position: 'relative' }}>
      <button type="button" onClick={() => setOpen((o) => !o)}
        style={{ ...input, display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left', cursor: 'pointer', borderColor: current ? '#d9dee6' : '#f0b5b5', minHeight: 38 }}>
        {current?.image && <img src={current.image} alt="" style={{ width: 26, height: 26, objectFit: 'cover', borderRadius: 4 }} />}
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: current ? C.ink : C.red }}>
          {current ? current.name : 'Pick product…'}
        </span>
        <Search size={13} color="#9ca3af" />
      </button>
      {open && (
        <div style={{ position: 'absolute', zIndex: 50, top: '100%', left: 0, right: 0, minWidth: 260, marginTop: 3, background: '#fff', border: `1px solid ${C.line}`, borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.12)' }}>
          <div style={{ padding: 6, borderBottom: `1px solid ${C.line}` }}>
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products…" style={{ ...input, padding: '6px 8px' }} />
          </div>
          <div style={{ maxHeight: 280, overflowY: 'auto' }}>
            {hits.map((p) => (
              <button key={p.id} type="button" onClick={() => { onPick(p); setOpen(false); setQ(''); }}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '6px 10px', border: 'none', background: p.id === value ? '#eef4ff' : 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', opacity: p.inStock ? 1 : 0.55 }}>
                {p.image ? <img src={p.image} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 5, flexShrink: 0 }} /> : <span style={{ width: 40, height: 40, background: '#f1f5f9', borderRadius: 5, flexShrink: 0 }} />}
                <span style={{ flex: 1, minWidth: 0, fontSize: '0.82rem', fontWeight: 600, color: C.ink }}>
                  {p.name}{!p.inStock && <span style={{ color: C.red, fontWeight: 500 }}> · sold out</span>}
                </span>
                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: C.blue }}>{money(p.price)}</span>
              </button>
            ))}
            {!hits.length && <div style={{ padding: 12, fontSize: '0.8rem', color: C.muted }}>No product matches “{q}”.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Chat excerpt ─────────────────────────────────────────────────────────────

function ChatExcerpt({ messages, detailsAt }: { messages: Msg[]; detailsAt: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const focus = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Open scrolled to the message with the phone number
    if (box.current && focus.current) box.current.scrollTop = Math.max(0, focus.current.offsetTop - box.current.offsetTop - 120);
  }, []);
  const focusAt = detailsAt ? new Date(detailsAt).getTime() : NaN;
  const focusId = messages.find((m) => !m.fromPage && new Date(m.at).getTime() === focusAt)?.id;
  return (
    <div ref={box} style={{ maxHeight: 420, overflowY: 'auto', background: '#f6f7f9', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
      {messages.map((m) => (
        <div key={m.id} ref={m.id === focusId ? focus : undefined} style={{ alignSelf: m.fromPage ? 'flex-end' : 'flex-start', maxWidth: '85%' }}>
          {(m.text || m.links.length > 0) && (
            <div style={{
              background: m.fromPage ? '#dbe7ff' : '#fff', border: m.id === focusId ? `2px solid ${C.amber}` : `1px solid ${C.line}`,
              borderRadius: 10, padding: '6px 10px', fontSize: '0.82rem', color: C.ink, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            }}>
              {m.text}
              {m.links.map((l) => (
                <a key={l.url} href={l.url} target="_blank" rel="noreferrer" style={{ display: 'block', color: C.blue, fontSize: '0.76rem', marginTop: m.text ? 4 : 0 }}>
                  🔗 {l.name || 'Shared link'}
                </a>
              ))}
            </div>
          )}
          {m.images.length > 0 && (
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: m.fromPage ? 'flex-end' : 'flex-start', marginTop: 2 }}>
              {m.images.map((src) => (
                <a key={src} href={src} target="_blank" rel="noreferrer">
                  <img src={src} alt="Photo from the chat" style={{ width: 110, height: 110, objectFit: 'cover', borderRadius: 8, border: `1px solid ${C.line}` }} />
                </a>
              ))}
            </div>
          )}
          <div style={{ fontSize: '0.66rem', color: '#9ca3af', textAlign: m.fromPage ? 'right' : 'left', marginTop: 1 }}>
            {m.fromPage ? 'Page · ' : ''}{dhakaTime(m.at)}
          </div>
        </div>
      ))}
      {!messages.length && <div style={{ fontSize: '0.8rem', color: C.muted }}>No messages saved for this chat.</div>}
    </div>
  );
}

// ── One draft ────────────────────────────────────────────────────────────────

function DraftCard({ draft, catalog, wooAdmin, today, storeId, selected, onToggleSelect, onChanged, onMoved }: {
  draft: Draft; catalog: Product[]; wooAdmin: string; today: string; storeId: number | null;
  selected: boolean; onToggleSelect: (id: string) => void;
  onChanged: (d: Draft) => void; onMoved: (conversationId: string, d: Draft | null, day: string | null) => void;
}) {
  const [name, setName] = useState(draft.name ?? '');
  const [phone, setPhone] = useState(draft.phone ?? '');
  const [address, setAddress] = useState(draft.address ?? '');
  const [city, setCity] = useState(draft.city ?? '');
  const [email, setEmail] = useState(draft.email ?? '');
  const [items, setItems] = useState<Line[]>(draft.items?.length ? draft.items : [{ product: '', qty: 1, price: 0 }]);
  const [delivery, setDelivery] = useState<number>(Number(draft.delivery_charge) || 0);
  const [orderType, setOrderType] = useState<'new' | 'exchange'>(draft.order_type === 'exchange' ? 'exchange' : 'new');
  const [customTotal, setCustomTotal] = useState<string>(
    draft.custom_total !== null && draft.custom_total !== undefined ? String(draft.custom_total) : '',
  );
  const [busy, setBusy] = useState<'' | 'save' | 'confirm' | 'confirm_pathao' | 'pathao' | 'skip'>('');
  const [error, setError] = useState('');
  const [dupAsk, setDupAsk] = useState<'' | 'confirm' | 'confirm_pathao'>('');
  const [dirty, setDirty] = useState(false);
  const touch = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); setError(''); };

  const customTotalVal = customTotal.trim() === '' ? null : Math.max(0, Math.round(Number(customTotal) || 0));
  const edits = () => ({ name, phone, address, city, email, items, delivery_charge: delivery, order_type: orderType, custom_total: customTotalVal });
  const blocker = problems({ name, phone, address, delivery, orderType, customTotal, items }, catalog);
  const itemsTotal = orderType === 'exchange' ? 0 : items.reduce((s, i) => s + i.price * i.qty, 0);
  const autoTotal = itemsTotal + delivery;
  const finalTotal = customTotalVal !== null ? customTotalVal : autoTotal;
  const photos = draft.excerpt.filter((m) => !m.fromPage).flatMap((m) => m.images).slice(-4);

  const setLine = (idx: number, patch: Partial<Line>) => touch(setItems)(items.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  const pickProduct = (idx: number, p: Product) => {
    const size = items[idx].size?.toUpperCase();
    const v = size ? p.variations.find((x) => x.size === size) : undefined;
    setLine(idx, { product: v ? `${p.name} - ${v.size}` : p.name, productId: p.id, variationId: v?.id, size: v?.size ?? size, price: v?.price || p.price });
  };
  const pickSize = (idx: number, p: Product, variationId: number) => {
    const v = p.variations.find((x) => x.id === variationId);
    if (v) setLine(idx, { product: `${p.name} - ${v.size}`, variationId: v.id, size: v.size, price: v.price || p.price });
  };

  const run = async (kind: 'save' | 'confirm' | 'confirm_pathao' | 'skip' | 'unskip', allowDuplicate = false) => {
    setBusy(kind === 'unskip' ? 'skip' : kind); setError('');
    try {
      const res = kind === 'confirm' || kind === 'confirm_pathao'
        ? await api<{ draft: Draft; pathaoError?: string | null }>(`/api/inbox-orders/${draft.id}/confirm`, {
            method: 'POST',
            body: JSON.stringify({ ...edits(), allowDuplicate, sendToPathao: kind === 'confirm_pathao', storeId: storeId ?? undefined }),
          })
        : await api<{ draft: Draft }>(`/api/inbox-orders/${draft.id}`, {
            method: 'PATCH',
            body: JSON.stringify(kind === 'save' ? edits() : kind === 'skip' ? { ...(dirty ? edits() : {}), status: 'skipped' } : { status: 'pending' }),
          });
      setDirty(false); setDupAsk('');
      onChanged(res.draft);
      if ('pathaoError' in res && res.pathaoError) setError(`Confirmed & stock deducted, but Pathao failed: ${res.pathaoError}`);
    } catch (e) {
      const err = e as Error & { data?: { error?: string } };
      if (err.data?.error === 'duplicate' && (kind === 'confirm' || kind === 'confirm_pathao')) setDupAsk(kind);
      else setError(err.message);
    } finally { setBusy(''); }
  };

  const bookPathao = async () => {
    setBusy('pathao'); setError('');
    try {
      const res = await api<{ drafts: Draft[] }>('/api/inbox-orders/pathao', {
        method: 'POST',
        body: JSON.stringify({ ids: [draft.id], storeId: storeId ?? undefined }),
      });
      if (res.drafts[0]) onChanged(res.drafts[0]);
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(''); }
  };

  // ── Confirmed / skipped: compact
  if (draft.status === 'confirmed' || draft.status === 'skipped' || draft.status === 'confirming') {
    const confirmed = draft.status === 'confirmed';
    const canBook = confirmed && !draft.pathao_consignment_id;
    const cod = draftCod(draft);
    const refLabel = draft.order_number || (draft.woo_order_id ? `#${draft.woo_order_id}` : '');
    return (
      <div style={{ background: '#fff', border: `1px solid ${C.line}`, borderRadius: 10, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        {canBook && (
          <input type="checkbox" checked={selected} onChange={() => onToggleSelect(draft.id)} aria-label="Select for Pathao" style={{ width: 16, height: 16, cursor: 'pointer' }} />
        )}
        {confirmed ? <CheckCircle size={18} color={C.green} /> : draft.status === 'confirming' ? <Loader2 size={18} color={C.amber} /> : <Undo2 size={18} color={C.muted} />}
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontWeight: 700, fontSize: '0.88rem', color: C.ink, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span>{draft.name || draft.fb_name || 'Customer'}</span>
            <span style={{ fontWeight: 500, color: C.muted }}>· {draft.phone || 'no phone'}</span>
            {refLabel && <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '1px 7px', borderRadius: 99, background: '#f1f5f9', color: '#334155' }}>{refLabel}</span>}
            {draft.order_type === 'exchange' && <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '1px 7px', borderRadius: 99, background: '#fef3c7', color: '#92400e' }}>Exchange</span>}
            {draft.stock_deducted && <span style={{ fontSize: '0.7rem', fontWeight: 600, padding: '1px 7px', borderRadius: 99, background: '#ecfdf5', color: '#166534' }}>Stock deducted</span>}
          </div>
          <div style={{ fontSize: '0.78rem', color: C.muted, marginTop: 2 }}>
            {confirmed
              ? <>Confirmed{draft.confirmed_by ? ` by ${draft.confirmed_by}` : ''}{draft.confirmed_at ? `, ${dhakaTime(draft.confirmed_at)}` : ''} · <b>{money(cod)}</b></>
              : draft.status === 'confirming' ? 'Confirming order — reload in a moment.' : 'Skipped — not an order.'}
            {' · '}{draft.items.map((i) => `${i.product}${i.qty > 1 ? ` ×${i.qty}` : ''}`).filter(Boolean).join(', ')}
            {confirmed && draft.address ? ` · ${draft.address}` : ''}
          </div>
        </div>
        {confirmed && draft.pathao_consignment_id && (
          <span style={{ fontSize: '0.76rem', fontWeight: 700, padding: '5px 10px', borderRadius: 8, background: '#eef4ff', color: C.blue, border: '1px solid #bfdbfe', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Truck size={13} /> {draft.pathao_status || 'Booked'} · {draft.pathao_consignment_id}
          </span>
        )}
        {canBook && (
          <button type="button" onClick={bookPathao} disabled={!!busy} style={btn('#e11d48')}>
            {busy === 'pathao' ? <Loader2 size={13} className="spin" /> : <Truck size={13} />} Send to Pathao
          </button>
        )}
        {confirmed && wooAdmin && draft.woo_order_id && (
          <a href={`${wooAdmin}/wp-admin/post.php?post=${draft.woo_order_id}&action=edit`} target="_blank" rel="noreferrer" style={{ ...btn('#fff', C.blue, C.line), textDecoration: 'none' }}>
            Open on website <ExternalLink size={13} />
          </a>
        )}
        {draft.status === 'skipped' && (
          <button type="button" onClick={() => run('unskip')} disabled={!!busy} style={btn('#fff', C.ink, C.line)}>
            {busy ? <Loader2 size={13} className="spin" /> : <Undo2 size={13} />} Undo skip
          </button>
        )}
        {error && <div style={{ width: '100%', color: C.red, fontSize: '0.8rem' }}>{error}</div>}
      </div>
    );
  }

  // ── Pending: full review card
  return (
    <div className="ibx-card" style={{ background: '#fff', border: `1px solid ${C.line}`, borderRadius: 10, padding: 16 }}>
      <div className="ibx-card-head" style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
        <MessageCircle size={18} color={C.blue} />
        <strong style={{ fontSize: '0.95rem', color: C.ink }}>{draft.fb_name || 'Facebook customer'}</strong>
        <span style={{ fontSize: '0.75rem', color: C.muted }}>{draft.details_at ? `sent details ${dhakaTime(draft.details_at)}` : ''}</span>
        {draft.date_source === 'tag' && (
          <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: '#ede9fe', color: '#5b21b6' }}>Dated for this day</span>
        )}
        <span style={{ flex: 1 }} />
        <DateSetter compact canClear={draft.date_source === 'tag'} conversationId={draft.conversation_id} current={draft.order_date} today={today}
          onSet={(r) => onMoved(draft.conversation_id, r.draft, r.day)} />
        {draft.chat_link && (
          <a href={draft.chat_link} target="_blank" rel="noreferrer" style={{ fontSize: '0.8rem', color: C.blue, display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
            Open chat <ExternalLink size={12} />
          </a>
        )}
      </div>

      <div className="ibx-grid">
        <ChatExcerpt messages={draft.excerpt} detailsAt={draft.details_at} />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
          {draft.duplicate_of?.length ? (
            <div style={{ background: '#fdecec', border: '1px solid #f5c2c2', borderRadius: 8, padding: '8px 10px', fontSize: '0.8rem', color: '#8f1f1f' }}>
              <b>Possible duplicate:</b> this phone already has website order{draft.duplicate_of.length > 1 ? 's' : ''}{' '}
              {draft.duplicate_of.map((o, i) => (
                <span key={o.id}>{i ? ', ' : ''}
                  {wooAdmin ? <a href={`${wooAdmin}/wp-admin/post.php?post=${o.id}&action=edit`} target="_blank" rel="noreferrer" style={{ color: '#8f1f1f', fontWeight: 700 }}>#{o.id}</a> : <b>#{o.id}</b>}
                  {' '}({dhakaTime(o.date)}, {o.status}, ৳{o.total})
                </span>
              ))}.
            </div>
          ) : null}
          {draft.notes.length > 0 && (
            <ul style={{ margin: 0, padding: '8px 10px 8px 26px', background: '#fff7e8', border: '1px solid #f3d9a6', borderRadius: 8, fontSize: '0.79rem', color: '#7a4a05' }}>
              {draft.notes.map((n) => <li key={n}>{n}</li>)}
            </ul>
          )}

          <div className="ibx-two">
            <div><label style={label}>Name</label><input value={name} onChange={(e) => touch(setName)(e.target.value)} style={{ ...input, borderColor: name ? '#d9dee6' : '#f0b5b5' }} /></div>
            <div><label style={label}>Phone</label><input value={phone} onChange={(e) => touch(setPhone)(e.target.value)} inputMode="tel" style={{ ...input, borderColor: /^01[3-9]\d{8}$/.test(phone) ? '#d9dee6' : '#f0b5b5' }} /></div>
          </div>
          <div><label style={label}>Address</label><textarea value={address} onChange={(e) => touch(setAddress)(e.target.value)} rows={2} style={{ ...input, resize: 'vertical', borderColor: address ? '#d9dee6' : '#f0b5b5' }} /></div>
          <div className="ibx-two">
            <div><label style={label}>City / district</label><input value={city} onChange={(e) => touch(setCity)(e.target.value)} style={input} /></div>
            <div><label style={label}>Email (optional)</label><input value={email} onChange={(e) => touch(setEmail)(e.target.value)} type="email" style={input} /></div>
          </div>

          <div>
            <label style={label}>Products</label>
            {photos.length > 0 && !items.every((i) => i.productId) && (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.72rem', color: C.muted }}>Customer sent:</span>
                {photos.map((src) => <a key={src} href={src} target="_blank" rel="noreferrer"><img src={src} alt="" style={{ width: 52, height: 52, objectFit: 'cover', borderRadius: 6, border: `1px solid ${C.line}` }} /></a>)}
              </div>
            )}
            {items.map((line, idx) => {
              const p = catalog.find((x) => x.id === line.productId);
              return (
                <div key={idx} className="ibx-line" style={{ border: `1px solid ${C.line}`, borderRadius: 8, padding: 8, marginBottom: 6 }}>
                  <div style={{ minWidth: 0 }}><ProductPicker catalog={catalog} value={line.productId} onPick={(prod) => pickProduct(idx, prod)} /></div>
                  {p && p.variations.length > 0 ? (
                    <select value={line.variationId ?? ''} onChange={(e) => pickSize(idx, p, Number(e.target.value))}
                      style={{ ...input, borderColor: line.variationId ? '#d9dee6' : '#f0b5b5' }}>
                      <option value="">{line.size ? `Size ${line.size}?` : 'Size…'}</option>
                      {p.variations.map((v) => (
                        <option key={v.id} value={v.id}>{v.size} — {v.inStock ? `${v.stock ?? ''} left` : 'out of stock'}</option>
                      ))}
                    </select>
                  ) : <span style={{ fontSize: '0.78rem', color: C.muted, alignSelf: 'center' }}>{line.size ? `Size ${line.size}` : ''}</span>}
                  <input type="number" min={1} value={line.qty} onChange={(e) => setLine(idx, { qty: Math.max(1, Number(e.target.value) || 1) })} aria-label="Quantity" style={{ ...input, textAlign: 'center' }} />
                  <span style={{ fontWeight: 700, fontSize: '0.85rem', color: orderType === 'exchange' ? C.muted : C.ink, alignSelf: 'center', textAlign: 'right' }}>
                    {orderType === 'exchange' ? '৳0' : line.price ? money(line.price * line.qty) : '—'}
                  </span>
                  <button type="button" aria-label="Remove product" onClick={() => touch(setItems)(items.filter((_, i) => i !== idx))} disabled={items.length === 1}
                    style={{ border: 'none', background: 'none', cursor: items.length === 1 ? 'default' : 'pointer', color: items.length === 1 ? '#d1d5db' : C.red, padding: 4 }}>
                    <Trash2 size={15} />
                  </button>
                </div>
              );
            })}
            <button type="button" onClick={() => touch(setItems)([...items, { product: '', qty: 1, price: 0 }])} style={{ ...btn('#fff', C.blue, C.line), padding: '5px 10px', fontSize: '0.78rem' }}>
              <Plus size={13} /> Add product
            </button>
          </div>

          <div className="ibx-two">
            <div>
              <label style={label}>Order type</label>
              <div style={{ display: 'flex', gap: 6 }}>
                {([['new', 'New order'], ['exchange', 'Exchange (৳0 product)']] as const).map(([k, t]) => (
                  <button key={k} type="button" onClick={() => touch(setOrderType)(k)}
                    style={{ ...btn(orderType === k ? (k === 'exchange' ? '#fef3c7' : '#eef4ff') : '#fff', orderType === k ? (k === 'exchange' ? '#92400e' : C.blue) : C.ink, orderType === k ? (k === 'exchange' ? '#f59e0b' : C.blue) : C.line), padding: '6px 10px', fontSize: '0.78rem', fontWeight: orderType === k ? 700 : 500 }}>
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label style={label}>Delivery</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {[{ v: 80, t: 'Inside Dhaka' }, { v: 130, t: 'Outside Dhaka' }, ...(orderType === 'exchange' ? [{ v: 0, t: 'Free' }] : [])].map((o) => (
                  <button key={o.v} type="button" onClick={() => touch(setDelivery)(o.v)}
                    style={{ ...btn(delivery === o.v ? '#eef4ff' : '#fff', delivery === o.v ? C.blue : C.ink, delivery === o.v ? C.blue : (delivery || orderType === 'exchange' || customTotalVal !== null) ? C.line : '#f0b5b5'), padding: '6px 10px', fontSize: '0.78rem', fontWeight: delivery === o.v ? 700 : 500 }}>
                    {o.t}{o.v > 0 ? ` · ৳${o.v}` : ' · ৳0'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', borderTop: `1px solid ${C.line}`, paddingTop: 10 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: '0.8rem', color: C.muted }}>
                Cash to collect ({orderType === 'exchange' ? 'exchange · ৳0 product' : `products ${money(itemsTotal)}`} + delivery {money(delivery)})
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: C.muted }}>Custom total (৳):</span>
                <input type="number" min={0} value={customTotal} onChange={(e) => touch(setCustomTotal)(e.target.value)}
                  placeholder={String(autoTotal)} aria-label="Custom total"
                  style={{ ...input, width: 105, padding: '4px 8px', fontSize: '0.8rem', borderColor: customTotalVal !== null ? '#8b5cf6' : '#d9dee6' }} />
                {customTotalVal !== null && (
                  <button type="button" onClick={() => touch(setCustomTotal)('')} title="Reset to automatic total"
                    style={{ border: 'none', background: 'none', cursor: 'pointer', color: C.muted, padding: 2, display: 'inline-flex' }}>
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>
            <strong style={{ fontSize: '1.18rem', color: customTotalVal !== null ? '#5b21b6' : C.ink }}>{money(finalTotal)}</strong>
          </div>

          {dupAsk && (
            <div style={{ background: '#fdecec', border: '1px solid #f5c2c2', borderRadius: 8, padding: 10, fontSize: '0.82rem', color: '#8f1f1f', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <AlertTriangle size={15} /> This phone already has a website order. Confirm this inbox order too?
              <button type="button" onClick={() => run(dupAsk, true)} disabled={!!busy} style={btn(C.red)}>Yes, confirm anyway</button>
              <button type="button" onClick={() => setDupAsk('')} style={btn('#fff', C.ink, C.line)}>No</button>
            </div>
          )}
          {error && <div style={{ color: C.red, fontSize: '0.82rem', fontWeight: 600 }}>{error}</div>}

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => run('confirm')} disabled={!!blocker || !!busy}
              title={blocker ?? 'Confirm order & deduct WooCommerce stock (does not create a WooCommerce order)'}
              style={{ ...btn(blocker ? '#9ccfb2' : C.green), cursor: blocker ? 'not-allowed' : 'pointer' }}>
              {busy === 'confirm' ? <Loader2 size={14} className="spin" /> : <CheckCircle size={14} />} Confirm order
            </button>
            <button type="button" onClick={() => run('confirm_pathao')} disabled={!!blocker || !!busy}
              title={blocker ?? 'Confirm, deduct WooCommerce stock, and book Pathao immediately'}
              style={{ ...btn(blocker ? '#f4a3b5' : '#e11d48'), cursor: blocker ? 'not-allowed' : 'pointer' }}>
              {busy === 'confirm_pathao' ? <Loader2 size={14} className="spin" /> : <Truck size={14} />} Confirm &amp; send to Pathao
            </button>
            <button type="button" onClick={() => run('skip')} disabled={!!busy} style={btn('#fff', C.ink, C.line)}>
              {busy === 'skip' ? <Loader2 size={14} className="spin" /> : null} Skip — not an order
            </button>
            {dirty && (
              <button type="button" onClick={() => run('save')} disabled={!!busy} style={btn('#fff', C.blue, C.line)}>
                {busy === 'save' ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save changes
              </button>
            )}
            {blocker && <span style={{ fontSize: '0.78rem', color: C.amber, fontWeight: 600 }}>{blocker}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── All chats: give any chat a date ─────────────────────────────────────────

function ChatsPanel({ today, onDated, onOpenDay }: {
  today: string;
  onDated: (day: string | null) => void;
  onOpenDay: (day: string) => void;
}) {
  const [days, setDays] = useState(3);
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [inspectProgress, setInspectProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'phone' | 'dated' | 'messenger' | 'instagram'>('all');
  const runIdRef = useRef(0);

  const load = useCallback(async (d: number) => {
    const runId = ++runIdRef.current;
    setLoading(true); setError(''); setInspectProgress(null);
    try {
      const list = (await api<{ chats: ChatSummary[] }>(`/api/inbox-orders/chats?days=${d}`)).chats;
      if (runId !== runIdRef.current) return;
      setChats(list);
      setLoading(false);

      // Background-enrich uninspected chats in small batches so customer phone/name/products appear progressively
      const pending = list.filter((c) => !c.inspected).map((c) => c.id);
      if (!pending.length) return;
      setInspectProgress({ done: 0, total: pending.length });
      for (let i = 0; i < pending.length; i += 12) {
        if (runId !== runIdRef.current) return;
        const chunk = pending.slice(i, i + 12);
        try {
          const { inspected } = await api<{ inspected: ChatInspection[] }>('/api/inbox-orders/chats', {
            method: 'POST', body: JSON.stringify({ inspect: chunk }),
          });
          if (runId !== runIdRef.current) return;
          const byId = new Map(inspected.map((x) => [x.id, x]));
          setChats((prev) => prev?.map((c) => {
            const info = byId.get(c.id);
            return info ? { ...c, ...info, inspected: true } : c;
          }) ?? null);
        } catch {
          // Keep going if one batch fails
        }
        setInspectProgress({ done: Math.min(pending.length, i + chunk.length), total: pending.length });
      }
      if (runId === runIdRef.current) setInspectProgress(null);
    } catch (e) {
      if (runId === runIdRef.current) setError((e as Error).message);
    } finally {
      if (runId === runIdRef.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    load(days);
    return () => { runIdRef.current++; };
  }, [days, load]);

  const q = query.trim().toLowerCase();
  const shown = (chats ?? []).filter((c) => {
    if (filter === 'phone' && !c.phone && !c.chosenDate) return false;
    if (filter === 'dated' && !c.chosenDate) return false;
    if (filter === 'messenger' && c.platform !== 'messenger') return false;
    if (filter === 'instagram' && c.platform !== 'instagram') return false;
    if (!q) return true;
    return [c.fbName, c.name, c.phone, c.address, c.lastMessage, ...c.products].some((v) => v.toLowerCase().includes(q));
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220, fontSize: '0.82rem', color: C.muted }}>
            Pick a date on any chat and its order moves to that day (like a Business Suite label).
            {inspectProgress && (
              <span style={{ marginLeft: 8, color: C.blue, fontWeight: 600 }}>
                Reading customer details… {inspectProgress.done}/{inspectProgress.total}
              </span>
            )}
          </div>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ ...input, width: 'auto' }}>
            {[1, 3, 7, 14].map((d) => <option key={d} value={d}>Last {d === 1 ? '24 hours' : `${d} days`}</option>)}
          </select>
          <button type="button" onClick={() => load(days)} disabled={loading} style={btn('#fff', C.blue, C.line)}>
            {loading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Reload
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 200, maxWidth: 320 }}>
            <Search size={14} color="#9ca3af" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, phone, message…"
              style={{ ...input, paddingLeft: 30, paddingRight: query ? 26 : 10 }} />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="Clear search"
                style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: C.muted, padding: 2 }}>
                <X size={13} />
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {([
              ['all', `All${chats ? ` (${chats.length})` : ''}`],
              ['phone', 'With phone'],
              ['dated', 'Dated'],
              ['messenger', 'Messenger'],
              ['instagram', 'Instagram'],
            ] as const).map(([k, t]) => (
              <button key={k} type="button" onClick={() => setFilter(k)}
                style={{ ...btn(filter === k ? '#eef4ff' : '#fff', filter === k ? C.blue : C.muted, filter === k ? '#bfdbfe' : C.line), padding: '5px 10px', fontSize: '0.76rem', fontWeight: filter === k ? 700 : 500 }}>
                {t}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && <div style={{ color: C.red, fontSize: '0.82rem', fontWeight: 600 }}>{error}</div>}
      {loading && !chats && <div style={{ padding: 30, textAlign: 'center', color: C.muted, fontSize: '0.85rem' }}><Loader2 size={18} className="spin" /> Loading chats…</div>}
      {shown.map((c) => (
        <div key={c.id} className="ibx-chat" style={{ background: '#fff', border: `1px solid ${c.chosenDate ? '#c4b5fd' : C.line}`, borderRadius: 10, padding: '10px 14px' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <strong style={{ fontSize: '0.9rem', color: C.ink }}>{c.fbName || 'Facebook customer'}</strong>
              <span style={{
                fontSize: '0.66rem', fontWeight: 700, padding: '1px 6px', borderRadius: 99,
                background: c.platform === 'instagram' ? '#fce7f3' : '#e0f2fe',
                color: c.platform === 'instagram' ? '#9d174d' : '#0369a1',
              }}>
                {c.platform === 'instagram' ? 'IG' : 'FB'}
              </span>
              <span style={{ fontSize: '0.72rem', color: C.muted }}>{dhakaTime(c.updatedAt)}</span>
              <a href={c.link} target="_blank" rel="noreferrer" style={{ fontSize: '0.74rem', color: C.blue, display: 'inline-flex', gap: 3, alignItems: 'center' }}>Open chat <ExternalLink size={11} /></a>
            </div>
            <div style={{ fontSize: '0.8rem', color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {c.lastFromPage ? 'You: ' : ''}{c.lastMessage || '—'}
            </div>
            {(c.name || c.phone || c.products.length > 0) && (
              <div style={{ fontSize: '0.78rem', color: C.ink, marginTop: 3 }}>
                {[c.name, c.phone, c.address, c.products.join(', ')].filter(Boolean).join(' · ')}
              </div>
            )}
            {c.orderDate && (
              <div style={{ fontSize: '0.72rem', marginTop: 3, color: c.chosenDate ? '#5b21b6' : C.muted, fontWeight: 600, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span>
                  Order on {dayLabel(c.orderDate)}{c.chosenDate ? '' : ' (day the phone number came)'}
                  {c.draftStatus === 'confirmed' ? ' · confirmed' : c.draftStatus === 'skipped' ? ' · skipped' : ''}
                </span>
                <button type="button" onClick={() => onOpenDay(c.orderDate!)}
                  style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: C.blue, fontSize: '0.72rem', fontWeight: 700, fontFamily: 'inherit' }}>
                  View draft →
                </button>
              </div>
            )}
          </div>
          <DateSetter conversationId={c.id} current={c.chosenDate} today={today}
            onSet={(r, chosen) => {
              setChats((list) => list?.map((x) => (x.id === c.id ? {
                ...x,
                chosenDate: chosen,
                orderDate: r.day,
                name: r.draft?.name ?? x.name,
                phone: r.draft?.phone ?? x.phone,
                address: r.draft?.address ?? x.address,
                products: r.draft?.items?.length ? r.draft.items.map((i) => i.product).filter(Boolean) : x.products,
                draftStatus: r.draft?.status ?? null,
                inspected: true,
              } : x)) ?? null);
              onDated(r.day);
            }} />
        </div>
      ))}
      {chats && !shown.length && <div className="panel" style={{ padding: 24, textAlign: 'center', color: C.muted, fontSize: '0.85rem' }}>No chats match.</div>}
    </div>
  );
}

// ── Confirmed inbox orders across all dates (separate from WooCommerce) ──────

function ConfirmedOrdersPanel({ stores, storeId, onStoreChange, onJumpDay }: {
  stores: PathaoStore[]; storeId: number | null; onStoreChange: (id: number) => void; onJumpDay: (day: string) => void;
}) {
  const [orders, setOrders] = useState<Draft[] | null>(null);
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'ready' | 'booked' | 'exchange' | 'new'>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      const r = await api<{ orders: Draft[]; catalog?: Product[] }>('/api/inbox-orders?confirmed=1');
      setOrders(r.orders);
      if (r.catalog) setCatalog(r.catalog);
    } catch (e) { setErr((e as Error).message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const refreshPathao = async () => {
    setRefreshing(true); setErr(''); setMsg('');
    try {
      const r = await api<{ checked: number; updated: number; drafts: Draft[] }>('/api/inbox-orders/pathao');
      const byId = new Map(r.drafts.map((d) => [d.id, d]));
      if (byId.size) setOrders((list) => list?.map((x) => byId.get(x.id) ?? x) ?? null);
      setMsg(`Checked ${r.checked} active parcel${r.checked === 1 ? '' : 's'} · ${r.updated} updated`);
    } catch (e) { setErr((e as Error).message); }
    finally { setRefreshing(false); }
  };

  const bookOne = async (id: string) => {
    setBookingId(id); setErr(''); setMsg('');
    try {
      const r = await api<{ succeeded: { consignmentId: string }[]; drafts: Draft[] }>('/api/inbox-orders/pathao', {
        method: 'POST', body: JSON.stringify({ ids: [id], storeId: storeId ?? undefined }),
      });
      const byId = new Map(r.drafts.map((d) => [d.id, d]));
      setOrders((list) => list?.map((x) => byId.get(x.id) ?? x) ?? null);
      setSelected((prev) => prev.filter((x) => x !== id));
      if (r.succeeded[0]) setMsg(`Sent to Pathao (${r.succeeded[0].consignmentId})`);
    } catch (e) { setErr((e as Error).message); }
    finally { setBookingId(null); }
  };

  const bookSelected = async () => {
    if (!selected.length) return;
    setBookingId('bulk'); setErr(''); setMsg('');
    try {
      const r = await api<{ succeeded: { id: string }[]; failed: { id: string; error: string }[]; drafts: Draft[] }>('/api/inbox-orders/pathao', {
        method: 'POST', body: JSON.stringify({ ids: selected, storeId: storeId ?? undefined }),
      });
      const byId = new Map(r.drafts.map((d) => [d.id, d]));
      setOrders((list) => list?.map((x) => byId.get(x.id) ?? x) ?? null);
      setSelected([]);
      setMsg(`Sent ${r.succeeded.length} order${r.succeeded.length === 1 ? '' : 's'} to Pathao`
        + (r.failed.length ? ` · ${r.failed.length} failed (${r.failed[0].error})` : ''));
    } catch (e) { setErr((e as Error).message); }
    finally { setBookingId(null); }
  };

  const q = query.trim().toLowerCase();
  const list = orders ?? [];
  const shown = list.filter((d) => {
    if (filter === 'ready' && d.pathao_consignment_id) return false;
    if (filter === 'booked' && !d.pathao_consignment_id) return false;
    if (filter === 'exchange' && d.order_type !== 'exchange') return false;
    if (filter === 'new' && d.order_type === 'exchange') return false;
    if (!q) return true;
    return [
      d.order_number ?? '', d.name ?? '', d.fb_name ?? '', d.phone ?? '', d.address ?? '',
      d.pathao_consignment_id ?? '', d.pathao_status ?? '',
      ...(d.items ?? []).map((i) => i.product),
    ].some((v) => v.toLowerCase().includes(q));
  });

  const stats = useMemo(() => {
    let ready = 0, booked = 0, exchanges = 0, codTotal = 0;
    for (const d of list) {
      if (d.pathao_consignment_id) booked++; else ready++;
      if (d.order_type === 'exchange') exchanges++;
      codTotal += draftCod(d);
    }
    return { total: list.length, ready, booked, exchanges, codTotal };
  }, [list]);
  const readyShownIds = shown.filter((d) => !d.pathao_consignment_id).map((d) => d.id);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220, fontSize: '0.82rem', color: C.muted }}>
            All confirmed Facebook &amp; Instagram orders (separate from WooCommerce). Stock was deducted on confirmation.
          </div>
          <button type="button" onClick={refreshPathao} disabled={refreshing || loading} style={btn('#fff', C.blue, C.line)}>
            {refreshing ? <Loader2 size={14} className="spin" /> : <Truck size={14} />} Refresh Pathao statuses
          </button>
          <button type="button" onClick={load} disabled={loading} style={btn('#fff', C.ink, C.line)}>
            {loading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Reload
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: '0.78rem' }}>
          <span style={{ padding: '4px 10px', borderRadius: 8, background: '#f8fafc', border: `1px solid ${C.line}` }}><b>{stats.total}</b> confirmed</span>
          <span style={{ padding: '4px 10px', borderRadius: 8, background: '#fff7ed', border: '1px solid #fed7aa', color: '#9a3412' }}><b>{stats.ready}</b> ready for Pathao</span>
          <span style={{ padding: '4px 10px', borderRadius: 8, background: '#eef4ff', border: '1px solid #bfdbfe', color: '#1d4ed8' }}><b>{stats.booked}</b> in Pathao</span>
          <span style={{ padding: '4px 10px', borderRadius: 8, background: '#fef3c7', border: '1px solid #fde68a', color: '#92400e' }}><b>{stats.exchanges}</b> exchanges</span>
          <span style={{ padding: '4px 10px', borderRadius: 8, background: '#ecfdf5', border: '1px solid #bbf7d0', color: '#166534' }}>COD total: <b>{money(stats.codTotal)}</b></span>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 200, maxWidth: 300 }}>
            <Search size={14} color="#9ca3af" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search order #, name, phone, Pathao ID…"
              style={{ ...input, paddingLeft: 30, paddingRight: query ? 26 : 10 }} />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="Clear search"
                style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: C.muted, padding: 2 }}>
                <X size={13} />
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {([
              ['all', `All (${list.length})`],
              ['ready', `Ready (${stats.ready})`],
              ['booked', `In Pathao (${stats.booked})`],
              ['exchange', 'Exchange'],
              ['new', 'New'],
            ] as const).map(([k, t]) => (
              <button key={k} type="button" onClick={() => setFilter(k)}
                style={{ ...btn(filter === k ? '#eef4ff' : '#fff', filter === k ? C.blue : C.muted, filter === k ? '#bfdbfe' : C.line), padding: '5px 10px', fontSize: '0.76rem', fontWeight: filter === k ? 700 : 500 }}>
                {t}
              </button>
            ))}
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {stores.length > 1 && (
              <select value={storeId ?? ''} onChange={(e) => onStoreChange(Number(e.target.value))} style={{ ...input, width: 'auto', padding: '6px 10px', fontSize: '0.78rem' }}>
                {stores.map((s) => <option key={s.storeId} value={s.storeId}>{s.storeName}{s.isDefaultStore ? ' (default)' : ''}</option>)}
              </select>
            )}
            {readyShownIds.length > 0 && (
              <button type="button" onClick={bookSelected} disabled={!selected.length || !!bookingId}
                style={btn(selected.length ? '#e11d48' : '#fda4af')}>
                {bookingId === 'bulk' ? <Loader2 size={14} className="spin" /> : <Truck size={14} />}
                Send to Pathao{selected.length ? ` (${selected.length})` : ''}
              </button>
            )}
          </div>
        </div>
        {msg && <div style={{ fontSize: '0.82rem', color: C.green, fontWeight: 600 }}>{msg}</div>}
        {err && <div style={{ fontSize: '0.82rem', color: C.red, fontWeight: 600 }}>{err}</div>}
      </div>

      {loading && !orders ? (
        <div style={{ padding: 30, textAlign: 'center', color: C.muted, fontSize: '0.85rem' }}><Loader2 size={18} className="spin" /> Loading confirmed orders…</div>
      ) : shown.length ? (
        <ConfirmedOrdersTable
          orders={shown}
          catalog={catalog}
          selected={selected}
          onToggle={(id) => setSelected((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])}
          onToggleAll={setSelected}
          onBookOne={bookOne}
          busyId={bookingId}
          showDate
          onJumpDay={onJumpDay}
        />
      ) : (
        <div className="panel" style={{ padding: 24, textAlign: 'center', color: C.muted, fontSize: '0.85rem' }}>No confirmed inbox orders match.</div>
      )}
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export function InboxOrdersView() {
  const [today, setToday] = useState('');
  const [date, setDate] = useState('');
  const [summary, setSummary] = useState<DaySummary>({});
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [wooAdmin, setWooAdmin] = useState('');
  const [tab, setTab] = useState<'pending' | 'confirmed' | 'skipped'>('pending');
  const [mode, setMode] = useState<'days' | 'confirmed' | 'chats'>('days');
  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [stores, setStores] = useState<PathaoStore[]>([]);
  const [storeId, setStoreId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ stores: PathaoStore[] }>('/api/pathao/stores')
      .then((r) => {
        setStores(r.stores ?? []);
        const def = r.stores?.find((s) => s.isDefaultStore) ?? r.stores?.[0];
        if (def) setStoreId(def.storeId);
      })
      .catch(() => {});
  }, []);

  const loadSummary = useCallback(async () => {
    const s = await api<{ today: string; days: DaySummary; wooAdmin?: string }>('/api/inbox-orders?summary=1');
    setSummary(s.days); setToday(s.today); if (s.wooAdmin) setWooAdmin(s.wooAdmin);
    return s.today;
  }, []);

  const loadDay = useCallback(async (d: string) => {
    setLoading(true); setError('');
    try {
      const r = await api<{ drafts: Draft[]; catalog: Product[]; wooAdmin?: string }>(`/api/inbox-orders?date=${d}`);
      setDrafts(r.drafts); setCatalog(r.catalog); if (r.wooAdmin) setWooAdmin(r.wooAdmin);
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    loadSummary().then((t) => setDate((d) => d || t)).catch((e) => setError((e as Error).message));
  }, [loadSummary]);
  useEffect(() => { if (date) { setMessage(''); setSelectedIds([]); loadDay(date); } }, [date, loadDay]);

  const sendToPathao = async (ids: string[], tag: string) => {
    if (!ids.length) return;
    setBookingId(tag); setError(''); setMessage('');
    try {
      const r = await api<{ succeeded: { id: string }[]; failed: { id: string; error: string }[]; drafts: Draft[] }>(
        '/api/inbox-orders/pathao',
        { method: 'POST', body: JSON.stringify({ ids, storeId: storeId ?? undefined }) },
      );
      const updated = new Map(r.drafts.map((d) => [d.id, d]));
      setDrafts((list) => list?.map((x) => updated.get(x.id) ?? x) ?? null);
      setSelectedIds((prev) => prev.filter((id) => !updated.has(id)));
      setMessage(`Sent ${r.succeeded.length} order${r.succeeded.length === 1 ? '' : 's'} to Pathao`
        + (r.failed.length ? ` · ${r.failed.length} failed (${r.failed[0].error})` : ''));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBookingId(null);
    }
  };

  const scan = async () => {
    setScanning(true); setError(''); setMessage('');
    try {
      const r = await api<{ chatsRead: number; found: number; added: number; updated: number; removed: number; failedChats: number }>(
        '/api/inbox-orders/scan', { method: 'POST', body: JSON.stringify({ date }) },
      );
      setMessage(`Read ${r.chatsRead} chats · ${r.found} order${r.found === 1 ? '' : 's'} on ${dayLabel(date)}`
        + (r.added ? ` · ${r.added} new` : '') + (r.removed ? ` · ${r.removed} moved to another date` : '')
        + (r.failedChats ? ` · ${r.failedChats} chats couldn't be read` : ''));
      await Promise.all([loadDay(date), loadSummary()]);
    } catch (e) { setError((e as Error).message); }
    finally { setScanning(false); }
  };

  const onChanged = (d: Draft) => {
    setDrafts((list) => list?.map((x) => (x.id === d.id ? d : x)) ?? null);
    loadSummary().catch(() => {});
  };
  const onMoved = (conversationId: string, d: Draft | null, day: string | null) => {
    // Moved to another day or cleared: drop it here; same day: refresh it
    setDrafts((list) => (list ?? []).flatMap((x) => (x.conversation_id === conversationId ? (d && d.order_date === date ? [d] : []) : [x])));
    if (day && day !== date) setMessage(`Moved to ${dayLabel(day)}.`);
    else if (!day) setMessage('Removed date tag.');
    loadSummary().catch(() => {});
  };

  const counts = useMemo(() => {
    const c = { pending: 0, confirmed: 0, skipped: 0 };
    for (const d of drafts ?? []) {
      if (d.status === 'confirmed') c.confirmed++; else if (d.status === 'skipped') c.skipped++; else c.pending++;
    }
    return c;
  }, [drafts]);
  const shown = (drafts ?? []).filter((d) => (tab === 'pending' ? d.status === 'pending' || d.status === 'confirming' : d.status === tab));
  const strip = today ? Array.from({ length: 14 }, (_, i) => shiftDay(today, -i)) : [];

  return (
    <section className="view" id="inbox-orders-view" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <style>{`
        .ibx-grid { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: 16px; align-items: start; }
        .ibx-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .ibx-line { display: grid; grid-template-columns: minmax(0, 1fr) 150px 58px 70px 28px; gap: 6px; align-items: start; }
        .ibx-days { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; scrollbar-width: thin; }
        .ibx-chat { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; }
        .ibx-mobile-cards { display: none; }
        .spin { animation: ibx-spin 1s linear infinite; }
        @keyframes ibx-spin { to { transform: rotate(360deg); } }
        @media (max-width: 900px) {
          .ibx-grid { grid-template-columns: minmax(0, 1fr); }
          .ibx-chat { grid-template-columns: minmax(0, 1fr); }
          .ibx-line { grid-template-columns: minmax(0, 1fr) 110px 52px; }
          .ibx-line > :nth-child(4) { grid-column: 1 / 3; text-align: left !important; }
        }
        @media (max-width: 760px) {
          .ibx-mobile-cards { display: block; }
          .ibx-desktop-table { display: none; }
        }
        @media (max-width: 520px) { .ibx-two { grid-template-columns: minmax(0, 1fr); } }
      `}</style>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 4, background: '#fff', borderRadius: 8, padding: 4, border: `1px solid ${C.line}`, width: 'fit-content', maxWidth: '100%', overflowX: 'auto' }}>
          {([['days', 'Orders by date'], ['confirmed', 'Confirmed orders'], ['chats', 'All chats']] as const).map(([k, t]) => (
            <button key={k} type="button" onClick={() => setMode(k)}
              style={{ padding: '6px 16px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: '0.83rem', fontFamily: 'inherit', whiteSpace: 'nowrap',
                fontWeight: mode === k ? 700 : 500, background: mode === k ? '#5b21b6' : 'transparent', color: mode === k ? '#fff' : '#6b7280' }}>
              {t}
            </button>
          ))}
        </div>
        <span style={{ fontSize: '0.78rem', color: C.muted }}>
          Separate from WooCommerce · deducts WooCommerce stock on confirm
        </span>
      </div>

      {mode === 'days' && (
        <div className="panel" style={{ padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="ibx-days" style={{ flex: 1, minWidth: 260 }}>
              {strip.map((d) => {
                const s = summary[d];
                const active = d === date;
                return (
                  <button key={d} type="button" onClick={() => setDate(d)}
                    style={{ flex: '0 0 auto', padding: '6px 10px', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                      border: `1px solid ${active ? C.blue : C.line}`, background: active ? '#eef4ff' : '#fff' }}>
                    <div style={{ fontSize: '0.76rem', fontWeight: 700, color: active ? C.blue : C.ink }}>{d === today ? 'Today' : dayLabel(d)}</div>
                    <div style={{ fontSize: '0.68rem', color: C.muted, whiteSpace: 'nowrap' }}>
                      {s ? <>{s.pending > 0 && <span style={{ color: C.amber, fontWeight: 700 }}>{s.pending} waiting</span>}{s.pending > 0 && s.confirmed > 0 ? ' · ' : ''}{s.confirmed > 0 && <span style={{ color: C.green }}>{s.confirmed} confirmed</span>}{!s.pending && !s.confirmed ? `${s.skipped} skipped` : ''}</> : 'not read'}
                    </div>
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input type="date" value={date} max={today ? shiftDay(today, 30) : undefined} onChange={(e) => e.target.value && setDate(e.target.value)} style={{ ...input, width: 'auto', padding: '6px 9px' }} />
              <button type="button" onClick={scan} disabled={scanning || !date} style={btn(C.blue)}>
                {scanning ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} {scanning ? 'Reading chats…' : 'Read inbox'}
              </button>
            </div>
          </div>
          {scanning && <p style={{ margin: '8px 0 0', fontSize: '0.8rem', color: C.muted }}>Reading every chat from the 6 days up to {dayLabel(date)} — this takes up to a minute.</p>}
          {message && <p style={{ margin: '8px 0 0', fontSize: '0.82rem', color: C.green, fontWeight: 600 }}>{message}</p>}
          {error && <p style={{ margin: '8px 0 0', fontSize: '0.82rem', color: C.red, fontWeight: 600 }}>{error}</p>}
        </div>
      )}

      {mode === 'chats' ? (
        <ChatsPanel
          today={today}
          onDated={() => { loadSummary().catch(() => {}); if (date) loadDay(date); }}
          onOpenDay={(d) => { setDate(d); setMode('days'); }}
        />
      ) : mode === 'confirmed' ? (
        <ConfirmedOrdersPanel
          stores={stores}
          storeId={storeId}
          onStoreChange={setStoreId}
          onJumpDay={(d) => { setDate(d); setMode('days'); }}
        />
      ) : (<>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 4, background: '#fff', borderRadius: 8, padding: 4, border: `1px solid ${C.line}`, width: 'fit-content', maxWidth: '100%', overflowX: 'auto' }}>
          {([['pending', 'Waiting'], ['confirmed', 'Confirmed'], ['skipped', 'Skipped']] as const).map(([k, t]) => (
            <button key={k} type="button" onClick={() => setTab(k)}
              style={{ padding: '6px 16px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: '0.83rem', fontFamily: 'inherit', whiteSpace: 'nowrap',
                fontWeight: tab === k ? 700 : 500, background: tab === k ? C.blue : 'transparent', color: tab === k ? '#fff' : '#6b7280' }}>
              {t} ({counts[k]})
            </button>
          ))}
        </div>

        {tab === 'confirmed' && shown.length > 0 && (() => {
          const readyIds = shown.filter((d) => !d.pathao_consignment_id).map((d) => d.id);
          return (readyIds.length > 0 || stores.length > 1) ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {stores.length > 1 && (
                <select value={storeId ?? ''} onChange={(e) => setStoreId(Number(e.target.value))} style={{ ...input, width: 'auto', padding: '6px 10px', fontSize: '0.8rem' }}>
                  {stores.map((s) => <option key={s.storeId} value={s.storeId}>{s.storeName}{s.isDefaultStore ? ' (default)' : ''}</option>)}
                </select>
              )}
              {readyIds.length > 0 && (
                <>
                  <button type="button" onClick={() => setSelectedIds(selectedIds.length === readyIds.length ? [] : readyIds)}
                    style={{ ...btn('#fff', C.ink, C.line), padding: '6px 12px' }}>
                    {selectedIds.length === readyIds.length ? 'Clear selection' : `Select ready (${readyIds.length})`}
                  </button>
                  <button type="button" onClick={() => sendToPathao(selectedIds, 'bulk')} disabled={!selectedIds.length || !!bookingId}
                    style={{ ...btn(selectedIds.length ? '#e11d48' : '#fda4af'), padding: '6px 14px' }}>
                    {bookingId === 'bulk' ? <Loader2 size={14} className="spin" /> : <Truck size={14} />}
                    Send to Pathao{selectedIds.length ? ` (${selectedIds.length})` : ''}
                  </button>
                </>
              )}
            </div>
          ) : null;
        })()}
      </div>

      {loading && !drafts ? (
        <div style={{ padding: 30, textAlign: 'center', color: C.muted, fontSize: '0.85rem' }}><Loader2 size={18} className="spin" /> Loading…</div>
      ) : tab === 'confirmed' ? (
        shown.length ? (
          <ConfirmedOrdersTable
            orders={shown}
            catalog={catalog}
            selected={selectedIds}
            onToggle={(id) => setSelectedIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])}
            onToggleAll={setSelectedIds}
            onBookOne={(id) => sendToPathao([id], id)}
            busyId={bookingId}
          />
        ) : (
          <div className="panel" style={{ padding: 28, textAlign: 'center', color: C.muted, fontSize: '0.85rem' }}>
            {drafts && drafts.length === 0
              ? <>No inbox orders saved for {date ? dayLabel(date) : 'this day'} yet. Press <b>Read inbox</b> to read the chats.</>
              : 'No confirmed orders for this day.'}
          </div>
        )
      ) : shown.length ? (
        shown.map((d) => (
          <DraftCard key={`${d.id}:${d.updated_at}`} draft={d} catalog={catalog} wooAdmin={wooAdmin} today={today}
            storeId={storeId}
            selected={selectedIds.includes(d.id)}
            onToggleSelect={(id) => setSelectedIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])}
            onChanged={onChanged} onMoved={onMoved} />
        ))
      ) : (
        <div className="panel" style={{ padding: 28, textAlign: 'center', color: C.muted, fontSize: '0.85rem' }}>
          {drafts && drafts.length === 0
            ? <>No inbox orders saved for {date ? dayLabel(date) : 'this day'} yet. Press <b>Read inbox</b> to read the chats.</>
            : tab === 'pending' ? 'Nothing waiting — every order for this day is confirmed or skipped.' : 'No skipped orders for this day.'}
        </div>
      )}
      </>)}
    </section>
  );
}
