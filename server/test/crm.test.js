const test=require('node:test');const assert=require('node:assert/strict');const {openDb}=require('../src/db');const {createApp}=require('../src/app');const {seed}=require('./fixtures');
test('CRM shares customers, saves pipeline notes tasks, and leaves all external connectors disconnected',async()=>{
 const db=await openDb(':memory:');await seed(db);const server=createApp(db,{secret:'synthetic-crm-test'}).listen(0);await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}/api`;
 const call=async(p,m='GET',b,t)=>{const r=await fetch(base+p,{method:m,headers:{'content-type':'application/json',...(t?{authorization:`Bearer ${t}`}:{})},body:b===undefined?undefined:JSON.stringify(b)});return {status:r.status,body:await r.json()};};
 try{
 const admin=(await call('/auth/login','POST',{username:'admin',password:'admin123'})).body.token,cashier=(await call('/auth/login','POST',{username:'cashier',password:'cashier123'})).body.token;
 for(const p of ['/crm/contacts','/integrations','/pulse'])assert.equal((await call(p,'GET',undefined,cashier)).status,403);
 assert.equal((await call('/crm/contacts/1','PATCH',{stage:'other'},admin)).status,400);
 assert.equal((await call('/crm/contacts/1','PATCH',{stage:'qualified',tags:'wholesale, repeat'},admin)).status,200);
 assert.equal((await call('/crm/contacts/1/notes','POST',{body:'Synthetic private note'},cashier)).status,403);
 assert.equal((await call('/crm/contacts/1/notes','POST',{body:'Synthetic private note'},admin)).status,201);
 assert.equal((await call('/crm/contacts/1/tasks','POST',{title:'Call about stock',due_at:'2026-01-01'},admin)).status,201);
 const timeline=(await call('/crm/contacts/1/timeline','GET',undefined,admin)).body;assert.equal(timeline.notes[0].body,'Synthetic private note');assert.equal(timeline.tasks.length,1);
 assert.equal((await call('/crm/tasks/'+timeline.tasks[0].id,'PATCH',{done:true},admin)).status,200);
 const contacts=(await call('/crm/contacts','GET',undefined,admin)).body;assert.equal(contacts.find(c=>c.id===1).stage,'qualified');assert.equal(contacts.find(c=>c.id===1).open_tasks,0);
 const integrations=(await call('/integrations','GET',undefined,admin)).body;assert.ok(integrations.every(i=>['manual','disconnected'].includes(i.state)));
 const pulse=await call('/pulse','GET',undefined,admin);assert.equal(pulse.status,200);assert.equal(pulse.body.today.sales,0);assert.equal(pulse.body.timezone,'UTC');
 assert.equal((await call('/crm/contacts/999/notes','POST',{body:'x'},admin)).status,404);
 }finally{await new Promise(r=>server.close(r));db.close();}
});
