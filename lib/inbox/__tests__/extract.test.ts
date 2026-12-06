import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findOrders, parseDateTag, findPhones, placeOf, sizesIn, dhakaDay, type ChatMessage, type CatalogProduct } from '../extract';

const sizes = (base: number, price: number, out: string[] = []) =>
  ['S', 'M', 'L', 'XL'].map((size, i) => ({ id: base + i + 1, size, price, inStock: !out.includes(size), stock: out.includes(size) ? 0 : 5 }));

const catalog: CatalogProduct[] = [
  { id: 6303, name: 'Hazel | Zipper Jacket', slug: 'hazel-zipper-jacket', price: 1575, inStock: true, variations: sizes(6303, 1575, ['XL']) },
  { id: 6201, name: 'Hazel | Denim Jacket', slug: 'hazel-denim-jacket', price: 1610, inStock: true, variations: sizes(6201, 1610) },
  { id: 6206, name: 'Henri | Quarter-Zip', slug: 'henri-quarter-zip', price: 1190, inStock: true, variations: sizes(6206, 1190) },
  { id: 6165, name: 'Mauve | Hoodie', slug: 'mauve-hoodie', price: 879, inStock: true, variations: sizes(6165, 879) },
  { id: 7168, name: 'Black | Gurkha Pant', slug: 'black-gurkha-pant', price: 1050, inStock: false, variations: sizes(7168, 1050, ['S', 'M', 'L', 'XL']) },
  { id: 6867, name: 'Damon', slug: 'damon', price: 2399, inStock: true, variations: sizes(6867, 2399) },
];

let n = 0;
const at = (s: string) => new Date(`2026-${s}:00+06:00`).toISOString();   // Dhaka wall-clock
const cust = (when: string, text: string, extra: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: `m${++n}`, at: at(when), fromPage: false, text, images: [], links: [], ...extra });
const page = (when: string, text: string): ChatMessage => ({ id: `m${++n}`, at: at(when), fromPage: true, text, images: [], links: [] });

test('phones: Bangla digits, +88, spaces and dashes; the page bKash number is ignored', () => {
  assert.deepEqual(findPhones('Number : ০১৭১২-৩৪৫৬৭৮'), ['01712345678']);
  assert.deepEqual(findPhones('+8801812 345678 and 01912345678'), ['01812345678', '01912345678']);
  assert.deepEqual(findPhones('order 1655 tk, house 12'), []);
  const orders = findOrders([page('11-25T20:10', 'Outside Dhaka 200 tk advance is required. 01711111111 here is our bkash number.')], catalog);
  assert.equal(orders.length, 0);
});

test('date tags', () => {
  const sent = at('11-27T12:00');
  assert.equal(parseDateTag('#27nov', sent), '2026-11-27');
  assert.equal(parseDateTag('✅ Order placed – 28 Nov', sent), '2026-11-28');
  assert.equal(parseDateTag('#nov 30', sent), '2026-11-30');
  assert.equal(parseDateTag('#2/12', sent), '2026-12-02');
  assert.equal(parseDateTag('#1jan', at('12-30T12:00')), '2027-01-01');
  assert.equal(parseDateTag('yes ashbe but ektu late hobe dec 3', sent), null);   // not a tag
  assert.equal(parseDateTag('Delivery on 30 Nov', sent), null);
});

test('places and delivery charge', () => {
  assert.deepEqual(placeOf('house 12/A, mirpur.'), { city: 'Dhaka', deliveryCharge: 80 });
  assert.equal(placeOf('Munshiganj sadar, Nayagaon poschimpara').deliveryCharge, 130);
  assert.equal(placeOf('Motiganj, Shonagazi. Feni').city, 'Feni');
  assert.equal(placeOf('মানিকগঞ্জ, পররা').city, 'Manikganj');
  assert.equal(placeOf('Flat 3B, Dhaka 1219').deliveryCharge, 80);
  assert.equal(placeOf('Savar, Dhaka').deliveryCharge, 130);
  assert.equal(placeOf('Shonir akhra').deliveryCharge, 0);
});

test('sizes', () => {
  assert.deepEqual(sizesIn('Xl size'), ['XL']);
  assert.deepEqual(sizesIn('Small Size'), ['S']);
  assert.deepEqual(sizesIn('M'), ['M']);
  assert.deepEqual(sizesIn('this size is good'), []);
  assert.deepEqual(sizesIn('I am 5.8'), []);
});

test('labeled block in one message', () => {
  const [o] = findOrders([
    cust('11-26T17:47', 'Hazel zipper jacket available?'),
    page('11-26T18:35', 'You can send us your Name, Address, Number and Email to place an order'),
    cust('11-27T12:53', 'Name- Fardin Hasan\nphone-01712345678\nAddress- house 12/A, mirpur.\nSize-L'),
    page('11-27T12:53', 'Thank you! Your order is placed'),
  ], catalog);
  assert.equal(o.orderDate, '2026-11-27');
  assert.equal(o.dateSource, 'auto');
  assert.equal(o.name, 'Fardin Hasan');
  assert.equal(o.phone, '01712345678');
  assert.equal(o.address, 'house 12/A, mirpur.');
  assert.equal(o.deliveryCharge, 80);
  assert.equal(o.items[0].productId, 6303);
  assert.equal(o.items[0].variationId, 6303 + 3);       // L
  assert.equal(o.items[0].price, 1575);
});

test('details spread over separate messages, in any order', () => {
  const [o] = findOrders([
    cust('11-26T12:50', 'S size and M size er moddhe confused'),
    cust('11-26T23:37', '42 size er tshirt pori, S size tai try kore dekhi'),
    cust('11-26T23:37', 'Abdullah Ayon'),
    cust('11-26T23:38', 'Flat 3B, Road 4, Dhaka 1219'),
    cust('11-26T23:38', '01812345678'),
    cust('11-26T23:46', 'M size nile better hobe?'),
    cust('11-26T23:47', 'Henri quarter zip ta'),
  ], catalog);
  assert.equal(o.name, 'Abdullah Ayon');
  assert.equal(o.address, 'Flat 3B, Road 4, Dhaka 1219');
  assert.equal(o.items[0].productId, 6206);
  assert.equal(o.items[0].size, 'S');
  assert.ok(o.notes.some((x) => /sizes S, M/.test(x)));
});

test('phone first, then name, then address — and the advance note', () => {
  const [o] = findOrders([
    cust('11-25T21:52', 'This one', { images: ['https://img/1.jpg'] }),
    cust('11-25T21:53', 'Xl size'),
    cust('11-25T21:53', '01912345678'),
    cust('11-25T21:54', 'Shariar Alam Rahi'),
    cust('11-25T21:54', 'Motiganj, Shonagazi. Feni'),
    page('11-25T22:00', 'Outside Dhaka 200 tk advance is required.  01711111111 here is our bkash number. ( Send Money )'),
  ], catalog);
  assert.equal(o.phone, '01912345678');
  assert.equal(o.name, 'Shariar Alam Rahi');
  assert.equal(o.city, 'Feni');
  assert.equal(o.deliveryCharge, 130);
  assert.equal(o.items[0].productId, undefined);
  assert.equal(o.items[0].size, 'XL');
  assert.ok(o.notes.some((x) => /photo/.test(x)));
  assert.ok(o.notes.some((x) => /advance/.test(x)));
});

test('a website product link picks the exact product; out-of-stock size is flagged', () => {
  const [o] = findOrders([
    cust('11-20T10:00', '', { links: [{ url: 'https://l.facebook.com/l.php?u=https%3A%2F%2Fshingaraproduction.com%2Fproduct%2Fhazel-zipper-jacket%2F', name: 'Hazel | Zipper Jacket – Shingara Production' }] }),
    cust('11-20T10:01', 'XL size'),
    cust('11-20T10:02', 'Rahim Uddin 01512345678 Uttara sector 7'),
  ], catalog);
  assert.equal(o.name, 'Rahim Uddin');
  assert.equal(o.address, 'Uttara sector 7');
  assert.equal(o.items[0].productId, 6303);
  assert.ok(o.notes.some((x) => /out of stock/.test(x)));
});

test('a colour-named style needs its product type', () => {
  const [o] = findOrders([cust('11-20T10:00', 'The black oversized one'), cust('11-20T10:02', 'Karim 01512345678, Mirpur 10')], catalog);
  assert.equal(o.items[0].productId, undefined);
});

test('a date tag moves the order; a new phone a week later is a separate order', () => {
  const orders = findOrders([
    cust('11-20T23:30', 'Rahim Uddin\n01512345678\nMirpur 10, Dhaka\nDamon M size'),
    page('11-21T00:10', '✅ Order placed – #22nov'),
    cust('11-28T11:00', 'Abar order korbo\nMauve hoodie L size\nRahim Uddin\n01512345678\nMirpur 10, Dhaka'),
  ], catalog);
  assert.equal(orders.length, 2);
  assert.equal(orders[0].orderDate, '2026-11-22');
  assert.equal(orders[0].dateSource, 'tag');
  assert.equal(orders[0].items[0].productId, 6867);
  assert.equal(orders[1].orderDate, '2026-11-28');
  assert.equal(orders[1].items[0].productId, 6165);
});

test('dates use Dhaka time, not UTC', () => {
  assert.equal(dhakaDay('2026-11-26T19:30:00Z'), '2026-11-27');   // 1:30 am in Dhaka
});

test('address continues on the next line; payment numbers are not the contact number', () => {
  const [o] = findOrders([
    cust('11-25T19:52', 'Denim'),
    cust('11-25T19:53', 'S size'),
    cust('11-25T20:00', 'Adsress : Munshiganj sadar\nNayagaon poschimpara sarkar bari\nNumber : 01912345678\nEmail : someone@gmail.com'),
    cust('11-25T20:30', 'Bkash-01811111111\nContact number-01912345678'),
  ], catalog);
  assert.equal(o.address, 'Munshiganj sadar, Nayagaon poschimpara sarkar bari');
  assert.equal(o.phone, '01912345678');
  assert.equal(o.email, 'someone@gmail.com');
  assert.equal(o.name, '');                       // "Denim" alone is not a name
  assert.ok(!o.notes.some((x) => /more than one number/.test(x)));
});

test('a one-word name inside a details block is kept', () => {
  const [o] = findOrders([cust('11-25T19:52', 'Ayman\n01912345678\nMirpur 2, Dhaka')], catalog);
  assert.equal(o.name, 'Ayman');
});

test('a second number "to add too" keeps the first, and is not a quantity or an address', () => {
  const [o] = findOrders([
    cust('11-26T23:37', 'S size tai try kore dekhi'),
    cust('11-26T23:37', 'Abdullah Ayon'),
    cust('11-26T23:38', 'Flat B02, House 6&8, Road 16, block C, Banasree, Dhaka 1219'),
    cust('11-26T23:38', '01812345678'),
    cust('11-26T23:46', 'M size nile better hobe?'),
    page('11-27T07:25', 'Take M'),
    page('11-27T07:25', 'Confirming hazel denim L'),
    cust('11-27T07:26', 'Bhaiya tahole M size ta din'),
    cust('11-27T07:27', '01912345678'),
    cust('11-27T07:28', '2 ta phone no add korar option thakle ei number tao kindly add kore din'),
  ], catalog);
  assert.equal(o.name, 'Abdullah Ayon');
  assert.equal(o.phone, '01812345678');
  assert.equal(o.address, 'Flat B02, House 6&8, Road 16, block C, Banasree, Dhaka 1219');
  assert.equal(o.deliveryCharge, 80);
  assert.equal(o.items[0].productId, 6201);       // Hazel | Denim Jacket
  assert.equal(o.items[0].size, 'M');
  assert.equal(o.items[0].qty, 1);
  assert.ok(o.notes.some((x) => /01912345678/.test(x)));
});

test('label names that are dates', async () => {
  const { parseLabelDate } = await import('../extract');
  const at = new Date('2026-11-27T10:00:00Z').toISOString();
  assert.equal(parseLabelDate('Nov 28', at), '2026-11-28');
  assert.equal(parseLabelDate('28 Nov', at), '2026-11-28');
  assert.equal(parseLabelDate('nov28', at), '2026-11-28');
  assert.equal(parseLabelDate('28MARCH26', at), '2026-03-28');
  assert.equal(parseLabelDate('28DEC25', at), '2025-12-28');
  assert.equal(parseLabelDate('Intake', at), null);
  assert.equal(parseLabelDate('PATHAO ORDER PLACED', at), null);
  assert.equal(parseLabelDate('ad_id.120249449510570157', at), null);
});

test('a label moves an order placed on the 25th to the 26th — even a week later', () => {
  const msgs = [cust('11-25T20:00', 'Rahim Uddin\n01512345678\nMirpur 10, Dhaka\nDamon M size')];
  const [moved] = findOrders(msgs, catalog, [{ name: 'Nov 26', at: at('11-25T21:00') }]);
  assert.equal(moved.orderDate, '2026-11-26');
  assert.equal(moved.dateSource, 'tag');
  const [late] = findOrders(msgs, catalog, [{ name: 'Nov 28', at: at('11-27T23:00') }]);
  assert.equal(late.orderDate, '2026-11-28');
  const [none] = findOrders(msgs, catalog, [{ name: 'Intake', at: at('11-25T21:00') }]);
  assert.equal(none.orderDate, '2026-11-25');
});

test('a labelled chat with no phone in the text still shows up for its date', () => {
  const [o] = findOrders([cust('11-27T20:00', 'Hazel zipper jacket L size', { images: ['x'] })], catalog, [{ name: 'Nov 28', at: at('11-27T21:00') }]);
  assert.equal(o.orderDate, '2026-11-28');
  assert.equal(o.phone, '');
  assert.equal(o.items[0].productId, 6303);
  assert.ok(o.notes[0].includes('phone'));
});

test('webhook payload → label events', async () => {
  const { labelEventsFrom } = await import('../labelEvents');
  const ev = labelEventsFrom({ object: 'page', entry: [{ id: '1', time: 1764300000, changes: [
    { field: 'inbox_labels', value: { user: { id: 'PSID1' }, label: { id: 'L1', page_label_name: 'Nov 28' }, action: 'add' } },
    { field: 'feed', value: {} },
  ] }] });
  assert.equal(ev.length, 1);
  assert.equal(ev[0].psid, 'PSID1');
  assert.equal(ev[0].label_name, 'Nov 28');
  assert.equal(ev[0].action, 'add');
});

test('an in-app date ("28 Nov 2026") works like a label, and the latest date wins', async () => {
  const { parseLabelDate } = await import('../extract');
  assert.equal(parseLabelDate('28 Nov 2026', new Date().toISOString()), '2026-11-28');
  const msgs = [cust('11-25T20:00', 'Rahim Uddin\n01512345678\nMirpur 10, Dhaka')];
  const [o] = findOrders(msgs, catalog, [{ name: 'Nov 27', at: at('11-25T21:00') }, { name: '28 Nov 2026', at: at('11-26T09:00') }]);
  assert.equal(o.orderDate, '2026-11-28');
});

test('igThreadId extracts the Business Suite selected_item_id from a Graph API Instagram thread id', async () => {
  const { igThreadId } = await import('../../integrations/messenger');
  const sample = 'aWdfZAG06MTpJR01lc3NhZA2VUaHJlYWQ6MTc4NDE0MDgxNDcxNTU5Mjc6MzQwMjgyMzY2ODQxNzEwMzAxMjQ0MjU5MzM3MTQ4ODI5OTQwMTgy';
  assert.equal(igThreadId(sample), '340282366841710301244259337148829940182');
  assert.equal(igThreadId('t_1517733181425182'), null);
});

test('exchange orders ignore product prices and custom_total overrides COD total', async () => {
  const { draftCodTotal, draftProblems } = await import('../draftEdits');
  const item = { product: 'Hazel | Zipper Jacket - L', productId: 6303, variationId: 6306, qty: 1, price: 1575 };
  assert.equal(draftCodTotal({ order_type: 'new', delivery_charge: 80, items: [item] }), 1655);
  assert.equal(draftCodTotal({ order_type: 'exchange', delivery_charge: 80, items: [item] }), 80);
  assert.equal(draftCodTotal({ order_type: 'exchange', delivery_charge: 0, items: [item] }), 0);
  assert.equal(draftCodTotal({ order_type: 'new', delivery_charge: 80, custom_total: 1200, items: [item] }), 1200);
  assert.equal(draftCodTotal({ order_type: 'exchange', delivery_charge: 80, custom_total: 250, items: [item] }), 250);
  assert.equal(
    draftProblems({ name: 'Test', phone: '01712345678', address: 'Mirpur', delivery_charge: 0, order_type: 'exchange', items: [item] }, () => true),
    null,
  );
  assert.ok(
    draftProblems({ name: 'Test', phone: '01712345678', address: 'Mirpur', delivery_charge: 0, order_type: 'new', items: [item] }, () => true),
  );
});

test('parseLabelDate never rolls old labels far into the future', async () => {
  const { parseLabelDate } = await import('../extract');
  assert.equal(parseLabelDate('11 Apr', '2026-12-06T12:00:00Z'), '2026-04-11');
  assert.equal(parseLabelDate('15 Mar', '2026-12-06T12:00:00Z'), '2026-03-15');
  assert.equal(parseLabelDate('Dec 6', '2026-12-06T12:00:00Z'), '2026-12-06');
  assert.equal(parseLabelDate('Jan 2', '2026-12-28T12:00:00Z'), '2027-01-02');
});
