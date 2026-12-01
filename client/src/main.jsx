import React, { useState, useEffect, createContext, useContext } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, NavLink, useLocation, useNavigate, Link } from 'react-router-dom';
import { LayoutDashboard, ScanLine, Package, Boxes, Users, ReceiptText, PauseCircle, Wallet, BarChart3, Settings, ShieldCheck, Plus, Search, ArrowUpRight, ArrowDownRight, ChevronRight, Check, Trash2, Printer, RefreshCw, LogOut, Globe, Menu, X, Wifi, WifiOff, ShoppingBag, Sparkles, Download, Upload, Tag, Store, ChevronDown, ArrowRight, Minus, CheckCircle2, AlertCircle } from 'lucide-react';
import { api, apiDownload, currentSession, setSession, cache, cached, queued, enqueue, removeQueued, clearDevice, download } from './api';
import './styles.css';
import { tr, arabic } from './i18n';

/**
 * Download a report as a real Excel workbook. Reports are built on the server (see
 * server/src/excel.js) so the file carries the same numbers the screen shows; the
 * operator is told when a download fails instead of the button doing nothing.
 */
async function saveExcel(path, fallbackName, notify) {
  try {
    await apiDownload(path, fallbackName);
  } catch (error) {
    if (typeof notify === 'function') notify(error.message, 'error');
    else console.error(error);
  }
}

const Context = createContext();
const useApp = () => useContext(Context);
const labels = {
  Overview: 'نظرة عامة',
  Register: 'نقطة البيع',
  Products: 'المنتجات',
  Inventory: 'المخزون',
  Customers: 'العملاء',
  Sales: 'المبيعات',
  'Held bills': 'الفواتير المعلقة',
  Shifts: 'الورديات',
  Reports: 'التقارير',
  Team: 'الفريق',
  Settings: 'الإعدادات',
  Search: 'بحث',
  'Add product': 'إضافة منتج',
  'Save changes': 'حفظ التغييرات',
  'New customer': 'عميل جديد',
  'All products': 'كل المنتجات',
  'No records yet': 'لا توجد بيانات بعد',
  'Open shift': 'بدء وردية',
  'Close shift': 'إغلاق الوردية',
  Name: 'الاسم',
  Phone: 'الهاتف',
  Email: 'البريد',
  Cancel: 'إلغاء',
  Save: 'حفظ',
  Price: 'السعر',
  Stock: 'المخزون',
  SKU: 'رمز المنتج',
  Barcode: 'الباركود',
  'Low stock': 'مخزون منخفض',
  'Store name': 'اسم المتجر',
  Currency: 'العملة',
  Subtotal: 'المجموع',
  Discount: 'الخصم',
  Tax: 'الضريبة',
  Total: 'الإجمالي',
  Cash: 'نقدي',
  Card: 'بطاقة',
  Wallet: 'محفظة',
  Checkout: 'إتمام البيع',
  'Current sale': 'الفاتورة الحالية',
  'Add customer': 'إضافة عميل',
  'Clear cart': 'إفراغ السلة',
  Quantity: 'الكمية',
  Returns: 'المرتجعات',
  'Print receipt': 'طباعة الإيصال',
  'Sign out': 'تسجيل الخروج',
  'Store workspace': 'مساحة عمل المتجر'
};
const navigation = [['Overview', '/', LayoutDashboard], ['Live pulse', '/pulse', BarChart3], ['Register', '/register', ScanLine], ['Products', '/products', Package], ['Inventory', '/inventory', Boxes], ['Purchasing', '/purchasing', ShoppingBag], ['Customers', '/customers', Users], ['CRM', '/crm', Users], ['Sales', '/sales', ReceiptText], ['Orders', '/orders', ShoppingBag], ['Held bills', '/held', PauseCircle], ['Shifts', '/shifts', Wallet], ['Shift control', '/shift-control', ShieldCheck], ['Closeout', '/closeout', ShieldCheck], ['Reports', '/reports', BarChart3], ['Stock insights', '/insights', Boxes], ['Loyalty', '/loyalty', Tag], ['Team', '/team', ShieldCheck], ['Settings', '/settings', Settings], ['Integrations', '/integrations', Globe]];
function Button({
  children,
  variant = '',
  className = '',
  ...props
}) {
  return <button type="button" className={`btn ${variant} ${className}`} {...props}>{children}</button>;
}
function Empty({
  icon: Icon = Package,
  title = 'No records yet',
  detail = 'Your store data will appear here as you work.',
  action
}) {
  const {
    t
  } = useApp();
  return <div className="empty"><span><Icon size={30} /></span><h3>{t(title)}</h3><p>{detail}</p>{action}</div>;
}
function Modal({
  title,
  children,
  onClose
}) {
  const {
    t
  } = useApp();
  return <div className="modal-backdrop" onClick={onClose}><section role="dialog" aria-modal="true" aria-label={title} className="modal" onClick={e => e.stopPropagation()}><header><h2>{t(title)}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}><X /></button></header>{children}</section></div>;
}
function Field({
  label,
  children,
  ...props
}) {
  const {
    t
  } = useApp();
  return <label className="field"><span>{t(label)}</span>{children || <input {...props} />}</label>;
}
function Form({
  onSubmit,
  children,
  submit = 'Save',
  busy = false
}) {
  const {
    t,
    notify
  } = useApp();
  return <form onSubmit={async e => {
    e.preventDefault();
    try {
      await onSubmit(Object.fromEntries(new FormData(e.currentTarget)));
    } catch (error) {
      notify(error.message, 'error');
    }
  }}>{children}<div className="form-footer"><Button disabled={busy} type="submit">{busy ? 'Saving…' : t(submit)}<Check size={16} /></Button></div></form>;
}
function Header({
  eyebrow = 'WORKSPACE',
  title,
  description,
  children
}) {
  const {
    t
  } = useApp();
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{t(title)}</h1><p>{description}</p></div><div className="heading-actions">{children}</div></div>;
}
function Card({
  title,
  subtitle,
  action,
  children,
  className = ''
}) {
  const {
    t
  } = useApp();
  return <section className={`card ${className}`}><div className="card-heading"><div><h2>{t(title)}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>{children}</section>;
}
function SearchBox({
  value,
  onChange,
  placeholder = 'Search'
}) {
  const {
    t
  } = useApp();
  return <div className="search"><Search size={17} /><input aria-label={placeholder} placeholder={t(placeholder)} value={value} onChange={e => onChange(e.target.value)} />{value && <button aria-label="Clear search" onClick={() => onChange('')}><X size={15} /></button>}</div>;
}
function Badge({
  children,
  tone = ''
}) {
  return <span className={`badge ${tone}`}>{children}</span>;
}
function useLoad(loader, deps = []) {
  const [data, setData] = useState(null),
    [error, setError] = useState(''),
    [tick, setTick] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    Promise.resolve().then(loader).then(value => {
      if (active) setData(value);
    }).catch(e => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, [...deps, tick]);
  return [data, () => setTick(x => x + 1), error];
}
function LoadError({
  error
}) {
  return error ? <div className="notice error"><AlertCircle size={18} />{error}</div> : null;
}

/** Login and deployment-token-protected setup are the only unauthenticated screens. */
function Access({
  onLogin
}) {
  const [setup, setSetup] = useState(null),
    [busy, setBusy] = useState(false);
  const {
    notify
  } = useApp();
  useEffect(() => {
    api('/setup').then(setSetup).catch(e => notify(e.message, 'error'));
  }, []);
  return <main className="access"><section className="access-story"><Link to="/" className="brand"><span className="brand-icon"><ScanLine /></span>tillpoint<span className="brand-dot">.</span></Link><div><Badge tone="inverse">{tr("A CLEARER WAY TO RUN RETAIL")}</Badge><h1>{tr("Good business.")}<br />{tr("One sale at a time.")}</h1><p>{tr("A thoughtful workspace for your counter, your stock, and the people who keep it all moving.")}</p><div className="access-visual"><div><ScanLine /><span>{tr("Your counter,")}<br /><strong>{tr("connected.")}</strong></span></div><div className="visual-line" /><div><Package /><span>{tr("Stock & sales")}<br /><strong>{tr("In one place")}</strong></span></div></div></div><small>{tr("Built for independent stores. Made to feel simple.")}</small></section><section className="access-form"><div className="access-form-inner"><div className="eyebrow">{tr("YOUR STORE STARTS HERE")}</div><h2>{setup?.required ? 'Make it yours.' : 'Welcome back.'}</h2><p>{setup?.required ? 'Create your first administrator and connect your store.' : 'Sign in to your store workspace.'}</p>{setup === null ? <div className="skeleton" /> : <Form busy={busy} submit={setup.required ? 'Create store' : 'Sign in'} onSubmit={async body => {
          setBusy(true);
          try {
            if (setup.required) {
              await api('/setup', 'POST', body);
              setSetup({
                required: false
              });
              notify('Store created. Sign in with your new account.');
            } else {
              const result = await api('/auth/login', 'POST', body);
              setSession(result);
              onLogin(result);
            }
          } finally {
            setBusy(false);
          }
        }}>{setup.required && <><Field label={tr("Deployment setup token")} name="setup_token" type="password" required autoComplete="off" /><p className="hint">{tr("Use SETUP_TOKEN from your server environment. This protects the first administrator account.")}</p><Field label={tr("Store name")} name="store_name" required /><Field label={tr("Your full name")} name="name" required /></>}<Field label={tr("Username")} name="username" required autoComplete="username" minLength={3} /><Field label={tr("Password")} name="password" type="password" required minLength={setup.required ? 10 : 1} autoComplete={setup.required ? 'new-password' : 'current-password'} /></Form>}<div className="access-security"><ShieldCheck size={18} />{tr("Your data stays in your store. No shared accounts.")}</div></div></section></main>;
}
function Overview() {
  const {
    money,
    t,
    user
  } = useApp();
  const [data, reload, error] = useLoad(() => api('/reports/summary'));
  const [insight, setInsight] = useState(null),
    [thinking, setThinking] = useState(false);
  const [recent] = useLoad(() => api('/sales?limit=5'));
  return <><Header title={tr("Overview")} description={tr("A little clarity for your working day.")}><span className="date-pill">{new Date().toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric'
        })}</span><Link className="btn" to="/register"><ScanLine size={17} />{tr("Open register")}</Link></Header><LoadError error={error} /><div className="welcome-banner"><div><Badge tone="inverse">{tr("YOUR STORE, AT A GLANCE")}</Badge><h2>{tr("Keep the day moving.")}</h2><p>{tr("Every sale, every shelf, every customer. All in one place.")}</p><Link to="/inventory">{tr("Check your inventory")}<ArrowRight size={16} /></Link></div><div className="counter-art" aria-hidden="true"><div className="art-screen"><ScanLine size={45} /><span>TILLPOINT</span><i /><i /></div><div className="art-base" /><div className="art-package"><Package size={42} /></div><span className="art-spark">✳</span></div></div><div className="stat-grid">{[["Today's revenue", money(data?.today.revenue || 0), Wallet, 'Recorded sales, before refunds'], ['Sales today', data?.today.sales || 0, ReceiptText, 'Completed transactions'], ['Refunds today', money(data?.today.refunds_cents || 0), ArrowDownRight, 'Recorded returns'], ['Low-stock items', data?.low.length || 0, Boxes, 'Products needing attention']].map(([name, value, Icon, detail], i) => <div className="stat" key={name}><div><span>{name}</span><Icon size={18} /></div><strong>{data ? value : '—'}</strong><small><span className={`stat-dot dot-${i}`} />{detail}</small></div>)}</div><div className="dashboard-grid"><Card title={tr("Recent sales")} subtitle={tr("The latest activity at your counter")} action={<Link className="text-link" to="/sales">{tr("View all")}<ArrowUpRight size={15} /></Link>}>{recent?.length ? <div className="table-wrap"><table><thead><tr><th>{tr("Sale")}</th><th>{tr("Customer")}</th><th>{tr("Total")}</th><th>{tr("Status")}</th></tr></thead><tbody>{recent.map(s => <tr key={s.id}><td><Link to={`/sales?receipt=${s.id}`}>#{String(s.id).padStart(4, '0')}</Link></td><td>{s.customer || 'Walk-in customer'}</td><td className="strong">{money(s.total_cents)}</td><td><Badge>{tr("Completed")}</Badge></td></tr>)}</tbody></table></div> : <Empty icon={ReceiptText} title={tr("Your first sale starts here")} detail={tr("Open a shift, add your products, and make your first sale.")} action={<Link to="/register" className="btn secondary">{tr("Go to register")}<ArrowRight size={15} /></Link>} />}</Card><Card title={tr("Stock watch")} subtitle={tr("A heads-up for your shelves")} action={<span className="mini-icon"><Boxes size={18} /></span>}>{data?.low.length ? <div className="stock-watch">{data.low.slice(0, 4).map(p => <Link to="/inventory" key={p.id}><div className="product-avatar"><Package size={20} /></div><div><strong>{p.name}</strong><small>{tr("Reorder at")}{p.low_stock_at}</small></div><Badge tone="amber">{p.stock}{tr("left")}</Badge></Link>)}</div> : <Empty icon={CheckCircle2} title={tr("All clear for now")} detail={tr("Low-stock alerts appear here when a product reaches its reorder point.")} />}</Card></div><div className="bottom-grid"><Card title={tr("Quick paths")} subtitle={tr("Less searching. More getting things done.")}><div className="quick-paths">{[['Add a product', 'Build your catalogue', Package, '/products'], ['Meet your customers', 'Keep the connection', Users, '/customers'], ['Balance your drawer', 'Open or close a shift', Wallet, '/shifts']].map(([name, detail, Icon, url]) => <Link to={url} key={url}><span><Icon size={21} /></span><div><strong>{name}</strong><small>{detail}</small></div><ChevronRight size={17} /></Link>)}</div></Card><div className="insight-card"><span className="insight-icon"><Sparkles size={20} /></span><div className="eyebrow">{tr("A FRESH PERSPECTIVE")}</div><h3>{tr("A second pair of eyes.")}</h3><p>{insight?.text || 'Get a short stock and operations check, using only your store’s aggregate numbers.'}</p>{user.role === 'admin' && <Button variant="secondary" disabled={thinking} onClick={async () => {
          setThinking(true);
          try {
            setInsight(await api('/ai/insights'));
          } finally {
            setThinking(false);
          }
        }}>{thinking ? 'Checking…' : 'Review my store'}<ArrowUpRight size={15} /></Button>}{insight && <small>{insight.source === 'ai' ? 'AI suggestion. Verify before acting.' : 'Rule-based check. Optional AI is unavailable.'}</small>}</div></div></>;
}
const blankProduct = {
  sku: '',
  barcode: '',
  name: '',
  name_ar: '',
  price_cents: 0,
  cost_cents: 0,
  stock: 0,
  low_stock_at: 5,
  category_id: ''
};
function ProductForm({
  value = blankProduct,
  onSave
}) {
  return <Form onSubmit={body => onSave({
    ...body,
    category_id: body.category_id ? Number(body.category_id) : null,
    ...Object.fromEntries(['price_cents', 'cost_cents', 'stock', 'low_stock_at'].map(k => [k, Number(body[k])]))
  })}><div className="form-grid"><Field label={tr("Name")} name="name" defaultValue={value.name} required /><Field label={tr("Arabic name")} name="name_ar" defaultValue={value.name_ar} /><Field label={tr("SKU")} name="sku" defaultValue={value.sku} required /><Field label={tr("Barcode")} name="barcode" defaultValue={value.barcode || ''} /><Field label={tr("Price (minor units)")} name="price_cents" type="number" min="0" step="1" defaultValue={value.price_cents} required /><Field label={tr("Cost (minor units)")} name="cost_cents" type="number" min="0" step="1" defaultValue={value.cost_cents} /><Field label={tr("Stock")} name="stock" type="number" min="0" step="1" defaultValue={value.stock} /><Field label={tr("Reorder point")} name="low_stock_at" type="number" min="0" step="1" defaultValue={value.low_stock_at} /></div><p className="hint">{tr("100 minor units = 1 currency unit. Barcode scanners work as keyboard input.")}</p></Form>;
}
function Products() {
  const {
    money,
    notify,
    t,
    user
  } = useApp();
  const [rows, reload, error] = useLoad(() => api('/products'));
  const [query, setQuery] = useState(''),
    [edit, setEdit] = useState(null),
    [importing, setImporting] = useState(false);
  const filtered = rows?.filter(p => `${p.name} ${p.name_ar} ${p.sku} ${p.barcode}`.toLowerCase().includes(query.toLowerCase())) || [];
  return <><Header title={tr("Products")} description={tr("A well-kept catalogue makes every sale easier.")}>{user.role === 'admin' && <><Button variant="secondary" onClick={() => setImporting(true)}><Upload size={16} />{tr("Import CSV")}</Button><Button onClick={() => setEdit(blankProduct)}><Plus size={17} />{t('Add product')}</Button></>}</Header><LoadError error={error} /><div className="catalog-summary"><div><Package /><strong>{rows?.length || 0}</strong><span>{tr("Active products")}</span></div><div><Boxes /><strong>{rows?.reduce((s, p) => s + p.stock, 0) || 0}</strong><span>{tr("Units on hand")}</span></div><div><Tag /><strong>{money(rows?.reduce((s, p) => s + p.price_cents * p.stock, 0) || 0)}</strong><span>{tr("Retail stock value")}</span></div></div><Card title={tr("All products")} subtitle={tr("Your catalogue, ready for the counter")} action={<Badge tone="neutral">{filtered.length}{tr("products")}</Badge>}><div className="toolbar"><SearchBox value={query} onChange={setQuery} placeholder={tr("Search by product, SKU or barcode")} />{user.role === 'admin' && <Button variant="ghost" onClick={async () => {
          const data = await api('/export/products');
          const safe = v => `"${String(v ?? '').replace(/"/g, '""').replace(/^[=+@-]/, "'$&")}"`;
          download('tillpoint-products.csv', [data.columns.join(','), ...data.rows.map(r => data.columns.map(c => safe(r[c])).join(','))].join('\n'), 'text/csv');
        }}><Download size={16} />{tr("Export")}</Button>}</div>{filtered.length ? <div className="table-wrap"><table><thead><tr><th>{tr("Product")}</th><th>{tr("SKU / Barcode")}</th><th>{tr("Price")}</th><th>{tr("Cost")}</th><th>{tr("Stock")}</th><th /></tr></thead><tbody>{filtered.map(p => <tr key={p.id}><td><div className="product-cell"><span className="product-avatar"><Package size={19} /></span><div><strong>{p.name}</strong><small dir="rtl">{p.name_ar}</small></div></div></td><td>{p.sku}<small className="block muted">{p.barcode || 'No barcode'}</small></td><td className="strong">{money(p.price_cents)}</td><td>{money(p.cost_cents)}</td><td><Badge tone={p.stock <= p.low_stock_at ? 'amber' : ''}>{p.stock}{tr("units")}</Badge></td><td>{user.role === 'admin' && <Button variant="ghost" onClick={() => setEdit(p)}>{tr("Edit")}<ChevronRight size={14} /></Button>}</td></tr>)}</tbody></table></div> : <Empty title={query ? 'No matching products' : 'Build your first shelf'} detail={query ? 'Try a different name, SKU, or barcode.' : 'Add your own products or import a CSV. Nothing is pre-filled.'} action={!query && user.role === 'admin' && <Button variant="secondary" onClick={() => setEdit(blankProduct)}><Plus size={16} />{tr("Add product")}</Button>} />}</Card>{edit && <Modal title={edit.id ? 'Edit product' : 'Add product'} onClose={() => setEdit(null)}><ProductForm value={edit} onSave={async body => {
        await api(edit.id ? `/products/${edit.id}` : '/products', edit.id ? 'PATCH' : 'POST', body);
        setEdit(null);
        reload();
        notify('Product saved');
      }} />{edit.id && <Button variant="danger" onClick={async () => {
        if (confirm('Archive this product? Past sales remain unchanged.')) {
          await api(`/products/${edit.id}`, 'DELETE');
          setEdit(null);
          reload();
          notify('Product archived');
        }
      }}><Trash2 size={16} />{tr("Archive product")}</Button>}</Modal>}{importing && <Modal title={tr("Import products")} onClose={() => setImporting(false)}><p className="hint">{tr("CSV headers: sku, barcode, name, name_ar, price_cents, cost_cents, stock, low_stock_at. Existing SKUs are updated. Up to 500 rows per import. Prices use minor units.")}</p><Form submit={tr("Import CSV")} onSubmit={async body => {
        const r = await api('/import/products', 'POST', body);
        setImporting(false);
        reload();
        notify(`${r.imported} products imported`);
      }}><Field label={tr("CSV content")}><textarea name="csv" rows="9" required placeholder={tr("sku,name,price_cents,stock,low_stock_at")} /></Field></Form></Modal>}</>;
}

/** Internal procurement desk. Drafts never contact a supplier or spend money. */
/** Paid-sale fulfilment board. Cancellation here never changes financial or stock records. */
/** Refresh is explicit: no hidden polling against a signed-in account. */
function Insights() {
 const {money,notify,lang}=useApp();const [data,,error]=useLoad(()=>api('/insights'));
 return <><Header title="Stock insights" description="Stock at stored cost, recent demand and cautious reorder suggestions."><Button variant="secondary" onClick={()=>saveExcel(`/reports/stock-insights.xlsx?lang=${lang}`,'tillpoint-stock-insights.xlsx',notify)}><Download size={16}/>Excel (.xlsx)</Button></Header><LoadError error={error}/><div className="notice">{data?.valuation_method} {data?.aging_limit} Reorder suggestions target roughly 14 days at the last 30 days' rate, without supplier lead times. Review before ordering.</div><div className="stat-grid three"><div className="stat"><span>Stock value at stored cost</span><strong>{data?money(data.products.reduce((s,p)=>s+p.value_cents,0)):'…'}</strong></div><div className="stat"><span>Products with no net sales in 30 days</span><strong>{data?.products.filter(p=>!p.sold_30d).length??'…'}</strong></div><div className="stat"><span>Products with reorder suggestion</span><strong>{data?.products.filter(p=>p.suggested_reorder>0).length??'…'}</strong></div></div><Card title="Valuation and receipt recency" subtitle="Receipt recency is not the age of remaining units"><div className="table-wrap"><table><thead><tr><th>Product</th><th>Stock</th><th>Value</th><th>Net sold / 30d</th><th>Last sale</th><th>Days since receipt</th><th>Suggested units</th></tr></thead><tbody>{data?.products.map(p=><tr key={p.id}><td>{p.name}<small className="block muted">{p.sku}</small></td><td>{p.stock}</td><td>{money(p.value_cents)}</td><td>{p.sold_30d}</td><td>{p.last_sold_at||'Not recorded'}</td><td>{p.days_since_receipt??'Unknown baseline'}</td><td>{p.suggested_reorder}</td></tr>)}</tbody></table></div></Card></>;
}
function Loyalty() {
 const [data,,error]=useLoad(()=>api('/loyalty'));
 return <><Header title="Loyalty" description="Earned points and return reversals, with a transaction trail."/><LoadError error={error}/><div className="notice">{data?.note} Earning rate is in Settings. New returns reverse only points recorded against that sale. Historical point balances are preserved, not reconstructed.</div><Card title="Customer points">{data?.customers.length?<div className="table-wrap"><table><thead><tr><th>Customer</th><th>Phone</th><th>Points</th></tr></thead><tbody>{data.customers.map(c=><tr key={c.id}><td>{c.name}</td><td>{c.phone}</td><td>{c.points}</td></tr>)}</tbody></table></div>:<p className="body-copy">No customers yet.</p>}</Card><Card title="Points ledger">{data?.events.length?data.events.map(e=><div className="list-row" key={e.id}><strong>{e.customer}</strong><span>{e.delta>0?'+':''}{e.delta}</span><span>Sale #{e.sale_id} · {e.reason}</span><small>{e.created_at}</small></div>):<p className="body-copy">No points events recorded.</p>}</Card></>;
}
function AppPreferences() {
 const [dark,setDark]=useState(localStorage.getItem('tillpoint-theme')==='dark');const [install,setInstall]=useState(null);
 useEffect(()=>{document.documentElement.dataset.theme=dark?'dark':'light';localStorage.setItem('tillpoint-theme',dark?'dark':'light');},[dark]);
 useEffect(()=>{const h=e=>{e.preventDefault();setInstall(e);};window.addEventListener('beforeinstallprompt',h);return()=>window.removeEventListener('beforeinstallprompt',h);},[]);
 return <Card title="This device" subtitle="Appearance and app installation"><Button variant="secondary" onClick={()=>setDark(v=>!v)}>{dark?'Use light mode':'Use dark mode'}</Button><p className="body-copy" style={{marginTop:16}}>Install Tillpoint from your browser menu. On iPhone: Share, then Add to Home Screen. On supported desktop or Android browsers, use Install below when available.</p><Button variant="secondary" disabled={!install} onClick={async()=>{if(install){await install.prompt();setInstall(null);}}}>Install app</Button><p className="hint">Installation does not turn drafts into completed sales. Offline cash drafts still need manual sync and server acceptance.</p></Card>;
}

function Pulse() {
 const {money}=useApp();const [data,reload,error]=useLoad(()=>api('/pulse'));
 return <><Header title="Live pulse" description="Current store snapshot. Refresh when you need an update."><Button onClick={reload}><RefreshCw size={16}/>Refresh snapshot</Button></Header><LoadError error={error}/><p className="hint">{data?`As of ${data.as_of} · day boundary UTC. Manual refresh, not a live stream.`:'Loading snapshot…'}</p><div className="stat-grid three"><div className="stat"><span>Today's sales</span><strong>{data?.today.sales??'…'}</strong></div><div className="stat"><span>Today's revenue</span><strong>{data?money(data.today.revenue):'…'}</strong></div><div className="stat"><span>Today's discounts</span><strong>{data?money(data.today.discounts):'…'}</strong></div></div><div className="settings-grid"><Card title="Open shifts">{data?.shifts.length?data.shifts.map(s=><div className="list-row" key={s.id}><strong>{s.cashier}</strong><span>#{s.id} · {s.opened_at}</span></div>):<p className="body-copy">No open shifts.</p>}</Card><Card title="Active fulfilment">{data?.orders.length?data.orders.map(o=><div className="list-row" key={o.status}><span>{o.status}</span><Badge>{o.count}</Badge></div>):<p className="body-copy">No active orders.</p>}</Card><Card title="Low-stock watch">{data?.low.length?data.low.map(p=><div className="list-row" key={p.id}><strong>{p.name}</strong><Badge tone="amber">{p.stock} left</Badge></div>):<p className="body-copy">No low-stock alerts.</p>}</Card><Card title="Follow-ups due (UTC)">{data?.tasks.length?data.tasks.map(t=><div className="list-row" key={t.id}><div><strong>{t.title}</strong><small className="block">{t.customer} · {t.due_at}</small></div></div>):<p className="body-copy">No follow-ups due.</p>}</Card></div></>;
}

function Integrations() {
 const [rows,,error]=useLoad(()=>api('/integrations'));
 return <><Header title="Integrations" description="Real connection states. Nothing connects or sends automatically."/><LoadError error={error}/><div className="notice">No external account is connected to Tillpoint. Each future connector requires separate authorization. Credentials never belong in contact notes.</div><Card title="Export API keys" action={<Badge tone="neutral">read-only</Badge>}><p className="body-copy">Another app pulls customers, sales, stock and purchases with a key created here. Keys are read-only, shown once when created, and can be revoked at any time.</p><a href="/keys">Open the export API keys page</a></Card><div className="team-grid">{rows?.map(r=><Card key={r.id} title={r.name} action={<Badge tone={r.state==='manual'?'amber':'neutral'}>{r.state}</Badge>}><p className="body-copy">{r.detail}</p><Button variant="secondary" disabled>{r.state==='manual'?'Available on saved receipts':'Not connected'}</Button></Card>)}</div></>;
}

/** Shared customers power contacts, pipeline, notes, purchase history and follow-ups. */
function Crm() {
 const {money,notify}=useApp();const [rows,reload,error]=useLoad(()=>api('/crm/contacts'));
 const [query,setQuery]=useState(''),[stage,setStage]=useState('all'),[segment,setSegment]=useState('all'),[contact,setContact]=useState(null),[timeline,setTimeline]=useState(null),[add,setAdd]=useState(false);
 const open=async c=>{setContact(c);try{setTimeline(await api(`/crm/contacts/${c.id}/timeline`));}catch(e){notify(e.message,'error');}};
 const refresh=async()=>{reload();if(contact)setTimeline(await api(`/crm/contacts/${contact.id}/timeline`));};
 const visible=rows?.filter(c=>(stage==='all'||c.stage===stage)&&(segment==='all'||(segment==='repeat'?c.purchases>=2:segment==='never'?c.purchases===0:c.open_tasks>0))&&`${c.name} ${c.phone} ${c.email} ${c.tags}`.toLowerCase().includes(query.toLowerCase()))||[];
 return <><Header title="Customers / CRM" description="One contact book with a pipeline, notes, follow-ups and purchase history."><Button onClick={()=>setAdd(true)}>Add contact / lead</Button></Header><LoadError error={error}/><Card title="Contact pipeline" subtitle="All information remains inside this store"><div className="toolbar"><SearchBox value={query} onChange={setQuery} placeholder="Search contacts or tags"/><select aria-label="Pipeline stage" value={stage} onChange={e=>setStage(e.target.value)}><option value="all">All stages</option>{['lead','qualified','customer','inactive'].map(s=><option key={s} value={s}>{s}</option>)}</select><select aria-label="Purchase segment" value={segment} onChange={e=>setSegment(e.target.value)}><option value="all">All contacts</option><option value="repeat">Repeat buyers (2+ sales)</option><option value="never">No purchases</option><option value="tasks">With open follow-ups</option></select></div>{visible.length?<div className="table-wrap"><table><thead><tr><th>Contact</th><th>Stage / tags</th><th>Purchases</th><th>Lifetime sales</th><th>Last purchase</th><th>Follow-ups</th><th/></tr></thead><tbody>{visible.map(c=><tr key={c.id}><td><strong>{c.name}</strong><small className="block muted">{c.phone||c.email||'No contact details'}</small></td><td><Badge>{c.stage}</Badge><small className="block">{c.tags}</small></td><td>{c.purchases}</td><td>{money(c.lifetime_cents)}</td><td>{c.last_purchase||'None'}</td><td>{c.open_tasks}</td><td><Button variant="secondary" onClick={()=>{setTimeline(null);open(c);}}>Open contact</Button></td></tr>)}</tbody></table></div>:<p className="body-copy">No contacts match this view.</p>}</Card>
 {add&&<Modal title="Add contact / lead" onClose={()=>setAdd(false)}><Form onSubmit={async body=>{const r=await api('/customers','POST',{name:body.name,phone:body.phone,email:body.email});await api(`/crm/contacts/${r.id}`,'PATCH',{stage:body.stage,tags:body.tags||''});setAdd(false);reload();notify('Contact saved');}}><Field label="Name" name="name" required/><Field label="Phone" name="phone"/><Field label="Email" name="email" type="email"/><Field label="Stage"><select name="stage"><option value="lead">Lead</option><option value="qualified">Qualified</option><option value="customer">Customer</option><option value="inactive">Inactive</option></select></Field><Field label="Tags (comma-separated)" name="tags" maxLength="300"/></Form></Modal>}
 {contact&&<Modal title={contact.name} onClose={()=>{setContact(null);setTimeline(null);}}><p className="body-copy">{contact.phone} {contact.email}</p><p className="hint">First purchase: {contact.first_purchase||'None'} · Lifetime sales: {money(contact.lifetime_cents)}. Sales totals are before returns, not profit.</p><Form submit="Save stage / tags" onSubmit={async body=>{await api(`/crm/contacts/${contact.id}`,'PATCH',body);reload();notify('Contact updated');}}><Field label="Stage"><select name="stage" defaultValue={contact.stage}>{['lead','qualified','customer','inactive'].map(s=><option key={s}>{s}</option>)}</select></Field><Field label="Tags" name="tags" defaultValue={contact.tags} maxLength="300"/></Form><hr/><h3>Notes</h3>{timeline?.notes.map(n=><div className="list-row" key={n.id}><div><p>{n.body}</p><small>{n.actor} · {n.created_at}</small></div></div>)}<Form submit="Add note" onSubmit={async body=>{await api(`/crm/contacts/${contact.id}/notes`,'POST',body);await refresh();notify('Note saved');}}><Field label="Private store note"><textarea name="body" required maxLength="2000" rows="3"/></Field></Form><hr/><h3>Follow-ups</h3><p className="hint">Internal task list only. No reminder or message is sent automatically. Due dates use UTC.</p>{timeline?.tasks.map(task=><div className="list-row" key={task.id}><div><strong>{task.title}</strong><small className="block">Due {task.due_at} · {task.done?'Done':'Open'}</small></div><Button variant="ghost" onClick={async()=>{await api(`/crm/tasks/${task.id}`,'PATCH',{done:!task.done});await refresh();}}>{task.done?'Reopen':'Mark done'}</Button></div>)}<Form submit="Add follow-up" onSubmit={async body=>{await api(`/crm/contacts/${contact.id}/tasks`,'POST',body);await refresh();notify('Follow-up saved');}}><Field label="Task" name="title" required maxLength="200"/><Field label="Due date (UTC)" name="due_at" type="date" required/></Form><hr/><h3>Purchase timeline</h3>{timeline?.sales.length?timeline.sales.map(s=><div className="list-row" key={s.id}><span>Sale #{s.id} · {s.created_at}</span><strong>{money(s.total_cents)}</strong></div>):<p className="hint">No recorded purchases.</p>}</Modal>}</>;
}

function Orders() {
 const {money,notify}=useApp();
 const [rows,reload,error]=useLoad(()=>api('/orders'));
 const [filter,setFilter]=useState('active'),[change,setChange]=useState(null),[events,setEvents]=useState(null);
 const transitions={new:['preparing','ready','collected','cancelled'],preparing:['ready','cancelled'],ready:['collected','cancelled'],collected:[],cancelled:[]};
 return <><Header title="Orders" description="Track preparation, ready-to-collect and handover after checkout."/><div className="notice">These orders are already paid sales. Changing fulfilment does not charge, refund or change stock. For a cancelled sale, record the actual return separately in Sales. Existing sales start as collected.</div><LoadError error={error}/><Card title="Fulfilment board" subtitle="Latest 100 sales"><Field label="Show"><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="active">Active orders</option><option value="all">All orders</option>{Object.keys(transitions).map(k=><option key={k} value={k}>{k}</option>)}</select></Field>{rows?.filter(o=>filter==='all'||(filter==='active'?!['collected','cancelled'].includes(o.fulfillment_status):o.fulfillment_status===filter)).map(o=><div className="list-row" key={o.id}><div><strong>#{o.id} · {o.customer||'Walk-in'}</strong><small className="block muted">{o.created_at} · {o.cashier}</small><small>{o.fulfillment_note}</small></div><strong>{money(o.total_cents)}</strong><Badge>{o.fulfillment_status}</Badge><div className="row-actions">{transitions[o.fulfillment_status]?.length>0&&<Button variant="secondary" onClick={()=>setChange(o)}>Update status</Button>}<Button variant="ghost" onClick={async()=>{try{setEvents({id:o.id,rows:await api(`/orders/${o.id}/events`)});}catch(e){notify(e.message,'error');}}}>History</Button></div></div>)}{rows&&!rows.some(o=>filter==='all'||(filter==='active'?!['collected','cancelled'].includes(o.fulfillment_status):o.fulfillment_status===filter))&&<p className="body-copy">No orders in this view.</p>}</Card>{change&&<Modal title={`Order #${change.id}`} onClose={()=>setChange(null)}><Form onSubmit={async body=>{await api(`/orders/${change.id}/status`,'POST',body);setChange(null);reload();notify('Fulfilment status updated. No financial change.');}}><Field label="Next status"><select name="status">{transitions[change.fulfillment_status].map(k=><option key={k} value={k}>{k}</option>)}</select></Field><Field label="Reason / handover note" name="reason" required maxLength="300"/></Form></Modal>}{events&&<Modal title={`Order #${events.id} history`} onClose={()=>setEvents(null)}>{events.rows.length?events.rows.map(e=><div className="list-row" key={e.id}><div><strong>{e.from_status||'Checkout'} → {e.to_status}</strong><small className="block">{e.reason}</small><small className="block muted">{e.created_at} · {e.actor||'System'}</small></div></div>):<p className="body-copy">No status changes recorded. This sale predates fulfilment tracking.</p>}</Modal>}</>;
}

function Purchasing() {
 const {money,notify}=useApp();
 const [data,reload,error]=useLoad(async()=>({suppliers:await api('/suppliers'),orders:await api('/purchases'),products:await api('/products')}));
 const [supplier,setSupplier]=useState(false),[draft,setDraft]=useState(false),[receiving,setReceiving]=useState(null);
 const [lines,setLines]=useState([{product_id:'',qty:1,unit_cost:''}]);
 return <><Header title="Purchasing" description="Record suppliers, purchase drafts and goods actually received."><Button variant="secondary" onClick={()=>setSupplier(true)}>Add supplier</Button><Button onClick={()=>{setLines([{product_id:'',qty:1,unit_cost:''}]);setDraft(true);}}>New purchase draft</Button></Header><LoadError error={error}/><div className="notice">Internal records only. No supplier is contacted and no payment is made. Unit costs use the most recently received purchase price, not an accounting valuation.</div><Card title="Purchase orders" subtitle="Draft, partial receipts and completed deliveries">{data?.orders.length ? <div className="table-wrap"><table><thead><tr><th>Purchase</th><th>Supplier</th><th>Status</th><th>Value</th><th>Received / ordered</th><th/></tr></thead><tbody>{data.orders.map(o=><tr key={o.id}><td>#{o.id}<small className="block muted">{o.created_at}</small></td><td>{o.supplier}</td><td><Badge>{o.status}</Badge></td><td>{money(o.total_cents)}</td><td>{o.items.map(i=><small className="block" key={i.id}>{i.product}: {i.received_qty}/{i.qty}</small>)}</td><td>{['draft','partial'].includes(o.status)&&<Button variant="secondary" onClick={()=>setReceiving(o)}>Receive goods</Button>}{o.status==='draft'&&<Button variant="ghost" onClick={async()=>{if(window.confirm('Cancel this unreceived draft?'))try{await api(`/purchases/${o.id}/cancel`,'POST',{});reload();}catch(e){notify(e.message,'error');}}}>Cancel</Button>}</td></tr>)}</tbody></table></div>:<p className="body-copy">No purchase drafts yet. Add a supplier, then create a draft.</p>}</Card><Card title="Suppliers">{data?.suppliers.map(s=><div className="list-row" key={s.id}><strong>{s.name}</strong><span>{s.phone}</span><span>{s.email}</span></div>)}</Card>
 {supplier&&<Modal title="Add supplier" onClose={()=>setSupplier(false)}><Form onSubmit={async body=>{await api('/suppliers','POST',body);setSupplier(false);reload();notify('Supplier saved');}}><Field label="Supplier name" name="name" required maxLength="150"/><Field label="Phone" name="phone"/><Field label="Email" name="email" type="email"/><Field label="Notes" name="notes"/></Form></Modal>}
 {draft&&<Modal title="New internal purchase draft" onClose={()=>setDraft(false)}><Form onSubmit={async body=>{await api('/purchases','POST',{supplier_id:Number(body.supplier_id),notes:body.notes,items:lines.map(l=>({product_id:Number(l.product_id),qty:Number(l.qty),unit_cost_cents:Math.round(Number(l.unit_cost)*100)}))});setDraft(false);reload();notify('Purchase draft saved. No order sent.');}}><Field label="Supplier"><select name="supplier_id" required defaultValue=""><option value="" disabled>Choose supplier</option>{data.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>{lines.map((l,index)=><div className="card" key={index}><Field label="Product"><select required value={l.product_id} onChange={e=>setLines(old=>old.map((v,i)=>i===index?{...v,product_id:e.target.value}:v))}><option value="">Choose product</option>{data.products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><div className="form-grid"><Field label="Units ordered"><input required type="number" min="1" step="1" value={l.qty} onChange={e=>setLines(old=>old.map((v,i)=>i===index?{...v,qty:e.target.value}:v))}/></Field><Field label="Unit cost (EGP)"><input required type="number" min="0" step="0.01" value={l.unit_cost} onChange={e=>setLines(old=>old.map((v,i)=>i===index?{...v,unit_cost:e.target.value}:v))}/></Field></div>{lines.length>1&&<Button variant="ghost" onClick={()=>setLines(old=>old.filter((_,i)=>i!==index))}>Remove line</Button>}</div>)}<Button variant="secondary" onClick={()=>setLines(old=>[...old,{product_id:'',qty:1,unit_cost:''}])}>Add line</Button><Field label="Notes" name="notes"/><p className="body-copy">Draft value: {money(lines.reduce((sum,l)=>sum+Math.round(Number(l.unit_cost)*100)*Number(l.qty),0))}</p></Form></Modal>}
 {receiving&&<Modal title={`Receive purchase #${receiving.id}`} onClose={()=>setReceiving(null)}><p className="hint">Enter only quantities physically received today. Leave missing items at zero. Receiving updates stock and records a dated receipt.</p><Form submit="Record goods received" onSubmit={async body=>{const items=receiving.items.map(i=>({id:i.id,qty:Number(body[`qty_${i.id}`]||0)})).filter(i=>i.qty>0);await api(`/purchases/${receiving.id}/receive`,'POST',{items,note:body.note});setReceiving(null);reload();notify('Goods received and stock updated');}}>{receiving.items.filter(i=>i.received_qty<i.qty).map(i=><Field key={i.id} label={`${i.product} (${i.qty-i.received_qty} remaining)`} name={`qty_${i.id}`} type="number" min="0" max={i.qty-i.received_qty} step="1" defaultValue="0"/>)}<Field label="Delivery note / reference" name="note"/></Form></Modal>}</>;
}

/** Stock ledger begins at activation, retaining balance and provenance for every later change. */
function StockLedger() {
 const [rows,,error]=useLoad(()=>api('/stock/events'));
 return <Card title="Stock movement ledger" subtitle="Latest 200 movements. Baselines are opening balances, not reconstructed history."><LoadError error={error}/>{rows?.length?<div className="table-wrap"><table><thead><tr><th>When (UTC)</th><th>Product</th><th>Change</th><th>Balance</th><th>Kind</th><th>Reference / reason</th><th>By</th></tr></thead><tbody>{rows.map(e=><tr key={e.id}><td>{e.created_at}</td><td>{e.product}</td><td>{e.delta>0?'+':''}{e.delta}</td><td>{e.balance}</td><td>{e.kind}</td><td>{e.reference} {e.reason}</td><td>{e.actor||'System / catalogue'}</td></tr>)}</tbody></table></div>:<p className="hint">No stock movements yet.</p>}</Card>;
}

function Inventory() {
  const {
    money,
    notify,
    user
  } = useApp();
  const [rows, reload, error] = useLoad(() => api('/products'));
  const [query, setQuery] = useState(''),
    [low, setLow] = useState(false),
    [adjust, setAdjust] = useState(null);
  const visible = rows?.filter(p => (!low || p.stock <= p.low_stock_at) && p.name.toLowerCase().includes(query.toLowerCase())) || [];
  return <><Header title={tr("Inventory")} description={tr("Know what’s on the shelf before it’s off the shelf.")} /><LoadError error={error} /><div className="stat-grid three">{[['Units in stock', rows?.reduce((s, p) => s + p.stock, 0) || 0], ['At or below reorder point', rows?.filter(p => p.stock <= p.low_stock_at).length || 0], ['Stock at cost', money(rows?.reduce((s, p) => s + p.stock * p.cost_cents, 0) || 0)]].map(([n, v]) => <div className="stat" key={n}><span>{n}</span><strong>{v}</strong><small>{tr("Current catalogue")}</small></div>)}</div><Card title={tr("Stock levels")} subtitle={tr("Adjust deliveries, damage, and physical counts")}><div className="toolbar"><SearchBox value={query} onChange={setQuery} placeholder={tr("Search products")} /><Button variant={low ? '' : 'secondary'} onClick={() => setLow(!low)}><Boxes size={16} />{low ? 'Showing low stock' : 'Low stock only'}</Button></div>{visible.length ? <div className="table-wrap"><table><thead><tr><th>{tr("Product")}</th><th>{tr("On hand")}</th><th>{tr("Reorder at")}</th><th>{tr("Status")}</th><th /></tr></thead><tbody>{visible.map(p => <tr key={p.id}><td><strong>{p.name}</strong><small className="block muted">{p.sku}</small></td><td><strong>{p.stock}</strong></td><td>{p.low_stock_at}</td><td><Badge tone={p.stock === 0 ? 'red' : p.stock <= p.low_stock_at ? 'amber' : ''}>{p.stock === 0 ? 'Out of stock' : p.stock <= p.low_stock_at ? 'Low stock' : 'In stock'}</Badge></td><td>{user.role === 'admin' && <Button variant="secondary" onClick={() => setAdjust(p)}>{tr("Adjust stock")}</Button>}</td></tr>)}</tbody></table></div> : <Empty icon={Boxes} title={tr("No products to display")} detail={tr("Add products to begin tracking stock, or change your filter.")} />}</Card>{adjust && <Modal title={tr("Adjust stock")} onClose={() => setAdjust(null)}><p>{adjust.name} · {adjust.stock}{tr("units on hand")}</p><Form onSubmit={async body => {
        await api(`/products/${adjust.id}/adjust`, 'POST', {
          delta: Number(body.delta), reason: body.reason
        });
        setAdjust(null);
        reload();
        notify('Stock adjusted');
      }}><Field label={tr("Change in units")} name="delta" type="number" step="1" required /><Field label="Reason / reference" name="reason" required maxLength="300" /><p className="hint">{tr("Use a positive number for deliveries or a negative number for damage and shrinkage.")}</p></Form></Modal>}<StockLedger /></>;
}
function Customers() {
  const {
    money,
    notify,
    t
  } = useApp();
  const [rows, reload, error] = useLoad(() => api('/customers'));
  const [q, setQ] = useState(''),
    [edit, setEdit] = useState(null),
    [history, setHistory] = useState(null);
  return <><Header title={tr("Customers")} description={tr("Remember the people behind the purchases.")}><Button onClick={() => setEdit({})}><Plus size={17} />{t('New customer')}</Button></Header><LoadError error={error} /><Card title={tr("Your customer book")} subtitle={`${rows?.length || 0} connections, kept in one place`}><div className="toolbar"><SearchBox value={q} onChange={setQ} placeholder={tr("Search name or phone")} /></div>{rows?.filter(c => `${c.name} ${c.phone}`.toLowerCase().includes(q.toLowerCase())).length ? <div className="table-wrap"><table><thead><tr><th>{tr("Customer")}</th><th>{tr("Contact")}</th><th>{tr("Lifetime sales")}</th><th>{tr("Points")}</th><th /></tr></thead><tbody>{rows.filter(c => `${c.name} ${c.phone}`.toLowerCase().includes(q.toLowerCase())).map(c => <tr key={c.id}><td><div className="product-cell"><span className="avatar">{c.name[0]}</span><strong>{c.name}</strong></div></td><td>{c.phone || 'No phone'}<small className="block muted">{c.email}</small></td><td>{money(c.spent_cents)}</td><td><Badge>{c.points}{tr("pts")}</Badge></td><td><div className="row-actions"><Button variant="ghost" onClick={async () => setHistory({
                    name: c.name,
                    sales: await api(`/customers/${c.id}/sales`)
                  })}>{tr("History")}</Button><Button variant="secondary" onClick={() => setEdit(c)}>{tr("Edit")}</Button></div></td></tr>)}</tbody></table></div> : <Empty icon={Users} title={tr("A familiar face starts here")} detail={tr("Save a customer’s details and connect their future purchases.")} />}</Card>{edit && <Modal title={edit.id ? 'Edit customer' : 'New customer'} onClose={() => setEdit(null)}><Form onSubmit={async body => {
        await api(edit.id ? `/customers/${edit.id}` : '/customers', edit.id ? 'PATCH' : 'POST', body);
        setEdit(null);
        reload();
        notify('Customer saved');
      }}><Field label={tr("Name")} name="name" defaultValue={edit.name} required /><Field label={tr("Phone")} name="phone" defaultValue={edit.phone} /><Field label={tr("Email")} name="email" type="email" defaultValue={edit.email} /></Form></Modal>}{history && <Modal title={history.name} onClose={() => setHistory(null)}>{history.sales.length ? history.sales.map(s => <div className="list-row" key={s.id}><span>{tr("Sale #")}{s.id}</span><strong>{money(s.total_cents)}</strong><small>{s.created_at}</small></div>) : <Empty icon={ReceiptText} detail={tr("This customer has no recorded sales.")} />}</Modal>}</>;
}
function Receipt({
  sale,
  onClose
}) {
  const {
    money,
    settings,
    t,
    lang,
    notify
  } = useApp();
  // The phone linked to this invoice. Starts from the sale; a number typed here is saved
  // on the invoice and linked to its CRM contact before WhatsApp opens.
  const [linkedPhone, setLinkedPhone] = useState(sale.phone || '');
  const [waPhone, setWaPhone] = useState('');
  const [waBusy, setWaBusy] = useState(false);
  const sendWhatsApp = async () => {
    setWaBusy(true);
    try {
      let phone = linkedPhone;
      if (!phone) {
        const r = await api(`/sales/${sale.id}/customer`, 'POST', {
          phone: waPhone
        });
        phone = r.phone;
        setLinkedPhone(phone);
        notify(t('Number saved on the invoice and linked in CRM.'));
      }
      const text = `${settings.store_name || 'Store'} receipt #${sale.id}: ${window.location.origin}/r/${sale.receipt_token} · Total ${money(sale.total_cents)}`;
      window.open(`https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setWaBusy(false);
    }
  };
  return <Modal title={tr("Sale receipt")} onClose={onClose}><div className="receipt" id="print-receipt" dir={lang === 'ar' ? 'rtl' : 'ltr'}><ScanLine size={32} /><h2>{settings.store_name || 'Tillpoint'}</h2><p>{lang === 'ar' ? 'إيصال بيع' : 'Sales receipt'} #{String(sale.id).padStart(4, '0')}</p><p>{sale.created_at} · {sale.cashier}</p><hr />{sale.items.map(item => <div className="receipt-line" key={item.id}><span>{item.name}<small> {item.qty} × {money(item.unit_price_cents)}</small></span><strong>{money(item.qty * item.unit_price_cents)}</strong></div>)}<hr />{[['Subtotal', sale.subtotal_cents], ['Discount', -sale.discount_cents], ['Tax', sale.tax_cents], ['Total', sale.total_cents]].map(([k, v]) => <div className="receipt-line" key={k}><span>{t(k)}</span><strong>{money(v)}</strong></div>)}{sale.discount_reason && <p>Discount: {sale.discount_type === 'percent' ? `${sale.discount_value}%` : money(sale.discount_cents)} · {sale.discount_reason}{sale.discount_approved_by ? ' · Administrator approved' : ''}</p>}<hr />{sale.payments.map((p, i) => <div className="receipt-line" key={i}><span>{p.method === 'cash' ? t('Cash') : `${p.method} (sandbox)`}</span><span>{money(p.amount_cents)}</span></div>)}{sale.returns.length > 0 && <p>{tr("Refunded:")}{money(sale.returns.reduce((s, r) => s + r.refund_cents, 0))}</p>}<p className="receipt-thanks">{lang === 'ar' ? 'شكراً لزيارتكم' : 'Thank you for shopping with us.'}</p><small>{tr("Card & wallet entries are sandbox records, not real charges.")}</small></div>{linkedPhone && <p className="hint">Customer phone: {linkedPhone}</p>}{sale.receipt_token && <div className="row-actions"><a className="btn secondary" target="_blank" rel="noreferrer" href={`/r/${sale.receipt_token}`}>Open receipt link</a>{linkedPhone && <button className="btn" type="button" disabled={waBusy} onClick={sendWhatsApp}>{waBusy ? tr('Opening…') : tr('WhatsApp receipt (manual one-tap send)')}</button>}</div>}{sale.receipt_token && !linkedPhone && <div className="whatsapp-send"><Field label={tr("Customer mobile for the WhatsApp receipt")}><input type="tel" inputMode="tel" placeholder="01012345678" value={waPhone} onChange={e => setWaPhone(e.target.value)} /></Field><Button className="full" disabled={waBusy || !waPhone.trim()} onClick={sendWhatsApp}>{waBusy ? tr('Saving…') : tr('Save number & open WhatsApp')}</Button><p className="hint">{tr("The number is stored on the invoice and linked to a CRM contact, then WhatsApp opens so you can review and press Send.")}</p></div>}<p className="hint">You review and press Send in WhatsApp. Business API automatic delivery is disconnected and requires a verified account and separate authorization.</p><Button className="full" onClick={() => window.print()}><Printer size={17} />{t('Print receipt')}</Button></Modal>;
}
function Register() {
  const {
    money,
    settings,
    notify,
    t,
    online
  } = useApp();
  const [products, setProducts] = useState([]),
    [customers, setCustomers] = useState([]),
    [shift, setShift] = useState(null),
    [query, setQuery] = useState(''),
    [cart, setCart] = useState([]),
    [customer, setCustomer] = useState(''),
    [phone,setPhone] = useState(''),
    [fulfillment,setFulfillment] = useState('collected'),
    [coupon, setCoupon] = useState(''),
    [couponData, setCouponData] = useState(null),
    [discountType,setDiscountType] = useState('fixed'),
    [discountValue,setDiscountValue] = useState(''),
    [discountReason,setDiscountReason] = useState(''),
    [approvalUser,setApprovalUser] = useState(''),
    [approvalPassword,setApprovalPassword] = useState(''),
    [method, setMethod] = useState('cash'),
    [tender, setTender] = useState(''),
    [receipt, setReceipt] = useState(null),
    [busy, setBusy] = useState(false),
    [warning, setWarning] = useState('');
  const refresh = async () => {
    try {
      const [p, c, s] = await Promise.all([api('/products'), api('/customers'), api('/shifts/current')]);
      setProducts(p);
      setCustomers(c);
      setShift(s);
      await Promise.all([cache('products', p), cache('customers', c), cache('shift', s)]);
      setWarning('');
    } catch (error) {
      setProducts((await cached('products')) || []);
      setCustomers((await cached('customers')) || []);
      setShift(await cached('shift'));
      setWarning('Offline catalogue. Prices and stock will be checked again on sync.');
    }
  };
  useEffect(() => {
    refresh();
    const held = sessionStorage.getItem('tillpoint-resume');
    if (held) {
      const data = JSON.parse(held);
      setCart(data.items || []);
      setCustomer(data.customer || '');
      sessionStorage.removeItem('tillpoint-resume');
    }
  }, []);
  const add = p => setCart(old => {
    const row = old.find(x => x.id === p.id);
    if ((row?.qty || 0) >= p.stock) {
      notify('No more units in stock', 'error');
      return old;
    }
    return row ? old.map(x => x.id === p.id ? {
      ...x,
      qty: x.qty + 1
    } : x) : [...old, {
      ...p,
      qty: 1
    }];
  });
  const subtotal = cart.reduce((s, p) => s + p.price_cents * p.qty, 0),
    discount = discountValue ? Math.min(subtotal,Math.round(discountType === 'percent' ? subtotal*Math.min(100,Number(discountValue)||0)/100 : (Number(discountValue)||0)*100)) : Math.round(subtotal * (couponData?.percent || 0) / 100),
    tax = Math.round((subtotal - discount) * Number(settings.tax_percent || 0) / 100),
    total = subtotal - discount + tax;
  const checkout = async () => {
    if (!cart.length) return;
    setBusy(true);
    try {
      if (!shift) throw new Error('Open a shift before selling');
      const amount = method === 'cash' && tender !== '' ? Math.round(Number(tender) * 100) : total;
      if (!Number.isSafeInteger(amount) || amount < total) throw new Error('Payment must cover the total');
      const body = {
        client_id: crypto.randomUUID(),
        items: cart.map(p => ({
          product_id: p.id,
          qty: p.qty
        })),
        customer_id: customer ? Number(customer) : null,
        phone, fulfillment_status:fulfillment,
        coupon: couponData?.code || null,
        discount: discountValue ? {type:discountType,value:Number(discountValue),reason:discountReason} : null,
        discount_approval: approvalPassword ? {username:approvalUser,password:approvalPassword} : undefined,
        payments: [{
          method,
          amount_cents: amount
        }]
      };
      if (!navigator.onLine) {
        if (method !== 'cash' || couponData || discountValue) throw new Error('Offline drafts support cash without coupons only');
        delete body.discount_approval;
        await enqueue(body);
        notify('Saved as an offline draft. Not a final sale until synced.');
      } else {
        const result = await api('/sales', 'POST', body);
        setReceipt(await api(`/sales/${result.id}`));
        notify(`Sale complete. Change: ${money(result.change_cents || 0)}`);
      }
      setCart([]);
      setCoupon('');
      setCouponData(null);
      setTender(''); setPhone('');
      setDiscountValue(''); setDiscountReason(''); setApprovalPassword('');
      refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setApprovalPassword('');
      setBusy(false);
    }
  };
  useEffect(()=>{
    const handler=e=>{if(e.key==='F2'){e.preventDefault();document.getElementById('register-scan')?.focus();}};
    window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);
  },[]);
  const scan = e => {
    e.preventDefault();
    const exact=products.filter(p=>p.barcode===query.trim()||p.sku.toLowerCase()===query.trim().toLowerCase());
    if(exact.length===1){add(exact[0]);setQuery('');}
    else if(exact.length>1)notify('More than one match. Choose the product.','error');
    else notify('Barcode or SKU not found. Choose a search result or try again.','error');
  };
  const visible = products.filter(p => `${p.name} ${p.name_ar} ${p.sku} ${p.barcode}`.toLowerCase().includes(query.toLowerCase()));
  return <><Header title={tr("Register")} description={tr("A calm counter, even on the busiest days.")}><Badge tone={shift ? '' : 'amber'}>{shift ? 'Shift open' : 'No open shift'}</Badge><Link className="btn secondary" to="/shifts"><Wallet size={16} />{tr("Manage shift")}</Link></Header>{warning && <div className="notice"><WifiOff size={17} />{warning}</div>}<div className="register-layout"><section className="register-catalog"><div className="catalog-controls"><form onSubmit={scan} className="search"><ScanLine size={18}/><input id="register-scan" aria-label="Scan barcode or search products" placeholder="F2 to focus. Scan barcode or SKU, then Enter" value={query} onChange={e=>setQuery(e.target.value)}/><button type="submit" className="icon-btn" aria-label="Add scanned product"><Plus size={17}/></button></form><Button variant="secondary" aria-label="Refresh catalogue" onClick={refresh}><RefreshCw size={17} /></Button></div><div className="section-label"><span>{t('All products')}</span><small>{visible.length}{tr("available")}</small></div>{visible.length ? <div className="product-grid">{visible.map((p, i) => <button className="product-tile" disabled={p.stock < 1} key={p.id} onClick={() => add(p)}><div className={`tile-art color-${i % 4}`}><Package size={34} /><span>{p.sku.split('-')[0].slice(0, 4)}</span><span className="tile-add"><Plus size={16} /></span></div><div className="tile-detail"><small>{p.sku}</small><strong>{document.documentElement.lang === 'ar' && p.name_ar ? p.name_ar : p.name}</strong><div><b>{money(p.price_cents)}</b><span>{p.stock}{tr("in stock")}</span></div></div></button>)}</div> : <div className="register-empty"><Empty icon={ShoppingBag} title={tr("Your counter is ready")} detail={tr("Add products to your catalogue, then find them here by name or barcode.")} action={<Link to="/products" className="btn secondary"><Plus size={16} />{tr("Add products")}</Link>} /></div>}</section><aside className="cart card"><div className="cart-heading"><div><h2>{t('Current sale')}</h2><small>{cart.reduce((s, p) => s + p.qty, 0)}{tr("items in the basket")}</small></div><button className="icon-btn" aria-label="Clear cart" onClick={() => setCart([])}><Trash2 size={18} /></button></div><div className="cart-customer"><Users size={18} /><select aria-label="Customer" value={customer} onChange={e => setCustomer(e.target.value)}><option value="">{tr("Walk-in customer")}</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div><div className="cart-items">{cart.length ? cart.map(p => <div className="cart-item" key={p.id}><span className="product-avatar"><Package size={18} /></span><div className="cart-item-main"><strong>{p.name}</strong><small>{money(p.price_cents)}{tr("each")}</small><div className="stepper"><button aria-label={`Remove one ${p.name}`} onClick={() => setCart(cart.flatMap(x => x.id !== p.id ? [x] : x.qty > 1 ? [{
                  ...x,
                  qty: x.qty - 1
                }] : []))}><Minus size={12} /></button><span>{p.qty}</span><button aria-label={`Add one ${p.name}`} onClick={() => add(p)}><Plus size={12} /></button></div></div><b>{money(p.qty * p.price_cents)}</b></div>) : <div className="cart-placeholder"><ShoppingBag size={33} /><strong>{tr("A fresh start.")}</strong><span>{tr("Tap a product to begin this sale.")}</span></div>}</div><div className="cart-totals"><div className="coupon-input"><Tag size={16} /><input placeholder={tr("Coupon code")} aria-label="Coupon code" value={coupon} onChange={e => {
              setCoupon(e.target.value.toUpperCase());
              setCouponData(null);
            }} /><button disabled={!coupon} onClick={async () => {
              try {
                setCouponData(await api(`/coupons/${encodeURIComponent(coupon)}`));
                notify('Coupon applied');
              } catch (e) {
                notify(e.message, 'error');
              }
            }}>{tr("Apply")}</button></div><Field label="Fulfilment"><select value={fulfillment} onChange={e=>setFulfillment(e.target.value)}><option value="collected">Immediate collection</option><option value="new">Prepare for later collection</option></select></Field><Field label="Customer mobile for receipt (optional)"><input type="tel" inputMode="tel" placeholder="01012345678" value={phone} onChange={e=>setPhone(e.target.value)} /></Field><p className="hint">The phone links this invoice to CRM, creating a contact if needed. No phone or selected customer means an anonymous walk-in. WhatsApp opens a manual message; nothing is sent automatically.</p><details><summary>Invoice discount</summary><Field label="Discount type"><select value={discountType} onChange={e=>setDiscountType(e.target.value)}><option value="fixed">Fixed amount (EGP)</option><option value="percent">Percentage (%)</option></select></Field><Field label="Discount value"><input type="number" min="0" step="0.01" value={discountValue} onChange={e=>{setDiscountValue(e.target.value);setCouponData(null);}} /></Field>{discountValue && <><Field label="Reason (required)"><input maxLength="300" value={discountReason} onChange={e=>setDiscountReason(e.target.value)} /></Field><p className="hint">Cashier limits: {settings.cashier_discount_max_amount || 0} EGP and {settings.cashier_discount_max_percent || 0}%. Above either limit, an administrator must approve below. Discounts cannot exceed the subtotal.</p><Field label="Approving admin username (only above limits)"><input autoComplete="off" value={approvalUser} onChange={e=>setApprovalUser(e.target.value)} /></Field><Field label="Admin approval password"><input type="password" autoComplete="off" value={approvalPassword} onChange={e=>setApprovalPassword(e.target.value)} /></Field></>}</details>{[['Subtotal', subtotal], ['Discount', -discount], ['Tax', tax]].map(([n, v]) => <div className="total-row" key={n}><span>{t(n)}{n === 'Tax' ? ` (${settings.tax_percent || 0}%)` : ''}</span><span>{money(v)}</span></div>)}<div className="total-row grand"><span>{t('Total')}</span><strong>{money(total)}</strong></div><div className="payment-choices">{[['cash', 'Cash'], ['card', 'Card'], ['wallet', 'Wallet']].map(([key, label]) => <button className={key === method ? 'active' : ''} key={key} onClick={() => setMethod(key)}>{t(label)}</button>)}</div>{method !== 'cash' ? <p className="sandbox-note"><ShieldCheck size={14} />{tr("Sandbox entry only. No money is charged.")}</p> : <Field label={tr("Cash received")}><input type="number" min="0" step="0.01" placeholder={(total / 100).toFixed(2)} value={tender} onChange={e => setTender(e.target.value)} /></Field>}<Button className="full checkout" disabled={!cart.length || busy || !shift} onClick={checkout}>{busy ? 'Processing…' : online ? t('Checkout') : 'Save offline draft'}<ArrowRight size={18} /></Button><Button className="full" variant="ghost" disabled={!cart.length || !online} onClick={async () => {
            const label = prompt('Name this held bill');
            if (label) {
              try {
                await api('/held', 'POST', {
                  label,
                  payload: {
                    items: cart,
                    customer
                  }
                });
                setCart([]);
                notify('Bill held');
              } catch (e) {
                notify(e.message, 'error');
              }
            }
          }}><PauseCircle size={16} />{tr("Hold this bill")}</Button></div></aside></div>{receipt && <Receipt sale={receipt} onClose={() => setReceipt(null)} />}</>;
}
function Sales() {
  const {
    money,
    notify
  } = useApp();
  const [rows, reload, error] = useLoad(() => api('/sales?limit=100'));
  const [receipt, setReceipt] = useState(null),
    [returning, setReturning] = useState(null),
    [query, setQuery] = useState('');
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('receipt');
    if (id) api(`/sales/${id}`).then(setReceipt).catch(e => notify(e.message, 'error'));
  }, []);
  return <><Header title={tr("Sales")} description={tr("A clear record of every transaction, down to the last item.")} /><LoadError error={error} /><Card title={tr("Transaction history")} subtitle={tr("Your latest 100 sales")}><div className="toolbar"><SearchBox value={query} onChange={setQuery} placeholder={tr("Search sale number or customer")} /></div>{rows?.length ? <div className="table-wrap"><table><thead><tr><th>{tr("Sale")}</th><th>{tr("Date")}</th><th>{tr("Customer")}</th><th>{tr("Cashier")}</th><th>{tr("Total")}</th><th /></tr></thead><tbody>{rows.filter(s => `#${s.id} ${s.customer || ''}`.toLowerCase().includes(query.toLowerCase())).map(s => <tr key={s.id}><td><strong>#{String(s.id).padStart(4, '0')}</strong></td><td>{s.created_at}</td><td>{s.customer || 'Walk-in'}</td><td>{s.cashier}</td><td className="strong">{money(s.total_cents)}</td><td><div className="row-actions"><Button variant="ghost" onClick={async () => setReceipt(await api(`/sales/${s.id}`))}><ReceiptText size={15} />{tr("Receipt")}</Button><Button variant="secondary" onClick={async () => setReturning(await api(`/sales/${s.id}`))}>{tr("Return")}</Button></div></td></tr>)}</tbody></table></div> : <Empty icon={ReceiptText} title={tr("Every sale has a story")} detail={tr("Your completed transactions will appear here with printable receipts.")} />}</Card>{receipt && <Receipt sale={receipt} onClose={() => setReceipt(null)} />}{returning && <Modal title={`Return · Sale #${returning.id}`} onClose={() => setReturning(null)}><p className="hint">{tr("Returned units go back into stock. Refunds are recorded only, not sent to any payment provider. An open shift is required.")}</p><Form submit={tr("Record return")} onSubmit={async body => {
        const items = returning.items.map(i => ({
          sale_item_id: i.id,
          qty: Number(body[`qty_${i.id}`] || 0)
        })).filter(i => i.qty > 0);
        const r = await api(`/sales/${returning.id}/return`, 'POST', {
          items,
          reason: body.reason
        });
        setReturning(null);
        reload();
        notify(`Return recorded: ${money(r.refund_cents)}`);
      }}>{returning.items.map(i => <Field label={`${i.name} (${i.qty - i.returned_qty} returnable)`} key={i.id} name={`qty_${i.id}`} type="number" min="0" max={i.qty - i.returned_qty} defaultValue="0" />)}<Field label={tr("Reason")} name="reason" required /></Form></Modal>}</>;
}
function Held() {
  const {
    money,
    notify
  } = useApp();
  const [rows, reload, error] = useLoad(() => api('/held'));
  return <><Header title={tr("Held bills")} description={tr("Set it aside. Pick up right where you left off.")} /><LoadError error={error} />{rows?.length ? <div className="held-grid">{rows.map(row => {
        let payload;
        try {
          payload = JSON.parse(row.payload);
        } catch {
          payload = {
            items: []
          };
        }
        return <Card title={row.label} subtitle={row.created_at} key={row.id}><div className="held-lines">{payload.items?.map(p => <div key={p.id}><span>{p.qty} × {p.name}</span><strong>{money(p.qty * p.price_cents)}</strong></div>)}</div><div className="card-actions"><Link className="btn" to="/register" onClick={() => sessionStorage.setItem('tillpoint-resume', JSON.stringify(payload))}>{tr("Resume bill")}<ArrowRight size={16} /></Link><Button variant="ghost" onClick={async () => {
              await api(`/held/${row.id}`, 'DELETE');
              reload();
              notify('Held bill removed');
            }}><Trash2 size={16} /></Button></div><p className="hint">{tr("Resuming copies this bill. Remove it after completing the sale. Current prices and stock are checked at checkout.")}</p></Card>;
      })}</div> : <Card title={tr("Ready when they are")}><Empty icon={PauseCircle} title={tr("Nothing on hold")} detail={tr("Hold a basket from the register when a customer needs a moment.")} action={<Link to="/register" className="btn secondary">{tr("Back to register")}<ArrowRight size={16} /></Link>} /></Card>}</>;
}
/**
 * Admin shift control: every shift with its start, end, duration and cash reconciliation, plus
 * force-close, reopen and adjust actions. Each action asks for a reason, which the server stores
 * in the shift audit trail. Cashiers never see this page and the server rejects them with 403.
 */
function ShiftControl() {
  const { t, notify, money } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [filters, setFilters] = useState({ from: '', to: '', user_id: '' });
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(null);
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
  const load = async () => {
    try { setError(null); setData(await api(`/admin/shifts?${query}`)); } catch (e) { setError(e.message); }
  };
  useEffect(() => { load(); }, [query]);
  const run = async (path, body) => {
    setBusy(true);
    try { await api(path, 'POST', body); setDialog(null); notify('Shift updated'); await load(); }
    catch (e) { notify(e.message, 'error'); }
    finally { setBusy(false); }
  };
  const shiftMinutes = row => row.duration_minutes === null ? '—' : `${Math.floor(row.duration_minutes / 60)}h ${String(row.duration_minutes % 60).padStart(2, '0')}m`;
  return <><Header title="Shift control" description="Who was on the counter, for how long, and how the drawer ended.">
    <Button onClick={() => setDialog({ kind: 'open' })}><Wallet size={16} />Open shift for a team member</Button>
  <Button variant="secondary" onClick={() => saveExcel(`/admin/shifts.xlsx?from=${filters.from}&to=${filters.to}&user_id=${filters.user_id}&lang=${document.documentElement.lang}`, 'tillpoint-shifts.xlsx', notify)}><Download size={16} />{tr("Export Excel")}</Button></Header><LoadError error={error} />
    <Card title="Filters" subtitle="Narrow by day or team member"><div className="toolbar">
      <Field label="From"><input type="date" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })} /></Field>
      <Field label="To"><input type="date" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })} /></Field>
      <Field label="Team member"><select value={filters.user_id} onChange={e => setFilters({ ...filters, user_id: e.target.value })}><option value="">Everyone</option>{data?.cashiers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Button variant="secondary" onClick={() => setFilters({ from: '', to: '', user_id: '' })}>Clear filters</Button>
    </div></Card>
    <Card title="Shifts" subtitle="Start, end, duration and cash reconciliation for every drawer">
      {data?.shifts.length ? <div className="table-wrap"><table><thead><tr><th>Shift</th><th>Cashier</th><th>Started</th><th>Ended</th><th>Duration</th><th>Opening</th><th>Expected</th><th>Counted</th><th>Variance</th><th /></tr></thead><tbody>
        {data.shifts.map(row => <tr key={row.id}>
          <td><strong>#{row.id}</strong></td>
          <td>{row.cashier}</td>
          <td>{row.opened_at}</td>
          <td>{row.closed_at || <Badge tone="amber">Open</Badge>}</td>
          <td>{row.closed_at ? shiftMinutes(row) : 'In progress'}</td>
          <td>{money(row.opening_cash_cents)}</td>
          <td>{money(row.expected_cash_cents)}</td>
          <td>{row.counted_cash_cents === null ? '—' : money(row.counted_cash_cents)}</td>
          <td>{row.variance_cents === null ? '—' : <Badge tone={row.variance_cents === 0 ? '' : 'amber'}>{money(row.variance_cents)}</Badge>}</td>
          <td><div className="row-actions">
            {row.closed_at
              ? <Button variant="secondary" onClick={() => setDialog({ kind: 'reopen', row })}>Reopen</Button>
              : <Button variant="secondary" onClick={() => setDialog({ kind: 'force-close', row })}>Force close</Button>}
            <Button variant="ghost" onClick={() => setDialog({ kind: 'adjust', row })}>{tr(row.closed_at ? 'Edit closed shift' : 'Adjust')}</Button>
            <Button variant="ghost" onClick={async () => setHistory({ shift: row.id, rows: await api(`/admin/shifts/${row.id}/events`) })}>History</Button>
          </div></td>
        </tr>)}
      </tbody></table></div> : <Empty icon={Wallet} title="No shifts for this filter" detail="Change the dates or start a shift for a team member." />}
    </Card>
    {dialog?.kind === 'open' && <Modal title="Open shift for a team member" onClose={() => setDialog(null)}><Form busy={busy} submit="Open shift" onSubmit={async body => run('/admin/shifts/open', { user_id: Number(body.user_id), opening_cash_cents: Math.round(Number(body.opening_cash || 0) * 100) })}>
      <Field label="Team member"><select name="user_id" required>{data?.cashiers.map(c => <option key={c.id} value={c.id}>{c.name} ({c.role})</option>)}</select></Field>
      <Field label="Opening cash"><input name="opening_cash" type="number" min="0" step="0.01" defaultValue="0" /></Field>
      <p className="hint">Opening a shift for someone else is written to the shift history with your name.</p>
    </Form></Modal>}
    {dialog?.kind === 'force-close' && <Modal title={`Force close shift #${dialog.row.id}`} onClose={() => setDialog(null)}><Form busy={busy} submit="Force close" onSubmit={async body => run(`/admin/shifts/${dialog.row.id}/force-close`, { counted_cash_cents: Math.round(Number(body.counted_cash || 0) * 100), reason: body.reason })}>
      <Field label="Counted cash"><input name="counted_cash" type="number" min="0" step="0.01" defaultValue={(dialog.row.expected_cash_cents / 100).toFixed(2)} /></Field>
      <Field label="Reason"><input name="reason" required placeholder="Cashier left without closing" /></Field>
      <p className="hint">The shift ends now, the reason is saved with your name, and the cashier cannot change the time.</p>
    </Form></Modal>}
    {dialog?.kind === 'reopen' && <Modal title={`Reopen shift #${dialog.row.id}`} onClose={() => setDialog(null)}><Form busy={busy} submit="Reopen shift" onSubmit={async body => run(`/admin/shifts/${dialog.row.id}/reopen`, { reason: body.reason })}>
      <Field label="Reason"><input name="reason" required placeholder="Closed too early" /></Field>
      <p className="hint">Reopening clears the counted amount. The cashier must count and close it again.</p>
    </Form></Modal>}
    {dialog?.kind === 'adjust' && <Modal title={`Adjust shift #${dialog.row.id}`} onClose={() => setDialog(null)}><Form busy={busy} submit="Save adjustment" onSubmit={async body => run(`/admin/shifts/${dialog.row.id}/adjust`, { opening_cash_cents: body.opening_cash === '' ? undefined : Math.round(Number(body.opening_cash) * 100), counted_cash_cents: body.counted_cash === '' ? undefined : Math.round(Number(body.counted_cash) * 100), reason: body.reason })}>
      <Field label="Opening cash"><input name="opening_cash" type="number" min="0" step="0.01" defaultValue={(dialog.row.opening_cash_cents / 100).toFixed(2)} /></Field>
      <Field label="Counted cash"><input name="counted_cash" type="number" min="0" step="0.01" defaultValue={dialog.row.counted_cash_cents === null ? '' : (dialog.row.counted_cash_cents / 100).toFixed(2)} /></Field>
      <Field label="Reason"><input name="reason" required placeholder="Miscounted the float" /></Field>
      <p className="hint">Closed shifts stay closed. Sale totals and shift times do not change. Your name, reason, time, and before/after cash figures are saved in history.</p>
    </Form></Modal>}
    {history && <Modal title={`Shift #${history.shift} history`} onClose={() => setHistory(null)}>
      {history.rows.length ? <div className="table-wrap"><table><thead><tr><th>When</th><th>Action</th><th>By</th><th>Reason / changes</th></tr></thead><tbody>{history.rows.map(e => { let detail; try { detail = JSON.parse(e.detail); } catch {} return <tr key={e.id}><td>{e.created_at}</td><td>{e.action.replace('_', ' ')}</td><td>{e.actor}</td><td>{detail?.before ? <><strong>{detail.reason}</strong><div>{tr('Opening cash')}: {money(detail.before.opening_cash_cents)} → {money(detail.after.opening_cash_cents)}</div><div>{tr('Counted cash')}: {detail.before.counted_cash_cents === null ? '—' : money(detail.before.counted_cash_cents)} → {detail.after.counted_cash_cents === null ? '—' : money(detail.after.counted_cash_cents)}</div><div>{tr('Expected')}: {detail.before.expected_cash_cents === null ? '—' : money(detail.before.expected_cash_cents)} → {detail.after.expected_cash_cents === null ? '—' : money(detail.after.expected_cash_cents)}</div></> : e.detail}</td></tr>; })}</tbody></table></div> : <p className="hint">No administrative changes recorded for this shift.</p>}
    </Modal>}
  </>;
}

function Shifts() {
  const {
    money,
    notify,
    t
  } = useApp();
  const [data, reload, error] = useLoad(async () => ({
    current: await api('/shifts/current'),
    rows: await api('/shifts')
  }));
  const [mode, setMode] = useState(null),
    [variance, setVariance] = useState(null);
  return <><Header title={tr("Shifts")} description={tr("Start with a count. Finish with confidence.")}><Button onClick={() => setMode(data?.current ? 'close' : 'open')}><Wallet size={17} />{t(data?.current ? 'Close shift' : 'Open shift')}</Button></Header><LoadError error={error} /><div className="shift-banner"><span className="shift-icon"><Wallet size={30} /></span><div><Badge tone={data?.current ? '' : 'neutral'}>{data?.current ? 'Shift in progress' : 'Drawer is closed'}</Badge><h2>{data?.current ? 'You’re on the counter.' : 'Ready for a new day?'}</h2><p>{data?.current ? `Opened ${data.current.opened_at} · Opening cash ${money(data.current.opening_cash_cents)}` : 'Open a shift and enter your starting cash before recording sales.'}</p></div></div>{variance && <div className="notice">{tr("Expected")}{money(variance.expected_cash_cents)}{tr("· Counted")}{money(variance.counted_cash_cents)}{tr("· Variance")}{money(variance.variance_cents)}</div>}<Card title={tr("Shift history")} subtitle={tr("Opening counts, closing counts, and the difference")}>{data?.rows.length ? <div className="table-wrap"><table><thead><tr><th>{tr("Shift")}</th><th>{tr("Team member")}</th><th>{tr("Opened")}</th><th>{tr("Opening cash")}</th><th>{tr("Counted cash")}</th><th>{tr("Status")}</th></tr></thead><tbody>{data.rows.map(s => <tr key={s.id}><td>#{s.id}</td><td>{s.user_name}</td><td>{s.opened_at}</td><td>{money(s.opening_cash_cents)}</td><td>{s.counted_cash_cents === null ? '—' : money(s.counted_cash_cents)}</td><td><Badge tone={s.closed_at ? 'neutral' : ''}>{s.closed_at ? 'Closed' : 'Open'}</Badge></td></tr>)}</tbody></table></div> : <Empty icon={Wallet} title={tr("A fresh drawer")} detail={tr("Your shifts will be recorded here, from first count to closing time.")} />}</Card>{mode && <Modal title={mode === 'open' ? 'Open shift' : 'Close shift'} onClose={() => setMode(null)}><Form onSubmit={async body => {
        const amount = Math.round(Number(body.cash) * 100);
        const result = await api(`/shifts/${mode}`, 'POST', {
          [mode === 'open' ? 'opening_cash_cents' : 'counted_cash_cents']: amount
        });
        if (mode === 'close') setVariance(result);
        setMode(null);
        reload();
        notify(mode === 'open' ? 'Shift opened' : 'Shift closed');
      }}><Field label={mode === 'open' ? 'Opening cash amount' : 'Counted cash amount'} name="cash" type="number" min="0" step="0.01" required /><p className="hint">{tr("Enter currency units, not minor units. Count the physical cash in your drawer.")}</p></Form></Modal>}</>;
}
/**
 * Sold vs remaining: what each product sold in a date range, what is left on the shelf,
 * what that stock is worth at cost, and how many days of cover the recent sales velocity implies.
 * The same figures are offered per category and as a CSV download.
 */
function SoldVsStock() {
  const { money, notify } = useApp();
  const [range, setRange] = useState({ from: '', to: '' });
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const query = new URLSearchParams(Object.entries(range).filter(([, value]) => value)).toString();
  useEffect(() => {
    let alive = true;
    api(`/reports/sold-vs-stock?${query}`).then(result => alive && setData(result)).catch(e => alive && setError(e.message));
    return () => { alive = false; };
  }, [query]);
  // Excel download: the same figures, with formatted headers, currency columns and totals.
  const exportExcel = () => saveExcel(`/reports/sold-vs-stock.xlsx?${query}&lang=${document.documentElement.lang}`, 'tillpoint-sold-vs-remaining.xlsx', notify);
  return <Card title="Sold vs remaining" subtitle={`Units sold ${data ? `${data.from} to ${data.to}` : 'in the selected range'}, stock left, and days of cover`} action={<div className="row-actions"><input type="date" aria-label="From date" value={range.from} onChange={e => setRange({ ...range, from: e.target.value })} /><input type="date" aria-label="To date" value={range.to} onChange={e => setRange({ ...range, to: e.target.value })} /><Button variant="secondary" disabled={!data} onClick={exportExcel}><Download size={16} />Export Excel</Button></div>}>
    <LoadError error={error} />
    {data ? <>
      <div className="catalog-summary"><div><Package /><strong>{data.totals.sold}</strong><span>Units sold</span></div><div><ReceiptText /><strong>{money(data.totals.revenue)}</strong><span>Revenue in range</span></div><div><Boxes /><strong>{data.totals.stock}</strong><span>Units remaining</span></div><div><Tag /><strong>{money(data.totals.stock_value_cents)}</strong><span>Stock value at cost</span></div><div><Badge tone="amber">{data.totals.low}</Badge><span>Low-stock items</span></div></div>
      {data.products.length ? <div className="table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th>Sold</th><th>Revenue</th><th>Left</th><th>Value left</th><th>Days of cover</th><th /></tr></thead><tbody>
        {data.products.map(p => <tr key={p.id}>
          <td><strong>{p.name}</strong><small className="block muted">{p.sku}</small></td>
          <td>{p.category || 'Uncategorised'}</td>
          <td>{p.sold}</td>
          <td>{money(p.revenue)}</td>
          <td>{p.stock}</td>
          <td>{money(p.stock_value_cents)}</td>
          <td>{p.days_of_cover === null ? 'No sales yet' : `${p.days_of_cover} days`}</td>
          <td>{p.low ? <Badge tone="amber">Reorder</Badge> : <Badge tone="neutral">OK</Badge>}</td>
        </tr>)}
      </tbody></table></div> : <Empty icon={Package} title="Nothing to compare yet" detail="Add products and record a sale to see sold against remaining." />}
      {data.categories.length > 1 && <div className="table-wrap"><table><thead><tr><th>Category</th><th>Products</th><th>Sold</th><th>Revenue</th><th>Left</th><th>Value left</th></tr></thead><tbody>{data.categories.map(c => <tr key={c.category}><td><strong>{c.category}</strong></td><td>{c.products}</td><td>{c.sold}</td><td>{money(c.revenue)}</td><td>{c.stock}</td><td>{money(c.stock_value_cents)}</td></tr>)}</tbody></table></div>}
      <p className="hint">Days of cover divides the stock left by the average daily units sold in the range. Stock value uses cost price, not retail price. Categories come from the product category, so products without one sit under Uncategorised.</p>
    </> : <div className="skeleton" />}
  </Card>;
}

/** Audit-ready discount report, not a recomputation from current settings. */
function DiscountReport() {
  const {money,notify,lang} = useApp();
  const [rows,,error] = useLoad(()=>api('/reports/discounts'));
  return <Card title="Invoice discounts" subtitle="Saved values and reasons, newest 100 first" action={<Button variant="secondary" onClick={()=>saveExcel(`/reports/discounts.xlsx?lang=${lang}`,'tillpoint-discounts.xlsx',notify)}><Download size={16}/>Excel (.xlsx)</Button>}><LoadError error={error}/>{rows?.length ? <div className="table-wrap"><table><thead><tr><th>Sale</th><th>Date</th><th>Discount</th><th>Type / value</th><th>Reason</th><th>Approved by</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>#{r.id}</td><td>{r.created_at}</td><td>{money(r.discount_cents)}</td><td>{r.discount_type || 'coupon'} {r.discount_value || r.coupon}</td><td>{r.discount_reason || 'Coupon'}</td><td>{r.approver || 'Within role limits'}</td></tr>)}</tbody></table></div> : <p className="hint">No discounts recorded.</p>}</Card>;
}
function DailyProducts() {
 const {money,notify,lang}=useApp();
 const [day,setDay]=useState(()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
 const [data,setData]=useState(null),[error,setError]=useState(null);
 useEffect(()=>{let alive=true;setData(null);setError(null);api(`/reports/daily-products?day=${day}`).then(d=>alive&&setData(d)).catch(e=>alive&&setError(e.message));return()=>{alive=false;};},[day]);
 return <Card title={tr('Products sold today')} subtitle={tr('Cairo trading day. Actual sale prices; stock left is live, not the end-of-day balance.')} action={<div className="row-actions"><input type="date" aria-label="Product sales day" value={day} onChange={e=>setDay(e.target.value)}/><Button variant="secondary" onClick={()=>saveExcel(`/reports/daily-products.xlsx?day=${day}&lang=${lang}`,'tillpoint-daily-products.xlsx',notify)}><Download size={16}/>Excel (.xlsx)</Button></div>}><LoadError error={error}/>{data?.products.length?<div className="table-wrap"><table><thead><tr>{['Product','Sale unit price','Units sold','Returned','Net units','Line value before discounts/tax','Stock left now'].map(h=><th key={h}>{tr(h)}</th>)}</tr></thead><tbody>{data.products.map((p,i)=><tr key={i}><td><strong>{lang==='ar'?(p.name_ar||p.name):p.name}</strong><small className="block muted">{p.sku}</small></td><td>{money(p.unit_price_cents)}</td><td>{p.sold}</td><td>{p.returned}</td><td>{p.net_units}</td><td>{money(p.line_value_cents)}</td><td>{p.stock}</td></tr>)}</tbody></table></div>:<p className="hint">{tr('No products sold on this day.')}</p>}<p className="hint">{tr('Different sale prices appear on separate rows. Returns reflect the current returned quantities for those sales.')}</p></Card>;
}
function Reports() {
  const {
    money,
    notify
  } = useApp();
  const [data,, error] = useLoad(async () => ({
    summary: await api('/reports/summary'),
    daily: await api('/reports/daily')
  }));
  const max = Math.max(1, ...(data?.daily.map(d => d.revenue) || []));
  return <><Header title={tr("Reports")} description={tr("The numbers you need. Without the noise.")}><Button variant="secondary" disabled={!data} onClick={() => saveExcel(`/reports/daily.xlsx?lang=${document.documentElement.lang}`, 'tillpoint-daily-sales.xlsx', notify)}><Download size={16} />{tr("Export report")}</Button></Header><LoadError error={error} /><div className="dashboard-grid"><Card title={tr("Daily sales")} subtitle={tr("Last 30 trading days · gross sales before refunds")}>{data?.daily.length ? <div className="bar-chart">{data.daily.slice().reverse().map(d => <div className="bar-column" key={d.day} title={`${d.day}: ${money(d.revenue)}`}><span>{money(d.revenue)}</span><div style={{
              height: `${Math.max(3, d.revenue / max * 190)}px`
            }} /><small>{d.day.slice(5)}</small></div>)}</div> : <Empty icon={BarChart3} title={tr("Give your numbers a little time")} detail={tr("Daily sales will become a chart as you record transactions.")} />}</Card><Card title={tr("Payment mix")} subtitle={tr("Today’s recorded payments, before refunds")}>{data?.summary.byMethod.length ? <div className="payment-report">{data.summary.byMethod.map(p => <div key={p.method}><span className="mini-icon"><Wallet size={18} /></span><span>{p.method}{p.method !== 'cash' && <small className="block muted">{tr("Sandbox")}</small>}</span><strong>{money(p.amount_cents)}</strong></div>)}</div> : <Empty icon={Wallet} detail={tr("No payment entries for today.")} />}</Card></div><Card title={tr("Product performance")} subtitle={tr("All-time net units after returns")}>{data?.summary.top.length ? <div className="table-wrap"><table><thead><tr><th>{tr("Rank")}</th><th>{tr("Product")}</th><th>{tr("Net units sold")}</th></tr></thead><tbody>{data.summary.top.map((p, i) => <tr key={i}><td><span className="rank">{i + 1}</span></td><td><strong>{p.name}</strong></td><td>{p.qty}</td></tr>)}</tbody></table></div> : <Empty icon={Package} title={tr("Your bestsellers are still ahead")} detail={tr("Once sales begin, your top products will appear here.")} />}</Card><DailyProducts /><DiscountReport /><SoldVsStock /><p className="hint">{tr("Daily boundaries use UTC. Revenue includes tax and discounts, but does not deduct refunds or product costs. This is an operations report, not an accounting statement.")}</p></>;
}
/**
 * Team: the administrator's account desk. Add a cashier (typed or generated password, shown once),
 * rename, disable or enable, reset a password, delete accounts that never traded, and read the audit trail.
 * The server enforces every rule; this screen only asks and reports.
 */
function Team() {
  const { notify } = useApp();
  const [rows, reload, error] = useLoad(() => api('/users'));
  const [events, reloadEvents] = useLoad(() => api('/team/events'));
  const [add, setAdd] = useState(false);
  // A generated password is held here only until the administrator closes the dialog.
  const [secret, setSecret] = useState(null);
  const act = async (fn, message) => {
    try { const result = await fn(); reload(); reloadEvents(); if (message) notify(message); return result; }
    catch (e) { notify(e.message, 'error'); }
  };
  const reset = async u => {
    if (!window.confirm(`Reset the password for @${u.username}? Their current password stops working at once.`)) return;
    const result = await act(() => api(`/users/${u.id}/reset-password`, 'POST', {}));
    if (result) setSecret({ title: `New password for @${u.username}`, username: u.username, password: result.password });
  };
  return <><Header title={tr("Team")} description={tr("The right people. The right level of access.")}><Button onClick={() => setAdd(true)}><Plus size={17} />{tr("Add team member")}</Button></Header><LoadError error={error} />
    <div className="team-grid">{rows?.map(u => <Card key={u.id} title={u.name} subtitle={`@${u.username}`} action={<span className="avatar">{u.name[0]}</span>}>
      <Badge tone={u.role === 'admin' ? '' : 'neutral'}><ShieldCheck size={13} />{u.role === 'admin' ? 'Administrator' : 'Cashier'}</Badge> {u.active === 0 && <Badge tone="amber">Disabled</Badge>}
      <p className="hint">{u.role === 'admin' ? 'Manages products, team, settings, and store reports.' : 'Runs the register, serves customers, and manages shifts.'}</p>
      <div className="row-actions">
        <Button variant="secondary" onClick={() => act(() => api(`/users/${u.id}`, 'PATCH', { active: u.active === 0 }), u.active === 0 ? 'Account enabled' : 'Account disabled')}>{u.active === 0 ? 'Enable' : 'Disable'}</Button>
        <Button variant="secondary" onClick={() => reset(u)}>Reset password</Button>
        <Button variant="ghost" onClick={() => { if (window.confirm(`Delete @${u.username}? Only accounts with no sales or shifts can be deleted.`)) act(() => api(`/users/${u.id}`, 'DELETE'), 'Account deleted'); }}><Trash2 size={15} />Delete</Button>
      </div></Card>)}</div>
    <Card title="Account history" subtitle="Who added, changed, disabled or removed an account">{events?.length ? <div className="table-wrap"><table><thead><tr><th>When (UTC)</th><th>By</th><th>Action</th><th>Detail</th></tr></thead><tbody>{events.map(e => <tr key={e.id}><td>{e.created_at}</td><td>{e.actor || 'System'}</td><td>{e.action.replace('_', ' ')}</td><td>{e.detail}</td></tr>)}</tbody></table></div> : <p className="hint">No account changes yet.</p>}</Card>
    <div className="notice"><ShieldCheck size={18} />{tr("Accounts are individual. Never share passwords between team members.")}</div>
    {add && <Modal title={tr("Add team member")} onClose={() => setAdd(false)}><Form onSubmit={async body => {
      if (!body.password) delete body.password;
      const result = await api('/users', 'POST', body);
      setAdd(false); reload(); reloadEvents();
      if (result.generated) setSecret({ title: `Account created for @${result.username}`, username: result.username, password: result.password });
      else notify('Team member added');
    }}><Field label={tr("Name")} name="name" required /><Field label={tr("Username")} name="username" required /><Field label="Password (leave empty to generate one)" name="password" type="password" minLength="10" autoComplete="new-password" /><Field label={tr("Role")}><select name="role"><option value="cashier">{tr("Cashier")}</option><option value="admin">{tr("Administrator")}</option></select></Field><p className="hint">A generated password is shown once. Hand it over in person or through your own secure channel.</p></Form></Modal>}
    {secret && <Modal title={secret.title} onClose={() => setSecret(null)}><p className="body-copy">Username <strong>{secret.username}</strong></p><p className="body-copy">Password <strong style={{ fontFamily: 'monospace', userSelect: 'all' }}>{secret.password}</strong></p><p className="hint">This is the only time the password is shown. It is not stored in readable form.</p><Button className="full" onClick={() => setSecret(null)}>I have copied it</Button></Modal>}</>;
}
function SelectiveCleanup(){
 const {notify,money}=useApp();const [sales,setSales]=useState(''),[shifts,setShifts]=useState(''),[preview,setPreview]=useState(null),[reason,setReason]=useState(''),[confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false),[result,setResult]=useState(null);
 const selection=()=>({sale_ids:sales.split(',').map(v=>Number(v.trim())),shift_ids:shifts.split(',').map(v=>Number(v.trim()))});
 return <><Header title="Selective cleanup" description="Only explicitly selected records. A changed selection or snapshot requires another preview."/><Card title="Back up before removing anything" subtitle="Customer-linked sales and returns are blocked for separate reconciliation."><Field label="Sale IDs (comma separated)"><input value={sales} onChange={e=>{setSales(e.target.value);setPreview(null);}}/></Field><Field label="Closed shift IDs (comma separated)"><input value={shifts} onChange={e=>{setShifts(e.target.value);setPreview(null);}}/></Field><Button disabled={busy} onClick={async()=>{try{setBusy(true);setResult(null);const backup=await api('/backup');download('tillpoint-before-selective-cleanup.json',backup);setPreview(await api('/admin/cleanup/preview','POST',selection()));}catch(e){notify(e.message,'error');}finally{setBusy(false);}}}>Download backup and preview</Button></Card>{preview&&<Card title="Review selected records" subtitle="No deletion has happened. Stock will be restored from these sale lines only."><p>{preview.sales.length} sales · {preview.shifts.length} closed shifts · {preview.units} units to restore · {money(preview.total_cents)} removed from sales reports</p><div className="table-wrap"><table><thead><tr><th>Product</th><th>Current</th><th>Restore</th><th>After</th></tr></thead><tbody>{preview.stock.map(p=><tr key={p.id}><td>{p.name}</td><td>{p.stock}</td><td>+{p.restore}</td><td>{p.after}</td></tr>)}</tbody></table></div><Field label="Reason"><input value={reason} onChange={e=>setReason(e.target.value)}/></Field><Field label="Type REMOVE SELECTED RECORDS"><input value={confirm} onChange={e=>setConfirm(e.target.value)}/></Field><p className="hint">The private maintenance audit retains original records, actor, reason and time. Sales reports no longer include them. All other records and settings stay unchanged.</p><Button disabled={busy||!reason.trim()||confirm!=='REMOVE SELECTED RECORDS'} onClick={async()=>{try{setBusy(true);const r=await api('/admin/cleanup/commit','POST',{...selection(),reason,confirm,fingerprint:preview.fingerprint});setResult(r);setPreview(null);notify('Selected records removed and stock restored');}catch(e){setPreview(null);notify(e.message,'error');}finally{setBusy(false);}}}>Remove selected records only</Button></Card>}{result&&<Card title="Cleanup recorded"><p>Removed sales: {result.removed_sale_ids.join(', ')}. Removed shifts: {result.removed_shift_ids.join(', ')}. Restored units: {result.restored_units}.</p></Card>}</>;
}
function SettingsPage() {
  const {
    settings,
    loadSettings,
    notify
  } = useApp();
  const [couponRows, reload] = useLoad(() => api('/coupons'));
  const [addCoupon, setAddCoupon] = useState(false);
  return <><Header title={tr("Settings")} description={tr("The small details that make this store yours.")} /><AppPreferences/><div className="settings-grid"><Card title={tr("Store details")} subtitle={tr("Used on your receipts and throughout your workspace")}><Form submit={tr("Save changes")} onSubmit={async body => {
          await api('/settings', 'PUT', body);
          await loadSettings();
          notify('Settings saved');
        }}><Field label={tr("Store name")} name="store_name" defaultValue={settings.store_name} required /><div className="form-grid"><Field label={tr("Currency")} name="currency" defaultValue={settings.currency || 'EGP'} pattern="[A-Z]{3}" required /><Field label={tr("Tax rate (%)")} name="tax_percent" type="number" min="0" max="100" step="0.01" defaultValue={settings.tax_percent || '0'} /></div><Field label="Cashier maximum invoice discount (EGP)" name="cashier_discount_max_amount" type="number" min="0" max="1000000" step="0.01" defaultValue={settings.cashier_discount_max_amount || '0'} /><Field label="Cashier maximum invoice discount (%)" name="cashier_discount_max_percent" type="number" min="0" max="100" step="0.01" defaultValue={settings.cashier_discount_max_percent || '0'} /><Field label={tr("Loyalty points per 100 currency units")} name="points_per_100" type="number" min="0" max="100" defaultValue={settings.points_per_100 || '1'} /><p className="hint">{tr("Taxes are exclusive and rounded per sale. Confirm local tax and receipt requirements before business use.")}</p></Form></Card><div><p><Link className="text-link" to="/maintenance">Selective cleanup (backup required)</Link></p><Card title={tr("Your data, in your hands")} subtitle={tr("Keep a copy outside the store")}><p className="body-copy">{tr("Download a JSON export of your business records. Passwords and access tokens are never included.")}</p><Button variant="secondary" onClick={async () => download('tillpoint-business-backup.json', await api('/backup'))}><Download size={17} />{tr("Export business data")}</Button></Card><Card title={tr("Payment connections")} subtitle={tr("A safe boundary for this release")}><div className="connection-row"><span className="mini-icon"><Wallet size={20} /></span><div><strong>{tr("Card & wallet")}</strong><small>{tr("Isolated sandbox adapter")}</small></div><Badge tone="amber">{tr("Sandbox")}</Badge></div><p className="hint">{tr("No real charges, refunds, card collection, or external payment processing. Cash entries record physical payments only.")}</p></Card></div></div><Card title={tr("Coupons")} subtitle={tr("Simple, transparent percentage discounts")} action={<Button variant="secondary" onClick={() => setAddCoupon(true)}><Plus size={16} />{tr("Add coupon")}</Button>}>{couponRows?.length ? <div className="table-wrap"><table><thead><tr><th>{tr("Code")}</th><th>{tr("Discount")}</th><th>{tr("Status")}</th><th /></tr></thead><tbody>{couponRows.map(c => <tr key={c.code}><td><strong>{c.code}</strong></td><td>{c.percent}%</td><td><Badge tone={c.active ? '' : 'neutral'}>{c.active ? 'Active' : 'Inactive'}</Badge></td><td><Button variant="ghost" onClick={async () => {
                  await api('/coupons', 'POST', {
                    ...c,
                    active: c.active ? 0 : 1
                  });
                  reload();
                }}> {c.active ? 'Deactivate' : 'Activate'}</Button></td></tr>)}</tbody></table></div> : <Empty icon={Tag} title={tr("Room for a little incentive")} detail={tr("Create your first coupon. Discounts are checked on the server at checkout.")} />}</Card>{addCoupon && <Modal title={tr("Add coupon")} onClose={() => setAddCoupon(false)}><Form onSubmit={async body => {
        await api('/coupons', 'POST', {
          code: body.code.toUpperCase(),
          percent: Number(body.percent)
        });
        setAddCoupon(false);
        reload();
        notify('Coupon created');
      }}><Field label={tr("Code")} name="code" pattern="[A-Za-z0-9_-]{2,24}" required /><Field label={tr("Discount (%)")} name="percent" type="number" min="1" max="100" required /></Form></Modal>}</>;
}
function OfflinePanel({
  onClose
}) {
  const {
    notify
  } = useApp();
  const [rows, reload] = useLoad(queued);
  const [busy, setBusy] = useState(false),
    [errors, setErrors] = useState({});
  return <Modal title={tr("Offline sale drafts")} onClose={onClose}><p className="hint">{tr("Drafts are not completed sales or receipts. Sync checks the current shift, prices, and stock. Conflicts stay here for review. Your original client ID prevents duplicate sales.")}</p>{rows?.length ? rows.map(row => <div className="queue-row" key={row.client_id}><strong>{row.items.length}{tr("line items")}</strong><small>{row.queued_at}</small>{errors[row.client_id] && <p className="error-text">{errors[row.client_id]}</p>}<Button variant="ghost" onClick={async () => {
        if (confirm('Discard this offline draft?')) {
          await removeQueued(row.client_id);
          reload();
        }
      }}><Trash2 size={15} />{tr("Discard")}</Button></div>) : <Empty icon={CheckCircle2} title={tr("Everything is up to date")} detail={tr("There are no offline drafts waiting to sync.")} />}<Button className="full" disabled={busy || !rows?.length || !navigator.onLine} onClick={async () => {
      setBusy(true);
      const failures = {};
      for (const row of rows) {
        try {
          await api('/sales', 'POST', row);
          await removeQueued(row.client_id);
        } catch (error) {
          failures[row.client_id] = error.message;
        }
      }
      setErrors(failures);
      setBusy(false);
      reload();
      notify(Object.keys(failures).length ? 'Some drafts need review' : 'Drafts synced', Object.keys(failures).length ? 'error' : 'success');
    }}><RefreshCw size={16} />{busy ? 'Syncing…' : 'Sync drafts now'}</Button></Modal>;
}
function Shell() {
  const {
    user,
    settings,
    lang,
    setLang,
    t,
    online,
    onLogout
  } = useApp();
  const [menu, setMenu] = useState(false),
    [offline, setOffline] = useState(false);
  const route = useLocation();
  const navigate = useNavigate();
  useEffect(()=>{if(user.role!=='admin'&&!['/','/register','/held','/shifts'].includes(route.pathname))navigate('/register',{replace:true})},[user.role,route.pathname]);
  useEffect(() => {
    setMenu(false);
    window.scrollTo(0, 0);
  }, [route.pathname]);
  const nav = navigation.filter(([name]) => user.role === 'admin' || ['Register', 'Held bills', 'Shifts'].includes(name));
  return <div className="app-shell"><div className={`sidebar-overlay ${menu ? 'show' : ''}`} onClick={() => setMenu(false)} /><aside className={`sidebar ${menu ? 'open' : ''}`}><Link to="/" className="brand"><span className="brand-icon"><ScanLine /></span>tillpoint<span className="brand-dot">.</span></Link><div className="store-switch"><span><Store size={19} /></span><div><strong>{settings.store_name || 'Your store'}</strong><small>{t('Store workspace')}</small></div><ChevronDown size={15} /></div><span className="nav-label">{user.role==='admin'?'ADMIN PANEL':'CASHIER PANEL'}</span><nav>{nav.map(([name, to, Icon], i) => <React.Fragment key={to}>{name === 'Reports' && <span className="nav-label nav-break">{tr("MANAGE & GROW")}</span>}<NavLink end={to === '/'} to={to}><Icon size={19} /><span>{t(name)}</span>{name === 'Register' && <span className="nav-shortcut">{tr("POS")}</span>}</NavLink></React.Fragment>)}</nav><div className="sidebar-bottom"><div className="help-note"><span className="mini-icon"><Sparkles size={18} /></span><strong>{tr("A little less busywork.")}</strong><p>{tr("A little more business.")}</p></div><div className="profile"><span className="avatar">{user.name[0]}</span><div><strong>{user.name}</strong><small>{user.role === 'admin' ? 'Store administrator' : 'Cashier'}</small></div><button className="icon-btn" aria-label="Sign out" onClick={onLogout}><LogOut size={17} /></button></div></div></aside><div className="workspace"><header className="topbar"><div><button className="icon-btn mobile-menu" aria-label="Open navigation" onClick={() => setMenu(true)}><Menu size={21} /></button><span className="breadcrumb">{tr("Workspace")}<ChevronRight size={14} /> <strong>{t(navigation.find(n => n[1] === route.pathname)?.[0] || 'Overview')}</strong></span></div><div className="topbar-actions"><button className="connection" onClick={() => setOffline(true)}>{online ? <Wifi size={15} /> : <WifiOff size={15} />}<span>{online ? 'Online' : 'Offline'}</span><span className={`online-dot ${online ? '' : 'off'}`} /></button><span className="divider" /><button className="language" onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}><Globe size={16} />{lang === 'en' ? 'العربية' : 'English'}</button><span className="avatar small">{user.name[0]}</span></div></header><main className="main-content"><Routes><Route path="/" element={user.role === 'admin' ? <Overview /> : <Register />} /><Route path="/register" element={<Register />} /><Route path="/products" element={user.role === 'admin' ? <Products /> : <NoAccess />} /><Route path="/insights" element={user.role==='admin'?<Insights/>:<NoAccess/>}/><Route path="/loyalty" element={user.role==='admin'?<Loyalty/>:<NoAccess/>}/><Route path="/pulse" element={user.role==='admin'?<Pulse/>:<NoAccess/>}/><Route path="/crm" element={user.role==='admin'?<Crm/>:<NoAccess/>}/><Route path="/integrations" element={user.role==='admin'?<Integrations/>:<NoAccess/>}/><Route path="/orders" element={user.role === 'admin' ? <Orders /> : <NoAccess />} /><Route path="/purchasing" element={user.role === 'admin' ? <Purchasing /> : <NoAccess />} /><Route path="/inventory" element={user.role === 'admin' ? <Inventory /> : <NoAccess />} /><Route path="/customers" element={user.role === 'admin' ? <Customers /> : <NoAccess />} /><Route path="/sales" element={user.role === 'admin' ? <Sales /> : <NoAccess />} /><Route path="/held" element={<Held />} /><Route path="/shifts" element={<Shifts />} /><Route path="/shift-control" element={user.role==='admin'?<ShiftControl/>:<NoAccess/>}/><Route path="/closeout" element={user.role==='admin'?<Closeout/>:<NoAccess/>}/><Route path="/reports" element={user.role === 'admin' ? <Reports /> : <NoAccess />} /><Route path="/team" element={user.role === 'admin' ? <Team /> : <NoAccess />} /><Route path="/maintenance" element={user.role==='admin'?<SelectiveCleanup/>:<NoAccess/>}/><Route path="/settings" element={user.role === 'admin' ? <SettingsPage /> : <NoAccess />} /><Route path="*" element={<Empty title={tr("Page not found")} action={<Link to="/">{tr("Return to overview")}</Link>} />} /></Routes><footer className="workspace-footer"><span>tillpoint<span>.</span>{tr("A clearer counter.")}</span><span>{tr("Made for the everyday.")}</span></footer></main></div>{offline && <OfflinePanel onClose={() => setOffline(false)} />}</div>;
}
function NoAccess() {
  return <Empty icon={ShieldCheck} title={tr("Administrator access required")} detail={tr("Your account does not have permission to open this page.")} />;
}

/** End-of-day admin review. All values come from recorded server transactions, never UI estimates. */
function Closeout(){
  const {money,notify}=useApp();const [day,setDay]=useState(new Date().toISOString().slice(0,10));
  const [data,,error]=useLoad(()=>api(`/reports/closeout?day=${day}`),[day]);
  return <><Header title="End-of-day review" description="Review cashier totals, physical cash, and every shift before signing off."><input className="date-input" type="date" aria-label="Review date" value={day} onChange={e=>setDay(e.target.value)}/><Button variant="secondary" disabled={!data} onClick={()=>saveExcel(`/reports/closeout.xlsx?day=${day}&lang=${document.documentElement.lang}`,'tillpoint-closeout.xlsx',notify)}><Download size={16}/>Export closeout</Button></Header><LoadError error={error}/><Card title="Cashier totals" subtitle="Selected day, UTC. Sales include tax; refunds shown separately.">{data?.cashiers.length?<div className="table-wrap"><table><thead><tr><th>Cashier</th><th>Sales</th><th>Gross sales</th><th>Refunds</th><th>Net after returns</th></tr></thead><tbody>{data.cashiers.map(c=><tr key={c.id}><td><strong>{c.name}</strong></td><td>{c.sales}</td><td>{money(c.revenue)}</td><td>{money(c.refunds)}</td><td className="strong">{money(c.revenue-c.refunds)}</td></tr>)}</tbody></table></div>:<Empty/>}</Card><Card title="Drawer reconciliation" subtitle="Open shifts must be counted and closed by their cashier.">{data?.shifts.length?<div className="table-wrap"><table><thead><tr><th>Shift / cashier</th><th>Opening</th><th>Cash sales</th><th>Cash returns</th><th>Expected</th><th>Counted</th><th>Variance</th><th>Status</th></tr></thead><tbody>{data.shifts.map(s=>{const expected=s.expected_cash_cents??s.opening_cash_cents+s.cash_sales-s.cash_returns;return <tr key={s.id}><td><strong>#{s.id} · {s.cashier}</strong></td><td>{money(s.opening_cash_cents)}</td><td>{money(s.cash_sales)}</td><td>{money(s.cash_returns)}</td><td>{money(expected)}</td><td>{s.counted_cash_cents===null?'—':money(s.counted_cash_cents)}</td><td>{s.counted_cash_cents===null?'—':<Badge tone={s.counted_cash_cents===expected?'':'amber'}>{money(s.counted_cash_cents-expected)}</Badge>}</td><td><Badge tone={s.closed_at?'neutral':'amber'}>{s.closed_at?'Closed':'Still open'}</Badge></td></tr>})}</tbody></table></div>:<Empty icon={Wallet} title="No shifts on this day" detail="Choose another date or open a new shift at the register."/>}</Card></>;
}

function App() {
  const [session, setUser] = useState(currentSession()),
    [settings, setSettings] = useState({}),
    [lang, setLanguage] = useState(localStorage.getItem('tillpoint-language') || 'en'),
    [online, setOnline] = useState(navigator.onLine),
    [toast, setToast] = useState(null);
  const notify = (text, type = 'success') => {
    setToast({
      text,
      type
    });
    setTimeout(() => setToast(null), 6500);
  };
  const loadSettings = async () => {
    try {
      const data = await api('/settings');
      setSettings(data);
      await cache('settings', data);
    } catch {
      setSettings((await cached('settings')) || {});
    }
  };
  useEffect(() => {
    if (session) loadSettings();
  }, [session]);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
    };
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('tillpoint-language', lang);
  }, [lang]);
  const money = value => {
    try {
      return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-EG', {
        style: 'currency',
        currency: settings.currency || 'EGP',
        maximumFractionDigits: 2
      }).format((value || 0) / 100);
    } catch {
      return `${((value || 0) / 100).toFixed(2)} ${settings.currency || 'EGP'}`;
    }
  };
  const onLogout = async () => {
    if ((await queued()).length && !confirm('Offline drafts remain on this device. Sign out without syncing?')) return;
    setSession(null);
    setUser(null);
    setSettings({});
  };
  return <Context.Provider value={{
    user: session?.user,
    settings,
    loadSettings,
    lang,
    setLang: value => {
      document.documentElement.lang = value;
      document.documentElement.dir = value === 'ar' ? 'rtl' : 'ltr';
      setLanguage(value);
    },
    t: text => lang === 'ar' ? arabic[text] || labels[text] || text : text,
    money,
    notify,
    online,
    onLogout
  }}>{session ? <Shell /> : <Access onLogin={setUser} />}{toast && <div role="status" className={`toast ${toast.type}`}>{toast.type === 'error' ? <AlertCircle size={19} /> : <CheckCircle2 size={19} />}<span>{toast.text}</span><button aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={16} /></button></div>}</Context.Provider>;
}
document.documentElement.dataset.theme = localStorage.getItem('tillpoint-theme') || 'light';
document.documentElement.lang = localStorage.getItem('tillpoint-language') || 'en';
createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>);
if ('serviceWorker' in navigator && import.meta.env.PROD) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
