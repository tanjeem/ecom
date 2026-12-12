'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageCircle, RefreshCw, Loader2, ExternalLink, CheckCircle, AlertTriangle,
  Trash2, Plus, Undo2, Save, Search, CalendarDays, X, Truck, Package, PackageCheck,
  Clock, Coins, Send, ChevronLeft, ChevronRight, ChevronDown,
} from 'lucide-react';
import { KpiCard, Segmented, LoadingState, EmptyState } from '@/components/Finance/ui';
import { PARCEL_STATUSES, parcelStatusColor } from '@/lib/orderStatus';

// ── Types (mirror lib/inbox) ─────────────────────────────────────────────────

type Variation = { id: number; size: string; price: number; inStock: boolean; stock: number | null };
type Product = { id: number; name: string; price: number; inStock: boolean; image?: string | null; variations: Variation[] };
type Line = { product: string; productId?: number; variationId?: number; size?: string; qty: number; price: number };
type Msg = { id: string; at: string; fromPage: boolean; text: string; images: string[]; links: { url: string; name?: string }[] };
type Draft = {
  id: string; conversation_id: string; order_date: string; date_source: 'auto' | 'tag'; details_at: string | null;
  fb_name: string | null; chat_link: string | null; status: 'pending' | 'confirming' | 'confirmed' | 'skipped' | 'cancelled' | 'trash';
  name: string | null; phone: string | null; address: string | null; city: string | null; email: string | null;
  items: Line[]; delivery_charge: number; order_type?: 'new' | 'exchange'; custom_total?: number | null; notes: string[]; excerpt: Msg[];
  duplicate_of: { id: number; number?: string; status: string; total: string; date: string }[] | null;
  woo_order_id: number | null; order_number: string | null; stock_deducted: boolean;
  pathao_consignment_id: string | null; pathao_status: string | null; pathao_delivery_fee: number | null; pathao_booked_at: string | null;
  confirmed_by: string | null; confirmed_at: string | null; updated_at: string;
};
type PathaoStore = { storeId: number; storeName: string; isDefaultStore: boolean };
type ChatSummary = {
  id: string; platform: 'messenger' | 'instagram'; fbName: string; link: string; updatedAt: string; lastMessage: string; lastFromPage: boolean;
  chosenDate: string | null; orderDate: string | null; name: string; phone: string; address: string; products: string[];
  draftStatus: Draft['status'] | null; inspected: boolean;
};
type ChatInspection = {
  id: string; orderDate: string | null; name: string; phone: string; address: string; products: string[];
  draftStatus: Draft['status'] | null;
};
type ConfirmedFilter = 'all' | 'ready' | 'booked' | 'exchange' | 'cancelled' | 'trash';
type QueueFilter = 'all' | 'ready' | 'skipped';
type DateFilterValue = 'all' | '7d' | string;

// ── Shared styling & helpers ─────────────────────────────────────────────────

const C = { ink: '#0f172a', muted: '#64748b', line: '#e2e7ee', blue: '#2563eb', green: '#16864d', amber: '#b46a08', red: '#c23a3a' };
const CTRL: React.CSSProperties = { height: 34, minHeight: 34, padding: '0 12px', fontSize: '0.8rem', borderRadius: 8, gap: 6 };
const TOOLBAR: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
  padding: '10px 12px', background: 'rgba(246,247,249,0.92)',
  border: '1px solid #e2e7ee', borderRadius: 12,
};
const SURFACE: React.CSSProperties = {
  background: '#fff', border: '1px solid #e2e7ee', borderRadius: 12, boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
};
const input: React.CSSProperties = { width: '100%', padding: '7px 10px', border: '1px solid #d9dee6', borderRadius: 8, fontSize: '0.83rem', fontFamily: 'inherit', boxSizing: 'border-box', background: '#fff' };
const label: React.CSSProperties = { fontSize: '0.68rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', marginBottom: 4 };
const btn = (bg: string, fg = '#fff', border = bg): React.CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '7px 13px', borderRadius: 8, border: `1px solid ${border}`,
  background: bg, color: fg, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
});

const dhakaTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const shortDayLabel = (d: string, today: string) => {
  if (!d) return '';
  if (today && d === today) return 'Today';
  if (today && d === shiftDay(today, -1)) return 'Yesterday';
  return new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
};
const shiftDay = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 864e5).toISOString().slice(0, 10);
const money = (n: number) => `৳${Math.round(n).toLocaleString()}`;

function matchesDateFilter(orderDate: string, filter: DateFilterValue, today: string): boolean {
  if (filter === 'all') return true;
  if (filter === '7d') {
    if (!today) return true;
    const min = shiftDay(today, -6);
    return orderDate >= min;
  }
  return orderDate === filter;
}

function problems(d: { name: string; phone: string; address: string; delivery: number; orderType: 'new' | 'exchange'; customTotal: string; items: Line[] }, catalog: Product[]): string | null {
  if (!d.name.trim()) return 'Add customer name';
  if (!/^01[3-9]\d{8}$/.test(d.phone.replace(/\D/g, '').replace(/^880?(?=1)/, '0'))) return 'Add 11-digit phone';
  if (!d.address.trim()) return 'Add address';
  const hasCustom = d.customTotal.trim() !== '' && Number.isFinite(Number(d.customTotal)) && Number(d.customTotal) >= 0;
  if (d.orderType !== 'exchange' && !hasCustom && !d.delivery) return 'Choose delivery charge';
  if (!d.items.length) return 'Add a product';
  for (const i of d.items) {
    if (!i.productId) return 'Pick product';
    const p = catalog.find((x) => x.id === i.productId);
    if (p?.variations.length && !i.variationId) return `Pick size for ${p.name.split('|')[0].trim()}`;
  }
  return null;
}

function draftBlocker(d: Draft, catalog: Product[]): string | null {
  return problems({
    name: d.name ?? '',
    phone: d.phone ?? '',
    address: d.address ?? '',
    delivery: Number(d.delivery_charge) || 0,
    orderType: d.order_type === 'exchange' ? 'exchange' : 'new',
    customTotal: d.custom_total !== null && d.custom_total !== undefined ? String(d.custom_total) : '',
    items: d.items ?? [],
  }, catalog);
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
  const size = (line.size || suffix?.[1] || '').toUpperCase();
  const cleanName = suffix && size && suffix[1].toUpperCase() === size
    ? raw.slice(0, suffix.index).trim()
    : raw;
  const product = catalog.find((p) => p.id === line.productId)
    ?? catalog.find((p) => cleanName && p.name.toLowerCase() === cleanName.toLowerCase());
  return { name: cleanName || product?.name || 'Product', size, qty: Number(line.qty || 1), image: product?.image ?? null };
}

function InboxOrderItems({ items, catalog }: { items: Line[]; catalog: Product[] }) {
  if (!items.length) return <span style={{ fontSize: '0.78rem', color: C.muted }}>No items</span>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 190 }}>
      {items.map((line, idx) => {
        const { name, size, qty, image } = resolveLineDisplay(line, catalog);
        return (
          <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {image ? (
              <img src={image} alt={name} style={{ width: 36, height: 36, objectFit: 'cover', borderRadius: 6, border: `1px solid ${C.line}`, flexShrink: 0, background: '#f8fafc' }} />
            ) : (
              <div style={{ width: 36, height: 36, borderRadius: 6, border: `1px solid ${C.line}`, background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: '#94a3b8' }}>
                <Package size={14} />
              </div>
            )}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: '0.79rem', fontWeight: 600, color: C.ink, lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={name}>
                {name}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 2, flexWrap: 'wrap' }}>
                {size && (
                  <span style={{ fontSize: '0.67rem', fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#f1f5f9', color: '#334155', border: `1px solid ${C.line}` }}>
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

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { data, status: res.status });
  return data as T;
}

// ── Visual Calendar + Presets Filter Popover ─────────────────────────────────

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function CalendarDateFilter({
  value,
  onChange,
  today,
  dateCounts,
}: {
  value: DateFilterValue;
  onChange: (next: DateFilterValue) => void;
  today: string;
  dateCounts: Record<string, number>;
}) {
  const [open, setOpen] = useState(false);
  const initialBase = (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : today) || new Date().toISOString().slice(0, 10);
  const [viewMonth, setViewMonth] = useState(() => initialBase.slice(0, 7));
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) setViewMonth(value.slice(0, 7));
    else if (today) setViewMonth(today.slice(0, 7));
  }, [value, today]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const monthCells = useMemo(() => {
    const [yStr, mStr] = viewMonth.split('-');
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    const first = new Date(Date.UTC(year, monthIdx, 1));
    const offset = (first.getUTCDay() + 6) % 7; // Monday = 0
    const start = new Date(Date.UTC(year, monthIdx, 1 - offset));
    const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getTime() + i * 864e5);
      cells.push({
        iso: d.toISOString().slice(0, 10),
        day: d.getUTCDate(),
        inMonth: d.getUTCMonth() === monthIdx,
      });
    }
    const labelMonth = first.toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });
    return { cells, labelMonth };
  }, [viewMonth]);

  const stepMonth = (delta: number) => {
    const [yStr, mStr] = viewMonth.split('-');
    const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
    setViewMonth(d.toISOString().slice(0, 7));
  };

  const activeText =
    value === 'all' ? 'All dates'
      : value === '7d' ? 'Last 7 days'
        : `${shortDayLabel(value, today)}${dateCounts[value] ? ` (${dateCounts[value]})` : ''}`;

  const isFiltered = value !== 'all';

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Filter by date or calendar"
        style={{
          height: 34, padding: '0 10px', borderRadius: 8,
          border: `1px solid ${isFiltered ? '#93c5fd' : '#d9dee6'}`,
          background: isFiltered ? '#eff6ff' : '#fff',
          color: isFiltered ? '#1d4ed8' : '#334155',
          fontSize: '0.8rem', fontWeight: isFiltered ? 700 : 600,
          display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontFamily: 'inherit',
          whiteSpace: 'nowrap',
        }}
      >
        <CalendarDays size={14} color={isFiltered ? '#2563eb' : '#64748b'} />
        <span>{activeText}</span>
        {isFiltered ? (
          <span
            role="button"
            tabIndex={0}
            aria-label="Reset date filter"
            onClick={(e) => { e.stopPropagation(); onChange('all'); setOpen(false); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onChange('all'); setOpen(false); } }}
            style={{ display: 'inline-flex', padding: 2, borderRadius: 99, color: '#2563eb' }}
          >
            <X size={12} />
          </span>
        ) : (
          <ChevronDown size={13} color="#94a3b8" />
        )}
      </button>

      {open && (
        <div
          className="ibx-cal-popover"
          style={{
            position: 'absolute', top: 'calc(100% + 6px)', left: 0, zIndex: 70,
            width: 292, maxWidth: 'calc(100vw - 24px)',
            background: '#fff', border: `1px solid ${C.line}`, borderRadius: 12,
            boxShadow: '0 12px 32px rgba(15,23,42,0.14)', padding: 12,
          }}
        >
          {/* Quick date presets */}
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 10, paddingBottom: 10, borderBottom: `1px solid ${C.line}` }}>
            {[
              { id: 'all', label: 'All dates' },
              ...(today ? [
                { id: today, label: 'Today' },
                { id: shiftDay(today, -1), label: 'Yesterday' },
                { id: '7d', label: 'Last 7 days' },
              ] : []),
            ].map((p) => {
              const active = value === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => { onChange(p.id); setOpen(false); }}
                  style={{
                    padding: '4px 9px', borderRadius: 7, fontSize: '0.73rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                    border: `1px solid ${active ? '#2563eb' : C.line}`,
                    background: active ? '#2563eb' : '#f8fafc',
                    color: active ? '#fff' : '#334155',
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          {/* Month header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <button type="button" onClick={() => stepMonth(-1)} aria-label="Previous month"
              style={{ width: 28, height: 28, borderRadius: 7, border: `1px solid ${C.line}`, background: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: C.ink }}>
              <ChevronLeft size={14} />
            </button>
            <strong style={{ fontSize: '0.82rem', color: C.ink }}>{monthCells.labelMonth}</strong>
            <button type="button" onClick={() => stepMonth(1)} aria-label="Next month"
              style={{ width: 28, height: 28, borderRadius: 7, border: `1px solid ${C.line}`, background: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: C.ink }}>
              <ChevronRight size={14} />
            </button>
          </div>

          {/* Weekday labels */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, marginBottom: 4 }}>
            {WEEKDAYS.map((w) => (
              <div key={w} style={{ textAlign: 'center', fontSize: '0.66rem', fontWeight: 700, color: '#94a3b8', padding: '2px 0' }}>
                {w}
              </div>
            ))}
          </div>

          {/* Days grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3 }}>
            {monthCells.cells.map((cell) => {
              const count = dateCounts[cell.iso] ?? 0;
              const isSelected = value === cell.iso;
              const isToday = today === cell.iso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => { onChange(cell.iso); setOpen(false); }}
                  title={count ? `${cell.iso}: ${count} order${count === 1 ? '' : 's'}` : cell.iso}
                  style={{
                    position: 'relative', height: 34, borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    border: isSelected ? '1px solid #2563eb' : isToday ? '1px solid #93c5fd' : '1px solid transparent',
                    background: isSelected ? '#2563eb' : count > 0 && cell.inMonth ? '#f0f7ff' : 'transparent',
                    color: isSelected ? '#fff' : !cell.inMonth ? '#cbd5e1' : count > 0 ? '#0f172a' : '#64748b',
                    fontWeight: isSelected || count > 0 ? 700 : 500,
                    fontSize: '0.76rem',
                  }}
                >
                  <span style={{ lineHeight: 1 }}>{cell.day}</span>
                  {count > 0 && (
                    <span style={{
                      fontSize: '0.56rem', lineHeight: 1, marginTop: 2, fontWeight: 800,
                      color: isSelected ? '#dbeafe' : '#2563eb',
                    }}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Tab 1: Confirmed Inbox Orders ────────────────────────────────────────────

const INBOX_ORDER_STATUS_STYLE: Record<'confirmed' | 'cancelled' | 'trash', { label: string; bg: string; color: string }> = {
  confirmed: { label: 'Confirmed', bg: '#dcfce7', color: '#166534' },
  cancelled: { label: 'Cancelled', bg: '#f1f5f9', color: '#475569' },
  trash:     { label: 'Trash',     bg: '#fee2e2', color: '#991b1b' },
};

function ConfirmedOrdersTable({
  orders, catalog, today, selected, onToggle, onToggleAll, onBookOne, onStatusChange, onPathaoStatusChange, onClearPathao, busyId,
}: {
  orders: Draft[];
  catalog: Product[];
  today: string;
  selected: string[];
  onToggle: (id: string) => void;
  onToggleAll: (ids: string[]) => void;
  onBookOne: (id: string) => void;
  onStatusChange: (id: string, status: 'confirmed' | 'cancelled' | 'trash') => void;
  onPathaoStatusChange: (id: string, pathaoStatus: string) => void;
  onClearPathao: (id: string) => void;
  busyId: string | null;
}) {
  const allIds = orders.map((d) => d.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.includes(id));

  const statusSelect = (d: Draft) => {
    const cur = (d.status === 'cancelled' || d.status === 'trash') ? d.status : 'confirmed';
    const st = INBOX_ORDER_STATUS_STYLE[cur];
    return (
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
        <select
          value={cur}
          aria-label={`Status of order ${d.order_number || d.id}`}
          disabled={busyId === d.id}
          onChange={(e) => onStatusChange(d.id, e.target.value as 'confirmed' | 'cancelled' | 'trash')}
          style={{
            background: st.bg, color: st.color, border: 'none', borderRadius: 99,
            padding: '4px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer', outline: 'none',
          }}
        >
          <option value="confirmed">Confirmed</option>
          <option value="cancelled">Cancelled</option>
          <option value="trash">Trash</option>
        </select>
        {cur !== 'trash' ? (
          <button
            type="button"
            title="Move to Trash"
            aria-label="Move to Trash"
            disabled={busyId === d.id}
            onClick={() => onStatusChange(d.id, 'trash')}
            style={{
              width: 26, height: 26, borderRadius: 6, border: `1px solid ${C.line}`,
              background: '#fff', color: '#94a3b8', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
            }}
          >
            <Trash2 size={12} />
          </button>
        ) : (
          <button
            type="button"
            title="Restore to Confirmed"
            disabled={busyId === d.id}
            onClick={() => onStatusChange(d.id, 'confirmed')}
            style={{
              height: 26, padding: '0 8px', borderRadius: 6, border: '1px solid #cbd5e1',
              background: '#f8fafc', color: C.ink, fontSize: '0.7rem', fontWeight: 700,
              display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer',
            }}
          >
            <Undo2 size={11} /> Restore
          </button>
        )}
      </div>
    );
  };

  const parcelControl = (d: Draft) => {
    const current = d.pathao_status || 'Not Booked';
    const pc = parcelStatusColor(current);
    const hasCustom = !(PARCEL_STATUSES as readonly string[]).includes(current);
    return (
      <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <select
            value={current}
            aria-label={`Parcel status for ${d.order_number || d.id}`}
            disabled={busyId === d.id}
            onChange={(e) => {
              const val = e.target.value;
              if (val === '__clear__') onClearPathao(d.id);
              else onPathaoStatusChange(d.id, val);
            }}
            style={{
              background: '#f8fafc', color: pc, border: `1px solid ${C.line}`,
              borderRadius: 6, padding: '4px 7px', fontSize: '0.74rem', fontWeight: 700,
              cursor: 'pointer', outline: 'none', maxWidth: 160,
            }}
          >
            {hasCustom && <option value={current}>{current}</option>}
            {PARCEL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            {d.pathao_consignment_id && <option value="__clear__">✕ Clear booking</option>}
          </select>
          {!d.pathao_consignment_id && d.status === 'confirmed' && (
            <button type="button" onClick={() => onBookOne(d.id)} disabled={!!busyId}
              style={{ ...btn('#e11d48'), padding: '5px 10px', fontSize: '0.74rem' }}>
              {busyId === d.id ? <Loader2 size={12} className="spin" /> : <Truck size={12} />} Send
            </button>
          )}
        </div>
        {d.pathao_consignment_id && (
          <span style={{ fontSize: '0.7rem', color: '#94a3b8', fontFamily: 'monospace' }}>{d.pathao_consignment_id}</span>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Mobile Cards */}
      <div className="ibx-mobile-cards" style={{ ...SURFACE, overflow: 'hidden' }}>
        {orders.length > 0 && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: `1px solid ${C.line}`, fontSize: '0.78rem', color: C.muted, background: '#fafbfd' }}>
            <input type="checkbox" checked={allSelected} onChange={() => onToggleAll(allSelected ? [] : allIds)} style={{ width: 16, height: 16 }} />
            Select all ({orders.length})
          </label>
        )}
        {orders.map((d) => {
          const cod = draftCod(d);
          const isSel = selected.includes(d.id);
          const refLabel = d.order_number || (d.woo_order_id ? `#${d.woo_order_id}` : '');
          return (
            <div key={d.id} style={{ padding: 14, borderBottom: `1px solid ${C.line}`, background: isSel ? '#eff6ff' : undefined, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <input type="checkbox" checked={isSel} onChange={() => onToggle(d.id)} style={{ width: 18, height: 18, marginTop: 2, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ fontSize: '0.92rem', color: C.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name || d.fb_name || 'Customer'}</strong>
                    <span style={{ fontWeight: 800, fontSize: '0.95rem', color: C.ink, flexShrink: 0 }}>{money(cod)}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3, flexWrap: 'wrap' }}>
                    {refLabel && <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#f1f5f9', color: '#334155', fontFamily: 'monospace' }}>{refLabel}</span>}
                    {d.order_type === 'exchange' && <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#fef3c7', color: '#92400e' }}>Exchange</span>}
                    <span style={{ fontSize: '0.73rem', color: C.muted }}>{shortDayLabel(d.order_date, today)}</span>
                    <a href={`tel:${d.phone}`} style={{ color: C.blue, fontFamily: 'monospace', fontSize: '0.77rem', textDecoration: 'none' }}>{d.phone || '—'}</a>
                  </div>
                </div>
              </div>

              <div style={{ fontSize: '0.79rem', color: '#475569', lineHeight: 1.4 }}>{d.address || '—'}</div>
              <InboxOrderItems items={d.items ?? []} catalog={catalog} />

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingTop: 6, borderTop: `1px solid #f1f5f9` }}>
                {statusSelect(d)}
                {parcelControl(d)}
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop Table */}
      <div className="table-wrap ibx-desktop-table" style={{ ...SURFACE, overflowX: 'auto' }}>
        <table style={{ width: '100%', minWidth: 1080, borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={{ width: 38, padding: '10px 12px' }}>
                {allIds.length > 0 && (
                  <input type="checkbox" aria-label="Select all" checked={allSelected}
                    onChange={() => onToggleAll(allSelected ? [] : allIds)} />
                )}
              </th>
              <th style={{ textAlign: 'left', padding: '10px 12px' }}>Order</th>
              <th style={{ textAlign: 'left', padding: '10px 12px' }}>Customer</th>
              <th style={{ textAlign: 'left', padding: '10px 12px' }}>Address</th>
              <th style={{ textAlign: 'left', padding: '10px 12px' }}>Products</th>
              <th style={{ textAlign: 'right', padding: '10px 12px' }}>COD</th>
              <th style={{ textAlign: 'left', padding: '10px 12px' }}>Status</th>
              <th style={{ textAlign: 'right', padding: '10px 14px' }}>Pathao</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((d) => {
              const cod = draftCod(d);
              const isSel = selected.includes(d.id);
              const refLabel = d.order_number || (d.woo_order_id ? `#${d.woo_order_id}` : 'IBX');
              return (
                <tr key={d.id} style={{ borderTop: `1px solid ${C.line}`, background: isSel ? '#eff6ff' : undefined }}>
                  <td style={{ padding: '10px 12px', verticalAlign: 'middle' }}>
                    <input type="checkbox" checked={isSel} onChange={() => onToggle(d.id)} aria-label={`Select ${refLabel}`} style={{ width: 15, height: 15, cursor: 'pointer' }} />
                  </td>
                  <td style={{ padding: '10px 12px', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontWeight: 700, fontSize: '0.82rem', color: C.ink, fontFamily: 'monospace' }}>{refLabel}</span>
                      {d.order_type === 'exchange' && (
                        <span style={{ fontSize: '0.67rem', fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#fef3c7', color: '#92400e' }}>Exchange</span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: C.muted, marginTop: 2 }}>
                      {shortDayLabel(d.order_date, today)}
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
                    <div style={{ fontSize: '0.68rem', color: d.stock_deducted ? C.green : C.muted, fontWeight: 600, marginTop: 2 }}>
                      {d.stock_deducted ? 'Stock deducted' : 'Stock untouched'}
                    </div>
                  </td>
                  <td style={{ padding: '10px 12px', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                    {statusSelect(d)}
                  </td>
                  <td style={{ padding: '10px 14px', verticalAlign: 'middle', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {parcelControl(d)}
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

function ConfirmedOrdersPanel({
  orders, catalog, today, loading, stores, storeId, onStoreChange, onReload, onOrdersPatched,
  filter, onFilterChange,
}: {
  orders: Draft[] | null;
  catalog: Product[];
  today: string;
  loading: boolean;
  stores: PathaoStore[];
  storeId: number | null;
  onStoreChange: (id: number) => void;
  onReload: () => void;
  onOrdersPatched: (updated: Draft[]) => void;
  filter: ConfirmedFilter;
  onFilterChange: (f: ConfirmedFilter) => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<DateFilterValue>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const refreshPathao = async () => {
    setRefreshing(true); setErr(''); setMsg('');
    try {
      const r = await api<{ checked: number; updated: number; matched?: number; drafts: Draft[] }>('/api/inbox-orders/pathao');
      if (r.drafts.length) onOrdersPatched(r.drafts);
      setMsg(
        `Checked ${r.checked} order${r.checked === 1 ? '' : 's'} · ${r.updated} updated`
        + (r.matched ? ` (${r.matched} linked from Pathao portal)` : ''),
      );
    } catch (e) { setErr((e as Error).message); }
    finally { setRefreshing(false); }
  };

  const patchDraft = async (id: string, body: Record<string, unknown>, successText?: string) => {
    setBookingId(id); setErr(''); setMsg('');
    try {
      const r = await api<{ draft: Draft }>(`/api/inbox-orders/${id}`, {
        method: 'PATCH', body: JSON.stringify(body),
      });
      onOrdersPatched([r.draft]);
      if (successText) setMsg(successText);
    } catch (e) { setErr((e as Error).message); }
    finally { setBookingId(null); }
  };

  const changeStatus = async (id: string, status: 'confirmed' | 'cancelled' | 'trash') => {
    const labelMap = {
      confirmed: 'Restored to Confirmed (website stock deducted)',
      cancelled: 'Marked Cancelled (website stock restored)',
      trash: 'Moved to Trash (website stock restored)',
    };
    await patchDraft(id, { status }, labelMap[status]);
    setSelected((prev) => prev.filter((x) => x !== id));
  };

  const bulkStatus = async (status: 'confirmed' | 'cancelled' | 'trash') => {
    if (!selected.length) return;
    setBookingId('bulk'); setErr(''); setMsg('');
    const patched: Draft[] = [];
    let failed = 0;
    for (const id of selected) {
      try {
        const r = await api<{ draft: Draft }>(`/api/inbox-orders/${id}`, {
          method: 'PATCH', body: JSON.stringify({ status }),
        });
        patched.push(r.draft);
      } catch {
        failed++;
      }
    }
    if (patched.length) onOrdersPatched(patched);
    setSelected([]);
    setBookingId(null);
    const noun = status === 'trash' ? 'Trash' : status === 'cancelled' ? 'Cancelled' : 'Confirmed';
    if (failed) setErr(`Updated ${patched.length} to ${noun} (${failed} failed).`);
    else setMsg(`Updated ${patched.length} order${patched.length === 1 ? '' : 's'} to ${noun}.`);
  };

  const bookOne = async (id: string) => {
    setBookingId(id); setErr(''); setMsg('');
    try {
      const r = await api<{ succeeded: { consignmentId: string }[]; drafts: Draft[] }>('/api/inbox-orders/pathao', {
        method: 'POST', body: JSON.stringify({ ids: [id], storeId: storeId ?? undefined }),
      });
      if (r.drafts.length) onOrdersPatched(r.drafts);
      setSelected((prev) => prev.filter((x) => x !== id));
      if (r.succeeded[0]) setMsg(`Sent to Pathao (${r.succeeded[0].consignmentId})`);
    } catch (e) { setErr((e as Error).message); }
    finally { setBookingId(null); }
  };

  const bookSelected = async () => {
    const readyIds = shown.filter((d) => selected.includes(d.id) && d.status === 'confirmed' && !d.pathao_consignment_id).map((d) => d.id);
    if (!readyIds.length) {
      setErr('Pick at least one unbooked Confirmed order to send to Pathao.');
      return;
    }
    setBookingId('bulk'); setErr(''); setMsg('');
    try {
      const r = await api<{ succeeded: { id: string }[]; failed: { id: string; error: string }[]; drafts: Draft[] }>('/api/inbox-orders/pathao', {
        method: 'POST', body: JSON.stringify({ ids: readyIds, storeId: storeId ?? undefined }),
      });
      if (r.drafts.length) onOrdersPatched(r.drafts);
      setSelected([]);
      setMsg(`Sent ${r.succeeded.length} order${r.succeeded.length === 1 ? '' : 's'} to Pathao`
        + (r.failed.length ? ` · ${r.failed.length} failed (${r.failed[0].error})` : ''));
    } catch (e) { setErr((e as Error).message); }
    finally { setBookingId(null); }
  };

  const q = query.trim().toLowerCase();
  const list = orders ?? [];

  const counts = useMemo(() => {
    let confirmed = 0, ready = 0, booked = 0, exchange = 0, cancelled = 0, trash = 0;
    const dateCounts: Record<string, number> = {};
    for (const d of list) {
      if (d.status === 'cancelled') { cancelled++; continue; }
      if (d.status === 'trash') { trash++; continue; }
      confirmed++;
      dateCounts[d.order_date] = (dateCounts[d.order_date] ?? 0) + 1;
      if (d.pathao_consignment_id) booked++; else ready++;
      if (d.order_type === 'exchange') exchange++;
    }
    return { all: confirmed, ready, booked, exchange, cancelled, trash, dateCounts };
  }, [list]);

  const shown = list.filter((d) => {
    if (!matchesDateFilter(d.order_date, dateFilter, today)) return false;
    if (filter === 'cancelled') { if (d.status !== 'cancelled') return false; }
    else if (filter === 'trash') { if (d.status !== 'trash') return false; }
    else {
      if (d.status !== 'confirmed') return false;
      if (filter === 'ready' && d.pathao_consignment_id) return false;
      if (filter === 'booked' && !d.pathao_consignment_id) return false;
      if (filter === 'exchange' && d.order_type !== 'exchange') return false;
    }
    if (!q) return true;
    return [
      d.order_number ?? '', d.name ?? '', d.fb_name ?? '', d.phone ?? '', d.address ?? '',
      d.pathao_consignment_id ?? '', d.pathao_status ?? '',
      ...(d.items ?? []).map((i) => i.product),
    ].some((v) => v.toLowerCase().includes(q));
  });

  const selectedCod = shown.filter((d) => selected.includes(d.id)).reduce((s, d) => s + draftCod(d), 0);
  const selectedReadyCount = shown.filter((d) => selected.includes(d.id) && d.status === 'confirmed' && !d.pathao_consignment_id).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={TOOLBAR} className="ibx-toolbar">
        <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
          <div style={{ width: 'max-content' }}>
            <Segmented
              value={filter}
              onChange={(f) => { setSelected([]); onFilterChange(f); }}
              options={[
                { id: 'all', label: `All (${counts.all})` },
                { id: 'ready', label: `Ready (${counts.ready})` },
                { id: 'booked', label: `In Pathao (${counts.booked})` },
                { id: 'exchange', label: `Exchange (${counts.exchange})` },
                { id: 'cancelled', label: `Cancelled (${counts.cancelled})` },
                { id: 'trash', label: `Trash (${counts.trash})` },
              ]}
            />
          </div>
        </div>

        <div className="ibx-toolbar-filters" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', flex: '1 1 280px' }}>
          <div style={{ position: 'relative', flex: '1 1 170px', minWidth: 140, maxWidth: 260 }}>
            <Search size={13} color="#94a3b8" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search order #, name, phone…"
              style={{ ...input, height: 34, paddingLeft: 29, paddingRight: query ? 26 : 10, fontSize: '0.8rem' }} />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="Clear search"
                style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: C.muted, padding: 2 }}>
                <X size={13} />
              </button>
            )}
          </div>

          <CalendarDateFilter value={dateFilter} onChange={setDateFilter} today={today} dateCounts={counts.dateCounts} />
        </div>

        <div className="ibx-toolbar-actions" style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="secondary-action" style={CTRL} onClick={refreshPathao} disabled={refreshing || loading}>
            <Truck size={13} className={refreshing ? 'spin' : undefined} />
            {refreshing ? 'Syncing…' : 'Sync Pathao'}
          </button>
          <button type="button" className="secondary-action" style={CTRL} onClick={onReload} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'spin' : undefined} />
            Refresh
          </button>
          {stores.length > 1 && (
            <select value={storeId ?? ''} onChange={(e) => onStoreChange(Number(e.target.value))}
              style={{ height: 34, border: '1px solid #d9dee6', borderRadius: 8, padding: '0 8px', fontSize: '0.8rem', color: '#374151', background: '#fff' }}>
              {stores.map((s) => <option key={s.storeId} value={s.storeId}>{s.storeName}{s.isDefaultStore ? ' (default)' : ''}</option>)}
            </select>
          )}
          <button type="button" className="primary-action" onClick={bookSelected} disabled={!selectedReadyCount || !!bookingId}
            style={{ ...CTRL, opacity: selectedReadyCount ? 1 : 0.45, cursor: selectedReadyCount ? 'pointer' : 'not-allowed' }}>
            <Send size={13} />
            {selectedReadyCount ? `Book Pathao (${selectedReadyCount})` : 'Book Pathao'}
          </button>
        </div>
      </div>

      {(msg || err) && (
        <div role="status" style={{
          padding: '9px 14px', borderRadius: 10, fontSize: '0.82rem', fontWeight: 600,
          background: err ? '#fef2f2' : '#f0fdf4', color: err ? '#b91c1c' : '#15803d',
          border: `1px solid ${err ? '#fecaca' : '#bbf7d0'}`,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        }}>
          <span>{err || msg}</span>
          <button type="button" onClick={() => { setMsg(''); setErr(''); }} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'inherit', opacity: 0.7 }}><X size={14} /></button>
        </div>
      )}

      {loading && !orders ? (
        <div style={SURFACE}><LoadingState bare label="Loading confirmed orders…" /></div>
      ) : shown.length ? (
        <ConfirmedOrdersTable
          orders={shown}
          catalog={catalog}
          today={today}
          selected={selected}
          onToggle={(id) => setSelected((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])}
          onToggleAll={setSelected}
          onBookOne={bookOne}
          onStatusChange={changeStatus}
          onPathaoStatusChange={(id, pathaoStatus) => patchDraft(id, { pathaoStatus })}
          onClearPathao={(id) => patchDraft(id, { clearPathao: true }, 'Pathao consignment cleared')}
          busyId={bookingId}
        />
      ) : (
        <EmptyState icon={PackageCheck} title={filter === 'trash' ? 'Trash is empty' : filter === 'cancelled' ? 'No cancelled inbox orders' : 'No confirmed inbox orders match'} hint="Confirm orders from Needs Review or adjust the filters above." />
      )}

      {selected.length > 0 && (
        <div className="ibx-selection-bar" style={{
          position: 'fixed', bottom: 'var(--selection-bar-bottom, 24px)', left: '50%', transform: 'translateX(-50%)',
          maxWidth: 'calc(100vw - 24px)', background: '#1e293b', color: '#f8fafc', borderRadius: 12,
          padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'center',
          boxShadow: '0 4px 24px rgba(0,0,0,0.28)', zIndex: 50,
        }}>
          <span style={{ fontSize: '0.84rem' }}>
            <strong>{selected.length}</strong> selected · {money(selectedCod)}
          </span>
          {filter === 'trash' || filter === 'cancelled' ? (
            <>
              <button type="button" onClick={() => bulkStatus('confirmed')} disabled={!!bookingId}
                style={{ display: 'flex', alignItems: 'center', gap: 6, background: '#16a34a', color: '#fff', border: 'none', borderRadius: 7, padding: '7px 13px', fontSize: '0.8rem', fontWeight: 700, cursor: bookingId ? 'not-allowed' : 'pointer' }}>
                <Undo2 size={13} /> Restore Confirmed
              </button>
              {filter === 'cancelled' && (
                <button type="button" onClick={() => bulkStatus('trash')} disabled={!!bookingId}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, background: '#dc2626', color: '#fff', border: 'none', borderRadius: 7, padding: '7px 12px', fontSize: '0.8rem', fontWeight: 700, cursor: bookingId ? 'not-allowed' : 'pointer' }}>
                  <Trash2 size={13} /> Trash
                </button>
              )}
            </>
          ) : (
            <>
              {selectedReadyCount > 0 && (
                <button type="button" onClick={bookSelected} disabled={!!bookingId}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, background: '#2563eb', color: '#fff', border: 'none', borderRadius: 7, padding: '7px 14px', fontSize: '0.8rem', fontWeight: 700, cursor: bookingId ? 'not-allowed' : 'pointer' }}>
                  <Send size={13} />
                  {bookingId === 'bulk' ? 'Booking…' : `Book Pathao (${selectedReadyCount})`}
                </button>
              )}
              <button type="button" onClick={() => bulkStatus('cancelled')} disabled={!!bookingId}
                style={{ display: 'flex', alignItems: 'center', gap: 6, background: '#475569', color: '#fff', border: 'none', borderRadius: 7, padding: '7px 12px', fontSize: '0.8rem', fontWeight: 700, cursor: bookingId ? 'not-allowed' : 'pointer' }}>
                Cancel
              </button>
              <button type="button" onClick={() => bulkStatus('trash')} disabled={!!bookingId}
                style={{ display: 'flex', alignItems: 'center', gap: 6, background: '#dc2626', color: '#fff', border: 'none', borderRadius: 7, padding: '7px 12px', fontSize: '0.8rem', fontWeight: 700, cursor: bookingId ? 'not-allowed' : 'pointer' }}>
                <Trash2 size={13} /> Trash
              </button>
            </>
          )}
          <button type="button" onClick={() => setSelected([])} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 4 }}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

// ── Shared Draft Form & Chat Components ──────────────────────────────────────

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
        <div style={{ position: 'absolute', zIndex: 50, top: '100%', left: 0, right: 0, minWidth: 250, maxWidth: 'calc(100vw - 36px)', marginTop: 3, background: '#fff', border: `1px solid ${C.line}`, borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.12)' }}>
          <div style={{ padding: 6, borderBottom: `1px solid ${C.line}` }}>
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products…" style={{ ...input, padding: '6px 8px' }} />
          </div>
          <div style={{ maxHeight: 260, overflowY: 'auto' }}>
            {hits.map((p) => (
              <button key={p.id} type="button" onClick={() => { onPick(p); setOpen(false); setQ(''); }}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '7px 10px', border: 'none', background: p.id === value ? '#eef4ff' : 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', opacity: p.inStock ? 1 : 0.55 }}>
                {p.image ? <img src={p.image} alt="" style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 5, flexShrink: 0 }} /> : <span style={{ width: 38, height: 38, background: '#f1f5f9', borderRadius: 5, flexShrink: 0 }} />}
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

function ChatExcerpt({ messages, detailsAt }: { messages: Msg[]; detailsAt: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const focus = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current && focus.current) box.current.scrollTop = Math.max(0, focus.current.offsetTop - box.current.offsetTop - 90);
  }, [messages]);
  const focusAt = detailsAt ? new Date(detailsAt).getTime() : NaN;
  const focusId = messages.find((m) => !m.fromPage && new Date(m.at).getTime() === focusAt)?.id;
  return (
    <div ref={box} style={{ maxHeight: 420, overflowY: 'auto', background: '#f8fafc', border: `1px solid ${C.line}`, borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 7 }}>
      {messages.map((m) => (
        <div key={m.id} ref={m.id === focusId ? focus : undefined} style={{ alignSelf: m.fromPage ? 'flex-end' : 'flex-start', maxWidth: '88%' }}>
          {(m.text || m.links.length > 0) && (
            <div style={{
              background: m.fromPage ? '#dbe7ff' : '#fff', border: m.id === focusId ? `2px solid ${C.amber}` : `1px solid ${C.line}`,
              borderRadius: 10, padding: '7px 11px', fontSize: '0.81rem', color: C.ink, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            }}>
              {m.text}
              {m.links.map((l) => (
                <a key={l.url} href={l.url} target="_blank" rel="noreferrer" style={{ display: 'block', color: C.blue, fontSize: '0.75rem', marginTop: m.text ? 4 : 0 }}>
                  🔗 {l.name || 'Shared link'}
                </a>
              ))}
            </div>
          )}
          {m.images.length > 0 && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', justifyContent: m.fromPage ? 'flex-end' : 'flex-start', marginTop: 3 }}>
              {m.images.map((src) => (
                <a key={src} href={src} target="_blank" rel="noreferrer">
                  <img src={src} alt="Chat photo" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 8, border: `1px solid ${C.line}` }} />
                </a>
              ))}
            </div>
          )}
          <div style={{ fontSize: '0.66rem', color: '#9ca3af', textAlign: m.fromPage ? 'right' : 'left', marginTop: 2 }}>
            {m.fromPage ? 'Page · ' : ''}{dhakaTime(m.at)}
          </div>
        </div>
      ))}
      {!messages.length && <div style={{ fontSize: '0.8rem', color: C.muted }}>No messages saved for this chat.</div>}
    </div>
  );
}

// ── Draft Editor Detail Pane ─────────────────────────────────────────────────

function DraftReviewer({
  draft, catalog, websiteAdmin, storeId, onChanged, onMoved, onBackMobile,
}: {
  draft: Draft;
  catalog: Product[];
  websiteAdmin: string;
  storeId: number | null;
  onChanged: (d: Draft) => void;
  onMoved: (conversationId: string, d: Draft | null, day: string | null) => void;
  onBackMobile?: () => void;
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
  const [orderDate, setOrderDate] = useState(draft.order_date);
  const [paneTab, setPaneTab] = useState<'form' | 'chat'>('form');
  const [busy, setBusy] = useState<'' | 'save' | 'confirm' | 'confirm_pathao' | 'skip' | 'trash' | 'date'>('');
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

  const changeDate = async (nextDate: string) => {
    setBusy('date'); setError('');
    try {
      const res = await api<{ draft: Draft | null; day: string | null }>('/api/inbox-orders/chats', {
        method: 'POST', body: JSON.stringify({ conversationId: draft.conversation_id, date: nextDate }),
      });
      setOrderDate(nextDate);
      onMoved(draft.conversation_id, res.draft, res.day);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  };

  const run = async (kind: 'save' | 'confirm' | 'confirm_pathao' | 'skip' | 'unskip' | 'trash', allowDuplicate = false) => {
    setBusy(kind === 'unskip' ? 'skip' : kind); setError('');
    try {
      const res = kind === 'confirm' || kind === 'confirm_pathao'
        ? await api<{ draft: Draft; pathaoError?: string | null }>(`/api/inbox-orders/${draft.id}/confirm`, {
            method: 'POST',
            body: JSON.stringify({ ...edits(), allowDuplicate, sendToPathao: kind === 'confirm_pathao', storeId: storeId ?? undefined }),
          })
        : await api<{ draft: Draft }>(`/api/inbox-orders/${draft.id}`, {
            method: 'PATCH',
            body: JSON.stringify(
              kind === 'save' ? edits()
                : kind === 'skip' ? { ...(dirty ? edits() : {}), status: 'skipped' }
                : kind === 'trash' ? { status: 'trash' }
                : { status: 'pending' },
            ),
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

  if (draft.status === 'skipped') {
    return (
      <div style={{ ...SURFACE, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {onBackMobile && (
              <button type="button" onClick={onBackMobile} className="ibx-back-btn" style={{ ...btn('#f1f5f9', C.ink, C.line), padding: '6px 10px' }}>
                <ChevronLeft size={14} /> Queue
              </button>
            )}
            <strong style={{ fontSize: '1rem', color: C.ink }}>{draft.name || draft.fb_name || 'Customer'}</strong>
            <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: '#f1f5f9', color: C.muted }}>Skipped</span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={() => run('unskip')} disabled={!!busy} style={btn('#fff', C.ink, C.line)}>
              <Undo2 size={13} /> Move back to Waiting
            </button>
            <button type="button" onClick={() => run('trash')} disabled={!!busy} style={btn('#fef2f2', C.red, '#fecaca')}>
              <Trash2 size={13} /> Trash
            </button>
          </div>
        </div>
        <ChatExcerpt messages={draft.excerpt} detailsAt={draft.details_at} />
      </div>
    );
  }

  return (
    <div style={{ ...SURFACE, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      {/* Reviewer header */}
      <div style={{ padding: '12px 16px', borderBottom: `1px solid ${C.line}`, background: '#fafbfd', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {onBackMobile && (
          <button type="button" onClick={onBackMobile} className="ibx-back-btn" style={{ ...btn('#fff', C.ink, C.line), padding: '6px 10px', fontSize: '0.76rem' }}>
            <ChevronLeft size={14} /> Back
          </button>
        )}
        <MessageCircle size={17} color={C.blue} className="ibx-hide-sm" />
        <div style={{ minWidth: 0, flex: '1 1 160px' }}>
          <div style={{ fontWeight: 800, fontSize: '0.96rem', color: C.ink, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{draft.fb_name || draft.name || 'Customer'}</span>
            {draft.chat_link && (
              <a href={draft.chat_link} target="_blank" rel="noreferrer" style={{ fontSize: '0.74rem', color: C.blue, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 3, textDecoration: 'none' }}>
                Open chat <ExternalLink size={11} />
              </a>
            )}
          </div>
          <div style={{ fontSize: '0.72rem', color: C.muted }}>
            {draft.details_at ? `Phone sent ${dhakaTime(draft.details_at)}` : 'Added via chat label'}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <input
            type="date"
            value={orderDate}
            disabled={busy === 'date'}
            onChange={(e) => e.target.value && changeDate(e.target.value)}
            title="Order date"
            style={{ height: 32, border: '1px solid #d9dee6', borderRadius: 7, padding: '0 8px', fontSize: '0.76rem', background: '#fff', fontFamily: 'inherit', color: C.ink }}
          />
          <button type="button" onClick={() => run('skip')} disabled={!!busy}
            style={{ ...btn('#fff', C.ink, C.line), padding: '6px 10px', fontSize: '0.75rem' }}>
            Skip
          </button>
          <button type="button" onClick={() => run('trash')} disabled={!!busy} title="Move draft to Trash"
            style={{ ...btn('#fef2f2', C.red, '#fecaca'), padding: '6px 9px', fontSize: '0.75rem' }}>
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {/* Form vs Chat tab bar (shown on < 1340px screens; side-by-side on wide screens) */}
      <div className="ibx-pane-tabs" style={{ padding: '8px 16px', borderBottom: `1px solid ${C.line}`, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Segmented
          value={paneTab}
          onChange={setPaneTab}
          options={[
            { id: 'form', label: 'Order Form' },
            { id: 'chat', label: `Chat (${draft.excerpt.length})` },
          ]}
        />
        <span style={{ fontSize: '0.74rem', fontWeight: 700, color: blocker ? C.amber : C.green }}>
          {blocker ? blocker : `Ready · ${money(finalTotal)}`}
        </span>
      </div>

      {/* Notices */}
      {(draft.duplicate_of?.length || draft.notes.length > 0) ? (
        <div style={{ padding: '10px 16px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {draft.duplicate_of?.length ? (
            <div style={{ background: '#fdecec', border: '1px solid #f5c2c2', borderRadius: 8, padding: '8px 10px', fontSize: '0.79rem', color: '#8f1f1f' }}>
              <b>Possible duplicate:</b> phone already has website order{draft.duplicate_of.length > 1 ? 's' : ''}{' '}
              {draft.duplicate_of.map((o, i) => (
                <span key={o.id}>{i ? ', ' : ''}
                  {websiteAdmin ? <a href={`${websiteAdmin}/admin/orders?search=${o.number ?? o.id}`} target="_blank" rel="noreferrer" style={{ color: '#8f1f1f', fontWeight: 700 }}>#{o.number ?? o.id}</a> : <b>#{o.number ?? o.id}</b>}
                  {' '}({dhakaTime(o.date)}, {o.status}, ৳{o.total})
                </span>
              ))}.
            </div>
          ) : null}
          {draft.notes.length > 0 && (
            <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '7px 11px', fontSize: '0.77rem', color: '#78350f', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {draft.notes.map((n) => <span key={n}>• {n}</span>)}
            </div>
          )}
        </div>
      ) : null}

      {/* Form + Chat body */}
      <div style={{ padding: 16 }} className="ibx-review-inner">
        <div className={`ibx-form-pane ${paneTab === 'chat' ? 'ibx-pane-hidden' : ''}`} style={{ display: 'flex', flexDirection: 'column', gap: 11, minWidth: 0 }}>
          <div className="ibx-two">
            <div><label style={label}>Customer Name</label><input value={name} onChange={(e) => touch(setName)(e.target.value)} style={{ ...input, borderColor: name ? '#d9dee6' : '#f0b5b5' }} /></div>
            <div><label style={label}>Phone</label><input value={phone} onChange={(e) => touch(setPhone)(e.target.value)} inputMode="tel" style={{ ...input, borderColor: /^01[3-9]\d{8}$/.test(phone) ? '#d9dee6' : '#f0b5b5' }} /></div>
          </div>

          <div><label style={label}>Delivery Address</label><textarea value={address} onChange={(e) => touch(setAddress)(e.target.value)} rows={2} style={{ ...input, resize: 'vertical', borderColor: address ? '#d9dee6' : '#f0b5b5' }} /></div>

          <div className="ibx-two">
            <div><label style={label}>City / District</label><input value={city} onChange={(e) => touch(setCity)(e.target.value)} style={input} /></div>
            <div><label style={label}>Email (optional)</label><input value={email} onChange={(e) => touch(setEmail)(e.target.value)} type="email" style={input} /></div>
          </div>

          <div>
            <label style={label}>Products</label>
            {photos.length > 0 && !items.every((i) => i.productId) && (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.72rem', color: C.muted }}>Customer sent:</span>
                {photos.map((src) => <a key={src} href={src} target="_blank" rel="noreferrer"><img src={src} alt="" style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 6, border: `1px solid ${C.line}` }} /></a>)}
              </div>
            )}
            {items.map((line, idx) => {
              const p = catalog.find((x) => x.id === line.productId);
              return (
                <div key={idx} className="ibx-line" style={{ border: `1px solid ${C.line}`, borderRadius: 8, padding: 8, marginBottom: 6, background: '#fafbfd' }}>
                  <div style={{ minWidth: 0 }}><ProductPicker catalog={catalog} value={line.productId} onPick={(prod) => pickProduct(idx, prod)} /></div>
                  {p && p.variations.length > 0 ? (
                    <select value={line.variationId ?? ''} onChange={(e) => pickSize(idx, p, Number(e.target.value))}
                      style={{ ...input, borderColor: line.variationId ? '#d9dee6' : '#f0b5b5' }}>
                      <option value="">{line.size ? `Size ${line.size}?` : 'Size…'}</option>
                      {p.variations.map((v) => (
                        <option key={v.id} value={v.id}>{v.size} — {v.inStock ? `${v.stock ?? ''} left` : 'out'}</option>
                      ))}
                    </select>
                  ) : <span style={{ fontSize: '0.76rem', color: C.muted, alignSelf: 'center' }}>{line.size ? `Size ${line.size}` : ''}</span>}
                  <input type="number" min={1} value={line.qty} onChange={(e) => setLine(idx, { qty: Math.max(1, Number(e.target.value) || 1) })} aria-label="Quantity" style={{ ...input, textAlign: 'center' }} />
                  <span style={{ fontWeight: 700, fontSize: '0.84rem', color: orderType === 'exchange' ? C.muted : C.ink, alignSelf: 'center', textAlign: 'right' }}>
                    {orderType === 'exchange' ? '৳0' : line.price ? money(line.price * line.qty) : '—'}
                  </span>
                  <button type="button" aria-label="Remove product" onClick={() => touch(setItems)(items.filter((_, i) => i !== idx))} disabled={items.length === 1}
                    style={{ border: 'none', background: 'none', cursor: items.length === 1 ? 'default' : 'pointer', color: items.length === 1 ? '#d1d5db' : C.red, padding: 4 }}>
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
            <button type="button" onClick={() => touch(setItems)([...items, { product: '', qty: 1, price: 0 }])} style={{ ...btn('#fff', C.blue, C.line), padding: '5px 10px', fontSize: '0.76rem' }}>
              <Plus size={12} /> Add product
            </button>
          </div>

          <div className="ibx-two">
            <div>
              <label style={label}>Order Type</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {([['new', 'New order'], ['exchange', 'Exchange (৳0)']] as const).map(([k, t]) => (
                  <button key={k} type="button" onClick={() => touch(setOrderType)(k)}
                    style={{ ...btn(orderType === k ? (k === 'exchange' ? '#fef3c7' : '#eef4ff') : '#fff', orderType === k ? (k === 'exchange' ? '#92400e' : C.blue) : C.ink, orderType === k ? (k === 'exchange' ? '#f59e0b' : C.blue) : C.line), padding: '6px 10px', fontSize: '0.77rem', fontWeight: orderType === k ? 700 : 500 }}>
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label style={label}>Delivery Fee</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {[{ v: 80, t: 'Dhaka' }, { v: 130, t: 'Outside' }, ...(orderType === 'exchange' ? [{ v: 0, t: 'Free' }] : [])].map((o) => (
                  <button key={o.v} type="button" onClick={() => touch(setDelivery)(o.v)}
                    style={{ ...btn(delivery === o.v ? '#eef4ff' : '#fff', delivery === o.v ? C.blue : C.ink, delivery === o.v ? C.blue : (delivery || orderType === 'exchange' || customTotalVal !== null) ? C.line : '#f0b5b5'), padding: '6px 9px', fontSize: '0.77rem', fontWeight: delivery === o.v ? 700 : 500 }}>
                    {o.t} · ৳{o.v}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', paddingTop: 8, borderTop: `1px solid ${C.line}` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: '0.76rem', fontWeight: 600, color: C.muted }}>Custom COD (৳):</span>
              <input type="number" min={0} value={customTotal} onChange={(e) => touch(setCustomTotal)(e.target.value)}
                placeholder={String(autoTotal)} aria-label="Custom total"
                style={{ ...input, width: 96, padding: '4px 8px', fontSize: '0.8rem', borderColor: customTotalVal !== null ? '#8b5cf6' : '#d9dee6' }} />
              {customTotalVal !== null && (
                <button type="button" onClick={() => touch(setCustomTotal)('')} title="Reset to automatic total"
                  style={{ border: 'none', background: 'none', cursor: 'pointer', color: C.muted, padding: 2, display: 'inline-flex' }}>
                  <X size={13} />
                </button>
              )}
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.7rem', color: C.muted }}>Total to Collect</div>
              <strong style={{ fontSize: '1.22rem', color: customTotalVal !== null ? '#5b21b6' : C.ink }}>{money(finalTotal)}</strong>
            </div>
          </div>

          {dupAsk && (
            <div style={{ background: '#fdecec', border: '1px solid #f5c2c2', borderRadius: 8, padding: 10, fontSize: '0.8rem', color: '#8f1f1f', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <AlertTriangle size={14} /> Duplicate phone on the website. Confirm anyway?
              <button type="button" onClick={() => run(dupAsk, true)} disabled={!!busy} style={btn(C.red)}>Yes, confirm</button>
              <button type="button" onClick={() => setDupAsk('')} style={btn('#fff', C.ink, C.line)}>Cancel</button>
            </div>
          )}
          {error && <div style={{ color: C.red, fontSize: '0.8rem', fontWeight: 600 }}>{error}</div>}
        </div>

        <div className={`ibx-chat-pane ${paneTab === 'form' ? 'ibx-pane-hidden' : ''}`}>
          <label style={label} className="ibx-chat-heading">Conversation History</label>
          <ChatExcerpt messages={draft.excerpt} detailsAt={draft.details_at} />
        </div>
      </div>

      {/* Action footer */}
      <div className="ibx-action-footer" style={{ padding: '12px 16px', borderTop: `1px solid ${C.line}`, background: '#f8fafc', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" onClick={() => run('confirm')} disabled={!!blocker || !!busy}
          title={blocker ?? 'Confirm & deduct website stock (stays separate from website orders)'}
          style={{ ...btn(blocker ? '#9ccfb2' : C.green), cursor: blocker ? 'not-allowed' : 'pointer', minHeight: 38 }}>
          {busy === 'confirm' ? <Loader2 size={14} className="spin" /> : <CheckCircle size={14} />} Confirm Order
        </button>
        <button type="button" onClick={() => run('confirm_pathao')} disabled={!!blocker || !!busy}
          title={blocker ?? 'Confirm, deduct stock, and book Pathao immediately'}
          style={{ ...btn(blocker ? '#f4a3b5' : '#e11d48'), cursor: blocker ? 'not-allowed' : 'pointer', minHeight: 38 }}>
          {busy === 'confirm_pathao' ? <Loader2 size={14} className="spin" /> : <Truck size={14} />} Confirm &amp; Pathao
        </button>
        {dirty && (
          <button type="button" onClick={() => run('save')} disabled={!!busy} style={{ ...btn('#fff', C.blue, C.line), minHeight: 38 }}>
            {busy === 'save' ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save Draft
          </button>
        )}
        {blocker && <span className="ibx-blocker-note" style={{ marginLeft: 'auto', fontSize: '0.76rem', color: C.amber, fontWeight: 600 }}>Needs: {blocker}</span>}
      </div>
    </div>
  );
}

// ── Tab 2: Unified Needs Review Workspace ────────────────────────────────────

function ReviewQueuePanel({
  drafts, catalog, websiteAdmin, today, loading, storeId,
  onChanged, onMoved, onScanDay, scanning, initialSelectedId,
}: {
  drafts: Draft[] | null;
  catalog: Product[];
  websiteAdmin: string;
  today: string;
  loading: boolean;
  storeId: number | null;
  onChanged: (d: Draft) => void;
  onMoved: (conversationId: string, d: Draft | null, day: string | null) => void;
  onScanDay: (scanDate: string) => void;
  scanning: boolean;
  initialSelectedId?: string | null;
}) {
  const [filter, setFilter] = useState<QueueFilter>('all');
  const [dateFilter, setDateFilter] = useState<DateFilterValue>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (initialSelectedId) {
      setSelectedId(initialSelectedId);
      setMobileShowDetail(true);
    }
  }, [initialSelectedId]);

  const list = drafts ?? [];
  const analyzed = useMemo(() => {
    return list.map((d) => ({ draft: d, blocker: draftBlocker(d, catalog) }));
  }, [list, catalog]);

  const counts = useMemo(() => {
    let all = 0, ready = 0, skipped = 0;
    const dateCounts: Record<string, number> = {};
    for (const row of analyzed) {
      if (row.draft.status === 'skipped') { skipped++; continue; }
      all++;
      dateCounts[row.draft.order_date] = (dateCounts[row.draft.order_date] ?? 0) + 1;
      if (!row.blocker) ready++;
    }
    return { all, ready, skipped, dateCounts };
  }, [analyzed]);

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => {
    return analyzed.filter(({ draft: d, blocker }) => {
      if (!matchesDateFilter(d.order_date, dateFilter, today)) return false;
      if (filter === 'skipped') { if (d.status !== 'skipped') return false; }
      else {
        if (d.status === 'skipped') return false;
        if (filter === 'ready' && blocker) return false;
      }
      if (!q) return true;
      return [d.name ?? '', d.fb_name ?? '', d.phone ?? '', d.address ?? '', ...(d.items ?? []).map((i) => i.product)]
        .some((v) => v.toLowerCase().includes(q));
    });
  }, [analyzed, filter, dateFilter, today, q]);

  useEffect(() => {
    if (!shown.length) {
      if (selectedId) setSelectedId(null);
      return;
    }
    if (!selectedId || !shown.some((x) => x.draft.id === selectedId)) {
      setSelectedId(shown[0].draft.id);
    }
  }, [shown, selectedId]);

  const activeEntry = shown.find((x) => x.draft.id === selectedId) ?? shown[0] ?? null;

  const quickStatus = async (e: React.MouseEvent, id: string, status: 'skipped' | 'trash' | 'pending') => {
    e.stopPropagation();
    setQuickBusyId(id);
    try {
      const r = await api<{ draft: Draft }>(`/api/inbox-orders/${id}`, {
        method: 'PATCH', body: JSON.stringify({ status }),
      });
      onChanged(r.draft);
    } finally {
      setQuickBusyId(null);
    }
  };

  const scanTarget = /^\d{4}-\d{2}-\d{2}$/.test(dateFilter) ? dateFilter : today;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={TOOLBAR} className="ibx-toolbar">
        <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
          <div style={{ width: 'max-content' }}>
            <Segmented
              value={filter}
              onChange={(f) => setFilter(f)}
              options={[
                { id: 'all', label: `Waiting (${counts.all})` },
                { id: 'ready', label: `Ready (${counts.ready})` },
                { id: 'skipped', label: `Skipped (${counts.skipped})` },
              ]}
            />
          </div>
        </div>

        <div className="ibx-toolbar-filters" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', flex: '1 1 260px' }}>
          <div style={{ position: 'relative', flex: '1 1 160px', minWidth: 135, maxWidth: 250 }}>
            <Search size={13} color="#94a3b8" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, phone…"
              style={{ ...input, height: 34, paddingLeft: 29, paddingRight: query ? 26 : 10, fontSize: '0.8rem' }} />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="Clear search"
                style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: C.muted, padding: 2 }}>
                <X size={13} />
              </button>
            )}
          </div>

          <CalendarDateFilter value={dateFilter} onChange={setDateFilter} today={today} dateCounts={counts.dateCounts} />
        </div>

        <div className="ibx-toolbar-actions" style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" className="secondary-action" style={CTRL} onClick={() => scanTarget && onScanDay(scanTarget)} disabled={scanning || !scanTarget}
            title="Scan Meta inbox for order details on the selected date (or Today)">
            <RefreshCw size={13} className={scanning ? 'spin' : undefined} />
            {scanning ? 'Scanning…' : /^\d{4}-\d{2}-\d{2}$/.test(dateFilter) ? `Scan ${shortDayLabel(dateFilter, today)}` : 'Scan Today'}
          </button>
        </div>
      </div>

      {loading && !drafts ? (
        <div style={SURFACE}><LoadingState bare label="Loading review queue…" /></div>
      ) : !shown.length ? (
        <EmptyState
          icon={CheckCircle}
          title={filter === 'skipped' ? 'No skipped chats' : 'Nothing waiting to review'}
          hint="Chats labeled on Meta Business Suite appear here automatically, or pull any chat from All Chats."
        />
      ) : (
        <div className="ibx-split">
          {/* Left Queue List */}
          <div className={`ibx-queue-col ${mobileShowDetail ? 'ibx-hide-mobile' : ''}`}
            style={{ ...SURFACE, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '10px 14px', borderBottom: `1px solid ${C.line}`, background: '#fafbfd', fontSize: '0.72rem', fontWeight: 700, color: C.muted, display: 'flex', justifyContent: 'space-between' }}>
              <span>{shown.length} ORDER{shown.length === 1 ? '' : 'S'}</span>
              <span>Tap to review</span>
            </div>
            <div className="ibx-queue-scroll" style={{ overflowY: 'auto', flex: 1 }}>
              {shown.map(({ draft: d, blocker }) => {
                const isActive = activeEntry?.draft.id === d.id;
                const cod = draftCod(d);
                const itemsText = (d.items ?? []).map((i) => {
                  const res = resolveLineDisplay(i, catalog);
                  return `${res.name}${res.size ? ` (${res.size})` : ''}${res.qty > 1 ? ` ×${res.qty}` : ''}`;
                }).filter(Boolean).join(', ');
                return (
                  <div
                    key={d.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => { setSelectedId(d.id); setMobileShowDetail(true); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { setSelectedId(d.id); setMobileShowDetail(true); } }}
                    style={{
                      padding: '12px 14px',
                      borderBottom: `1px solid ${C.line}`,
                      borderLeft: isActive ? `3px solid ${C.blue}` : '3px solid transparent',
                      background: isActive ? '#eff6ff' : '#fff',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <strong style={{ fontSize: '0.88rem', color: C.ink, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {d.name || d.fb_name || 'Facebook Customer'}
                      </strong>
                      {d.order_type === 'exchange' && (
                        <span style={{ fontSize: '0.64rem', fontWeight: 700, padding: '1px 5px', borderRadius: 4, background: '#fef3c7', color: '#92400e' }}>Exchange</span>
                      )}
                      <span style={{ fontSize: '0.72rem', color: C.muted, flexShrink: 0 }}>
                        {shortDayLabel(d.order_date, today)}
                      </span>
                    </div>

                    <div style={{ fontSize: '0.77rem', color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {d.phone ? <span style={{ fontFamily: 'monospace', color: C.blue }}>{d.phone}</span> : <span style={{ color: C.amber }}>No phone</span>}
                      {itemsText ? ` · ${itemsText}` : ''}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 2 }}>
                      {d.status === 'skipped' ? (
                        <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: '#f1f5f9', color: C.muted }}>Skipped</span>
                      ) : !blocker ? (
                        <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: '#dcfce7', color: '#166534' }}>
                          Ready · {money(cod)}
                        </span>
                      ) : (
                        <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: '#fef3c7', color: '#92400e' }}>
                          {blocker}
                        </span>
                      )}

                      <div style={{ display: 'flex', gap: 5 }}>
                        {d.status !== 'skipped' ? (
                          <button type="button" title="Skip (not an order)" disabled={quickBusyId === d.id}
                            onClick={(e) => quickStatus(e, d.id, 'skipped')}
                            style={{ border: `1px solid ${C.line}`, background: '#fff', borderRadius: 6, padding: '3px 8px', fontSize: '0.7rem', color: C.muted, cursor: 'pointer' }}>
                            Skip
                          </button>
                        ) : (
                          <button type="button" title="Restore to Waiting" disabled={quickBusyId === d.id}
                            onClick={(e) => quickStatus(e, d.id, 'pending')}
                            style={{ border: `1px solid ${C.line}`, background: '#fff', borderRadius: 6, padding: '3px 8px', fontSize: '0.7rem', color: C.blue, cursor: 'pointer' }}>
                            Restore
                          </button>
                        )}
                        <button type="button" title="Move to Trash" aria-label="Move to Trash" disabled={quickBusyId === d.id}
                          onClick={(e) => quickStatus(e, d.id, 'trash')}
                          style={{ border: `1px solid ${C.line}`, background: '#fff', borderRadius: 6, padding: '3px 6px', color: '#94a3b8', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Focused Reviewer */}
          <div className={`ibx-detail-col ${!mobileShowDetail ? 'ibx-hide-mobile' : ''}`} style={{ position: 'sticky', top: 12 }}>
            {activeEntry && (
              <DraftReviewer
                key={`${activeEntry.draft.id}:${activeEntry.draft.updated_at}`}
                draft={activeEntry.draft}
                catalog={catalog}
                websiteAdmin={websiteAdmin}
                storeId={storeId}
                onChanged={onChanged}
                onMoved={onMoved}
                onBackMobile={() => setMobileShowDetail(false)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Tab 3: All Chats ─────────────────────────────────────────────────────────

function ChatsPanel({ today, onAddedToReview, onOpenReview }: {
  today: string;
  onAddedToReview: (draft: Draft | null, day: string | null) => void;
  onOpenReview: (draftId?: string | null) => void;
}) {
  const [days, setDays] = useState(3);
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [inspectProgress, setInspectProgress] = useState<{ done: number; total: number } | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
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
          // Continue through remaining batches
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

  const pullToReview = async (c: ChatSummary, chosenDate: string) => {
    setAddingId(c.id); setError('');
    try {
      const r = await api<{ draft: Draft | null; day: string | null }>('/api/inbox-orders/chats', {
        method: 'POST', body: JSON.stringify({ conversationId: c.id, date: chosenDate }),
      });
      setChats((list) => list?.map((x) => (x.id === c.id ? {
        ...x,
        chosenDate,
        orderDate: r.day,
        name: r.draft?.name ?? x.name,
        phone: r.draft?.phone ?? x.phone,
        address: r.draft?.address ?? x.address,
        products: r.draft?.items?.length ? r.draft.items.map((i) => i.product).filter(Boolean) : x.products,
        draftStatus: r.draft?.status ?? 'pending',
        inspected: true,
      } : x)) ?? null);
      onAddedToReview(r.draft, r.day);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAddingId(null);
    }
  };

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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={TOOLBAR} className="ibx-toolbar">
        <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
          <div style={{ width: 'max-content' }}>
            <Segmented
              value={filter}
              onChange={setFilter}
              options={[
                { id: 'all', label: `All${chats ? ` (${chats.length})` : ''}` },
                { id: 'phone', label: 'Has Phone' },
                { id: 'dated', label: 'Tagged' },
                { id: 'messenger', label: 'Messenger' },
                { id: 'instagram', label: 'Instagram' },
              ]}
            />
          </div>
        </div>

        <div style={{ position: 'relative', flex: '1 1 180px', minWidth: 150, maxWidth: 260 }}>
          <Search size={13} color="#94a3b8" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, phone, message…"
            style={{ ...input, height: 34, paddingLeft: 29, paddingRight: query ? 26 : 10, fontSize: '0.8rem' }} />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search"
              style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: C.muted, padding: 2 }}>
              <X size={13} />
            </button>
          )}
        </div>

        {inspectProgress && (
          <span style={{ fontSize: '0.75rem', color: C.blue, fontWeight: 600 }}>
            Checking chats… {inspectProgress.done}/{inspectProgress.total}
          </span>
        )}

        <div className="ibx-toolbar-actions" style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}
            style={{ height: 34, border: '1px solid #d9dee6', borderRadius: 8, padding: '0 10px', fontSize: '0.8rem', color: '#374151', background: '#fff' }}>
            {[1, 3, 7, 14].map((d) => <option key={d} value={d}>Last {d === 1 ? '24 hours' : `${d} days`}</option>)}
          </select>
          <button type="button" className="secondary-action" style={CTRL} onClick={() => load(days)} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'spin' : undefined} /> Reload
          </button>
        </div>
      </div>

      {error && <div style={{ color: C.red, fontSize: '0.82rem', fontWeight: 600 }}>{error}</div>}
      {loading && !chats ? (
        <div style={SURFACE}><LoadingState bare label="Loading chats…" /></div>
      ) : (
        <div style={{ ...SURFACE, overflow: 'hidden' }}>
          {shown.map((c) => {
            const busy = addingId === c.id;
            return (
              <div key={c.id} className="ibx-chat" style={{ padding: '12px 16px', borderBottom: `1px solid ${C.line}` }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '0.9rem', color: C.ink }}>{c.fbName || 'Facebook customer'}</strong>
                    <span style={{
                      fontSize: '0.65rem', fontWeight: 700, padding: '1px 6px', borderRadius: 99,
                      background: c.platform === 'instagram' ? '#fce7f3' : '#e0f2fe',
                      color: c.platform === 'instagram' ? '#9d174d' : '#0369a1',
                    }}>
                      {c.platform === 'instagram' ? 'IG' : 'FB'}
                    </span>
                    <span style={{ fontSize: '0.72rem', color: C.muted }}>{dhakaTime(c.updatedAt)}</span>
                    <a href={c.link} target="_blank" rel="noreferrer" style={{ fontSize: '0.73rem', color: C.blue, display: 'inline-flex', gap: 3, alignItems: 'center', textDecoration: 'none' }}>
                      Open chat <ExternalLink size={11} />
                    </a>
                  </div>
                  <div style={{ fontSize: '0.79rem', color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: 2 }}>
                    {c.lastFromPage ? 'You: ' : ''}{c.lastMessage || '—'}
                  </div>
                  {(c.name || c.phone || c.products.length > 0) && (
                    <div style={{ fontSize: '0.78rem', color: C.ink, marginTop: 3 }}>
                      {[c.name, c.phone, c.address, c.products.join(', ')].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                  {c.draftStatus === 'confirmed' ? (
                    <span style={{ fontSize: '0.74rem', fontWeight: 700, padding: '5px 10px', borderRadius: 99, background: '#dcfce7', color: '#166534' }}>
                      Confirmed
                    </span>
                  ) : c.draftStatus === 'pending' || c.orderDate ? (
                    <button type="button" onClick={() => onOpenReview(null)}
                      style={{ ...btn('#fef3c7', '#92400e', '#fde68a'), padding: '6px 10px', fontSize: '0.75rem' }}>
                      In Review · {shortDayLabel(c.orderDate || '', today)} →
                    </button>
                  ) : (
                    <>
                      <button type="button" disabled={busy || !today} onClick={() => pullToReview(c, today)}
                        style={{ ...btn('#eff6ff', C.blue, '#bfdbfe'), padding: '6px 11px', fontSize: '0.77rem' }}>
                        {busy ? <Loader2 size={12} className="spin" /> : <Plus size={12} />} Add to Review
                      </button>
                      <input type="date" aria-label="Pick order date" disabled={busy}
                        onChange={(e) => e.target.value && pullToReview(c, e.target.value)}
                        style={{ height: 32, border: '1px solid #d9dee6', borderRadius: 7, padding: '0 6px', fontSize: '0.75rem', background: '#fff', color: C.muted }} />
                    </>
                  )}
                </div>
              </div>
            );
          })}
          {chats && !shown.length && (
            <div style={{ padding: 28, textAlign: 'center', color: C.muted, fontSize: '0.85rem' }}>No chats match.</div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Main Page ────────────────────────────────────────────────────────────────

export function InboxOrdersView() {
  const [today, setToday] = useState('');
  const [queueDrafts, setQueueDrafts] = useState<Draft[] | null>(null);
  const [queueLoading, setQueueLoading] = useState(false);
  const [confirmedOrders, setConfirmedOrders] = useState<Draft[] | null>(null);
  const [confirmedLoading, setConfirmedLoading] = useState(false);
  const [confirmedFilter, setConfirmedFilter] = useState<ConfirmedFilter>('all');
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [websiteAdmin, setWebsiteAdmin] = useState('');
  const [mode, setMode] = useState<'confirmed' | 'review' | 'chats'>('confirmed');
  const [scanning, setScanning] = useState(false);
  const [stores, setStores] = useState<PathaoStore[]>([]);
  const [storeId, setStoreId] = useState<number | null>(null);
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [liveNotice, setLiveNotice] = useState('');
  const [error, setError] = useState('');

  const pulseRef = useRef<string>('');

  useEffect(() => {
    api<{ stores: PathaoStore[] }>('/api/pathao/stores')
      .then((r) => {
        setStores(r.stores ?? []);
        const def = r.stores?.find((s) => s.isDefaultStore) ?? r.stores?.[0];
        if (def) setStoreId(def.storeId);
      })
      .catch(() => {});
  }, []);

  const loadConfirmed = useCallback(async (quiet = false) => {
    if (!quiet) setConfirmedLoading(true);
    try {
      const r = await api<{ orders: Draft[]; catalog?: Product[]; today?: string }>('/api/inbox-orders?confirmed=1');
      setConfirmedOrders(r.orders);
      if (r.catalog?.length) setCatalog(r.catalog);
      if (r.today) setToday((t) => t || r.today!);
    } catch (e) { if (!quiet) setError((e as Error).message); }
    finally { if (!quiet) setConfirmedLoading(false); }
  }, []);

  const loadQueue = useCallback(async (quiet = false) => {
    if (!quiet) setQueueLoading(true);
    try {
      const r = await api<{ drafts: Draft[]; catalog: Product[]; websiteAdmin?: string; today?: string }>('/api/inbox-orders?queue=1');
      setQueueDrafts(r.drafts);
      if (r.catalog?.length) setCatalog(r.catalog);
      if (r.websiteAdmin) setWebsiteAdmin(r.websiteAdmin);
      if (r.today) setToday((t) => t || r.today!);
    } catch (e) { if (!quiet) setError((e as Error).message); }
    finally { if (!quiet) setQueueLoading(false); }
  }, []);

  useEffect(() => {
    loadConfirmed();
    loadQueue();
  }, [loadConfirmed, loadQueue]);

  // Auto-refresh whenever Chrome plugin pushes a newly labeled chat from Business Suite
  const checkPulse = useCallback(async (announce = true) => {
    try {
      const p = await api<{ today: string; latestUpdatedAt: string | null; pending: number; confirmed: number; skipped: number }>('/api/inbox-orders?pulse=1');
      const sig = `${p.latestUpdatedAt ?? ''}|${p.pending}|${p.confirmed}|${p.skipped}`;
      if (!pulseRef.current) {
        pulseRef.current = sig;
        if (p.today) setToday((t) => t || p.today);
        return;
      }
      if (sig !== pulseRef.current) {
        const prevPending = Number(pulseRef.current.split('|')[1] || 0);
        pulseRef.current = sig;
        await Promise.all([loadQueue(true), loadConfirmed(true)]);
        if (announce && p.pending > prevPending) {
          setLiveNotice(`New chat synced from Business Suite (${p.pending} waiting)`);
        }
      }
    } catch {
      // Ignore transient polling failures
    }
  }, [loadQueue, loadConfirmed]);

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') checkPulse(true);
    }, 6000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkPulse(true);
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [checkPulse]);

  const scanDay = async (scanDate: string) => {
    setScanning(true); setError(''); setLiveNotice('');
    try {
      const r = await api<{ chatsRead: number; found: number; added: number; updated: number; removed: number; failedChats: number }>(
        '/api/inbox-orders/scan', { method: 'POST', body: JSON.stringify({ date: scanDate }) },
      );
      setLiveNotice(`Scanned ${r.chatsRead} chats · ${r.found} order${r.found === 1 ? '' : 's'} on ${shortDayLabel(scanDate, today)}`
        + (r.added ? ` · ${r.added} new` : '') + (r.failedChats ? ` · ${r.failedChats} unreadable` : ''));
      await Promise.all([loadQueue(true), loadConfirmed(true)]);
    } catch (e) { setError((e as Error).message); }
    finally { setScanning(false); }
  };

  const onQueueChanged = (d: Draft) => {
    if (d.status === 'confirmed' || d.status === 'trash' || d.status === 'cancelled') {
      setQueueDrafts((list) => list?.filter((x) => x.id !== d.id) ?? null);
      if (d.status === 'confirmed') loadConfirmed(true);
    } else {
      setQueueDrafts((list) => {
        if (!list) return [d];
        const exists = list.some((x) => x.id === d.id);
        return exists ? list.map((x) => (x.id === d.id ? d : x)) : [d, ...list];
      });
    }
    checkPulse(false);
  };

  const onQueueMoved = (conversationId: string, d: Draft | null) => {
    setQueueDrafts((list) => {
      const base = (list ?? []).filter((x) => x.conversation_id !== conversationId || (d && x.id === d.id));
      if (!d) return base;
      const exists = base.some((x) => x.id === d.id);
      return exists ? base.map((x) => (x.id === d.id ? d : x)) : [d, ...base];
    });
    if (d) setLiveNotice(`Moved to ${shortDayLabel(d.order_date, today)}.`);
  };

  const kpi = useMemo(() => {
    let ready = 0, booked = 0, exchanges = 0, codTotal = 0, totalConfirmed = 0;
    for (const d of confirmedOrders ?? []) {
      if (d.status !== 'confirmed') continue;
      totalConfirmed++;
      if (d.pathao_consignment_id) booked++; else ready++;
      if (d.order_type === 'exchange') exchanges++;
      codTotal += draftCod(d);
    }
    const waitingTotal = (queueDrafts ?? []).filter((d) => d.status === 'pending' || d.status === 'confirming').length;
    return { ready, booked, exchanges, codTotal, waitingTotal, totalConfirmed };
  }, [confirmedOrders, queueDrafts]);

  return (
    <section className="view is-active" id="inbox-orders-view" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <style>{`
        .ibx-kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
        .ibx-split { display: grid; grid-template-columns: minmax(290px, 340px) minmax(0, 1fr); gap: 16px; align-items: start; }
        .ibx-queue-scroll { max-height: calc(100vh - 280px); min-height: 360px; }
        .ibx-review-inner { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(260px, 1fr); gap: 18px; align-items: start; }
        .ibx-pane-tabs { display: none !important; }
        .ibx-back-btn { display: none !important; }
        .ibx-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .ibx-line { display: grid; grid-template-columns: minmax(0, 1fr) 128px 56px 66px 26px; gap: 6px; align-items: start; }
        .ibx-chat { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; }
        .ibx-mobile-cards { display: none; }
        .spin { animation: ibx-spin 1s linear infinite; }
        @keyframes ibx-spin { to { transform: rotate(360deg); } }

        @media (max-width: 1320px) {
          .ibx-review-inner { grid-template-columns: minmax(0, 1fr); }
          .ibx-pane-tabs { display: flex !important; }
          .ibx-pane-hidden { display: none !important; }
          .ibx-chat-heading { display: none !important; }
        }
        @media (max-width: 1020px) {
          .ibx-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
        }
        @media (max-width: 900px) {
          .ibx-split { grid-template-columns: minmax(0, 1fr); }
          .ibx-queue-scroll { max-height: none; min-height: 0; }
          .ibx-hide-mobile { display: none !important; }
          .ibx-back-btn { display: inline-flex !important; }
          .ibx-detail-col { position: static !important; }
          .ibx-chat { grid-template-columns: minmax(0, 1fr); }
          .ibx-line { grid-template-columns: minmax(0, 1fr) 105px 52px; }
          .ibx-line > :nth-child(4) { grid-column: 1 / 3; text-align: left !important; }
        }
        @media (max-width: 760px) {
          .ibx-mobile-cards { display: block; }
          .ibx-desktop-table { display: none; }
          .ibx-nav-note { display: none; }
          .ibx-toolbar { padding: 9px !important; gap: 8px !important; }
          .ibx-toolbar-actions { margin-left: 0 !important; width: 100%; justify-content: space-between; }
          .ibx-toolbar-actions button { flex: 1; justify-content: center; }
          .ibx-cal-popover { left: auto !important; right: 0 !important; }
          .ibx-action-footer button { flex: 1; justify-content: center; }
          .ibx-blocker-note { width: 100%; margin-left: 0 !important; text-align: center; }
        }
        @media (max-width: 560px) {
          .ibx-kpi-grid { gap: 8px; }
          .ibx-two { grid-template-columns: minmax(0, 1fr); }
          .ibx-hide-sm { display: none !important; }
        }
      `}</style>

      {/* ── Top KPI strip ──────────────────────────────────────────────────── */}
      <div className="ibx-kpi-grid">
        <KpiCard
          label="Ready for Pathao"
          icon={PackageCheck}
          value={confirmedOrders ? kpi.ready.toLocaleString() : '—'}
          tone={kpi.ready > 0 ? 'warn' : undefined}
          sub="Confirmed · ready to ship"
          onClick={() => { setMode('confirmed'); setConfirmedFilter('ready'); }}
        />
        <KpiCard
          label="Sent to Pathao"
          icon={Truck}
          value={confirmedOrders ? kpi.booked.toLocaleString() : '—'}
          tone={kpi.booked > 0 ? 'good' : undefined}
          sub="Tracked parcels"
          onClick={() => { setMode('confirmed'); setConfirmedFilter('booked'); }}
        />
        <KpiCard
          label="Needs review"
          icon={Clock}
          value={queueDrafts ? kpi.waitingTotal.toLocaleString() : '—'}
          tone={kpi.waitingTotal > 0 ? 'warn' : undefined}
          sub="Inbox & plugin queue"
          onClick={() => setMode('review')}
        />
        <KpiCard
          label="Confirmed COD"
          icon={Coins}
          value={confirmedOrders ? money(kpi.codTotal) : '—'}
          sub={`${kpi.exchanges} exchange${kpi.exchanges === 1 ? '' : 's'} · separate`}
          onClick={() => { setMode('confirmed'); setConfirmedFilter('all'); }}
        />
      </div>

      {/* ── Primary navigation & live sync indicator ───────────────────────── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
          <div style={{ width: 'max-content' }}>
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { id: 'confirmed', label: `Confirmed (${kpi.totalConfirmed})` },
                { id: 'review', label: `Needs Review (${kpi.waitingTotal})` },
                { id: 'chats', label: 'All Chats' },
              ]}
            />
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            onClick={() => { loadQueue(true); loadConfirmed(true); setLiveNotice('Synced latest inbox updates'); }}
            title="Auto-checks every 6 seconds for chats synced by the Chrome plugin. Click to refresh now."
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, height: 30, padding: '0 10px',
              borderRadius: 99, border: '1px solid #d1fae5', background: '#ecfdf5', color: '#065f46',
              fontSize: '0.73rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#10b981' }} />
            Auto-sync live
          </button>
          <span className="ibx-nav-note" style={{ fontSize: '0.75rem', color: '#64748b' }}>
            Separate from website orders · deducts stock on confirm
          </span>
        </div>
      </div>

      {(liveNotice || error) && (
        <div role="status" style={{
          padding: '8px 14px', borderRadius: 10, fontSize: '0.8rem', fontWeight: 600,
          background: error ? '#fef2f2' : '#eff6ff',
          color: error ? '#b91c1c' : '#1d4ed8',
          border: `1px solid ${error ? '#fecaca' : '#bfdbfe'}`,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        }}>
          <span>{error || liveNotice}</span>
          <button type="button" onClick={() => { setError(''); setLiveNotice(''); }} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'inherit', opacity: 0.7 }}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* ── Active workspace view ──────────────────────────────────────────── */}
      {mode === 'confirmed' ? (
        <ConfirmedOrdersPanel
          orders={confirmedOrders}
          catalog={catalog}
          today={today}
          loading={confirmedLoading}
          stores={stores}
          storeId={storeId}
          onStoreChange={setStoreId}
          onReload={() => loadConfirmed(false)}
          onOrdersPatched={(patched) => {
            const byId = new Map(patched.map((x) => [x.id, x]));
            setConfirmedOrders((list) => list?.map((x) => byId.get(x.id) ?? x) ?? null);
          }}
          filter={confirmedFilter}
          onFilterChange={setConfirmedFilter}
        />
      ) : mode === 'review' ? (
        <ReviewQueuePanel
          drafts={queueDrafts}
          catalog={catalog}
          websiteAdmin={websiteAdmin}
          today={today}
          loading={queueLoading}
          storeId={storeId}
          onChanged={onQueueChanged}
          onMoved={onQueueMoved}
          onScanDay={scanDay}
          scanning={scanning}
          initialSelectedId={selectedReviewId}
        />
      ) : (
        <ChatsPanel
          today={today}
          onAddedToReview={(draft, day) => {
            loadQueue(true);
            if (draft?.id) setSelectedReviewId(draft.id);
            if (day) setLiveNotice(`Added to Needs Review (${shortDayLabel(day, today)})`);
          }}
          onOpenReview={(id) => {
            if (id) setSelectedReviewId(id);
            setMode('review');
          }}
        />
      )}
    </section>
  );
}
