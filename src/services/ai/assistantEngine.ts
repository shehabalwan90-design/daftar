import type {
  CashSale,
  CurrencyCode,
  Customer,
  Product,
  Supplier,
  SupplierTransaction,
  Transaction,
  TransactionItem,
} from '../../types/ledger.types'
import { formatMoney } from '../ledger/currency'
import {
  computeDashboardMetrics,
  customerBalance,
  invoiceBalances,
  isSameLocalDay,
  localDateKey,
} from '../ledger/ledgerEngine'
import {
  computeDailyReport,
  computeMonthSalesAndProfit,
  getExpiryAlert,
  getStockAlert,
  supplierSummary,
} from '../inventory/inventoryEngine'
import {
  includesWordSequence,
  latinNameTokens,
  normalizeArabicText,
  normalizeDigits,
  tokenizeName,
} from '../customers/customerName'

export interface AssistantContext {
  shopId: string
  shopName: string
  currency: CurrencyCode
  customers: Customer[]
  products: Product[]
  transactions: Transaction[]
  suppliers: Supplier[]
  supplierTransactions: SupplierTransaction[]
  cashSales: CashSale[]
}

export interface AccountStatementLine {
  dateLabel: string
  itemLabel: string
  amount: number
}

export interface AccountStatementData {
  customer: Customer
  totalDebt: number
  totalPaid: number
  remaining: number
  lines: AccountStatementLine[]
}

export type PendingAssistantAction =
  | {
      kind: 'add_debt'
      customer: Customer
      items: TransactionItem[]
      amount: number
      note?: string
      missingProductName?: string
      missingQty?: number
    }
  | {
      kind: 'add_payment'
      customer: Customer
      amount: number
      note?: string
    }
  | {
      kind: 'add_customer'
      name: string
      phone: string
    }
  | {
      kind: 'delete_last_tx'
      customer: Customer
      transaction: Transaction
    }
  | {
      kind: 'pay_supplier'
      supplier: Supplier
      amount: number
    }
  | {
      kind: 'toggle_block'
      customer: Customer
      blocked: boolean
    }

export interface AssistantResponse {
  replyText: string
  disambiguation?: {
    customers: Customer[]
    originalCommand: string
  }
  disambiguateSuppliers?: {
    suppliers: Supplier[]
    originalCommand: string
  }
  pendingAction?: PendingAssistantAction
  statement?: AccountStatementData
  dailyReportShareText?: string
  openDailyReport?: boolean
  openStatementPdfCustomer?: Customer
}

const numberWords: Record<string, number> = {
  واحد: 1, واحده: 1, اثنين: 2, اثنتين: 2, اثنان: 2, اثنتان: 2,
  ثلاثه: 3, ثلاث: 3, اربعه: 4, اربع: 4, خمسه: 5, خمس: 5,
  سته: 6, ست: 6, سبعه: 7, سبع: 7, ثمانيه: 8, ثمان: 8,
  تسعه: 9, تسع: 9, عشره: 10, عشر: 10,
  عشرين: 20, ثلاثين: 30, اربعين: 40, خمسين: 50,
  ستين: 60, سبعين: 70, ثمانين: 80, تسعين: 90,
  ميه: 100, مئه: 100, مائتين: 200, الف: 1000, الفين: 2000,
}

const assistantLatinWords: Record<string, string> = {
  ...latinNameTokens,
  sajel: 'سجل', sajil: 'سجل', sajjel: 'سجل', record: 'سجل', add: 'ضيف',
  ala: 'على_حرف', alaa: 'على_حرف', on: 'على_حرف',
  ikhsim: 'اخصم', ekhsim: 'اخصم', deduct: 'اخصم', khasim: 'اخصم',
  min: 'من', kam: 'كم', baqi: 'باقي', balance: 'رصيد',
  kees: 'كيس', bag: 'كيس', sukkar: 'سكر', sugar: 'سكر',
  daqeeq: 'دقيق', flour: 'دقيق', haleeb: 'حليب', milk: 'حليب',
  ruz: 'رز', rice: 'رز', zayt: 'زيت', oil: 'زيت',
  pay: 'سدد', paid: 'سدد',
}

const normalizeToken = (rawToken: string): string => {
  const mapped = assistantLatinWords[rawToken] ?? rawToken
  return mapped
}

export const tokenizeAssistantText = (input: string): { tokens: string[]; rawNormalized: string } => {
  let prepared = normalizeDigits(input.trim().toLocaleLowerCase())
  // Protect "عليّ" (I owe) and prepositions "على" / "إلى" before removing diacritics
  prepared = prepared
    .replace(/عليّ/g, ' علي_لي ')
    .replace(/(^|\s)على(?=\s|$)/g, '$1على_حرف')
    .replace(/(^|\s)إلى(?=\s|$)/g, '$1الى_حرف')
    .replace(/(^|\s)الى(?=\s|$)/g, '$1الى_حرف')
    // Split attached preposition ب before digits like ب8000 or بـ8000
    .replace(/(^|\s)بـ?(\d+)/g, '$1ب $2')

  prepared = prepared
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}_\s]/gu, ' ')

  const tokens = prepared
    .split(/\s+/)
    .filter(Boolean)
    .map(normalizeToken)

  return { tokens, rawNormalized: tokens.join(' ') }
}

const stripPrepForEntity = (token: string): string => {
  if (token === 'على_حرف' || token === 'الى_حرف' || token === 'علي_لي') return token
  if (token.startsWith('لل') && token.length > 3) return token.slice(2)
  if ((token.startsWith('ل') || token.startsWith('ب') || token.startsWith('و')) && token.length > 3) {
    return token.slice(1)
  }
  return token
}

const normalizeEntityToken = (token: string) => token.replace(/^ال/, '')

const matchCustomersByTokens = (input: string, tokens: string[], customers: Customer[]): Customer[] => {
  const cleanedTokens = tokens.map(stripPrepForEntity)
  const tokenized = customers.map(customer => ({
    customer,
    nameTokens: tokenizeName(customer.name),
  }))

  // 1. Phone digits match
  const spokenDigits = normalizeDigits(input).replace(/\D/g, '')
  if (spokenDigits.length >= 7) {
    const phoneMatches = customers.filter(customer => {
      const phone = normalizeDigits(customer.phone).replace(/\D/g, '')
      return phone.length >= 7 && spokenDigits.includes(phone)
    })
    if (phoneMatches.length) return phoneMatches
  }

  // 2. Exact full name match (prefer longest matching full name)
  const fullMatches = tokenized.filter(item =>
    includesWordSequence(cleanedTokens, item.nameTokens) || includesWordSequence(tokens, item.nameTokens),
  )
  if (fullMatches.length) {
    const maxLen = Math.max(...fullMatches.map(item => item.nameTokens.length))
    return fullMatches.filter(item => item.nameTokens.length === maxLen).map(item => item.customer)
  }

  // 3. Multi-word prefix match (e.g. "أحمد محمد" matches "أحمد محمد علي" & "أحمد محمد عراس")
  let bestPrefixLen = 0
  let prefixMatches: Customer[] = []
  for (const item of tokenized) {
    for (let len = item.nameTokens.length; len >= 1; len -= 1) {
      const slice = item.nameTokens.slice(0, len)
      if (includesWordSequence(cleanedTokens, slice) || includesWordSequence(tokens, slice)) {
        if (len > bestPrefixLen) {
          bestPrefixLen = len
          prefixMatches = [item.customer]
        } else if (len === bestPrefixLen) {
          prefixMatches.push(item.customer)
        }
        break
      }
    }
  }
  if (prefixMatches.length) return prefixMatches

  // 4. Fallback single token match
  return tokenized
    .filter(item => item.nameTokens.some(nt => nt.length >= 2 && cleanedTokens.includes(nt)))
    .map(item => item.customer)
}

const matchProductsInText = (tokens: string[], products: Product[]): Product[] => {
  const cleaned = tokens.map(stripPrepForEntity).map(normalizeEntityToken)
  const scored = products
    .filter(product => product.active)
    .map(product => {
      const pTokens = tokenizeName(product.name).map(normalizeEntityToken)
      const fullSeq = includesWordSequence(cleaned, pTokens)
      const partial = !fullSeq && pTokens.some(pt => pt.length >= 2 && cleaned.includes(pt))
      return { product, score: fullSeq ? pTokens.length * 10 : partial ? 1 : 0 }
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score)
  return scored.map(entry => entry.product)
}

const extractSpokenNumbers = (tokens: string[], ignoreDigits = ''): number[] => {
  const numbers: number[] = []
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (/^\d+(\.\d+)?$/.test(token)) {
      if (ignoreDigits && token === ignoreDigits) continue
      const val = Number(token)
      if (tokens[i + 1] === 'الف' || tokens[i + 1] === 'الاف') {
        numbers.push(val * 1000)
        i += 1
      } else {
        numbers.push(val)
      }
      continue
    }
    const wordVal = numberWords[token]
    if (wordVal !== undefined) {
      if ((tokens[i + 1] === 'الف' || tokens[i + 1] === 'الاف') && wordVal < 1000) {
        numbers.push(wordVal * 1000)
        i += 1
      } else {
        numbers.push(wordVal)
      }
    }
  }
  return numbers
}

const extractPriceAndQuantity = (
  tokens: string[],
  rawInput: string,
  ignoreDigits = '',
): { explicitPrice?: number; qty: number } => {
  const digits = normalizeDigits(rawInput)
  // Look for explicit price marker like "ب 8000" or "ب8000" or "سعره 8000" or "قيمته 8000"
  const priceMatch = digits.match(/(?:^|\s)(?:بـ?|بمبلغ|بقيمه|بقيمة|سعره|سعر)\s*(\d+(?:\.\d+)?)/)
  let explicitPrice = priceMatch ? Number(priceMatch[1]) : undefined

  const allNums = extractSpokenNumbers(tokens, ignoreDigits)
  if (explicitPrice === undefined && allNums.length) {
    const large = allNums.find(n => n >= 50)
    if (large !== undefined) explicitPrice = large
  }

  let qty = 1
  // Dual form like كيسين / حبتين / علبتين
  if (tokens.some(t => /^(كيسين|حبتين|علبتين|شريطين|كرتونين)$/.test(t))) {
    qty = 2
  } else {
    const qtyCandidate = allNums.find(n => n > 0 && n < 50 && n !== explicitPrice)
    if (qtyCandidate !== undefined) qty = qtyCandidate
  }

  return { explicitPrice, qty }
}

const formatDateTimeArabic = (iso: string): string => {
  const date = new Date(iso)
  const day = String(date.getDate()).padStart(2, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const year = date.getFullYear()
  const time = date.toLocaleTimeString('ar-YE', { hour: '2-digit', minute: '2-digit', hour12: true })
  return `${day}/${month}/${year} - ${time}`
}

const disambiguationPrompt = (matches: Customer[], originalCommand: string): AssistantResponse => {
  const firstToken = matches[0].name.trim().split(/\s+/)[0]
  const listText = matches.map(c => c.name).join('، و')
  return {
    replyText: `أي ${firstToken}؟ عندي ${listText}، أي واحد فيهم؟`,
    disambiguation: { customers: matches, originalCommand },
  }
}

const buildAccountStatement = (customer: Customer, transactions: Transaction[], currency: CurrencyCode): AssistantResponse => {
  const balance = customerBalance(customer, transactions)
  const ownActive = transactions
    .filter(tx => tx.customerId === customer.id && (!customer.cycleStartedAt || tx.createdAt > customer.cycleStartedAt))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))

  const lines: AccountStatementLine[] = []
  if (customer.openingBalance > 0) {
    lines.push({
      dateLabel: formatDateTimeArabic(customer.cycleStartedAt ?? customer.createdAt),
      itemLabel: 'رصيد مرحّل من دورة سابقة',
      amount: customer.openingBalance,
    })
  }
  for (const tx of ownActive) {
    if (tx.type !== 'debt') continue
    if (tx.items.length) {
      for (const item of tx.items) {
        lines.push({
          dateLabel: formatDateTimeArabic(tx.createdAt),
          itemLabel: `${item.qty > 1 ? `${item.qty} × ` : ''}${item.productName}`,
          amount: item.total,
        })
      }
    } else {
      lines.push({
        dateLabel: formatDateTimeArabic(tx.createdAt),
        itemLabel: tx.note || 'دين مسجل',
        amount: tx.amount,
      })
    }
  }

  const linesText = lines.length
    ? lines.map(line => `• ${line.dateLabel} — ${line.itemLabel} — ${formatMoney(line.amount, currency)}`).join('\n')
    : '• لا توجد فواتير دين في هذه الدورة'

  const replyText = [
    `${customer.name}${customer.phone ? ` (${customer.phone})` : ''} — الإجمالي: ${formatMoney(balance.debt, currency)}`,
    linesText,
    `المسدّد: ${formatMoney(balance.paid, currency)}`,
    `المتبقي: ${formatMoney(balance.remaining, currency)}`,
  ].join('\n')

  return {
    replyText,
    statement: {
      customer,
      totalDebt: balance.debt,
      totalPaid: balance.paid,
      remaining: balance.remaining,
      lines,
    },
    openStatementPdfCustomer: customer,
  }
}

export const runAssistantCommand = (rawInput: string, ctx: AssistantContext): AssistantResponse => {
  const input = rawInput.trim()
  if (!input) return { replyText: 'ما فهمت، ممكن تعيد؟' }

  const { tokens, rawNormalized } = tokenizeAssistantText(input)
  const { currency, customers, products, transactions, suppliers, supplierTransactions, cashSales } = ctx

  // 1. Blocked customers queries & commands (#29)
  if (/من (الزباين|العملاء)? ?(الممنوعين|المحظورين)|قائمه الممنوعين|قائمة الممنوعين/.test(rawNormalized)) {
    const blocked = customers.filter(c => c.blocked)
    if (!blocked.length) {
      return { replyText: 'لا يوجد زبائن ممنوعون من الدين حالياً.' }
    }
    const list = blocked.map(c => {
      const rem = customerBalance(c, transactions).remaining
      return `• ${c.name}${c.phone ? ` (${c.phone})` : ''} — المتبقي: ${formatMoney(rem, currency)}`
    }).join('\n')
    return { replyText: `الزبائن الممنوعون من الدين (${blocked.length}):\n${list}` }
  }

  const isUnblockCmd = /(فك الحظر|ارفع الحظر|الغاء الحظر|الغي الحظر|فك المنع|اسمح له)/.test(rawNormalized)
  const isBlockCmd = !isUnblockCmd && /(احظر|حظر|امنع|منع|لا تدينه)/.test(rawNormalized)
  if (isUnblockCmd || isBlockCmd) {
    const matches = matchCustomersByTokens(input, tokens, customers)
    if (matches.length > 1) return disambiguationPrompt(matches, input)
    if (matches.length === 1) {
      const customer = matches[0]
      return {
        replyText: isBlockCmd
          ? `هل تريد وضع علامة «ممنوع من الدين — لا تدينه» على ${customer.name}؟`
          : `هل تريد فك الحظر عن ${customer.name} والسماح بتسجيل الدين له؟`,
        pendingAction: { kind: 'toggle_block', customer, blocked: isBlockCmd },
      }
    }
    return { replyText: 'ما فهمت، ممكن تعيد؟ حدد اسم الزبون بوضوح.' }
  }

  // 2. Delete last transaction (#23)
  if (/(احذف|حذف|امسح|الغي).*(اخر عمليه|اخر فاتوره|اخر حركه|اخر دين|اخر سداد)/.test(rawNormalized)) {
    const matches = matchCustomersByTokens(input, tokens, customers)
    if (matches.length > 1) return disambiguationPrompt(matches, input)
    if (matches.length === 1) {
      const customer = matches[0]
      const own = transactions
        .filter(tx => tx.customerId === customer.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      if (!own.length) {
        return { replyText: `لا توجد عمليات مسجلة لـ ${customer.name}.` }
      }
      const lastTx = own[0]
      const kindLabel = lastTx.type === 'debt' ? 'فاتورة دين' : 'سداد'
      return {
        replyText: `هل أنت متأكد من حذف آخر عملية لـ ${customer.name}؟\n(${kindLabel} بمبلغ ${formatMoney(lastTx.amount, currency)} بتاريخ ${formatDateTimeArabic(lastTx.createdAt)})`,
        pendingAction: { kind: 'delete_last_tx', customer, transaction: lastTx },
      }
    }
    return { replyText: 'ما فهمت، ممكن تعيد؟ حدد اسم الزبون لحذف آخر عملية له.' }
  }

  // 3. Add new customer (#15)
  if (/(ضيف|اضف|سجل|انشئ).*(زبون|عميل|مدين)/.test(rawNormalized)) {
    const phoneDigits = normalizeDigits(input).replace(/\D/g, '')
    const nameMatch = normalizeDigits(input)
      .replace(/(?:ورقمه|رقمه|رقم|جواله|جوال|تلفونه|تلفون|هاتفه|هاتف)\s*\d+/g, '')
      .match(/(?:اسمه|اسم|زبون جديد|زبون|عميل جديد|عميل)\s+(.+)$/)
    const extractedName = nameMatch?.[1]
      ?.replace(/^(?:اسمه|اسم)\s+/, '')
      .replace(/[؟?!.,،]+/g, '')
      .trim() ?? ''

    if (!extractedName) {
      return { replyText: 'اكتب اسم الزبون الكامل (مثال: ضيف زبون جديد اسمه جابر محمد علي ورقمه 777123456).' }
    }
    return {
      replyText: `هل تريد إضافة الزبون الجديد:\nالاسم: ${extractedName}${phoneDigits ? `\nالهاتف: ${phoneDigits}` : ''}`,
      pendingAction: { kind: 'add_customer', name: extractedName, phone: phoneDigits },
    }
  }

  // 4. Suppliers commands (#24, #25)
  if (/(موردين|مورد|للمورد|للموردين)/.test(tokens.map(stripPrepForEntity).join(' ')) || rawNormalized.includes('مورد')) {
    const summary = supplierSummary(suppliers, supplierTransactions)
    const isPaySupplier = /(سددت|دفعت|سدد|دفع|اخصم|اعطيت)/.test(rawNormalized)

    if (isPaySupplier) {
      const nums = extractSpokenNumbers(tokens)
      const amount = nums.find(n => n > 0)
      if (!amount) return { replyText: 'حدد المبلغ الذي سددته للمورد (مثال: سجل إني سددت للمورد 20000).' }

      const cleaned = tokens.map(stripPrepForEntity)
      const matchedSuppliers = suppliers.filter(s =>
        tokenizeName(s.name).some(st => cleaned.includes(st)),
      )
      const owingSuppliers = summary.rows.filter(r => r.remaining > 0).map(r => r.supplier)
      const targetList = matchedSuppliers.length ? matchedSuppliers : owingSuppliers.length ? owingSuppliers : suppliers

      if (targetList.length === 0) {
        return { replyText: 'لا يوجد موردون مسجلون في صفحة ديوني للموردين بعد.' }
      }
      if (targetList.length > 1) {
        return {
          replyText: `أي مورد تقصد؟ عندي ${targetList.map(s => s.name).join('، و')}، أي واحد فيهم؟`,
          disambiguateSuppliers: { suppliers: targetList, originalCommand: input },
        }
      }
      const supplier = targetList[0]
      return {
        replyText: `هل تريد تسجيل سداد مبلغ ${formatMoney(amount, currency)} للمورد ${supplier.name}؟`,
        pendingAction: { kind: 'pay_supplier', supplier, amount },
      }
    }

    // Supplier balance query (#24)
    const cleaned = tokens.map(stripPrepForEntity)
    const specific = summary.rows.filter(r => tokenizeName(r.supplier.name).some(st => cleaned.includes(st)))
    if (specific.length === 1) {
      const row = specific[0]
      return {
        replyText: `المتبقي عليك للمورد ${row.supplier.name}: ${formatMoney(row.remaining, currency)} (إجمالي المطلوب: ${formatMoney(row.debt, currency)}، المسدّد: ${formatMoney(row.paid, currency)}).`,
      }
    }
    if (!summary.rows.length) {
      return { replyText: 'لا توجد عليك ديون للموردين حالياً.' }
    }
    const details = summary.rows
      .filter(r => r.remaining > 0)
      .map(r => `• ${r.supplier.name}: ${formatMoney(r.remaining, currency)}`)
      .join('\n')
    return {
      replyText: `إجمالي الديون التي عليك للموردين: ${formatMoney(summary.totalRemaining, currency)}${details ? `\n${details}` : ''}`,
    }
  }

  // 5. Daily report, sales, profit, top products, paid today (#7, #8, #9, #10, #13, #19, #21, #28)
  if (/(تقرير اليوم|دفتر اليوميه)/.test(rawNormalized)) {
    const report = computeDailyReport(transactions, cashSales, products)
    const topLine = report.topProducts[0]
      ? `الأكثر مبيعاً: ${report.topProducts[0].productName} (${report.topProducts[0].qty})`
      : 'لا توجد أصناف مباعة اليوم بعد'
    const shareText = [
      `📊 تقرير اليوم — ${ctx.shopName}`,
      `التاريخ: ${new Date().toLocaleDateString('ar-YE', { year: 'numeric', month: 'long', day: 'numeric' })}`,
      `• إجمالي مبيعات اليوم: ${formatMoney(report.totalSales, currency)}`,
      `• مبيعات الكاش: ${formatMoney(report.cashSales, currency)}`,
      `• مبيعات الدين: ${formatMoney(report.debtSales, currency)}`,
      `• إجمالي المسدد اليوم: ${formatMoney(report.paidToday, currency)}`,
      `• صافي الربح اليوم: ${formatMoney(report.profitToday, currency)}`,
      `• ${topLine}`,
    ].join('\n')
    return {
      replyText: shareText,
      dailyReportShareText: shareText,
      openDailyReport: true,
    }
  }

  if (/(اكثر منتج انباع|اكثر شي انباع|اكثر منتج مبيع|الاكثر مبيعا|اكثر صنف انباع)/.test(rawNormalized)) {
    const report = computeDailyReport(transactions, cashSales, products)
    if (!report.topProducts.length) {
      return { replyText: 'لم تُسجّل مبيعات أصناف اليوم حتى الآن.' }
    }
    const top = report.topProducts.slice(0, 3)
      .map((item, idx) => `${idx + 1}. ${item.productName} — الكمية: ${item.qty} (${formatMoney(item.revenue, currency)})`)
      .join('\n')
    return { replyText: `أكثر المنتجات مبيعاً اليوم:\n${top}` }
  }

  if (/(من اللي سدد اليوم|من سدد اليوم|من دفع اليوم|اللي سددوا اليوم)/.test(rawNormalized)) {
    const todayKey = localDateKey()
    const todayPayments = transactions.filter(tx => tx.type === 'payment' && isSameLocalDay(tx.createdAt, todayKey))
    if (!todayPayments.length) {
      return { replyText: 'لم يسدد أي زبون اليوم حتى الآن.' }
    }
    const customerMap = new Map(customers.map(c => [c.id, c]))
    const lines = todayPayments.map(tx => {
      const cust = customerMap.get(tx.customerId)
      return `• ${cust?.name ?? 'زبون'}${cust?.phone ? ` (${cust.phone})` : ''} — ${formatMoney(tx.amount, currency)}`
    }).join('\n')
    return { replyText: `الزبائن الذين سددوا اليوم (${todayPayments.length}):\n${lines}` }
  }

  if (/(كم سددوا اليوم|كم اندفع اليوم|كم حصلت اليوم|تحصيل اليوم)/.test(rawNormalized)) {
    const report = computeDailyReport(transactions, cashSales, products)
    return {
      replyText: `إجمالي المبالغ المحصّلة والمسددة اليوم: ${formatMoney(report.paidToday, currency)} (من ${report.paidCustomers.length} عمليات سداد).`,
    }
  }

  if (/(كم بعت|كم بيع|كم مبيعات)/.test(rawNormalized)) {
    if (/(هالشهر|هذا الشهر|الشهر)/.test(rawNormalized)) {
      const month = computeMonthSalesAndProfit(transactions, cashSales, products)
      return {
        replyText: `إجمالي مبيعات هذا الشهر: ${formatMoney(month.totalSales, currency)} (كاش: ${formatMoney(month.cashSales, currency)} • دين: ${formatMoney(month.debtSales, currency)}).`,
      }
    }
    const report = computeDailyReport(transactions, cashSales, products)
    return {
      replyText: `إجمالي مبيعات اليوم: ${formatMoney(report.totalSales, currency)} (كاش: ${formatMoney(report.cashSales, currency)} • دين: ${formatMoney(report.debtSales, currency)}).`,
    }
  }

  if (/(كم ربحت|كم الربح|كم صافي)/.test(rawNormalized)) {
    if (/(هالشهر|هذا الشهر|الشهر)/.test(rawNormalized)) {
      const month = computeMonthSalesAndProfit(transactions, cashSales, products)
      return {
        replyText: month.hasCostData
          ? `صافي الربح هذا الشهر: ${formatMoney(month.profit, currency)}.`
          : `الربح المحسوب هذا الشهر: ${formatMoney(month.profit, currency)} (تنبيه: أضف سعر التكلفة في صفحة المنتجات لحساب الربح بدقة).`,
      }
    }
    const report = computeDailyReport(transactions, cashSales, products)
    return {
      replyText: report.hasCostData
        ? `صافي الربح اليوم: ${formatMoney(report.profitToday, currency)}.`
        : `الربح المحسوب اليوم: ${formatMoney(report.profitToday, currency)} (تنبيه: أضف سعر التكلفة في صفحة المنتجات لحساب الربح بدقة).`,
    }
  }

  // 6. Inventory & Expiry queries (#26, #27)
  if (/(المنتجات اللي بتخلص|وش بتخلص|وش بيخلص|قريب يخلص|بينتهي قريب|بتنتهي قريب|تنتهي قريب|وش اللي بينتهي)/.test(rawNormalized)) {
    const lowStock = products.filter(p => p.active && p.stock !== undefined && p.stock < 5)
    const expiring = products
      .filter(p => p.active && p.expiryDate)
      .map(p => ({ product: p, alert: getExpiryAlert(p) }))
      .filter(entry => entry.alert && entry.alert.level !== 'ok')

    if (!lowStock.length && !expiring.length) {
      return { replyText: 'المخزون ممتاز ولا توجد منتجات على وشك النفاد أو الانتهاء.' }
    }
    const parts: string[] = []
    if (lowStock.length) {
      parts.push('📦 منتجات منخفضة أو نافدة:\n' + lowStock.map(p => `• ${p.name}: ${getStockAlert(p)?.message}`).join('\n'))
    }
    if (expiring.length) {
      parts.push('⏳ منتجات قريبة الانتهاء أو منتهية:\n' + expiring.map(e => `• ${e.alert?.message}`).join('\n'))
    }
    return { replyText: parts.join('\n\n') }
  }

  if (/(مخزون|خلص ولا باقي|كم باقي .*)/.test(rawNormalized)) {
    const matchedProducts = matchProductsInText(tokens, products)
    const matchedCustomers = matchCustomersByTokens(input, tokens, customers)
    if (matchedProducts.length && (rawNormalized.includes('مخزون') || rawNormalized.includes('خلص') || !matchedCustomers.length)) {
      const p = matchedProducts[0]
      const stockAlert = getStockAlert(p)
      const expiryAlert = getExpiryAlert(p)
      const stockText = p.stock !== undefined
        ? `${p.stock.toLocaleString('ar-YE')} ${p.unit} (${stockAlert?.message})`
        : 'الكمية غير محددة بعد'
      const expText = p.expiryDate ? `\nالصلاحية: ${p.expiryDate} (${expiryAlert?.message})` : ''
      return { replyText: `مخزون «${p.name}»: ${stockText}.${expText}` }
    }
  }

  // 7. Global Debtor Queries (#6, #11, #12, #20)
  if (/(اكثر واحد مديون|اكثر شخص مديون|اكبر مديون)/.test(rawNormalized)) {
    const debtors = customers
      .map(c => ({ customer: c, ...customerBalance(c, transactions) }))
      .filter(c => c.remaining > 0)
      .sort((a, b) => b.remaining - a.remaining)
    if (!debtors.length) return { replyText: 'لا يوجد مدينون حالياً.' }
    const top = debtors[0]
    return {
      replyText: `أكبر مدين عندك: ${top.customer.name}${top.customer.phone ? ` (${top.customer.phone})` : ''} — المتبقي عليه: ${formatMoney(top.remaining, currency)}.`,
    }
  }

  if (/(ما سدد له شهر|عليه دين قديم|ما دفع من زمان|ديون قديمه|دين قديم)/.test(rawNormalized)) {
    const metrics = computeDashboardMetrics(customers, transactions)
    if (!metrics.overdue30.length) {
      return { replyText: 'لا توجد ديون متأخرة أكثر من ٣٠ يوماً حالياً.' }
    }
    const list = metrics.overdue30.map(item =>
      `• ${item.customer.name}${item.customer.phone ? ` (${item.customer.phone})` : ''} — متأخر منذ ${item.daysOverdue} يوم — ${formatMoney(item.overdueAmount, currency)}`,
    ).join('\n')
    return { replyText: `الزبائن المتأخرون عن السداد أكثر من شهر (${metrics.overdue30.length}):\n${list}` }
  }

  if (/(كم باقي لي عند الناس|اجمالي الديون|كم لي عند الزباين|كم لي عند الناس)/.test(rawNormalized)) {
    const metrics = computeDashboardMetrics(customers, transactions)
    const count = customers.filter(c => customerBalance(c, transactions).remaining > 0).length
    return {
      replyText: `إجمالي المبلغ المتبقي لك عند الزبائن: ${formatMoney(metrics.totalRemaining, currency)} (موزعة على ${count} زبائن).`,
    }
  }

  if (/(كم عدد الزباين|كم زبون مديون|عدد المديونين)/.test(rawNormalized)) {
    const debtors = customers.filter(c => customerBalance(c, transactions).remaining > 0)
    const total = debtors.reduce((sum, c) => sum + customerBalance(c, transactions).remaining, 0)
    return {
      replyText: `عدد الزبائن الذين عليهم دين حالياً: ${debtors.length} زبائن (بإجمالي ${formatMoney(total, currency)}).`,
    }
  }

  // 8. Customer-specific commands (#1-#5, #14, #16-#18, #22, #30)
  const matchedCustomers = matchCustomersByTokens(input, tokens, customers)
  if (matchedCustomers.length > 1) {
    return disambiguationPrompt(matchedCustomers, input)
  }

  const customer = matchedCustomers[0]

  // Check if user wants to record a debt or payment
  const isStatementCmd = /(اجمع لي حساب|اجمع حساب|اعرض لي فاتوره|اعرض فاتوره|اطبع فاتوره|كشف حساب)/.test(rawNormalized)
  const isWhatBoughtCmd = /(وش اشتري|ايش اشتري|ماذا اشتري|مشتريات)/.test(rawNormalized)
  const isProductDebtQuery = /(كم دين .* من|كم باقي .* من (?!زمان)|من فاتوره)/.test(rawNormalized)
  const isBalanceQuery = /(كم على_حرف|كم علي_حرف|كم حساب|كم باقي|كم علي|رصيد)/.test(rawNormalized)
  const isDeductCmd = /(اخصم|خصم|سدد|دفع|استلمت|حول)/.test(rawNormalized)
  const isAddDebtCmd = /(ضيف|اضف|سجل|اشترى|اشتري|اخذ)/.test(rawNormalized)

  if (!customer) {
    return { replyText: 'ما فهمت، ممكن تعيد؟' }
  }

  // #2 & #18: Statement / Print invoice
  if (isStatementCmd) {
    return buildAccountStatement(customer, transactions, currency)
  }

  // #17 (what bought)
  if (isWhatBoughtCmd) {
    const debts = transactions
      .filter(tx => tx.customerId === customer.id && tx.type === 'debt')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    if (!debts.length) {
      return { replyText: `لم تُسجّل مشتريات لـ ${customer.name} حتى الآن.` }
    }
    const lines: string[] = []
    for (const tx of debts) {
      if (tx.items.length) {
        for (const item of tx.items) {
          lines.push(`• ${formatDateTimeArabic(tx.createdAt)} — ${item.qty} × ${item.productName} = ${formatMoney(item.total, currency)}`)
        }
      } else {
        lines.push(`• ${formatDateTimeArabic(tx.createdAt)} — ${tx.note || 'دين سابق'} = ${formatMoney(tx.amount, currency)}`)
      }
    }
    return { replyText: `مشتريات ${customer.name}:\n${lines.join('\n')}` }
  }

  // #17 & #22 (product-specific debt / remaining on product invoice)
  if (isProductDebtQuery) {
    const matchedProds = matchProductsInText(tokens, products)
    const prodKeyword = matchedProds[0]?.name
      ?? tokens
        .map(stripPrepForEntity)
        .filter(t => !['كم', 'دين', 'باقي', 'على_حرف', 'من', 'فاتوره', 'حساب', ...tokenizeName(customer.name)].includes(t))
        .pop()

    if (!prodKeyword) {
      return { replyText: 'حدد اسم الصنف المطلوب (مثال: كم باقي على جابر من فاتورة السكر؟).' }
    }
    const normKey = normalizeEntityToken(normalizeArabicText(prodKeyword))
    const ownActive = transactions.filter(tx => tx.customerId === customer.id && (!customer.cycleStartedAt || tx.createdAt > customer.cycleStartedAt))
    const summaries = invoiceBalances(ownActive)
    const matchingInvoices = summaries.filter(s =>
      s.invoice.items.some(item => normalizeArabicText(item.productName).includes(normKey)),
    )
    if (!matchingInvoices.length) {
      return { replyText: `لا توجد فواتير تحتوي على «${prodKeyword}» لدى ${customer.name}.` }
    }
    const itemTotal = matchingInvoices.reduce((sum, s) =>
      sum + s.invoice.items
        .filter(item => normalizeArabicText(item.productName).includes(normKey))
        .reduce((inner, item) => inner + item.total, 0),
    0)
    const invoicesRemaining = matchingInvoices.reduce((sum, s) => sum + s.remaining, 0)
    return {
      replyText: `${customer.name} — إجمالي «${prodKeyword}»: ${formatMoney(itemTotal, currency)} • المتبقي على فواتيره (${matchingInvoices.length}): ${formatMoney(invoicesRemaining, currency)}.`,
    }
  }

  // #1, #14, #30: Balance check
  if (isBalanceQuery && !isAddDebtCmd && !isDeductCmd) {
    const bal = customerBalance(customer, transactions)
    return {
      replyText: `باقي على ${customer.name}${customer.phone ? ` (${customer.phone})` : ''}: ${formatMoney(bal.remaining, currency)}\n(الإجمالي: ${formatMoney(bal.debt, currency)} • المسدّد: ${formatMoney(bal.paid, currency)})`,
    }
  }

  // #4, #5: Payment / Deduct
  const phoneDigits = normalizeDigits(customer.phone).replace(/\D/g, '')
  if (isDeductCmd) {
    const nums = extractSpokenNumbers(tokens, phoneDigits)
    const amount = nums.find(n => n > 0)
    if (!amount) {
      return { replyText: `ما فهمت مبلغ السداد لـ ${customer.name}، ممكن تعيد مع المبلغ؟` }
    }
    return {
      replyText: `تأكيد خصم / سداد:\nالزبون: ${customer.name}\nالمبلغ: ${formatMoney(amount, currency)}`,
      pendingAction: {
        kind: 'add_payment',
        customer,
        amount,
        note: 'سداد عبر المساعد الذكي',
      },
    }
  }

  // #3, #16: Add debt / purchase
  if (isAddDebtCmd) {
    const { explicitPrice, qty } = extractPriceAndQuantity(tokens, input, phoneDigits)
    const matchedProds = matchProductsInText(tokens, products)
    const matchedProd = matchedProds[0]

    // Extract spoken item text if not in catalog
    const ignoreTokens = new Set([
      ...tokenizeName(customer.name),
      'ضيف', 'اضف', 'سجل', 'علي', 'على_حرف', 'حساب', 'ان', 'انه', 'اشتري', 'اخذ',
      'ب', 'بمبلغ', 'بقيمه', 'ريال', 'ر', 'دولار', 'يمني', 'سعودي',
    ])
    const candidateItemWords = tokens
      .filter(t => !ignoreTokens.has(t) && !ignoreTokens.has(stripPrepForEntity(t)) && !/^\d+(\.\d+)?$/.test(t) && numberWords[t] === undefined && t !== 'الف' && t !== 'الاف')
    const itemName = matchedProd?.name ?? candidateItemWords.join(' ').trim()

    if (matchedProd) {
      const total = explicitPrice ?? matchedProd.price * qty
      const unitPrice = Math.round((total / qty) * 100) / 100
      const item: TransactionItem = {
        productId: matchedProd.id,
        productName: matchedProd.name,
        qty,
        unitPriceAtTime: unitPrice,
        costPriceAtTime: matchedProd.costPrice,
        total,
      }
      return {
        replyText: `تأكيد تسجيل دين على ${customer.name}:\n${qty} × ${matchedProd.name} = ${formatMoney(total, currency)}`,
        pendingAction: {
          kind: 'add_debt',
          customer,
          items: [item],
          amount: total,
          note: 'مسجل عبر المساعد الذكي',
        },
      }
    }

    if (itemName && explicitPrice !== undefined && explicitPrice > 0) {
      const unitPrice = Math.round((explicitPrice / qty) * 100) / 100
      const item: TransactionItem = {
        productName: itemName,
        qty,
        unitPriceAtTime: unitPrice,
        total: explicitPrice,
      }
      return {
        replyText: `تأكيد تسجيل دين على ${customer.name}:\n${qty} × ${itemName} = ${formatMoney(explicitPrice, currency)}`,
        pendingAction: {
          kind: 'add_debt',
          customer,
          items: [item],
          amount: explicitPrice,
          note: 'مسجل عبر المساعد الذكي',
        },
      }
    }

    if (itemName && explicitPrice === undefined) {
      return {
        replyText: `ما عندي سعر «${itemName}» في المنتجات. اكتب السعر (مثال: ضيف على حساب ${customer.name} ${itemName} ب 8000).`,
      }
    }

    if (explicitPrice !== undefined && explicitPrice > 0) {
      const item: TransactionItem = {
        productName: 'مشتريات',
        qty: 1,
        unitPriceAtTime: explicitPrice,
        total: explicitPrice,
      }
      return {
        replyText: `تأكيد تسجيل دين على ${customer.name}:\nالمبلغ: ${formatMoney(explicitPrice, currency)}`,
        pendingAction: {
          kind: 'add_debt',
          customer,
          items: [item],
          amount: explicitPrice,
          note: 'مسجل عبر المساعد الذكي',
        },
      }
    }

    return { replyText: 'ما فهمت تفاصيل الصنف أو السعر، ممكن تعيد؟' }
  }

  return { replyText: 'ما فهمت، ممكن تعيد؟' }
}
