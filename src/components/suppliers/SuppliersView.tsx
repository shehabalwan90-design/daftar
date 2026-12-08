import { useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpLeft, Pencil, Plus, Trash2, Truck } from 'lucide-react'
import type { BeforeAfterDiff, Supplier, SupplierTransaction, TransactionItem } from '../../types/ledger.types'
import { supplierSummary } from '../../services/inventory/inventoryEngine'
import { BeforeAfterConfirmModal, ConfirmModal, Field, Modal, money, useMoney } from '../shared'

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

export const SuppliersView = ({
  suppliers,
  supplierTransactions,
  onAddDebt,
  onPaySupplier,
  onUpdateSupplier,
  onDeleteSupplier,
  onUpdateSupplierTransaction,
  onDeleteSupplierTransaction,
  onToast,
}: {
  suppliers: Supplier[]
  supplierTransactions: SupplierTransaction[]
  onAddDebt: (input: {
    supplierId?: string
    supplierName?: string
    supplierPhone?: string
    amount: number
    items?: TransactionItem[]
    itemsDescription?: string
    note?: string
    createdAt?: string
  }) => void
  onPaySupplier: (input: { supplierId: string; amount: number; note?: string; createdAt?: string }) => void
  onUpdateSupplier: (supplierId: string, input: { name: string; phone?: string }) => void
  onDeleteSupplier: (supplierId: string) => void
  onUpdateSupplierTransaction: (txId: string, input: {
    amount: number
    items?: TransactionItem[]
    itemsDescription?: string
    note?: string
    createdAt?: string
  }) => void
  onDeleteSupplierTransaction: (txId: string) => void
  onToast: (message: string) => void
}) => {
  const fmt = useMoney()
  const { rows, totalRemaining } = useMemo(
    () => supplierSummary(suppliers, supplierTransactions),
    [suppliers, supplierTransactions],
  )

  // Modal state: add/edit supplier debt invoice
  const [debtModalOpen, setDebtModalOpen] = useState(false)
  const [editingDebtTx, setEditingDebtTx] = useState<SupplierTransaction | null>(null)
  const [supplierName, setSupplierName] = useState('')
  const [supplierPhone, setSupplierPhone] = useState('')
  const [amount, setAmount] = useState('')
  const [itemsDescription, setItemsDescription] = useState('')
  const [debtItems, setDebtItems] = useState<TransactionItem[]>([])
  const [itemInputName, setItemInputName] = useState('')
  const [itemInputQty, setItemInputQty] = useState('1')
  const [itemInputPrice, setItemInputPrice] = useState('')
  const [debtNote, setDebtNote] = useState('')
  const [debtDateTime, setDebtDateTime] = useState(toDateTimeLocalInput())

  // Modal state: add/edit supplier payment
  const [payingSupplier, setPayingSupplier] = useState<Supplier | null>(null)
  const [editingPaymentTx, setEditingPaymentTx] = useState<SupplierTransaction | null>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payDateTime, setPayDateTime] = useState(toDateTimeLocalInput())
  const [payNote, setPayNote] = useState('')

  // Modal state: edit supplier profile
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null)
  const [editSupName, setEditSupName] = useState('')
  const [editSupPhone, setEditSupPhone] = useState('')
  const [deletingSupplier, setDeletingSupplier] = useState<Supplier | null>(null)

  // Before/After confirm modal
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string
    diffs: BeforeAfterDiff[]
    danger?: boolean
    commit: () => void
  } | null>(null)

  const itemsTotal = useMemo(
    () => debtItems.reduce((sum, item) => sum + item.qty * item.unitPriceAtTime, 0),
    [debtItems],
  )

  const openNewDebtModal = (presetSupplier?: Supplier) => {
    setEditingDebtTx(null)
    setSupplierName(presetSupplier?.name ?? '')
    setSupplierPhone(presetSupplier?.phone ?? '')
    setAmount('')
    setItemsDescription('')
    setDebtItems([])
    setItemInputName('')
    setItemInputQty('1')
    setItemInputPrice('')
    setDebtNote('')
    setDebtDateTime(toDateTimeLocalInput())
    setDebtModalOpen(true)
  }

  const openEditDebtModal = (tx: SupplierTransaction, supplier: Supplier) => {
    setEditingDebtTx(tx)
    setSupplierName(supplier.name)
    setSupplierPhone(supplier.phone ?? '')
    setAmount(String(tx.amount))
    setItemsDescription(tx.itemsDescription ?? '')
    setDebtItems(tx.items ? tx.items.map(i => ({ ...i })) : [])
    setItemInputName('')
    setItemInputQty('1')
    setItemInputPrice('')
    setDebtNote(tx.note ?? '')
    setDebtDateTime(toDateTimeLocalInput(new Date(tx.createdAt)))
    setDebtModalOpen(true)
  }

  const addDebtItem = () => {
    const clean = itemInputName.trim()
    const q = Number(itemInputQty)
    const p = Number(itemInputPrice)
    if (!clean || !Number.isFinite(q) || q <= 0 || !Number.isFinite(p) || p < 0) return
    setDebtItems(prev => [...prev, {
      productName: clean,
      qty: q,
      unitPriceAtTime: p,
      total: q * p,
    }])
    setItemInputName('')
    setItemInputQty('1')
    setItemInputPrice('')
  }

  const submitDebt = (event: React.FormEvent) => {
    event.preventDefault()
    let effectiveItems = [...debtItems]
    if (itemInputName.trim() && Number(itemInputQty) > 0 && itemInputPrice.trim() !== '') {
      const q = Number(itemInputQty)
      const p = Number(itemInputPrice)
      effectiveItems.push({
        productName: itemInputName.trim(),
        qty: q,
        unitPriceAtTime: p,
        total: q * p,
      })
    }
    effectiveItems = effectiveItems.map(i => ({ ...i, total: i.qty * i.unitPriceAtTime }))
    const computedAmount = effectiveItems.length
      ? effectiveItems.reduce((sum, item) => sum + item.total, 0)
      : Number(amount)

    if (!Number.isFinite(computedAmount) || computedAmount <= 0) return
    const desc = itemsDescription.trim()
      || (effectiveItems.length ? effectiveItems.map(i => `${i.qty} × ${i.productName}`).join('، ') : undefined)
    const createdAtIso = isoFromDateTimeLocal(debtDateTime)

    if (editingDebtTx) {
      const supRow = rows.find(r => r.supplier.id === editingDebtTx.supplierId)
      const diffs: BeforeAfterDiff[] = []
      if (Math.abs(editingDebtTx.amount - computedAmount) > 0.01) {
        diffs.push({ label: 'إجمالي فاتورة المورد', before: fmt(editingDebtTx.amount), after: fmt(computedAmount) })
        if (supRow) {
          const nextRem = Math.max(0, supRow.remaining - editingDebtTx.amount + computedAmount)
          diffs.push({ label: `المتبقي للمورد ${supRow.supplier.name}`, before: fmt(supRow.remaining), after: fmt(nextRem) })
        }
      }
      const commitEdit = () => {
        onUpdateSupplierTransaction(editingDebtTx.id, {
          amount: computedAmount,
          items: effectiveItems.length ? effectiveItems : undefined,
          itemsDescription: desc,
          note: debtNote.trim() || undefined,
          createdAt: createdAtIso,
        })
        onToast('تم تعديل فاتورة المورد وإعادة حساب الإجماليات')
        setDebtModalOpen(false)
      }
      if (diffs.length) {
        setPendingConfirm({ title: 'تأكيد تعديل فاتورة المورد', diffs, commit: commitEdit })
        return
      }
      commitEdit()
      return
    }

    if (!supplierName.trim()) return
    onAddDebt({
      supplierName: supplierName.trim(),
      supplierPhone: supplierPhone.trim() || undefined,
      amount: computedAmount,
      items: effectiveItems.length ? effectiveItems : undefined,
      itemsDescription: desc,
      note: debtNote.trim() || undefined,
      createdAt: createdAtIso,
    })
    onToast(`تم تسجيل دين للمورد ${supplierName.trim()}`)
    setDebtModalOpen(false)
  }

  const submitPay = (event: React.FormEvent) => {
    event.preventDefault()
    if (!payingSupplier) return
    const num = Number(payAmount)
    if (!Number.isFinite(num) || num <= 0) return
    const createdAtIso = isoFromDateTimeLocal(payDateTime)

    if (editingPaymentTx) {
      const supRow = rows.find(r => r.supplier.id === payingSupplier.id)
      const diffs: BeforeAfterDiff[] = []
      if (Math.abs(editingPaymentTx.amount - num) > 0.01) {
        diffs.push({ label: 'مبلغ دفعة المورد', before: fmt(editingPaymentTx.amount), after: fmt(num) })
        if (supRow) {
          const nextRem = Math.max(0, supRow.remaining + editingPaymentTx.amount - num)
          diffs.push({ label: `المتبقي للمورد ${payingSupplier.name}`, before: fmt(supRow.remaining), after: fmt(nextRem) })
        }
      }
      const commitPayEdit = () => {
        onUpdateSupplierTransaction(editingPaymentTx.id, {
          amount: num,
          note: payNote.trim() || 'سداد للمورد',
          createdAt: createdAtIso,
        })
        onToast(`تم تعديل دفعة المورد ${payingSupplier.name}`)
        setPayingSupplier(null)
        setEditingPaymentTx(null)
      }
      if (diffs.length) {
        setPendingConfirm({ title: 'تأكيد تعديل دفعة المورد', diffs, commit: commitPayEdit })
        return
      }
      commitPayEdit()
      return
    }

    onPaySupplier({
      supplierId: payingSupplier.id,
      amount: num,
      note: payNote.trim() || undefined,
      createdAt: createdAtIso,
    })
    onToast(`تم تسجيل سداد ${fmt(num)} للمورد ${payingSupplier.name}`)
    setPayingSupplier(null)
  }

  const requestDeleteSupplierTx = (tx: SupplierTransaction, supplier: Supplier, currentRemaining: number) => {
    const nextRem = tx.type === 'debt'
      ? Math.max(0, currentRemaining - tx.amount)
      : Math.max(0, currentRemaining + tx.amount)
    setPendingConfirm({
      title: tx.type === 'debt' ? 'حذف فاتورة مورد' : 'حذف دفعة مورد',
      danger: true,
      diffs: [
        { label: tx.type === 'debt' ? 'مبلغ الفاتورة المحذوفة' : 'مبلغ الدفعة المحذوفة', before: fmt(tx.amount), after: 'محذوف' },
        { label: `المتبقي للمورد ${supplier.name}`, before: fmt(currentRemaining), after: fmt(nextRem) },
      ],
      commit: () => {
        onDeleteSupplierTransaction(tx.id)
        onToast('تم الحذف وإعادة حساب رصيد المورد')
      },
    })
  }

  return (
    <div className="suppliers-layout">
      <section className="supplier-total-banner">
        <div className="supplier-total-copy">
          <span className="supplier-icon"><Truck size={22} /></span>
          <div>
            <small>إجمالي ديوني لجميع الموردين</small>
            <strong>{fmt(totalRemaining)}</strong>
          </div>
        </div>
        <button className="button button-primary" onClick={() => openNewDebtModal()}>
          <Plus size={17} /> إضافة دين مورد
        </button>
      </section>

      <section className="content-card">
        <div className="section-heading inside">
          <div>
            <h2>ديوني للموردين</h2>
            <p>سجّل مشترياتك الآجلة ومدفوعاتك للموردين مع إمكانية التعديل والحذف الكامل</p>
          </div>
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
                    <span>عليك له: <b>{fmt(debt)}</b></span>
                    <span>سددت: <b>{fmt(paid)}</b></span>
                    <span className={`supplier-remaining ${remaining > 0 ? 'due' : 'clear'}`}>
                      المتبقي: <strong>{fmt(remaining)}</strong>
                    </span>
                  </div>
                  <div className="inline-row-actions">
                    <button
                      type="button"
                      className="button button-quiet tiny-btn"
                      onClick={() => {
                        setEditingSupplier(supplier)
                        setEditSupName(supplier.name)
                        setEditSupPhone(supplier.phone ?? '')
                      }}
                    >
                      <Pencil size={14} /> تعديل المورد
                    </button>
                    <button
                      type="button"
                      className="button button-outline tiny-btn"
                      onClick={() => openNewDebtModal(supplier)}
                    >
                      <Plus size={14} /> فاتورة
                    </button>
                    {remaining > 0 && (
                      <button
                        type="button"
                        className="button button-primary tiny-btn"
                        onClick={() => {
                          setEditingPaymentTx(null)
                          setPayingSupplier(supplier)
                          setPayAmount('')
                          setPayNote('')
                          setPayDateTime(toDateTimeLocalInput())
                        }}
                      >
                        <ArrowDownLeft size={14} /> سداد
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button-danger-outline tiny-btn"
                      onClick={() => setDeletingSupplier(supplier)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </header>

                <div className="supplier-history">
                  {transactions.map(tx => (
                    <div key={tx.id} className="supplier-history-row">
                      <span className={`history-icon ${tx.type}`}>
                        {tx.type === 'debt' ? <ArrowUpLeft size={15} /> : <ArrowDownLeft size={15} />}
                      </span>
                      <div>
                        <strong>
                          {tx.type === 'debt' ? (tx.itemsDescription || 'بضاعة من المورد') : (tx.note || 'سداد للمورد')}
                        </strong>
                        {tx.items && tx.items.length > 0 && (
                          <small>
                            {tx.items.map(i => `${i.productName} (${i.qty} × ${money(i.unitPriceAtTime)})`).join(' • ')}
                          </small>
                        )}
                        <small>{new Date(tx.createdAt).toLocaleString('ar-YE', { dateStyle: 'medium', timeStyle: 'short' })}</small>
                      </div>
                      <strong className={tx.type === 'debt' ? 'debt-amount' : 'paid-amount'}>
                        {tx.type === 'debt' ? '+' : '−'} {fmt(tx.amount)}
                      </strong>
                      <div className="inline-row-actions">
                        <button
                          type="button"
                          className="tiny-action-btn"
                          onClick={() => {
                            if (tx.type === 'debt') {
                              openEditDebtModal(tx, supplier)
                            } else {
                              setEditingPaymentTx(tx)
                              setPayingSupplier(supplier)
                              setPayAmount(String(tx.amount))
                              setPayNote(tx.note ?? '')
                              setPayDateTime(toDateTimeLocalInput(new Date(tx.createdAt)))
                            }
                          }}
                        >
                          <Pencil size={13} /> تعديل
                        </button>
                        <button
                          type="button"
                          className="tiny-action-btn danger"
                          onClick={() => requestDeleteSupplierTx(tx, supplier, remaining)}
                        >
                          <Trash2 size={13} /> حذف
                        </button>
                      </div>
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
            <button className="button button-primary" onClick={() => openNewDebtModal()}>
              <Plus size={16} /> إضافة دين مورد
            </button>
          </div>
        )}
      </section>

      {debtModalOpen && (
        <Modal title={editingDebtTx ? 'تعديل فاتورة مورد' : 'إضافة دين لمورد'} onClose={() => setDebtModalOpen(false)} wide>
          <form className="form-stack" onSubmit={submitDebt}>
            {!editingDebtTx && (
              <div className="form-row">
                <Field label="اسم المورد">
                  <input
                    required
                    autoFocus
                    list="daftar-suppliers-list"
                    value={supplierName}
                    onChange={event => setSupplierName(event.target.value)}
                    placeholder="مثال: محمد المورد أو شركة النصر"
                  />
                  <datalist id="daftar-suppliers-list">
                    {suppliers.map(s => <option key={s.id} value={s.name} />)}
                  </datalist>
                </Field>
                <Field label="رقم الهاتف (اختياري)">
                  <input type="tel" dir="ltr" value={supplierPhone} onChange={event => setSupplierPhone(event.target.value)} placeholder="9677..." />
                </Field>
              </div>
            )}

            <Field label="التاريخ والوقت">
              <input required type="datetime-local" value={debtDateTime} onChange={event => setDebtDateTime(event.target.value)} />
            </Field>

            <div className="cart-entry invoice-item-entry">
              <Field label="صنف (اختياري)">
                <input value={itemInputName} onChange={e => setItemInputName(e.target.value)} placeholder="مثال: سكر" />
              </Field>
              <Field label="الكمية">
                <input type="number" min="0.01" step="any" inputMode="decimal" value={itemInputQty} onChange={e => setItemInputQty(e.target.value)} />
              </Field>
              <Field label="سعر الوحدة">
                <input type="number" min="0" step="any" inputMode="decimal" value={itemInputPrice} onChange={e => setItemInputPrice(e.target.value)} placeholder="السعر" />
              </Field>
              <button type="button" className="button button-outline add-item-button" onClick={addDebtItem}>
                <Plus size={15} /> إضافة صنف
              </button>
            </div>

            {debtItems.length > 0 && (
              <div className="cart-list invoice-item-list">
                {debtItems.map((item, idx) => (
                  <div className="invoice-item-edit-row" key={idx}>
                    <input
                      value={item.productName}
                      onChange={e => setDebtItems(prev => prev.map((it, i) => i === idx ? { ...it, productName: e.target.value } : it))}
                    />
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      value={item.qty}
                      onChange={e => setDebtItems(prev => prev.map((it, i) => {
                        if (i !== idx) return it
                        const q = Number(e.target.value) || 0
                        return { ...it, qty: q, total: q * it.unitPriceAtTime }
                      }))}
                    />
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={item.unitPriceAtTime}
                      onChange={e => setDebtItems(prev => prev.map((it, i) => {
                        if (i !== idx) return it
                        const p = Number(e.target.value) || 0
                        return { ...it, unitPriceAtTime: p, total: it.qty * p }
                      }))}
                    />
                    <strong className="item-line-total">{fmt(item.qty * item.unitPriceAtTime)}</strong>
                    <button
                      type="button"
                      className="icon-button danger-icon"
                      onClick={() => setDebtItems(prev => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
                <div className="cart-total">
                  <span>إجمالي الأصناف</span>
                  <strong>{fmt(itemsTotal)}</strong>
                </div>
              </div>
            )}

            {!debtItems.length && (
              <Field label="المبلغ المطلوب للمورد">
                <input
                  required
                  type="number"
                  min="0.01"
                  step="any"
                  inputMode="decimal"
                  value={amount}
                  onChange={event => setAmount(event.target.value)}
                  placeholder="أدخل المبلغ"
                />
              </Field>
            )}

            <Field label="وصف البضاعة / الأصناف">
              <input
                value={itemsDescription}
                onChange={event => setItemsDescription(event.target.value)}
                placeholder="مثال: ١٠ أكياس سكر و٥ كراتين زيت"
              />
            </Field>
            <Field label="ملاحظة (اختياري)">
              <input value={debtNote} onChange={e => setDebtNote(e.target.value)} placeholder="ملاحظة إضافية" />
            </Field>
            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => setDebtModalOpen(false)}>إلغاء</button>
              <button type="submit" className="button button-primary">{editingDebtTx ? 'حفظ التعديلات' : 'حفظ'}</button>
            </div>
          </form>
        </Modal>
      )}

      {payingSupplier && (
        <Modal
          title={editingPaymentTx ? `تعديل دفعة للمورد: ${payingSupplier.name}` : `تسجيل سداد للمورد: ${payingSupplier.name}`}
          onClose={() => { setPayingSupplier(null); setEditingPaymentTx(null) }}
        >
          <form className="form-stack" onSubmit={submitPay}>
            <Field label="المبلغ المدفوع">
              <input
                required
                autoFocus
                type="number"
                min="0.01"
                step="any"
                inputMode="decimal"
                value={payAmount}
                onChange={event => setPayAmount(event.target.value)}
                placeholder="مثال: 20000"
              />
            </Field>
            <Field label="التاريخ والوقت">
              <input required type="datetime-local" value={payDateTime} onChange={event => setPayDateTime(event.target.value)} />
            </Field>
            <Field label="ملاحظة (اختياري)">
              <input value={payNote} onChange={event => setPayNote(event.target.value)} placeholder="مثال: دفعة نقدية" />
            </Field>
            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => { setPayingSupplier(null); setEditingPaymentTx(null) }}>إلغاء</button>
              <button type="submit" className="button button-primary">{editingPaymentTx ? 'حفظ التعديلات' : 'حفظ السداد'}</button>
            </div>
          </form>
        </Modal>
      )}

      {editingSupplier && (
        <Modal title="تعديل بيانات المورد" onClose={() => setEditingSupplier(null)}>
          <form
            className="form-stack"
            onSubmit={event => {
              event.preventDefault()
              if (!editSupName.trim()) return
              onUpdateSupplier(editingSupplier.id, { name: editSupName.trim(), phone: editSupPhone.trim() || undefined })
              onToast('تم تعديل بيانات المورد')
              setEditingSupplier(null)
            }}
          >
            <Field label="اسم المورد">
              <input required autoFocus value={editSupName} onChange={e => setEditSupName(e.target.value)} />
            </Field>
            <Field label="رقم الجوال (اختياري)">
              <input type="tel" dir="ltr" value={editSupPhone} onChange={e => setEditSupPhone(e.target.value)} />
            </Field>
            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => setEditingSupplier(null)}>إلغاء</button>
              <button type="submit" className="button button-primary">حفظ التعديلات</button>
            </div>
          </form>
        </Modal>
      )}

      {deletingSupplier && (
        <ConfirmModal
          title="حذف المورد"
          message={`هل أنت متأكد من حذف المورد «${deletingSupplier.name}» وجميع فواتيره ومدفوعاته؟`}
          confirmLabel="نعم، احذف المورد"
          danger
          onConfirm={() => {
            onDeleteSupplier(deletingSupplier.id)
            onToast(`تم حذف المورد ${deletingSupplier.name}`)
          }}
          onClose={() => setDeletingSupplier(null)}
        />
      )}

      {pendingConfirm && (
        <BeforeAfterConfirmModal
          title={pendingConfirm.title}
          subtitle="سيتم إعادة حساب رصيد المورد وإجمالي ديون الموردين:"
          diffs={pendingConfirm.diffs}
          danger={pendingConfirm.danger}
          onConfirm={pendingConfirm.commit}
          onClose={() => setPendingConfirm(null)}
        />
      )}
    </div>
  )
}
