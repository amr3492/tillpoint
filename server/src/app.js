/**
 * app.js - the Tillpoint REST API (Express). `createApp(db)` returns an Express app so tests can
 * run it against an in-memory database. Rules enforced here (never trust the browser):
 *  - prices, stock and totals are always recalculated on the server
 *  - sales are idempotent via `client_id` (lets the offline queue retry safely)
 *  - admin-only routes are guarded by `requireRole('admin')`
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { extendApi } = require('./extensions');
const { soldVsStock, dailyProducts } = require('./reports');
const { registerExcelRoutes } = require('./excel');
const { registerInsights } = require('./insights');
const { registerCrm } = require('./crm');
const { registerOrders } = require('./orders');
const { registerPurchasing } = require('./purchasing');
const { invoiceDiscount } = require('./discounts');
const { PaymentAdapter } = require('./payments');
const bad = (res, msg, code = 400) => res.status(code).json({
  error: msg
});
const int = v => Number.isInteger(v) ? v : NaN;
function createApp(db, {
  secret = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex'),
  setupToken = process.env.SETUP_TOKEN
} = {}) {
  const app = express();
  /** Await route work and commit atomically; any error rolls the entire request back. */
  const wrap = fn => async (req,res,next) => {
    // Buffer the body until commit so clients never see success for a failed write.
    const json = res.json.bind(res), end = res.end.bind(res);
    let pending;
    res.json = body => { pending = () => json(body); return res; };
    res.end = (...args) => { pending = () => end(...args); return res; };
    try { await db.atomic(() => fn(req,res,next)); res.json=json; res.end=end; pending?.(); }
    catch(error) { res.json=json; res.end=end; next(error); }
  };
  /** Join the request transaction rather than starting a second one. */
  const tx = fn => fn();
  app.set('trust proxy',1);
  app.use(helmet({contentSecurityPolicy:{directives:{'script-src':["'self'"],'style-src':["'self'","'unsafe-inline'"],'connect-src':["'self'"]}}}));
  app.use('/api/auth',rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:'draft-7',legacyHeaders:false}));
  app.use('/api/setup',rateLimit({windowMs:15*60*1000,limit:15,standardHeaders:'draft-7',legacyHeaders:false}));
  app.use(express.json({
    limit: '200kb'
  }));

  /* ---------- helpers ---------- */
  const setting = async k => (await db.prepare('SELECT value FROM settings WHERE key=?').get(k))?.value;
  const auth = (req, res, next) => {
    // reads "Authorization: Bearer <jwt>"
    const h = req.headers.authorization || '';
    if (!h.startsWith('Bearer ')) return bad(res, 'Missing token', 401);
    let payload;
    try { payload = jwt.verify(h.slice(7), secret); } catch { return bad(res, 'Invalid or expired token', 401); }
    // The token proves who signed in. Role and access are read from the database on every
    // request, so disabling an account or changing a role applies at once, not in 12 hours.
    db.prepare('SELECT id,name,role,active FROM users WHERE id=?').get(payload.sub).then(user => {
      if (!user) return bad(res, 'Account no longer exists', 401);
      if (user.active === 0) return bad(res, 'This account is disabled', 403);
      req.user = { id: user.id, role: user.role, name: user.name };
      next();
    }).catch(next);
  };
  const requireRole = role => (req, res, next) => req.user.role === role ? next() : bad(res, 'Admin only', 403);
  /**
   * Normalise an Egyptian mobile number to +201XXXXXXXXX. Empty input stays empty (walk-in sale).
   * Returns undefined when the number is present but not a valid Egyptian mobile.
   */
  const egyptPhone = value => {
    const digits = String(value ?? '').replace(/[^0-9]/g, '');
    if (!digits) return null;
    let local = digits.startsWith('0020') ? digits.slice(4) : digits.startsWith('20') ? digits.slice(2) : digits;
    if (local.startsWith('0')) local = local.slice(1);
    return /^1[0125]\d{8}$/.test(local) ? `+20${local}` : undefined;
  };
  /**
   * Mask a customer phone number for anything reachable without a login: keep the country
   * prefix and the last three digits, hide the rest. The full number stays on the
   * authenticated invoice and admin side only.
   */
  const maskPhone = value => {
    const digits = String(value || '');
    if (digits.length < 8) return '';
    return `${digits.slice(0, 5)}${'*'.repeat(Math.max(3, digits.length - 8))}${digits.slice(-3)}`;
  };
  /** Public receipt links use an unguessable token, so a customer can open their own receipt without an account. */
  const newReceiptToken = () => crypto.randomBytes(12).toString('base64url');

  const openShift = async userId => await db.prepare('SELECT * FROM shifts WHERE user_id=? AND closed_at IS NULL').get(userId);

  /* ---------- auth ---------- */
  app.get('/api/health', (req, res) => res.json({
    ok: true
  }));
  // A deployment secret prevents the first visitor from claiming the store.
  app.get('/api/setup', wrap(async (req,res) => res.json({ required: !(await db.prepare('SELECT id FROM users LIMIT 1').get()), tokenRequired: true })));
  app.post('/api/setup', wrap(async (req,res) => {
    if (await db.prepare('SELECT id FROM users LIMIT 1').get()) return bad(res,'Store already configured',409);
    const b = req.body || {};
    const provided = Buffer.from(String(b.setup_token || ''));
    const expected = Buffer.from(String(setupToken || ''));
    if (!setupToken || provided.length !== expected.length || !crypto.timingSafeEqual(provided,expected)) return bad(res,'Valid deployment setup token required',403);
    if (!/^[a-z0-9_.-]{3,40}$/.test(b.username || '') || typeof b.name !== 'string' || !b.name.trim() || typeof b.password !== 'string' || b.password.length < 10 || !b.store_name?.trim()) return bad(res,'Store, name, username (3+) and password (10+) required');
    await db.prepare('INSERT INTO users (username,name,password_hash,role) VALUES (?,?,?,?)').run(b.username,b.name.trim(),bcrypt.hashSync(b.password,12),'admin');
    for (const [key,value] of Object.entries({store_name:b.store_name.trim(),currency:'EGP',tax_percent:'0',points_per_100:'1'})) await db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run(key,value);
    res.status(201).json({ok:true});
  }));
  app.post('/api/auth/login', wrap(async (req, res) => {
    const {
      username,
      password
    } = req.body || {};
    const u = typeof username === 'string' && (await db.prepare('SELECT * FROM users WHERE username=?').get(username.trim().toLowerCase()));
    if (!u || typeof password !== 'string' || !bcrypt.compareSync(password, u.password_hash)) return bad(res, 'Wrong username or password', 401);
    if (u.active === 0) return bad(res, 'This account is disabled. Ask the store administrator to enable it.', 403);
    const token = jwt.sign({
      sub: u.id,
      role: u.role
    }, secret, {
      expiresIn: '12h'
    });
    res.json({
      token,
      user: {
        id: u.id,
        username: u.username,
        name: u.name,
        role: u.role
      }
    });
  }));
  // Public receipt: no login, only the token. Shows the store, the lines, the total and the phone on the invoice.
  app.get('/api/receipt/:token', wrap(async (req, res) => {
    const token = String(req.params.token || '');
    if (!/^[A-Za-z0-9_-]{10,40}$/.test(token)) return bad(res, 'Receipt not found', 404);
    const sale = await db.prepare('SELECT id,created_at,total_cents,subtotal_cents,discount_cents,discount_type,discount_value,discount_reason,tax_cents,phone FROM sales WHERE receipt_token=?').get(token);
    if (!sale) return bad(res, 'Receipt not found', 404);
    const items = await db.prepare('SELECT name,qty,unit_price_cents FROM sale_items WHERE sale_id=?').all(sale.id);
    // The token link needs no login, so the customer's full number never leaves the server here.
    const { phone, ...publicSale } = sale;
    res.json({ store: (await setting('store_name')) || 'Store', currency: (await setting('currency')) || 'EGP', sale: { ...publicSale, phone_masked: maskPhone(phone) }, items });
  }));

  /** Public receipt page: plain HTML so it opens on any phone, no login and no JavaScript required. */
  app.get('/r/:token', wrap(async (req, res) => {
    const token = String(req.params.token || '');
    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const sale = /^[A-Za-z0-9_-]{10,40}$/.test(token) ? await db.prepare('SELECT id,created_at,total_cents,subtotal_cents,discount_cents,discount_type,discount_value,discount_reason,tax_cents,phone FROM sales WHERE receipt_token=?').get(token) : null;
    if (!sale) return res.status(404).type('html').send('<!doctype html><title>Receipt</title><p style="font-family:system-ui;padding:2rem">This receipt link is not valid.</p>');
    const items = await db.prepare('SELECT name,qty,unit_price_cents FROM sale_items WHERE sale_id=?').all(sale.id);
    const money = cents => ((cents || 0) / 100).toFixed(2);
    const rows = items.map(i => `<tr><td>${esc(i.name)}</td><td>${i.qty}</td><td style="text-align:right">${money(i.unit_price_cents * i.qty)}</td></tr>`).join('');
    res.type('html').send(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Receipt #${sale.id}</title>
<body style="font-family:system-ui;background:#f6f7f9;margin:0;padding:1.5rem">
<div style="max-width:420px;margin:0 auto;background:#fff;border-radius:16px;padding:1.5rem;box-shadow:0 1px 3px rgba(0,0,0,.08)">
<h1 style="font-size:1.1rem;margin:0 0 .25rem">${esc((await setting('store_name')) || 'Store')}</h1>
<p style="color:#666;margin:0 0 1rem;font-size:.85rem">Receipt #${String(sale.id).padStart(4, '0')} · ${esc(sale.created_at)}</p>
<table style="width:100%;border-collapse:collapse;font-size:.9rem"><tbody>${rows}</tbody></table>
${sale.discount_cents ? `<p>Discount: ${money(sale.discount_cents)} ${esc(sale.discount_type === 'percent' ? `(${sale.discount_value}%)` : '')} · ${esc(sale.discount_reason || sale.coupon || 'Coupon')}</p>` : ''}
<p style="display:flex;justify-content:space-between;font-weight:600;border-top:1px solid #eee;padding-top:.75rem;margin-top:.75rem"><span>Total</span><span>${money(sale.total_cents)} ${esc((await setting('currency')) || 'EGP')}</span></p>
${maskPhone(sale.phone) ? `<p style="color:#666;font-size:.85rem;margin:.5rem 0 0">Customer: ${esc(maskPhone(sale.phone))}</p>` : ''}
<p style="color:#999;font-size:.75rem;margin-top:1rem">Thank you for shopping with us. Card and wallet entries in this store are sandbox records, not real charges.</p>
</div></body></html>`);
  }));

  app.use('/api', auth); // everything below needs a valid token

  // Cashiers see only the operational routes of their own counter, never management data.
  app.use('/api', (req,res,next) => {
    if (req.user.role==='admin') return next();
    const p=req.path, m=req.method;
    const allowed = (m==='GET' && ['/settings','/products','/customers','/shifts/current','/shifts','/held'].includes(p)) ||
      (m==='GET' && /^\/coupons\/[^/]+$/.test(p)) ||
      (m==='POST' && ['/sales','/held','/shifts/open','/shifts/close'].includes(p)) ||
      (m==='GET' && /^\/sales\/\d+$/.test(p)) ||
      (m==='DELETE' && /^\/held\/\d+$/.test(p));
    return allowed ? next() : bad(res,'Administrator panel only',403);
  });
  registerPurchasing(app,db,{wrap,bad,requireRole});
  registerOrders(app,db,{wrap,bad,requireRole});
  registerCrm(app,db,{wrap,bad,requireRole});
  registerInsights(app,db,{wrap,requireRole});
  /* ---------- settings & catalogue ---------- */
  app.get('/api/settings', wrap(async (req, res) => res.json(Object.fromEntries((await db.prepare('SELECT key,value FROM settings').all()).map(r => [r.key, r.value])))));
  app.put('/api/settings', requireRole('admin'), wrap(async (req, res) => {
    for (const [k, v] of Object.entries(req.body || {})) {
      if (!['store_name', 'tax_percent', 'currency', 'points_per_100', 'cashier_discount_max_amount', 'cashier_discount_max_percent'].includes(k)) continue;
      if (['tax_percent','points_per_100','cashier_discount_max_percent'].includes(k) && (!Number.isFinite(Number(v)) || Number(v)<0 || Number(v)>100)) return bad(res,'Rate must be between 0 and 100');
      if (k==='cashier_discount_max_amount' && (!Number.isFinite(Number(v)) || Number(v)<0 || Number(v)>1000000)) return bad(res,'Discount amount limit must be between 0 and 1000000');
      if (k==='currency' && !/^[A-Z]{3}$/.test(String(v))) return bad(res,'Use a three-letter currency code');
      await db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
    }
    res.json({
      ok: true
    });
  }));
  app.get('/api/reports/discounts', requireRole('admin'), wrap(async (req,res)=>res.json(await db.prepare('SELECT s.id,s.created_at,s.discount_cents,s.discount_type,s.discount_value,s.discount_reason,s.coupon,u.name approver FROM sales s LEFT JOIN users u ON u.id=s.discount_approved_by WHERE s.discount_cents>0 ORDER BY s.id DESC LIMIT 100').all())));
  app.get('/api/categories', wrap(async (req, res) => res.json(await db.prepare('SELECT * FROM categories ORDER BY name').all())));
  app.post('/api/categories', requireRole('admin'), wrap(async (req, res) => {
    const {
      name,
      name_ar = ''
    } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) return bad(res, 'Name required');
    try {
      const r = await db.prepare('INSERT INTO categories (name,name_ar) VALUES (?,?)').run(name.trim(), String(name_ar));
      res.status(201).json({
        id: Number(r.lastInsertRowid)
      });
    } catch {
      bad(res, 'Category already exists', 409);
    }
  }));

  // GET /api/products?q=&category=&lowStock=1 - `q` matches name, SKU or exact barcode (scanner input)
  app.get('/api/products', wrap(async (req, res) => {
    const where = ['active=1'];
    const args = [];
    if (req.query.q) {
      const q = `%${req.query.q}%`;
      where.push('(name LIKE ? OR name_ar LIKE ? OR sku LIKE ? OR barcode = ?)');
      args.push(q, q, q, String(req.query.q));
    }
    if (req.query.category) {
      where.push('category_id=?');
      args.push(Number(req.query.category));
    }
    if (req.query.lowStock) where.push('stock <= low_stock_at');
    res.json(await db.prepare(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY name`).all(...args));
  }));
  const readProduct = (b, old = {}) => {
    const p = {
      sku: b.sku ?? old.sku,
      barcode: (b.barcode ?? old.barcode) || null,
      name: b.name ?? old.name,
      name_ar: b.name_ar ?? old.name_ar ?? '',
      category_id: b.category_id ?? old.category_id ?? null,
      price_cents: b.price_cents ?? old.price_cents,
      cost_cents: b.cost_cents ?? old.cost_cents ?? 0,
      stock: b.stock ?? old.stock ?? 0,
      low_stock_at: b.low_stock_at ?? old.low_stock_at ?? 5
    };
    if (typeof p.sku !== 'string' || !p.sku.trim() || typeof p.name !== 'string' || !p.name.trim()) return 'SKU and name required';
    if (!Number.isSafeInteger(p.price_cents) || p.price_cents < 0 || !Number.isSafeInteger(p.stock) || p.stock < 0 || !Number.isSafeInteger(p.cost_cents) || p.cost_cents < 0 || !Number.isSafeInteger(p.low_stock_at) || p.low_stock_at < 0) return 'Prices and stock must be whole numbers (cents)';
    return p;
  };
  app.post('/api/products', requireRole('admin'), wrap(async (req, res) => {
    const p = readProduct(req.body || {});
    if (typeof p === 'string') return bad(res, p);
    try {
      const r = await db.prepare('INSERT INTO products (sku,barcode,name,name_ar,category_id,price_cents,cost_cents,stock,low_stock_at) VALUES (?,?,?,?,?,?,?,?,?)').run(p.sku, p.barcode, p.name, p.name_ar, p.category_id, p.price_cents, p.cost_cents, p.stock, p.low_stock_at);
      res.status(201).json({
        id: Number(r.lastInsertRowid)
      });
    } catch {
      bad(res, 'SKU or barcode already exists', 409);
    }
  }));
  app.patch('/api/products/:id', requireRole('admin'), wrap(async (req, res) => {
    const old = await db.prepare('SELECT * FROM products WHERE id=?').get(Number(req.params.id));
    if (!old) return bad(res, 'Not found', 404);
    const p = readProduct(req.body || {}, old);
    if (typeof p === 'string') return bad(res, p);
    try {
      await db.prepare('UPDATE products SET sku=?,barcode=?,name=?,name_ar=?,category_id=?,price_cents=?,cost_cents=?,stock=?,low_stock_at=? WHERE id=?').run(p.sku, p.barcode, p.name, p.name_ar, p.category_id, p.price_cents, p.cost_cents, p.stock, p.low_stock_at, old.id);
      res.json({
        ok: true
      });
    } catch {
      bad(res, 'SKU or barcode already exists', 409);
    }
  }));
  app.delete('/api/products/:id', requireRole('admin'), wrap(async (req, res) => {
    // soft delete keeps old sales readable
    await db.prepare('UPDATE products SET active=0 WHERE id=?').run(Number(req.params.id));
    res.status(204).end();
  }));
  // Stock adjustment (delivery received, damage, recount). `delta` may be negative but stock never goes below 0.
  app.post('/api/products/:id/adjust', requireRole('admin'), wrap(async (req, res) => {
    const delta = int(req.body?.delta);
    const p = await db.prepare('SELECT * FROM products WHERE id=?').get(Number(req.params.id));
    if (!p) return bad(res, 'Not found', 404);
    if (Number.isNaN(delta) || delta === 0) return bad(res, 'delta must be a non-zero whole number');
    if (p.stock + delta < 0) return bad(res, 'Stock cannot go below zero');
    await db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(delta, p.id);
    await db.prepare("UPDATE stock_events SET kind='adjustment',actor_id=?,reason=? WHERE id=(SELECT MAX(id) FROM stock_events WHERE product_id=?)").run(req.user.id,String(req.body.reason || 'Manual adjustment').slice(0,300),p.id);
    res.json({
      stock: p.stock + delta
    });
  }));

  /* ---------- customers & coupons ---------- */
  app.get('/api/customers', wrap(async (req, res) => {
    const q = `%${req.query.q || ''}%`;
    res.json(await db.prepare('SELECT c.*, (SELECT COALESCE(SUM(total_cents),0) FROM sales s WHERE s.customer_id=c.id AND s.status!=\'void\') spent_cents FROM customers c WHERE name LIKE ? OR phone LIKE ? ORDER BY name').all(q, q));
  }));
  app.post('/api/customers', wrap(async (req, res) => {
    const {
      name,
      phone = null,
      email = null
    } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) return bad(res, 'Name required');
    try {
      const r = await db.prepare('INSERT INTO customers (name,phone,email) VALUES (?,?,?)').run(name.trim(), phone || null, email || null);
      res.status(201).json({
        id: Number(r.lastInsertRowid)
      });
    } catch {
      bad(res, 'Phone already registered', 409);
    }
  }));
  app.get('/api/customers/:id/sales', wrap(async (req, res) => res.json(await db.prepare('SELECT id,total_cents,status,created_at FROM sales WHERE customer_id=? ORDER BY id DESC LIMIT 50').all(Number(req.params.id)))));
  /* Remove a customer only while no sale references them: invoiced contacts stay for the records. */
  app.delete('/api/customers/:id', requireRole('admin'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return bad(res, 'Customer not found', 404);
    const c = await db.prepare('SELECT id FROM customers WHERE id=?').get(id);
    if (!c) return bad(res, 'Customer not found', 404);
    const used = await db.prepare('SELECT COUNT(*) n FROM sales WHERE customer_id=?').get(id);
    if (used.n) return bad(res, 'Customer has invoices and stays on the record. Set them inactive in CRM instead.', 409);
    await db.prepare('DELETE FROM crm_notes WHERE customer_id=?').run(id);
    await db.prepare('DELETE FROM crm_tasks WHERE customer_id=?').run(id);
    await db.prepare('DELETE FROM loyalty_events WHERE customer_id=?').run(id);
    await db.prepare('DELETE FROM customers WHERE id=?').run(id);
    res.json({ removed: id });
  }));
  app.get('/api/coupons/:code', wrap(async (req, res) => {
    const c = await db.prepare('SELECT * FROM coupons WHERE code=? AND active=1').get(String(req.params.code).toUpperCase());
    c ? res.json(c) : bad(res, 'Unknown or inactive coupon', 404);
  }));

  /* ---------- shifts (cash drawer) ---------- */
  app.get('/api/shifts/current', wrap(async (req, res) => res.json((await openShift(req.user.id)) || null)));
  app.get('/api/shifts', wrap(async (req, res) => res.json(await db.prepare(`SELECT s.*, u.name user_name FROM shifts s JOIN users u ON u.id=s.user_id ${req.user.role==='admin'?'':'WHERE s.user_id=?'} ORDER BY s.id DESC LIMIT 50`).all(...(req.user.role==='admin'?[]:[req.user.id])))));
  app.post('/api/shifts/open', wrap(async (req, res) => {
    const cash = int(req.body?.opening_cash_cents);
    if (Number.isNaN(cash) || cash < 0) return bad(res, 'opening_cash_cents required');
    if (await openShift(req.user.id)) return bad(res, 'A shift is already open', 409);
    const r = await db.prepare('INSERT INTO shifts (user_id,opening_cash_cents) VALUES (?,?)').run(req.user.id, cash);
    res.status(201).json({
      id: Number(r.lastInsertRowid)
    });
  }));
  // Closing: expected cash = opening cash + cash payments - cash refunds during the shift. variance = counted - expected.
  app.post('/api/shifts/close', wrap(async (req, res) => {
    const sh = await openShift(req.user.id);
    if (!sh) return bad(res, 'No open shift', 404);
    const counted = int(req.body?.counted_cash_cents);
    if (Number.isNaN(counted) || counted < 0) return bad(res, 'counted_cash_cents required');
    const cashIn = (await db.prepare("SELECT COALESCE(SUM(p.amount_cents),0) v FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.shift_id=? AND p.method='cash'").get(sh.id)).v;
    const refunds = (await db.prepare('SELECT COALESCE(SUM(cash_refund_cents),0) v FROM returns WHERE shift_id=?').get(sh.id)).v;
    const expected = sh.opening_cash_cents + cashIn - refunds;
    await db.prepare("UPDATE shifts SET closed_at=CURRENT_TIMESTAMP, counted_cash_cents=?, expected_cash_cents=? WHERE id=?").run(counted, expected, sh.id);
    res.json({
      expected_cash_cents: expected,
      counted_cash_cents: counted,
      variance_cents: counted - expected
    });
  }));

  /* ---------- admin shift control ---------- */
  /** Cash totals for one shift, shared by the admin list, the close action and adjustments. */
  const shiftTotals = async id => {
    const cashSales = (await db.prepare("SELECT COALESCE(SUM(p.amount_cents),0) v FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.shift_id=? AND p.method='cash'").get(id)).v;
    const cashReturns = (await db.prepare('SELECT COALESCE(SUM(cash_refund_cents),0) v FROM returns WHERE shift_id=?').get(id)).v;
    return { cash_sales: cashSales, cash_returns: cashReturns };
  };
  /** Every admin change to a shift is written down with the reason, so the drawer history can be explained later. */
  const shiftSnapshot = sh => ({ opening_cash_cents: sh.opening_cash_cents, counted_cash_cents: sh.counted_cash_cents, expected_cash_cents: sh.expected_cash_cents, closed_at: sh.closed_at });
  const auditShift = async (shiftId, actorId, action, detail) => await db.prepare('INSERT INTO shift_events (shift_id,actor_id,action,detail) VALUES (?,?,?,?)').run(shiftId, actorId, action, String(detail || ''));
  // GET /api/admin/shifts?from=YYYY-MM-DD&to=YYYY-MM-DD&user_id=  — all shifts with times, duration and cash reconciliation.
  app.get('/api/admin/shifts', requireRole('admin'), wrap(async (req, res) => {
    const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
    const from = day(req.query.from), to = day(req.query.to), userId = req.query.user_id ? int(req.query.user_id) : null;
    const where = [], args = [];
    if (from) { where.push('date(s.opened_at) >= date(?)'); args.push(from); }
    if (to) { where.push('date(s.opened_at) <= date(?)'); args.push(to); }
    if (userId && !Number.isNaN(userId)) { where.push('s.user_id = ?'); args.push(userId); }
    const rows = await db.prepare(`SELECT s.*, u.name cashier FROM shifts s JOIN users u ON u.id=s.user_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.id DESC LIMIT 200`).all(...args);
    const shifts = [];
    for (const row of rows) {
      const totals = await shiftTotals(row.id);
      const expected = row.expected_cash_cents ?? (row.opening_cash_cents + totals.cash_sales - totals.cash_returns);
      const minutes = row.closed_at ? Math.max(0, Math.round((Date.parse(row.closed_at.replace(' ', 'T') + 'Z') - Date.parse(row.opened_at.replace(' ', 'T') + 'Z')) / 60000)) : null;
      shifts.push({ ...row, ...totals, expected_cash_cents: expected, variance_cents: row.counted_cash_cents === null ? null : row.counted_cash_cents - expected, duration_minutes: minutes });
    }
    res.json({ shifts, cashiers: await db.prepare('SELECT id,name,role FROM users ORDER BY name').all() });
  }));
  // Admin can start a shift for a team member (for example when the cashier is already at the counter).
  app.post('/api/admin/shifts/open', requireRole('admin'), wrap(async (req, res) => {
    const userId = int(req.body?.user_id), cash = int(req.body?.opening_cash_cents);
    if (Number.isNaN(userId) || Number.isNaN(cash) || cash < 0) return bad(res, 'user_id and opening_cash_cents required');
    if (!(await db.prepare('SELECT id FROM users WHERE id=?').get(userId))) return bad(res, 'Team member not found', 404);
    if (await openShift(userId)) return bad(res, 'That team member already has an open shift', 409);
    const r = await db.prepare('INSERT INTO shifts (user_id,opening_cash_cents) VALUES (?,?)').run(userId, cash);
    const id = Number(r.lastInsertRowid);
    await auditShift(id, req.user.id, 'opened', `Opening cash ${cash}`);
    res.status(201).json({ id });
  }));
  // Force-close an open shift the cashier forgot, with a reason that stays in the audit trail.
  app.post('/api/admin/shifts/:id/force-close', requireRole('admin'), wrap(async (req, res) => {
    const id = Number(req.params.id), reason = String(req.body?.reason || '').trim(), counted = int(req.body?.counted_cash_cents);
    if (!Number.isInteger(id)) return bad(res, 'Shift not found', 404);
    if (!reason) return bad(res, 'A reason is required');
    const sh = await db.prepare('SELECT * FROM shifts WHERE id=?').get(id);
    if (!sh) return bad(res, 'Shift not found', 404);
    if (sh.closed_at) return bad(res, 'Shift is already closed', 409);
    const totals = await shiftTotals(id);
    const expected = sh.opening_cash_cents + totals.cash_sales - totals.cash_returns;
    const finalCount = Number.isNaN(counted) ? expected : counted;
    await db.prepare('UPDATE shifts SET closed_at=CURRENT_TIMESTAMP, counted_cash_cents=?, expected_cash_cents=? WHERE id=?').run(finalCount, expected, id);
    await auditShift(id, req.user.id, 'force_closed', reason);
    res.json({ expected_cash_cents: expected, counted_cash_cents: finalCount, variance_cents: finalCount - expected });
  }));
  // Reopen a shift that was closed too early. The cashier must not already have another open shift.
  app.post('/api/admin/shifts/:id/reopen', requireRole('admin'), wrap(async (req, res) => {
    const id = Number(req.params.id), reason = String(req.body?.reason || '').trim();
    if (!Number.isInteger(id)) return bad(res, 'Shift not found', 404);
    if (!reason) return bad(res, 'A reason is required');
    const sh = await db.prepare('SELECT * FROM shifts WHERE id=?').get(id);
    if (!sh) return bad(res, 'Shift not found', 404);
    if (!sh.closed_at) return bad(res, 'Shift is already open', 409);
    if (await openShift(sh.user_id)) return bad(res, 'That cashier already has another open shift', 409);
    await db.prepare('UPDATE shifts SET closed_at=NULL, counted_cash_cents=NULL, expected_cash_cents=NULL WHERE id=?').run(id);
    await auditShift(id, req.user.id, 'reopened', JSON.stringify({ reason, before: shiftSnapshot(sh), after: { ...shiftSnapshot(sh), closed_at: null, counted_cash_cents: null, expected_cash_cents: null } }));
    res.json({ ok: true });
  }));
  // Correct a mistaken opening or counted amount without deleting the shift or its sales.
  app.post('/api/admin/shifts/:id/adjust', requireRole('admin'), wrap(async (req, res) => {
    const id = Number(req.params.id), reason = String(req.body?.reason || '').trim();
    if (!Number.isInteger(id)) return bad(res, 'Shift not found', 404);
    if (!reason) return bad(res, 'A reason is required');
    const sh = await db.prepare('SELECT * FROM shifts WHERE id=?').get(id);
    if (!sh) return bad(res, 'Shift not found', 404);
    const opening = req.body?.opening_cash_cents === undefined || req.body.opening_cash_cents === '' ? null : int(req.body.opening_cash_cents);
    const counted = req.body?.counted_cash_cents === undefined || req.body.counted_cash_cents === '' ? null : int(req.body.counted_cash_cents);
    if (opening === null && counted === null) return bad(res, 'Nothing to adjust');
    if (opening !== null && (Number.isNaN(opening) || opening < 0)) return bad(res, 'opening_cash_cents must be 0 or more');
    if (counted !== null && (Number.isNaN(counted) || counted < 0)) return bad(res, 'counted_cash_cents must be 0 or more');
    const nextOpening = opening === null ? sh.opening_cash_cents : opening;
    const nextCounted = counted === null ? sh.counted_cash_cents : counted;
    const totals = await shiftTotals(id);
    const expected = nextOpening + totals.cash_sales - totals.cash_returns;
    await db.prepare('UPDATE shifts SET opening_cash_cents=?, counted_cash_cents=?, expected_cash_cents=? WHERE id=?').run(nextOpening, nextCounted, sh.closed_at ? expected : null, id);
    await auditShift(id, req.user.id, 'adjusted', JSON.stringify({ reason, before: shiftSnapshot(sh), after: { ...shiftSnapshot(sh), opening_cash_cents: nextOpening, counted_cash_cents: nextCounted, expected_cash_cents: sh.closed_at ? expected : null } }));
    res.json({ opening_cash_cents: nextOpening, counted_cash_cents: nextCounted, expected_cash_cents: sh.closed_at ? expected : null });
  }));
  // The audit trail for one shift, newest last.
  app.get('/api/admin/shifts/:id/events', requireRole('admin'), wrap(async (req, res) => res.json(await db.prepare('SELECT e.id,e.action,e.detail,e.created_at,u.name actor FROM shift_events e JOIN users u ON u.id=e.actor_id WHERE e.shift_id=? ORDER BY e.id').all(Number(req.params.id)))));

  /**
   * POST /api/admin/reset-transactions — clears sales, returns, held bills and shifts before the store goes into real use.
   * Products, customers, users and settings are kept. The caller must type the confirm phrase, and the store is not touched otherwise.
   * This is a setup tool, not a daily one: it is switched off unless the deployment sets
   * ALLOW_DESTRUCTIVE_RESET=1, so a live store cannot be emptied by a single request.
   */
  app.post('/api/admin/reset-transactions', requireRole('admin'), wrap(async (req, res) => {
    if (process.env.ALLOW_DESTRUCTIVE_RESET !== '1') return bad(res, 'Destructive reset is disabled in this environment', 403);
    if (String(req.body?.confirm || '') !== 'DELETE TRANSACTIONS') return bad(res, 'Type DELETE TRANSACTIONS to confirm');
    const counts = {};
    for (const table of ['payments', 'sale_items', 'returns', 'sales', 'held_bills', 'shift_events', 'shifts']) {
      counts[table] = (await db.prepare(`SELECT COUNT(*) c FROM ${table}`).get()).c;
      await db.prepare(`DELETE FROM ${table}`).run();
    }
    res.json({ deleted: counts });
  }));

  /* ---------- sales ---------- */
  /**
   * POST /api/sales  body: { client_id, items:[{product_id,qty}], customer_id?, coupon?, payments:[{method,amount_cents}] }
   * Recalculates everything from the database, checks stock and that payments cover the total
   * (cash may overpay: change is returned), then writes sale + items + payments and decrements stock.
   */
  app.post('/api/sales', rateLimit({windowMs:60000,limit:60,standardHeaders:true,legacyHeaders:false}), wrap(async (req, res) => {
    const b = req.body || {};
    if (!Array.isArray(b.items) || !b.items.length) return bad(res, 'Cart is empty');
    if (b.client_id) {
      // idempotency: the same offline sale sent twice returns the first result
      const dup = await db.prepare('SELECT id,total_cents FROM sales WHERE client_id=?').get(String(b.client_id));
      if (dup) return res.status(200).json({
        id: dup.id,
        total_cents: dup.total_cents,
        duplicate: true
      });
    }
    const shift = await openShift(req.user.id);
    if (!shift) return bad(res, 'Open a shift before selling', 409);
    const lines = [];
    const productIds = new Set();
    for (const it of b.items) {
      if (productIds.has(Number(it.product_id))) return bad(res,'Combine duplicate product lines');
      productIds.add(Number(it.product_id));
      const qty = int(it.qty);
      const p = await db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(Number(it.product_id));
      if (!p || Number.isNaN(qty) || qty < 1) return bad(res, 'Invalid item');
      if (p.stock < qty) return bad(res, `Not enough stock for ${p.name}`, 409);
      lines.push({
        p,
        qty
      });
    }
    const subtotal = lines.reduce((s, l) => s + l.p.price_cents * l.qty, 0);
    let discount = 0;
    let coupon = null;
    if (b.coupon) {
      const c = await db.prepare('SELECT * FROM coupons WHERE code=? AND active=1').get(String(b.coupon).toUpperCase());
      if (!c) return bad(res, 'Unknown or inactive coupon', 404);
      coupon = c.code;
      discount = Math.round(subtotal * c.percent / 100);
    }
    let manual;
    try { manual = invoiceDiscount(subtotal,b.discount,coupon); } catch(e) { return bad(res,e.message); }
    let approvedBy = null;
    if (manual.cents) {
      const maxAmount = Math.round(Number((await setting('cashier_discount_max_amount')) || 0)*100);
      const maxPercent = Number((await setting('cashier_discount_max_percent')) || 0);
      if (req.user.role === 'cashier' && (manual.cents > maxAmount || manual.cents*100 > subtotal*maxPercent)) {
        // An administrator approves this checkout in person with their own login. Never save the password.
        const approval = b.discount_approval || {};
        const admin = await db.prepare("SELECT * FROM users WHERE username=? AND role='admin' AND active=1").get(String(approval.username || ''));
        if (!admin || !await bcrypt.compare(String(approval.password || ''),admin.password_hash)) return bad(res,'Administrator approval required: discount exceeds cashier limits',403);
        approvedBy = admin.id;
      }
      discount = manual.cents;
    }
    const taxable = subtotal - discount;
    const tax = Math.round(taxable * Number((await setting('tax_percent')) || 0) / 100);
    const total = taxable + tax;
    const pays = Array.isArray(b.payments) ? b.payments : [];
    if (pays.some(p => !['cash', 'card', 'wallet'].includes(p.method) || !Number.isInteger(p.amount_cents) || p.amount_cents <= 0)) return bad(res, 'Invalid payment');
    PaymentAdapter.authorize(pays);
    const paid = pays.reduce((s, p) => s + p.amount_cents, 0);
    const cashPaid = pays.filter(p => p.method === 'cash').reduce((s, p) => s + p.amount_cents, 0);
    if (paid < total) return bad(res, 'Payments do not cover the total');
    const change = paid - total;
    if (change > cashPaid) return bad(res, 'Only cash can be overpaid');
    const phone = egyptPhone(b.phone);
    if (phone === undefined) return bad(res, 'Enter an Egyptian mobile number like 01012345678');
    if (b.fulfillment_status && !['new','collected'].includes(b.fulfillment_status)) return bad(res,'Choose immediate collection or new order');
    // Resolve identity before writing anything. A supplied phone is a stable CRM key,
    // not a reason to guess a person's name or merge conflicting contacts.
    let customerId = b.customer_id ? Number(b.customer_id) : null;
    let selectedCustomer = customerId ? await db.prepare('SELECT * FROM customers WHERE id=?').get(customerId) : null;
    if (customerId && !selectedCustomer) return bad(res,'Selected customer not found',404);
    if (selectedCustomer && phone && selectedCustomer.phone && egyptPhone(selectedCustomer.phone)!==phone) return bad(res,'Invoice phone does not match the selected customer. Select the right contact or clear it.',409);
    if (phone) {
      const contacts=await db.prepare('SELECT id,phone FROM customers WHERE phone IS NOT NULL').all();
      const matches=contacts.filter(c=>egyptPhone(c.phone)===phone);
      if(matches.length>1 || (customerId && matches.length && matches[0].id!==customerId)) return bad(res,'Phone belongs to another contact or duplicate contacts. Review CRM before selling.',409);
      if(!customerId && matches.length) customerId=matches[0].id;
    }
    const receiptToken = newReceiptToken();
    const sale = await tx(async () => {
      if(phone && !customerId) {
        const created=await db.prepare('INSERT INTO customers(name,phone) VALUES(?,?)').run('Customer '+phone.slice(-4),phone);
        customerId=Number(created.lastInsertRowid);
      }
      if(phone && customerId) await db.prepare("UPDATE customers SET phone=COALESCE(NULLIF(phone,''),?),stage='customer' WHERE id=?").run(phone,customerId);
      const r = await db.prepare('INSERT INTO sales (client_id,shift_id,user_id,customer_id,subtotal_cents,discount_cents,tax_cents,total_cents,coupon,phone,receipt_token,discount_type,discount_value,discount_reason,discount_approved_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(b.client_id ? String(b.client_id) : null, shift.id, req.user.id, customerId, subtotal, discount, tax, total, coupon, phone, receiptToken, manual.type, manual.value, manual.reason, approvedBy);
      const id = Number(r.lastInsertRowid);
      const fulfillment = b.fulfillment_status || 'collected';
      await db.prepare('UPDATE sales SET fulfillment_status=? WHERE id=?').run(fulfillment,id);
      await db.prepare('INSERT INTO order_events(sale_id,actor_id,to_status,reason) VALUES(?,?,?,?)').run(id,req.user.id,fulfillment,'Checkout');
      for (const l of lines) {
        await db.prepare('INSERT INTO sale_items (sale_id,product_id,name,qty,unit_price_cents) VALUES (?,?,?,?,?)').run(id, l.p.id, l.p.name, l.qty, l.p.price_cents);
        await db.prepare('UPDATE products SET stock=stock-? WHERE id=?').run(l.qty, l.p.id);
        await db.prepare("UPDATE stock_events SET kind='sale',actor_id=?,reference=? WHERE id=(SELECT MAX(id) FROM stock_events WHERE product_id=?)").run(req.user.id,`sale:${id}`,l.p.id);
      }
      let cashLeft = change; // store the cash actually kept: reduce cash payments by the change given back
      for (const p of pays) {
        let amt = p.amount_cents;
        if (p.method === 'cash' && cashLeft > 0) {
          const cut = Math.min(cashLeft, amt);
          amt -= cut;
          cashLeft -= cut;
        }
        if (amt > 0) await db.prepare('INSERT INTO payments (sale_id,method,amount_cents) VALUES (?,?,?)').run(id, p.method, amt);
      }
      if (customerId) {
        // loyalty points: N points per 100 currency units spent
        const pts = Math.floor(Math.floor(total / 10000) * Number((await setting('points_per_100')) ?? 1));
        await db.prepare('UPDATE customers SET points=points+? WHERE id=?').run(pts, customerId);
        await db.prepare('UPDATE sales SET points_earned=? WHERE id=?').run(pts,id);
        if(pts) await db.prepare('INSERT INTO loyalty_events(customer_id,sale_id,delta,reason) VALUES(?,?,?,?)').run(customerId,id,pts,'Sale points');
      }
      return id;
    });
    res.status(201).json({
      id: sale,
      subtotal_cents: subtotal,
      discount_cents: discount,
      tax_cents: tax,
      total_cents: total,
      change_cents: change,
      phone,
      customer_id: customerId,
      receipt_token: receiptToken,
      receipt_url: `/r/${receiptToken}`
    });
  }));
  /* Attach or correct the customer phone on a completed sale, straight from the receipt.
   * Same normalisation and CRM linking as checkout: the number lands on the invoice and
   * finds or creates the contact, so the register never needs a re-run to send a receipt. */
  app.post('/api/sales/:id/customer', wrap(async (req, res) => {
    const saleId = Number(req.params.id);
    if (!Number.isInteger(saleId)) return bad(res, 'Sale not found', 404);
    const sale = await db.prepare('SELECT * FROM sales WHERE id=?').get(saleId);
    if (!sale || (req.user.role !== 'admin' && sale.user_id !== req.user.id)) return bad(res, 'Sale not found', 404);
    if (sale.status === 'void') return bad(res, 'A voided invoice keeps its original details', 409);
    const phone = egyptPhone(req.body?.phone);
    if (!phone) return bad(res, 'Enter an Egyptian mobile number like 01012345678');
    let customerId = sale.customer_id;
    const contacts = await db.prepare('SELECT id,phone FROM customers WHERE phone IS NOT NULL').all();
    const matches = contacts.filter(c => egyptPhone(c.phone) === phone);
    if (matches.length > 1) return bad(res, 'Duplicate contacts share this phone. Review CRM before linking.', 409);
    if (matches.length === 1) {
      if (customerId && matches[0].id !== customerId) return bad(res, 'Phone belongs to another contact. Pick the matching contact instead.', 409);
      customerId = matches[0].id;
    } else if (!customerId) {
      const created = await db.prepare('INSERT INTO customers(name,phone) VALUES(?,?)').run('Customer ' + phone.slice(-4), phone);
      customerId = Number(created.lastInsertRowid);
    }
    if (customerId) await db.prepare("UPDATE customers SET phone=COALESCE(NULLIF(phone,''),?),stage='customer' WHERE id=?").run(phone, customerId);
    await db.prepare('UPDATE sales SET phone=?, customer_id=? WHERE id=?').run(phone, customerId, sale.id);
    res.json({ id: sale.id, phone, customer_id: customerId });
  }));
  app.get('/api/sales', wrap(async (req, res) => {
    const limit = Math.min(100, parseInt(req.query.limit) || 30);
    res.json(await db.prepare('SELECT s.id,s.total_cents,s.status,s.created_at,u.name cashier,c.name customer FROM sales s JOIN users u ON u.id=s.user_id LEFT JOIN customers c ON c.id=s.customer_id ORDER BY s.id DESC LIMIT ?').all(limit));
  }));
  // One sale with items, payments and what has been returned: powers the printable receipt/invoice.
  app.get('/api/sales/:id', wrap(async (req, res) => {
    const s = await db.prepare('SELECT s.*, u.name cashier, c.name customer FROM sales s JOIN users u ON u.id=s.user_id LEFT JOIN customers c ON c.id=s.customer_id WHERE s.id=?').get(Number(req.params.id));
    if (!s || (req.user.role!=='admin' && s.user_id!==req.user.id)) return bad(res, 'Sale not found', 404);
    s.items = await db.prepare('SELECT * FROM sale_items WHERE sale_id=?').all(s.id);
    s.payments = await db.prepare('SELECT method,amount_cents FROM payments WHERE sale_id=?').all(s.id);
    s.returns = await db.prepare('SELECT * FROM returns WHERE sale_id=?').all(s.id);
    res.json(s);
  }));
  // Return items from a sale: restocks, records the refund. `items` = [{sale_item_id, qty}].
  app.post('/api/sales/:id/return', wrap(async (req, res) => {
    const s = await db.prepare('SELECT * FROM sales WHERE id=?').get(Number(req.params.id));
    if (!s) return bad(res,'Sale not found',404);
    const shift = await openShift(req.user.id);
    if (!shift) return bad(res,'Open a shift before returning',409);
    const items = req.body?.items;
    if (!Array.isArray(items) || !items.length) return bad(res,'Choose items to return');
    let refund = 0;
    // Cumulative rounding makes repeated partial returns equal one full return.
    // Allocate the total across lines once, with the last line absorbing rounding.
    const all = await db.prepare('SELECT * FROM sale_items WHERE sale_id=? ORDER BY id').all(s.id);
    let allocated=0;
    const shares = new Map(all.map((row,i) => {
      const amount = i===all.length-1 ? s.total_cents-allocated : Math.round(row.unit_price_cents*row.qty*s.total_cents/(s.subtotal_cents||1));
      allocated += amount; return [row.id,amount];
    }));
    for (const it of items) {
      const row = await db.prepare('SELECT * FROM sale_items WHERE id=? AND sale_id=?').get(Number(it.sale_item_id),s.id);
      const qty=int(it.qty);
      if (!row || Number.isNaN(qty) || qty<1 || row.returned_qty+qty>row.qty) throw Object.assign(new Error('Invalid return quantity'),{status:400});
      const share=shares.get(row.id);
      refund += Math.round(share*(row.returned_qty+qty)/row.qty)-Math.round(share*row.returned_qty/row.qty);
      await db.prepare('UPDATE sale_items SET returned_qty=returned_qty+? WHERE id=?').run(qty,row.id);
      await db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(qty,row.product_id);
      await db.prepare("UPDATE stock_events SET kind='return',actor_id=?,reference=?,reason=? WHERE id=(SELECT MAX(id) FROM stock_events WHERE product_id=?)").run(req.user.id,`sale:${s.id}`,String(req.body.reason||'Return').slice(0,300),row.product_id);
    }
    const prior=await db.prepare('SELECT COALESCE(SUM(refund_cents),0) total, COALESCE(SUM(cash_refund_cents),0) cash FROM returns WHERE sale_id=?').get(s.id);
    // Reverse only points this sale demonstrably earned, cumulatively across partial returns.
    // Old sales have zero recorded earned points; never guess or rewrite a historical balance.
    if(s.customer_id && s.points_earned){
      const reversed=Math.round(s.points_earned*(prior.total+refund)/(s.total_cents||1));
      const delta=Math.max(0,reversed-(s.points_reversed||0));
      if(delta){await db.prepare('UPDATE customers SET points=MAX(0,points-?) WHERE id=?').run(delta,s.customer_id);await db.prepare('UPDATE sales SET points_reversed=? WHERE id=?').run(reversed,s.id);await db.prepare('INSERT INTO loyalty_events(customer_id,sale_id,delta,reason) VALUES(?,?,?,?)').run(s.customer_id,s.id,-delta,'Return points reversal');}
    }
    const originalCash=(await db.prepare("SELECT COALESCE(SUM(amount_cents),0) v FROM payments WHERE sale_id=? AND method='cash'").get(s.id)).v;
    const cashRefund=Math.round((prior.total+refund)*originalCash/(s.total_cents||1))-prior.cash;
    const r=await db.prepare('INSERT INTO returns (sale_id,user_id,shift_id,refund_cents,cash_refund_cents,reason) VALUES (?,?,?,?,?,?)').run(s.id,req.user.id,shift.id,refund,cashRefund,String(req.body.reason||''));
    res.status(201).json({id:Number(r.lastInsertRowid),refund_cents:refund,cash_refund_cents:cashRefund,sandbox:PaymentAdapter.mode==='sandbox'});
  }));

  /* ---------- held bills (hold / resume) ---------- */
  app.get('/api/held', wrap(async (req, res) => res.json(await db.prepare('SELECT id,label,payload,created_at FROM held_bills WHERE user_id=? ORDER BY id DESC').all(req.user.id))));
  app.post('/api/held', wrap(async (req, res) => {
    const {
      label,
      payload
    } = req.body || {};
    if (typeof label !== 'string' || !payload) return bad(res, 'label and payload required');
    const r = await db.prepare('INSERT INTO held_bills (user_id,label,payload) VALUES (?,?,?)').run(req.user.id, label.slice(0, 60), JSON.stringify(payload));
    res.status(201).json({
      id: Number(r.lastInsertRowid)
    });
  }));
  app.delete('/api/held/:id', wrap(async (req, res) => {
    await db.prepare('DELETE FROM held_bills WHERE id=? AND user_id=?').run(Number(req.params.id), req.user.id);
    res.status(204).end();
  }));

  /* ---------- reports & users ---------- */
  // Dashboard numbers for today plus the top products and low-stock list.
  app.get('/api/reports/summary', wrap(async (req, res) => {
    const day = "date(created_at)=date('now')";
    const today = await db.prepare(`SELECT COUNT(*) sales, COALESCE(SUM(total_cents),0) revenue FROM sales WHERE ${day}`).get();
    const refunds = (await db.prepare(`SELECT COALESCE(SUM(refund_cents),0) v FROM returns WHERE ${day}`).get()).v;
    const byMethod = await db.prepare(`SELECT method, SUM(amount_cents) amount_cents FROM payments p JOIN sales s ON s.id=p.sale_id WHERE date(s.created_at)=date('now') GROUP BY method`).all();
    const top = await db.prepare('SELECT name, SUM(qty-returned_qty) qty FROM sale_items GROUP BY product_id ORDER BY qty DESC LIMIT 5').all();
    const low = await db.prepare('SELECT id,name,stock,low_stock_at FROM products WHERE active=1 AND stock<=low_stock_at ORDER BY stock').all();
    res.json({
      today: {
        ...today,
        refunds_cents: refunds
      },
      byMethod,
      top,
      low
    });
  }));
  /**
   * GET /api/reports/sold-vs-stock?from=YYYY-MM-DD&to=YYYY-MM-DD
   * Per product and per category: units sold in the range, revenue, stock left, value left,
   * days of cover from the sales velocity in that range, and a low-stock flag.
   */
  /**
   * GET /api/reports/sold-vs-stock?from=YYYY-MM-DD&to=YYYY-MM-DD
   * Per product and per category: units sold in the range, revenue, stock left, value left,
   * days of cover from the sales velocity in that range, and a low-stock flag.
   * The same query feeds the Excel export in excel.js, so screen and download always agree.
   */
  app.get('/api/reports/sold-vs-stock', requireRole('admin'), wrap(async (req, res) => {
    res.json(await soldVsStock(db, { from: req.query.from, to: req.query.to }));
  }));
  /* ---------- team management (admin only) ---------- */
  /** Every team change is written down: who did it, to whose account, and why. */
  const auditTeam = async (actorId, targetId, action, detail) => await db.prepare('INSERT INTO team_events (actor_id,target_id,action,detail) VALUES (?,?,?,?)').run(actorId, targetId, action, String(detail || ''));
  /**
   * A readable one-time password: no 0/O or 1/l lookalikes, because the admin reads it out
   * or types it on the cashier's phone once and it is never shown again.
   */
  const temporaryPassword = () => {
    const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from(crypto.randomBytes(16), byte => alphabet[byte % alphabet.length]).join('');
  };
  /** How many admins could still sign in right now; the store must never drop to zero. */
  const activeAdmins = async () => (await db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND active=1").get()).c;
  const validPassword = value => typeof value === 'string' && value.length >= 10;

  // Everyone who can sign in, with their current state. Password hashes never leave the server.
  app.get('/api/users', requireRole('admin'), wrap(async (req, res) => res.json(await db.prepare('SELECT id,username,name,role,active FROM users ORDER BY role, name').all())));

  // Add a team member. The password can be typed by the admin or generated here, and a
  // generated one is returned exactly once so it can be handed over.
  app.post('/api/users', requireRole('admin'), wrap(async (req, res) => {
    const { username, name, password, role } = req.body || {};
    if (typeof username !== 'string' || !username.trim() || typeof name !== 'string' || !name.trim() || !['admin', 'cashier'].includes(role)) return bad(res, 'username, name and role (admin or cashier) required');
    const generated = password === undefined || password === null || password === '';
    const chosen = generated ? temporaryPassword() : password;
    if (!validPassword(chosen)) return bad(res, 'Password must be at least 10 characters');
    try {
      const result = await db.prepare('INSERT INTO users (username,name,password_hash,role) VALUES (?,?,?,?)').run(username.trim().toLowerCase(), name.trim(), bcrypt.hashSync(chosen, 10), role);
      const id = Number(result.lastInsertRowid);
      await auditTeam(req.user.id, id, 'created', `${role} account for ${name.trim()} (@${username.trim().toLowerCase()})`);
      res.status(201).json({ id, username: username.trim().toLowerCase(), name: name.trim(), role, password: generated ? chosen : undefined, generated });
    } catch {
      bad(res, 'That username is already taken', 409);
    }
  }));

  // Rename, change role, or disable/enable an account. An admin cannot lock themselves out
  // and the store can never be left without a working administrator.
  app.patch('/api/users/:id', requireRole('admin'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const target = await db.prepare('SELECT id,username,name,role,active FROM users WHERE id=?').get(id);
    if (!target) return bad(res, 'No such team member', 404);
    const { name, role, active } = req.body || {};
    const nextRole = role === undefined ? target.role : role;
    const nextActive = active === undefined ? target.active : (active ? 1 : 0);
    if (!['admin', 'cashier'].includes(nextRole)) return bad(res, 'Role must be admin or cashier');
    if (id === req.user.id && (nextRole !== target.role || nextActive !== target.active)) return bad(res, 'You cannot change your own role or disable your own account');
    const losesAdmin = target.role === 'admin' && target.active === 1 && (nextRole !== 'admin' || nextActive === 0);
    if (losesAdmin && (await activeAdmins()) <= 1) return bad(res, 'The store needs at least one active administrator');
    await db.prepare('UPDATE users SET name=?, role=?, active=? WHERE id=?').run(name === undefined ? target.name : String(name).trim() || target.name, nextRole, nextActive, id);
    const changes = [];
    if (name !== undefined && String(name).trim() && String(name).trim() !== target.name) changes.push(`name ${target.name} → ${String(name).trim()}`);
    if (nextRole !== target.role) changes.push(`role ${target.role} → ${nextRole}`);
    if (nextActive !== target.active) changes.push(nextActive ? 'enabled' : 'disabled');
    if (changes.length) await auditTeam(req.user.id, id, nextActive === 0 && target.active === 1 ? 'disabled' : 'updated', `@${target.username}: ${changes.join(', ')}`);
    res.json({ id, name: name === undefined ? target.name : String(name).trim() || target.name, role: nextRole, active: nextActive });
  }));

  // Reset a password. Like creation, a generated password is shown once and never stored in clear.
  app.post('/api/users/:id/reset-password', requireRole('admin'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const target = await db.prepare('SELECT id,username FROM users WHERE id=?').get(id);
    if (!target) return bad(res, 'No such team member', 404);
    const generated = !req.body?.password;
    const chosen = generated ? temporaryPassword() : req.body.password;
    if (!validPassword(chosen)) return bad(res, 'Password must be at least 10 characters');
    await db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(chosen, 10), id);
    await auditTeam(req.user.id, id, 'password_reset', `@${target.username}: ${generated ? 'generated a temporary password' : 'set a password chosen by the administrator'}`);
    res.json({ id, username: target.username, password: generated ? chosen : undefined, generated });
  }));

  // Remove an account that never traded. Accounts with sales, returns or shifts are kept and
  // disabled instead, so the store's history always names a real person.
  app.delete('/api/users/:id', requireRole('admin'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const target = await db.prepare('SELECT id,name,username,role,active FROM users WHERE id=?').get(id);
    if (!target) return bad(res, 'No such team member', 404);
    if (id === req.user.id) return bad(res, 'You cannot delete your own account');
    if (target.role === 'admin' && target.active === 1 && (await activeAdmins()) <= 1) return bad(res, 'The store needs at least one active administrator');
    const used = await db.prepare('SELECT (SELECT COUNT(*) FROM sales WHERE user_id=?) sales, (SELECT COUNT(*) FROM shifts WHERE user_id=?) shifts, (SELECT COUNT(*) FROM returns WHERE user_id=?) returns').get(id, id, id);
    if (used.sales || used.shifts || used.returns) return bad(res, `This account has ${used.sales} sales, ${used.shifts} shifts and ${used.returns} returns. Disable it instead so the history keeps its name.`, 409);
    await db.prepare('DELETE FROM users WHERE id=?').run(id);
    await auditTeam(req.user.id, null, 'deleted', `${target.role} account @${target.username}`);
    res.status(204).end();
  }));

  // The audit trail for accounts, newest first.
  app.get('/api/team/events', requireRole('admin'), wrap(async (req, res) => res.json(await db.prepare(`SELECT e.id,e.action,e.detail,e.created_at,actor.name actor,target.name target
    FROM team_events e LEFT JOIN users actor ON actor.id=e.actor_id LEFT JOIN users target ON target.id=e.target_id
    ORDER BY e.id DESC LIMIT 100`).all())));

  app.get('/api/reports/daily-products', requireRole('admin'), wrap(async (req,res) => res.json(await dailyProducts(db,req.query.day))));
  require('./maintenance').registerMaintenance(app,db,{wrap,requireRole,bad});
  registerExcelRoutes(app, db, { wrap, bad, requireRole });
  extendApi(app,db,{wrap,bad,requireRole,readProduct});
  app.use('/api', (req, res) => bad(res, 'Not found', 404));
  app.use((err, req, res, next) => {
    // eslint-disable-line no-unused-vars
    if (err.status) return bad(res, err.message, err.status);
    if (err.type === 'entity.parse.failed') return bad(res, 'Invalid JSON');
    console.error(err);
    bad(res, 'Server error', 500);
  });
  return app;
}
module.exports = {
  createApp
};
