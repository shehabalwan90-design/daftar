import { useState } from 'react'
import { Ban, Pencil, ShieldCheck, ShieldOff } from 'lucide-react'
import type { Customer } from '../../types/ledger.types'
import type { CustomerWithBalance } from '../dashboard/DashboardView'
import { DebtorRatingBadge, useMoney } from '../shared'

export const BlockedCustomersView = ({
  customers,
  onToggleBlock,
  onSelectCustomer,
  onEditCustomer,
  onToast,
}: {
  customers: CustomerWithBalance[]
  onToggleBlock: (customerId: string, blocked: boolean) => void
  onSelectCustomer: (customerId: string) => void
  onEditCustomer: (customer: Customer) => void
  onToast: (message: string) => void
}) => {
  const fmt = useMoney()
  const [selectedToBlock, setSelectedToBlock] = useState('')
  const blocked = customers.filter(customer => customer.blocked)
  const unblocked = customers.filter(customer => !customer.blocked)

  const blockSelected = () => {
    const target = unblocked.find(customer => customer.id === selectedToBlock)
    if (!target) return
    onToggleBlock(target.id, true)
    setSelectedToBlock('')
    onToast(`تم وضع علامة «ممنوع من الدين» على ${target.name}`)
  }

  return (
    <div className="blocked-layout">
      <section className="content-card">
        <div className="section-heading inside">
          <div>
            <h2>الممنوعين من الدين</h2>
            <p>قائمة الزبائن المحظورين من تسجيل دين جديد حتى يتم فك الحظر عنهم</p>
          </div>
          {unblocked.length > 0 && (
            <div className="block-picker">
              <select value={selectedToBlock} onChange={event => setSelectedToBlock(event.target.value)} aria-label="اختر زبوناً لحظر الدين عنه">
                <option value="">اختر زبوناً لحظره...</option>
                {unblocked.map(customer => (
                  <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` (${customer.phone})` : ''}</option>
                ))}
              </select>
              <button type="button" className="button button-dark" disabled={!selectedToBlock} onClick={blockSelected}>
                <Ban size={16} /> حظر — لا تدينه
              </button>
            </div>
          )}
        </div>

        {blocked.length ? (
          <div className="blocked-list">
            {blocked.map(customer => (
              <article key={customer.id} className="blocked-row">
                <button className="blocked-customer-link" onClick={() => onSelectCustomer(customer.id)}>
                  <span className="blocked-black-mark" title="ممنوع من الدين"><Ban size={18} /></span>
                  <div>
                    <strong className="name-with-rating">
                      {customer.name}
                      <span className="blocked-pill">ممنوع من الدين — لا تدينه</span>
                      <DebtorRatingBadge color={customer.rating.color} label={customer.rating.label} />
                    </strong>
                    <small dir="ltr">{customer.phone || 'لا يوجد رقم هاتف'}</small>
                  </div>
                </button>
                <strong className="balance-text critical">{fmt(customer.remaining)}</strong>
                <button
                  type="button"
                  className="button button-quiet"
                  onClick={() => onEditCustomer(customer)}
                >
                  <Pencil size={15} /> تعديل
                </button>
                <button
                  type="button"
                  className="button button-outline"
                  onClick={() => {
                    onToggleBlock(customer.id, false)
                    onToast(`تم فك الحظر عن ${customer.name}`)
                  }}
                >
                  <ShieldCheck size={16} /> فك الحظر
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <ShieldOff size={30} />
            <strong>لا يوجد زبائن ممنوعون من الدين</strong>
            <p>يمكنك وضع علامة «لا تدينه» على أي زبون من هنا أو من صفحة الزبون.</p>
          </div>
        )}
      </section>
    </div>
  )
}
