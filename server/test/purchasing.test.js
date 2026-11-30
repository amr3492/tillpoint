const test=require('node:test');const assert=require('node:assert/strict');
const {openDb}=require('../src/db');const {createApp}=require('../src/app');const {seed}=require('./fixtures');
test('purchasing validates drafts, partial receipts, duplicate receipt limits and cashier isolation',async()=>{
 const db=await openDb(':memory:');await seed(db);const server=createApp(db,{secret:'synthetic-purchasing'}).listen(0);await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}/api`;
 const call=async(p,m='GET',b,t)=>{const r=await fetch(base+p,{method:m,headers:{'content-type':'application/json',...(t?{authorization:`Bearer ${t}`}:{})},body:b===undefined?undefined:JSON.stringify(b)});return {status:r.status,body:await r.json()};};
 try{
 const admin=(await call('/auth/login','POST',{username:'admin',password:'admin123'})).body.token, cashier=(await call('/auth/login','POST',{username:'cashier',password:'cashier123'})).body.token;
 for(const p of ['/suppliers','/purchases','/stock/events'])assert.equal((await call(p,'GET',undefined,cashier)).status,403);
 const supplier=await call('/suppliers','POST',{name:'Synthetic wholesaler'},admin);assert.equal(supplier.status,201);
 const body={supplier_id:supplier.body.id,items:[{product_id:1,qty:10,unit_cost_cents:40}]};
 assert.equal((await call('/purchases','POST',{...body,items:[...body.items,...body.items]},admin)).status,400);
 const draft=await call('/purchases','POST',body,admin);assert.equal(draft.body.total_cents,400);
 const orders=(await call('/purchases','GET',undefined,admin)).body;const line=orders[0].items[0];
 assert.equal((await db.prepare('SELECT stock FROM products WHERE id=1').get()).stock,120,'draft does not change stock');
 assert.equal((await call(`/purchases/${draft.body.id}/receive`,'POST',{items:[{id:line.id,qty:11}]},admin)).status,400);
 const partial=await call(`/purchases/${draft.body.id}/receive`,'POST',{items:[{id:line.id,qty:4}],note:'First delivery'},admin);assert.equal(partial.body.status,'partial');
 assert.equal((await call(`/purchases/${draft.body.id}/cancel`,'POST',{},admin)).status,409);
 assert.equal((await call(`/purchases/${draft.body.id}/receive`,'POST',{items:[{id:line.id,qty:7}]},admin)).status,400);
 assert.equal((await call(`/purchases/${draft.body.id}/receive`,'POST',{items:[{id:line.id,qty:6}]},admin)).body.status,'received');
 assert.equal((await call(`/purchases/${draft.body.id}/receive`,'POST',{items:[{id:line.id,qty:1}]},admin)).status,409);
 const p=await db.prepare('SELECT stock,cost_cents FROM products WHERE id=1').get();assert.equal(p.stock,130);assert.equal(p.cost_cents,40);
 const ledger=(await call('/stock/events?product_id=1','GET',undefined,admin)).body;assert.equal(ledger.filter(e=>e.kind==='purchase').length,2);assert.equal(ledger[0].balance,130);assert.equal(ledger.reduce((s,e)=>s+e.delta,0),130);
 await call('/products/1/adjust','POST',{delta:-2,reason:'Damaged'},admin);
 const last=(await call('/stock/events?product_id=1','GET',undefined,admin)).body[0];assert.equal(last.reason,'Damaged');assert.equal(last.actor,'Demo Admin');assert.equal(last.balance,128);
 }finally{await new Promise(r=>server.close(r));db.close();}
});
