const test = require('node:test');
const assert = require('node:assert/strict');
const { invoiceDiscount } = require('../src/discounts');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('./fixtures');

test('discount maths: fixed, percent, cap, reason and non-stacking',()=>{
  assert.equal(invoiceDiscount(10000,{type:'fixed',value:20,reason:'Offer'}).cents,2000);
  assert.equal(invoiceDiscount(10000,{type:'percent',value:12.5,reason:'Offer'}).cents,1250);
  assert.equal(invoiceDiscount(10000,{type:'fixed',value:1000,reason:'Offer'}).cents,10000);
  assert.equal(invoiceDiscount(10000,{type:'percent',value:150,reason:'Offer'}).cents,10000);
  for(const input of [{type:'fixed',value:-1,reason:'x'},{type:'other',value:1,reason:'x'},{type:'fixed',value:1,reason:''},{type:'fixed',value:'bad',reason:'x'}]) assert.throws(()=>invoiceDiscount(10000,input));
  assert.throws(()=>invoiceDiscount(10000,{type:'fixed',value:1,reason:'x'},'CODE'));
});

test('server discount limits, administrator approval, persistence, receipt and reports',async()=>{
 const db=await openDb(':memory:'); await seed(db);
 const server=createApp(db,{secret:'synthetic-discount-test'}).listen(0);
 await new Promise(r=>server.once('listening',r));
 const base=`http://127.0.0.1:${server.address().port}`;
 const call=async(path,method='GET',body,token)=>{const r=await fetch(base+'/api'+path,{method,headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
 try {
  const admin=(await call('/auth/login','POST',{username:'admin',password:'admin123'})).body.token;
  const cashier=(await call('/auth/login','POST',{username:'cashier',password:'cashier123'})).body.token;
  assert.equal((await call('/settings','PUT',{cashier_discount_max_amount:3,cashier_discount_max_percent:10},admin)).status,200);
  assert.equal((await call('/settings','PUT',{cashier_discount_max_percent:101},admin)).status,400);
  assert.equal((await call('/settings','PUT',{cashier_discount_max_percent:100},cashier)).status,403);
  await call('/shifts/open','POST',{opening_cash_cents:0},cashier);
  const body={items:[{product_id:1,qty:10}],payments:[{method:'cash',amount_cents:10000}],discount:{type:'percent',value:10,reason:'Loyalty offer'}};
  const sale=await call('/sales','POST',body,cashier); assert.equal(sale.status,201);
  assert.equal(sale.body.discount_cents,50);
  const receipt=(await call(`/sales/${sale.body.id}`,'GET',undefined,cashier)).body;
  assert.equal(receipt.discount_type,'percent'); assert.equal(receipt.discount_reason,'Loyalty offer');

  const publicReceipt=await call(`/receipt/${receipt.receipt_token}`); assert.equal(publicReceipt.body.sale.discount_reason,'Loyalty offer');
  body.discount.value=20;
  assert.equal((await call('/sales','POST',body,cashier)).status,403);
  body.discount_approval={username:'cashier',password:'cashier123'};
  assert.equal((await call('/sales','POST',body,cashier)).status,403);
  body.discount_approval={username:'admin',password:'admin123'};
  const approved=await call('/sales','POST',body,cashier); assert.equal(approved.status,201);
  const saved=(await call(`/sales/${approved.body.id}`,'GET',undefined,admin)).body;
  assert.equal(saved.discount_approved_by,1); assert.equal(saved.discount_cents,100);
  body.discount={type:'fixed',value:9999,reason:'Full goodwill'}; delete body.discount_approval;
  await call('/shifts/open','POST',{opening_cash_cents:0},admin);
  const capped=await call('/sales','POST',body,admin); assert.equal(capped.status,201); assert.equal(capped.body.total_cents,0);
  assert.equal((await call('/reports/discounts','GET',undefined,cashier)).status,403);
  const report=await call('/reports/discounts','GET',undefined,admin); assert.equal(report.body.length,3); assert.ok(report.body.some(r=>r.approver==='Demo Admin'));
 } finally {await new Promise(r=>server.close(r));db.close();}
});
