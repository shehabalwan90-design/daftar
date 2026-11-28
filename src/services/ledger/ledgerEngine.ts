import type { Customer, Product, Transaction, TransactionItem } from '../../types/ledger.types'

export const customerBalance = (customer: Customer, transactions: Transaction[]) => {
  const own = transactions.filter(tx => tx.customerId === customer.id && (!customer.cycleStartedAt || tx.createdAt > customer.cycleStartedAt))
  const debt = customer.openingBalance + own.filter(tx => tx.type === 'debt').reduce((sum, tx) => sum + tx.amount, 0)
  const paid = own.filter(tx => tx.type === 'payment').reduce((sum, tx) => sum + tx.amount, 0)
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
    if (payment.invoiceId) {
      const due = remaining.get(payment.invoiceId)
      const invoice = invoices.find(item => item.id === payment.invoiceId)
      if (due !== undefined && invoice) applyPayment(invoice, payment, Math.min(due, payment.amount))
      continue
    }

    let unallocated = payment.amount
    const oldestInvoices = invoices
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    for (const invoice of oldestInvoices) {
      if (unallocated <= 0) break
      const due = remaining.get(invoice.id) ?? 0
      const paid = Math.min(due, unallocated)
      applyPayment(invoice, payment, paid)
      unallocated -= paid
    }
  }

  return invoices
    .map(invoice => {
      const due = remaining.get(invoice.id) ?? invoice.amount
      return { invoice, paid: invoice.amount - due, remaining: due, payments: paymentHistory.get(invoice.id) ?? [] }
    })
    .sort((left, right) => right.invoice.createdAt.localeCompare(left.invoice.createdAt))
}
