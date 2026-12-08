import { createContext, useContext, useState, type ReactNode } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import type { BeforeAfterDiff, CurrencyCode, DebtorRatingColor } from '../types/ledger.types'
import { formatMoney } from '../services/ledger/currency'

export const DebtorRatingBadge = ({ color, label }: { color: DebtorRatingColor; label: string }) => (
  <span className={`debtor-rating-badge ${color}`} title={label}>
    <span className="rating-circle" aria-hidden="true" />
    <span>{label}</span>
  </span>
)

let activeCurrency: CurrencyCode = 'YER'

export const setGlobalCurrency = (currency: CurrencyCode) => {
  activeCurrency = currency
}

export const getGlobalCurrency = (): CurrencyCode => activeCurrency

const CurrencyContext = createContext<CurrencyCode>('YER')

export const CurrencyProvider = ({ currency = 'YER', children }: { currency?: CurrencyCode; children: ReactNode }) => {
  activeCurrency = currency
  return <CurrencyContext.Provider value={currency}>{children}</CurrencyContext.Provider>
}

export const useCurrency = () => useContext(CurrencyContext)

export const money = (amount: number, currency?: CurrencyCode) =>
  formatMoney(amount, currency ?? activeCurrency)

export const useMoney = () => {
  const currency = useCurrency()
  return (amount: number) => formatMoney(amount, currency)
}

export const Modal = ({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) => (
  <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className={`modal-card ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
      <header className="modal-heading">
        <h2>{title}</h2>
        <button className="icon-button" onClick={onClose} aria-label="إغلاق"><X size={20} /></button>
      </header>
      {children}
    </section>
  </div>
)

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="field"><span>{label}</span>{children}</label>
)

export const ConfirmModal = ({
  title = 'هل أنت متأكد؟',
  message,
  confirmLabel = 'نعم، متأكد',
  cancelLabel = 'إلغاء',
  danger = false,
  onConfirm,
  onClose,
}: {
  title?: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  onConfirm: () => void | Promise<void>
  onClose: () => void
}) => (
  <Modal title={title} onClose={onClose}>
    <div className="form-stack">
      <p className="confirm-modal-message">{message}</p>
      <div className="modal-actions">
        <button type="button" className="button button-quiet" onClick={onClose}>{cancelLabel}</button>
        <button
          type="button"
          className={`button ${danger ? 'button-danger' : 'button-primary'}`}
          onClick={() => { void onConfirm(); onClose() }}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  </Modal>
)

export const BeforeAfterConfirmModal = ({
  title = 'تأكيد التعديل',
  subtitle,
  diffs,
  confirmLabel = 'تأكيد وحفظ التعديل',
  danger = false,
  onConfirm,
  onClose,
}: {
  title?: string
  subtitle?: string
  diffs: BeforeAfterDiff[]
  confirmLabel?: string
  danger?: boolean
  onConfirm: () => void | Promise<void>
  onClose: () => void
}) => (
  <Modal title={title} onClose={onClose}>
    <div className="form-stack">
      {subtitle && <p className="confirm-modal-message">{subtitle}</p>}
      <div className="before-after-list" aria-label="مقارنة قبل وبعد التعديل">
        {diffs.map((item, idx) => (
          <div key={`${item.label}-${idx}`} className="before-after-card">
            <strong className="before-after-label">{item.label}</strong>
            <div className="before-after-values">
              <span className="before-chip">قبل: <b>{item.before}</b></span>
              <span className="before-after-arrow">←</span>
              <span className="after-chip">بعد: <b>{item.after}</b></span>
            </div>
          </div>
        ))}
      </div>
      <div className="modal-actions">
        <button type="button" className="button button-quiet" onClick={onClose}>تراجع</button>
        <button
          type="button"
          className={`button ${danger ? 'button-danger' : 'button-primary'}`}
          onClick={() => { void onConfirm(); onClose() }}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  </Modal>
)

export const DoubleConfirmDeleteModal = ({
  entityLabel,
  remainingFormatted,
  hasBalance,
  onConfirm,
  onClose,
}: {
  entityLabel: string
  remainingFormatted: string
  hasBalance: boolean
  onConfirm: () => void | Promise<void>
  onClose: () => void
}) => {
  const [step, setStep] = useState<1 | 2>(1)

  if (!hasBalance) {
    return (
      <ConfirmModal
        title={`حذف ${entityLabel}`}
        message={`هل أنت متأكد من حذف «${entityLabel}»؟ لا يوجد عليه رصيد متبقٍ.`}
        confirmLabel="نعم، احذف"
        danger
        onConfirm={onConfirm}
        onClose={onClose}
      />
    )
  }

  return (
    <Modal title={step === 1 ? 'تنبيه: الزبون عليه رصيد متبقٍ' : 'تأكيد نهائي للحذف'} onClose={onClose}>
      <div className="form-stack">
        <div className="blocked-red-warning" role="alert">
          <div className="blocked-red-warning-head">
            <AlertTriangle size={20} />
            <strong>
              {step === 1
                ? `الزبون «${entityLabel}» ما زال عليه رصيد متبقٍ قدره ${remainingFormatted}`
                : `تأكيد ثانٍ: سيتم حذف «${entityLabel}» وشطب مبلغ ${remainingFormatted} نهائياً!`}
            </strong>
          </div>
          <p className="confirm-modal-message">
            {step === 1
              ? 'حذف هذا الزبون سيحذف جميع فواتيره وسجلات سداده من الدفتر. هل تريد المتابعة؟'
              : 'هذا الإجراء لا يمكن التراجع عنه بعد التنفيذ. اضغط تأكيد الحذف النهائي فقط إذا كنت متأكداً تماماً.'}
          </p>
        </div>
        <div className="modal-actions">
          <button type="button" className="button button-quiet" onClick={onClose}>إلغاء</button>
          {step === 1 ? (
            <button type="button" className="button button-danger" onClick={() => setStep(2)}>
              متابعة إلى التأكيد الثاني
            </button>
          ) : (
            <button
              type="button"
              className="button button-danger"
              onClick={() => { void onConfirm(); onClose() }}
            >
              تأكيد الحذف النهائي ({remainingFormatted})
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}

export const BackupRestoreChoiceModal = ({
  sourceLabel,
  customersCount,
  invoicesCount,
  paymentsCount,
  productsCount,
  busy,
  onChooseMode,
  onClose,
}: {
  sourceLabel: string
  customersCount: number
  invoicesCount: number
  paymentsCount: number
  productsCount: number
  busy?: boolean
  onChooseMode: (mode: 'merge' | 'replace') => void | Promise<void>
  onClose: () => void
}) => {
  const [confirmReplaceStep, setConfirmReplaceStep] = useState(false)

  if (confirmReplaceStep) {
    return (
      <Modal title="تأكيد ثانٍ لاستبدال الكل" onClose={onClose}>
        <div className="form-stack">
          <div className="blocked-red-warning" role="alert">
            <div className="blocked-red-warning-head">
              <AlertTriangle size={20} />
              <strong>سيتم مسح جميع البيانات الحالية في هذا المحل واستبدالها بالكامل!</strong>
            </div>
            <p className="confirm-modal-message">
              هل أنت متأكد من استبدال كل البيانات الحالية بملف «{sourceLabel}» ({customersCount} زبون، {invoicesCount} فاتورة، {paymentsCount} دفعة)؟
            </p>
          </div>
          <div className="modal-actions">
            <button type="button" className="button button-quiet" onClick={() => setConfirmReplaceStep(false)}>
              رجوع
            </button>
            <button
              type="button"
              className="button button-danger"
              disabled={busy}
              onClick={() => void onChooseMode('replace')}
            >
              {busy ? 'جارٍ الاستبدال...' : 'نعم، استبدل الكل نهائياً'}
            </button>
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title="استعادة نسخة احتياطية" onClose={onClose}>
      <div className="form-stack">
        <div className="payment-invoice-summary">
          <strong>تم التحقق من صحة الملف وتطابق معرّف المحل ✓</strong>
          <span>المصدر: {sourceLabel}</span>
          <span>الزبائن: {customersCount.toLocaleString('ar-YE')} • الفواتير: {invoicesCount.toLocaleString('ar-YE')} • الدفعات: {paymentsCount.toLocaleString('ar-YE')} • المنتجات: {productsCount.toLocaleString('ar-YE')}</span>
        </div>
        <p className="confirm-modal-message">
          اختر طريقة الاستعادة المطلوبة:
        </p>
        <div className="restore-mode-grid">
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={() => void onChooseMode('merge')}
          >
            دمج مع الحالي (تجاهل المكرر برقم الجوال)
          </button>
          <button
            type="button"
            className="button button-danger-outline"
            disabled={busy}
            onClick={() => setConfirmReplaceStep(true)}
          >
            استبدال الكل
          </button>
        </div>
        <div className="modal-actions">
          <button type="button" className="button button-quiet" onClick={onClose}>إلغاء</button>
        </div>
      </div>
    </Modal>
  )
}
