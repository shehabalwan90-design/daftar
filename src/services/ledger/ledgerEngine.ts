import type { Customer, DateFilterMode, DebtorRatingColor, Product, Transaction, TransactionItem } from '../../types/ledger.types'
import { normalizeArabicText } from '../customers/customerName'

const DAY_MS = 86400000

export const paymentEffectiveTotal = (tx: Transaction): number =>
  tx.type === 'payment' ? tx.amount + (tx.discountAmount ?? 0) : 0

export const paymentCashOnly = (tx: Transaction): number => {
  if (tx.type !== 'payment') return 0
  if (tx.paymentKind === 'discount') return 0
  if ((tx.discountAmount ?? 0) > 0 && tx.amount === 0) return 0
  if (tx.discountAmount === undefined && tx.note?.includes('خصم')) return 0
  return tx.amount
}

export const paymentDiscountOnly = (tx: Transaction): number => {
  if (tx.type !== 'payment') return 0
  if ((tx.discountAmount ?? 0) > 0) return tx.discountAmount ?? 0
  if (tx.paymentKind === 'discount' || tx.note?.includes('خصم')) return tx.amount
  return 0
}

export const customerBalance = (customer: Customer, transactions: Transaction[]) => {
  const own = transactions.filter(tx => tx.customerId === customer.id && (!customer.cycleStartedAt || tx.createdAt > customer.cycleStartedAt))
  const debt = customer.openingBalance + own.filter(tx => tx.type === 'debt').reduce((sum, tx) => sum + tx.amount, 0)
  const paid = own.filter(tx => tx.type === 'payment').reduce((sum, tx) => sum + paymentEffectiveTotal(tx), 0)
  return { debt, paid, remaining: Math.max(0, debt - paid), netPaid: paid }
}

export const buildItemsFromCatalog = (
  spokenItems: Array<{ name: string; qty: number }>,
  products: Product[],
): { items: TransactionItem[]; missing: string[] } => {
  const items: TransactionItem[] = []
  const missing: string[] = []
  for (const spoken of spokenItems) {
    const product = products.find(item => item.active && item.name.trim() === spoken.name.trim())
    if (!product) {
      missing.push(spoken.name)
      continue
    }
    items.push({ productId: product.id, productName: product.name, qty: spoken.qty, unitPriceAtTime: product.price, total: product.price * spoken.qty })
  }
  return { items, missing }
}

export const checkCreditLimit = (customer: Customer, transactions: Transaction[], newDebt: number) => {
  const remaining = customerBalance(customer, transactions).remaining
  return { exceededBy: Math.max(0, remaining + newDebt - customer.creditLimit), allowed: remaining + newDebt <= customer.creditLimit }
}

export const transactionAmount = (items: TransactionItem[], fallbackAmount?: number) =>
  items.length ? items.reduce((sum, item) => sum + item.total, 0) : fallbackAmount ?? 0

export interface StockAdjustmentPreview {
  productId: string
  productName: string
  unit: string
  beforeStock: number
  afterStock: number
  delta: number
}

export const computeNetStockDiffs = (
  products: Product[],
  oldItems: TransactionItem[],
  newItems: TransactionItem[],
): StockAdjustmentPreview[] => {
  const deltas = new Map<string, number>()

  const resolveProduct = (item: TransactionItem): Product | undefined =>
    (item.productId ? products.find(p => p.id === item.productId) : undefined)
    ?? products.find(p => normalizeArabicText(p.name) === normalizeArabicText(item.productName))

  // Reverse old items (+qty), apply new items (-qty)
  for (const item of oldItems) {
    const matched = resolveProduct(item)
    if (matched && matched.stock !== undefined) {
      deltas.set(matched.id, (deltas.get(matched.id) ?? 0) + item.qty)
    }
  }
  for (const item of newItems) {
    const matched = resolveProduct(item)
    if (matched && matched.stock !== undefined) {
      deltas.set(matched.id, (deltas.get(matched.id) ?? 0) - item.qty)
    }
  }

  const previews: StockAdjustmentPreview[] = []
  for (const [productId, delta] of deltas.entries()) {
    const roundedDelta = Math.round(delta * 100) / 100
    if (Math.abs(roundedDelta) < 0.001) continue
    const product = products.find(p => p.id === productId)
    if (!product || product.stock === undefined) continue
    const nextStock = Math.max(0, Math.round((product.stock + roundedDelta) * 100) / 100)
    previews.push({
      productId: product.id,
      productName: product.name,
      unit: product.unit,
      beforeStock: product.stock,
      afterStock: nextStock,
      delta: roundedDelta,
    })
  }
  return previews
}

export const applyNetStockDiffs = (
  products: Product[],
  oldItems: TransactionItem[],
  newItems: TransactionItem[],
  now: string,
): Product[] => {
  const diffs = computeNetStockDiffs(products, oldItems, newItems)
  if (!diffs.length) return products
  const map = new Map(diffs.map(d => [d.productId, d.afterStock]))
  return products.map(product => {
    const afterStock = map.get(product.id)
    if (afterStock === undefined) return product
    return { ...product, stock: afterStock, updatedAt: now }
  })
}

export const invoiceBalances = (transactions: Transaction[]) => {
  const invoices = transactions.filter(transaction => transaction.type === 'debt')
  const remaining = new Map(invoices.map(invoice => [invoice.id, invoice.amount]))
  const paymentHistory = new Map<string, Array<{ transaction: Transaction; amount: number }>>()
  const payments = transactions
    .filter(transaction => transaction.type === 'payment')
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))

  const applyPayment = (invoice: Transaction, payment: Transaction, amount: number) => {
    if (amount <= 0) return
    remaining.set(invoice.id, (remaining.get(invoice.id) ?? 0) - amount)
    paymentHistory.set(invoice.id, [...(paymentHistory.get(invoice.id) ?? []), { transaction: payment, amount }])
  }

  for (const payment of payments) {
    const effectiveAmount = paymentEffectiveTotal(payment)
    if (payment.invoiceId) {
      const due = remaining.get(payment.invoiceId)
      const invoice = invoices.find(item => item.id === payment.invoiceId)
      if (due !== undefined && invoice) applyPayment(invoice, payment, Math.min(Math.max(0, due), effectiveAmount))
      continue
    }

    let unallocated = effectiveAmount
    const oldestInvoices = [...invoices]
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    for (const invoice of oldestInvoices) {
      if (unallocated <= 0) break
      const due = Math.max(0, remaining.get(invoice.id) ?? 0)
      const paid = Math.min(due, unallocated)
      applyPayment(invoice, payment, paid)
      unallocated -= paid
    }
  }

  return invoices
    .map(invoice => {
      const due = Math.max(0, remaining.get(invoice.id) ?? invoice.amount)
      return { invoice, paid: Math.max(0, invoice.amount - due), remaining: due, payments: paymentHistory.get(invoice.id) ?? [] }
    })
    .sort((left, right) => right.invoice.createdAt.localeCompare(left.invoice.createdAt))
}

export interface DebtorRating {
  color: DebtorRatingColor
  label: string
}

export const getDebtorRating = (customer: Customer, transactions: Transaction[], nowMs = Date.now()): DebtorRating => {
  const ownAll = transactions.filter(tx => tx.customerId === customer.id)
  const balance = customerBalance(customer, transactions)
  const ownActive = ownAll.filter(tx => !customer.cycleStartedAt || tx.createdAt > customer.cycleStartedAt)
  const debts = ownActive.filter(tx => tx.type === 'debt').sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const payments = ownAll.filter(tx => tx.type === 'payment').sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const cycleThresholdDays = customer.cycle === 'weekly' ? 7 : 15

  const summaries = invoiceBalances(ownActive)
  const unpaidSummaries = summaries.filter(item => item.remaining > 0)
  const oldestUnpaidDate = unpaidSummaries.length
    ? unpaidSummaries[unpaidSummaries.length - 1].invoice.createdAt
    : balance.remaining > 0
      ? (customer.cycleStartedAt ?? customer.createdAt)
      : undefined

  let delayDaysSum = 0
  let delayCount = 0
  for (const summary of summaries) {
    if (!summary.payments.length) continue
    const lastPay = summary.payments[summary.payments.length - 1].transaction.createdAt
    const diffDays = Math.max(0, (new Date(lastPay).getTime() - new Date(summary.invoice.createdAt).getTime()) / DAY_MS)
    delayDaysSum += diffDays
    delayCount += 1
  }
  const avgDelayDays = delayCount ? delayDaysSum / delayCount : 0

  if (balance.remaining <= 0) {
    if (debts.length > 0 && avgDelayDays > cycleThresholdDays) {
      return { color: 'yellow', label: 'يتأخر بالسداد' }
    }
    return { color: 'green', label: 'يسدد بسرعة' }
  }

  const daysSinceOldestUnpaid = oldestUnpaidDate
    ? Math.max(0, (nowMs - new Date(oldestUnpaidDate).getTime()) / DAY_MS)
    : 0
  const daysSinceLastPayment = payments.length
    ? Math.max(0, (nowMs - new Date(payments[payments.length - 1].createdAt).getTime()) / DAY_MS)
    : daysSinceOldestUnpaid

  if (
    (balance.paid === 0 && daysSinceOldestUnpaid >= 21)
    || (daysSinceOldestUnpaid > 30 && daysSinceLastPayment >= 30)
    || (balance.paid > 0 && balance.paid < balance.debt * 0.2 && daysSinceOldestUnpaid > 30)
  ) {
    return { color: 'red', label: 'لا يسدد' }
  }

  if (
    daysSinceOldestUnpaid > cycleThresholdDays
    || (balance.paid === 0 && daysSinceOldestUnpaid >= 3)
    || (delayCount > 0 && avgDelayDays > cycleThresholdDays)
  ) {
    return { color: 'yellow', label: 'يتأخر بالسداد' }
  }

  return { color: 'green', label: 'يسدد بسرعة' }
}

export const localDateKey = (dateInput: Date | string = new Date()): string => {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export const isSameLocalDay = (iso: string, dayKey: string): boolean => localDateKey(iso) === dayKey

export const isInCurrentWeek = (iso: string, now = new Date()): boolean => {
  const target = new Date(iso)
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0)
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
  return target >= start && target <= end
}

export const isInCurrentMonth = (iso: string, now = new Date()): boolean => {
  const target = new Date(iso)
  return target.getFullYear() === now.getFullYear() && target.getMonth() === now.getMonth()
}

export const filterTransactionsByDate = (
  transactions: Transaction[],
  mode: DateFilterMode,
  customDate = '',
  now = new Date(),
): Transaction[] => {
  if (mode === 'all') return transactions
  const todayKey = localDateKey(now)
  if (mode === 'today') return transactions.filter(tx => isSameLocalDay(tx.createdAt, todayKey))
  if (mode === 'week') return transactions.filter(tx => isInCurrentWeek(tx.createdAt, now))
  if (mode === 'month') return transactions.filter(tx => isInCurrentMonth(tx.createdAt, now))
  if (mode === 'custom' && customDate) return transactions.filter(tx => isSameLocalDay(tx.createdAt, customDate))
  return transactions
}

export interface OverdueDebtorInfo {
  customer: Customer
  remaining: number
  oldestDebtDate: string
  daysOverdue: number
  overdueAmount: number
}

export interface DashboardMetrics {
  todayDebts: number
  monthDebts: number
  monthPaid: number
  totalRemaining: number
  overdue30: OverdueDebtorInfo[]
}

export const computeDashboardMetrics = (customers: Customer[], transactions: Transaction[], now = new Date()): DashboardMetrics => {
  const nowMs = now.getTime()
  const todayKey = localDateKey(now)
  const todayDebts = transactions
    .filter(tx => tx.type === 'debt' && isSameLocalDay(tx.createdAt, todayKey))
    .reduce((sum, tx) => sum + tx.amount, 0)
  const monthDebts = transactions
    .filter(tx => tx.type === 'debt' && isInCurrentMonth(tx.createdAt, now))
    .reduce((sum, tx) => sum + tx.amount, 0)
  const monthPaid = transactions
    .filter(tx => tx.type === 'payment' && isInCurrentMonth(tx.createdAt, now))
    .reduce((sum, tx) => sum + paymentCashOnly(tx), 0)

  let totalRemaining = 0
  const overdue30: OverdueDebtorInfo[] = []

  for (const customer of customers) {
    const balance = customerBalance(customer, transactions)
    totalRemaining += balance.remaining
    if (balance.remaining <= 0) continue

    const ownActive = transactions.filter(tx => tx.customerId === customer.id && (!customer.cycleStartedAt || tx.createdAt > customer.cycleStartedAt))
    const summaries = invoiceBalances(ownActive)
    const oldUnpaid = summaries.filter(item => {
      if (item.remaining <= 0) return false
      const ageDays = (nowMs - new Date(item.invoice.createdAt).getTime()) / DAY_MS
      return ageDays > 30
    })

    if (oldUnpaid.length > 0) {
      const oldest = oldUnpaid[oldUnpaid.length - 1]
      const daysOverdue = Math.floor((nowMs - new Date(oldest.invoice.createdAt).getTime()) / DAY_MS)
      const overdueAmount = oldUnpaid.reduce((sum, item) => sum + item.remaining, 0)
      overdue30.push({
        customer,
        remaining: balance.remaining,
        oldestDebtDate: oldest.invoice.createdAt,
        daysOverdue,
        overdueAmount,
      })
    } else if (customer.openingBalance > 0) {
      const refDate = customer.cycleStartedAt ?? customer.createdAt
      const daysOverdue = Math.floor((nowMs - new Date(refDate).getTime()) / DAY_MS)
      if (daysOverdue > 30) {
        overdue30.push({
          customer,
          remaining: balance.remaining,
          oldestDebtDate: refDate,
          daysOverdue,
          overdueAmount: balance.remaining,
        })
      }
    }
  }

  overdue30.sort((a, b) => b.daysOverdue - a.daysOverdue || b.overdueAmount - a.overdueAmount)

  return { todayDebts, monthDebts, monthPaid, totalRemaining, overdue30 }
}
