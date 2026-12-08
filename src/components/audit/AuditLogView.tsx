import { useMemo, useState } from 'react'
import { History, Search } from 'lucide-react'
import type { AuditLogEntry } from '../../types/ledger.types'

const entityLabels: Record<AuditLogEntry['entityType'], string> = {
  customer: 'زبون',
  invoice: 'فاتورة دين',
  payment: 'دفعة / خصم',
  product: 'منتج / مخزون',
  supplier: 'مورد',
  supplier_tx: 'حركة مورد',
  cash_sale: 'بيع كاش',
  shop: 'إعدادات المحل',
  import: 'استيراد حسابات',
  backup: 'نسخة احتياطية',
}

const actionLabels: Record<AuditLogEntry['action'], string> = {
  create: 'إضافة',
  edit: 'تعديل',
  delete: 'حذف',
  block: 'حظر',
  unblock: 'فك حظر',
  import: 'استيراد',
  restore: 'استعادة',
}

export const AuditLogView = ({ auditLogs }: { auditLogs: AuditLogEntry[] }) => {
  const [search, setSearch] = useState('')
  const [filterType, setFilterType] = useState<string>('all')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return auditLogs.filter(entry => {
      if (filterType !== 'all' && entry.entityType !== filterType) return false
      if (!q) return true
      return entry.summary.toLowerCase().includes(q)
        || entry.changes.some(c =>
          c.field.toLowerCase().includes(q)
          || c.oldValue.toLowerCase().includes(q)
          || c.newValue.toLowerCase().includes(q),
        )
    })
  }, [auditLogs, filterType, search])

  return (
    <section className="content-card">
      <div className="section-heading inside">
        <div>
          <h2>سجل العمليات والتعديلات</h2>
          <p>توثيق كامل لكل تعديل أو حذف أو استيراد: ماذا تعدل، القيمة القديمة، القيمة الجديدة، والتاريخ والوقت</p>
        </div>
      </div>

      <div className="product-toolbar">
        <label className="search-field">
          <Search size={18} />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث في سجل التعديلات..." />
        </label>
        <label className="select-field">
          <select value={filterType} onChange={e => setFilterType(e.target.value)}>
            <option value="all">جميع العمليات</option>
            {Object.entries(entityLabels).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
        </label>
      </div>

      {filtered.length ? (
        <div className="audit-list">
          {filtered.map(entry => (
            <article key={entry.id} className="audit-card">
              <header className="audit-card-head">
                <div className="audit-badges">
                  <span className={`audit-badge action-${entry.action}`}>{actionLabels[entry.action]}</span>
                  <span className="audit-badge entity">{entityLabels[entry.entityType]}</span>
                </div>
                <small dir="ltr">
                  {new Date(entry.createdAt).toLocaleString('ar-YE', { dateStyle: 'medium', timeStyle: 'short' })}
                </small>
              </header>
              <strong className="audit-summary">{entry.summary}</strong>
              {entry.changes.length > 0 && (
                <div className="audit-changes-grid">
                  {entry.changes.map((ch, idx) => (
                    <div key={idx} className="audit-change-row">
                      <span>{ch.field}:</span>
                      <span className="before-chip">قبل: <b>{ch.oldValue}</b></span>
                      <span className="before-after-arrow">←</span>
                      <span className="after-chip">بعد: <b>{ch.newValue}</b></span>
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <History size={30} />
          <strong>لا توجد عمليات مسجلة بعد</strong>
          <p>كل إضافة أو تعديل أو حذف أو استيراد سيُحفظ هنا بالتفصيل مع القيمة القديمة والجديدة.</p>
        </div>
      )}
    </section>
  )
}
