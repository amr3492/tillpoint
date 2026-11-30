/** db.js - asynchronous libSQL storage. Remote Turso survives deploys; local files support development.
 * AsyncLocalStorage keeps each request on one transaction. A queue prevents overlapping writes
 * in this process, while libSQL transactions serialize writes from separate server instances.
 */
const { createClient } = require('@libsql/client');
const { AsyncLocalStorage } = require('node:async_hooks');

/** Open storage and apply additive schema changes, without inserting sample users or business data. */
async function openDb(file) {
  const client = createClient({ url: file === ':memory:' ? 'file::memory:' : file ? `file:${file}` : process.env.TURSO_DATABASE_URL || 'file:tillpoint.db', authToken: process.env.TURSO_AUTH_TOKEN });
  await client.executeMultiple(`
    
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','cashier')));
    CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, name_ar TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY, sku TEXT UNIQUE NOT NULL, barcode TEXT UNIQUE, name TEXT NOT NULL, name_ar TEXT NOT NULL DEFAULT '',
      category_id INTEGER REFERENCES categories(id), price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
      cost_cents INTEGER NOT NULL DEFAULT 0, stock INTEGER NOT NULL DEFAULT 0, low_stock_at INTEGER NOT NULL DEFAULT 5,
      active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT UNIQUE, email TEXT, points INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS shifts (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      closed_at TEXT, opening_cash_cents INTEGER NOT NULL, counted_cash_cents INTEGER, expected_cash_cents INTEGER);
    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY, client_id TEXT UNIQUE, shift_id INTEGER REFERENCES shifts(id), user_id INTEGER NOT NULL REFERENCES users(id),
      customer_id INTEGER REFERENCES customers(id), subtotal_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL DEFAULT 0,
      tax_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL, coupon TEXT,
      status TEXT NOT NULL DEFAULT 'completed', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES products(id),
      name TEXT NOT NULL, qty INTEGER NOT NULL, unit_price_cents INTEGER NOT NULL, returned_qty INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      method TEXT NOT NULL CHECK (method IN ('cash','card','wallet')), amount_cents INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS returns (
      id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES sales(id), user_id INTEGER NOT NULL REFERENCES users(id),
      shift_id INTEGER REFERENCES shifts(id), cash_refund_cents INTEGER NOT NULL DEFAULT 0, refund_cents INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS held_bills (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), label TEXT NOT NULL, payload TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS coupons (code TEXT PRIMARY KEY, percent INTEGER NOT NULL CHECK (percent BETWEEN 1 AND 100), active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    -- Audit trail for every administrative change to a shift, so drawer history stays explainable.
    CREATE TABLE IF NOT EXISTS shift_events (
      id INTEGER PRIMARY KEY, shift_id INTEGER NOT NULL REFERENCES shifts(id), actor_id INTEGER NOT NULL REFERENCES users(id),
      action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    -- Team changes (added, renamed, role changed, disabled, password reset, deleted) are
    -- written down with who did it, so an owner can always explain an account later.
    CREATE TABLE IF NOT EXISTS team_events (
      id INTEGER PRIMARY KEY, actor_id INTEGER, target_id INTEGER, action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  `);
  // Additive upgrades for stores created before these columns existed. Each one is tried once and ignored if present.
  for (const statement of ['ALTER TABLE sales ADD COLUMN discount_type TEXT', 'ALTER TABLE sales ADD COLUMN discount_value REAL', 'ALTER TABLE sales ADD COLUMN discount_reason TEXT', 'ALTER TABLE sales ADD COLUMN discount_approved_by INTEGER', 'ALTER TABLE sales ADD COLUMN phone TEXT', 'ALTER TABLE sales ADD COLUMN receipt_token TEXT', 'ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1']) {
    try { await client.execute(statement); } catch { /* column already exists */ }
  }
  const context = new AsyncLocalStorage();
  let tail = Promise.resolve();
  /** Execute parameterized SQL using the transaction belonging to this request. */
  const execute = (sql, args) => (context.getStore() || client).execute({ sql, args });
  const db = {
    prepare(sql) {
      return {
        get: async (...args) => (await execute(sql,args)).rows[0],
        all: async (...args) => (await execute(sql,args)).rows,
        run: async (...args) => { const r = await execute(sql,args); return { lastInsertRowid:r.lastInsertRowid, changes:r.rowsAffected }; }
      };
    },
    /** Commit only after all work succeeds, and always close the transaction. */
    atomic(fn) {
      const work = tail.then(async () => {
        const transaction = await client.transaction('write');
        try { const value = await context.run(transaction,fn); await transaction.commit(); return value; }
        catch (error) { await transaction.rollback(); throw error; }
        finally { transaction.close(); }
      });
      tail = work.catch(() => {});
      return work;
    },
    close: () => client.close()
  };
  return db;
}
module.exports = { openDb };
