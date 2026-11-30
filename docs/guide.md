# Operator guide

1. Set the required server environment variables. Open the app and use the deployment setup token to create the first administrator.
2. In Products, add your own catalogue or paste a CSV with headers. Prices are integer minor units (100 = one currency unit). Import updates matching SKUs.
3. Add cashier accounts in Team. Cashiers cannot view admin reports, change products, or open other cashiers' receipts.
4. Open a shift with counted starting cash. Search or scan a barcode at Register, add items, apply a coupon if needed and choose a payment method.
5. Cash records the physical money you received. Card and wallet are sandbox records only. Never enter a card number.
6. Checkout returns server-validated totals and change. Print the receipt through the browser, including in RTL mode.
7. Hold a bill when needed. Resume makes a copy, so delete the held bill after completion.
8. Offline mode uses the cached catalogue and stores cash drafts. Use the Online/Offline button to view and sync them. They are not final sales until accepted by the server. Conflicts remain for review.
9. Returns are handled by an administrator with an open shift. Select quantities from the original sale. Stock is returned and the refund is recorded, not transferred.
10. Cashiers close their own shift with a physical count. Administrators use Closeout to compare expected and counted cash, review cashier totals and export the selected day's report.
11. Export catalogue CSV or business-data JSON regularly. JSON excludes credentials. Store exports safely because they contain customer/business information.

Reports use UTC days. AI is optional advice over limited aggregate information, not a forecast or financial decision. Free hosts may take time to wake after inactivity.
