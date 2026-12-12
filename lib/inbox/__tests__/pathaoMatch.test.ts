import test from 'node:test';
import assert from 'node:assert/strict';
import { findPortalMatchForDraft } from '../portalMatch';
import type { PathaoPortalOrder } from '../../integrations/pathao';

function portal(overrides: Partial<PathaoPortalOrder>): PathaoPortalOrder {
  return {
    order_consignment_id: 'ES2211263QMMZB',
    order_created_at: '2026-11-28 11:08:38',
    order_description: '',
    merchant_order_id: '',
    recipient_name: 'Customer',
    recipient_address: 'Dhaka',
    recipient_phone: '01772160859',
    order_amount: 0,
    total_fee: 60,
    delivery_fee: 60,
    order_status: 'Waiting for Pickup',
    order_status_updated_at: '2026-11-28 11:08:38',
    order_type: 'Delivery',
    item_type: 'Parcel',
    ...overrides,
  };
}

test('matches manual exchange parcel created on Pathao portal with old Website merchant_order_id', () => {
  const match = findPortalMatchForDraft(
    {
      order_number: 'IBX-3A0EA1AE',
      order_date: '2026-11-28',
      phone: '01812295118',
      order_type: 'exchange',
      items: [{ product: 'Henri', qty: 1, price: 1220 }],
      delivery_charge: 100,
      custom_total: null,
    },
    [
      portal({
        order_consignment_id: 'ES1611269K2JQV',
        merchant_order_id: '8356',
        recipient_phone: '01812295118',
        order_amount: 100,
      }),
    ],
    new Set(),
  );
  assert.equal(match?.order_consignment_id, 'ES1611269K2JQV');
});

test('matches manual portal exchange parcel with blank merchant_order_id by phone & 0 COD', () => {
  const match = findPortalMatchForDraft(
    {
      order_number: 'IBX-B5509541',
      order_date: '2026-11-28',
      phone: '01772160859',
      order_type: 'exchange',
      items: [{ product: 'Mauve', qty: 1, price: 1180 }],
      delivery_charge: 0,
      custom_total: null,
    },
    [
      portal({
        order_consignment_id: 'ES2211263QMMZB',
        merchant_order_id: '',
        recipient_phone: '01772160859',
        order_amount: 0,
      }),
    ],
    new Set(),
  );
  assert.equal(match?.order_consignment_id, 'ES2211263QMMZB');
});

test('ignores pickup cancelled, reverse, and already claimed parcels', () => {
  const match = findPortalMatchForDraft(
    {
      order_number: 'IBX-A8713A05',
      order_date: '2026-11-28',
      phone: '01894914313',
      order_type: 'exchange',
      items: [{ product: 'Noah', qty: 1, price: 1180 }],
      delivery_charge: 0,
      custom_total: null,
    },
    [
      portal({ order_consignment_id: 'RS221126', order_type: 'Return', recipient_phone: '01894914313' }),
      portal({ order_consignment_id: 'ES000001', order_status: 'Pickup Cancelled', recipient_phone: '01894914313' }),
      portal({ order_consignment_id: 'ES000002', recipient_phone: '01894914313' }),
    ],
    new Set(['ES000002']),
  );
  assert.equal(match, null);
});
