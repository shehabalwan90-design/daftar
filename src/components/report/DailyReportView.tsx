import { useMemo, useRef, useState } from 'react'
import { Calendar, Download, FileBarChart2, Printer, Share2 } from 'lucide-react'
import type { CashSale, Customer, Product, Transaction } from '../../types/ledger.types'
import { computeDailyReport } from '../../services/inventory/inventoryEngine'
import { invoicePdfBlob, printDocumentElement } from '../../services/invoices/invoicePdf'
import { localDateKey } from '../../services/ledger/ledgerEngine'
import { useMoney } from '../shared'

export const DailyReportView = ({
  shopName,
  transactions,
  cashSales,
  products,
  customers,
  onToast,
}: {
  shopName: string
  transactions: Transaction[]
  cashSales: CashSale[]
  products: Product[]
  customers: Customer[]
  onToast: (message: string) => void
}) => {
  const fmt = useMoney()
  const [dateInput, setDateInput] = useState(localDateKey())
  const [busyPdf, setBusyPdf] = useState(false)
  const reportRef = useRef<HTMLDivElement>(null)

  const targetDate = useMemo(() => {
    const [y, m, d] = dateInput.split('-').map(Number)
    return new Date(y, m - 1, d, 12)
  }, [dateInput])

  const report = useMemo(
    () => computeDailyReport(transactions, cashSales, products, targetDate),
    [cashSales, products, targetDate, transactions],
  )

  const customerMap = useMemo(() => new Map(customers.map(c => [c.id, c])), [customers])
  const formattedDate = targetDate.toLocaleDateString('ar-YE', { year: 'numeric', month: 'long', day: 'numeric' })

  const downloadPdf = async () => {
    if (!reportRef.current) return
    setBusyPdf(true)
    try {
      const blob = await invoicePdfBlob(reportRef.current)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `daftar-daily-report-${report.dateKey}.pdf`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      onToast('تم تنزيل تقرير اليوم بصيغة PDF')
    } catch (issue) {
      onToast(issue instanceof Error ? issue.message : 'تعذّر إنشاء PDF للتقرير')
    } finally {
      setBusyPdf(false)
    }
  }

  const printReport = () => {
    if (!reportRef.current) return
    printDocumentElement(reportRef.current, `تقرير اليوم - ${report.dateKey}`)
  }

  const shareWhatsApp = () => {
    const topLines = report.topProducts.slice(0, 5)
      .map((item, idx) => `${idx + 1}. ${item.productName}: ${item.qty} (${fmt(item.revenue)})`)
      .join('\n')
    const text = [
      `📊 تقرير اليوم — ${shopName}`,
      `التاريخ: ${formattedDate}`,
      `• إجمالي مبيعات اليوم: ${fmt(report.totalSales)}`,
      `• المبيعات النقدية (كاش): ${fmt(report.cashSales)}`,
      `• مبيعات الدين: ${fmt(report.debtSales)}`,
      `• إجمالي المسدد اليوم: ${fmt(report.paidToday)}`,
      `• صافي الربح اليوم: ${fmt(report.profitToday)}`,
      topLines ? `\nالأكثر مبيعاً:\n${topLines}` : '',
    ].filter(Boolean).join('\n')
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer')
  }

  return <div className="report-layout">
    <section className="content-card">
      <div className="section-heading inside">
        <div>
          <h2>دفتر اليومية — تقرير اليوم</h2>
          <p>ملخص المبيعات النقدية والآجلة والتحصيل والأرباح</p>
        </div>
        <div className="heading-actions report-actions">
          <label className="date-picker-pill">
            <Calendar size={15} />
            <input type="date" value={dateInput} onChange={event => setDateInput(event.target.value)} aria-label="اختر تاريخ التقرير" />
          </label>
          <button className="button button-outline" disabled={busyPdf} onClick={() => void downloadPdf()}>
            <Download size={16} /> {busyPdf ? 'جارٍ التجهيز...' : 'تنزيل PDF'}
          </button>
          <button className="button button-outline" onClick={printReport}>
            <Printer size={16} /> طباعة PDF
          </button>
          <button className="button whatsapp-button" onClick={shareWhatsApp}>
            <Share2 size={16} /> مشاركة واتساب
          </button>
        </div>
      </div>

      <div className="invoice-pdf-document report-document" ref={reportRef} dir="rtl">
        <header className="invoice-pdf-header">
          <div>
            <strong>{shopName}</strong>
            <span>تقرير اليوم — دفتر اليومية</span>
          </div>
          <b>{formattedDate}</b>
        </header>

        <div className="report-kpi-grid">
          <div className="report-kpi"><span>إجمالي مبيعات اليوم</span><strong>{fmt(report.totalSales)}</strong></div>
          <div className="report-kpi"><span>مبيعات الكاش</span><strong>{fmt(report.cashSales)}</strong></div>
          <div className="report-kpi"><span>مبيعات الدين</span><strong>{fmt(report.debtSales)}</strong></div>
          <div className="report-kpi"><span>المسدد اليوم</span><strong>{fmt(report.paidToday)}</strong></div>
          <div className="report-kpi highlight">
            <span>إجمالي الربح اليوم</span>
            <strong>{fmt(report.profitToday)}</strong>
            {!report.hasCostData && report.totalSales > 0 && <small>أضف سعر التكلفة في المنتجات لحساب الربح بدقة</small>}
          </div>
        </div>

        <section className="report-section">
          <h3><FileBarChart2 size={17} /> أكثر المنتجات مبيعاً</h3>
          {report.topProducts.length ? (
            <table className="invoice-pdf-table">
              <thead><tr><th>المنتج</th><th>الكمية المباعة</th><th>إجمالي المبيعات</th></tr></thead>
              <tbody>
                {report.topProducts.map(item => (
                  <tr key={item.productName}>
                    <td>{item.productName}</td>
                    <td>{item.qty.toLocaleString('ar-YE')}</td>
                    <td>{fmt(item.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="report-empty-note">لا توجد مبيعات أصناف مسجلة في هذا اليوم.</p>
          )}
        </section>

        <section className="report-section">
          <h3>الزبائن الذين سددوا اليوم ({report.paidCustomers.length.toLocaleString('ar-YE')})</h3>
          {report.paidCustomers.length ? (
            <table className="invoice-pdf-table">
              <thead><tr><th>الزبون</th><th>الهاتف</th><th>المبلغ المسدد</th></tr></thead>
              <tbody>
                {report.paidCustomers.map((entry, idx) => {
                  const customer = customerMap.get(entry.customerId)
                  return (
                    <tr key={`${entry.customerId}-${idx}`}>
                      <td>{customer?.name ?? 'زبون'}</td>
                      <td dir="ltr">{customer?.phone || '—'}</td>
                      <td>{fmt(entry.amount)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <p className="report-empty-note">لم تُسجّل عمليات سداد في هذا اليوم.</p>
          )}
        </section>

        <footer className="invoice-pdf-footer">
          <small>Generated by Daftar App</small>
        </footer>
      </div>
    </section>
  </div>
}
