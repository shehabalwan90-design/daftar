import { useMemo, useState } from 'react'
import {
  AlertOctagon,
  ArrowLeft,
  Crown,
  FileBarChart2,
  Mic2,
  PackageX,
  Pencil,
  Plus,
  Search,
  TrendingUp,
  TriangleAlert,
  UsersRound,
} from 'lucide-react'
import type { Customer, Product } from '../../types/ledger.types'
import { matchesCustomerSearch } from '../../services/customers/customerName'
import type { DashboardMetrics, DebtorRating } from '../../services/ledger/ledgerEngine'
import { getExpiryAlert, getStockAlert } from '../../services/inventory/inventoryEngine'
import { HeaderStats } from '../layout/HeaderStats'
import { DebtorRatingBadge, useMoney } from '../shared'

export interface CustomerWithBalance extends Customer {
  debt: number
  paid: number
  remaining: number
  rating: DebtorRating
}

export const DashboardView = ({
  customers,
  products,
  metrics,
  onCustomers,
  onProducts,
  onDailyReport,
  onSelectCustomer,
  onEditCustomer,
  onAddCustomer,
  onVoice,
  onAddTransaction,
}: {
  customers: CustomerWithBalance[]
  products: Product[]
  metrics: DashboardMetrics
  onCustomers: () => void
  onProducts: () => void
  onDailyReport: () => void
  onSelectCustomer: (id: string) => void
  onEditCustomer: (customer: Customer) => void
  onAddCustomer: () => void
  onVoice: () => void
  onAddTransaction: () => void
}) => {
  const fmt = useMoney()
  const [search, setSearch] = useState('')
  const query = search.trim()
  const matches = useMemo(() => query ? customers.filter(customer => matchesCustomerSearch(customer, query)) : [], [customers, query])
  const alerts = customers.filter(customer => customer.creditLimit > 0 && customer.remaining / customer.creditLimit >= 0.7)
  const debtors = [...customers].filter(customer => customer.remaining > 0).sort((a, b) => b.remaining - a.remaining)
  const biggestDebtor = debtors[0]
  const topDebtors = debtors.slice(0, 5)
  const inventoryAlerts = useMemo(() => {
    const stockIssues = products.filter(p => p.active && getStockAlert(p)?.level && getStockAlert(p)!.level !== 'ok').length
    const expiryIssues = products.filter(p => {
      const alert = p.active ? getExpiryAlert(p) : null
      return alert && alert.level !== 'ok'
    }).length
    return { stockIssues, expiryIssues, total: stockIssues + expiryIssues }
  }, [products])

  return (
    <>
      <div className="dashboard-search">
        <label className="search-field" htmlFor="dashboard-customer-search">
          <Search size={19} />
          <input
            id="dashboard-customer-search"
            aria-label="ابحث عن زبون بالاسم أو رقم الهاتف"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="ابحث باسم الزبون أو رقم الهاتف..."
            autoComplete="off"
          />
        </label>
        {query && (
          <div className="dashboard-search-results" role="listbox" aria-label="نتائج البحث عن الزبائن">
            {matches.map(customer => (
              <button key={customer.id} className="dashboard-search-result" onClick={() => onSelectCustomer(customer.id)} role="option" aria-selected="false">
                <span className="customer-avatar">{customer.name.slice(0, 1)}</span>
                <span>
                  <strong className="name-with-rating">{customer.name} <DebtorRatingBadge color={customer.rating.color} label={customer.rating.label} /></strong>
                  <small dir="ltr">{customer.phone || 'لا يوجد رقم هاتف'}</small>
                  <small>المتبقي: {fmt(customer.remaining)}</small>
                </span>
                <ArrowLeft size={17} />
              </button>
            ))}
            {!matches.length && (
              <div className="dashboard-search-empty">
                <span>لا توجد نتائج مطابقة.</span>
                <button className="text-button" onClick={onAddCustomer}>إضافة زبون جديد</button>
              </div>
            )}
          </div>
        )}
      </div>

      <HeaderStats metrics={metrics} />

      <div className="dashboard-layout">
        {metrics.overdue30.length > 0 && (
          <section className="overdue-30-banner" aria-label="ديون متأخرة أكثر من ٣٠ يوماً">
            <div className="overdue-30-header">
              <span className="overdue-30-icon"><AlertOctagon size={20} /></span>
              <div>
                <strong>ديون متأخرة أكثر من ٣٠ يوماً ({metrics.overdue30.length.toLocaleString('ar-YE')})</strong>
                <p>هذه الحسابات تجاوزت ٣٠ يوماً دون سداد كامل</p>
              </div>
            </div>
            <div className="overdue-30-list">
              {metrics.overdue30.map(item => (
                <div key={item.customer.id} className="overdue-30-row clickable-row" onClick={() => onSelectCustomer(item.customer.id)}>
                  <div>
                    <strong>{item.customer.name}</strong>
                    <small dir="ltr">{item.customer.phone || 'لا يوجد رقم هاتف'}</small>
                  </div>
                  <div className="inline-row-actions">
                    <div className="overdue-30-meta">
                      <span className="overdue-days">منذ {item.daysOverdue.toLocaleString('ar-YE')} يوم</span>
                      <strong>{fmt(item.overdueAmount)}</strong>
                    </div>
                    <button
                      type="button"
                      className="button button-outline tiny-btn"
                      onClick={e => { e.stopPropagation(); onEditCustomer(item.customer) }}
                    >
                      <Pencil size={13} /> تعديل
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {biggestDebtor && (
          <div className="biggest-debtor-card" onClick={() => onSelectCustomer(biggestDebtor.id)} role="button" tabIndex={0}>
            <span className="biggest-debtor-icon"><Crown size={22} /></span>
            <div className="biggest-debtor-info">
              <small>أكبر مدين في المحل</small>
              <strong className="name-with-rating">
                {biggestDebtor.name}
                <DebtorRatingBadge color={biggestDebtor.rating.color} label={biggestDebtor.rating.label} />
              </strong>
              {biggestDebtor.phone && <span dir="ltr">{biggestDebtor.phone}</span>}
            </div>
            <div className="biggest-debtor-amount">
              <small>المبلغ المتبقي</small>
              <strong>{fmt(biggestDebtor.remaining)}</strong>
            </div>
            <button
              type="button"
              className="button button-outline tiny-btn"
              onClick={e => { e.stopPropagation(); onEditCustomer(biggestDebtor) }}
            >
              <Pencil size={14} /> تعديل
            </button>
            <ArrowLeft size={18} />
          </div>
        )}

        {alerts.length > 0 && (
          <div className="alert-banner">
            <span className="alert-icon"><TriangleAlert size={20} /></span>
            <div>
              <strong>تنبيه بشأن سقف الدين</strong>
              <p>{alerts.length} زبائن اقتربوا من سقف حسابهم أو تجاوزوه. راجع حساباتهم قبل تسجيل دين جديد.</p>
            </div>
            <button onClick={onCustomers}>عرض الزبائن <ArrowLeft size={16} /></button>
          </div>
        )}
        {inventoryAlerts.total > 0 && (
          <div className="alert-banner">
            <span className="alert-icon"><PackageX size={20} /></span>
            <div>
              <strong>تنبيه المخزون والصلاحية</strong>
              <p>
                {inventoryAlerts.stockIssues > 0 ? `${inventoryAlerts.stockIssues} منتجات منخفضة أو نافدة` : ''}
                {inventoryAlerts.stockIssues > 0 && inventoryAlerts.expiryIssues > 0 ? ' • ' : ''}
                {inventoryAlerts.expiryIssues > 0 ? `${inventoryAlerts.expiryIssues} منتجات قريبة الانتهاء أو منتهية` : ''}
              </p>
            </div>
            <button onClick={onProducts}>فحص المخزون <ArrowLeft size={16} /></button>
          </div>
        )}

        <section className="welcome-panel">
          <div className="welcome-copy">
            <span className="welcome-kicker">دفتر محلك بين يديك</span>
            <h2>حسابات واضحة، وراحة بال أكبر</h2>
            <p>سجّل الديون والسداد، وتابع رصيد كل زبون من مكان واحد.</p>
            <div className="welcome-actions">
              <button className="button button-light" onClick={onAddTransaction}><Plus size={17} /> حركة جديدة</button>
              <button className="button button-outline-light" onClick={onVoice}><Mic2 size={17} /> اسأل المساعد الذكي</button>
              <button className="button button-outline-light" onClick={onDailyReport}><FileBarChart2 size={17} /> تقرير اليوم</button>
            </div>
          </div>
          <div className="welcome-art" aria-hidden="true">
            <div className="art-circle"><span>د</span></div>
            <div className="art-card art-card-one"><TrendingUp size={18} /><span>حسابات منظّمة</span></div>
            <div className="art-card art-card-two"><UsersRound size={18} /><span>زبائنك في مكان واحد</span></div>
          </div>
        </section>

        <div className="section-heading">
          <div>
            <h2>حسابات تحتاج متابعة</h2>
            <p>أعلى الأرصدة المتبقية على زبائنك</p>
          </div>
          <button className="text-button" onClick={onCustomers}>كل الزبائن <ArrowLeft size={16} /></button>
        </div>

        {topDebtors.length ? (
          <section className="debtor-list">
            {topDebtors.map(customer => {
              const ratio = customer.creditLimit ? customer.remaining / customer.creditLimit : 0
              const level = ratio >= 0.9 ? 'critical' : ratio >= 0.7 ? 'warning' : 'healthy'
              return (
                <article className="debtor-row clickable-row" key={customer.id} onClick={() => onSelectCustomer(customer.id)}>
                  <span className="customer-avatar">{customer.name.slice(0, 1)}</span>
                  <div className="debtor-info">
                    <strong className="name-with-rating">
                      {customer.name}
                      {customer.blocked && <span className="blocked-pill">ممنوع</span>}
                      <DebtorRatingBadge color={customer.rating.color} label={customer.rating.label} />
                    </strong>
                    <small dir={customer.phone ? 'ltr' : undefined}>{customer.phone || (customer.cycle === 'weekly' ? 'حساب أسبوعي' : 'حساب شهري')}</small>
                  </div>
                  <div className="limit-progress">
                    <div className="progress-track"><span className={level} style={{ width: `${Math.min(ratio * 100, 100)}%` }} /></div>
                    <small>{Math.round(ratio * 100)}٪ من السقف</small>
                  </div>
                  <strong className="debtor-balance">{fmt(customer.remaining)}</strong>
                  <button
                    type="button"
                    className="button button-outline tiny-btn"
                    onClick={e => { e.stopPropagation(); onEditCustomer(customer) }}
                  >
                    <Pencil size={14} /> تعديل
                  </button>
                  <span className={`status-dot ${customer.rating.color}`} title={customer.rating.label} />
                </article>
              )
            })}
          </section>
        ) : (
          <div className="empty-state">
            <span>✨</span>
            <strong>أحسنت! لا توجد مبالغ متأخرة</strong>
            <p>ستظهر الحسابات هنا عند تسجيل دين جديد.</p>
          </div>
        )}

        <div className="dashboard-bottom">
          <div className="mini-info-card">
            <span className="mini-icon teal"><UsersRound size={20} /></span>
            <div>
              <strong>{customers.length.toLocaleString('ar-YE')} زبائن</strong>
              <small>مسجلون في دفترك</small>
            </div>
            <button className="icon-button" onClick={onCustomers} aria-label="قائمة الزبائن"><ArrowLeft size={18} /></button>
          </div>
          <div className="mini-info-card">
            <span className="mini-icon gold"><TrendingUp size={20} /></span>
            <div>
              <strong>{customers.filter(customer => customer.remaining === 0).length.toLocaleString('ar-YE')} حسابات مسددة</strong>
              <small>زبائن بلا رصيد متبقٍ</small>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
