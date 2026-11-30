/** Operational stock/loyalty views, not an accounting profit statement. */
function registerInsights(app,db,{wrap,requireRole}) {
 const admin=requireRole('admin');
 app.get('/api/insights',admin,wrap(async(req,res)=>{
  res.json(await stockInsights(db));
 }));
 app.get('/api/loyalty',admin,wrap(async(req,res)=>res.json({redemption_enabled:false,note:'Earned points only. Redemption has no configured value and is not enabled.',customers:await db.prepare('SELECT id,name,phone,points FROM customers ORDER BY points DESC,name').all(),events:await db.prepare('SELECT e.*,c.name customer FROM loyalty_events e JOIN customers c ON c.id=e.customer_id ORDER BY e.id DESC LIMIT 100').all()})));
}
async function stockInsights(db) {
  const products=await db.prepare(`SELECT p.id,p.sku,p.name,p.stock,p.cost_cents,p.low_stock_at,
   (SELECT MAX(created_at) FROM stock_events e WHERE e.product_id=p.id AND e.kind='purchase') last_received_at,
   (SELECT MAX(s.created_at) FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE i.product_id=p.id) last_sold_at,
   (SELECT COALESCE(SUM(i.qty-i.returned_qty),0) FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE i.product_id=p.id AND s.created_at>=datetime('now','-30 days')) sold_30d
   FROM products p WHERE p.active=1 ORDER BY p.stock*p.cost_cents DESC`).all();
  return {as_of:new Date().toISOString(),valuation_method:'Current stock × latest stored unit cost. Not FIFO, weighted average, or accounting value.',aging_limit:'Days since last recorded purchase receipt, not age of units on hand. Baseline/import stock has unknown age.',products:products.map(p=>({...p,value_cents:p.stock*p.cost_cents,days_since_receipt:p.last_received_at?Math.max(0,Math.floor((Date.now()-Date.parse(p.last_received_at.replace(' ','T')+'Z'))/86400000)):null,suggested_reorder:Math.max(0,Math.ceil(Math.max(p.low_stock_at,p.sold_30d*14/30)-p.stock))}))};
}
module.exports={registerInsights,stockInsights};
