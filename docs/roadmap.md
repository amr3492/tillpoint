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
