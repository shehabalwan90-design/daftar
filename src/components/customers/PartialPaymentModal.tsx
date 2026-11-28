import { useState } from 'react'
import type { Customer, Transaction } from '../../types/ledger.types'
import { Field, Modal, money } from '../shared'

const localDate = (value = new Date()) => {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const dateAtLocalNoon = (value: string) => {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day, 12).toISOString()
}

export const PartialPaymentModal = ({ customer, invoice, remaining, onSave, onClose }: {
  customer: Customer
  invoice: Transaction
  remaining: number
  onSave: (input: { invoiceId: string; amount: number; createdAt: string; note?: string }) => void
  onClose: () => void
}) => {
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(localDate())
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const paid = Number(amount)
    if (!Number.isInteger(paid) || paid <= 0 || paid > remaining) {
      setError(`أدخل مبلغاً أكبر من صفر ولا يتجاوز ${money(remaining)}.`)
      return
    }
    if (!date) {
      setError('اختر تاريخ السداد.')
      return
    }
    onSave({ invoiceId: invoice.id, amount: paid, createdAt: dateAtLocalNoon(date), note: note.trim() || undefined })
    onClose()
  }

  return <Modal title="تسجيل سداد جزئي" onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <div className="payment-invoice-summary">
        <strong>{customer.name}</strong>
        <span>إجمالي الفاتورة: {money(invoice.amount)}</span>
        <span>المسدّد: {money(invoice.amount - remaining)}</span>
        <b>المتبقي: {money(remaining)}</b>
      </div>
      <Field label="مبلغ السداد"><input required type="number" min="1" step="1" inputMode="numeric" value={amount} onChange={event => setAmount(event.target.value)} placeholder="أدخل المبلغ" /></Field>
      <Field label="تاريخ السداد"><input required type="date" value={date} onChange={event => setDate(event.target.value)} /></Field>
      <Field label="ملاحظة (اختياري)"><input value={note} onChange={event => setNote(event.target.value)} placeholder="مثال: سداد نقدي" /></Field>
      {error && <div className="inline-alert" role="alert">{error}</div>}
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>إلغاء</button><button type="submit" className="button button-primary">حفظ السداد</button></div>
    </form>
  </Modal>
}
