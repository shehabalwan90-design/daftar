import { customerBalance, invoiceBalances } from '../ledger/ledgerEngine'
import { supplierSummary } from '../inventory/inventoryEngine'
import { canonicalPhoneKey } from '../storage/authService'
import {
  nameSimilarityPercent,
  normalizeEntityNameClean,
  parseAmountValue,
  parseDateValue,
  classifyDirectionText,
  type AccountDirection,
  type ColumnMappingConfig,
} from '../import/importEngine'
import type { ParsedTableData } from '../import/spreadsheetParser'
import type { CurrencyCode, ShopData } from '../../types/ledger.types'
import { formatMoney } from '../ledger/currency'

const DAY_MS = 86400000

export interface AnalyzerEntry {
  id: string
  name: string
  normalizedName: string
  phone: string
  amount: number
  direction: AccountDirection
  rawDirection: string
  dateIso: string
  note: string
}

export interface MergeSuggestionPair {
  pairKey: string
  primaryName: string
  secondaryName: string
  primaryPhone: string
  secondaryPhone: string
  reason: string
  similarity: number
  confirmed: boolean
}

export interface RankedEntitySummary {
  name: string
  phone: string
  amount: number
  oldestDateIso: string
  daysOld: number
}

export interface OverdueAnalysisItem {
  name: string
  phone: string
  direction: 'receivable' | 'payable'
  amount: number
  oldestDateIso: string
  daysOld: number
}

export interface AnalysisReport {
  totalReceivable: number
  totalPayable: number
  netBalance: number
  uncertainCount: number
  top5Debtors: RankedEntitySummary[]
  top5Payables: RankedEntitySummary[]
  overdue30: OverdueAnalysisItem[]
  mergeSuggestions: MergeSuggestionPair[]
}

export const extractExternalEntries = (
  table: ParsedTableData,
  mapping: ColumnMappingConfig,
): AnalyzerEntry[] => {
  const findCol = (role: string) => {
    const entry = Object.entries(mapping).find(([, r]) => r === role)
    return entry ? Number(entry[0]) : -1
  }
  const nameIdx = findCol('name')
  const amountIdx = findCol('amount')
  const phoneIdx = findCol('phone')
  const dirIdx = findCol('direction')
  const dateIdx = findCol('date')
  const noteIdx = findCol('note')
  const nowIso = new Date().toISOString()

  const entries: AnalyzerEntry[] = []
  table.rows.forEach((row, idx) => {
    const name = (nameIdx >= 0 ? row[nameIdx] : '')?.trim() ?? ''
    const amount = parseAmountValue((amountIdx >= 0 ? row[amountIdx] : '') ?? '')
    if (!name || !Number.isFinite(amount) || amount <= 0) return
    const phone = (phoneIdx >= 0 ? row[phoneIdx] : '')?.trim() ?? ''
    const rawDirection = (dirIdx >= 0 ? row[dirIdx] : '')?.trim() ?? ''
    const direction: AccountDirection = dirIdx >= 0 ? classifyDirectionText(rawDirection) : 'uncertain'
    const dateIso = parseDateValue((dateIdx >= 0 ? row[dateIdx] : '') ?? '', nowIso)
    const note = (noteIdx >= 0 ? row[noteIdx] : '')?.trim() ?? ''

    entries.push({
      id: `ext-${idx}`,
      name,
      normalizedName: normalizeEntityNameClean(name),
      phone,
      amount,
      direction,
      rawDirection,
      dateIso,
      note,
    })
  })
  return entries
}

export const extractShopLedgerEntries = (data: ShopData): AnalyzerEntry[] => {
  const entries: AnalyzerEntry[] = []

  // Receivables from current shop_id customers only
  for (const customer of data.customers) {
    if (customer.shopId !== data.shop.id) continue
    const bal = customerBalance(customer, data.transactions)
    if (bal.remaining <= 0) continue

    const ownActive = data.transactions.filter(
      tx => tx.shopId === data.shop.id && tx.customerId === customer.id && (!customer.cycleStartedAt || tx.createdAt > customer.cycleStartedAt),
    )
    const summaries = invoiceBalances(ownActive).filter(s => s.remaining > 0)
    const oldestDateIso = summaries.length
      ? summaries[summaries.length - 1].invoice.createdAt
      : (customer.cycleStartedAt ?? customer.createdAt)

    entries.push({
      id: `cust-${customer.id}`,
      name: customer.name,
      normalizedName: normalizeEntityNameClean(customer.name),
      phone: customer.phone,
      amount: bal.remaining,
      direction: 'receivable',
      rawDirection: 'له',
      dateIso: oldestDateIso,
      note: 'رصيد زبون في الدفتر',
    })
  }

  // Payables from current shop_id suppliers only
  const supSummary = supplierSummary(
    (data.suppliers ?? []).filter(s => s.shopId === data.shop.id),
    (data.supplierTransactions ?? []).filter(t => t.shopId === data.shop.id),
  )
  for (const row of supSummary.rows) {
    if (row.remaining <= 0) continue
    const debts = row.transactions.filter(t => t.type === 'debt')
    const oldestDateIso = debts.length ? debts[debts.length - 1].createdAt : row.supplier.createdAt
    entries.push({
      id: `sup-${row.supplier.id}`,
      name: row.supplier.name,
      normalizedName: normalizeEntityNameClean(row.supplier.name),
      phone: row.supplier.phone ?? '',
      amount: row.remaining,
      direction: 'payable',
      rawDirection: 'عليه',
      dateIso: oldestDateIso,
      note: 'دين للمورد في الدفتر',
    })
  }

  return entries
}

export const detectMergeSuggestions = (
  entries: AnalyzerEntry[],
  confirmedMap: Record<string, boolean>,
): MergeSuggestionPair[] => {
  // Unique entities by normalizedName + phone
  const uniqueMap = new Map<string, { name: string; normalizedName: string; phone: string }>()
  for (const entry of entries) {
    const key = `${entry.normalizedName}::${canonicalPhoneKey(entry.phone)}`
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, { name: entry.name, normalizedName: entry.normalizedName, phone: entry.phone })
    }
  }
  const entities = [...uniqueMap.values()]
  const suggestions: MergeSuggestionPair[] = []
  const seenPairs = new Set<string>()

  for (let i = 0; i < entities.length; i += 1) {
    for (let j = i + 1; j < entities.length; j += 1) {
      const a = entities[i]
      const b = entities[j]
      const phoneA = canonicalPhoneKey(a.phone)
      const phoneB = canonicalPhoneKey(b.phone)
      const samePhone = Boolean(phoneA && phoneB && phoneA === phoneB)
      const sim = nameSimilarityPercent(a.name, b.name)
      if (!samePhone && sim <= 90) continue

      const [first, second] = a.name.length >= b.name.length ? [a, b] : [b, a]
      const pairKey = [first.normalizedName, second.normalizedName].sort().join('__') + (samePhone ? `__${phoneA}` : '')
      if (seenPairs.has(pairKey)) continue
      seenPairs.add(pairKey)

      suggestions.push({
        pairKey,
        primaryName: first.name,
        secondaryName: second.name,
        primaryPhone: first.phone,
        secondaryPhone: second.phone,
        reason: samePhone ? 'نفس رقم الجوال' : `تشابه بالاسم (${sim}٪)`,
        similarity: samePhone ? 100 : sim,
        confirmed: Boolean(confirmedMap[pairKey]),
      })
    }
  }

  return suggestions
}

export const computeAnalysisReport = (
  entries: AnalyzerEntry[],
  confirmedMerges: Record<string, boolean>,
  nowMs = Date.now(),
): AnalysisReport => {
  const mergeSuggestions = detectMergeSuggestions(entries, confirmedMerges)

  // Map merged names ONLY when user confirmed the merge suggestion
  const aliasToCanonical = new Map<string, { name: string; phone: string }>()
  for (const pair of mergeSuggestions) {
    if (!pair.confirmed) continue
    aliasToCanonical.set(normalizeEntityNameClean(pair.secondaryName), {
      name: pair.primaryName,
      phone: pair.primaryPhone || pair.secondaryPhone,
    })
  }

  const resolveEntityKey = (entry: AnalyzerEntry): { key: string; name: string; phone: string } => {
    const merged = aliasToCanonical.get(entry.normalizedName)
    if (merged) {
      return {
        key: normalizeEntityNameClean(merged.name),
        name: merged.name,
        phone: merged.phone || entry.phone,
      }
    }
    return {
      key: entry.normalizedName,
      name: entry.name,
      phone: entry.phone,
    }
  }

  const receivableByEntity = new Map<string, RankedEntitySummary>()
  const payableByEntity = new Map<string, RankedEntitySummary>()
  let totalReceivable = 0
  let totalPayable = 0
  let uncertainCount = 0

  for (const entry of entries) {
    if (entry.direction === 'skip') continue
    if (entry.direction === 'uncertain') {
      uncertainCount += 1
      continue
    }
    const resolved = resolveEntityKey(entry)
    const daysOld = Math.max(0, Math.floor((nowMs - new Date(entry.dateIso).getTime()) / DAY_MS))

    if (entry.direction === 'receivable') {
      totalReceivable += entry.amount
      const prev = receivableByEntity.get(resolved.key)
      if (!prev) {
        receivableByEntity.set(resolved.key, {
          name: resolved.name,
          phone: resolved.phone,
          amount: entry.amount,
          oldestDateIso: entry.dateIso,
          daysOld,
        })
      } else {
        prev.amount += entry.amount
        if (!prev.phone && resolved.phone) prev.phone = resolved.phone
        if (entry.dateIso < prev.oldestDateIso) {
          prev.oldestDateIso = entry.dateIso
          prev.daysOld = daysOld
        }
      }
    } else {
      totalPayable += entry.amount
      const prev = payableByEntity.get(resolved.key)
      if (!prev) {
        payableByEntity.set(resolved.key, {
          name: resolved.name,
          phone: resolved.phone,
          amount: entry.amount,
          oldestDateIso: entry.dateIso,
          daysOld,
        })
      } else {
        prev.amount += entry.amount
        if (!prev.phone && resolved.phone) prev.phone = resolved.phone
        if (entry.dateIso < prev.oldestDateIso) {
          prev.oldestDateIso = entry.dateIso
          prev.daysOld = daysOld
        }
      }
    }
  }

  const top5Debtors = [...receivableByEntity.values()]
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5)
  const top5Payables = [...payableByEntity.values()]
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5)

  const overdue30: OverdueAnalysisItem[] = [
    ...[...receivableByEntity.values()]
      .filter(item => item.daysOld > 30)
      .map(item => ({ ...item, direction: 'receivable' as const })),
    ...[...payableByEntity.values()]
      .filter(item => item.daysOld > 30)
      .map(item => ({ ...item, direction: 'payable' as const })),
  ].sort((a, b) => b.daysOld - a.daysOld || b.amount - a.amount)

  return {
    totalReceivable,
    totalPayable,
    netBalance: totalReceivable - totalPayable,
    uncertainCount,
    top5Debtors,
    top5Payables,
    overdue30,
    mergeSuggestions,
  }
}

export const buildAnalysisWhatsAppText = (shopName: string, report: AnalysisReport, currency: CurrencyCode): string => {
  const fmt = (val: number) => formatMoney(val, currency)
  const netLabel = report.netBalance >= 0
    ? `الصافي لك: ${fmt(report.netBalance)}`
    : `الصافي عليك: ${fmt(Math.abs(report.netBalance))}`

  const topDebtorsLines = report.top5Debtors.map((d, i) => `${i + 1}. ${d.name}: ${fmt(d.amount)}`).join('\n')
  const topPayablesLines = report.top5Payables.map((d, i) => `${i + 1}. ${d.name}: ${fmt(d.amount)}`).join('\n')
  const overdueLines = report.overdue30.slice(0, 8).map(o =>
    `• ${o.name} (${o.direction === 'receivable' ? 'لك' : 'عليك'}) — منذ ${o.daysOld} يوم — ${fmt(o.amount)}`,
  ).join('\n')

  return [
    `📊 تحليل الحسابات — ${shopName}`,
    `• إجمالي لك عند الناس: ${fmt(report.totalReceivable)}`,
    `• إجمالي عليك للناس: ${fmt(report.totalPayable)}`,
    `• ${netLabel}`,
    topDebtorsLines ? `\nأكبر 5 مدينين لك:\n${topDebtorsLines}` : '',
    topPayablesLines ? `\nأكبر 5 ديون عليك:\n${topPayablesLines}` : '',
    overdueLines ? `\nالديون الأقدم من 30 يوم (${report.overdue30.length}):\n${overdueLines}` : '',
  ].filter(Boolean).join('\n')
}
