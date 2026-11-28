import { ArrowDownLeft, ArrowUpLeft, CalendarCheck2, Wallet } from 'lucide-react'
import type { DashboardMetrics } from '../../services/ledger/ledgerEngine'
import { useMoney } from '../shared'

export const HeaderStats = ({ metrics }: { metrics: DashboardMetrics }) => {
  const fmt = useMoney()
  return (
    <div className="stats-grid stats-grid-4">
      <div className="stat-card">
        <span className="stat-icon amber"><ArrowUpLeft size={18} /></span>
        <div><span className="stat-label">إجمالي ديون اليوم</span><strong>{fmt(metrics.todayDebts)}</strong></div>
      </div>
      <div className="stat-card">
        <span className="stat-icon gold"><CalendarCheck2 size={18} /></span>
        <div><span className="stat-label">إجمالي ديون هذا الشهر</span><strong>{fmt(metrics.monthDebts)}</strong></div>
      </div>
      <div className="stat-card">
        <span className="stat-icon teal"><ArrowDownLeft size={18} /></span>
        <div><span className="stat-label">إجمالي المسدد هذا الشهر</span><strong>{fmt(metrics.monthPaid)}</strong></div>
      </div>
      <div className="stat-card">
        <span className="stat-icon emerald"><Wallet size={18} /></span>
        <div><span className="stat-label">إجمالي المبلغ المتبقي</span><strong>{fmt(metrics.totalRemaining)}</strong></div>
      </div>
    </div>
  )
}
