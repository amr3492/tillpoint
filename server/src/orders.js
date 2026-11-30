/** Fulfilment is separate from payment: changing a status never charges, refunds or restocks. */
function registerOrders(app,db,{wrap,bad,requireRole}) {
 const admin=requireRole('admin');
 app.get('/api/orders',admin,wrap(async(req,res)=>res.json(await db.prepare(`SELECT s.id,s.created_at,s.total_cents,s.fulfillment_status,s.fulfillment_note,u.name cashier,c.name customer FROM sales s JOIN users u ON u.id=s.user_id LEFT JOIN customers c ON c.id=s.customer_id ORDER BY s.id DESC LIMIT 100`).all())));
 app.get('/api/orders/:id/events',admin,wrap(async(req,res)=>res.json(await db.prepare('SELECT e.*,u.name actor FROM order_events e LEFT JOIN users u ON u.id=e.actor_id WHERE sale_id=? ORDER BY e.id DESC').all(Number(req.params.id)))));
 app.post('/api/orders/:id/status',admin,wrap(async(req,res)=>{
  const sale=await db.prepare('SELECT * FROM sales WHERE id=?').get(Number(req.params.id));if(!sale)return bad(res,'Sale not found',404);
  const transitions={new:['preparing','ready','collected','cancelled'],preparing:['ready','cancelled'],ready:['collected','cancelled'],collected:[],cancelled:[]};
  const {status,reason}=req.body||{};
  if(!transitions[sale.fulfillment_status]?.includes(status))return bad(res,'This status change is not allowed',409);
  if(typeof reason!=='string'||!reason.trim()||reason.length>300)return bad(res,'A reason or handover note is required (up to 300 characters)');
  await db.prepare('UPDATE sales SET fulfillment_status=?,fulfillment_note=? WHERE id=?').run(status,reason.trim(),sale.id);
  await db.prepare('INSERT INTO order_events(sale_id,actor_id,from_status,to_status,reason) VALUES(?,?,?,?,?)').run(sale.id,req.user.id,sale.fulfillment_status,status,reason.trim());
  res.json({ok:true,status,financial_effect:false});
 }));
}
module.exports={registerOrders};
