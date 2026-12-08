import type { CashSale, Product, Supplier, SupplierTransaction, Transaction } from '../../types/ledger.types'
import { isInCurrentMonth, isSameLocalDay, localDateKey, paymentCashOnly } from '../ledger/ledgerEngine'
import { normalizeArabicText } from '../customers/customerName'

const DAY_MS = 86400000

export interface StockAlert {
  level: 'out' | 'low' | 'ok'
  message: string
}

export const getStockAlert = (product: Product): StockAlert | null => {
  if (product.stock === undefined) return null
  if (product.stock <= 0) {
    return { level: 'out', message: `نفد المخزون! ${product.name} خلص` }
  }
  if (product.stock < 5) {
    return { level: 'low', message: `قريب يخلص (${product.stock.toLocaleString('ar-YE')} ${product.unit})` }
  }
  return { level: 'ok', message: `متوفر (${product.stock.toLocaleString('ar-YE')} ${product.unit})` }
}

export interface ExpiryAlert {
  level: 'expired' | 'critical' | 'warning' | 'ok'
  daysRemaining: number
  message: string
}

export const daysUntilExpiry = (expiryDate: string, now = new Date()): number => {
  const [y, m, d] = expiryDate.split('-').map(Number)
  if (!y || !m || !d) return 999
  const expiryLocal = new Date(y, m - 1, d, 0, 0, 0, 0)
  const todayLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
  return Math.round((expiryLocal.getTime() - todayLocal.getTime()) / DAY_MS)
}

export const getExpiryAlert = (product: Product, now = new Date()): ExpiryAlert | null => {
  if (!product.expiryDate) return null
  const days = daysUntilExpiry(product.expiryDate, now)
  if (days < 0) {
    return { level: 'expired', daysRemaining: days, message: `انتهى — لا تبيعه (${product.name})` }
  }
  if (days === 0) {
    return { level: 'critical', daysRemaining: 0, message: `انتبه! ${product.name} ينتهي اليوم، بيعه بسرعة` }
  }
  if (days <= 3) {
    return { level: 'critical', daysRemaining: days, message: `انتبه! ${product.name} بينتهي بعد ${days} أيام، بيعه بسرعة` }
  }
  if (days <= 7) {
    return { level: 'warning', daysRemaining: days, message: `${product.name} بينتهي بعد ${days} أيام` }
  }
  return { level: 'ok', daysRemaining: days, message: `صالح (${days} يوم)` }
}

const expiryShelfLifeRules: Array<{ keywords: string[]; days: number; reason: string }> = [
  { keywords: ['حليب طازج', 'لبن', 'زبادي', 'خبز', 'صامولي', 'روتي', 'كيك'], days: 7, reason: 'منتج طازج قصير الصلاحية (٧ أيام)' },
  { keywords: ['حليب', 'جبن', 'قشطة', 'زبدة', 'بيض', 'دجاج', 'لحم', 'سمك'], days: 14, reason: 'ألبان أو منتجات مبردة (١٤ يوماً)' },
  { keywords: ['عصير', 'مشروب', 'ماء', 'بيبسي', 'كولا', 'بسكويت', 'شوكولاتة', 'شاي', 'قهوة', 'بن'], days: 180, reason: 'مشروبات ومعلبات متوسطة (٦ أشهر)' },
  { keywords: ['دواء', 'مضاد', 'بنادول', 'شراب', 'فيتامين', 'قطرة', 'مرهم'], days: 365, reason: 'أدوية وصيدليات (سنة واحدة)' },
  { keywords: ['رز', 'سكر', 'دقيق', 'زيت', 'سمن', 'مكرونة', 'معكرونة', 'تونة', 'فول', 'عدس', 'ملح', 'صلصة'], days: 365, reason: 'مواد غذائية جافة (سنة واحدة)' },
  { keywords: ['صابون', 'شامبو', 'منظف', 'كلور', 'تايد', 'معجون'], days: 730, reason: 'منظفات ومستلزمات (سنتان)' },
]

export const suggestExpiryDate = (productName: string, now = new Date()): { date: string; reason: string } | null => {
  const norm = normalizeArabicText(productName)
  if (!norm) return null
  const matched = expiryShelfLifeRules.find(rule =>
    rule.keywords.some(keyword => norm.includes(normalizeArabicText(keyword))),
  )
  const days = matched?.days ?? 90
  const reason = matched?.reason ?? 'تقدير افتراضي (٣ أشهر — يمكنك تعديله)'
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)
  return { date: localDateKey(target), reason }
}

export const supplierSummary = (
  suppliers: Supplier[],
  supplierTransactions: SupplierTransaction[],
) => {
  const rows = suppliers.map(supplier => {
    const txs = supplierTransactions.filter(tx => tx.supplierId === supplier.id)
    const debt = txs.filter(tx => tx.type === 'debt').reduce((sum, tx) => sum + tx.amount, 0)
    const paid = txs.filter(tx => tx.type === 'payment').reduce((sum, tx) => sum + tx.amount, 0)
    return {
      supplier,
      debt,
      paid,
      remaining: Math.max(0, debt - paid),
      transactions: txs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    }
  })
  const totalRemaining = rows.reduce((sum, item) => sum + item.remaining, 0)
  return { rows, totalRemaining }
}

export interface TopSoldProduct {
  productName: string
  qty: number
  revenue: number
}

export interface DailyReportSummary {
  dateKey: string
  debtSales: number
  cashSales: number
  totalSales: number
  paidToday: number
  profitToday: number
  hasCostData: boolean
  topProducts: TopSoldProduct[]
  paidCustomers: Array<{ customerId: string; amount: number; createdAt: string }>
}

const calculateItemsProfit = (
  items: Transaction['items'],
  productsById: Map<string, Product>,
  productsByName: Map<string, Product>,
): { profit: number; usedCost: boolean } => {
  let profit = 0
  let usedCost = false
  for (const item of items) {
    const product = (item.productId ? productsById.get(item.productId) : undefined)
      ?? productsByName.get(normalizeArabicText(item.productName))
    const cost = item.costPriceAtTime ?? product?.costPrice
    if (cost !== undefined && Number.isFinite(cost)) {
      usedCost = true
      profit += (item.unitPriceAtTime - cost) * item.qty
    }
  }
  return { profit, usedCost }
}

export const computeDailyReport = (
  transactions: Transaction[],
  cashSalesList: CashSale[],
  products: Product[],
  targetDate: Date = new Date(),
): DailyReportSummary => {
  const dateKey = localDateKey(targetDate)
  const productsById = new Map(products.map(product => [product.id, product]))
  const productsByName = new Map(products.map(product => [normalizeArabicText(product.name), product]))

  const dayDebts = transactions.filter(tx => tx.type === 'debt' && isSameLocalDay(tx.createdAt, dateKey))
  const dayPayments = transactions.filter(tx => tx.type === 'payment' && isSameLocalDay(tx.createdAt, dateKey))
  const dayCash = cashSalesList.filter(sale => isSameLocalDay(sale.createdAt, dateKey))

  const debtSales = dayDebts.reduce((sum, tx) => sum + tx.amount, 0)
  const cashSales = dayCash.reduce((sum, sale) => sum + sale.amount, 0)
  const totalSales = debtSales + cashSales
  const paidToday = dayPayments.reduce((sum, tx) => sum + paymentCashOnly(tx), 0)

  let profitToday = 0
  let hasCostData = false
  const productTotals = new Map<string, TopSoldProduct>()

  const accumulateItems = (items: Transaction['items']) => {
    const profitInfo = calculateItemsProfit(items, productsById, productsByName)
    profitToday += profitInfo.profit
    if (profitInfo.usedCost) hasCostData = true

    for (const item of items) {
      const key = item.productName.trim()
      if (!key) continue
      const existing = productTotals.get(key) ?? { productName: key, qty: 0, revenue: 0 }
      existing.qty += item.qty
      existing.revenue += item.total
      productTotals.set(key, existing)
    }
  }

  dayDebts.forEach(tx => accumulateItems(tx.items))
  dayCash.forEach(sale => accumulateItems(sale.items))

  const topProducts = [...productTotals.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)

  return {
    dateKey,
    debtSales,
    cashSales,
    totalSales,
    paidToday,
    profitToday,
    hasCostData,
    topProducts,
    paidCustomers: dayPayments
      .filter(tx => paymentCashOnly(tx) > 0)
      .map(tx => ({ customerId: tx.customerId, amount: paymentCashOnly(tx), createdAt: tx.createdAt })),
  }
}

export const computeMonthSalesAndProfit = (
  transactions: Transaction[],
  cashSalesList: CashSale[],
  products: Product[],
  now: Date = new Date(),
) => {
  const productsById = new Map(products.map(product => [product.id, product]))
  const productsByName = new Map(products.map(product => [normalizeArabicText(product.name), product]))

  const monthDebts = transactions.filter(tx => tx.type === 'debt' && isInCurrentMonth(tx.createdAt, now))
  const monthCash = cashSalesList.filter(sale => isInCurrentMonth(sale.createdAt, now))

  const debtSales = monthDebts.reduce((sum, tx) => sum + tx.amount, 0)
  const cashSales = monthCash.reduce((sum, sale) => sum + sale.amount, 0)

  let profit = 0
  let hasCostData = false
  for (const tx of monthDebts) {
    const info = calculateItemsProfit(tx.items, productsById, productsByName)
    profit += info.profit
    if (info.usedCost) hasCostData = true
  }
  for (const sale of monthCash) {
    const info = calculateItemsProfit(sale.items, productsById, productsByName)
    profit += info.profit
    if (info.usedCost) hasCostData = true
  }

  return { debtSales, cashSales, totalSales: debtSales + cashSales, profit, hasCostData }
}
