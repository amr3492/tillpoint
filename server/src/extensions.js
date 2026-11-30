/** Optional API features kept separate from checkout so external AI failures cannot break sales. */
const { parse } = require('csv-parse/sync');

function extendApi(app, db, { wrap, bad, requireRole, readProduct }) {
  const admin = requireRole('admin');
  app.get('/api/reports/closeout',admin,wrap(async (req,res) => {
    const day=String(req.query.day||new Date().toISOString().slice(0,10));
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return bad(res,'Use YYYY-MM-DD');
    const cashiers=await db.prepare(`SELECT u.id,u.name,
      (SELECT COUNT(*) FROM sales WHERE user_id=u.id AND date(created_at)=?) sales,
      (SELECT COALESCE(SUM(total_cents),0) FROM sales WHERE user_id=u.id AND date(created_at)=?) revenue,
      (SELECT COALESCE(SUM(refund_cents),0) FROM returns WHERE user_id=u.id AND date(created_at)=?) refunds
      FROM users u ORDER BY u.name`).all(day,day,day);
    const shifts=await db.prepare(`SELECT s.*,u.name cashier,
      (SELECT COALESCE(SUM(p.amount_cents),0) FROM payments p JOIN sales x ON x.id=p.sale_id WHERE x.shift_id=s.id AND p.method='cash') cash_sales,
      (SELECT COALESCE(SUM(cash_refund_cents),0) FROM returns WHERE shift_id=s.id) cash_returns
      FROM shifts s JOIN users u ON u.id=s.user_id WHERE date(s.opened_at)=? OR date(s.closed_at)=? ORDER BY s.id DESC`).all(day,day);
    res.json({day,timezone:'UTC',cashiers,shifts});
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
    for (const table of ['categories','products','customers','shifts','sales','sale_items','payments','returns','held_bills','coupons','settings']) data[table]=await db.prepare(`SELECT * FROM ${table}`).all();
    res.json({version:1,exported_at:new Date().toISOString(),credential_backup:false,data});
  }));
  app.get('/api/reports/daily', admin, wrap(async (req,res) => {
    res.json(await db.prepare("SELECT date(created_at) day,COUNT(*) orders,SUM(total_cents) revenue FROM sales GROUP BY date(created_at) ORDER BY day DESC LIMIT 30").all());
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
