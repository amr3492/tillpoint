/** Optional API features kept separate from checkout so external AI failures cannot break sales. */
const { parse } = require('csv-parse/sync');
const { closeout: closeoutReport, dailySales } = require('./reports');

function extendApi(app, db, { wrap, bad, requireRole, readProduct }) {
  const admin = requireRole('admin');
  // End-of-day review: cashier totals and drawer reconciliation for one UTC day.
  // The Excel export in excel.js reads the same function, so the download matches this view.
  app.get('/api/reports/closeout',admin,wrap(async (req,res) => {
    if(req.query.day && !/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day)))return bad(res,'Use YYYY-MM-DD');
    res.json(await closeoutReport(db, req.query.day));
  }));
  app.get('/api/coupons', admin, wrap(async (req,res) => res.json(await db.prepare('SELECT * FROM coupons ORDER BY code').all())));
  app.post('/api/coupons', admin, wrap(async (req,res) => {
    const {code,percent,active=1} = req.body || {};
    if (!/^[A-Z0-9_-]{2,24}$/.test(code || '') || !Number.isInteger(percent) || percent<1 || percent>100 || ![0,1].includes(active)) return bad(res,'Use an uppercase code and percent from 1 to 100');
    await db.prepare('INSERT INTO coupons (code,percent,active) VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET percent=excluded.percent,active=excluded.active').run(code,percent,active);
    res.json({ok:true});
  }));
  // Import is all-or-nothing: a single invalid row rolls back the entire file.
  app.post('/api/import/products', admin, wrap(async (req,res) => {
    if (typeof req.body?.csv !== 'string') return bad(res,'CSV text required');
    let rows;
    try { rows = parse(req.body.csv,{columns:true,skip_empty_lines:true,bom:true,trim:true}); }
    catch { return bad(res,'Could not parse CSV'); }
    if (!rows.length || rows.length>500) return bad(res,'Import between 1 and 500 products');
    for (const [index,row] of rows.entries()) {
      for (const key of ['price_cents','cost_cents','stock','low_stock_at']) if (row[key] !== undefined) row[key] = Number(row[key]);
      const value = readProduct(row);
      if (typeof value === 'string') throw Object.assign(new Error(`Row ${index+2}: ${value}`),{status:400});
      const p=value;
      await db.prepare('INSERT INTO products (sku,barcode,name,name_ar,price_cents,cost_cents,stock,low_stock_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(sku) DO UPDATE SET barcode=excluded.barcode,name=excluded.name,name_ar=excluded.name_ar,price_cents=excluded.price_cents,cost_cents=excluded.cost_cents,stock=excluded.stock,low_stock_at=excluded.low_stock_at').run(p.sku,p.barcode || null,p.name,p.name_ar,p.price_cents,p.cost_cents,p.stock,p.low_stock_at);
    }
    res.json({imported:rows.length});
  }));
  app.get('/api/export/products', admin, wrap(async (req,res) => {
    const rows=await db.prepare('SELECT sku,barcode,name,name_ar,price_cents,cost_cents,stock,low_stock_at FROM products WHERE active=1 ORDER BY id').all();
    res.json({columns:['sku','barcode','name','name_ar','price_cents','cost_cents','stock','low_stock_at'],rows});
  }));
  app.get('/api/backup', admin, wrap(async (req,res) => {
    // Exclude passwords and tokens. This is a business-data export, not a credential backup.
    const data={};
    for (const table of ['maintenance_events','categories','products','customers','shifts','sales','sale_items','payments','returns','held_bills','coupons','settings','stock_events','suppliers','purchases','purchase_items','purchase_receipts','purchase_receipt_items','team_events','shift_events','order_events','crm_notes','crm_tasks','loyalty_events']) data[table]=await db.prepare(`SELECT * FROM ${table}`).all();
    res.json({version:1,exported_at:new Date().toISOString(),credential_backup:false,data});
  }));
  // Daily sales totals (last 30 days unless a from/to range is given). Shared with the Excel export.
  app.get('/api/reports/daily', admin, wrap(async (req,res) => {
    res.json(await dailySales(db, { from: req.query.from, to: req.query.to, limit: 30 }));
  }));
  app.patch('/api/customers/:id', wrap(async (req,res) => {
    const {name,phone=null,email=null}=req.body || {};
    if (typeof name!=='string' || !name.trim()) return bad(res,'Name required');
    await db.prepare('UPDATE customers SET name=?,phone=?,email=? WHERE id=?').run(name.trim(),phone || null,email || null,Number(req.params.id));
    res.json({ok:true});
  }));
  app.get('/api/ai/insights', admin, wrap(async (req,res) => {
    const low=await db.prepare('SELECT name,stock,low_stock_at FROM products WHERE active=1 AND stock<=low_stock_at ORDER BY stock LIMIT 10').all();
    const total=await db.prepare('SELECT COUNT(*) orders,COALESCE(SUM(total_cents),0) revenue FROM sales').get();
    const fallback=low.length ? `Review ${low.length} low-stock products. Confirm supplier lead times before reordering. ${total.orders} sales have been recorded. Export your reports before making financial decisions.` : `No low-stock products were found. ${total.orders} sales have been recorded. Add products and record sales to build useful trends.`;
    if (!process.env.GROQ_API_KEY) return res.json({source:'rules',text:fallback});
    try {
      // Only aggregate counts and stock levels leave the server. Names, contact info and receipts do not.
      const response=await fetch('https://api.groq.com/openai/v1/chat/completions',{method:'POST',signal:AbortSignal.timeout(12000),headers:{authorization:`Bearer ${process.env.GROQ_API_KEY}`,'content-type':'application/json'},body:JSON.stringify({model:'openai/gpt-oss-20b',reasoning_effort:'low',max_completion_tokens:600,messages:[{role:'system',content:'Give two short, cautious retail operations suggestions in English. Use only the provided aggregate facts. Do not invent a trend, forecast, profit, or sales amount. No markdown.'},{role:'user',content:JSON.stringify({orders:total.orders,low_stock_count:low.length,levels:low.map(p=>({stock:p.stock,threshold:p.low_stock_at}))})}]})});
      if (!response.ok) throw new Error('AI unavailable');
      const data=await response.json();
      res.json({source:'ai',text:data.choices?.[0]?.message?.content?.trim() || fallback});
    } catch { res.json({source:'rules',text:fallback}); }
  }));
}
module.exports={extendApi};
