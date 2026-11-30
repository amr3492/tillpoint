/** Internal CRM only. No connector contacts another service or sends a message. */
function registerCrm(app,db,{wrap,bad,requireRole}) {
 const admin=requireRole('admin');
 app.get('/api/crm/contacts',admin,wrap(async(req,res)=>res.json(await db.prepare(`SELECT c.*,(SELECT COUNT(*) FROM sales s WHERE s.customer_id=c.id) purchases,(SELECT COALESCE(SUM(total_cents),0) FROM sales s WHERE s.customer_id=c.id) lifetime_cents,(SELECT MIN(created_at) FROM sales s WHERE s.customer_id=c.id) first_purchase,(SELECT MAX(created_at) FROM sales s WHERE s.customer_id=c.id) last_purchase,(SELECT COUNT(*) FROM crm_tasks t WHERE t.customer_id=c.id AND t.done=0) open_tasks FROM customers c ORDER BY c.name`).all())));
 app.patch('/api/crm/contacts/:id',admin,wrap(async(req,res)=>{
  const c=await db.prepare('SELECT * FROM customers WHERE id=?').get(Number(req.params.id));if(!c)return bad(res,'Contact not found',404);
  const b=req.body||{};const stage=b.stage??c.stage,tags=b.tags??c.tags;
  if(!['lead','qualified','customer','inactive'].includes(stage)||typeof tags!=='string'||tags.length>300)return bad(res,'Choose a pipeline stage and up to 300 characters of tags');
  await db.prepare('UPDATE customers SET stage=?,tags=? WHERE id=?').run(stage,tags,c.id);res.json({ok:true});
 }));
 app.get('/api/crm/contacts/:id/timeline',admin,wrap(async(req,res)=>{
  const id=Number(req.params.id);
  const notes=await db.prepare('SELECT n.*,u.name actor FROM crm_notes n LEFT JOIN users u ON u.id=n.actor_id WHERE customer_id=? ORDER BY n.id DESC').all(id);
  const tasks=await db.prepare('SELECT * FROM crm_tasks WHERE customer_id=? ORDER BY done,due_at,id DESC').all(id);
  const sales=await db.prepare('SELECT id,created_at,total_cents FROM sales WHERE customer_id=? ORDER BY id DESC LIMIT 100').all(id);
  res.json({notes,tasks,sales});
 }));
 app.post('/api/crm/contacts/:id/notes',admin,wrap(async(req,res)=>{
  const id=Number(req.params.id),body=req.body?.body;if(typeof body!=='string'||!body.trim()||body.length>2000)return bad(res,'Note must be 1 to 2000 characters');
  if(!await db.prepare('SELECT id FROM customers WHERE id=?').get(id))return bad(res,'Contact not found',404);
  const r=await db.prepare('INSERT INTO crm_notes(customer_id,actor_id,body) VALUES(?,?,?)').run(id,req.user.id,body.trim());res.status(201).json({id:Number(r.lastInsertRowid)});
 }));
 app.post('/api/crm/contacts/:id/tasks',admin,wrap(async(req,res)=>{
  const id=Number(req.params.id),b=req.body||{};
  if(typeof b.title!=='string'||!b.title.trim()||b.title.length>200||!/^\d{4}-\d{2}-\d{2}$/.test(b.due_at||'')||Number.isNaN(Date.parse(b.due_at)))return bad(res,'Add a task (up to 200 characters) and due date');
  if(!await db.prepare('SELECT id FROM customers WHERE id=?').get(id))return bad(res,'Contact not found',404);
  const r=await db.prepare('INSERT INTO crm_tasks(customer_id,actor_id,title,due_at) VALUES(?,?,?,?)').run(id,req.user.id,b.title.trim(),b.due_at);res.status(201).json({id:Number(r.lastInsertRowid)});
 }));
 app.patch('/api/crm/tasks/:id',admin,wrap(async(req,res)=>{
  if(typeof req.body?.done!=='boolean')return bad(res,'done must be true or false');
  const r=await db.prepare('UPDATE crm_tasks SET done=? WHERE id=?').run(req.body.done?1:0,Number(req.params.id));if(!r.changes)return bad(res,'Task not found',404);res.json({ok:true});
 }));
 app.get('/api/integrations',admin,wrap(async(req,res)=>res.json([
  {id:'whatsapp-manual',name:'WhatsApp receipt link',state:'manual',detail:'A prefilled message opens in WhatsApp. You review and press Send. No automatic delivery.'},
  {id:'whatsapp-business',name:'WhatsApp Business API',state:'disconnected',detail:'Requires separate authorization, verified business setup and provider terms. No credentials configured here.'},
  {id:'google',name:'Google Contacts / Gmail import',state:'disconnected',detail:'OAuth import is planned, not implemented. No Google account is connected to Tillpoint.'},
  {id:'meta',name:'Instagram / Facebook messaging',state:'disconnected',detail:'Requires official permissions and separate authorization. Adapter not implemented.'},
  {id:'linkedin',name:'LinkedIn',state:'disconnected',detail:'Official API access is restricted. No scraping or messaging connector is enabled.'},
  {id:'webhooks',name:'External webhooks',state:'disconnected',detail:'Delivery signing, retries and authorization are planned. No external destination is configured.'}
 ])));
 app.get('/api/pulse',admin,wrap(async(req,res)=>{
  const sales=await db.prepare("SELECT COUNT(*) sales,COALESCE(SUM(total_cents),0) revenue,COALESCE(SUM(discount_cents),0) discounts FROM sales WHERE date(created_at)=date('now')").get();
  const shifts=await db.prepare('SELECT s.id,u.name cashier,s.opened_at,s.opening_cash_cents FROM shifts s JOIN users u ON u.id=s.user_id WHERE s.closed_at IS NULL ORDER BY s.id').all();
  const low=await db.prepare('SELECT id,name,stock,low_stock_at FROM products WHERE active=1 AND stock<=low_stock_at ORDER BY stock LIMIT 20').all();
  const orders=await db.prepare("SELECT fulfillment_status status,COUNT(*) count FROM sales WHERE fulfillment_status IN ('new','preparing','ready') GROUP BY fulfillment_status").all();
  const tasks=await db.prepare("SELECT t.*,c.name customer FROM crm_tasks t JOIN customers c ON c.id=t.customer_id WHERE t.done=0 AND date(t.due_at)<=date('now') ORDER BY due_at LIMIT 20").all();
  res.json({as_of:new Date().toISOString(),timezone:'UTC',today:sales,shifts,low,orders,tasks});
 }));
}
module.exports={registerCrm};
