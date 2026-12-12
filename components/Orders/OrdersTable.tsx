'use client';

import React from 'react';
import { Package, Trash2, Undo2 } from 'lucide-react';
import type { CommerceOrder, OrderStatus } from '@/lib/types/commerce';
import { ORDER_STATUSES, PARCEL_STATUSES, STATUS_LABEL, STATUS_STYLE, parcelStatusColor } from '@/lib/orderStatus';

interface OrdersTableProps {
  readonly orders: CommerceOrder[];
  readonly selectedOrders: string[];
  readonly onSelectionChange: (orderId: string, selected: boolean) => void;
  readonly onSelectAll: (selected: boolean) => void;
  readonly onOrderClick: (order: CommerceOrder) => void;
  readonly onStatusChange: (order: CommerceOrder, newStatus: OrderStatus) => void;
  readonly onPathaoStatusChange: (order: CommerceOrder, newStatus: string) => void;
  readonly onClearPathao: (order: CommerceOrder) => void;
  readonly onTrashOrder: (order: CommerceOrder) => void;
  readonly onRestoreOrder: (order: CommerceOrder) => void;
}

/** Order date and time, e.g. "7 Dec, 6:06 pm". The website sends shop (Dhaka) time with no zone, so it shows as sent. */
export function fmtDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${day}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()}`;
}

/** Strip non-digit chars and normalise to 01XXXXXXXXX */
function normalisePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('880') && digits.length === 13) return digits.slice(2);
  if (digits.startsWith('88') && digits.length === 12) return '0' + digits.slice(2);
  return digits;
}

function PhoneCell({ raw }: { readonly raw: string }) {
  const phone = normalisePhone(raw);
  const invalid = phone.length > 0 && phone.length !== 11;
  return (
    <a
      href={`tel:${phone}`}
      onClick={(e) => e.stopPropagation()}
      style={{ color: invalid ? '#dc2626' : '#2563eb', textDecoration: 'none', fontFamily: 'monospace', fontSize: '0.8rem' }}
      title={invalid ? `Invalid: ${phone.length} digits (expected 11)` : undefined}
    >
      {phone || '—'}
    </a>
  );
}

function OrderItemsCell({ order }: { readonly order: CommerceOrder }) {
  const lines = order.lineItems?.length ? order.lineItems : null;
  if (!lines) {
    return <span style={{ fontSize: '0.8rem', color: '#475569' }}>{order.items || '—'}</span>;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 210 }}>
      {lines.map((li, idx) => (
        <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {li.image ? (
            <img
              src={li.image}
              alt={li.name}
              style={{ width: 36, height: 36, objectFit: 'cover', borderRadius: 6, border: '1px solid #e2e8f0', flexShrink: 0, background: '#f8fafc' }}
            />
          ) : (
            <div style={{ width: 36, height: 36, borderRadius: 6, border: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: '#94a3b8' }}>
              <Package size={15} />
            </div>
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: '0.79rem', fontWeight: 600, color: '#1e293b', lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={li.name}>
              {li.name}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 2, flexWrap: 'wrap' }}>
              {li.size && (
                <span style={{ fontSize: '0.67rem', fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#f1f5f9', color: '#334155', border: '1px solid #e2e8f0' }}>
                  {li.size}
                </span>
              )}
              <span style={{
                fontSize: '0.67rem', fontWeight: 700, padding: '1px 6px', borderRadius: 4,
                background: li.quantity > 1 ? '#fef3c7' : '#eff6ff',
                color: li.quantity > 1 ? '#92400e' : '#1d4ed8',
              }}>
                Qty {li.quantity}
              </span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export const OrdersTable: React.FC<OrdersTableProps> = ({
  orders,
  selectedOrders,
  onSelectionChange,
  onSelectAll,
  onOrderClick,
  onStatusChange,
  onPathaoStatusChange,
  onClearPathao,
  onTrashOrder,
  onRestoreOrder,
}) => {
  const allSelected = orders.length > 0 && selectedOrders.length === orders.length;

  const statusSelect = (order: CommerceOrder) => {
    const isTrash = order.websiteStatus === 'trash';
    const sc = isTrash ? { bg: '#fee2e2', color: '#991b1b', accent: '#dc2626' } : (STATUS_STYLE[order.status] ?? STATUS_STYLE.paid);
    return (
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={(e) => e.stopPropagation()}>
        {isTrash ? (
          <button
            type="button"
            onClick={() => onRestoreOrder(order)}
            title="Restore order from Trash"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 4,
              background: '#f1f5f9', color: '#0f172a', border: '1px solid #cbd5e1',
              borderRadius: 99, padding: '3px 9px', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer',
            }}
          >
            <Undo2 size={11} /> Restore
          </button>
        ) : (
          <>
            <select
              value={order.status}
              aria-label={`Status of order ${order.id}`}
              onChange={(e) => onStatusChange(order, e.target.value as OrderStatus)}
              style={{ background: sc.bg, color: sc.color, border: 'none', borderRadius: 99, padding: '4px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer', outline: 'none' }}
            >
              {ORDER_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
            <button
              type="button"
              onClick={() => onTrashOrder(order)}
              title={`Move ${order.id} to Trash`}
              aria-label={`Move ${order.id} to Trash`}
              style={{
                width: 24, height: 24, borderRadius: 6, border: '1px solid #e2e8f0',
                background: '#fff', color: '#94a3b8', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <Trash2 size={12} />
            </button>
          </>
        )}
      </div>
    );
  };

  const parcelSelect = (order: CommerceOrder) => {
    const current = order.pathaoStatus || 'Not Booked';
    const pc = parcelStatusColor(current);
    const hasCustom = !(PARCEL_STATUSES as readonly string[]).includes(current);
    return (
      <div style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }} onClick={(e) => e.stopPropagation()}>
        <select
          value={current}
          aria-label={`Parcel status of order ${order.id}`}
          onChange={(e) => {
            const val = e.target.value;
            if (val === '__clear__') onClearPathao(order);
            else onPathaoStatusChange(order, val);
          }}
          style={{
            background: '#f8fafc', color: pc, border: '1px solid #e2e8f0',
            borderRadius: 6, padding: '3px 7px', fontSize: '0.75rem', fontWeight: 700,
            cursor: 'pointer', outline: 'none', maxWidth: 165,
          }}
        >
          {hasCustom && <option value={current}>{current}</option>}
          {PARCEL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          {order.pathaoConsignment && <option value="__clear__">✕ Clear booking</option>}
        </select>
        {order.pathaoConsignment && (
          <div style={{ fontSize: '0.7rem', color: '#94a3b8', fontFamily: 'monospace' }}>{order.pathaoConsignment}</div>
        )}
      </div>
    );
  };

  return (
    <>
    {/* Phones: one card per order instead of a 9-column table */}
    <div className="orders-cards">
      {orders.length > 0 && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: '1px solid #eef1f5', fontSize: '0.78rem', color: '#64748b' }}>
          <input type="checkbox" checked={allSelected} onChange={(e) => onSelectAll(e.target.checked)} /> Select all on this page
        </label>
      )}
      {orders.map((order) => {
        const isSelected = selectedOrders.includes(order.id);
        return (
          <div key={order.id} role="button" tabIndex={0} onClick={() => onOrderClick(order)}
            onKeyDown={(e) => { if (e.key === 'Enter') onOrderClick(order); }}
            style={{ display: 'flex', gap: 10, padding: '12px 14px', borderBottom: '1px solid #eef1f5', background: isSelected ? '#eff6ff' : undefined, cursor: 'pointer' }}>
            <input type="checkbox" aria-label={`Select order ${order.id}`} checked={isSelected}
              onClick={(e) => e.stopPropagation()} onChange={(e) => onSelectionChange(order.id, e.target.checked)}
              style={{ marginTop: 3, width: 18, height: 18, flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 800, fontSize: '0.9rem' }}>{order.id} <span style={{ fontWeight: 500, color: '#94a3b8', fontSize: '0.75rem' }}>· {fmtDateTime(order.dateCreated)}</span></span>
                {statusSelect(order)}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
                <span style={{ fontSize: '0.86rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{order.customer}</span>
                <span style={{ fontWeight: 800, fontSize: '0.9rem', whiteSpace: 'nowrap' }}>{order.payable ? `৳${order.payable.toLocaleString()}` : '—'}</span>
              </div>
              <div style={{ marginTop: 2 }} onClick={(e) => e.stopPropagation()}><PhoneCell raw={order.phone || ''} /></div>
              <div style={{ fontSize: '0.78rem', color: '#475569', marginTop: 4, lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                {[order.address, order.city].filter(Boolean).join(', ') || '—'}
              </div>
              <div style={{ marginTop: 8 }}>
                <OrderItemsCell order={order} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                {parcelSelect(order)}
              </div>
            </div>
          </div>
        );
      })}
      {orders.length === 0 && (
        <div style={{ padding: '3rem', textAlign: 'center', color: '#9ca3af', fontSize: '0.875rem' }}>No orders found.</div>
      )}
    </div>

    <div className="table-wrap orders-table" style={{ overflowX: 'auto' }}>
      <table style={{ minWidth: 1120 }}>
        <thead>
          <tr>
            <th style={{ width: 36 }}>
              <input type="checkbox" aria-label="Select all orders" checked={allSelected} onChange={(e) => onSelectAll(e.target.checked)} />
            </th>
            <th>Order</th>
            <th>Customer</th>
            <th>Phone</th>
            <th>Address</th>
            <th>Products</th>
            <th style={{ textAlign: 'right' }}>COD</th>
            <th>Status</th>
            <th>Pathao</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => {
            const isSelected = selectedOrders.includes(order.id);

            return (
              <tr
                key={order.id}
                style={{ background: isSelected ? '#eff6ff' : undefined, cursor: 'pointer' }}
                onClick={() => onOrderClick(order)}
              >
                <td onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" aria-label={`Select order ${order.id}`} checked={isSelected} onChange={(e) => onSelectionChange(order.id, e.target.checked)} />
                </td>

                <td style={{ whiteSpace: 'nowrap' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.85rem' }}>{order.id}</div>
                  <div style={{ fontSize: '0.72rem', color: '#94a3b8', marginTop: 2 }}>{fmtDateTime(order.dateCreated)}</div>
                </td>
                <td style={{ fontSize: '0.875rem', fontWeight: 500, maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={order.customer}>{order.customer}</td>

                <td onClick={(e) => e.stopPropagation()}>
                  <PhoneCell raw={order.phone || ''} />
                </td>

                <td>
                  <div style={{ fontSize: '0.8rem', color: '#374151', width: 210, whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {[order.address, order.city].filter(Boolean).join(', ') || '—'}
                  </div>
                </td>

                <td style={{ maxWidth: 270, paddingTop: 8, paddingBottom: 8 }}>
                  <OrderItemsCell order={order} />
                </td>

                {/* COD (amount to collect) */}
                <td style={{ textAlign: 'right', fontWeight: 700, fontSize: '0.875rem', whiteSpace: 'nowrap' }}>
                  {order.payable ? `৳${order.payable.toLocaleString()}` : '—'}
                </td>

                <td onClick={(e) => e.stopPropagation()}>
                  {statusSelect(order)}
                </td>

                <td style={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                  {parcelSelect(order)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {orders.length === 0 && (
        <div style={{ padding: '3rem', textAlign: 'center', color: '#9ca3af', fontSize: '0.875rem' }}>
          No orders found.
        </div>
      )}
    </div>
    <style>{`
      .orders-cards { display: none; }
      @media (max-width: 760px) {
        .orders-cards { display: block; }
        .orders-table { display: none; }
      }
    `}</style>
    </>
  );
};
