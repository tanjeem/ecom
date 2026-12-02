import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectedTotal, priceNote, pricePayload, priceProblems, pricingView, type WooPricingOrder } from '../priceEdit';

const order = (over: Partial<WooPricingOrder> = {}): WooPricingOrder => ({
  id: 8465, status: 'processing', total: '3300', total_tax: '0',
  line_items: [
    { id: 1, name: 'Hazel | Denim Jacket - L', quantity: 1, subtotal: '1610', total: '1610' },
    { id: 2, name: 'Noah | Hoodie - M', quantity: 2, subtotal: '1610', total: '1610' },
  ],
  shipping_lines: [{ id: 9, method_title: 'Inside Dhaka', total: '80' }],
  fee_lines: [],
  meta_data: [],
  ...over,
});

test('view: price per piece, delivery, no discount', () => {
  const v = pricingView(order());
  assert.deepEqual(v.items.map(i => [i.id, i.unitPrice, i.quantity]), [[1, 1610, 1], [2, 805, 2]]);
  assert.equal(v.delivery, 80);
  assert.equal(v.deliveryLabel, 'Inside Dhaka');
  assert.equal(v.discount, 0);
  assert.equal(v.blocked, null);
});

test('nothing changed → no update', () => {
  assert.equal(pricePayload(order(), { items: [{ id: 1, unitPrice: 1610 }, { id: 2, unitPrice: 805 }], delivery: 80, discount: 0 }), null);
});

test('item price, delivery and discount → only what changed, and the right total', () => {
  const c = { items: [{ id: 1, unitPrice: 1510 }, { id: 2, unitPrice: 805 }], delivery: 60, discount: 50 };
  assert.deepEqual(pricePayload(order(), c), {
    line_items: [{ id: 1, subtotal: '1510.00', total: '1510.00' }],
    shipping_lines: [{ id: 9, total: '60.00' }],
    fee_lines: [{ name: 'Discount', total: '-50.00', tax_status: 'none' }],
  });
  assert.equal(expectedTotal(order(), c), 1510 + 1610 + 60 - 50);
  assert.match(priceNote(order(), c, 'adminshingara'), /by adminshingara: Hazel \| Denim Jacket - L: ৳1,610 → ৳1,510; delivery ৳80 → ৳60; discount ৳0 → ৳50; total ৳3,300 → ৳3,130\./);
});

test('existing discount is updated or removed; pathao_payable kept in step', () => {
  const o = order({ total: '3250', fee_lines: [{ id: 7, name: 'Discount', total: '-50' }], meta_data: [{ key: 'pathao_payable', value: '3250' }] });
  assert.equal(pricingView(o).discount, 50);
  const same = { items: [], delivery: 80, discount: 0 };
  assert.deepEqual(pricePayload(o, same), { fee_lines: [{ id: 7, name: null }], meta_data: [{ key: 'pathao_payable', value: '3300' }] });
  assert.deepEqual(pricePayload(o, { ...same, discount: 100 })?.fee_lines, [{ id: 7, total: '-100.00' }]);
});

test('refuses what it cannot do safely', () => {
  assert.match(pricingView(order({ total_tax: '10' })).blocked!, /tax/);
  assert.match(pricingView(order({ shipping_lines: [{ id: 1, method_title: 'A', total: '1' }, { id: 2, method_title: 'B', total: '1' }] })).blocked!, /more than one/);
  assert.deepEqual(priceProblems(order(), { items: [{ id: 99, unitPrice: 1 }], delivery: 80, discount: 0 }), ['An item on this order has changed. Reload the order and try again.']);
  assert.deepEqual(priceProblems(order(), { items: [], delivery: 80, discount: 99999 }), ['The discount is bigger than the order.']);
  assert.deepEqual(priceProblems(order(), { items: [{ id: 1, unitPrice: -5 }], delivery: -1, discount: 0 }), ['Prices must be 0 or more.', 'Delivery charge must be 0 or more.']);
});
