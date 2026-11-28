import { useMemo, useState } from 'react'
import { Minus, Plus, Trash2 } from 'lucide-react'
import type { Customer, Product, Transaction, TransactionItem, TransactionType } from '../../types/ledger.types'
import { Field, Modal, money } from '../shared'
import { hasTripleName } from '../../services/customers/customerName'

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

export const TransactionModal = ({ customers, products, initialCustomerId, initialType = 'debt', initialAmount, initialNote, initialTransaction, onSave, onClose }: {
  customers: Customer[]
  products: Product[]
  initialCustomerId?: string
  initialType?: TransactionType
  initialAmount?: number
  initialNote?: string
  initialTransaction?: Transaction
  onSave: (input: { transactionId?: string; customerId?: string; customerName?: string; type: TransactionType; items: TransactionItem[]; amount: number; note?: string; createdAt: string }) => void
  onClose: () => void
}) => {
  const initialCustomer = customers.find(customer => customer.id === (initialTransaction?.customerId ?? initialCustomerId))
  const [customerId, setCustomerId] = useState(initialCustomer?.id ?? '')
  const [customerName, setCustomerName] = useState(initialCustomer?.name ?? '')
  const [type, setType] = useState<TransactionType>(initialTransaction?.type ?? initialType)
  const [amount, setAmount] = useState((initialTransaction?.amount ?? initialAmount)?.toString() ?? '')
  const [itemName, setItemName] = useState('')
  const [qty, setQty] = useState('1')
  const [unitPrice, setUnitPrice] = useState('')
  const [items, setItems] = useState<TransactionItem[]>(initialTransaction?.items ?? [])
  const [note, setNote] = useState(initialTransaction?.note ?? initialNote ?? '')
  const [date, setDate] = useState(localDate(initialTransaction ? new Date(initialTransaction.createdAt) : new Date()))
  const [error, setError] = useState('')
  const total = useMemo(() => items.reduce((sum, item) => sum + item.total, 0), [items])
  const activeProducts = products.filter(product => product.active)

  const chooseItem = (name: string) => {
    setItemName(name)
    const product = activeProducts.find(item => item.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase())
    if (product) setUnitPrice(product.price.toString())
  }

  const addItem = () => {
    const name = itemName.trim()
    const quantity = Number(qty)
    const price = Number(unitPrice)
    if (!name || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price < 0) {
      setError('أدخل اسم الصنف والكمية وسعر الوحدة بشكل صحيح.')
      return
    }
    const product = activeProducts.find(item => item.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())
    setItems(current => [...current, {
      productId: product?.id,
      productName: name,
      qty: quantity,
      unitPriceAtTime: price,
      total: price * quantity,
    }])
    setItemName('')
    setQty('1')
    setUnitPrice('')
    setError('')
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const matchedCustomer = customers.find(customer => customer.id === customerId)
      ?? customers.find(customer => customer.name.trim().toLocaleLowerCase() === customerName.trim().toLocaleLowerCase())
    const finalAmount = type === 'payment' ? Number(amount) : items.length ? total : Number(amount)
    if (!date) { setError('اختر تاريخ الفاتورة.'); return }
    if (type === 'payment' && !matchedCustomer) { setError('اختر زبوناً مسجلاً لتسجيل السداد.'); return }
    if (type === 'debt' && !matchedCustomer && !customerName.trim()) { setError('اختر زبوناً أو اكتب اسم زبون جديد.'); return }
    if (type === 'debt' && !matchedCustomer && !hasTripleName(customerName)) {
      setError('Please enter Triple Name, example: Ahmed Mohammed Ali')
      return
    }
    if (type === 'debt' && !items.length && !initialTransaction) { setError('أضف صنفاً واحداً على الأقل لتسجيل فاتورة مفصلة.'); return }
    if (!Number.isFinite(finalAmount) || finalAmount <= 0) { setError('يجب أن يكون إجمالي الحركة أكبر من صفر.'); return }

    onSave({
      transactionId: initialTransaction?.id,
      customerId: matchedCustomer?.id,
      customerName: matchedCustomer?.name ?? customerName.trim(),
      type,
      items: type === 'debt' ? items : [],
      amount: finalAmount,
      note: note.trim() || undefined,
      createdAt: dateAtLocalNoon(date),
    })
    onClose()
  }

  return <Modal title={initialTransaction ? 'تعديل الفاتورة' : 'تسجيل حركة حساب'} onClose={onClose} wide>
    <form className="form-stack" onSubmit={submit}>
      {!initialTransaction && <div className="transaction-type-switch"><button type="button" className={type === 'debt' ? 'active debt' : ''} onClick={() => setType('debt')}>فاتورة دين</button><button type="button" className={type === 'payment' ? 'active payment' : ''} onClick={() => setType('payment')}>تسجيل سداد</button></div>}
      {type === 'payment'
        ? <Field label="الزبون"><select required value={customerId} onChange={event => { setCustomerId(event.target.value); setCustomerName(customers.find(customer => customer.id === event.target.value)?.name ?? '') }}><option value="" disabled>اختر الزبون</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></Field>
        : <Field label="اسم الزبون"><input required list="daftar-customer-names" value={customerName} onChange={event => { const name = event.target.value; setCustomerName(name); setCustomerId(customers.find(customer => customer.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase())?.id ?? '') }} placeholder="اختر زبوناً أو اكتب اسماً جديداً" /><datalist id="daftar-customer-names">{customers.map(customer => <option key={customer.id} value={customer.name} />)}</datalist></Field>}
      <Field label={type === 'debt' ? 'تاريخ الفاتورة' : 'تاريخ السداد'}><input required type="date" value={date} onChange={event => setDate(event.target.value)} /></Field>
      {type === 'debt' && <>
        <div className="cart-entry invoice-item-entry">
          <Field label="اسم الصنف"><input list="daftar-product-names" value={itemName} onChange={event => chooseItem(event.target.value)} placeholder="مثال: كيس سكر" /><datalist id="daftar-product-names">{activeProducts.map(product => <option key={product.id} value={product.name} />)}</datalist></Field>
          <Field label="الكمية"><input type="number" min="0.01" step="any" inputMode="decimal" value={qty} onChange={event => setQty(event.target.value)} /></Field>
          <Field label="سعر الوحدة"><input type="number" min="0" step="any" inputMode="decimal" value={unitPrice} onChange={event => setUnitPrice(event.target.value)} placeholder="بالريال" /></Field>
          <button type="button" className="button button-outline add-item-button" onClick={addItem}><Plus size={16} /> إضافة صنف</button>
        </div>
        {items.length > 0 && <div className="cart-list invoice-item-list">
          {items.map((item, index) => <div className="invoice-item-row" key={`${item.productId ?? item.productName}-${index}`}>
            <span><strong>{item.productName}</strong><small>الكمية: {item.qty} × سعر الوحدة: {money(item.unitPriceAtTime)}</small></span>
            <strong>{money(item.total)}</strong>
            <button type="button" className="icon-button danger-icon" onClick={() => setItems(current => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`حذف ${item.productName}`}><Trash2 size={16} /></button>
          </div>)}
          <div className="cart-total"><span>إجمالي الفاتورة</span><strong>{money(total)}</strong></div>
        </div>}
        {!items.length && initialTransaction && <p className="form-hint">هذه فاتورة قديمة محفوظة بمبلغ {money(initialTransaction.amount)} دون تفاصيل. أضف الأصناف لتحديث إجماليها، أو احفظها كما هي.</p>}
        {!initialTransaction && initialAmount !== undefined && <p className="form-hint">أضف تفاصيل الأصناف لحفظ الحركة كفاتورة واضحة.</p>}
      </>}
      {type === 'payment' && <Field label="مبلغ السداد بالريال"><input required type="number" min="0.01" step="any" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="أدخل المبلغ" /></Field>}
      <Field label={type === 'debt' ? 'ملاحظة الفاتورة (اختياري)' : 'ملاحظة (اختياري)'}><input value={note} onChange={event => setNote(event.target.value)} placeholder="مثال: مشتريات الأسبوع" /></Field>
      {error && <div className="inline-alert" role="alert">{error}</div>}
      {type === 'debt' && items.length > 0 && <p className="form-hint">سعر الوحدة وإجمالي كل صنف محفوظان وقت تسجيل الفاتورة.</p>}
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}><Minus size={16} /> إلغاء</button><button type="submit" className="button button-primary">{initialTransaction ? 'حفظ التعديلات' : type === 'debt' ? 'حفظ الفاتورة' : 'حفظ السداد'}</button></div>
    </form>
  </Modal>
}
