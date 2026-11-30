// Team management tests: an administrator can add, disable, reset and remove accounts,
// a cashier can do none of it, and every change is written to the audit trail.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

/** Boot a store with one administrator and return helpers for calling the API as either role. */
async function boot() {
  const db = await openDb(':memory:');
  const server = createApp(db, { secret: 'team-test-signing', setupToken: 'synthetic-setup-token' }).listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, method = 'GET', body, token) => {
    const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  await call('/api/setup', 'POST', { setup_token: 'synthetic-setup-token', username: 'owner', name: 'Owner', password: 'synthetic-password', store_name: 'Synthetic store' });
  const admin = (await call('/api/auth/login', 'POST', { username: 'owner', password: 'synthetic-password' })).body.token;
  const created = await call('/api/users', 'POST', { name: 'Counter One', username: 'counter1', password: 'synthetic-pass-2', role: 'cashier' }, admin);
  const cashier = (await call('/api/auth/login', 'POST', { username: 'counter1', password: 'synthetic-pass-2' })).body.token;
  return { db, server, base, call, admin, cashier, cashierId: created.body.id, close: async () => { await new Promise(resolve => server.close(resolve)); db.close(); } };
}

test('a cashier cannot touch the team at all', async () => {
  const app = await boot();
  try {
    assert.equal((await app.call('/api/users', 'GET', undefined, app.cashier)).status, 403);
    assert.equal((await app.call('/api/users', 'POST', { name: 'X', username: 'x1', password: 'synthetic-pass-3', role: 'cashier' }, app.cashier)).status, 403);
    assert.equal((await app.call(`/api/users/${app.cashierId}`, 'PATCH', { active: false }, app.cashier)).status, 403);
    assert.equal((await app.call(`/api/users/${app.cashierId}/reset-password`, 'POST', {}, app.cashier)).status, 403);
    assert.equal((await app.call(`/api/users/${app.cashierId}`, 'DELETE', undefined, app.cashier)).status, 403);
    assert.equal((await app.call('/api/team/events', 'GET', undefined, app.cashier)).status, 403);
  } finally { await app.close(); }
});

test('admin adds a cashier with a generated password that works once handed over', async () => {
  const app = await boot();
  try {
    const created = await app.call('/api/users', 'POST', { name: 'Counter Two', username: 'counter2', role: 'cashier' }, app.admin);
    assert.equal(created.status, 201);
    assert.equal(created.body.generated, true);
    assert.ok(created.body.password && created.body.password.length >= 10, 'a generated password comes back once');
    const login = await app.call('/api/auth/login', 'POST', { username: 'counter2', password: created.body.password });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.role, 'cashier');
    assert.equal((await app.call('/api/users', 'POST', { name: 'Counter Three', username: 'counter3', password: 'short', role: 'cashier' }, app.admin)).status, 400);
    const chosen = await app.call('/api/users', 'POST', { name: 'Counter Three', username: 'counter3', password: 'synthetic-pass-3', role: 'cashier' }, app.admin);
    assert.equal(chosen.status, 201);
    assert.equal(chosen.body.generated, false);
    assert.equal(chosen.body.password, undefined, 'a password the admin typed is never echoed back');
    assert.equal((await app.call('/api/users', 'POST', { name: 'Dup', username: 'counter3', role: 'cashier' }, app.admin)).status, 409);
  } finally { await app.close(); }
});

test('disabling an account blocks sign-in and existing tokens immediately', async () => {
  const app = await boot();
  try {
    const disabled = await app.call(`/api/users/${app.cashierId}`, 'PATCH', { active: false }, app.admin);
    assert.equal(disabled.status, 200);
    assert.equal(disabled.body.active, 0);
    assert.equal((await app.call('/api/products', 'GET', undefined, app.cashier)).status, 403);
    assert.equal((await app.call('/api/auth/login', 'POST', { username: 'counter1', password: 'synthetic-pass-2' })).status, 403);
    assert.equal((await app.call(`/api/users/${app.cashierId}`, 'PATCH', { active: true }, app.admin)).status, 200);
    const again = await app.call('/api/auth/login', 'POST', { username: 'counter1', password: 'synthetic-pass-2' });
    assert.equal(again.status, 200);
    assert.equal((await app.call('/api/products', 'GET', undefined, again.body.token)).status, 200);
  } finally { await app.close(); }
});

test('admin resets a password and the old one stops working', async () => {
  const app = await boot();
  try {
    const reset = await app.call(`/api/users/${app.cashierId}/reset-password`, 'POST', {}, app.admin);
    assert.equal(reset.status, 200);
    assert.equal(reset.body.generated, true);
    assert.equal((await app.call('/api/auth/login', 'POST', { username: 'counter1', password: 'synthetic-pass-2' })).status, 401);
    assert.equal((await app.call('/api/auth/login', 'POST', { username: 'counter1', password: reset.body.password })).status, 200);
    assert.equal((await app.call(`/api/users/${app.cashierId}/reset-password`, 'POST', { password: 'short' }, app.admin)).status, 400);
  } finally { await app.close(); }
});

test('an admin cannot lock themselves out, and accounts with history are disabled not deleted', async () => {
  const app = await boot();
  try {
    const ownerId = (await app.call('/api/users', 'GET', undefined, app.admin)).body.find(u => u.username === 'owner').id;
    assert.equal((await app.call(`/api/users/${ownerId}`, 'PATCH', { active: false }, app.admin)).status, 400);
    assert.equal((await app.call(`/api/users/${ownerId}`, 'PATCH', { role: 'cashier' }, app.admin)).status, 400);
    assert.equal((await app.call(`/api/users/${ownerId}`, 'DELETE', undefined, app.admin)).status, 400);
    const fresh = await app.call('/api/users', 'POST', { name: 'Temp', username: 'temp1', role: 'cashier' }, app.admin);
    assert.equal((await app.call(`/api/users/${fresh.body.id}`, 'DELETE', undefined, app.admin)).status, 204);
    assert.equal((await app.call('/api/users', 'GET', undefined, app.admin)).body.some(u => u.username === 'temp1'), false);
    await app.call('/api/products', 'POST', { sku: 'TEAM-1', name: 'Test item', price_cents: 1000, stock: 5 }, app.admin);
    await app.call('/api/shifts/open', 'POST', { opening_cash_cents: 0 }, app.cashier);
    await app.call('/api/sales', 'POST', { items: [{ product_id: 1, qty: 1 }], payments: [{ method: 'cash', amount_cents: 1000 }], client_id: 'team-sale-1' }, app.cashier);
    const refused = await app.call(`/api/users/${app.cashierId}`, 'DELETE', undefined, app.admin);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /Disable it instead/);
  } finally { await app.close(); }
});

test('every team change lands in the audit trail', async () => {
  const app = await boot();
  try {
    const created = await app.call('/api/users', 'POST', { name: 'Counter Four', username: 'counter4', role: 'cashier' }, app.admin);
    await app.call(`/api/users/${created.body.id}`, 'PATCH', { name: 'Counter Four A' }, app.admin);
    await app.call(`/api/users/${created.body.id}`, 'PATCH', { active: false }, app.admin);
    await app.call(`/api/users/${created.body.id}/reset-password`, 'POST', {}, app.admin);
    await app.call(`/api/users/${created.body.id}`, 'DELETE', undefined, app.admin);
    const events = (await app.call('/api/team/events', 'GET', undefined, app.admin)).body;
    const actions = events.map(event => event.action);
    for (const action of ['created', 'updated', 'disabled', 'password_reset', 'deleted']) assert.ok(actions.includes(action), `${action} should be logged`);
    assert.equal(events[0].actor, 'Owner');
    // The account name is written into the event text, so the trail stays readable even
    // after the account itself is deleted.
    assert.match(events.find(event => event.action === 'created').detail, /Counter Four \(@counter4\)/);
    assert.match(events.find(event => event.action === 'deleted').detail, /@counter4/);
    assert.match(events.find(event => event.action === 'disabled').detail, /@counter4: disabled/);
  } finally { await app.close(); }
});
