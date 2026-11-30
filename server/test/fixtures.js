const bcrypt = require('bcryptjs');
async function seed(db) {
  if ((await db.prepare('SELECT COUNT(*) c FROM users').get()).c > 0) return;
  const addUser = db.prepare('INSERT INTO users (username,name,password_hash,role) VALUES (?,?,?,?)');
  await addUser.run('admin', 'Demo Admin', bcrypt.hashSync('admin123', 10), 'admin');
  await addUser.run('cashier', 'Demo Cashier', bcrypt.hashSync('cashier123', 10), 'cashier');
  const cat = db.prepare('INSERT INTO categories (name,name_ar) VALUES (?,?)');
  const cats = {};
  for (const [n, a] of [['Drinks', 'مشروبات'], ['Snacks', 'سناكس'], ['Bakery', 'مخبوزات'], ['Household', 'منزلية']]) cats[n] = Number((await cat.run(n, a)).lastInsertRowid);
  const prod = db.prepare('INSERT INTO products (sku,barcode,name,name_ar,category_id,price_cents,cost_cents,stock,low_stock_at) VALUES (?,?,?,?,?,?,?,?,?)');
  const items = [['DRK-001', '6001000000011', 'Mineral Water 500ml', 'مياه معدنية', 'Drinks', 50, 25, 120, 20], ['DRK-002', '6001000000028', 'Orange Juice 1L', 'عصير برتقال', 'Drinks', 220, 140, 40, 10], ['DRK-003', '6001000000035', 'Cola Can 330ml', 'مشروب غازي', 'Drinks', 90, 50, 80, 15], ['SNK-001', '6001000000042', 'Salted Chips', 'شيبسي', 'Snacks', 75, 40, 60, 10], ['SNK-002', '6001000000059', 'Chocolate Bar', 'شوكولاتة', 'Snacks', 120, 70, 8, 10], ['BKR-001', '6001000000066', 'Plain Croissant', 'كرواسون', 'Bakery', 110, 60, 25, 6], ['BKR-002', '6001000000073', 'Toast Bread', 'خبز توست', 'Bakery', 160, 100, 3, 5], ['HSE-001', '6001000000080', 'Dish Soap 500ml', 'سائل أطباق', 'Household', 300, 190, 30, 5], ['HSE-002', '6001000000097', 'Paper Towels', 'مناديل ورقية', 'Household', 250, 150, 22, 5]];
  for (const [sku, bc, n, a, c, p, co, s, l] of items) await prod.run(sku, bc, n, a, cats[c], p, co, s, l);
  const cust = db.prepare('INSERT INTO customers (name,phone,email) VALUES (?,?,?)');
  await cust.run('Walk-in Demo Customer', '0100000001', 'customer1@example.com');
  await cust.run('Sara Demo', '0100000002', 'sara@example.com');
  await db.prepare('INSERT INTO coupons (code,percent) VALUES (?,?)').run('WELCOME10', 10);
  await db.prepare('INSERT INTO coupons (code,percent) VALUES (?,?)').run('STAFF20', 20);
  const set = db.prepare('INSERT INTO settings (key,value) VALUES (?,?)');
  await set.run('store_name', 'Tillpoint Demo Store');
  await set.run('tax_percent', '14');
  await set.run('currency', 'EGP');
  await set.run('points_per_100', '1');
}
module.exports = {
  seed
};
