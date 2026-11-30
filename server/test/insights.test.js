const test=require('node:test');const assert=require('node:assert/strict');const {openDb}=require('../src/db');const {createApp}=require('../src/app');const {seed}=require('./fixtures');
test('loyalty earns integer points, reverses actual earned points on returns and labels unknown stock age',async()=>{
 const db=await openDb(':memory:');await seed(db);const server=createApp(db,{secret:'synthetic-insights-test'}).listen(0);await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}/api`;
 const call=async(p,m='GET',b,t)=>{const r=await fetch(base+p,{method:m,headers:{'content-type':'application/json',...(t?{authorization:`Bearer ${t}`}:{})},body:b===undefined?undefined:JSON.stringify(b)});return {status:r.status,body:await r.json()};};
 try{
 const admin=(await call('/auth/login','POST',{username:'admin',password:'admin123'})).body.token,cashier=(await call('/auth/login','POST',{username:'cashier',password:'cashier123'})).body.token;
 for(const p of ['/insights','/loyalty'])assert.equal((await call(p,'GET',undefined,cashier)).status,403);
 await call('/settings','PUT',{points_per_100:2,tax_percent:0},admin);await call('/shifts/open','POST',{opening_cash_cents:0},admin);
 const sale=await call('/sales','POST',{customer_id:1,items:[{product_id:1,qty:120}],payments:[{method:'cash',amount_cents:10000}]},admin);assert.equal(sale.status,201);
 // Fixture water costs 0.50, so 120 units total 60 and earn no whole 100-currency block.
 assert.equal((await db.prepare('SELECT points FROM customers WHERE id=1').get()).points,0);
 await call('/products/1/adjust','POST',{delta:300,reason:'Synthetic stock'},admin);
 const second=await call('/sales','POST',{customer_id:1,items:[{product_id:1,qty:300}],payments:[{method:'cash',amount_cents:20000}]},admin);assert.equal(second.status,201);
 assert.equal((await db.prepare('SELECT points FROM customers WHERE id=1').get()).points,2);
 const receipt=(await call('/sales/'+second.body.id,'GET',undefined,admin)).body;
 assert.equal((await call('/sales/'+second.body.id+'/return','POST',{items:[{sale_item_id:receipt.items[0].id,qty:150}]},admin)).status,201);
 assert.equal((await db.prepare('SELECT points FROM customers WHERE id=1').get()).points,1);
 await call('/sales/'+second.body.id+'/return','POST',{items:[{sale_item_id:receipt.items[0].id,qty:150}]},admin);
 assert.equal((await db.prepare('SELECT points FROM customers WHERE id=1').get()).points,0);
 const loyalty=(await call('/loyalty','GET',undefined,admin)).body;assert.equal(loyalty.redemption_enabled,false);assert.equal(loyalty.events.length,3);
 const insights=(await call('/insights','GET',undefined,admin)).body;assert.equal(insights.products[0].days_since_receipt,null);assert.ok(insights.aging_limit.includes('not age'));
 }finally{await new Promise(r=>server.close(r));db.close();}
});
