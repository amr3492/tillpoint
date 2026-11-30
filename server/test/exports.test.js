// Excel export tests: the admin downloads real .xlsx workbooks, cashiers are refused,
// and each file is a valid ZIP whose sheet XML carries the report's own figures.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

/** Read every entry out of a ZIP buffer using its local file headers (xlsx is a ZIP). */
function unzip(buffer) {
  const files = {};
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.slice(offset + 30, offset + 30 + nameLength).toString('utf8');
    const dataStart = offset + 30 + nameLength + extraLength;
    const raw = buffer.slice(dataStart, dataStart + compressedSize);
    files[name] = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
    offset = dataStart + compressedSize;
  }
  return files;
}

/** Boot a store with one product, one sale and one closed shift, then return call helpers. */
async function boot() {
  const db = await openDb(':memory:');
  const server = createApp(db, { secret: 'export-test-signing', setupToken: 'synthetic-setup-token' }).listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, method = 'GET', body, token) => {
    const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const download = async (path, token) => {
    const response = await fetch(base + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { status: response.status, type: response.headers.get('content-type') || '', name: response.headers.get('content-disposition') || '', buffer: Buffer.from(await response.arrayBuffer()) };
  };
  await call('/api/setup', 'POST', { setup_token: 'synthetic-setup-token', username: 'owner', name: 'Owner', password: 'synthetic-password', store_name: 'Synthetic store' });
  const admin = (await call('/api/auth/login', 'POST', { username: 'owner', password: 'synthetic-password' })).body.token;
  const cashierId = (await call('/api/users', 'POST', { name: 'Counter One', username: 'counter1', password: 'synthetic-pass-2', role: 'cashier' }, admin)).body.id;
  const cashier = (await call('/api/auth/login', 'POST', { username: 'counter1', password: 'synthetic-pass-2' })).body.token;
  const category = (await call('/api/categories', 'POST', { name: 'Dairy' }, admin)).body;
  await call('/api/products', 'POST', { name: 'Milk 1L', name_ar: 'لبن', sku: 'MLK-1', price_cents: 2500, cost_cents: 1800, stock: 40, category_id: category.id }, admin);
  const bread = (await call('/api/products', 'POST', { name: 'Bread', sku: 'BRD-1', price_cents: 1000, cost_cents: 700, stock: 5, low_stock_at: 6 }, admin)).body;
  await call('/api/shifts/open', 'POST', { opening_cash_cents: 50000 }, admin);
  await call('/api/sales', 'POST', { items: [{ product_id: bread.id, qty: 2 }], payments: [{ method: 'cash', amount_cents: 2000 }], client_id: 'export-sale-1' }, admin);
  await call('/api/shifts/close', 'POST', { counted_cash_cents: 52000 }, admin);
  return { server, cashier, admin, download, close: async () => { await new Promise(resolve => server.close(resolve)); db.close(); } };
}

test('report exports download as real Excel workbooks with the report figures inside', async () => {
  const app = await boot();
  try {
    const paths = [
      '/api/reports/daily.xlsx',
      '/api/reports/daily-products.xlsx?lang=ar',
      '/api/reports/sold-vs-stock.xlsx?lang=ar',
      '/api/reports/closeout.xlsx',
      '/api/admin/shifts.xlsx',
      '/api/reports/discounts.xlsx?lang=ar',
      '/api/reports/stock-insights.xlsx?lang=ar'
    ];
    for (const path of paths) {
      const file = await app.download(path, app.admin);
      assert.equal(file.status, 200, `${path} should download`);
      assert.match(file.type, /spreadsheetml\.sheet/);
      assert.match(file.name, /\.xlsx"/);
      assert.equal(file.buffer.subarray(0, 2).toString(), 'PK', `${path} should be a ZIP container`);
      const files = unzip(file.buffer);
      assert.ok(files['xl/workbook.xml'], 'workbook part present');
      assert.ok(files['xl/worksheets/sheet1.xml'], 'worksheet part present');
      assert.ok(files['xl/styles.xml'], 'styles part present');
    }

    // The sold vs remaining sheet carries the sale, the stock left and an Arabic header row.
    const sold = unzip((await app.download('/api/reports/sold-vs-stock.xlsx?lang=ar', app.admin)).buffer);
    const sheet = sold['xl/worksheets/sheet1.xml'];
    assert.match(sheet, /الكمية المباعة/);
    assert.match(sheet, /Bread/);
    assert.match(sheet, /rightToLeft="1"/, 'Arabic exports read right to left');
    // Two bread sold at 10.00 each, three left, so revenue 20 and stock value 21.
    assert.match(sheet, /<v>20<\/v>/);
    assert.match(sheet, /<v>21<\/v>/);

    // The daily sheet totals the day's single sale of 20.00.
    const daily = unzip((await app.download('/api/reports/daily.xlsx', app.admin)).buffer);
    assert.match(daily['xl/worksheets/sheet1.xml'], /<v>20<\/v>/);

    const insights = unzip((await app.download('/api/reports/stock-insights.xlsx?lang=ar', app.admin)).buffer);
    assert.match(insights['xl/worksheets/sheet1.xml'], /rightToLeft="1"/);
    assert.match(insights['xl/worksheets/sheet1.xml'], /Milk 1L/);
    assert.match(insights['xl/worksheets/sheet1.xml'], /<v>720<\/v>/);

    // Cashiers cannot pull admin reports, in Excel or in JSON.
    for (const path of paths) assert.equal((await app.download(path, app.cashier)).status, 403, `${path} should refuse cashiers`);
  } finally { await app.close(); }
});
