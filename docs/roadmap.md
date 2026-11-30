# Built and planned

## Built
- Separate cashier and administrator workspaces with server-enforced permissions.
- First-run setup, individual accounts, catalogue, inventory, customers and coupons.
- Transactional sales, idempotency, cash change, returns, held bills and shifts.
- End-of-day cashier totals, expected/count variance, daily sales and exports.
- Async libSQL persistence configuration and empty production database initialization.
- IndexedDB cached catalogue and manual offline cash-draft sync.
- English/Arabic interface, RTL receipt layout, responsive design and browser print.
- Optional server-side AI with a rule-based fallback.

## Before real commercial operations
- Independent security review, password recovery and session revocation.
- Immutable audit log, staff lifecycle controls and restore-tested scheduled backups.
- Jurisdiction-specific tax and fiscal receipt requirements.
- Line-level accounting exports, return loyalty adjustments and profit accounting.
- Multi-store tenancy, configurable day boundary and reporting timezone.

## Integrations requiring extra services or verification
- Real payment gateway with signed webhooks and refund settlement.
- Direct printer/drawer drivers and certified fiscal hardware.
- SMS notifications and verified messaging provider.

No claim is made that these planned integrations are already implemented. Card/wallet entries are explicitly sandboxed. A browser print dialog is not a direct hardware integration.

## Customer receipts and the CRM handoff (design note, not yet built)

### Customer data Tillpoint will hold
- `customers.phone` normalised to `+201XXXXXXXXX` at entry, `name`, `created_at`.
- Derived per customer: first purchase date, last purchase date, purchase count, lifetime total, average basket, loyalty points.
- Sales keep their own `phone` copy so a walk-in receipt is still traceable to a number without creating a contact.

### Connector contract (versioned)
- `GET /api/export/v1/customers` — paged JSON: `{version:"1", customers:[{external_id, phone, name, first_purchase_at, last_purchase_at, purchases, lifetime_cents, points}]}`.
- `GET /api/export/v1/sales?since=` — paged JSON of completed sales with line items and the customer phone.
- `POST /api/webhooks/v1/subscriptions` — an admin registers a URL and secret; Tillpoint then posts `customer.created` and `sale.completed` events signed with HMAC-SHA256 over the raw body, with retries and a delivery log.
- Pull and push are both offered so a CRM can start with a backfill and then follow live events.
- Everything above is a documented contract; none of it is live yet.

### The CRM module (inside Tillpoint, not a separate app)
Decided architecture: one platform, one login, one database, one UI, one shared customers table. The CRM is a module, not another product.

Modules in the finished platform: Sales, Inventory & Purchasing, Customers/CRM, Shifts, Reports, Integrations hub.

The Customers/CRM module adds contacts and leads on top of the existing customers table: timeline per contact (sales, notes, follow-ups), pipeline stages, tasks and follow-ups, notes and tags, segmentation by purchase history, and the versioned export/webhook contract below for anything outside the platform.

Import paths: CSV, Google Contacts and Gmail contacts through OAuth that Amr authorises himself, and a generic webhook/API intake with a small connector framework. The Integrations hub is where each connector lives, with its state shown plainly: connected, needs authorisation, or not available on a free tier.

Honest limits, stated in the UI and docs: CSV, Google APIs, webhooks and the internal Tillpoint connector work for free; WhatsApp Business, Instagram and Facebook messaging, and LinkedIn need paid or verified business APIs, so they ship as disabled adapters with a note, never as fake "connected" states. Credentials are collected only through vault links, never in chat.

Build order: WhatsApp receipt, stock movement ledger and purchasing, order lifecycle, barcode-first register, live admin pulse, then the CRM module, then the Integrations hub.

The connector contract above remains planned. Internal CRM functionality is now delivered below.

## Delivered: invoice discounts, receipt sharing and purchasing
- Fixed EGP or percentage invoice discounts, capped at subtotal before tax, with a saved reason.
- Cashier amount and percent limits in Settings. Exceeding either requires an active administrator's in-person approval for that checkout. Approval passwords are never stored.
- Receipt and discount report retain type, value, reason and approving administrator. Daily Excel includes discount totals.
- Optional Egyptian mobile capture and clearly manual WhatsApp receipt sharing. Public receipts mask the phone. Automatic Business API delivery remains disconnected.
- Internal supplier records and purchase drafts. Drafts do not contact suppliers or spend money.
- Partial and full goods receipts, over-receipt checks and dated receiving records. Unit cost follows the latest receipt, not FIFO or weighted-average accounting.
- Stock movement ledger begins with an activation baseline. Database triggers record later stock changes; sale, return, receipt and adjustment routes add provenance. Earlier history is not reconstructed.

## Delivered: fulfilment and scanner input
- Paid-sale fulfilment board: new, preparing, ready, collected, cancelled, with guarded transitions and a reason/audit trail.
- Immediate collection is the default; later-collection orders start as new. Historical sales remain collected.
- Fulfilment cancellation does not refund or restock. Staff must record the actual return separately.
- Barcode/SKU exact-match scanner input supports Enter to add one unit and F2 to focus. Unknown codes do not add a product; stock limits still apply. No global Enter-to-pay shortcut.


## Delivered: admin pulse and internal CRM
- Manual-refresh current snapshot of today, open shifts, active fulfilment, low stock and follow-ups due. No hidden polling and no fabricated streaming claim.
- Shared customer contacts, pipeline stages, comma-separated tags, private notes, internal follow-up tasks, purchase history and purchase-based segments.
- Follow-ups are an internal list, not automatic reminders or outbound messages. Customer sales totals are before refunds, not accounting profit.
- Integrations hub shows manual WhatsApp sharing and disconnected external adapters. Google OAuth imports, external webhooks, Meta messaging and LinkedIn connectors are not implemented or connected.

## Delivered: loyalty, stock insights, appearance and install guidance
- Integer loyalty earning and cumulative partial-return reversal for points recorded on new sales. Historical balances are not guessed. Redemption is disabled because no value or policy is configured.
- Stored-cost valuation, last recorded receipt/sale dates, 30-day demand and 14-day reorder suggestions. Receipt recency is not FIFO lot aging; baseline stock age is explicitly unknown.
- Device-local dark mode in Settings, installation guidance and the existing PWA shell. Browser install support varies. Service worker excludes APIs and public receipt pages from caching.

### Invoice-driven CRM
New checkout invoices match a normalized Egyptian phone to one contact or create a neutral Customer + last-four-digits contact. An explicitly selected customer links without a phone. Anonymous walk-ins stay anonymous. Conflicting numbers are refused for review, not silently merged. Purchases, totals and timeline read the linked sales directly; loyalty applies once per invoice. External connectors remain disconnected.
