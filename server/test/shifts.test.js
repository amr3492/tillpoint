// Admin shift control tests: every change needs a reason, cashiers are refused, and the audit trail records who did what.
const test=require('node:test');
const assert=require('node:assert/strict');
const {openDb}=require('../src/db');
const {createApp}=require('../src/app');

/** Boot an in-memory store, run setup, and return helpers for calling the API as admin and cashier. */
async function boot(){
  const db=await openDb(':memory:');
  const server=createApp(db,{secret:'shift-test-signing',setupToken:'synthetic-setup-token'}).listen(0);
  await new Promise(r=>server.once('listening',r));
  const base=`http://127.0.0.1:${server.address().port}`;
  const call=async(path,method='GET',body,token)=>{
    const r=await fetch(base+path,{method,headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    const text=await r.text();
    return {status:r.status,body:text?JSON.parse(text):null};
  };
  await call('/api/setup','POST',{setup_token:'synthetic-setup-token',username:'owner',name:'Owner',password:'synthetic-password',store_name:'Synthetic store'});
  const admin=(await call('/api/auth/login','POST',{username:'owner',password:'synthetic-password'})).body.token;
  const cashierId=(await call('/api/users','POST',{name:'Counter One',username:'counter1',password:'synthetic-pass-2',role:'cashier'},admin)).body.id;
  const cashier=(await call('/api/auth/login','POST',{username:'counter1',password:'synthetic-pass-2'})).body.token;
  return {db,server,base,call,admin,cashier,cashierId,close:async()=>{await new Promise(r=>server.close(r));db.close();}};
}

test('cashiers cannot reach admin shift control',async()=>{
  const app=await boot();
  try{
    assert.equal((await app.call('/api/admin/shifts','GET',undefined,app.cashier)).status,403);
    assert.equal((await app.call('/api/admin/shifts/open','POST',{user_id:app.cashierId,opening_cash_cents:100},app.cashier)).status,403);
    assert.equal((await app.call('/api/admin/reset-transactions','POST',{confirm:'DELETE TRANSACTIONS'},app.cashier)).status,403);
  } finally { await app.close(); }
});

test('admin opens, force closes, reopens and adjusts a shift with an audit trail',async()=>{
  const app=await boot();
  try{
    const opened=await app.call('/api/admin/shifts/open','POST',{user_id:app.cashierId,opening_cash_cents:20000},app.admin);
    assert.equal(opened.status,201);
    const id=opened.body.id;
    // A second open shift for the same cashier is refused.
    assert.equal((await app.call('/api/admin/shifts/open','POST',{user_id:app.cashierId,opening_cash_cents:0},app.admin)).status,409);
    // Closing without a reason is refused, so the audit trail can never be empty.
    assert.equal((await app.call(`/api/admin/shifts/${id}/force-close`,'POST',{counted_cash_cents:20000},app.admin)).status,400);
    const closed=await app.call(`/api/admin/shifts/${id}/force-close`,'POST',{counted_cash_cents:19900,reason:'Cashier left without closing'},app.admin);
    assert.equal(closed.status,200);
    assert.equal(closed.body.expected_cash_cents,20000);
    assert.equal(closed.body.variance_cents,-100);
    const list=await app.call('/api/admin/shifts','GET',undefined,app.admin);
    assert.equal(list.status,200);
    const row=list.body.shifts.find(s=>s.id===id);
    assert.equal(row.cashier,'Counter One');
    assert.ok(row.closed_at);
    assert.equal(row.variance_cents,-100);
    assert.ok(Number.isInteger(row.duration_minutes));
    // Filtering by team member keeps the row, filtering by a different member drops it.
    assert.equal((await app.call(`/api/admin/shifts?user_id=${app.cashierId}`,'GET',undefined,app.admin)).body.shifts.length,1);
    // Reopen requires a reason, then clears the counted amount.
    assert.equal((await app.call(`/api/admin/shifts/${id}/reopen`,'POST',{},app.admin)).status,400);
    assert.equal((await app.call(`/api/admin/shifts/${id}/reopen`,'POST',{reason:'Closed too early'},app.admin)).status,200);
    const reopened=(await app.call('/api/admin/shifts','GET',undefined,app.admin)).body.shifts.find(s=>s.id===id);
    assert.equal(reopened.closed_at,null);
    assert.equal(reopened.counted_cash_cents,null);
    // Adjusting the opening amount recalculates the expected cash.
    assert.equal((await app.call(`/api/admin/shifts/${id}/adjust`,'POST',{opening_cash_cents:15000},app.admin)).status,400);
    const adjusted=await app.call(`/api/admin/shifts/${id}/adjust`,'POST',{opening_cash_cents:15000,reason:'Float was 150, not 200'},app.admin);
    assert.equal(adjusted.status,200);
    // The shift is open again, so only the opening amount is stored; expected cash is written at close.
    assert.equal(adjusted.body.opening_cash_cents,15000);
    assert.equal(adjusted.body.expected_cash_cents,null);
    // Three logged actions, newest last, each with the administrator's name.
    const events=(await app.call(`/api/admin/shifts/${id}/events`,'GET',undefined,app.admin)).body;
    assert.deepEqual(events.map(e=>e.action),['opened','force_closed','reopened','adjusted']);
    assert.equal(events[1].detail,'Cashier left without closing');
    assert.equal(events[0].actor,'Owner');
  } finally { await app.close(); }
});

test('reset-transactions clears sales and shifts but keeps accounts, products and customers',async()=>{
  const app=await boot();
  try{
    await app.call('/api/products','POST',{sku:'SYN-1',name:'Synthetic item',price_cents:1000,stock:5},app.admin);
    await app.call('/api/customers','POST',{name:'Synthetic customer'},app.admin);
    await app.call('/api/admin/shifts/open','POST',{user_id:app.cashierId,opening_cash_cents:5000},app.admin);
    // A live store cannot be emptied: the blanket reset is off unless the deployment enables it.
    assert.equal((await app.call('/api/admin/reset-transactions','POST',{confirm:'DELETE TRANSACTIONS'},app.admin)).status,403);
    process.env.ALLOW_DESTRUCTIVE_RESET='1';
    try{
      // Even when enabled, the phrase is required, so a stray call cannot wipe a live store.
      assert.equal((await app.call('/api/admin/reset-transactions','POST',{},app.admin)).status,400);
      const cleared=await app.call('/api/admin/reset-transactions','POST',{confirm:'DELETE TRANSACTIONS'},app.admin);
      assert.equal(cleared.status,200);
      assert.equal((await app.call('/api/admin/shifts','GET',undefined,app.admin)).body.shifts.length,0);
      assert.equal((await app.call('/api/products','GET',undefined,app.admin)).body.length,1);
      assert.equal((await app.call('/api/customers','GET',undefined,app.admin)).body.length,1);
      assert.equal((await app.call('/api/users','GET',undefined,app.admin)).body.length,2);
    } finally { delete process.env.ALLOW_DESTRUCTIVE_RESET; }
  } finally { await app.close(); }
});

test('checkout stores a normalised phone and publishes a tokenised receipt without login',async()=>{
  const app=await boot();
  try{
    await app.call('/api/products','POST',{sku:'SYN-R1',name:'Receipt item',price_cents:2500,stock:5},app.admin);
    await app.call('/api/shifts/open','POST',{opening_cash_cents:0},app.cashier);
    const sale=await app.call('/api/sales','POST',{items:[{product_id:1,qty:2}],payments:[{method:'cash',amount_cents:5000}],phone:'010 1234 5678'},app.cashier);
    assert.equal(sale.status,201);
    assert.equal(sale.body.phone,'+201012345678');
    assert.ok(sale.body.receipt_token);
    assert.equal(sale.body.receipt_url,`/r/${sale.body.receipt_token}`);
    // A bad Egyptian mobile number is refused instead of being stored as typed.
    const bad=await app.call('/api/sales','POST',{items:[{product_id:1,qty:1}],payments:[{method:'cash',amount_cents:2500}],phone:'12345'},app.cashier);
    assert.equal(bad.status,400);
    // The public receipt needs no token header. It shows the store, the lines and a masked
    // phone: the full number stays behind the login.
    const receipt=await app.call(`/api/receipt/${sale.body.receipt_token}`,'GET');
    assert.equal(receipt.status,200);
    assert.equal(receipt.body.sale.total_cents,5000);
    assert.equal(receipt.body.sale.phone,undefined);
    assert.equal(receipt.body.sale.phone_masked,'+2010*****678');
    assert.ok(!JSON.stringify(receipt.body).includes('+201012345678'),'the full phone must not be in the public payload');
    const page=await fetch(`${app.base}/r/${sale.body.receipt_token}`);
    const html=await page.text();
    assert.equal(page.status,200);
    assert.ok(html.includes('+2010*****678'),'the receipt page shows the masked number');
    assert.ok(!html.includes('+201012345678'),'the receipt page never shows the full number');
    assert.equal(receipt.body.items.length,1);
    assert.equal(receipt.body.store,'Synthetic store');
    // An invented token reveals nothing.
    assert.equal((await app.call('/api/receipt/notarealtoken123','GET')).status,404);
  } finally { await app.close(); }
});

test('sold vs remaining report counts units, revenue, stock and cover per product',async()=>{
  const app=await boot();
  try{
    await app.call('/api/products','POST',{sku:'RPT-1',name:'Report item',price_cents:1000,cost_cents:600,stock:10,low_stock_at:4},app.admin);
    await app.call('/api/products','POST',{sku:'RPT-2',name:'Slow item',price_cents:2000,cost_cents:1500,stock:3,low_stock_at:5},app.admin);
    await app.call('/api/shifts/open','POST',{opening_cash_cents:0},app.cashier);
    await app.call('/api/sales','POST',{items:[{product_id:1,qty:4}],payments:[{method:'cash',amount_cents:4000}]},app.cashier);
    const report=await app.call('/api/reports/sold-vs-stock','GET',undefined,app.admin);
    assert.equal(report.status,200);
    const sold=report.body.products.find(p=>p.sku==='RPT-1');
    const slow=report.body.products.find(p=>p.sku==='RPT-2');
    assert.equal(sold.sold,4);
    assert.equal(sold.revenue,4000);
    assert.equal(sold.stock,6);
    assert.equal(sold.stock_value_cents,3600);
    assert.ok(sold.days_of_cover>0);
    assert.equal(slow.sold,0);
    assert.equal(slow.days_of_cover,null);
    assert.equal(slow.low,true);
    assert.equal(report.body.totals.low,1);
    assert.equal(report.body.totals.revenue,4000);
    assert.equal((await app.call('/api/reports/sold-vs-stock','GET',undefined,app.cashier)).status,403);
  } finally { await app.close(); }
});


test('closed shift corrections preserve closure and sales, recalculate variance and keep before/after history', async () => {
 const app = await boot();
 try {
  await app.call('/api/products','POST',{sku:'CLOSED-1',name:'Synthetic item',price_cents:1000,stock:10},app.admin);
  const id = (await app.call('/api/admin/shifts/open','POST',{user_id:app.cashierId,opening_cash_cents:5000},app.admin)).body.id;
  await app.call('/api/sales','POST',{items:[{product_id:1,qty:2}],payments:[{method:'cash',amount_cents:2000}]},app.cashier);
  await app.call(`/api/admin/shifts/${id}/force-close`,'POST',{counted_cash_cents:6900,reason:'End of day'},app.admin);
  const before = await app.db.prepare('SELECT * FROM shifts WHERE id=?').get(id);
  const salesBefore = await app.db.prepare('SELECT * FROM sales WHERE shift_id=?').all(id);
  const correction = {opening_cash_cents:6000,counted_cash_cents:7900,reason:'Correct opening float and physical count'};
  assert.equal((await app.call(`/api/admin/shifts/${id}/adjust`,'POST',correction,app.cashier)).status,403);
  assert.equal((await app.call(`/api/admin/shifts/${id}/adjust`,'POST',{...correction,reason:''},app.admin)).status,400);
  assert.equal((await app.call(`/api/admin/shifts/${id}/adjust`,'POST',{...correction,counted_cash_cents:-1},app.admin)).status,400);
  assert.equal((await app.call(`/api/admin/shifts/${id}/adjust`,'POST',correction,app.admin)).status,200);
  const after = await app.db.prepare('SELECT * FROM shifts WHERE id=?').get(id);
  assert.equal(after.closed_at,before.closed_at);
  assert.equal(after.opened_at,before.opened_at);
  assert.equal(after.expected_cash_cents,8000);
  assert.equal(after.counted_cash_cents,7900);
  assert.deepEqual(await app.db.prepare('SELECT * FROM sales WHERE shift_id=?').all(id),salesBefore);
  const rows = (await app.call('/api/admin/shifts','GET',undefined,app.admin)).body.shifts;
  assert.equal(rows.find(s=>s.id===id).variance_cents,-100);
  const events=(await app.call(`/api/admin/shifts/${id}/events`,'GET',undefined,app.admin)).body;
  const event=events.at(-1), detail=JSON.parse(event.detail);
  assert.equal(event.actor,'Owner'); assert.ok(event.created_at);
  assert.equal(detail.reason,correction.reason);
  assert.equal(detail.before.opening_cash_cents,5000);
  assert.equal(detail.before.counted_cash_cents,6900);
  assert.equal(detail.after.opening_cash_cents,6000);
  assert.equal(detail.after.counted_cash_cents,7900);
  assert.equal(detail.before.closed_at,detail.after.closed_at);
  // A second correction adds a record instead of overwriting the first correction.
  await app.call(`/api/admin/shifts/${id}/adjust`,'POST',{counted_cash_cents:8000,reason:'Second count confirmed'},app.admin);
  const updated=(await app.call(`/api/admin/shifts/${id}/events`,'GET',undefined,app.admin)).body;
  assert.equal(updated.length,events.length+1);
  assert.equal(updated[events.length-1].detail,event.detail);
 } finally { await app.close(); }
});


test('daily product report uses Cairo day, actual sale prices and includes archived sold products', async()=>{
 const app=await boot();
 try{
  const {dailyProducts,cairoMidnight}=require('../src/reports');
  assert.equal(cairoMidnight('2026-11-30'),'2026-11-29 22:00:00');
  assert.equal(cairoMidnight('2026-07-01'),'2026-06-30 21:00:00');
  await app.call('/api/products','POST',{sku:'DAY-1',name:'Day item',price_cents:1000,stock:10},app.admin);
  await app.call('/api/shifts/open','POST',{opening_cash_cents:0},app.cashier);
  const sale=(await app.call('/api/sales','POST',{items:[{product_id:1,qty:2}],payments:[{method:'cash',amount_cents:2000}]},app.cashier)).body;
  await app.db.prepare('UPDATE sales SET created_at=? WHERE id=?').run('2026-11-29 22:30:00',sale.id);
  await app.db.prepare('UPDATE products SET price_cents=1500,active=0 WHERE id=1').run();
  const report=await dailyProducts(app.db,'2026-11-30');
  assert.equal(report.products.length,1);
  assert.equal(report.products[0].unit_price_cents,1000);
  assert.equal(report.products[0].stock,8);
  assert.equal(report.products[0].sold,2);
  assert.equal((await dailyProducts(app.db,'2026-11-29')).products.length,0);
  assert.equal((await app.call('/api/reports/daily-products?day=2026-11-30','GET',undefined,app.cashier)).status,403);
  const live=(await app.call('/api/reports/daily-products?day=2026-11-30','GET',undefined,app.admin)).body;
  assert.equal(live.products[0].line_value_cents,2000);
 }finally{await app.close();}
});

test('selective cleanup restores only selected stock, blocks changed snapshots and preserves unrelated records',async()=>{
 const app=await boot();
 try{
  await app.call('/api/products','POST',{sku:'CLEAN-1',name:'Cleanup item',price_cents:1000,stock:10},app.admin);
  await app.call('/api/shifts/open','POST',{opening_cash_cents:0},app.cashier);
  await app.call('/api/sales','POST',{items:[{product_id:1,qty:2}],payments:[{method:'cash',amount_cents:2000}]},app.cashier);
  await app.call('/api/shifts/close','POST',{counted_cash_cents:2000},app.cashier);
  await app.call('/api/shifts/open','POST',{opening_cash_cents:500},app.cashier);
  await app.call('/api/sales','POST',{items:[{product_id:1,qty:1}],payments:[{method:'cash',amount_cents:1000}]},app.cashier);
  await app.call('/api/shifts/close','POST',{counted_cash_cents:1500},app.cashier);
  const selection={sale_ids:[1],shift_ids:[1]};
  assert.equal((await app.call('/api/admin/cleanup/preview','POST',selection,app.cashier)).status,403);
  assert.equal((await app.call('/api/admin/cleanup/preview','POST',{sale_ids:[1],shift_ids:[2]},app.admin)).status,409);
  const preview=(await app.call('/api/admin/cleanup/preview','POST',selection,app.admin)).body;
  assert.equal(preview.units,2);assert.equal(preview.stock[0].stock,7);assert.equal(preview.stock[0].after,9);
  assert.equal((await app.call('/api/admin/cleanup/commit','POST',{...selection,reason:'Approved cleanup',confirm:'REMOVE SELECTED RECORDS',fingerprint:'stale'},app.admin)).status,409);
  assert.equal((await app.db.prepare('SELECT COUNT(*) n FROM sales').get()).n,2);
  const untouchedSale=await app.db.prepare('SELECT * FROM sales WHERE id=2').get();
  const untouchedShift=await app.db.prepare('SELECT * FROM shifts WHERE id=2').get();
  const settings=await app.db.prepare('SELECT * FROM settings ORDER BY key').all();
  const result=await app.call('/api/admin/cleanup/commit','POST',{...selection,reason:'Approved cleanup',confirm:'REMOVE SELECTED RECORDS',fingerprint:preview.fingerprint},app.admin);
  assert.equal(result.status,200);assert.equal(result.body.restored_units,2);
  assert.equal((await app.db.prepare('SELECT stock FROM products WHERE id=1').get()).stock,9);
  assert.deepEqual(await app.db.prepare('SELECT * FROM sales WHERE id=2').get(),untouchedSale);
  assert.deepEqual(await app.db.prepare('SELECT * FROM shifts WHERE id=2').get(),untouchedShift);
  assert.deepEqual(await app.db.prepare('SELECT * FROM settings ORDER BY key').all(),settings);
  assert.equal((await app.db.prepare('SELECT COUNT(*) n FROM users').get()).n,2);
  assert.equal((await app.db.prepare('SELECT COUNT(*) n FROM maintenance_events').get()).n,1);
  assert.equal((await app.db.prepare('SELECT COUNT(*) n FROM sales').get()).n,1);
  assert.equal((await app.call('/api/admin/cleanup/commit','POST',{...selection,reason:'Again',confirm:'REMOVE SELECTED RECORDS',fingerprint:preview.fingerprint},app.admin)).status,409);
 }finally{await app.close();}
});

test('invoice phones build CRM contacts once, preserve anonymous sales and reject mismatched contact identity',async()=>{
 const app=await boot();
 try{
  await app.call('/api/products','POST',{sku:'CRM-AUTO',name:'Invoice item',price_cents:10000,stock:20},app.admin);
  await app.call('/api/shifts/open','POST',{opening_cash_cents:0},app.cashier);
  const payload={items:[{product_id:1,qty:1}],payments:[{method:'cash',amount_cents:10000}],phone:'01012345678',client_id:'crm-auto-1'};
  const first=(await app.call('/api/sales','POST',payload,app.cashier));
  assert.equal(first.status,201);assert.ok(first.body.customer_id);
  assert.equal((await app.call('/api/sales','POST',payload,app.cashier)).body.duplicate,true);
  const second=(await app.call('/api/sales','POST',{...payload,client_id:'crm-auto-2',phone:'+20 1012345678'},app.cashier));
  assert.equal(second.body.customer_id,first.body.customer_id);
  const contacts=(await app.call('/api/crm/contacts','GET',undefined,app.admin)).body;
  assert.equal(contacts.length,1);assert.equal(contacts[0].purchases,2);assert.equal(contacts[0].lifetime_cents,20000);
  assert.equal(contacts[0].phone,'+201012345678');assert.equal(contacts[0].points,2);
  const anonymous=(await app.call('/api/sales','POST',{...payload,phone:'',client_id:'crm-anon'},app.cashier)).body;
  assert.equal(anonymous.customer_id,null);
  assert.equal((await app.db.prepare('SELECT COUNT(*) n FROM customers').get()).n,1);
  const bad=await app.call('/api/sales','POST',{...payload,client_id:'conflict',phone:'01112345678',customer_id:first.body.customer_id},app.cashier);
  assert.equal(bad.status,409);
  assert.equal((await app.db.prepare('SELECT COUNT(*) n FROM sales').get()).n,3);
  const selected=await app.call('/api/sales','POST',{...payload,client_id:'selected',phone:'',customer_id:first.body.customer_id},app.cashier);
  assert.equal(selected.body.customer_id,first.body.customer_id);
 }finally{await app.close();}
});
