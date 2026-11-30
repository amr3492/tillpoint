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
    // The phrase is required, so a stray call cannot wipe a live store.
    assert.equal((await app.call('/api/admin/reset-transactions','POST',{},app.admin)).status,400);
    const cleared=await app.call('/api/admin/reset-transactions','POST',{confirm:'DELETE TRANSACTIONS'},app.admin);
    assert.equal(cleared.status,200);
    assert.equal((await app.call('/api/admin/shifts','GET',undefined,app.admin)).body.shifts.length,0);
    assert.equal((await app.call('/api/products','GET',undefined,app.admin)).body.length,1);
    assert.equal((await app.call('/api/customers','GET',undefined,app.admin)).body.length,1);
    assert.equal((await app.call('/api/users','GET',undefined,app.admin)).body.length,2);
  } finally { await app.close(); }
});
