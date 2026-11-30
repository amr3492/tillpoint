// Storage regression tests use private temporary files and synthetic fixtures only.
const test=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const path=require('node:path');
const {openDb}=require('../src/db');
const {createApp}=require('../src/app');

test('empty storage persists after close/reopen and atomic errors roll back',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'tillpoint-test-'));const file=path.join(dir,'store.db');let db=await openDb(file);
 assert.equal((await db.prepare('SELECT COUNT(*) c FROM users').get()).c,0);
 await db.atomic(()=>db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('store_name','Synthetic test store'));
 await assert.rejects(db.atomic(async()=>{await db.prepare('UPDATE settings SET value=? WHERE key=?').run('Should roll back','store_name');throw new Error('expected');}));
 assert.equal((await db.prepare('SELECT value FROM settings WHERE key=?').get('store_name')).value,'Synthetic test store');
 db.close();db=await openDb(file);assert.equal((await db.prepare('SELECT value FROM settings WHERE key=?').get('store_name')).value,'Synthetic test store');db.close();await rm(dir,{recursive:true,force:true});
});

test('setup token required, setup occurs only once, no catalogue fixtures loaded',async()=>{
 const db=await openDb(':memory:');const server=createApp(db,{secret:'test-signing',setupToken:'synthetic-setup-token'}).listen(0);await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
 const call=async(body)=>fetch(base+'/api/setup',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const body={username:'test-admin',name:'Test Admin',password:'synthetic-password',store_name:'Test store'};
 assert.equal((await call(body)).status,403);
 assert.equal((await call({...body,setup_token:'synthetic-setup-token'})).status,201);
 assert.equal((await call({...body,setup_token:'synthetic-setup-token'})).status,409);
 assert.equal((await db.prepare('SELECT COUNT(*) c FROM users').get()).c,1);
 assert.equal((await db.prepare('SELECT COUNT(*) c FROM products').get()).c,0);
 await new Promise(r=>server.close(r));db.close();
});

test('concurrent atomic stock updates cannot interleave inside this process',async()=>{
 const db=await openDb(':memory:');await db.prepare('INSERT INTO categories (name) VALUES (?)').run('Synthetic');
 await Promise.all(Array.from({length:12},(_,i)=>db.atomic(async()=>{const row=await db.prepare('SELECT name_ar FROM categories WHERE id=1').get();await new Promise(r=>setTimeout(r,2));await db.prepare('UPDATE categories SET name_ar=? WHERE id=1').run(row.name_ar+'x');})));
 assert.equal((await db.prepare('SELECT name_ar FROM categories WHERE id=1').get()).name_ar.length,12);db.close();
});
