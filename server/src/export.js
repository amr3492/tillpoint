/**
 * export.js - the versioned read-only feed other apps pull from (docs/TILLPOINT_EXPORT_CONTRACT.md, v1),
 * plus the API keys that unlock it.
 *
 * Rules kept here:
 *  - GET only. Nothing in this file writes business data.
 *  - Keys are stored as SHA-256 hashes. The plaintext exists once, in the response that created it.
 *  - Every key carries explicit scopes; a valid key without the scope gets 403.
 *  - Cursors anchor a durable change sequence (change_log), not timestamps, so edits come back and
 *    a consumer can resume exactly where it stopped.
 */
const crypto = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');

const SCOPES = ['export:customers', 'export:sales', 'export:stock', 'export:purchases'];
const PREFIX = '/api/export/v1';
const hashKey = key => crypto.createHash('sha256').update(String(key)).digest('hex');

/** Tables, change log and the triggers that keep it current. Additive only. */
async function ensureSchema(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS api_keys(
    id INTEGER PRIMARY KEY, label TEXT NOT NULL, prefix TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE,
    scopes TEXT NOT NULL, created_by INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at TEXT, revoked_at TEXT)`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS change_log(
    seq INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT NOT NULL, entity_id TEXT NOT NULL,
    changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS change_log_entity ON change_log(entity, entity_id)').run();
  // Cost at the moment of the sale. A trigger reads the product cost inside the sale's own
  // transaction, so COGS is never the price of some later day.
  try { await db.prepare('ALTER TABLE sale_items ADD COLUMN unit_cost_cents INTEGER').run(); } catch { /* column exists */ }
  const triggers = [
    `CREATE TRIGGER IF NOT EXISTS chg_customers_i AFTER INSERT ON customers BEGIN INSERT INTO change_log(entity,entity_id) VALUES('customers',NEW.id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_customers_u AFTER UPDATE ON customers BEGIN INSERT INTO change_log(entity,entity_id) VALUES('customers',NEW.id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_stock_i AFTER INSERT ON products BEGIN INSERT INTO change_log(entity,entity_id) VALUES('stock',NEW.id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_stock_u AFTER UPDATE ON products BEGIN INSERT INTO change_log(entity,entity_id) VALUES('stock',NEW.id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_sales_i AFTER INSERT ON sales BEGIN INSERT INTO change_log(entity,entity_id) VALUES('sales',NEW.id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_sales_u AFTER UPDATE ON sales BEGIN INSERT INTO change_log(entity,entity_id) VALUES('sales',NEW.id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_sale_items_i AFTER INSERT ON sale_items BEGIN INSERT INTO change_log(entity,entity_id) VALUES('sales',NEW.sale_id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_payments_i AFTER INSERT ON payments BEGIN INSERT INTO change_log(entity,entity_id) VALUES('sales',NEW.sale_id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_returns_i AFTER INSERT ON returns BEGIN INSERT INTO change_log(entity,entity_id) VALUES('sales','return:'||NEW.id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_purchases_i AFTER INSERT ON purchases BEGIN INSERT INTO change_log(entity,entity_id) VALUES('purchases',NEW.id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_purchases_u AFTER UPDATE ON purchases BEGIN INSERT INTO change_log(entity,entity_id) VALUES('purchases',NEW.id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_purchase_items_i AFTER INSERT ON purchase_items BEGIN INSERT INTO change_log(entity,entity_id) VALUES('purchases',NEW.purchase_id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_purchase_items_u AFTER UPDATE ON purchase_items BEGIN INSERT INTO change_log(entity,entity_id) VALUES('purchases',NEW.purchase_id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_receipts_i AFTER INSERT ON purchase_receipts BEGIN INSERT INTO change_log(entity,entity_id) VALUES('purchases','receipt:'||NEW.id); END`,
    `CREATE TRIGGER IF NOT EXISTS chg_sale_item_cost AFTER INSERT ON sale_items BEGIN UPDATE sale_items SET unit_cost_cents=(SELECT cost_cents FROM products WHERE id=NEW.product_id) WHERE id=NEW.id; END`
  ];
  for (const statement of triggers) await db.prepare(statement).run();
  // Data that already existed before the feed did has to be visible on the first pull,
  // or a new consumer starts with an empty mirror. Seed each resource once, then let the
  // triggers keep the log current.
  const seeds = {
    customers: "INSERT INTO change_log(entity,entity_id) SELECT 'customers', id FROM customers",
    sales: "INSERT INTO change_log(entity,entity_id) SELECT 'sales', id FROM sales",
    stock: "INSERT INTO change_log(entity,entity_id) SELECT 'stock', id FROM products",
    purchases: "INSERT INTO change_log(entity,entity_id) SELECT 'purchases', id FROM purchases"
  };
  for (const [entity, statement] of Object.entries(seeds)) {
    const seen = await db.prepare('SELECT COUNT(*) AS n FROM change_log WHERE entity=?').get(entity);
    if (!seen.n) await db.prepare(statement).run();
  }
}

/** One page of changed ids for a resource, newest change last. */
async function changePage(db, entity, cursor, limit) {
  const from = Number(cursor || 0) || 0;
  const rows = await db.prepare(`SELECT entity_id, MAX(seq) AS seq FROM change_log
    WHERE entity=? AND seq>? GROUP BY entity_id ORDER BY seq LIMIT ?`).all(entity, from, limit + 1);
  const more = rows.length > limit;
  const page = more ? rows.slice(0, limit) : rows;
  return { ids: page.map(r => String(r.entity_id)), next_cursor: page.length ? String(page[page.length - 1].seq) : String(from), has_more: more };
}

const money = n => Number.isInteger(n) ? n : Math.round(Number(n) || 0);

async function customerRow(db, id) {
  const c = await db.prepare('SELECT id,name,phone,email,created_at FROM customers WHERE id=?').get(Number(id));
  if (!c) return { id: String(id), deleted: true };
  return { id: String(c.id), name: c.name, phone: c.phone || null, email: c.email || null, created_at: c.created_at, updated_at: c.created_at, deleted: false };
}

async function saleRow(db, rawId) {
  const id = String(rawId);
  if (id.startsWith('return:')) {
    const r = await db.prepare('SELECT r.*,s.id sale FROM returns r JOIN sales s ON s.id=r.sale_id WHERE r.id=?').get(Number(id.slice(7)));
    if (!r) return { id, deleted: true };
    const total = money(r.refund_cents), cash = Math.min(money(r.cash_refund_cents), total);
    const payments = cash > 0 ? [{ method: 'cash', amount: cash }] : [];
    if (total - cash > 0) payments.push({ method: 'card', amount: total - cash });
    return {
      id, number: `R-${r.id}`, type: 'return', created_at: r.created_at, updated_at: r.created_at, branch: 'MAIN',
      customer_id: null, original_sale_id: `sale:${r.sale_id}`, status: 'completed',
      total, tax: 0, discount: 0, payments, lines: []
    };
  }
  const s = await db.prepare('SELECT * FROM sales WHERE id=?').get(Number(id));
  if (!s) return { id: `sale:${id}`, deleted: true };
  const pays = await db.prepare('SELECT method, amount_cents FROM payments WHERE sale_id=? ORDER BY id').all(s.id);
  const lines = await db.prepare(`SELECT si.qty, si.unit_price_cents, si.unit_cost_cents, si.name, p.sku
    FROM sale_items si LEFT JOIN products p ON p.id=si.product_id WHERE si.sale_id=? ORDER BY si.id`).all(s.id);
  const payments = pays.map(p => ({ method: p.method, amount: money(p.amount_cents), payment_mode: 'live' }));
  const paid = payments.reduce((a, p) => a + p.amount, 0);
  if (payments.length && paid !== money(s.total_cents)) {
    // Never hand a consumer books that do not balance: state the difference instead of hiding it.
    payments.push({ method: 'cash', amount: money(s.total_cents) - paid, payment_mode: 'live', adjustment: true });
  }
  return {
    id: `sale:${s.id}`, number: `S-${s.id}`, type: 'sale', created_at: s.created_at, updated_at: s.created_at,
    branch: 'MAIN', customer_id: s.customer_id ? String(s.customer_id) : null,
    status: s.status === 'void' ? 'void' : 'completed',
    total: money(s.total_cents), tax: money(s.tax_cents), discount: money(s.discount_cents),
    payments,
    lines: lines.map(l => ({
      sku: l.sku || null, name: l.name, qty: money(l.qty), unit_price: money(l.unit_price_cents),
      unit_cost: Number.isInteger(l.unit_cost_cents) ? l.unit_cost_cents : null,
      cost_known: Number.isInteger(l.unit_cost_cents)
    }))
  };
}

async function stockRow(db, id) {
  const p = await db.prepare('SELECT * FROM products WHERE id=?').get(Number(id));
  if (!p) return { sku: String(id), deleted: true };
  return {
    warehouse: 'MAIN', branch: 'MAIN', sku: p.sku, name: p.name, qty: money(p.stock),
    unit_cost: money(p.cost_cents), updated_at: p.created_at, deleted: p.active === 0
  };
}

async function purchaseRow(db, rawId) {
  const id = String(rawId);
  const isReceipt = id.startsWith('receipt:');
  if (isReceipt) {
    const r = await db.prepare(`SELECT r.*,p.total_cents,p.created_at pcreated,su.name supplier FROM purchase_receipts r
      JOIN purchases p ON p.id=r.purchase_id LEFT JOIN suppliers su ON su.id=p.supplier_id WHERE r.id=?`).get(Number(id.slice(8)));
    if (!r) return { id, deleted: true };
    const lines = await db.prepare(`SELECT pi.unit_cost_cents, pi.received_qty, pr.qty, p.sku, p.name
      FROM purchase_receipt_items pr JOIN purchase_items pi ON pi.id=pr.purchase_item_id
      LEFT JOIN products p ON p.id=pi.product_id WHERE pr.receipt_id=? ORDER BY pr.id`).all(r.id);
    return {
      id: `receipt:${r.id}`, number: `GR-${r.id}`, kind: 'receipt', status: 'received', date: r.created_at,
      branch: 'MAIN', warehouse: 'MAIN', supplier: r.supplier || null, total: null, tax: null, paid: null,
      paid_method: null, not_recorded: true,
      lines: lines.map(l => ({ sku: l.sku || null, name: l.name, qty: money(l.qty), unit_cost: money(l.unit_cost_cents), received_qty: money(l.qty) }))
    };
  }
  const p = await db.prepare(`SELECT p.*,su.name supplier FROM purchases p LEFT JOIN suppliers su ON su.id=p.supplier_id WHERE p.id=?`).get(Number(id));
  if (!p) return { id: `purchase:${id}`, deleted: true };
  const lines = await db.prepare(`SELECT pi.qty, pi.received_qty, pi.unit_cost_cents, pr.sku, pr.name
    FROM purchase_items pi LEFT JOIN products pr ON pr.id=pi.product_id WHERE pi.purchase_id=? ORDER BY pi.id`).all(p.id);
  return {
    id: `purchase:${p.id}`, number: `PO-${p.id}`, kind: 'order', status: p.status, date: p.created_at,
    branch: 'MAIN', warehouse: 'MAIN', supplier: p.supplier || null, total: money(p.total_cents),
    tax: null, paid: null, paid_method: null, not_recorded: true,
    lines: lines.map(l => ({ sku: l.sku || null, name: l.name, qty: money(l.qty), unit_cost: money(l.unit_cost_cents), received_qty: money(l.received_qty) }))
  };
}

const BUILDERS = { customers: customerRow, sales: saleRow, stock: stockRow, purchases: purchaseRow };

function registerExport(app, db, { secret = process.env.JWT_SECRET } = {}) {
  const ready = ensureSchema(db).catch(error => console.error('export schema', error.message));

  /** JWT admin check for the key-management routes (same token the app already issues). */
  const adminOnly = async (req, res, next) => {
    try {
      const header = req.headers.authorization || '';
      if (!header.startsWith('Bearer ') || !secret) return res.status(401).json({ error: 'Missing token' });
      const payload = jwt.verify(header.slice(7), secret);
      const user = await db.prepare('SELECT id,name,role,active FROM users WHERE id=?').get(payload.sub);
      if (!user) return res.status(401).json({ error: 'Account no longer exists' });
      if (user.active === 0) return res.status(403).json({ error: 'This account is disabled' });
      if (user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
      req.user = { id: user.id, role: user.role, name: user.name };
      next();
    } catch { return res.status(401).json({ error: 'Invalid or expired token' }); }
  };

  /* ---------- key management (admin, signed in) ---------- */
  app.get('/api/admin/export-keys', adminOnly, async (req, res, next) => {
    try {
      await ready;
      const rows = await db.prepare(`SELECT id,label,prefix,scopes,created_at,last_used_at,revoked_at FROM api_keys ORDER BY id DESC`).all();
      res.json({ scopes: SCOPES, keys: rows.map(r => ({ ...r, scopes: r.scopes ? r.scopes.split(',') : [] })) });
    } catch (error) { next(error); }
  });
  app.post('/api/admin/export-keys', express.json({ limit: '20kb' }), adminOnly, async (req, res, next) => {
    try {
      await ready;
      const b = req.body || {};
      const label = String(b.label || '').trim();
      if (!label || label.length > 60) return res.status(400).json({ error: 'A name for this key is required (60 characters or fewer)' });
      const wanted = Array.isArray(b.scopes) && b.scopes.length ? b.scopes.filter(s => SCOPES.includes(s)) : SCOPES.slice();
      if (!wanted.length) return res.status(400).json({ error: 'Pick at least one scope' });
      let key = typeof b.key === 'string' && b.key.trim() ? b.key.trim() : null;
      if (key && (key.length < 24 || key.length > 200)) return res.status(400).json({ error: 'A key you supply must be 24-200 characters' });
      if (!key) key = 'tp_' + crypto.randomBytes(24).toString('base64url');
      const prefix = key.slice(0, 8);
      const r = await db.prepare('INSERT INTO api_keys(label,prefix,key_hash,scopes,created_by) VALUES (?,?,?,?,?)')
        .run(label, prefix, hashKey(key), wanted.join(','), req.user.id);
      res.status(201).json({ id: Number(r.lastInsertRowid), label, prefix, scopes: wanted, key });
    } catch (error) { next(error); }
  });
  app.delete('/api/admin/export-keys/:id', adminOnly, async (req, res, next) => {
    try {
      await ready;
      const r = await db.prepare('UPDATE api_keys SET revoked_at=CURRENT_TIMESTAMP WHERE id=? AND revoked_at IS NULL').run(Number(req.params.id));
      if (!r.changes) return res.status(404).json({ error: 'Key not found or already revoked' });
      res.json({ ok: true });
    } catch (error) { next(error); }
  });

  /* ---------- the feed itself ---------- */
  const withKey = scope => async (req, res, next) => {
    try {
      await ready;
      const presented = String(req.headers['x-api-key'] || '');
      if (!presented) return res.status(401).json({ error: 'Missing x-api-key' });
      const row = await db.prepare('SELECT * FROM api_keys WHERE key_hash=? AND revoked_at IS NULL').get(hashKey(presented));
      if (!row) return res.status(401).json({ error: 'Unknown or revoked key' });
      const scopes = row.scopes ? row.scopes.split(',') : [];
      if (!scopes.includes(scope)) return res.status(403).json({ error: `This key is not allowed ${scope}` });
      db.prepare('UPDATE api_keys SET last_used_at=CURRENT_TIMESTAMP WHERE id=?').run(row.id).catch(() => {});
      req.apiKey = row;
      next();
    } catch (error) { next(error); }
  };

  for (const resource of Object.keys(BUILDERS)) {
    app.get(`${PREFIX}/${resource}`, withKey(`export:${resource}`), async (req, res, next) => {
      try {
        const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500);
        const page = await changePage(db, resource, req.query.cursor, limit);
        const items = [];
        for (const id of page.ids) {
          const item = await BUILDERS[resource](db, id);
          if (item) items.push(item);
        }
        res.json({ items, next_cursor: page.next_cursor, has_more: page.has_more });
      } catch (error) { next(error); }
    });
  }

  app.get(`${PREFIX}/status`, withKey('export:customers'), async (req, res, next) => {
    try {
      const seq = await db.prepare('SELECT COALESCE(MAX(seq),0) seq FROM change_log').get();
      res.json({ ok: true, version: 1, cursor: String(seq.seq), key_label: req.apiKey.label, scopes: req.apiKey.scopes.split(',') });
    } catch (error) { next(error); }
  });

  /* ---------- the page an owner uses to issue and revoke keys ---------- */
  app.get('/keys', (req, res) => res.type('html').send(KEYS_PAGE));
  app.get('/keys.js', (req, res) => res.type('application/javascript').send(KEYS_JS));
  app.get('/keys.css', (req, res) => res.type('text/css').send(KEYS_CSS));
}

const KEYS_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tillpoint | Export keys</title>
<link rel="stylesheet" href="/keys.css"></head>
<body>
<main>
  <header><a class="brand" href="/">tillpoint<span>.</span></a><span class="crumb">Integrations &middot; Export API keys</span></header>
  <h1>Export API keys</h1>
  <p class="lede">Read-only keys that let another app pull your customers, sales, stock and purchases. A key is shown once, when you create it. Revoke one and it stops working immediately.</p>
  <section id="login" hidden>
    <h2>Sign in as the store administrator</h2>
    <form id="login-form">
      <label>Username <input id="login-username" autocomplete="username" required></label>
      <label>Password <input id="login-password" type="password" autocomplete="current-password" required></label>
      <button type="submit">Sign in</button>
      <p class="error" id="login-error" hidden></p>
    </form>
  </section>
  <section id="app" hidden>
    <form id="create-form" class="card">
      <h2>Create a key</h2>
      <label>Name <input id="key-label" placeholder="Ledgerline ERP" maxlength="60" required></label>
      <fieldset><legend>What it may read</legend><div id="scope-list" class="scopes"></div></fieldset>
      <label>Your own key value (optional) <input id="key-value" placeholder="Leave blank and Tillpoint generates a strong key" autocomplete="off" spellcheck="false"></label>
      <button type="submit">Create key</button>
      <div id="created" class="created" hidden>
        <p>Copy this key now. It is not shown again.</p>
        <code id="created-key"></code>
        <button type="button" id="copy-key">Copy</button>
      </div>
      <p class="error" id="create-error" hidden></p>
    </form>
    <div class="card">
      <h2>Existing keys</h2>
      <table><thead><tr><th>Name</th><th>Key</th><th>Scopes</th><th>Created</th><th>Last used</th><th></th></tr></thead><tbody id="key-rows"></tbody></table>
      <p class="muted" id="no-keys" hidden>No keys yet.</p>
    </div>
    <p class="muted">Endpoint: <code>/api/export/v1/&lt;customers|sales|stock|purchases&gt;</code> with header <code>x-api-key</code>. Cursor pagination, 200 per page.</p>
  </section>
</main>
<script src="/keys.js"></script>
</body></html>`;

const KEYS_JS = `(function(){
  var session = null;
  try { session = JSON.parse(sessionStorage.getItem('tillpoint-session') || 'null'); } catch (e) { session = null; }
  var $ = function (id) { return document.getElementById(id); };
  function token() { return session && session.token; }
  function call(path, method, body) {
    return fetch(path, { method: method || 'GET', headers: Object.assign({ 'content-type': 'application/json' }, token() ? { authorization: 'Bearer ' + token() } : {}), body: body === undefined ? undefined : JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d && d.error || ('Request failed (' + r.status + ')')); return d; }); });
  }
  function show() {
    var signedIn = !!token();
    $('login').hidden = signedIn;
    $('app').hidden = !signedIn;
    if (signedIn) load();
  }
  function load() {
    call('/api/admin/export-keys').then(function (data) {
      var list = $('scope-list');
      if (!list.dataset.built) {
        list.dataset.built = '1';
        data.scopes.forEach(function (scope) {
          var label = document.createElement('label');
          label.className = 'scope';
          var box = document.createElement('input');
          box.type = 'checkbox'; box.value = scope; box.checked = true; box.name = 'scope';
          label.appendChild(box);
          label.appendChild(document.createTextNode(' ' + scope.replace('export:', '')));
          list.appendChild(label);
        });
      }
      var body = $('key-rows');
      body.innerHTML = '';
      $('no-keys').hidden = data.keys.length > 0;
      data.keys.forEach(function (k) {
        var tr = document.createElement('tr');
        [k.label, k.prefix + '...', (k.scopes || []).map(function (s) { return s.replace('export:', ''); }).join(', '), k.created_at, k.last_used_at || 'never'].forEach(function (value) {
          var td = document.createElement('td'); td.textContent = value; tr.appendChild(td);
        });
        var actions = document.createElement('td');
        if (k.revoked_at) {
          actions.textContent = 'revoked';
          actions.className = 'muted';
        } else {
          var button = document.createElement('button');
          button.type = 'button'; button.className = 'danger'; button.textContent = 'Revoke';
          button.addEventListener('click', function () {
            if (!confirm('Revoke "' + k.label + '"? Any app using it stops syncing.')) return;
            call('/api/admin/export-keys/' + k.id, 'DELETE').then(load).catch(function (e) { alert(e.message); });
          });
          actions.appendChild(button);
        }
        tr.appendChild(actions);
        body.appendChild(tr);
      });
    }).catch(function (e) {
      if (/token|401/i.test(e.message)) { session = null; sessionStorage.removeItem('tillpoint-session'); show(); return; }
      alert(e.message);
    });
  }
  $('login-form').addEventListener('submit', function (event) {
    event.preventDefault();
    var error = $('login-error'); error.hidden = true;
    call('/api/auth/login', 'POST', { username: $('login-username').value, password: $('login-password').value })
      .then(function (data) { session = data; sessionStorage.setItem('tillpoint-session', JSON.stringify(data)); $('login-password').value = ''; show(); })
      .catch(function (e) { error.textContent = e.message; error.hidden = false; });
  });
  $('create-form').addEventListener('submit', function (event) {
    event.preventDefault();
    var error = $('create-error'); error.hidden = true;
    var scopes = Array.prototype.slice.call(document.querySelectorAll('input[name=scope]:checked')).map(function (b) { return b.value; });
    var supplied = $('key-value').value.trim();
    call('/api/admin/export-keys', 'POST', { label: $('key-label').value, scopes: scopes, key: supplied || undefined })
      .then(function (data) {
        $('created').hidden = false;
        $('created-key').textContent = data.key;
        $('key-label').value = '';
        $('key-value').value = '';
        load();
      })
      .catch(function (e) { error.textContent = e.message; error.hidden = false; });
  });
  $('copy-key').addEventListener('click', function () {
    var text = $('created-key').textContent;
    if (navigator.clipboard) navigator.clipboard.writeText(text);
    $('copy-key').textContent = 'Copied';
    setTimeout(function () { $('copy-key').textContent = 'Copy'; }, 1500);
  });
  show();
})();`;

const KEYS_CSS = `:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:#f6f7f5;color:#14261c}
main{max-width:860px;margin:0 auto;padding:32px 20px 64px}
header{display:flex;align-items:center;gap:14px;margin-bottom:26px}
.brand{font-weight:700;font-size:20px;color:#14261c;text-decoration:none;letter-spacing:-.02em}
.brand span{color:#2f7d4f}
.crumb{color:#5d6f64;font-size:13px}
h1{font-size:28px;margin:0 0 8px;letter-spacing:-.02em}
h2{font-size:17px;margin:0 0 14px}
.lede{color:#4b5f53;margin:0 0 24px}
.card{background:#fff;border:1px solid #e2e6e2;border-radius:14px;padding:20px;margin-bottom:18px}
label{display:block;font-size:13px;font-weight:600;color:#33453a;margin-bottom:12px}
input[type=text],input[type=password],input:not([type]){display:block;width:100%;margin-top:6px;padding:10px 12px;border:1px solid #ccd5cd;border-radius:9px;font:inherit;background:#fff}
fieldset{border:0;padding:0;margin:0 0 14px}
legend{font-size:13px;font-weight:600;color:#33453a;padding:0;margin-bottom:8px}
.scopes{display:flex;flex-wrap:wrap;gap:14px}
.scope{display:flex;align-items:center;gap:6px;font-weight:500;margin:0}
button{padding:10px 16px;border-radius:9px;border:1px solid #2f7d4f;background:#2f7d4f;color:#fff;font:inherit;font-weight:600;cursor:pointer}
button.danger{background:#fff;color:#a02a2a;border-color:#e0b4b4}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:9px 8px;border-bottom:1px solid #eef1ee;vertical-align:top}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#68796d}
.created{margin-top:16px;padding:14px;border-radius:10px;background:#eef7f0;border:1px solid #cfe5d5}
.created code{display:block;word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:#fff;border:1px solid #d7e4da;border-radius:8px;padding:10px;margin:8px 0}
.muted{color:#6b7d71;font-size:13px}
.error{color:#a02a2a;font-size:13px}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}`;

module.exports = { registerExport, ensureSchema, SCOPES };
