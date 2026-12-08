import { useState, type ReactNode } from 'react'
import {
  Ban,
  BarChart3,
  Bell,
  Boxes,
  ChartNoAxesCombined,
  Cloud,
  CloudOff,
  FileBarChart2,
  FileUp,
  History,
  Menu,
  Mic,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Settings,
  Store,
  Truck,
  Users,
  WifiOff,
  X,
} from 'lucide-react'
import type { AppTab, Shop } from '../../types/ledger.types'
import { shopTypeLabel } from '../../constants/shopTypes'
import type { TopSyncBadgeState } from '../../hooks/useDaftarStore'

const navigation: Array<{ id: AppTab; label: string; shortLabel: string; icon: typeof Store }> = [
  { id: 'home', label: 'الرئيسية', shortLabel: 'الرئيسية', icon: ChartNoAxesCombined },
  { id: 'customers', label: 'الزبائن', shortLabel: 'الزبائن', icon: Users },
  { id: 'products', label: 'المخزون والمنتجات', shortLabel: 'المخزون', icon: Boxes },
  { id: 'suppliers', label: 'ديوني للموردين', shortLabel: 'الموردين', icon: Truck },
  { id: 'blocked', label: 'الممنوعين من الدين', shortLabel: 'الممنوعين', icon: Ban },
  { id: 'report', label: 'تقرير اليوم', shortLabel: 'تقرير اليوم', icon: FileBarChart2 },
  { id: 'collections', label: 'التحصيل', shortLabel: 'التحصيل', icon: Bell },
  { id: 'import', label: 'استيراد من تطبيق آخر', shortLabel: 'استيراد', icon: FileUp },
  { id: 'analytics', label: 'تحليل البيانات', shortLabel: 'التحليل', icon: BarChart3 },
  { id: 'audit', label: 'سجل العمليات', shortLabel: 'السجل', icon: History },
  { id: 'settings', label: 'الإعدادات', shortLabel: 'الإعدادات', icon: Settings },
]

const mobilePrimaryIds: AppTab[] = ['home', 'customers', 'products', 'suppliers', 'report']

const syncLabel = (state: TopSyncBadgeState): string => {
  if (state === 'synced') return 'تمت المزامنة ✓'
  if (state === 'offline') return 'بانتظار الاتصال...'
  if (state === 'syncing') return 'جارٍ المزامنة...'
  if (state === 'token_expired') return 'إعادة ربط Drive'
  if (state === 'error') return 'تعذّرت المزامنة'
  return 'محفوظ محلياً'
}

export const AppShell = ({
  tab,
  setTab,
  shop,
  shops,
  onSelectShop,
  topSyncBadge,
  onNewTransaction,
  onOpenAssistant,
  children,
}: {
  tab: AppTab
  setTab: (tab: AppTab) => void
  shop: Shop
  shops: Shop[]
  onSelectShop: (id: string) => void
  topSyncBadge: TopSyncBadgeState
  onNewTransaction: () => void
  onOpenAssistant: () => void
  children: ReactNode
}) => {
  const [moreOpen, setMoreOpen] = useState(false)
  const mobilePrimary = navigation.filter(item => mobilePrimaryIds.includes(item.id))
  const mobileSecondary = navigation.filter(item => !mobilePrimaryIds.includes(item.id))

  const chooseTab = (next: AppTab) => {
    setTab(next)
    setMoreOpen(false)
  }

  const label = syncLabel(topSyncBadge)

  return (
    <div className="app-shell" dir="rtl">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">د</div>
          <div>
            <strong>دَفتر</strong>
            <small>حسابات محلك بسهولة</small>
          </div>
        </div>
        <div className="shop-switcher">
          <span className="shop-avatar">🏪</span>
          <div className="shop-select-wrap">
            <small>المحل الحالي</small>
            <select value={shop.id} onChange={event => onSelectShop(event.target.value)} aria-label="اختر المحل">
              {shops.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <small>{shopTypeLabel(shop.type, shop.customType)}</small>
          </div>
        </div>
        <nav className="side-nav" aria-label="القائمة الرئيسية">
          {navigation.map(({ id, label: navLabel, icon: Icon }) => (
            <button key={id} onClick={() => chooseTab(id)} className={`nav-item ${tab === id ? 'active' : ''}`}>
              <Icon size={19} />
              <span>{navLabel}</span>
              {tab === id && <span className="nav-indicator" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className={`connection ${topSyncBadge}`}>
            <span className="connection-dot" />
            {topSyncBadge === 'synced' ? <Cloud size={16} />
              : topSyncBadge === 'offline' ? <WifiOff size={16} />
                : topSyncBadge === 'syncing' ? <RefreshCw size={16} />
                  : <CloudOff size={16} />}
            <span>{label}</span>
          </div>
          <div className="owner-card">
            <span className="owner-avatar">{shop.ownerName.slice(0, 1)}</span>
            <div>
              <strong>{shop.ownerName}</strong>
              <small>{shop.email || shop.phone || 'مالك المحل'}</small>
            </div>
            <Menu size={18} />
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>
            <p className="eyebrow">{shop.name} <span>•</span> {shopTypeLabel(shop.type, shop.customType)}</p>
            <h1>{navigation.find(item => item.id === tab)?.label ?? 'دَفتر'}</h1>
          </div>
          <div className="topbar-actions">
            <span className={`online-pill ${topSyncBadge}`} role="status">
              <span />
              {label}
            </span>
            <button className="button button-outline quick-action" onClick={() => chooseTab('report')}>
              <FileBarChart2 size={17} /> تقرير اليوم
            </button>
            <button className="button button-primary quick-action" onClick={onNewTransaction}>
              <Plus size={18} /> تسجيل حركة
            </button>
          </div>
        </header>

        <div className="page-content">{children}</div>

        <div className="floating-ai-cta">
          <button type="button" className="ai-big-button" onClick={onOpenAssistant}>
            <Mic size={20} />
            <span>اسأل المساعد الذكي</span>
          </button>
        </div>

        {moreOpen && (
          <div className="mobile-more-backdrop" onClick={() => setMoreOpen(false)}>
            <div className="mobile-more-sheet" onClick={event => event.stopPropagation()}>
              <div className="mobile-more-header">
                <strong>المزيد من الصفحات</strong>
                <button className="icon-button" onClick={() => setMoreOpen(false)} aria-label="إغلاق"><X size={18} /></button>
              </div>
              <div className="mobile-more-grid">
                {mobileSecondary.map(({ id, label: itemLabel, icon: Icon }) => (
                  <button key={id} className={`mobile-more-item ${tab === id ? 'active' : ''}`} onClick={() => chooseTab(id)}>
                    <Icon size={20} />
                    <span>{itemLabel}</span>
                  </button>
                ))}
                <button className="mobile-more-item" onClick={() => { setMoreOpen(false); onNewTransaction() }}>
                  <Plus size={20} />
                  <span>تسجيل حركة</span>
                </button>
              </div>
            </div>
          </div>
        )}

        <nav className="mobile-nav" aria-label="القائمة الرئيسية">
          {mobilePrimary.map(({ id, shortLabel, icon: Icon }) => (
            <button key={id} onClick={() => chooseTab(id)} className={tab === id ? 'active' : ''}>
              <Icon size={20} />
              <span>{shortLabel}</span>
            </button>
          ))}
          <button onClick={() => setMoreOpen(open => !open)} className={!mobilePrimaryIds.includes(tab) || moreOpen ? 'active' : ''}>
            <MoreHorizontal size={20} />
            <span>المزيد</span>
          </button>
        </nav>
      </main>
    </div>
  )
}
