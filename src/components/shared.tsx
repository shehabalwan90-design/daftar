import { createContext, useContext, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { CurrencyCode, DebtorRatingColor } from '../types/ledger.types'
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
