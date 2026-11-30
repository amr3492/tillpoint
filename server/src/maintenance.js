/** Selective cleanup, never a blanket reset. Preview and commit use the same snapshot. */
const crypto=require('node:crypto');
function registerMaintenance(app,db,{wrap,requireRole,bad}) {
 const ids=value=>Array.isArray(value)&&value.length>0&&value.length<=20&&value.every(n=>Number.isSafeInteger(n)&&n>0)?[...new Set(value)].sort((a,b)=>a-b):null;
 const plan=async body=>{
  const saleIds=ids(body.sale_ids),shiftIds=ids(body.shift_ids);
  if(!saleIds||!shiftIds) throw new Error('Choose 1 to 20 explicit sale IDs and shift IDs.');
  const marks=a=>a.map(()=>'?').join(',');
  const sales=await db.prepare(`SELECT * FROM sales WHERE id IN (${marks(saleIds)}) ORDER BY id`).all(...saleIds);
  const shifts=await db.prepare(`SELECT * FROM shifts WHERE id IN (${marks(shiftIds)}) ORDER BY id`).all(...shiftIds);
  if(sales.length!==saleIds.length||shifts.length!==shiftIds.length) throw new Error('A selected record no longer exists. Nothing changed.');
  if(shifts.some(s=>!s.closed_at)) throw new Error('Selected shifts must be closed.');
  const linked=await db.prepare(`SELECT id FROM sales WHERE shift_id IN (${marks(shiftIds)})`).all(...shiftIds);
  if(linked.some(s=>!saleIds.includes(s.id))||sales.some(s=>!shiftIds.includes(s.shift_id))) throw new Error('The selection would leave other sales attached. Nothing changed.');
  const returns=await db.prepare(`SELECT id FROM returns WHERE sale_id IN (${marks(saleIds)}) OR shift_id IN (${marks(shiftIds)})`).all(...saleIds,...shiftIds);
  if(returns.length||sales.some(s=>s.points_earned||s.points_reversed||s.customer_id)) throw new Error('Returns or customer-linked sales need separate reconciliation. Nothing changed.');
  const items=await db.prepare(`SELECT * FROM sale_items WHERE sale_id IN (${marks(saleIds)}) ORDER BY id`).all(...saleIds);
  if(items.some(i=>i.returned_qty)) throw new Error('Returned items need separate reconciliation.');
  const payments=await db.prepare(`SELECT * FROM payments WHERE sale_id IN (${marks(saleIds)}) ORDER BY id`).all(...saleIds);
  const events=await db.prepare(`SELECT * FROM order_events WHERE sale_id IN (${marks(saleIds)}) ORDER BY id`).all(...saleIds);
  const shiftEvents=await db.prepare(`SELECT * FROM shift_events WHERE shift_id IN (${marks(shiftIds)}) ORDER BY id`).all(...shiftIds);
  const stock=[];
  for(const id of [...new Set(items.map(i=>i.product_id))]) {
   const p=await db.prepare('SELECT id,name,stock FROM products WHERE id=?').get(id);
   if(!p) throw new Error('A product no longer exists.');
   const restore=items.filter(i=>i.product_id===id).reduce((n,i)=>n+i.qty,0);
   stock.push({...p,restore,after:p.stock+restore});
  }
  const snapshot={sales,shifts,items,payments,events,shiftEvents,stock};
  const fingerprint=crypto.createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  return {...snapshot,fingerprint,total_cents:sales.reduce((n,s)=>n+s.total_cents,0),units:stock.reduce((n,p)=>n+p.restore,0)};
 };
 app.post('/api/admin/cleanup/preview',requireRole('admin'),wrap(async(req,res)=>{
  try {res.json(await plan(req.body));}catch(e){bad(res,e.message,409);}
 }));
 app.post('/api/admin/cleanup/commit',requireRole('admin'),wrap(async(req,res)=>{
  let p;try {p=await plan(req.body);}catch(e){return bad(res,e.message,409);}
  const reason=String(req.body.reason||'').trim();
  if(req.body.confirm!=='REMOVE SELECTED RECORDS'||!reason||req.body.fingerprint!==p.fingerprint) return bad(res,'Preview changed, confirmation missing, or reason missing. Preview again.',409);
  // A backup is taken by the operator immediately before this action. The original rows
  // are also preserved inside the private maintenance audit, without credentials.
  for(const product of p.stock) {
   await db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(product.restore,product.id);
   await db.prepare("UPDATE stock_events SET kind='cleanup_restore',actor_id=?,reason=? WHERE id=(SELECT MAX(id) FROM stock_events WHERE product_id=?)").run(req.user.id,reason,product.id);
  }
  for(const s of p.sales) {
   await db.prepare('DELETE FROM order_events WHERE sale_id=?').run(s.id);
   await db.prepare('DELETE FROM payments WHERE sale_id=?').run(s.id);
   await db.prepare('DELETE FROM sale_items WHERE sale_id=?').run(s.id);
   await db.prepare('DELETE FROM sales WHERE id=?').run(s.id);
  }
  for(const s of p.shifts) {
   await db.prepare('DELETE FROM shift_events WHERE shift_id=?').run(s.id);
   await db.prepare('DELETE FROM shifts WHERE id=?').run(s.id);
  }
  await db.prepare('INSERT INTO maintenance_events(actor_id,reason,detail) VALUES(?,?,?)').run(req.user.id,reason,JSON.stringify(p));
  res.json({removed_sale_ids:p.sales.map(s=>s.id),removed_shift_ids:p.shifts.map(s=>s.id),restored_units:p.units,removed_total_cents:p.total_cents,stock:p.stock});
 }));
}
module.exports={registerMaintenance};
