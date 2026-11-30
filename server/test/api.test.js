// Integration tests: start the API on a random port with an in-memory DB and call it with fetch.
const test = require('node:test');
const assert = require('node:assert');
const { openDb } = require('../src/db');
const { seed } = require('./fixtures');
const { createApp } = require('../src/app');

let server, base, admin, cashier;
const call = async (method, path, body, token) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text(); return { status: res.status, data: t ? JSON.parse(t) : null };
};
const login = async (u, p) => (await call('POST', '/api/auth/login', { username: u, password: p })).data.token;

test.before(async () => {
  const db = await openDb(':memory:'); await seed(db);
  await new Promise((r) => { server = createApp(db, { secret: 't' }).listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = await login('admin', 'admin123'); cashier = await login('cashier', 'cashier123');
});
test.after(() => server.close());
const product = async (q) => (await call('GET', `/api/products?q=${q}`, null, cashier)).data[0];

test('auth: wrong password rejected, token required', async () => {
  assert.strictEqual((await call('POST', '/api/auth/login', { username: 'admin', password: 'x' })).status, 401);
  assert.strictEqual((await call('GET', '/api/products')).status, 401);
});
test('roles: cashier cannot create products or users', async () => {
  assert.strictEqual((await call('POST', '/api/products', { sku: 'X', name: 'X', price_cents: 1 }, cashier)).status, 403);
  assert.strictEqual((await call('GET', '/api/users', null, cashier)).status, 403);
  assert.strictEqual((await call('POST', '/api/products', { sku: 'NEW-1', name: 'New', price_cents: 500, stock: 5 }, admin)).status, 201);
});
test('barcode search finds exactly one product', async () => {
  const p = await product('6001000000011'); assert.strictEqual(p.name, 'Mineral Water 500ml');
});
test('cannot sell without an open shift', async () => {
  const p = await product('6001000000011');
  assert.strictEqual((await call('POST', '/api/sales', { items: [{ product_id: p.id, qty: 1 }], payments: [{ method: 'cash', amount_cents: 1000 }] }, cashier)).status, 409);
});
test('shift + sale: server totals, tax, change, stock, idempotency', async () => {
  assert.strictEqual((await call('POST', '/api/shifts/open', { opening_cash_cents: 10000 }, cashier)).status, 201);
  const p = await product('6001000000028'); // Orange Juice 220c
  const body = { client_id: 'abc-1', items: [{ product_id: p.id, qty: 2 }], coupon: 'WELCOME10', payments: [{ method: 'cash', amount_cents: 1000 }] };
  const r = await call('POST', '/api/sales', body, cashier);
  assert.strictEqual(r.status, 201);
  assert.strictEqual(r.data.subtotal_cents, 440); assert.strictEqual(r.data.discount_cents, 44); // 10% off
  assert.strictEqual(r.data.tax_cents, Math.round(396 * 0.14)); assert.strictEqual(r.data.total_cents, 396 + 55);
  assert.strictEqual(r.data.change_cents, 1000 - 451);
  assert.strictEqual((await product('6001000000028')).stock, 38);
  const again = await call('POST', '/api/sales', body, cashier); // same client_id = no double sale
  assert.strictEqual(again.data.duplicate, true); assert.strictEqual((await product('6001000000028')).stock, 38);
});
test('payments must cover total; only cash can be overpaid; stock is enforced', async () => {
  const p = await product('6001000000035');
  const pay = (m, a, qty = 1) => call('POST', '/api/sales', { items: [{ product_id: p.id, qty }], payments: [{ method: m, amount_cents: a }] }, cashier);
  assert.strictEqual((await pay('cash', 10)).status, 400);
  assert.strictEqual((await pay('card', 99999)).status, 400);
  assert.strictEqual((await pay('cash', 99999, 9999)).status, 409);
  assert.strictEqual((await pay('card', 103)).status, 201); // 90c + 14% tax = 103
});
test('returns restock and record a refund; cannot over-return', async () => {
  await call('POST','/api/shifts/open',{opening_cash_cents:0},admin);
  const p = await product('6001000000042'); const before = p.stock;
  const s = await call('POST', '/api/sales', { items: [{ product_id: p.id, qty: 2 }], payments: [{ method: 'card', amount_cents: 171 }] }, cashier);
  const full = (await call('GET', `/api/sales/${s.data.id}`, null, cashier)).data;
  const r = await call('POST', `/api/sales/${s.data.id}/return`, { items: [{ sale_item_id: full.items[0].id, qty: 1 }] }, admin);
  assert.strictEqual(r.status, 201); assert.strictEqual(r.data.refund_cents, Math.round(75 * s.data.total_cents / 150));
  assert.strictEqual((await product('6001000000042')).stock, before - 1);
  assert.strictEqual((await call('POST', `/api/sales/${s.data.id}/return`, { items: [{ sale_item_id: full.items[0].id, qty: 2 }] }, admin)).status, 400);
});
test('closing the shift reports expected cash and variance', async () => {
  const r = await call('POST', '/api/shifts/close', { counted_cash_cents: 10000 }, cashier);
  assert.strictEqual(r.status, 200); assert.strictEqual(typeof r.data.variance_cents, 'number');
  assert.strictEqual(r.data.variance_cents, r.data.counted_cash_cents - r.data.expected_cash_cents);
});
test('reports show low stock; hold/resume bills work', async () => {
  const rep = (await call('GET', '/api/reports/summary', null, admin)).data;
  assert.ok(rep.low.find((x) => x.name === 'Toast Bread')); assert.ok(rep.today.sales >= 1);
  const h = await call('POST', '/api/held', { label: 'Table 3', payload: { items: [] } }, cashier);
  assert.strictEqual(h.status, 201);
  assert.strictEqual((await call('GET', '/api/held', null, cashier)).data.length, 1);
  assert.strictEqual((await call('DELETE', `/api/held/${h.data.id}`, null, cashier)).status, 204);
});

test('cashier panel cannot access admin reports, catalogue writes, customer edits or other receipts', async()=>{
 for(const route of ['/api/reports/summary','/api/reports/closeout','/api/users','/api/backup','/api/sales'])assert.strictEqual((await call('GET',route,null,cashier)).status,403);
 assert.strictEqual((await call('PATCH','/api/customers/1',{name:'Changed'},cashier)).status,403);
 const closeout=await call('GET','/api/reports/closeout',null,admin);assert.strictEqual(closeout.status,200);assert.ok(closeout.data.cashiers.length>=2);
 const shifts=(await call('GET','/api/shifts',null,cashier)).data;assert.ok(shifts.every(s=>s.user_name==='Demo Cashier'));
});
