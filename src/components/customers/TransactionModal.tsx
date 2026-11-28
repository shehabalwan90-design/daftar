import { useMemo, useState } from 'react'
import { AlertOctagon, Minus, Plus, Trash2, TriangleAlert } from 'lucide-react'
import type { Customer, Product, Transaction, TransactionItem, TransactionType } from '../../types/ledger.types'
import { Field, Modal, money, useCurrency } from '../shared'
import { isValidCustomerName, matchesCustomerSearch } from '../../services/customers/customerName'
import { currencyInfo } from '../../services/ledger/currency'
import { getStockAlert } from '../../services/inventory/inventoryEngine'

const localDate = (value = new Date()) => {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const timestampForDateInput = (value: string) => {
  if (value === localDate()) return new Date().toISOString()
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day, 12).toISOString()
}

type ModalMode = TransactionType | 'cash'

export const TransactionModal = ({ customers, products, initialCustomerId, initialType = 'debt', initialAmount, initialNote, initialTransaction, onSave, onSaveCashSale, onClose }: {
  customers: Customer[]
  products: Product[]
  initialCustomerId?: string
  initialType?: TransactionType
  initialAmount?: number
  initialNote?: string
  initialTransaction?: Transaction
  onSave: (input: { transactionId?: string; customerId?: string; customerName?: string; type: TransactionType; items: TransactionItem[]; amount: number; note?: string; createdAt: string }) => void
  onSaveCashSale?: (input: { items: TransactionItem[]; amount: number; note?: string; createdAt: string }) => void
  onClose: () => void
}) => {
  const currency = useCurrency()
  const initialCustomer = customers.find(customer => customer.id === (initialTransaction?.customerId ?? initialCustomerId))
  const [customerId, setCustomerId] = useState(initialCustomer?.id ?? '')
  const [customerName, setCustomerName] = useState(initialCustomer?.name ?? '')
  const [mode, setMode] = useState<ModalMode>(initialTransaction?.type ?? initialType)
  const [amount, setAmount] = useState((initialTransaction?.amount ?? initialAmount)?.toString() ?? '')
  const [itemName, setItemName] = useState('')
  const [qty, setQty] = useState('1')
  const [unitPrice, setUnitPrice] = useState('')
  const [items, setItems] = useState<TransactionItem[]>(initialTransaction?.items ?? [])
  const [note, setNote] = useState(initialTransaction?.note ?? initialNote ?? '')
  const [date, setDate] = useState(localDate(initialTransaction ? new Date(initialTransaction.createdAt) : new Date()))
  const [confirmBlocked, setConfirmBlocked] = useState(false)
  const [error, setError] = useState('')
  const total = useMemo(() => items.reduce((sum, item) => sum + item.total, 0), [items])
  const activeProducts = products.filter(product => product.active)

  const selectedCustomer = useMemo(() => (
    customers.find(customer => customer.id === customerId)
    ?? customers.find(customer => customer.name.trim().toLocaleLowerCase() === customerName.trim().toLocaleLowerCase())
  ), [customerId, customerName, customers])

  const matchingCustomers = useMemo(() => {
    const trimmed = customerName.trim()
    if (!trimmed || customerId) return []
    return customers.filter(customer => matchesCustomerSearch(customer, trimmed))
  }, [customerId, customerName, customers])

  const selectedProduct = useMemo(
    () => activeProducts.find(item => item.name.trim().toLocaleLowerCase() === itemName.trim().toLocaleLowerCase()),
    [activeProducts, itemName],
  )
  const selectedProductStockAlert = selectedProduct ? getStockAlert(selectedProduct) : null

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
      costPriceAtTime: product?.costPrice,
      total: price * quantity,
    }])
    setItemName('')
    setQty('1')
    setUnitPrice('')
    setError('')
  }

  const isItemsMode = mode === 'debt' || mode === 'cash'
  const isBlockedWarning = mode === 'debt' && !initialTransaction && Boolean(selectedCustomer?.blocked)

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!date) { setError('اختر التاريخ.'); return }

    // Auto-add any typed item if the user filled item fields and clicked Save directly without pressing "إضافة صنف"
    let effectiveItems = items
    const pendingName = itemName.trim()
    const pendingQty = Number(qty)
    const pendingPrice = Number(unitPrice)
    if (isItemsMode && pendingName) {
      if (!Number.isFinite(pendingQty) || pendingQty <= 0 || unitPrice.trim() === '' || !Number.isFinite(pendingPrice) || pendingPrice < 0) {
        setError('أدخل اسم الصنف والكمية وسعر الوحدة بشكل صحيح.')
        return
      }
      const matchedProd = activeProducts.find(item => item.name.trim().toLocaleLowerCase() === pendingName.toLocaleLowerCase())
      effectiveItems = [
        ...items,
        {
          productId: matchedProd?.id,
          productName: pendingName,
          qty: pendingQty,
          unitPriceAtTime: pendingPrice,
          costPriceAtTime: matchedProd?.costPrice,
          total: pendingPrice * pendingQty,
        },
      ]
    }
    const effectiveTotal = effectiveItems.reduce((sum, item) => sum + item.total, 0)

    if (mode === 'cash') {
      if (!effectiveItems.length) { setError('أضف صنفاً واحداً على الأقل لتسجيل البيع الكاش.'); return }
      if (!Number.isFinite(effectiveTotal) || effectiveTotal <= 0) { setError('يجب أن يكون الإجمالي أكبر من صفر.'); return }
      onSaveCashSale?.({
        items: effectiveItems,
        amount: effectiveTotal,
        note: note.trim() || undefined,
        createdAt: timestampForDateInput(date),
      })
      onClose()
      return
    }

    const finalAmount = mode === 'payment' ? Number(amount) : effectiveItems.length ? effectiveTotal : Number(amount)
    if (mode === 'payment' && !selectedCustomer) { setError('اختر زبوناً مسجلاً لتسجيل السداد.'); return }
    if (mode === 'debt' && !selectedCustomer && !isValidCustomerName(customerName)) {
      setError('أدخل اسم الزبون الكامل (اسم واحد إلى أربعة أسماء).')
      return
    }
    if (isBlockedWarning && !confirmBlocked) {
      setError('الزبون محظور من الدين. أكّد الموافقة أولاً إذا كنت متأكداً من تسجيل الدين.')
      return
    }
    if (mode === 'debt' && !effectiveItems.length && !initialTransaction) { setError('أضف صنفاً واحداً على الأقل لتسجيل فاتورة مفصلة.'); return }
    if (!Number.isFinite(finalAmount) || finalAmount <= 0) { setError('يجب أن يكون إجمالي الحركة أكبر من صفر.'); return }

    onSave({
      transactionId: initialTransaction?.id,
      customerId: selectedCustomer?.id,
      customerName: selectedCustomer?.name ?? customerName.trim(),
      type: mode,
      items: mode === 'debt' ? effectiveItems : [],
      amount: finalAmount,
      note: note.trim() || undefined,
      createdAt: initialTransaction ? initialTransaction.createdAt : timestampForDateInput(date),
    })
    onClose()
  }

  return <Modal title={initialTransaction ? 'تعديل الفاتورة' : 'تسجيل حركة حساب'} onClose={onClose} wide>
    <form className="form-stack" onSubmit={submit}>
      {!initialTransaction && (
        <div className="transaction-type-switch three-cols">
          <button type="button" className={mode === 'debt' ? 'active debt' : ''} onClick={() => setMode('debt')}>فاتورة دين</button>
          <button type="button" className={mode === 'payment' ? 'active payment' : ''} onClick={() => setMode('payment')}>تسجيل سداد</button>
          {onSaveCashSale && <button type="button" className={mode === 'cash' ? 'active cash' : ''} onClick={() => setMode('cash')}>بيع كاش</button>}
        </div>
      )}

      {mode === 'payment' && (
        <Field label="الزبون"><select required value={customerId} onChange={event => { setCustomerId(event.target.value); setCustomerName(customers.find(customer => customer.id === event.target.value)?.name ?? '') }}><option value="" disabled>اختر الزبون</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` (${customer.phone})` : ''}</option>)}</select></Field>
      )}
      {mode === 'debt' && (
        <Field label="اسم الزبون الكامل"><input required list="daftar-customer-names" value={customerName} onChange={event => { const name = event.target.value; setCustomerName(name); setConfirmBlocked(false); setCustomerId(customers.find(customer => customer.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase())?.id ?? '') }} placeholder="اختر زبوناً أو اكتب الاسم الكامل كما يقوله" /><datalist id="daftar-customer-names">{customers.map(customer => <option key={customer.id} value={customer.name} />)}</datalist></Field>
      )}

      {mode === 'debt' && matchingCustomers.length > 0 && !customers.some(customer => customer.id === customerId) && <div className="voice-customer-options" aria-label="زبائن مشابهون">
        {matchingCustomers.slice(0, 5).map(customer => <button type="button" key={customer.id} onClick={() => { setCustomerId(customer.id); setCustomerName(customer.name); setConfirmBlocked(false) }}>
          <strong>{customer.name}{customer.blocked ? ' ⛔ ممنوع من الدين' : ''}</strong>
          <small dir="ltr">{customer.phone || 'لا يوجد رقم هاتف'}</small>
        </button>)}
      </div>}

      {isBlockedWarning && (
        <div className="blocked-red-warning" role="alert">
          <div className="blocked-red-warning-head">
            <AlertOctagon size={22} />
            <strong>انتبه! هذا الزبون عليه دين قديم وما سدد، هل أنت متأكد تبغى تدينه؟</strong>
          </div>
          <label className="blocked-confirm-check">
            <input type="checkbox" checked={confirmBlocked} onChange={event => setConfirmBlocked(event.target.checked)} />
            <span>نعم، متأكد أريد تسجيل دين جديد لهذا الزبون رغم الحظر</span>
          </label>
        </div>
      )}

      <Field label={mode === 'debt' ? 'تاريخ الفاتورة' : mode === 'cash' ? 'تاريخ البيع' : 'تاريخ السداد'}><input required type="date" value={date} onChange={event => setDate(event.target.value)} /></Field>

      {isItemsMode && <>
        <div className="cart-entry invoice-item-entry">
          <Field label="اسم الصنف"><input list="daftar-product-names" value={itemName} onChange={event => chooseItem(event.target.value)} placeholder="مثال: سكر" /><datalist id="daftar-product-names">{activeProducts.map(product => <option key={product.id} value={product.name} />)}</datalist></Field>
          <Field label="الكمية"><input type="number" min="0.01" step="any" inputMode="decimal" value={qty} onChange={event => setQty(event.target.value)} /></Field>
          <Field label="سعر الوحدة"><input type="number" min="0" step="any" inputMode="decimal" value={unitPrice} onChange={event => setUnitPrice(event.target.value)} placeholder={currencyInfo(currency).symbol} /></Field>
          <button type="button" className="button button-outline add-item-button" onClick={addItem}><Plus size={16} /> إضافة صنف</button>
        </div>
        {selectedProductStockAlert && selectedProductStockAlert.level !== 'ok' && (
          <div className={`inline-alert ${selectedProductStockAlert.level === 'low' ? 'warning-alert' : ''}`}>
            <TriangleAlert size={16} />
            <span>{selectedProductStockAlert.message}</span>
          </div>
        )}
        {items.length > 0 && <div className="cart-list invoice-item-list">
          {items.map((item, index) => <div className="invoice-item-row" key={`${item.productId ?? item.productName}-${index}`}>
            <span><strong>{item.productName}</strong><small>الكمية: {item.qty} × سعر الوحدة: {money(item.unitPriceAtTime)}</small></span>
            <strong>{money(item.total)}</strong>
            <button type="button" className="icon-button danger-icon" onClick={() => setItems(current => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`حذف ${item.productName}`}><Trash2 size={16} /></button>
          </div>)}
          <div className="cart-total"><span>{mode === 'cash' ? 'إجمالي البيع الكاش' : 'إجمالي الفاتورة'}</span><strong>{money(total)}</strong></div>
        </div>}
        {!items.length && initialTransaction && <p className="form-hint">هذه فاتورة قديمة محفوظة بمبلغ {money(initialTransaction.amount)} دون تفاصيل. أضف الأصناف لتحديث إجماليها، أو احفظها كما هي.</p>}
        {!initialTransaction && initialAmount !== undefined && <p className="form-hint">أضف تفاصيل الأصناف لحفظ الحركة كفاتورة واضحة.</p>}
      </>}

      {mode === 'payment' && <Field label={`مبلغ السداد (${currencyInfo(currency).label})`}><input required type="number" min="0.01" step="any" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="أدخل المبلغ" /></Field>}
      <Field label={mode === 'debt' ? 'ملاحظة الفاتورة (اختياري)' : 'ملاحظة (اختياري)'}><input value={note} onChange={event => setNote(event.target.value)} placeholder="مثال: مشتريات اليوم" /></Field>
      {error && <div className="inline-alert" role="alert">{error}</div>}
      {isItemsMode && items.length > 0 && <p className="form-hint">يتم خصم الكمية من المخزون تلقائياً وحفظ سعر الوحدة وقت البيع.</p>}
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}><Minus size={16} /> إلغاء</button><button type="submit" className="button button-primary">{initialTransaction ? 'حفظ التعديلات' : mode === 'debt' ? 'حفظ الفاتورة' : mode === 'cash' ? 'حفظ البيع الكاش' : 'حفظ السداد'}</button></div>
    </form>
  </Modal>
}
