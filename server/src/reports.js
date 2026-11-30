/**
 * Shared report queries.
 *
 * The JSON endpoints and the Excel exports both read their numbers from here, so a
 * report on screen and the same report in a downloaded spreadsheet can never disagree.
 * Every function returns plain objects; formatting (currency, language) happens later.
 */

/** Accept a YYYY-MM-DD string, otherwise return null so callers can fall back. */
function dayParam(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

/** Today in UTC, the timezone the database stores timestamps in. */
function today() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Sold vs remaining: for every active product, the units sold and revenue inside the
 * date range, what is left on the shelf, what that stock is worth at cost, how many
 * days of cover the range's sales velocity implies, and whether it is below its
 * reorder level. Also rolls the same figures up per category, plus store totals.
 */
async function soldVsStock(db, { from: fromInput, to: toInput } = {}) {
  const from = dayParam(fromInput) || new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  const to = dayParam(toInput) || today();
  const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1);
  const rows = await db.prepare(`
    SELECT p.id, p.sku, p.name, p.name_ar, p.stock, p.low_stock_at, p.price_cents, p.cost_cents,
           c.name AS category,
           COALESCE(SUM(CASE WHEN si.id IS NULL THEN 0 ELSE si.qty - si.returned_qty END), 0) AS sold,
           COALESCE(SUM(CASE WHEN si.id IS NULL THEN 0 ELSE (si.qty - si.returned_qty) * si.unit_price_cents END), 0) AS revenue
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN sale_items si ON si.product_id = p.id
      AND si.sale_id IN (SELECT id FROM sales WHERE status='completed' AND date(created_at) BETWEEN date(?) AND date(?))
    WHERE p.active = 1
    GROUP BY p.id
    ORDER BY sold DESC, p.name`).all(from, to);
  const products = rows.map(row => {
    const perDay = row.sold / days;
    return {
      ...row,
      stock_value_cents: row.stock * row.cost_cents,
      days_of_cover: perDay > 0 ? Math.round((row.stock / perDay) * 10) / 10 : null,
      low: row.stock <= row.low_stock_at
    };
  });
  const categories = {};
  for (const product of products) {
    const key = product.category || 'Uncategorised';
    const bucket = categories[key] || (categories[key] = { category: key, sold: 0, revenue: 0, stock: 0, stock_value_cents: 0, products: 0 });
    bucket.sold += product.sold;
    bucket.revenue += product.revenue;
    bucket.stock += product.stock;
    bucket.stock_value_cents += product.stock_value_cents;
    bucket.products += 1;
  }
  return {
    from,
    to,
    days,
    products,
    categories: Object.values(categories).sort((a, b) => b.revenue - a.revenue),
    totals: {
      sold: products.reduce((sum, p) => sum + p.sold, 0),
      revenue: products.reduce((sum, p) => sum + p.revenue, 0),
      stock: products.reduce((sum, p) => sum + p.stock, 0),
      stock_value_cents: products.reduce((sum, p) => sum + p.stock_value_cents, 0),
      low: products.filter(p => p.low).length
    }
  };
}

/** Daily sales totals, newest first, optionally limited to a date range. */
async function dailySales(db, { from: fromInput, to: toInput, limit = 60 } = {}) {
  const from = dayParam(fromInput);
  const to = dayParam(toInput);
  const where = [];
  const args = [];
  if (from) { where.push('date(created_at) >= date(?)'); args.push(from); }
  if (to) { where.push('date(created_at) <= date(?)'); args.push(to); }
  return db.prepare(`SELECT date(created_at) day, COUNT(*) orders, COALESCE(SUM(total_cents),0) revenue, COALESCE(SUM(discount_cents),0) discounts
    FROM sales ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    GROUP BY date(created_at) ORDER BY day DESC LIMIT ${Number(limit) || 60}`).all(...args);
}

/**
 * End-of-day review for one UTC day: per-cashier sales, refunds and net, plus every
 * shift that opened or closed that day with its cash reconciliation.
 */
async function closeout(db, dayInput) {
  const day = dayParam(dayInput) || today();
  const cashiers = await db.prepare(`SELECT u.id,u.name,
    (SELECT COUNT(*) FROM sales WHERE user_id=u.id AND date(created_at)=?) sales,
    (SELECT COALESCE(SUM(total_cents),0) FROM sales WHERE user_id=u.id AND date(created_at)=?) revenue,
    (SELECT COALESCE(SUM(refund_cents),0) FROM returns WHERE user_id=u.id AND date(created_at)=?) refunds
    FROM users u ORDER BY u.name`).all(day, day, day);
  const shifts = await db.prepare(`SELECT s.*,u.name cashier,
    (SELECT COALESCE(SUM(p.amount_cents),0) FROM payments p JOIN sales x ON x.id=p.sale_id WHERE x.shift_id=s.id AND p.method='cash') cash_sales,
    (SELECT COALESCE(SUM(cash_refund_cents),0) FROM returns WHERE shift_id=s.id) cash_returns
    FROM shifts s JOIN users u ON u.id=s.user_id WHERE date(s.opened_at)=? OR date(s.closed_at)=? ORDER BY s.id DESC`).all(day, day);
  return { day, timezone: 'UTC', cashiers, shifts };
}

/**
 * Shift ledger for admin reporting: every shift with opening cash, cash sales and
 * returns, expected drawer, counted cash, variance and duration in minutes.
 */
async function shiftLedger(db, { from: fromInput, to: toInput, userId } = {}) {
  const from = dayParam(fromInput);
  const to = dayParam(toInput);
  const where = [];
  const args = [];
  if (from) { where.push('date(s.opened_at) >= date(?)'); args.push(from); }
  if (to) { where.push('date(s.opened_at) <= date(?)'); args.push(to); }
  if (userId && !Number.isNaN(Number(userId))) { where.push('s.user_id = ?'); args.push(Number(userId)); }
  const rows = await db.prepare(`SELECT s.*, u.name cashier,
    (SELECT COALESCE(SUM(p.amount_cents),0) FROM payments p JOIN sales x ON x.id=p.sale_id WHERE x.shift_id=s.id AND p.method='cash') cash_sales,
    (SELECT COALESCE(SUM(cash_refund_cents),0) FROM returns WHERE shift_id=s.id) cash_returns
    FROM shifts s JOIN users u ON u.id=s.user_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY s.id DESC LIMIT 200`).all(...args);
  const shifts = rows.map(row => {
    const expected = row.expected_cash_cents ?? (row.opening_cash_cents + row.cash_sales - row.cash_returns);
    const minutes = row.closed_at
      ? Math.max(0, Math.round((Date.parse(row.closed_at.replace(' ', 'T') + 'Z') - Date.parse(row.opened_at.replace(' ', 'T') + 'Z')) / 60000))
      : null;
    return {
      ...row,
      expected_cash_cents: expected,
      variance_cents: row.counted_cash_cents === null ? null : row.counted_cash_cents - expected,
      duration_minutes: minutes
    };
  });
  return { shifts, cashiers: await db.prepare('SELECT id,name,role FROM users ORDER BY name').all() };
}

module.exports = { soldVsStock, dailySales, closeout, shiftLedger, dayParam, today };


/** Cairo trading day with DST-aware UTC bounds; timestamps in storage remain UTC. */
function cairoToday() { return new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()); }
function cairoMidnight(day) {
 const target=Date.parse(day+'T00:00:00Z'); let utc=target;
 const format=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 for(let i=0;i<4;i++) { const parts=Object.fromEntries(format.formatToParts(new Date(utc)).map(p=>[p.type,p.value])); const wall=Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`); const next=target-(wall-utc); if(next===utc) break; utc=next; }
 return new Date(utc).toISOString().slice(0,19).replace('T',' ');
}
async function dailyProducts(db, dayInput) {
 const day=dayParam(dayInput)||cairoToday();
 const next=new Date(Date.parse(day+'T12:00:00Z')+86400000).toISOString().slice(0,10);
 const from=cairoMidnight(day),to=cairoMidnight(next);
 const products=await db.prepare(`SELECT si.product_id,p.sku,si.name,p.name_ar,si.unit_price_cents,p.stock,
 SUM(si.qty) sold,SUM(si.returned_qty) returned,SUM(si.qty-si.returned_qty) net_units,
 SUM((si.qty-si.returned_qty)*si.unit_price_cents) line_value_cents
 FROM sale_items si JOIN sales s ON s.id=si.sale_id JOIN products p ON p.id=si.product_id
 WHERE s.status='completed' AND s.created_at>=? AND s.created_at<?
 GROUP BY si.product_id,si.name,si.unit_price_cents ORDER BY si.name,si.unit_price_cents`).all(from,to);
 return {day,timezone:'Africa/Cairo',from_utc:from,to_utc:to,products};
}
module.exports.dailyProducts=dailyProducts;
module.exports.cairoMidnight=cairoMidnight;
