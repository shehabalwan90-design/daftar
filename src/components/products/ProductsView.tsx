import { useMemo, useState } from 'react'
import { AlertTriangle, Archive, Boxes, CalendarClock, ChevronDown, Pencil, Plus, Search, Tag } from 'lucide-react'
import type { Product, ProductDraft } from '../../types/ledger.types'
import { daysUntilExpiry, getExpiryAlert, getStockAlert } from '../../services/inventory/inventoryEngine'
import { useMoney } from '../shared'
import { ProductModal } from './ProductModal'

export const ProductsView = ({
  products,
  categories,
  suggestions,
  onSave,
  onDelete,
}: {
  products: Product[]
  categories: string[]
  suggestions: string[]
  onSave: (product: ProductDraft) => void
  onDelete?: (productId: string) => void
}) => {
  const fmt = useMoney()
  const [subTab, setSubTab] = useState<'all' | 'expiring'>('all')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('الكل')
  const [showInactive, setShowInactive] = useState(false)
  const [editing, setEditing] = useState<Product | null | undefined>(undefined)
  const [suggestionName, setSuggestionName] = useState('')

  const filtered = useMemo(() => products.filter(product =>
    (showInactive || product.active)
    && (category === 'الكل' || product.category === category)
    && product.name.toLowerCase().includes(search.trim().toLowerCase()),
  ), [products, category, search, showInactive])

  const expiringProducts = useMemo(() => products
    .filter(product => product.active && product.expiryDate)
    .map(product => ({
      product,
      days: daysUntilExpiry(product.expiryDate!),
      alert: getExpiryAlert(product),
    }))
    .sort((a, b) => a.days - b.days), [products])

  const stockAlerts = useMemo(() => products
    .filter(product => product.active && product.stock !== undefined && product.stock < 5)
    .map(product => ({ product, alert: getStockAlert(product)! })), [products])

  const urgentExpiryAlerts = useMemo(
    () => expiringProducts.filter(item => item.days <= 7),
    [expiringProducts],
  )

  const filters = ['الكل', ...new Set(products.map(product => product.category))]
  const categoryOptions = [...new Set([...categories, ...products.map(product => product.category)])]

  return (
    <section className="content-card">
      <div className="section-heading inside">
        <div>
          <h2>المنتجات والمخزون</h2>
          <p>تتبّع الكميات المتوفرة، تنبيهات النفاد، وتواريخ الانتهاء مع التعديل الفوري</p>
        </div>
        <button className="button button-primary" onClick={() => { setSuggestionName(''); setEditing(null) }}>
          <Plus size={17} /> إضافة منتج
        </button>
      </div>

      <div className="subtab-bar" role="tablist" aria-label="عرض المنتجات">
        <button type="button" role="tab" aria-selected={subTab === 'all'} className={`subtab-btn ${subTab === 'all' ? 'active' : ''}`} onClick={() => setSubTab('all')}>
          <Boxes size={16} /> كل المنتجات والمخزون ({products.filter(p => p.active).length.toLocaleString('ar-YE')})
        </button>
        <button type="button" role="tab" aria-selected={subTab === 'expiring'} className={`subtab-btn ${subTab === 'expiring' ? 'active' : ''}`} onClick={() => setSubTab('expiring')}>
          <CalendarClock size={16} /> قريب الانتهاء ({urgentExpiryAlerts.length.toLocaleString('ar-YE')})
        </button>
      </div>

      {stockAlerts.length > 0 && (
        <div className="inventory-alerts-strip">
          {stockAlerts.map(({ product, alert }) => (
            <div key={product.id} className={`inventory-alert-pill ${alert.level === 'out' ? 'red' : 'yellow'}`}>
              <AlertTriangle size={15} />
              <span>{alert.message}</span>
            </div>
          ))}
        </div>
      )}

      {urgentExpiryAlerts.length > 0 && subTab === 'all' && (
        <div className="inventory-alerts-strip">
          {urgentExpiryAlerts.map(({ product, alert }) => alert && (
            <div key={`exp-${product.id}`} className={`inventory-alert-pill ${alert.level === 'warning' ? 'yellow' : 'red'}`}>
              <CalendarClock size={15} />
              <span>{alert.message}</span>
            </div>
          ))}
        </div>
      )}

      {subTab === 'expiring' ? (
        <div className="expiry-list-panel">
          {expiringProducts.length ? (
            <div className="expiry-rows">
              {expiringProducts.map(({ product, alert }) => (
                <article key={product.id} className={`expiry-row ${alert?.level ?? 'ok'}`}>
                  <div>
                    <strong>{product.name}</strong>
                    <small>
                      تاريخ الانتهاء: <span dir="ltr">{product.expiryDate}</span> • المتوفر: {product.stock !== undefined ? `${product.stock.toLocaleString('ar-YE')} ${product.unit}` : 'غير محدد'}
                    </small>
                  </div>
                  <span className={`expiry-badge ${alert?.level ?? 'ok'}`}>{alert?.message}</span>
                  <button className="button button-outline tiny-btn" onClick={() => setEditing(product)}>
                    <Pencil size={14} /> تعديل
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state compact">
              <CalendarClock size={28} />
              <strong>لا توجد منتجات مسجلة بتاريخ انتهاء</strong>
              <p>أضف تاريخ الانتهاء للمنتجات لمتابعتها هنا مرتبة حسب الأقرب انتهاءً.</p>
            </div>
          )}
        </div>
      ) : (
        <>
          {suggestions.filter(name => !products.some(product => product.name === name)).length > 0 && (
            <div className="suggestion-strip">
              <div>
                <strong>اقتراحات تناسب نوع محلك</strong>
                <small>اختر منتجاً وحدد سعره ومخزونه بنفسك</small>
              </div>
              <div className="suggestion-chips">
                {suggestions.filter(name => !products.some(product => product.name === name)).map(name => (
                  <button key={name} onClick={() => { setSuggestionName(name); setEditing(null) }}>
                    <Plus size={14} /> {name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="product-toolbar">
            <label className="search-field">
              <Search size={18} />
              <input value={search} onChange={event => setSearch(event.target.value)} placeholder="ابحث عن منتج..." />
            </label>
            <label className="select-field">
              <Tag size={17} />
              <select value={category} onChange={event => setCategory(event.target.value)}>
                {filters.map(item => <option key={item}>{item}</option>)}
              </select>
              <ChevronDown size={15} />
            </label>
            <button className={`filter-toggle ${showInactive ? 'selected' : ''}`} onClick={() => setShowInactive(value => !value)}>
              <Archive size={16} /> {showInactive ? 'إخفاء غير النشط' : 'عرض غير النشط'}
            </button>
          </div>

          <div className="product-grid">
            {filtered.map(product => {
              const stockAlert = getStockAlert(product)
              const expiryAlert = getExpiryAlert(product)
              return (
                <article className={`product-card ${!product.active ? 'inactive' : ''}`} key={product.id}>
                  <div className="product-card-top">
                    <span className="product-mark"><Boxes size={20} /></span>
                    <button className={`tiny-status ${product.active ? 'active' : ''}`} onClick={() => onSave({ ...product, active: !product.active })}>
                      {product.active ? 'نشط' : 'متوقف'}
                    </button>
                  </div>
                  <small>{product.category}</small>
                  <h3>{product.name}</h3>
                  <div className="product-price">{fmt(product.price)} <span>/ {product.unit}</span></div>
                  {product.stock !== undefined && (
                    <p className={`stock-label ${stockAlert?.level ?? ''}`}>
                      {stockAlert && stockAlert.level !== 'ok' ? stockAlert.message : `المتوفر: ${product.stock.toLocaleString('ar-YE')} ${product.unit}`}
                    </p>
                  )}
                  {product.expiryDate && (
                    <p className={`expiry-card-label ${expiryAlert?.level ?? ''}`}>
                      {expiryAlert && expiryAlert.level !== 'ok' ? expiryAlert.message : `الانتهاء: ${product.expiryDate}`}
                    </p>
                  )}
                  <button className="edit-price" onClick={() => setEditing(product)}>
                    <Pencil size={13} /> تعديل المنتج والمخزون
                  </button>
                </article>
              )
            })}
            {!filtered.length && (
              <div className="empty-state product-empty">
                <span>📦</span>
                <strong>لا توجد منتجات مطابقة</strong>
                <p>أضف منتجاً جديداً أو غيّر كلمات البحث.</p>
                {!products.length && <button className="button button-primary" onClick={() => setEditing(null)}>إضافة أول منتج</button>}
              </div>
            )}
          </div>
        </>
      )}

      {editing !== undefined && (
        <ProductModal
          product={editing ?? undefined}
          initialName={suggestionName}
          categories={categoryOptions.length ? categoryOptions : ['عام']}
          onSave={onSave}
          onDelete={onDelete}
          onClose={() => setEditing(undefined)}
        />
      )}
    </section>
  )
}
