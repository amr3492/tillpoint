const test=require('node:test');const assert=require('node:assert/strict');const {openDb}=require('../src/db');const {createApp}=require('../src/app');const {seed}=require('./fixtures');
test('paid order fulfilment has guarded transitions and no stock or money side effects',async()=>{
 const db=await openDb(':memory:');await seed(db);const server=createApp(db,{secret:'synthetic-order-test'}).listen(0);await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}/api`;
 const call=async(p,m='GET',b,t)=>{const r=await fetch(base+p,{method:m,headers:{'content-type':'application/json',...(t?{authorization:`Bearer ${t}`}:{})},body:b===undefined?undefined:JSON.stringify(b)});return {status:r.status,body:await r.json()};};
 try{
 const admin=(await call('/auth/login','POST',{username:'admin',password:'admin123'})).body.token,cashier=(await call('/auth/login','POST',{username:'cashier',password:'cashier123'})).body.token;
 await call('/shifts/open','POST',{opening_cash_cents:0},cashier);
 const body={items:[{product_id:1,qty:1}],payments:[{method:'cash',amount_cents:500}],fulfillment_status:'new'};
 const sale=await call('/sales','POST',body,cashier);assert.equal(sale.status,201);
 assert.equal((await call('/orders','GET',undefined,cashier)).status,403);
 assert.equal((await call(`/orders/${sale.body.id}/status`,'POST',{status:'ready',reason:'done'},cashier)).status,403);
 assert.equal((await call(`/orders/${sale.body.id}/status`,'POST',{status:'preparing'},admin)).status,400);
 for(const status of ['preparing','ready','collected'])assert.equal((await call(`/orders/${sale.body.id}/status`,'POST',{status,reason:'Synthetic handover'},admin)).status,200);
 assert.equal((await call(`/orders/${sale.body.id}/status`,'POST',{status:'new',reason:'reset'},admin)).status,409);
 const history=(await call(`/orders/${sale.body.id}/events`,'GET',undefined,admin)).body;assert.equal(history.length,4);
 assert.equal((await db.prepare('SELECT stock FROM products WHERE id=1').get()).stock,119);
 assert.equal((await db.prepare('SELECT COUNT(*) c FROM payments').get()).c,1);
 const second=await call('/sales','POST',body,cashier);assert.equal((await call(`/orders/${second.body.id}/status`,'POST',{status:'cancelled',reason:'Customer cancelled'},admin)).status,200);
 assert.equal((await db.prepare('SELECT stock FROM products WHERE id=1').get()).stock,118,'cancellation is not an invented return');
 assert.equal((await db.prepare('SELECT COUNT(*) c FROM returns').get()).c,0);
 }finally{await new Promise(r=>server.close(r));db.close();}
});
