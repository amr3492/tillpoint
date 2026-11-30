# Tillpoint

A retail workspace with separate cashier and administrator panels. React, Express, libSQL/Turso, IndexedDB and an optional server-side Groq integration.

## What works

- Individual username/password login with hashed passwords and expiring JWTs.
- Administrator setup protected by a deployment-only setup token. No live sample records or default passwords.
- Cashier panel: fast product search, keyboard barcode input, cart, coupons, cash/sandbox card and wallet entries, held bills, own shifts and receipts.
- Admin panel: catalogue, stock adjustment, customers, sales and returns, end-of-day cashier totals and drawer reconciliation, daily reports, team, coupons, settings and data exports.
- Server-side price, stock, payment, return and role checks. Sales use idempotency keys.
- English/Arabic interface and RTL receipts; browser printing.
- Offline cached catalogue and cash drafts in IndexedDB. A draft is not a completed sale. Manual sync checks the current shift, price and stock, leaving conflicts for review.
- Product CSV import/export and JSON business-data export. Passwords and tokens are excluded.
- Optional AI stock/operations check. Only aggregate counts and anonymous stock levels leave the server. Missing key, timeout and rate limits fall back to a rule-based answer.

## Run locally

Node 22 or later is required.

```sh
cd server && npm ci
# Set JWT_SECRET and SETUP_TOKEN using your own secure environment manager.
npm start
# In a second terminal:
cd client && npm ci && npm run dev
```

The API is on port 4000. Vite proxies `/api` to it. Without a remote URL, storage uses a local file. Never commit that file. The first-run screen needs the server's `SETUP_TOKEN` and creates the first administrator. Add real products yourself or import CSV.

## Deploy

Build: `npm --prefix server ci && npm --prefix client ci && npm --prefix client run build`

Start: `npm --prefix server start`

Production environment: `NODE_ENV=production`, `JWT_SECRET`, `SETUP_TOKEN`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`. Optional: `GROQ_API_KEY`. Secrets belong only in the hosting provider's environment editor. A remote Turso database, not a free host's local disk, is required for durable hosted data.

## Tests

`npm --prefix server test`

Fixtures live only under `server/test/`. They are not loaded by the server entry point. Browser checks use local-only products and accounts, not fabricated live store activity.

## How to edit

- `client/src/main.jsx`: routed screens and reusable UI. Start with the component matching the screen you want to change.
- `client/src/styles.css`: visual tokens, desktop layout, tablet/mobile breakpoints and print receipt rules.
- `client/src/i18n.js`: Arabic lookup dictionary. Keep English source phrases consistent.
- `client/src/api.js`: API transport, session state, IndexedDB cache and queue, downloads.
- `client/public/sw.js`: public-shell caching only. Never cache authenticated API responses here.
- `server/src/app.js`: authorization and core register routes. All prices are integer minor units.
- `server/src/extensions.js`: import/export, closeout report and optional AI.
- `server/src/db.js`: schema and asynchronous transaction wrapper. Keep reads and writes awaited.
- `server/src/payments.js`: isolated sandbox adapter. It does not move money.

Before changing checkout, run the tests and verify a sale, a return, an idempotent retry and a closed shift. Before changing layout, test 320, 390, 768, 1024, 1440 and 1920 px, including Arabic RTL.

## Honest limits

This is working software, not a certified commercial POS. Card/wallet payments and refunds are sandbox records, not real transfers. No direct receipt-printer, cash-drawer, SMS, fiscal invoice or tax-authority integration. Offline sync is manual, requires an active authenticated session, and uses current server prices. There is no multi-store separation, password recovery, immutable audit trail, or automated restore pipeline yet. Daily reports currently use UTC. A free hosting service may sleep and all providers have quotas. Review security, legal and tax requirements before use in a business.

See `docs/guide.md` and `docs/roadmap.md`.
