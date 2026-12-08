import { useMemo, useState } from 'react'
import { ArrowLeft, Calendar, CirclePlus, Pencil, Search, UserRound, Users } from 'lucide-react'
import type { Customer, DateFilterMode, Transaction } from '../../types/ledger.types'
import { matchesCustomerSearch } from '../../services/customers/customerName'
import { filterTransactionsByDate, invoiceBalances } from '../../services/ledger/ledgerEngine'
import { DebtorRatingBadge, useMoney } from '../shared'
import type { CustomerWithBalance } from '../dashboard/DashboardView'

const dateFilterOptions: Array<{ id: DateFilterMode; label: string }> = [
  { id: 'all', label: 'الكل' },
  { id: 'today', label: 'اليوم' },
  { id: 'week', label: 'هذا الأسبوع' },
  { id: 'month', label: 'هذا الشهر' },
  { id: 'custom', label: 'تاريخ محدد' },
]

export const CustomersListView = ({
  customers,
  transactions,
  onSelect,
  onEditCustomer,
  onEditInvoice,
  onAdd,
  onVoice,
}: {
  customers: CustomerWithBalance[]
  transactions: Transaction[]
  onSelect: (id: string) => void
  onEditCustomer: (customer: Customer) => void
  onEditInvoice: (transaction: Transaction) => void
  onAdd: () => void
  onVoice: () => void
}) => {
  const fmt = useMoney()
  const [search, setSearch] = useState('')
  const [dateFilter, setDateFilter] = useState<DateFilterMode>('all')
  const [customDate, setCustomDate] = useState('')

  const filteredCustomers = useMemo(
    () => customers.filter(customer => matchesCustomerSearch(customer, search)),
    [customers, search],
  )

  const filteredDateDebts = useMemo(() => {
    if (dateFilter === 'all') return []
    const customerMap = new Map(customers.map(customer => [customer.id, customer]))
    const matchingCustomerIds = new Set(filteredCustomers.map(customer => customer.id))
    const allBalances = new Map(
      invoiceBalances(transactions).map(summary => [summary.invoice.id, summary]),
    )
    return filterTransactionsByDate(
      transactions.filter(tx => tx.type === 'debt' && (!search.trim() || matchingCustomerIds.has(tx.customerId))),
      dateFilter,
      customDate,
    )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(tx => ({
        tx,
        customer: customerMap.get(tx.customerId),
        summary: allBalances.get(tx.id),
      }))
      .filter(entry => entry.customer)
  }, [customers, customDate, dateFilter, filteredCustomers, search, transactions])

  const filteredDateTotal = filteredDateDebts.reduce((sum, entry) => sum + entry.tx.amount, 0)

  return (
    <section className="content-card">
      <div className="section-heading inside">
        <div>
          <h2>دفتر الزبائن</h2>
          <p>تابع رصيد كل زبون وحسابه بالتفصيل مع إمكانية التعديل المباشر</p>
        </div>
        <div className="heading-actions">
          <button className="button button-quiet" onClick={onVoice}><span>🎙️</span> تسجيل بالصوت</button>
          <button className="button button-primary" onClick={onAdd}><CirclePlus size={17} /> زبون جديد</button>
        </div>
      </div>

      <div className="customers-toolbar">
        <label className="search-field customer-search">
          <Search size={18} />
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="ابحث بالاسم أو رقم الهاتف..." />
        </label>
        <div className="date-filter-bar" role="group" aria-label="تصفية الديون بالتاريخ">
          <Calendar size={16} />
          {dateFilterOptions.map(option => (
            <button
              key={option.id}
              type="button"
              className={`date-filter-chip ${dateFilter === option.id ? 'active' : ''}`}
              onClick={() => setDateFilter(option.id)}
            >
              {option.label}
            </button>
          ))}
          {dateFilter === 'custom' && (
            <input
              type="date"
              className="date-filter-input"
              aria-label="اختر تاريخاً محدداً"
              value={customDate}
              onChange={event => setCustomDate(event.target.value)}
            />
          )}
        </div>
      </div>

      {dateFilter !== 'all' ? (
        <div className="date-debts-results">
          <div className="date-debts-summary">
            <span>ديون الفترة المحددة ({filteredDateDebts.length.toLocaleString('ar-YE')} فواتير)</span>
            <strong>{fmt(filteredDateTotal)}</strong>
          </div>
          {filteredDateDebts.length ? (
            <div className="date-debts-list">
              {filteredDateDebts.map(({ tx, customer, summary }) => customer && (
                <div key={tx.id} className="customer-table-row date-debt-row clickable-row" onClick={() => onSelect(customer.id)}>
                  <span className="table-customer">
                    <span className={`customer-avatar ${customer.rating.color}`}>{customer.name.slice(0, 1)}</span>
                    <span>
                      <strong className="name-with-rating">
                        {customer.name}
                        {customer.blocked && <span className="blocked-pill">ممنوع من الدين</span>}
                        <DebtorRatingBadge color={customer.rating.color} label={customer.rating.label} />
                      </strong>
                      <small dir="ltr">{customer.phone || 'لا يوجد رقم هاتف'}</small>
                      <small>
                        {new Date(tx.createdAt).toLocaleString('ar-YE', { dateStyle: 'medium', timeStyle: 'short' })}
                        {tx.items.length ? ` • ${tx.items.map(i => i.productName).join('، ')}` : tx.note ? ` • ${tx.note}` : ''}
                      </small>
                    </span>
                  </span>
                  <span>
                    <strong className="balance-text warning">{fmt(tx.amount)}</strong>
                    <small className="limit-percent">المتبقي: {fmt(summary?.remaining ?? tx.amount)}</small>
                  </span>
                  <div className="inline-row-actions">
                    <button
                      type="button"
                      className="button button-outline tiny-btn"
                      onClick={event => {
                        event.stopPropagation()
                        onEditInvoice(tx)
                      }}
                    >
                      <Pencil size={14} /> تعديل
                    </button>
                    <ArrowLeft size={17} className="row-arrow" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state compact">
              <Calendar size={26} />
              <strong>لا توجد ديون مسجلة في هذه الفترة</strong>
              <p>اختر فترة زمنية أخرى أو ارجع لقائمة «الكل».</p>
            </div>
          )}
        </div>
      ) : (
        <div className="customer-table">
          <div className="customer-table-head">
            <span>الزبون</span>
            <span>الدورة</span>
            <span>سقف الدين</span>
            <span>المتبقي</span>
            <span>إجراء</span>
          </div>
          {filteredCustomers.map(customer => {
            const ratio = customer.creditLimit ? customer.remaining / customer.creditLimit : 0
            const status = customer.remaining === 0 ? 'settled' : ratio >= 0.9 ? 'critical' : ratio >= 0.7 ? 'warning' : 'healthy'
            return (
              <div className="customer-table-row clickable-row" key={customer.id} onClick={() => onSelect(customer.id)}>
                <span className="table-customer">
                  <span className={`customer-avatar ${status}`}>{customer.name.slice(0, 1)}</span>
                  <span>
                    <strong className="name-with-rating">
                      {customer.name}
                      {customer.blocked && <span className="blocked-pill">ممنوع من الدين</span>}
                      <DebtorRatingBadge color={customer.rating.color} label={customer.rating.label} />
                    </strong>
                    <small dir="ltr">{customer.phone || '—'}</small>
                  </span>
                </span>
                <span className="cycle-badge">{customer.cycle === 'weekly' ? 'أسبوعي' : 'شهري'}</span>
                <span className="muted-value">{fmt(customer.creditLimit)}</span>
                <span>
                  <strong className={`balance-text ${status}`}>{fmt(customer.remaining)}</strong>
                  <small className="limit-percent">{customer.creditLimit ? `${Math.round(ratio * 100)}٪ من السقف` : 'بلا سقف محدد'}</small>
                </span>
                <div className="inline-row-actions">
                  <button
                    type="button"
                    className="button button-outline tiny-btn"
                    onClick={event => {
                      event.stopPropagation()
                      onEditCustomer(customer)
                    }}
                  >
                    <Pencil size={14} /> تعديل
                  </button>
                  <ArrowLeft size={17} className="row-arrow" />
                </div>
              </div>
            )
          })}
          {!filteredCustomers.length && (
            <div className="empty-state">
              <UserRound size={30} />
              <strong>{customers.length ? 'لا توجد نتائج' : 'دفترك بانتظار أول زبون'}</strong>
              <p>{customers.length ? 'جرّب البحث باسم مختلف.' : 'أضف زبائنك وابدأ بتنظيم حساباتهم.'}</p>
              {!customers.length && (
                <button className="button button-primary" onClick={onAdd}>
                  <Users size={17} /> إضافة زبون
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
