import { useState } from 'react'
import { ArrowRight, ArrowUpLeft, ArrowDownLeft, CalendarClock, CircleDollarSign, FileClock, Pencil, Plus, Printer } from 'lucide-react'
import type { ArchiveCycle, Customer, Transaction } from '../../types/ledger.types'
import { invoiceBalances } from '../../services/ledger/ledgerEngine'
import { PartialPaymentModal } from './PartialPaymentModal'
import { InvoicePdfModal } from './InvoicePdfModal'
import { money } from '../shared'

export const CustomerDetailView = ({ customer, shopName, transactions, archives, balance, onBack, onNewTransaction, onEditInvoice, onPayInvoice, onPayAll, onCloseCycle }: {
  customer: Customer
  shopName: string
  transactions: Transaction[]
  archives: ArchiveCycle[]
  balance: { debt: number; paid: number; remaining: number }
  onBack: () => void
  onNewTransaction: (type: 'debt' | 'payment') => void
  onEditInvoice: (transaction: Transaction) => void
  onPayInvoice: (invoiceId: string, amount: number, createdAt?: string, note?: string) => void
  onPayAll: () => void
  onCloseCycle: () => void
}) => {
  const [partialPayment, setPartialPayment] = useState<{ invoice: Transaction; remaining: number } | null>(null)
  const [pdfSummary, setPdfSummary] = useState<ReturnType<typeof invoiceBalances>[number] | null>(null)
  const ratio = customer.creditLimit ? balance.remaining / customer.creditLimit : 0
  const level = ratio >= 0.9 ? 'critical' : ratio >= 0.7 ? 'warning' : 'healthy'
  const invoices = invoiceBalances(transactions)
  const payments = transactions.filter(transaction => transaction.type === 'payment')
  return <div className="detail-view">
    <button className="back-link" onClick={onBack}><ArrowRight size={17} /> العودة إلى الزبائن</button>
    <section className="detail-profile"><div className="large-avatar">{customer.name.slice(0, 1)}</div><div className="profile-info"><h2>{customer.name}</h2><p dir="ltr">{customer.phone || 'لا يوجد رقم هاتف'}</p><span className="cycle-badge"><CalendarClock size={14} /> حساب {customer.cycle === 'weekly' ? 'أسبوعي' : 'شهري'}</span></div><div className="profile-actions"><button className="button button-quiet" onClick={onCloseCycle}>إغلاق الدورة</button><button className="button button-primary" onClick={() => onNewTransaction('debt')}><Plus size={17} /> تسجيل دين</button></div></section>
    <div className="detail-metrics"><article><span>إجمالي الدين</span><strong>{money(balance.debt)}</strong><ArrowUpLeft className="metric-icon amber" size={18} /></article><article><span>الصافي المسدد</span><strong>{money(balance.paid)}</strong><ArrowDownLeft className="metric-icon teal" size={18} /></article><article className={`remaining-metric ${level}`}><span>المتبقي الفعلي</span><strong>{money(balance.remaining)}</strong><CircleDollarSign className={`metric-icon ${level}`} size={18} /></article></div>
    {customer.creditLimit > 0 && <div className={`credit-meter ${level}`}><div className="meter-label"><span>سقف الدين</span><strong>{money(customer.creditLimit)} <small>— {Math.round(ratio * 100)}٪ مستخدم</small></strong></div><div className="progress-track"><span className={level} style={{ width: `${Math.min(ratio * 100, 100)}%` }} /></div></div>}
    <section className="content-card history-card invoice-history-card">
      <div className="section-heading inside">
        <div><h3>فواتير الزبون</h3><p>كل فاتورة مع أصنافها، تاريخها، وإجماليها</p></div>
        <div className="heading-actions">
          <button className="button button-outline" onClick={() => onNewTransaction('payment')}><ArrowDownLeft size={17} /> تسجيل سداد</button>
          {balance.remaining > 0 && <button className="button button-primary" onClick={onPayAll}>سداد كامل الحساب</button>}
        </div>
      </div>
      {invoices.length ? <div className="invoice-list">{invoices.map(({ invoice, paid, remaining, payments: invoicePayments }) => <article className="invoice-card" key={invoice.id}>
        <header className="invoice-card-heading">
          <div><strong>فاتورة دين</strong><small>{new Date(invoice.createdAt).toLocaleDateString('ar-YE', { year: 'numeric', month: 'long', day: 'numeric' })}</small></div>
          <div className="invoice-heading-actions"><span className={`invoice-status ${remaining === 0 ? 'paid' : ''}`}>{remaining === 0 ? 'مسددة بالكامل' : `المتبقي ${money(remaining)}`}</span><button className="button button-quiet invoice-print-button" onClick={() => setPdfSummary({ invoice, paid, remaining, payments: invoicePayments })}><Printer size={15} /> طباعة فاتورة</button></div>
        </header>
        {invoice.items.length
          ? <div className="invoice-items">{invoice.items.map((item, index) => <div className="invoice-line" key={`${item.productId ?? item.productName}-${index}`}><strong>{item.productName}</strong><span>الكمية: {item.qty} × {money(item.unitPriceAtTime)}</span><b>{money(item.total)}</b></div>)}</div>
          : <div className="legacy-invoice"><span>دين قديم بدون تفاصيل</span><button className="button button-quiet" onClick={() => onEditInvoice(invoice)}><Pencil size={15} /> إضافة التفاصيل</button></div>}
        {invoice.note && <p className="invoice-note">ملاحظة: {invoice.note}</p>}
        <footer className="invoice-card-footer">
          <span>الإجمالي</span><strong>{money(invoice.amount)}</strong>
          <span>المسدّد: {money(paid)}</span><span className="invoice-remaining">المتبقي: {money(remaining)}</span>
          {remaining > 0 && <div className="invoice-payment-actions"><button className="button button-outline" onClick={() => setPartialPayment({ invoice, remaining })}>سداد جزء</button><button className="button button-primary" onClick={() => onPayInvoice(invoice.id, remaining)}>سداد كامل</button></div>}
        </footer>
        {!!invoicePayments.length && <div className="invoice-payment-history"><strong>سجل السداد على هذه الفاتورة</strong>{invoicePayments.map(({ transaction: payment, amount }) => <div key={payment.id}><span>{new Date(payment.createdAt).toLocaleString('ar-YE', { dateStyle: 'medium', timeStyle: 'short' })}{payment.note ? ` • ${payment.note}` : ''}</span><b>{money(amount)}</b></div>)}</div>}
      </article>)}</div> : <div className="empty-state compact"><FileClock size={28} /><strong>لا توجد فواتير بعد</strong><p>سجّل أول فاتورة مفصلة لتظهر هنا.</p></div>}
      <div className="invoice-grand-total"><span>إجمالي المتبقي من جميع الديون</span><strong>{money(balance.remaining)}</strong></div>
    </section>
    <section className="content-card history-card"><div className="section-heading inside"><div><h3>سجل السداد</h3><p>الدفعات المسجلة لهذا الزبون</p></div></div>
      {payments.length ? <div className="history-list">{payments.map(payment => <article className="history-row" key={payment.id}><span className="history-icon payment"><ArrowDownLeft size={17} /></span><div className="history-description"><strong>{payment.invoiceId ? 'سداد فاتورة' : 'سداد'}</strong><small>{new Date(payment.createdAt).toLocaleDateString('ar-YE', { year: 'numeric', month: 'long', day: 'numeric' })}{payment.note ? ` • ${payment.note}` : ''}</small></div><strong className="paid-amount">− {money(payment.amount)}</strong></article>)}</div> : <div className="empty-state compact"><strong>لا توجد عمليات سداد بعد</strong><p>ستظهر الدفعات هنا بعد تسجيلها.</p></div>}
    </section>
    {archives.length > 0 && <section className="archive-note"><FileClock size={18} /><span>تم إغلاق {archives.length.toLocaleString('ar-YE')} دورة حساب سابقة، وآخر رصيد مرحّل {money(archives[0].remaining)}.</span></section>}
    {partialPayment && <PartialPaymentModal customer={customer} invoice={partialPayment.invoice} remaining={partialPayment.remaining} onSave={input => onPayInvoice(input.invoiceId, input.amount, input.createdAt, input.note)} onClose={() => setPartialPayment(null)} />}
    {pdfSummary && <InvoicePdfModal customer={customer} shopName={shopName} summary={pdfSummary} onClose={() => setPdfSummary(null)} />}
  </div>
}
