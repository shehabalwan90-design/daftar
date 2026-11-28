import { useEffect, useRef, useState } from 'react'
import { Download, Printer, Share2 } from 'lucide-react'
import type { Customer, Transaction } from '../../types/ledger.types'
import { invoicePdfBlob, printDocumentElement } from '../../services/invoices/invoicePdf'
import { Modal, money } from '../shared'

interface InvoiceSummary {
  invoice: Transaction
  paid: number
  remaining: number
  payments: Array<{ transaction: Transaction; amount: number }>
}

const invoiceDate = (value: string) => new Date(value).toLocaleDateString('ar-YE', { year: 'numeric', month: 'long', day: 'numeric' })
const shortInvoiceNumber = (id: string) => `INV-${id.slice(0, 8).toUpperCase()}`

export const InvoicePdfModal = ({ customer, shopName, summary, onClose }: {
  customer: Customer
  shopName: string
  summary: InvoiceSummary
  onClose: () => void
}) => {
  const documentRef = useRef<HTMLDivElement>(null)
  const [pdf, setPdf] = useState<Blob | null>(null)
  const [pdfUrl, setPdfUrl] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const { invoice, paid, remaining } = summary
  const invoiceNumber = shortInvoiceNumber(invoice.id)
  const fileName = `daftar-invoice-${invoiceNumber.toLowerCase()}.pdf`

  useEffect(() => {
    let active = true
    let objectUrl = ''
    setBusy(true)
    setError('')
    const timer = window.setTimeout(() => {
      void (async () => {
        if (!documentRef.current) throw new Error('تعذّر العثور على محتوى الفاتورة')
        const result = await invoicePdfBlob(documentRef.current)
        if (!active) return
        objectUrl = URL.createObjectURL(result)
        setPdf(result)
        setPdfUrl(objectUrl)
        setBusy(false)
      })().catch(issue => {
        if (!active) return
        setBusy(false)
        setError(issue instanceof Error ? issue.message : 'تعذّر إنشاء ملف PDF')
      })
    }, 200)
    return () => {
      active = false
      window.clearTimeout(timer)
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [customer.name, customer.phone, invoice.id, invoice.amount, invoice.updatedAt, invoice.items, invoice.note, invoice.createdAt, paid, remaining, shopName])

  const download = () => {
    if (!pdfUrl) return
    const anchor = document.createElement('a')
    anchor.href = pdfUrl
    anchor.download = fileName
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setNotice('تم تنزيل ملف PDF بنجاح.')
  }

  const shareOnWhatsApp = async () => {
    if (!pdf) return
    const file = new File([pdf], fileName, { type: 'application/pdf' })
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ title: `فاتورة ${customer.name}`, text: `فاتورة رقم ${invoiceNumber}`, files: [file] })
      } catch (issue) {
        if (issue instanceof Error && issue.name === 'AbortError') return
        setError(issue instanceof Error ? issue.message : 'تعذّرت مشاركة الفاتورة')
      }
      return
    }
    const text = `فاتورة ${shopName}\nالزبون: ${customer.name}${customer.phone ? `\nالهاتف: ${customer.phone}` : ''}\nرقم الفاتورة: ${invoiceNumber}\nالتاريخ: ${invoiceDate(invoice.createdAt)}\nالإجمالي: ${money(invoice.amount)}\nالمسدّد: ${money(paid)}\nالمتبقي: ${money(remaining)}`
    const targetPhone = customer.phone.replace(/\D/g, '')
    const url = targetPhone
      ? `https://wa.me/${targetPhone}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`
    window.open(url, '_blank', 'noopener,noreferrer')
    setNotice('تم فتح واتساب بنص الفاتورة. لإرسال ملف PDF نفسه، يمكنك تنزيله وإرفاقه في المحادثة.')
  }

  const print = () => {
    if (!documentRef.current) return
    const printed = printDocumentElement(documentRef.current, `فاتورة ${invoiceNumber}`)
    if (!printed) {
      setError('تعذّر فتح نافذة الطباعة من هذا المتصفح.')
    }
  }

  return <Modal title={`طباعة الفاتورة ${invoiceNumber}`} onClose={onClose} wide>
    <div className="invoice-pdf-actions">
      {busy && <span role="status">جارٍ تجهيز الفاتورة...</span>}
      {error && <div className="inline-alert" role="alert">{error}</div>}
      {notice && <div className="inline-alert warning-alert" role="status">{notice}</div>}
      <div className="modal-actions">
        <button className="button button-outline" disabled={!pdf} onClick={download}><Download size={16} /> تنزيل PDF</button>
        <button className="button button-outline" disabled={!pdf} onClick={() => { void shareOnWhatsApp() }}><Share2 size={16} /> مشاركة عبر واتساب</button>
        <button className="button button-primary" disabled={busy} onClick={print}><Printer size={16} /> طباعة مباشرة</button>
      </div>
    </div>
    <div className="invoice-pdf-preview">
      <div className="invoice-pdf-document" ref={documentRef} dir="rtl">
        <header className="invoice-pdf-header"><div><strong>{shopName}</strong><span>فاتورة مبيعات</span></div><b>دَفتر</b></header>
        <div className="invoice-pdf-number"><span>رقم الفاتورة</span><strong>{invoiceNumber} <small>({invoice.id})</small></strong></div>
        <section className="invoice-pdf-info">
          <div><small>المدين</small><strong>{customer.name}</strong>{customer.phone && <span>{customer.phone}</span>}</div>
          <div><small>تاريخ الفاتورة</small><strong>{invoiceDate(invoice.createdAt)}</strong></div>
        </section>
        <table className="invoice-pdf-table">
          <thead><tr><th>الصنف</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr></thead>
          <tbody>{invoice.items.length ? invoice.items.map((item, index) => <tr key={`${invoice.id}-${index}`}>
            <td>{item.productName}</td><td>{item.qty.toLocaleString('ar-YE')}</td><td>{money(item.unitPriceAtTime)}</td><td>{money(item.total)}</td>
          </tr>) : <tr><td colSpan={4}>دين قديم بدون تفاصيل</td></tr>}</tbody>
        </table>
        <section className="invoice-pdf-totals">
          <div><span>الإجمالي</span><strong>{money(invoice.amount)}</strong></div>
          <div><span>المسدّد</span><strong>{money(paid)}</strong></div>
          <div><span>المتبقي</span><strong>{money(remaining)}</strong></div>
        </section>
        {invoice.note && <div className="invoice-pdf-note"><strong>ملاحظة:</strong> {invoice.note}</div>}
        <footer className="invoice-pdf-footer">
          <strong>شكراً لتعاملكم معنا — Thank you</strong>
          <div className="invoice-pdf-signature">
            <span>التوقيع: __________________</span>
            <span dir="ltr">Signature: __________________</span>
          </div>
          <small>Generated by Daftar App</small>
        </footer>
      </div>
    </div>
  </Modal>
}
