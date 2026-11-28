import { useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpLeft, Plus, Truck } from 'lucide-react'
import type { Supplier, SupplierTransaction } from '../../types/ledger.types'
import { supplierSummary } from '../../services/inventory/inventoryEngine'
import { Field, Modal, useMoney } from '../shared'

const localDate = (value = new Date()) => {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const timestampForDate = (value: string) => {
  if (value === localDate()) return new Date().toISOString()
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d, 12).toISOString()
}

export const SuppliersView = ({ suppliers, supplierTransactions, onAddDebt, onPaySupplier, onToast }: {
  suppliers: Supplier[]
  supplierTransactions: SupplierTransaction[]
  onAddDebt: (input: { supplierId?: string; supplierName?: string; supplierPhone?: string; amount: number; itemsDescription?: string; createdAt?: string }) => void
  onPaySupplier: (input: { supplierId: string; amount: number; note?: string; createdAt?: string }) => void
  onToast: (message: string) => void
}) => {
  const fmt = useMoney()
  const { rows, totalRemaining } = useMemo(() => supplierSummary(suppliers, supplierTransactions), [suppliers, supplierTransactions])
  const [addingDebt, setAddingDebt] = useState(false)
  const [payingSupplier, setPayingSupplier] = useState<Supplier | null>(null)

  // Add supplier debt form
  const [supplierName, setSupplierName] = useState('')
  const [supplierPhone, setSupplierPhone] = useState('')
  const [amount, setAmount] = useState('')
  const [itemsDescription, setItemsDescription] = useState('')
  const [date, setDate] = useState(localDate())

  // Pay supplier form
  const [payAmount, setPayAmount] = useState('')
  const [payDate, setPayDate] = useState(localDate())
  const [payNote, setPayNote] = useState('')

  const submitDebt = (event: React.FormEvent) => {
    event.preventDefault()
    const num = Number(amount)
    if (!supplierName.trim() || !Number.isFinite(num) || num <= 0) return
    onAddDebt({
      supplierName: supplierName.trim(),
      supplierPhone: supplierPhone.trim() || undefined,
      amount: num,
      itemsDescription: itemsDescription.trim() || undefined,
      createdAt: timestampForDate(date),
    })
    onToast(`تم تسجيل دين للمورد ${supplierName.trim()}`)
    setSupplierName('')
    setSupplierPhone('')
    setAmount('')
    setItemsDescription('')
    setDate(localDate())
    setAddingDebt(false)
  }

  const submitPay = (event: React.FormEvent) => {
    event.preventDefault()
    if (!payingSupplier) return
    const num = Number(payAmount)
    if (!Number.isFinite(num) || num <= 0) return
    onPaySupplier({
      supplierId: payingSupplier.id,
      amount: num,
      note: payNote.trim() || undefined,
      createdAt: timestampForDate(payDate),
    })
    onToast(`تم تسجيل سداد ${fmt(num)} للمورد ${payingSupplier.name}`)
    setPayAmount('')
    setPayNote('')
    setPayDate(localDate())
    setPayingSupplier(null)
  }

  return <div className="suppliers-layout">
    <section className="supplier-total-banner">
      <div className="supplier-total-copy">
        <span className="supplier-icon"><Truck size={22} /></span>
        <div>
          <small>إجمالي ديوني لجميع الموردين</small>
          <strong>{fmt(totalRemaining)}</strong>
        </div>
      </div>
      <button className="button button-primary" onClick={() => setAddingDebt(true)}><Plus size={17} /> إضافة دين مورد</button>
    </section>

    <section className="content-card">
      <div className="section-heading inside">
        <div><h2>ديوني للموردين</h2><p>سجّل مشترياتك الآجلة من الموردين ومدفوعاتك لهم بشكل مستقل عن الزبائن</p></div>
      </div>

      {rows.length ? (
        <div className="supplier-list">
          {rows.map(({ supplier, debt, paid, remaining, transactions }) => (
            <article key={supplier.id} className="supplier-card">
              <header className="supplier-card-head">
                <div>
                  <h3>{supplier.name}</h3>
                  {supplier.phone && <small dir="ltr">{supplier.phone}</small>}
                </div>
                <div className="supplier-metrics">
                  <span>عليه لك: <b>{fmt(debt)}</b></span>
                  <span>سددت: <b>{fmt(paid)}</b></span>
                  <span className={`supplier-remaining ${remaining > 0 ? 'due' : 'clear'}`}>المتبقي: <strong>{fmt(remaining)}</strong></span>
                </div>
                {remaining > 0 && (
                  <button className="button button-outline" onClick={() => { setPayingSupplier(supplier); setPayAmount('') }}>
                    <ArrowDownLeft size={16} /> تسجيل سداد
                  </button>
                )}
              </header>

              <div className="supplier-history">
                {transactions.map(tx => (
                  <div key={tx.id} className="supplier-history-row">
                    <span className={`history-icon ${tx.type}`}>{tx.type === 'debt' ? <ArrowUpLeft size={15} /> : <ArrowDownLeft size={15} />}</span>
                    <div>
                      <strong>{tx.type === 'debt' ? (tx.itemsDescription || 'بضاعة من المورد') : (tx.note || 'سداد للمورد')}</strong>
                      <small>{new Date(tx.createdAt).toLocaleDateString('ar-YE', { year: 'numeric', month: 'long', day: 'numeric' })}</small>
                    </div>
                    <strong className={tx.type === 'debt' ? 'debt-amount' : 'paid-amount'}>
                      {tx.type === 'debt' ? '+' : '−'} {fmt(tx.amount)}
                    </strong>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <Truck size={32} />
          <strong>لا توجد ديون موردين مسجلة</strong>
          <p>أضف المورد والمبلغ الذي عليك وما اشتريته منه لمتابعة الباقي.</p>
          <button className="button button-primary" onClick={() => setAddingDebt(true)}><Plus size={16} /> إضافة دين مورد</button>
        </div>
      )}
    </section>

    {addingDebt && (
      <Modal title="إضافة دين لمورد" onClose={() => setAddingDebt(false)}>
        <form className="form-stack" onSubmit={submitDebt}>
          <Field label="اسم المورد"><input required autoFocus list="daftar-suppliers-list" value={supplierName} onChange={event => setSupplierName(event.target.value)} placeholder="مثال: محمد المورد أو شركة النصر" /><datalist id="daftar-suppliers-list">{suppliers.map(s => <option key={s.id} value={s.name} />)}</datalist></Field>
          <Field label="رقم الهاتف (اختياري)"><input type="tel" dir="ltr" value={supplierPhone} onChange={event => setSupplierPhone(event.target.value)} placeholder="9677..." /></Field>
          <Field label="المبلغ المطلوب للمورد"><input required type="number" min="0.01" step="any" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="أدخل المبلغ" /></Field>
          <Field label="ماذا اشتريت منه؟"><input required value={itemsDescription} onChange={event => setItemsDescription(event.target.value)} placeholder="مثال: ١٠ أكياس سكر و٥ كراتين زيت" /></Field>
          <Field label="التاريخ"><input required type="date" value={date} onChange={event => setDate(event.target.value)} /></Field>
          <div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setAddingDebt(false)}>إلغاء</button><button type="submit" className="button button-primary">حفظ</button></div>
        </form>
      </Modal>
    )}

    {payingSupplier && (
      <Modal title={`تسجيل سداد للمورد: ${payingSupplier.name}`} onClose={() => setPayingSupplier(null)}>
        <form className="form-stack" onSubmit={submitPay}>
          <Field label="المبلغ المدفوع"><input required autoFocus type="number" min="0.01" step="any" inputMode="decimal" value={payAmount} onChange={event => setPayAmount(event.target.value)} placeholder="مثال: 20000" /></Field>
          <Field label="التاريخ"><input required type="date" value={payDate} onChange={event => setPayDate(event.target.value)} /></Field>
          <Field label="ملاحظة (اختياري)"><input value={payNote} onChange={event => setPayNote(event.target.value)} placeholder="مثال: دفعة نقدية" /></Field>
          <div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setPayingSupplier(null)}>إلغاء</button><button type="submit" className="button button-primary">حفظ السداد</button></div>
        </form>
      </Modal>
    )}
  </div>
}
