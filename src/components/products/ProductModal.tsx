import { useMemo, useState } from 'react'
import { Sparkles, Trash2 } from 'lucide-react'
import type { BeforeAfterDiff, Product, ProductDraft } from '../../types/ledger.types'
import { BeforeAfterConfirmModal, ConfirmModal, Field, Modal, money, useCurrency } from '../shared'
import { currencyInfo } from '../../services/ledger/currency'
import { suggestExpiryDate } from '../../services/inventory/inventoryEngine'

export const ProductModal = ({
  product,
  initialName,
  categories,
  onSave,
  onDelete,
  onClose,
}: {
  product?: Product
  initialName?: string
  categories: string[]
  onSave: (product: ProductDraft) => void
  onDelete?: (productId: string) => void
  onClose: () => void
}) => {
  const currency = useCurrency()
  const [name, setName] = useState(product?.name ?? initialName ?? '')
  const [category, setCategory] = useState(product?.category ?? categories[0] ?? 'عام')
  const [price, setPrice] = useState(product?.price.toString() ?? '')
  const [costPrice, setCostPrice] = useState(product?.costPrice !== undefined ? product.costPrice.toString() : '')
  const [unit, setUnit] = useState(product?.unit ?? 'قطعة')
  const [stock, setStock] = useState(product?.stock !== undefined ? product.stock.toString() : '')
  const [expiryDate, setExpiryDate] = useState(product?.expiryDate ?? '')
  const [barcode, setBarcode] = useState(product?.barcode ?? '')
  const [pendingConfirm, setPendingConfirm] = useState<{ diffs: BeforeAfterDiff[]; draft: ProductDraft } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const aiExpirySuggestion = useMemo(() => suggestExpiryDate(name), [name])

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim() || !price || Number(price) < 0) return

    const draft: ProductDraft = {
      id: product?.id,
      name: name.trim(),
      category,
      price: Number(price),
      costPrice: costPrice !== '' && Number(costPrice) >= 0 ? Number(costPrice) : undefined,
      unit,
      stock: stock !== '' && Number(stock) >= 0 ? Number(stock) : undefined,
      expiryDate: expiryDate || undefined,
      barcode: barcode.trim() || undefined,
      active: product?.active ?? true,
    }

    if (product) {
      const diffs: BeforeAfterDiff[] = []
      if (product.price !== draft.price) {
        diffs.push({ label: 'سعر البيع', before: money(product.price), after: money(draft.price) })
      }
      if (product.stock !== draft.stock) {
        diffs.push({
          label: 'كمية المخزون',
          before: product.stock !== undefined ? `${product.stock} ${product.unit}` : 'غير محدد',
          after: draft.stock !== undefined ? `${draft.stock} ${draft.unit}` : 'غير محدد',
        })
      }
      if (product.costPrice !== draft.costPrice) {
        diffs.push({
          label: 'سعر التكلفة',
          before: product.costPrice !== undefined ? money(product.costPrice) : 'غير محدد',
          after: draft.costPrice !== undefined ? money(draft.costPrice) : 'غير محدد',
        })
      }
      if (diffs.length) {
        setPendingConfirm({ diffs, draft })
        return
      }
    }

    onSave(draft)
    onClose()
  }

  return (
    <>
      <Modal title={product ? 'تعديل بيانات المنتج' : 'إضافة منتج جديد'} onClose={onClose}>
        <form className="form-stack" onSubmit={submit}>
          <Field label="اسم المنتج">
            <input autoFocus required value={name} onChange={event => setName(event.target.value)} placeholder="مثال: سكر أو حليب" />
          </Field>
          <div className="form-row">
            <Field label="التصنيف">
              <input required list="daftar-product-categories" value={category} onChange={event => setCategory(event.target.value)} />
              <datalist id="daftar-product-categories">{categories.map(item => <option key={item} value={item} />)}</datalist>
            </Field>
            <Field label="الوحدة">
              <input required list="daftar-product-units" value={unit} onChange={event => setUnit(event.target.value)} />
              <datalist id="daftar-product-units">{['كيس', 'علبة', 'شريط', 'قطعة', 'كيلو', 'لتر', 'متر', 'زوج'].map(item => <option key={item} value={item} />)}</datalist>
            </Field>
          </div>
          <div className="form-row">
            <Field label={`سعر البيع (${currencyInfo(currency).label})`}>
              <input required type="number" min="0" step="any" inputMode="decimal" value={price} onChange={event => setPrice(event.target.value)} placeholder="أدخل سعر البيع" />
            </Field>
            <Field label="سعر التكلفة / الشراء (اختياري)">
              <input type="number" min="0" step="any" inputMode="decimal" value={costPrice} onChange={event => setCostPrice(event.target.value)} placeholder="لحساب الربح" />
            </Field>
          </div>
          <div className="form-row">
            <Field label="الكمية في المخزون">
              <input type="number" min="0" step="any" inputMode="decimal" value={stock} onChange={event => setStock(event.target.value)} placeholder="مثال: 20" />
            </Field>
            <Field label="تاريخ الانتهاء (اختياري)">
              <input type="date" value={expiryDate} onChange={event => setExpiryDate(event.target.value)} />
            </Field>
          </div>
          {aiExpirySuggestion && (
            <div className="expiry-suggestion-box">
              <div>
                <Sparkles size={15} />
                <span>اقتراح تاريخ الانتهاء: <b dir="ltr">{aiExpirySuggestion.date}</b> <small>({aiExpirySuggestion.reason})</small></span>
              </div>
              <button type="button" className="button button-outline" onClick={() => setExpiryDate(aiExpirySuggestion.date)}>
                استخدام المقترح
              </button>
            </div>
          )}
          <Field label="الباركود (اختياري)">
            <input value={barcode} onChange={event => setBarcode(event.target.value)} placeholder="أدخل الباركود" />
          </Field>
          <p className="form-hint">الكمية تنقص تلقائياً عند البيع بالدين أو الكاش، وتُحفظ أسعار العمليات كما سُجلت.</p>
          <div className="modal-actions">
            {product && onDelete && (
              <button type="button" className="button button-danger-outline" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={15} /> حذف
              </button>
            )}
            <button type="button" className="button button-quiet" onClick={onClose}>إلغاء</button>
            <button type="submit" className="button button-primary">{product ? 'حفظ التعديلات' : 'حفظ المنتج'}</button>
          </div>
        </form>
      </Modal>

      {pendingConfirm && (
        <BeforeAfterConfirmModal
          title="تأكيد تعديل المنتج والمخزون"
          subtitle={`مراجعة التغييرات على «${pendingConfirm.draft.name}»:`}
          diffs={pendingConfirm.diffs}
          onConfirm={() => {
            onSave(pendingConfirm.draft)
            onClose()
          }}
          onClose={() => setPendingConfirm(null)}
        />
      )}

      {confirmDelete && product && onDelete && (
        <ConfirmModal
          title="حذف المنتج"
          message={`هل أنت متأكد من حذف المنتج «${product.name}» من المخزون؟`}
          confirmLabel="نعم، احذف المنتج"
          danger
          onConfirm={() => {
            onDelete(product.id)
            onClose()
          }}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </>
  )
}
