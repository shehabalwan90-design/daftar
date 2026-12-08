import { useMemo, useState } from 'react'
import { AlertOctagon, Minus, Plus, Trash2, TriangleAlert } from 'lucide-react'
import type {
  BeforeAfterDiff,
  CashSale,
  Customer,
  InvoiceStatus,
  Product,
  Transaction,
  TransactionItem,
  TransactionType,
} from '../../types/ledger.types'
import { BeforeAfterConfirmModal, Field, Modal, money, useCurrency } from '../shared'
import { isValidCustomerName, matchesCustomerSearch, normalizeArabicText } from '../../services/customers/customerName'
import { currencyInfo } from '../../services/ledger/currency'
import { getStockAlert } from '../../services/inventory/inventoryEngine'
import {
  computeNetStockDiffs,
  customerBalance,
  invoiceBalances,
  paymentEffectiveTotal,
} from '../../services/ledger/ledgerEngine'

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

type ModalMode = TransactionType | 'cash'

export const TransactionModal = ({
  customers,
  products,
  transactions = [],
  initialCustomerId,
  initialType = 'debt',
  initialAmount,
  initialNote,
  initialTransaction,
  initialCashSale,
  onSave,
  onSaveCashSale,
  onUpdateCashSale,
  onClose,
}: {
  customers: Customer[]
  products: Product[]
  transactions?: Transaction[]
  initialCustomerId?: string
  initialType?: TransactionType
  initialAmount?: number
  initialNote?: string
  initialTransaction?: Transaction
  initialCashSale?: CashSale
  onSave: (input: {
    transactionId?: string
    customerId?: string
    customerName?: string
    type: TransactionType
    invoiceId?: string
    items: TransactionItem[]
    amount: number
    discountAmount?: number
    paymentKind?: 'payment' | 'discount'
    note?: string
    createdAt: string
    invoiceStatus?: InvoiceStatus
    paidAmountOverride?: number
  }) => void
  onSaveCashSale?: (input: { customerId?: string; customerName?: string; items: TransactionItem[]; amount: number; note?: string; createdAt: string }) => void
  onUpdateCashSale?: (saleId: string, input: { customerId?: string; customerName?: string; items: TransactionItem[]; amount: number; note?: string; createdAt: string }) => void
  onClose: () => void
}) => {
  const currency = useCurrency()
  const isEditingCash = Boolean(initialCashSale)
  const isEditingTx = Boolean(initialTransaction)

  const initialCustomer = customers.find(
    c => c.id === (initialTransaction?.customerId ?? initialCashSale?.customerId ?? initialCustomerId),
  )

  const initialInvoiceSummary = useMemo(() => {
    if (!initialTransaction || initialTransaction.type !== 'debt') return undefined
    return invoiceBalances(transactions.filter(tx => tx.customerId === initialTransaction.customerId))
      .find(s => s.invoice.id === initialTransaction.id)
  }, [initialTransaction, transactions])

  const initialStatus: InvoiceStatus = initialInvoiceSummary
    ? initialInvoiceSummary.remaining <= 0.01
      ? 'paid'
      : initialInvoiceSummary.paid > 0
        ? 'partial'
        : 'unpaid'
    : 'unpaid'

  const [customerId, setCustomerId] = useState(initialCustomer?.id ?? '')
  const [customerName, setCustomerName] = useState(initialCustomer?.name ?? initialCashSale?.customerName ?? '')
  const [mode, setMode] = useState<ModalMode>(
    initialCashSale ? 'cash' : (initialTransaction?.type ?? initialType),
  )
  const [amount, setAmount] = useState((initialTransaction?.amount ?? initialAmount)?.toString() ?? '')
  const [discountAmount, setDiscountAmount] = useState(
    initialTransaction?.discountAmount !== undefined ? String(initialTransaction.discountAmount) : '',
  )
  const [invoiceId, setInvoiceId] = useState(initialTransaction?.invoiceId ?? '')
  const [invoiceStatus, setInvoiceStatus] = useState<InvoiceStatus>(initialStatus)
  const [partialPaid, setPartialPaid] = useState(
    initialInvoiceSummary && initialInvoiceSummary.paid > 0 ? String(initialInvoiceSummary.paid) : '',
  )

  const [itemName, setItemName] = useState('')
  const [qty, setQty] = useState('1')
  const [unitPrice, setUnitPrice] = useState('')
  const [items, setItems] = useState<TransactionItem[]>(
    initialCashSale?.items ?? initialTransaction?.items ?? [],
  )
  const [note, setNote] = useState(initialCashSale?.note ?? initialTransaction?.note ?? initialNote ?? '')
  const [dateTime, setDateTime] = useState(
    toDateTimeLocalInput(
      initialCashSale
        ? new Date(initialCashSale.createdAt)
        : initialTransaction
          ? new Date(initialTransaction.createdAt)
          : new Date(),
    ),
  )
  const [confirmBlocked, setConfirmBlocked] = useState(false)
  const [error, setError] = useState('')
  const [pendingCommit, setPendingCommit] = useState<{
    diffs: BeforeAfterDiff[]
    commit: () => void
  } | null>(null)

  const total = useMemo(
    () => items.reduce((sum, item) => sum + item.qty * item.unitPriceAtTime, 0),
    [items],
  )
  const activeProducts = products.filter(product => product.active)

  const selectedCustomer = useMemo(() => (
    customers.find(customer => customer.id === customerId)
    ?? customers.find(customer => normalizeArabicText(customer.name) === normalizeArabicText(customerName))
  ), [customerId, customerName, customers])

  const customerInvoices = useMemo(() => {
    if (!selectedCustomer) return []
    return invoiceBalances(transactions.filter(t => t.customerId === selectedCustomer.id))
  }, [selectedCustomer, transactions])

  const matchingCustomers = useMemo(() => {
    const trimmed = customerName.trim()
    if (!trimmed || customerId) return []
    return customers.filter(customer => matchesCustomerSearch(customer, trimmed))
  }, [customerId, customerName, customers])

  const selectedProduct = useMemo(
    () => activeProducts.find(item => normalizeArabicText(item.name) === normalizeArabicText(itemName)),
    [activeProducts, itemName],
  )
  const selectedProductStockAlert = selectedProduct ? getStockAlert(selectedProduct) : null

  const chooseItem = (name: string) => {
    setItemName(name)
    const product = activeProducts.find(item => normalizeArabicText(item.name) === normalizeArabicText(name))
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
    const product = activeProducts.find(item => normalizeArabicText(item.name) === normalizeArabicText(name))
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

  const updateItemField = (index: number, patch: Partial<Pick<TransactionItem, 'productName' | 'qty' | 'unitPriceAtTime'>>) => {
    setItems(current => current.map((item, idx) => {
      if (idx !== index) return item
      const nextName = patch.productName !== undefined ? patch.productName : item.productName
      const nextQty = patch.qty !== undefined ? patch.qty : item.qty
      const nextPrice = patch.unitPriceAtTime !== undefined ? patch.unitPriceAtTime : item.unitPriceAtTime
      const matched = activeProducts.find(p => normalizeArabicText(p.name) === normalizeArabicText(nextName))
      return {
        ...item,
        productId: patch.productName !== undefined ? matched?.id : item.productId,
        productName: nextName,
        qty: nextQty,
        unitPriceAtTime: nextPrice,
        total: Math.max(0, nextQty) * Math.max(0, nextPrice),
      }
    }))
  }

  const isItemsMode = mode === 'debt' || mode === 'cash'
  const isBlockedWarning = mode === 'debt' && !initialTransaction && Boolean(selectedCustomer?.blocked)

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!dateTime) { setError('اختر التاريخ والوقت.'); return }
    const createdAtIso = isoFromDateTimeLocal(dateTime)

    // Auto-add typed item if user clicked Save directly
    let effectiveItems = items
    const pendingName = itemName.trim()
    const pendingQty = Number(qty)
    const pendingPrice = Number(unitPrice)
    if (isItemsMode && pendingName) {
      if (!Number.isFinite(pendingQty) || pendingQty <= 0 || unitPrice.trim() === '' || !Number.isFinite(pendingPrice) || pendingPrice < 0) {
        setError('أدخل اسم الصنف والكمية وسعر الوحدة بشكل صحيح.')
        return
      }
      const matchedProd = activeProducts.find(item => normalizeArabicText(item.name) === normalizeArabicText(pendingName))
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

    if (isItemsMode) {
      for (const item of effectiveItems) {
        if (!item.productName.trim() || !Number.isFinite(item.qty) || item.qty <= 0 || !Number.isFinite(item.unitPriceAtTime) || item.unitPriceAtTime < 0) {
          setError('تحقق من أن جميع الأصناف لها اسم وكمية موجبة وسعر صحيح.')
          return
        }
      }
      effectiveItems = effectiveItems.map(item => ({
        ...item,
        productName: item.productName.trim(),
        total: item.qty * item.unitPriceAtTime,
      }))
    }

    const effectiveTotal = effectiveItems.reduce((sum, item) => sum + item.total, 0)

    // --- CASH SALE MODE ---
    if (mode === 'cash') {
      if (!effectiveItems.length) { setError('أضف صنفاً واحداً على الأقل لتسجيل البيع الكاش.'); return }
      if (!Number.isFinite(effectiveTotal) || effectiveTotal <= 0) { setError('يجب أن يكون الإجمالي أكبر من صفر.'); return }

      const payload = {
        customerId: selectedCustomer?.id,
        customerName: selectedCustomer?.name ?? (customerName.trim() || undefined),
        items: effectiveItems,
        amount: effectiveTotal,
        note: note.trim() || undefined,
        createdAt: createdAtIso,
      }

      if (initialCashSale && onUpdateCashSale) {
        const diffs: BeforeAfterDiff[] = []
        if (Math.abs(initialCashSale.amount - effectiveTotal) > 0.01) {
          diffs.push({
            label: 'إجمالي فاتورة الكاش',
            before: money(initialCashSale.amount),
            after: money(effectiveTotal),
          })
        }
        const stockDiffs = computeNetStockDiffs(products, initialCashSale.items, effectiveItems)
        for (const s of stockDiffs) {
          diffs.push({
            label: `مخزون ${s.productName}`,
            before: `${s.beforeStock} ${s.unit}`,
            after: `${s.afterStock} ${s.unit}`,
          })
        }
        const commitCash = () => {
          onUpdateCashSale(initialCashSale.id, payload)
          onClose()
        }
        if (diffs.length) {
          setPendingCommit({ diffs, commit: commitCash })
          return
        }
        commitCash()
        return
      }

      onSaveCashSale?.(payload)
      onClose()
      return
    }

    // --- PAYMENT / DISCOUNT MODE ---
    if (mode === 'payment') {
      if (!selectedCustomer) { setError('اختر زبوناً مسجلاً لتسجيل السداد.'); return }
      const cashAmt = Number(amount) || 0
      const discAmt = Number(discountAmount) || 0
      if (cashAmt < 0 || discAmt < 0 || (cashAmt + discAmt) <= 0) {
        setError('أدخل مبلغ الدفعة أو مبلغ الخصم أكبر من صفر.')
        return
      }
      const isDiscountOnly = cashAmt === 0 && discAmt > 0

      const payload = {
        transactionId: initialTransaction?.id,
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.name,
        type: 'payment' as const,
        invoiceId: invoiceId || undefined,
        items: [],
        amount: cashAmt,
        discountAmount: discAmt > 0 ? discAmt : 0,
        paymentKind: (isDiscountOnly ? 'discount' : 'payment') as 'payment' | 'discount',
        note: note.trim() || (isDiscountOnly ? 'خصم من الحساب' : undefined),
        createdAt: createdAtIso,
      }

      if (initialTransaction) {
        const oldEffective = paymentEffectiveTotal(initialTransaction)
        const newEffective = cashAmt + discAmt
        const diffs: BeforeAfterDiff[] = []
        if (Math.abs(initialTransaction.amount - cashAmt) > 0.01) {
          diffs.push({ label: 'مبلغ الدفعة', before: money(initialTransaction.amount), after: money(cashAmt) })
        }
        if (Math.abs((initialTransaction.discountAmount ?? 0) - discAmt) > 0.01) {
          diffs.push({ label: 'مبلغ الخصم', before: money(initialTransaction.discountAmount ?? 0), after: money(discAmt) })
        }
        if (Math.abs(oldEffective - newEffective) > 0.01) {
          const prevRem = customerBalance(selectedCustomer, transactions).remaining
          const nextRem = Math.max(0, prevRem + oldEffective - newEffective)
          diffs.push({ label: `المتبقي على ${selectedCustomer.name}`, before: money(prevRem), after: money(nextRem) })
        }
        const commitPayment = () => {
          onSave(payload)
          onClose()
        }
        if (diffs.length) {
          setPendingCommit({ diffs, commit: commitPayment })
          return
        }
        commitPayment()
        return
      }

      onSave(payload)
      onClose()
      return
    }

    // --- DEBT INVOICE MODE ---
    if (!selectedCustomer && !isValidCustomerName(customerName)) {
      setError('أدخل اسم الزبون الكامل (اسم واحد إلى أربعة أسماء).')
      return
    }
    if (isBlockedWarning && !confirmBlocked) {
      setError('الزبون محظور من الدين. أكّد الموافقة أولاً إذا كنت متأكداً من تسجيل الدين.')
      return
    }
    if (!effectiveItems.length && !initialTransaction) {
      setError('أضف صنفاً واحداً على الأقل لتسجيل فاتورة مفصلة.')
      return
    }
    const finalAmount = effectiveItems.length ? effectiveTotal : Number(amount)
    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      setError('يجب أن يكون إجمالي الفاتورة أكبر من صفر.')
      return
    }

    let paidOverride: number | undefined
    if (invoiceStatus === 'partial') {
      const pVal = Number(partialPaid)
      if (!Number.isFinite(pVal) || pVal <= 0 || pVal >= finalAmount) {
        setError(`في حالة السداد الجزئي، أدخل مبلغاً مسدداً أكبر من صفر وأقل من ${money(finalAmount)}.`)
        return
      }
      paidOverride = pVal
    } else if (invoiceStatus === 'paid') {
      paidOverride = finalAmount
    } else {
      paidOverride = 0
    }

    const payload = {
      transactionId: initialTransaction?.id,
      customerId: selectedCustomer?.id,
      customerName: selectedCustomer?.name ?? customerName.trim(),
      type: 'debt' as const,
      items: effectiveItems,
      amount: finalAmount,
      note: note.trim() || undefined,
      createdAt: createdAtIso,
      invoiceStatus,
      paidAmountOverride: paidOverride,
    }

    if (initialTransaction) {
      const diffs: BeforeAfterDiff[] = []
      if (Math.abs(initialTransaction.amount - finalAmount) > 0.01) {
        diffs.push({
          label: 'إجمالي الفاتورة',
          before: money(initialTransaction.amount),
          after: money(finalAmount),
        })
      }
      const prevPaid = initialInvoiceSummary?.paid ?? 0
      if (Math.abs(prevPaid - (paidOverride ?? prevPaid)) > 0.01) {
        diffs.push({
          label: 'المسدّد على الفاتورة',
          before: money(prevPaid),
          after: money(paidOverride ?? prevPaid),
        })
      }
      if (selectedCustomer) {
        const currentRem = customerBalance(selectedCustomer, transactions).remaining
        const deltaRem = (finalAmount - initialTransaction.amount) - ((paidOverride ?? prevPaid) - prevPaid)
        if (Math.abs(deltaRem) > 0.01 && selectedCustomer.id === initialTransaction.customerId) {
          diffs.push({
            label: `المتبقي على ${selectedCustomer.name}`,
            before: money(currentRem),
            after: money(Math.max(0, currentRem + deltaRem)),
          })
        }
      }
      const stockDiffs = computeNetStockDiffs(products, initialTransaction.items, effectiveItems)
      for (const s of stockDiffs) {
        diffs.push({
          label: `مخزون ${s.productName}`,
          before: `${s.beforeStock} ${s.unit}`,
          after: `${s.afterStock} ${s.unit}`,
        })
      }

      const commitInvoice = () => {
        onSave(payload)
        onClose()
      }
      if (diffs.length) {
        setPendingCommit({ diffs, commit: commitInvoice })
        return
      }
      commitInvoice()
      return
    }

    onSave(payload)
    onClose()
  }

  const modalTitle = isEditingCash
    ? 'تعديل فاتورة بيع كاش'
    : isEditingTx
      ? (initialTransaction?.type === 'payment' ? 'تعديل دفعة / خصم' : 'تعديل الفاتورة')
      : 'تسجيل حركة حساب'

  return (
    <>
      <Modal title={modalTitle} onClose={onClose} wide>
        <form className="form-stack" onSubmit={submit}>
          {!isEditingTx && !isEditingCash && (
            <div className="transaction-type-switch three-cols">
              <button type="button" className={mode === 'debt' ? 'active debt' : ''} onClick={() => setMode('debt')}>فاتورة دين</button>
              <button type="button" className={mode === 'payment' ? 'active payment' : ''} onClick={() => setMode('payment')}>تسجيل سداد / خصم</button>
              {onSaveCashSale && <button type="button" className={mode === 'cash' ? 'active cash' : ''} onClick={() => setMode('cash')}>بيع كاش</button>}
            </div>
          )}

          {mode === 'payment' && (
            <>
              <Field label="الزبون">
                <select
                  required
                  value={customerId}
                  onChange={event => {
                    const nextId = event.target.value
                    setCustomerId(nextId)
                    setCustomerName(customers.find(c => c.id === nextId)?.name ?? '')
                    setInvoiceId('')
                  }}
                >
                  <option value="" disabled>اختر الزبون</option>
                  {customers.map(customer => (
                    <option key={customer.id} value={customer.id}>
                      {customer.name}{customer.phone ? ` (${customer.phone})` : ''}
                    </option>
                  ))}
                </select>
              </Field>

              {customerInvoices.length > 0 && (
                <Field label="ربط بفاتورة محددة (اختياري)">
                  <select value={invoiceId} onChange={e => setInvoiceId(e.target.value)}>
                    <option value="">دفعة عامة على الحساب (تخصم من الأقدم)</option>
                    {customerInvoices.map(inv => (
                      <option key={inv.invoice.id} value={inv.invoice.id}>
                        {new Date(inv.invoice.createdAt).toLocaleDateString('ar-YE')} — الإجمالي {money(inv.invoice.amount)} (المتبقي {money(inv.remaining)})
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </>
          )}

          {(mode === 'debt' || mode === 'cash') && (
            <Field label={mode === 'cash' ? 'اسم الزبون (اختياري)' : 'اسم الزبون الكامل'}>
              <input
                required={mode === 'debt'}
                list="daftar-customer-names"
                value={customerName}
                onChange={event => {
                  const name = event.target.value
                  setCustomerName(name)
                  setConfirmBlocked(false)
                  setCustomerId(customers.find(c => normalizeArabicText(c.name) === normalizeArabicText(name))?.id ?? '')
                }}
                placeholder={mode === 'cash' ? 'زبون نقدي أو اختر اسماً' : 'اختر زبوناً أو اكتب الاسم الكامل'}
              />
              <datalist id="daftar-customer-names">
                {customers.map(customer => <option key={customer.id} value={customer.name} />)}
              </datalist>
            </Field>
          )}

          {mode === 'debt' && matchingCustomers.length > 0 && !customers.some(c => c.id === customerId) && (
            <div className="voice-customer-options" aria-label="زبائن مشابهون">
              {matchingCustomers.slice(0, 5).map(customer => (
                <button
                  type="button"
                  key={customer.id}
                  onClick={() => {
                    setCustomerId(customer.id)
                    setCustomerName(customer.name)
                    setConfirmBlocked(false)
                  }}
                >
                  <strong>{customer.name}{customer.blocked ? ' ⛔ ممنوع من الدين' : ''}</strong>
                  <small dir="ltr">{customer.phone || 'لا يوجد رقم هاتف'}</small>
                </button>
              ))}
            </div>
          )}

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

          <Field label={mode === 'debt' ? 'تاريخ ووقت الفاتورة' : mode === 'cash' ? 'تاريخ ووقت البيع' : 'تاريخ ووقت الدفعة'}>
            <input required type="datetime-local" value={dateTime} onChange={event => setDateTime(event.target.value)} />
          </Field>

          {isItemsMode && (
            <>
              <div className="cart-entry invoice-item-entry">
                <Field label="إضافة صنف">
                  <input list="daftar-product-names" value={itemName} onChange={event => chooseItem(event.target.value)} placeholder="مثال: سكر" />
                  <datalist id="daftar-product-names">
                    {activeProducts.map(product => <option key={product.id} value={product.name} />)}
                  </datalist>
                </Field>
                <Field label="الكمية">
                  <input type="number" min="0.01" step="any" inputMode="decimal" value={qty} onChange={event => setQty(event.target.value)} />
                </Field>
                <Field label="سعر الوحدة">
                  <input type="number" min="0" step="any" inputMode="decimal" value={unitPrice} onChange={event => setUnitPrice(event.target.value)} placeholder={currencyInfo(currency).symbol} />
                </Field>
                <button type="button" className="button button-outline add-item-button" onClick={addItem}>
                  <Plus size={16} /> إضافة صنف
                </button>
              </div>

              {selectedProductStockAlert && selectedProductStockAlert.level !== 'ok' && (
                <div className={`inline-alert ${selectedProductStockAlert.level === 'low' ? 'warning-alert' : ''}`}>
                  <TriangleAlert size={16} />
                  <span>{selectedProductStockAlert.message}</span>
                </div>
              )}

              {items.length > 0 && (
                <div className="cart-list invoice-item-list">
                  {items.map((item, index) => (
                    <div className="invoice-item-edit-row" key={`${index}-${item.productId ?? 'custom'}`}>
                      <input
                        aria-label="اسم الصنف"
                        list="daftar-product-names"
                        value={item.productName}
                        onChange={e => updateItemField(index, { productName: e.target.value })}
                      />
                      <input
                        aria-label="الكمية"
                        type="number"
                        min="0.01"
                        step="any"
                        inputMode="decimal"
                        value={item.qty}
                        onChange={e => updateItemField(index, { qty: Number(e.target.value) || 0 })}
                      />
                      <input
                        aria-label="سعر الوحدة"
                        type="number"
                        min="0"
                        step="any"
                        inputMode="decimal"
                        value={item.unitPriceAtTime}
                        onChange={e => updateItemField(index, { unitPriceAtTime: Number(e.target.value) || 0 })}
                      />
                      <strong className="item-line-total">{money(item.qty * item.unitPriceAtTime)}</strong>
                      <button
                        type="button"
                        className="icon-button danger-icon"
                        onClick={() => setItems(current => current.filter((_, itemIndex) => itemIndex !== index))}
                        aria-label={`حذف ${item.productName}`}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                  <div className="cart-total">
                    <span>{mode === 'cash' ? 'إجمالي البيع الكاش' : 'إجمالي الفاتورة'}</span>
                    <strong>{money(total)}</strong>
                  </div>
                </div>
              )}

              {!items.length && initialTransaction && (
                <Field label={`مبلغ الفاتورة (${currencyInfo(currency).label})`}>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    inputMode="decimal"
                    value={amount}
                    onChange={e => setAmount(e.target.value)}
                  />
                </Field>
              )}

              {mode === 'debt' && (
                <div className="form-row">
                  <Field label="حالة الفاتورة">
                    <select value={invoiceStatus} onChange={e => setInvoiceStatus(e.target.value as InvoiceStatus)}>
                      <option value="unpaid">غير مسددة</option>
                      <option value="partial">مسددة جزئياً</option>
                      <option value="paid">مسددة بالكامل</option>
                    </select>
                  </Field>
                  {invoiceStatus === 'partial' && (
                    <Field label={`المبلغ المسدّد من الفاتورة (${currencyInfo(currency).symbol})`}>
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        inputMode="decimal"
                        value={partialPaid}
                        onChange={e => setPartialPaid(e.target.value)}
                        placeholder="أدخل المبلغ المسدّد"
                      />
                    </Field>
                  )}
                </div>
              )}
            </>
          )}

          {mode === 'payment' && (
            <div className="form-row">
              <Field label={`مبلغ الدفعة (${currencyInfo(currency).label})`}>
                <input
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={amount}
                  onChange={event => setAmount(event.target.value)}
                  placeholder="0 إذا كان خصماً فقط"
                />
              </Field>
              <Field label={`مبلغ الخصم (اختياري — ${currencyInfo(currency).symbol})`}>
                <input
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={discountAmount}
                  onChange={event => setDiscountAmount(event.target.value)}
                  placeholder="مثال: 500"
                />
              </Field>
            </div>
          )}

          <Field label={mode === 'debt' ? 'ملاحظة الفاتورة (اختياري)' : 'ملاحظة (اختياري)'}>
            <input value={note} onChange={event => setNote(event.target.value)} placeholder="مثال: مشتريات اليوم" />
          </Field>

          {error && <div className="inline-alert" role="alert">{error}</div>}
          {isItemsMode && items.length > 0 && (
            <p className="form-hint">
              {initialTransaction || initialCashSale
                ? 'عند تعديل الكمية يتم تعديل المخزون عكسياً تلقائياً وحفظ التغيير في سجل العمليات.'
                : 'يتم خصم الكمية من المخزون تلقائياً وحفظ سعر الوحدة وقت البيع.'}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" className="button button-quiet" onClick={onClose}>
              <Minus size={16} /> إلغاء
            </button>
            <button type="submit" className="button button-primary">
              {isEditingTx || isEditingCash ? 'حفظ التعديلات' : mode === 'debt' ? 'حفظ الفاتورة' : mode === 'cash' ? 'حفظ البيع الكاش' : 'حفظ السداد'}
            </button>
          </div>
        </form>
      </Modal>

      {pendingCommit && (
        <BeforeAfterConfirmModal
          title="تأكيد التعديل (قبل / بعد)"
          subtitle="سيؤدي هذا التعديل إلى تغيير الأرقام أو المخزون التالي:"
          diffs={pendingCommit.diffs}
          onConfirm={pendingCommit.commit}
          onClose={() => setPendingCommit(null)}
        />
      )}
    </>
  )
}
