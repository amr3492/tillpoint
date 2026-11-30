/** Purchasing records are internal only. No supplier is contacted and no payment is made. */
function registerPurchasing(app,db,{wrap,bad,requireRole}) {
 const admin=requireRole('admin');
 app.get('/api/stock/events',admin,wrap(async(req,res)=>res.json(await db.prepare(`SELECT e.*,p.name product,u.name actor FROM stock_events e JOIN products p ON p.id=e.product_id LEFT JOIN users u ON u.id=e.actor_id ${req.query.product_id ? 'WHERE e.product_id=?' : ''} ORDER BY e.id DESC LIMIT 200`).all(...(req.query.product_id?[Number(req.query.product_id)]:[])))));
 app.get('/api/suppliers',admin,wrap(async(req,res)=>res.json(await db.prepare('SELECT * FROM suppliers ORDER BY name').all())));
 app.post('/api/suppliers',admin,wrap(async(req,res)=>{
  const b=req.body || {}; if(typeof b.name!=='string' || !b.name.trim() || b.name.length>150) return bad(res,'Supplier name required (up to 150 characters)');
  const r=await db.prepare('INSERT INTO suppliers (name,phone,email,notes) VALUES (?,?,?,?)').run(b.name.trim(),String(b.phone||'').slice(0,80),String(b.email||'').slice(0,150),String(b.notes||'').slice(0,1000));
  res.status(201).json({id:Number(r.lastInsertRowid)});
 }));
 app.get('/api/purchases',admin,wrap(async(req,res)=>{
  const rows=await db.prepare('SELECT o.*,s.name supplier FROM purchases o JOIN suppliers s ON s.id=o.supplier_id ORDER BY o.id DESC LIMIT 100').all();
  for(const row of rows)row.items=await db.prepare('SELECT i.*,p.name product,p.sku FROM purchase_items i JOIN products p ON p.id=i.product_id WHERE purchase_id=?').all(row.id);
  res.json(rows);
 }));
 app.post('/api/purchases',admin,wrap(async(req,res)=>{
  const b=req.body||{}; if(!await db.prepare('SELECT id FROM suppliers WHERE id=?').get(Number(b.supplier_id)))return bad(res,'Choose a supplier');
  if(!Array.isArray(b.items)||!b.items.length||b.items.length>100)return bad(res,'Add 1 to 100 purchase lines');
  const seen=new Set();let total=0;
  for(const i of b.items){
   if(!Number.isSafeInteger(i.product_id)||seen.has(i.product_id)||!Number.isSafeInteger(i.qty)||i.qty<1||i.qty>1000000||!Number.isSafeInteger(i.unit_cost_cents)||i.unit_cost_cents<0||!Number.isSafeInteger(i.qty*i.unit_cost_cents))return bad(res,'Invalid purchase line or duplicate product');
   if(!await db.prepare('SELECT id FROM products WHERE id=? AND active=1').get(i.product_id))return bad(res,'Product not found');
   seen.add(i.product_id);total+=i.qty*i.unit_cost_cents;
  }
  if(!Number.isSafeInteger(total))return bad(res,'Purchase total is too large');
  const r=await db.prepare('INSERT INTO purchases (supplier_id,created_by,notes,total_cents) VALUES (?,?,?,?)').run(Number(b.supplier_id),req.user.id,String(b.notes||'').slice(0,1000),total);
  const id=Number(r.lastInsertRowid);
  for(const i of b.items)await db.prepare('INSERT INTO purchase_items (purchase_id,product_id,qty,unit_cost_cents) VALUES (?,?,?,?)').run(id,i.product_id,i.qty,i.unit_cost_cents);
  res.status(201).json({id,total_cents:total,status:'draft'});
 }));
 app.post('/api/purchases/:id/receive',admin,wrap(async(req,res)=>{
  const o=await db.prepare('SELECT * FROM purchases WHERE id=?').get(Number(req.params.id));
  if(!o)return bad(res,'Purchase not found',404);
  if(['received','cancelled'].includes(o.status))return bad(res,'This purchase is closed',409);
  const items=req.body?.items;if(!Array.isArray(items)||!items.length)return bad(res,'Choose quantities actually received');
  const seen=new Set();const lines=[];
  // Validate every line before any inventory mutation. The surrounding transaction rolls back errors.
  for(const i of items){const line=await db.prepare('SELECT * FROM purchase_items WHERE id=? AND purchase_id=?').get(Number(i.id),o.id);
   if(!line||seen.has(line.id)||!Number.isSafeInteger(i.qty)||i.qty<1||i.qty>line.qty-line.received_qty)return bad(res,'Invalid or excessive received quantity');
   seen.add(line.id);lines.push({...line,receive:i.qty});
  }
  const receipt=await db.prepare('INSERT INTO purchase_receipts (purchase_id,actor_id,note) VALUES (?,?,?)').run(o.id,req.user.id,String(req.body.note||'').slice(0,500));
  for(const line of lines){
   await db.prepare('UPDATE products SET stock=stock+?,cost_cents=? WHERE id=?').run(line.receive,line.unit_cost_cents,line.product_id);
   await db.prepare("UPDATE stock_events SET kind='purchase',reason=?,actor_id=?,reference=? WHERE id=(SELECT MAX(id) FROM stock_events WHERE product_id=?)").run('Goods received',req.user.id,`purchase:${o.id}/receipt:${receipt.lastInsertRowid}`,line.product_id);
   await db.prepare('UPDATE purchase_items SET received_qty=received_qty+? WHERE id=?').run(line.receive,line.id);
   await db.prepare('INSERT INTO purchase_receipt_items (receipt_id,purchase_item_id,qty) VALUES (?,?,?)').run(Number(receipt.lastInsertRowid),line.id,line.receive);
  }
  const pending=(await db.prepare('SELECT COUNT(*) c FROM purchase_items WHERE purchase_id=? AND received_qty<qty').get(o.id)).c;
  const status=pending?'partial':'received';await db.prepare('UPDATE purchases SET status=? WHERE id=?').run(status,o.id);
  res.json({ok:true,status});
 }));
 app.post('/api/purchases/:id/cancel',admin,wrap(async(req,res)=>{
  const o=await db.prepare('SELECT * FROM purchases WHERE id=?').get(Number(req.params.id));if(!o)return bad(res,'Not found',404);
  if(o.status!=='draft')return bad(res,'Only an unreceived draft can be cancelled',409);
  await db.prepare("UPDATE purchases SET status='cancelled' WHERE id=?").run(o.id);res.json({ok:true});
 }));
}
module.exports={registerPurchasing};
