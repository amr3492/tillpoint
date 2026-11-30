/**
 * Excel (.xlsx) exports for the Tillpoint reports.
 *
 * Every report the store can see on screen can also be downloaded as a real Excel
 * workbook: formatted headers, currency number formats, a bold totals row, and
 * column headers in the language the operator is using (English or Arabic, with the
 * sheet laid out right to left in Arabic). Files are generated on the server from the
 * same queries the JSON endpoints use (see reports.js), so a download always matches
 * what the dashboard showed.
 *
 * Money is written as a number in major units (cents / 100) with a #,##0.00 format,
 * never as a pre-formatted string, so the reader can sum, sort and pivot the column.
 */
const { buildWorkbook } = require('./xlsx');
const { soldVsStock, dailySales, closeout, shiftLedger, dayParam, today } = require('./reports');

/** Column headers and sheet text in both interface languages. */
const TEXT = {
  en: {
    dailyTitle: 'Daily sales',
    soldTitle: 'Sold vs remaining',
    categoryTitle: 'By category',
    closeoutTitle: 'End-of-day review',
    drawerTitle: 'Drawer reconciliation',
    shiftsTitle: 'Shift ledger',
    day: 'Day',
    orders: 'Orders',
    revenue: 'Revenue',
    product: 'Product',
    sku: 'SKU / Barcode',
    category: 'Category',
    sold: 'Units sold',
    left: 'Stock left',
    valueLeft: 'Value left (cost)',
    cover: 'Days of cover',
    status: 'Stock status',
    statusColumn: 'Status',
    reorder: 'Reorder',
    ok: 'OK',
    noSales: 'No sales yet',
    uncategorised: 'Uncategorised',
    products: 'Products',
    cashier: 'Cashier',
    sales: 'Sales',
    gross: 'Gross sales',
    refunds: 'Refunds',
    net: 'Net after returns',
    shift: 'Shift',
    opened: 'Opened (UTC)',
    closed: 'Closed (UTC)',
    duration: 'Minutes',
    opening: 'Opening cash',
    cashSales: 'Cash sales',
    cashReturns: 'Cash returns',
    expected: 'Expected cash',
    counted: 'Counted cash',
    variance: 'Variance',
    open: 'Still open',
    closedStatus: 'Closed',
    total: 'Total',
    store: 'Store',
    range: 'Range',
    generated: 'Generated',
    fullDay: 'Full day',
    allTime: 'All recorded sales'
  },
  ar: {
    dailyTitle: 'المبيعات اليومية',
    soldTitle: 'المُباع مقابل المتبقي',
    categoryTitle: 'حسب الفئة',
    closeoutTitle: 'مراجعة نهاية اليوم',
    drawerTitle: 'مطابقة درج النقدية',
    shiftsTitle: 'سجل الورديات',
    day: 'اليوم',
    orders: 'عدد الفواتير',
    revenue: 'الإيرادات',
    product: 'المنتج',
    sku: 'الكود / الباركود',
    category: 'الفئة',
    sold: 'الكمية المباعة',
    left: 'المتبقي في المخزون',
    valueLeft: 'قيمة المتبقي بالتكلفة',
    cover: 'أيام التغطية',
    status: 'حالة المخزون',
    statusColumn: 'الحالة',
    reorder: 'يحتاج طلب',
    ok: 'جيد',
    noSales: 'لا مبيعات بعد',
    uncategorised: 'بدون فئة',
    products: 'عدد المنتجات',
    cashier: 'الكاشير',
    sales: 'الفواتير',
    gross: 'إجمالي المبيعات',
    refunds: 'المرتجعات',
    net: 'الصافي بعد المرتجعات',
    shift: 'الوردية',
    opened: 'بدأت (UTC)',
    closed: 'انتهت (UTC)',
    duration: 'المدة (دقيقة)',
    opening: 'النقدية الافتتاحية',
    cashSales: 'مبيعات نقدية',
    cashReturns: 'مرتجعات نقدية',
    expected: 'النقدية المتوقعة',
    counted: 'النقدية المعدودة',
    variance: 'الفرق',
    open: 'مفتوحة',
    closedStatus: 'مغلقة',
    total: 'الإجمالي',
    store: 'المتجر',
    range: 'الفترة',
    generated: 'تم الإنشاء',
    fullDay: 'يوم كامل',
    allTime: 'كل المبيعات المسجلة'
  }
};

/** Currency code from the store settings, used in column headers. */
async function currencyOf(db) {
  const row = await db.prepare("SELECT value FROM settings WHERE key='currency'").get();
  return (row && row.value) || 'EGP';
}

/** Cents to the major unit the spreadsheet stores. */
const units = cents => Math.round(Number(cents || 0)) / 100;

/** Human-readable generation stamp, always UTC because the database is UTC. */
const stamp = () => `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** Send a workbook buffer as a download. */
function send(res, buffer, filename) {
  res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('content-disposition', `attachment; filename="${filename}"`);
  res.setHeader('cache-control', 'no-store');
  res.send(buffer);
}

/**
 * Register the Excel export routes. All of them are admin-only, matching the reports
 * they export.
 */
function registerExcelRoutes(app, db, { wrap, bad, requireRole }) {
  const admin = requireRole('admin');
  const langOf = req => (String(req.query.lang || '').toLowerCase().startsWith('ar') ? 'ar' : 'en');
  const money = code => `${code}`;

  // GET /api/reports/daily.xlsx?from=&to=&lang=  — one row per trading day with orders and revenue.
  app.get('/api/reports/daily.xlsx', admin, wrap(async (req, res) => {
    const lang = langOf(req);
    const text = TEXT[lang];
    const currency = await currencyOf(db);
    const rows = await dailySales(db, { from: req.query.from, to: req.query.to, limit: 366 });
    const ordered = rows.slice().reverse(); // oldest first reads better in a spreadsheet
    const buffer = buildWorkbook([{
      name: text.dailyTitle,
      rightToLeft: lang === 'ar',
      title: `${text.dailyTitle} — ${text.store}`,
      subtitle: `${req.query.from || text.allTime}${req.query.to ? ` → ${req.query.to}` : ''} · ${text.generated} ${stamp()}`,
      columns: [
        { header: text.day, width: 16 },
        { header: text.orders, width: 12, integer: true },
        { header: `${text.revenue} (${money(currency)})`, width: 18, money: true },
        { header: lang === 'ar' ? 'الخصومات' : 'Discounts', width:18,money:true }
      ],
      rows: ordered.map(row => [row.day, row.orders, units(row.revenue), units(row.discounts)]),
      totals: [text.total, ordered.reduce((sum, row) => sum + row.orders, 0), units(ordered.reduce((sum, row) => sum + row.revenue, 0)), units(ordered.reduce((sum,row)=>sum+row.discounts,0))]
    }]);
    send(res, buffer, `tillpoint-daily-sales-${dayParam(req.query.to) || today()}.xlsx`);
  }));

  // GET /api/reports/sold-vs-stock.xlsx?from=&to=&lang=  — per product and per category.
  app.get('/api/reports/sold-vs-stock.xlsx', admin, wrap(async (req, res) => {
    const lang = langOf(req);
    const text = TEXT[lang];
    const currency = await currencyOf(db);
    const report = await soldVsStock(db, { from: req.query.from, to: req.query.to });
    const nameOf = product => (lang === 'ar' && product.name_ar ? product.name_ar : product.name);
    const categoryOf = product => (product.category ? product.category : text.uncategorised);
    const subtitle = `${report.from} → ${report.to} · ${report.days} ${lang === 'ar' ? 'يوم' : 'days'} · ${text.generated} ${stamp()}`;

    const productSheet = {
      name: text.soldTitle,
      rightToLeft: lang === 'ar',
      title: `${text.soldTitle} — ${text.store}`,
      subtitle,
      columns: [
        { header: text.product, width: 34 },
        { header: text.sku, width: 16 },
        { header: text.category, width: 18 },
        { header: text.sold, width: 12, integer: true },
        { header: `${text.revenue} (${money(currency)})`, width: 16, money: true },
        { header: text.left, width: 12, integer: true },
        { header: `${text.valueLeft} (${money(currency)})`, width: 18, money: true },
        { header: text.cover, width: 14 },
        { header: text.status, width: 14 }
      ],
      rows: report.products.map(product => [
        nameOf(product),
        product.sku,
        categoryOf(product),
        product.sold,
        units(product.revenue),
        product.stock,
        units(product.stock_value_cents),
        product.days_of_cover === null ? text.noSales : product.days_of_cover,
        product.low ? text.reorder : text.ok
      ]),
      totals: [text.total, '', '', report.totals.sold, units(report.totals.revenue), report.totals.stock, units(report.totals.stock_value_cents), '', '']
    };

    const categorySheet = {
      name: text.categoryTitle,
      rightToLeft: lang === 'ar',
      title: `${text.categoryTitle} — ${text.store}`,
      subtitle,
      columns: [
        { header: text.category, width: 24 },
        { header: text.products, width: 12, integer: true },
        { header: text.sold, width: 12, integer: true },
        { header: `${text.revenue} (${money(currency)})`, width: 16, money: true },
        { header: text.left, width: 12, integer: true },
        { header: `${text.valueLeft} (${money(currency)})`, width: 18, money: true }
      ],
      rows: report.categories.map(category => [
        category.category === 'Uncategorised' ? text.uncategorised : category.category,
        category.products,
        category.sold,
        units(category.revenue),
        category.stock,
        units(category.stock_value_cents)
      ]),
      totals: [text.total, report.products.length, report.totals.sold, units(report.totals.revenue), report.totals.stock, units(report.totals.stock_value_cents)]
    };

    send(res, buildWorkbook([productSheet, categorySheet]), `tillpoint-sold-vs-remaining-${report.from}-to-${report.to}.xlsx`);
  }));

  // GET /api/reports/closeout.xlsx?day=&lang=  — cashier totals and every drawer on that day.
  app.get('/api/reports/closeout.xlsx', admin, wrap(async (req, res) => {
    const lang = langOf(req);
    const text = TEXT[lang];
    const currency = await currencyOf(db);
    const report = await closeout(db, req.query.day);
    const subtitle = `${report.day} (UTC) · ${text.generated} ${stamp()}`;

    const cashierSheet = {
      name: text.cashier,
      rightToLeft: lang === 'ar',
      title: `${text.closeoutTitle} — ${text.store}`,
      subtitle,
      columns: [
        { header: text.cashier, width: 24 },
        { header: text.sales, width: 10, integer: true },
        { header: `${text.gross} (${money(currency)})`, width: 16, money: true },
        { header: `${text.refunds} (${money(currency)})`, width: 16, money: true },
        { header: `${text.net} (${money(currency)})`, width: 18, money: true }
      ],
      rows: report.cashiers.map(row => [row.name, row.sales, units(row.revenue), units(row.refunds), units(row.revenue - row.refunds)]),
      totals: [
        text.total,
        report.cashiers.reduce((sum, row) => sum + row.sales, 0),
        units(report.cashiers.reduce((sum, row) => sum + row.revenue, 0)),
        units(report.cashiers.reduce((sum, row) => sum + row.refunds, 0)),
        units(report.cashiers.reduce((sum, row) => sum + row.revenue - row.refunds, 0))
      ]
    };

    const drawerSheet = {
      name: text.drawerTitle,
      rightToLeft: lang === 'ar',
      title: `${text.drawerTitle} — ${text.store}`,
      subtitle,
      columns: [
        { header: text.shift, width: 10 },
        { header: text.cashier, width: 22 },
        { header: text.opened, width: 20 },
        { header: text.closed, width: 20 },
        { header: `${text.opening} (${money(currency)})`, width: 16, money: true },
        { header: `${text.cashSales} (${money(currency)})`, width: 16, money: true },
        { header: `${text.cashReturns} (${money(currency)})`, width: 16, money: true },
        { header: `${text.expected} (${money(currency)})`, width: 16, money: true },
        { header: `${text.counted} (${money(currency)})`, width: 16, money: true },
        { header: `${text.variance} (${money(currency)})`, width: 14, money: true },
        { header: text.statusColumn, width: 12 }
      ],
      rows: report.shifts.map(shift => {
        const expected = shift.expected_cash_cents ?? (shift.opening_cash_cents + shift.cash_sales - shift.cash_returns);
        return [
          `#${shift.id}`,
          shift.cashier,
          shift.opened_at,
          shift.closed_at || '',
          units(shift.opening_cash_cents),
          units(shift.cash_sales),
          units(shift.cash_returns),
          units(expected),
          shift.counted_cash_cents === null ? '' : units(shift.counted_cash_cents),
          shift.counted_cash_cents === null ? '' : units(shift.counted_cash_cents - expected),
          shift.closed_at ? text.closedStatus : text.open
        ];
      })
    };

    send(res, buildWorkbook([cashierSheet, drawerSheet]), `tillpoint-closeout-${report.day}.xlsx`);
  }));

  // GET /api/admin/shifts.xlsx?from=&to=&user_id=&lang=  — the shift ledger with reconciliation.
  app.get('/api/admin/shifts.xlsx', admin, wrap(async (req, res) => {
    const lang = langOf(req);
    const text = TEXT[lang];
    const currency = await currencyOf(db);
    const report = await shiftLedger(db, { from: req.query.from, to: req.query.to, userId: req.query.user_id });
    const range = [req.query.from, req.query.to].filter(Boolean).join(' → ') || (lang === 'ar' ? 'كل الورديات' : 'All shifts');
    const buffer = buildWorkbook([{
      name: text.shiftsTitle,
      rightToLeft: lang === 'ar',
      title: `${text.shiftsTitle} — ${text.store}`,
      subtitle: `${range} · ${text.generated} ${stamp()}`,
      columns: [
        { header: text.shift, width: 10 },
        { header: text.cashier, width: 22 },
        { header: text.opened, width: 20 },
        { header: text.closed, width: 20 },
        { header: text.duration, width: 12, integer: true },
        { header: `${text.opening} (${money(currency)})`, width: 16, money: true },
        { header: `${text.cashSales} (${money(currency)})`, width: 16, money: true },
        { header: `${text.cashReturns} (${money(currency)})`, width: 16, money: true },
        { header: `${text.expected} (${money(currency)})`, width: 16, money: true },
        { header: `${text.counted} (${money(currency)})`, width: 16, money: true },
        { header: `${text.variance} (${money(currency)})`, width: 14, money: true },
        { header: text.statusColumn, width: 12 }
      ],
      rows: report.shifts.map(shift => [
        `#${shift.id}`,
        shift.cashier,
        shift.opened_at,
        shift.closed_at || '',
        shift.duration_minutes === null ? '' : shift.duration_minutes,
        units(shift.opening_cash_cents),
        units(shift.cash_sales),
        units(shift.cash_returns),
        units(shift.expected_cash_cents),
        shift.counted_cash_cents === null ? '' : units(shift.counted_cash_cents),
        shift.variance_cents === null ? '' : units(shift.variance_cents),
        shift.closed_at ? text.closedStatus : text.open
      ]),
      totals: [
        text.total,
        '',
        '',
        '',
        report.shifts.reduce((sum, shift) => sum + (shift.duration_minutes || 0), 0),
        units(report.shifts.reduce((sum, shift) => sum + shift.opening_cash_cents, 0)),
        units(report.shifts.reduce((sum, shift) => sum + shift.cash_sales, 0)),
        units(report.shifts.reduce((sum, shift) => sum + shift.cash_returns, 0)),
        units(report.shifts.reduce((sum, shift) => sum + shift.expected_cash_cents, 0)),
        units(report.shifts.reduce((sum, shift) => sum + (shift.counted_cash_cents || 0), 0)),
        units(report.shifts.reduce((sum, shift) => sum + (shift.variance_cents || 0), 0)),
        ''
      ]
    }]);
    send(res, buffer, `tillpoint-shifts-${dayParam(req.query.from) || 'all'}-to-${dayParam(req.query.to) || today()}.xlsx`);
  }));
}

module.exports = { registerExcelRoutes };
