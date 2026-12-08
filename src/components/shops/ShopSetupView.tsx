import { useState } from 'react'
import { Store } from 'lucide-react'
import { shopTypes } from '../../constants/shopTypes'
import { arabicErrorMessage } from '../../services/storage/errorMessages'
import type { CurrencyCode, ShopType } from '../../types/ledger.types'
import { currencies } from '../../services/ledger/currency'
import { Field, Modal } from '../shared'

export const ShopSetupView = ({
  defaultOwnerName = '',
  defaultPhone = '',
  onCreate,
  onClose,
}: {
  defaultOwnerName?: string
  defaultPhone?: string
  onCreate: (input: {
    name: string
    ownerName: string
    phone: string
    type: ShopType
    customType?: string
    currency?: CurrencyCode
  }) => Promise<boolean>
  onClose: () => void
}) => {
  const [name, setName] = useState('')
  const [ownerName, setOwnerName] = useState(defaultOwnerName)
  const [phone, setPhone] = useState(defaultPhone)
  const [type, setType] = useState<ShopType>('grocery')
  const [customType, setCustomType] = useState('')
  const [currency, setCurrency] = useState<CurrencyCode>('YER')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onCreate({
        name: name.trim(),
        ownerName: ownerName.trim(),
        phone: phone.trim(),
        type,
        customType: type === 'other' ? customType.trim() : undefined,
        currency,
      })
      onClose()
    } catch (issue) {
      console.error('تعذّر إنشاء المحل:', issue)
      const detail = issue instanceof Error ? issue.message : String(issue)
      setError(`${arabicErrorMessage(issue, detail)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="إضافة محل جديد" onClose={onClose} wide>
      <form className="form-stack" onSubmit={event => void submit(event)}>
        <div className="shop-type-grid">
          {shopTypes.map(item => (
            <button
              type="button"
              key={item.id}
              className={`shop-type-option ${type === item.id ? 'selected' : ''}`}
              onClick={() => setType(item.id)}
            >
              <span>{item.icon}</span>
              <strong>{item.label}</strong>
            </button>
          ))}
        </div>
        {type === 'other' && (
          <Field label="نوع المحل">
            <input required value={customType} onChange={event => setCustomType(event.target.value)} placeholder="اكتب نوع المحل" />
          </Field>
        )}
        <div className="form-row">
          <Field label="اسم المحل">
            <input required value={name} onChange={event => setName(event.target.value)} placeholder="مثال: بقالة النور" />
          </Field>
          <Field label="اسم المالك">
            <input required value={ownerName} onChange={event => setOwnerName(event.target.value)} placeholder="اسمك الكامل" />
          </Field>
        </div>
        <div className="form-row">
          <Field label="رقم الجوال">
            <input type="tel" dir="ltr" required value={phone} onChange={event => setPhone(event.target.value)} placeholder="9677..." />
          </Field>
          <Field label="العملة">
            <select value={currency} onChange={e => setCurrency(e.target.value as CurrencyCode)}>
              {currencies.map(c => (
                <option key={c.code} value={c.code}>{c.label} ({c.symbol})</option>
              ))}
            </select>
          </Field>
        </div>
        <div className="setup-hint">
          <Store size={17} />
          <span>يبدأ المحل الجديد بدفتر نظيف تماماً وبمعرّف `shop_id` مستقل عن أي محل آخر.</span>
        </div>
        {error && <div className="inline-alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-quiet" onClick={onClose}>إلغاء</button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? 'جارٍ إنشاء المحل...' : 'إنشاء المحل النظيف'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
