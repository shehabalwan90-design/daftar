import { useState } from 'react'
import type { Customer, Transaction } from '../../types/ledger.types'
import { Field, Modal, money } from '../shared'

const toDateTimeLocalInput = (value = new Date()): string => {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  const hours = String(value.getHours()).padStart(2, '0')
  const minutes = String(value.getMinutes()).padStart(2, '0')
  return `${year}-${month}-${day}T${hours}:${minutes}`
}

const isoFromDateTimeLocal = (value: string): string => {
  if (!value) return new Date().toISOString()
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString()
}

export const PartialPaymentModal = ({
  customer,
  invoice,
  remaining,
  onSave,
  onClose,
}: {
  customer: Customer
  invoice: Transaction
  remaining: number
  onSave: (input: { invoiceId: string; amount: number; discountAmount?: number; createdAt: string; note?: string }) => void
  onClose: () => void
}) => {
  const [amount, setAmount] = useState('')
  const [discountAmount, setDiscountAmount] = useState('')
  const [dateTime, setDateTime] = useState(toDateTimeLocalInput())
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const paid = Number(amount) || 0
    const discount = Number(discountAmount) || 0
    const totalSettled = paid + discount
    if (paid < 0 || discount < 0 || totalSettled <= 0 || totalSettled > remaining + 0.0001) {
      setError(`أدخل مبلغ السداد + الخصم أكبر من صفر ولا يتجاوز ${money(remaining)}.`)
      return
    }
    if (!dateTime) {
      setError('اختر تاريخ ووقت السداد.')
      return
    }
    onSave({
      invoiceId: invoice.id,
      amount: paid,
      discountAmount: discount > 0 ? discount : undefined,
      createdAt: isoFromDateTimeLocal(dateTime),
      note: note.trim() || undefined,
    })
    onClose()
  }

  return (
    <Modal title="تسجيل سداد جزئي / خصم" onClose={onClose}>
      <form className="form-stack" onSubmit={submit}>
        <div className="payment-invoice-summary">
          <strong>{customer.name}</strong>
          {customer.phone && <span dir="ltr">{customer.phone}</span>}
          <span>إجمالي الفاتورة: {money(invoice.amount)}</span>
          <span>المسدّد: {money(invoice.amount - remaining)}</span>
          <b>المتبقي: {money(remaining)}</b>
        </div>
        <div className="form-row">
          <Field label="مبلغ السداد">
            <input
              autoFocus
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={amount}
              onChange={event => setAmount(event.target.value)}
              placeholder="أدخل المبلغ"
            />
          </Field>
          <Field label="خصم إضافي (اختياري)">
            <input
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={discountAmount}
              onChange={event => setDiscountAmount(event.target.value)}
              placeholder="0"
            />
          </Field>
        </div>
        <Field label="تاريخ ووقت السداد">
          <input required type="datetime-local" value={dateTime} onChange={event => setDateTime(event.target.value)} />
        </Field>
        <Field label="ملاحظة (اختياري)">
          <input value={note} onChange={event => setNote(event.target.value)} placeholder="مثال: سداد نقدي" />
        </Field>
        {error && <div className="inline-alert" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-quiet" onClick={onClose}>إلغاء</button>
          <button type="submit" className="button button-primary">حفظ السداد</button>
        </div>
      </form>
    </Modal>
  )
}
