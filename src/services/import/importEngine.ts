import { normalizeArabicText, normalizeDigits } from '../customers/customerName'
import { canonicalPhoneKey } from '../storage/authService'
import type {
  AuditLogEntry,
  Customer,
  ShopData,
  Supplier,
  SupplierTransaction,
  Transaction,
} from '../../types/ledger.types'
import { generateId } from '../../utils/id'
import type { ParsedTableData } from './spreadsheetParser'

export type MappedColumnRole = 'ignore' | 'name' | 'phone' | 'amount' | 'date' | 'direction' | 'note'
export type ImportDirectionMode = 'all_receivable' | 'all_payable' | 'mixed'
export type AccountDirection = 'receivable' | 'payable' | 'uncertain' | 'skip'

export interface ColumnMappingConfig {
  [colIndex: number]: MappedColumnRole
}

export interface ImportedRowRecord {
  rowIndex: number
  name: string
  normalizedName: string
  phone: string
  amount: number
  dateIso: string
  direction: AccountDirection
  rawDirection: string
  note: string
  mergeCandidate?: {
    existingId: string
    existingName: string
    existingPhone: string
    targetKind: 'customer' | 'supplier'
    reason: string
    similarity: number
  }
  mergeDecision: 'merge' | 'create_new'
}

export interface ImportExecutionResult {
  nextData: ShopData
  importedCustomersCount: number
  importedInvoicesCount: number
  importedSuppliersCount: number
  totalReceivable: number
  totalPayable: number
  auditEntry: AuditLogEntry
}

export const normalizeEntityNameClean = (name: string): string =>
  normalizeArabicText(name)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const levenshteinDistance = (a: string, b: string): number => {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  const prev = new Array<number>(b.length + 1)
  const curr = new Array<number>(b.length + 1)
  for (let j = 0; j <= b.length; j += 1) prev[j] = j
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j]
  }
  return prev[b.length]
}

export const nameSimilarityPercent = (nameA: string, nameB: string): number => {
  const a = normalizeEntityNameClean(nameA)
  const b = normalizeEntityNameClean(nameB)
  if (!a || !b) return 0
  if (a === b) return 100
  const maxLen = Math.max(a.length, b.length)
  const dist = levenshteinDistance(a, b)
  return Math.round(((maxLen - dist) / maxLen) * 1000) / 10
}

export const parseAmountValue = (raw: string): number => {
  const normalized = normalizeDigits(raw.trim())
    .replace(/[٬،]/g, '')
    .replace(/,(?=\d{3}(?:\D|$))/g, '')
    .replace(/[^\d.-]/g, '')
  const val = Number(normalized)
  return Number.isFinite(val) ? Math.abs(val) : NaN
}

export const parseDateValue = (raw: string, fallbackIso: string): string => {
  const clean = normalizeDigits(raw.trim())
  if (!clean) return fallbackIso
  const dmyMatch = clean.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/)
  if (dmyMatch) {
    const [, d, m, y, hh, mm] = dmyMatch
    const parsed = new Date(Number(y), Number(m) - 1, Number(d), Number(hh ?? 12), Number(mm ?? 0))
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString()
  }
  const parsed = new Date(clean)
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString()
  return fallbackIso
}

export const classifyDirectionText = (raw: string): AccountDirection => {
  const norm = normalizeArabicText(raw)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!norm) return 'uncertain'

  const receivableValues = new Set([
    'له', 'لنا', 'لك', 'لك عنده', 'لك عند الناس', 'عليه لنا', 'زبون', 'عميل',
    'مدين لك', 'receivable', 'customer', 'for us', 'owed to us',
  ])
  const payableValues = new Set([
    'عليه', 'علينا', 'عليك', 'عليك له', 'عليك للناس', 'مورد', 'للمورد',
    'payable', 'supplier', 'we owe', 'owed by us',
  ])

  if (receivableValues.has(norm)) return 'receivable'
  if (payableValues.has(norm)) return 'payable'
  if (norm.includes('لك عند') || norm === 'له فلوس') return 'receivable'
  if (norm.includes('عليك ل') || norm === 'عليه ديون') return 'payable'
  return 'uncertain'
}

export const validateColumnMapping = (mapping: ColumnMappingConfig): { valid: boolean; missing: string[] } => {
  const roles = Object.values(mapping)
  const missing: string[] = []
  if (!roles.includes('name')) missing.push('الاسم')
  if (!roles.includes('amount')) missing.push('المبلغ')
  return { valid: missing.length === 0, missing }
}

const findColumnIndex = (mapping: ColumnMappingConfig, role: MappedColumnRole): number => {
  const entry = Object.entries(mapping).find(([, r]) => r === role)
  return entry ? Number(entry[0]) : -1
}

export const buildImportedRows = (
  table: ParsedTableData,
  mapping: ColumnMappingConfig,
  mode: ImportDirectionMode,
  existingCustomers: Customer[],
  existingSuppliers: Supplier[],
): ImportedRowRecord[] => {
  const nameIdx = findColumnIndex(mapping, 'name')
  const phoneIdx = findColumnIndex(mapping, 'phone')
  const amountIdx = findColumnIndex(mapping, 'amount')
  const dateIdx = findColumnIndex(mapping, 'date')
  const dirIdx = findColumnIndex(mapping, 'direction')
  const noteIdx = findColumnIndex(mapping, 'note')

  const nowIso = new Date().toISOString()
  const records: ImportedRowRecord[] = []

  table.rows.forEach((row, idx) => {
    const rawName = (nameIdx >= 0 ? row[nameIdx] : '')?.trim() ?? ''
    const rawAmount = (amountIdx >= 0 ? row[amountIdx] : '')?.trim() ?? ''
    const amount = parseAmountValue(rawAmount)
    if (!rawName || !Number.isFinite(amount) || amount <= 0) return

    const phone = (phoneIdx >= 0 ? row[phoneIdx] : '')?.trim() ?? ''
    const rawDate = (dateIdx >= 0 ? row[dateIdx] : '')?.trim() ?? ''
    const rawDirection = (dirIdx >= 0 ? row[dirIdx] : '')?.trim() ?? ''
    const note = (noteIdx >= 0 ? row[noteIdx] : '')?.trim() ?? ''

    let direction: AccountDirection = 'uncertain'
    if (mode === 'all_receivable') direction = 'receivable'
    else if (mode === 'all_payable') direction = 'payable'
    else {
      direction = dirIdx >= 0 ? classifyDirectionText(rawDirection) : 'uncertain'
    }

    const rowPhoneKey = canonicalPhoneKey(phone)

    // Detect duplicate / >90% similarity match against existing accounts (never auto-merge!)
    let mergeCandidate: ImportedRowRecord['mergeCandidate']
    const checkCustomerMatch = () => {
      for (const cust of existingCustomers) {
        const custPhoneKey = canonicalPhoneKey(cust.phone)
        if (rowPhoneKey && custPhoneKey && rowPhoneKey === custPhoneKey) {
          return {
            existingId: cust.id,
            existingName: cust.name,
            existingPhone: cust.phone,
            targetKind: 'customer' as const,
            reason: 'نفس رقم الجوال',
            similarity: 100,
          }
        }
        const sim = nameSimilarityPercent(rawName, cust.name)
        if (sim > 90) {
          return {
            existingId: cust.id,
            existingName: cust.name,
            existingPhone: cust.phone,
            targetKind: 'customer' as const,
            reason: `تشابه بالاسم (${sim}٪)`,
            similarity: sim,
          }
        }
      }
      return undefined
    }
    const checkSupplierMatch = () => {
      for (const sup of existingSuppliers) {
        const supPhoneKey = canonicalPhoneKey(sup.phone ?? '')
        if (rowPhoneKey && supPhoneKey && rowPhoneKey === supPhoneKey) {
          return {
            existingId: sup.id,
            existingName: sup.name,
            existingPhone: sup.phone ?? '',
            targetKind: 'supplier' as const,
            reason: 'نفس رقم الجوال',
            similarity: 100,
          }
        }
        const sim = nameSimilarityPercent(rawName, sup.name)
        if (sim > 90) {
          return {
            existingId: sup.id,
            existingName: sup.name,
            existingPhone: sup.phone ?? '',
            targetKind: 'supplier' as const,
            reason: `تشابه بالاسم (${sim}٪)`,
            similarity: sim,
          }
        }
      }
      return undefined
    }

    mergeCandidate = direction === 'payable' ? checkSupplierMatch() : checkCustomerMatch()

    records.push({
      rowIndex: idx + 1,
      name: rawName,
      normalizedName: normalizeEntityNameClean(rawName),
      phone,
      amount,
      dateIso: parseDateValue(rawDate, nowIso),
      direction,
      rawDirection,
      note,
      mergeCandidate,
      // Never auto-merge! Default to 'merge' only after user explicitly chooses or confirm
      mergeDecision: mergeCandidate ? 'merge' : 'create_new',
    })
  })

  return records
}

export const refreshMergeCandidatesForRows = (
  rows: ImportedRowRecord[],
  existingCustomers: Customer[],
  existingSuppliers: Supplier[],
): ImportedRowRecord[] =>
  rows.map(row => {
    if (row.direction === 'skip') return { ...row, mergeCandidate: undefined }
    const rowPhoneKey = canonicalPhoneKey(row.phone)
    let mergeCandidate: ImportedRowRecord['mergeCandidate']
    if (row.direction === 'payable') {
      for (const sup of existingSuppliers) {
        const supPhoneKey = canonicalPhoneKey(sup.phone ?? '')
        if (rowPhoneKey && supPhoneKey && rowPhoneKey === supPhoneKey) {
          mergeCandidate = {
            existingId: sup.id,
            existingName: sup.name,
            existingPhone: sup.phone ?? '',
            targetKind: 'supplier',
            reason: 'نفس رقم الجوال',
            similarity: 100,
          }
          break
        }
        const sim = nameSimilarityPercent(row.name, sup.name)
        if (sim > 90) {
          mergeCandidate = {
            existingId: sup.id,
            existingName: sup.name,
            existingPhone: sup.phone ?? '',
            targetKind: 'supplier',
            reason: `تشابه بالاسم (${sim}٪)`,
            similarity: sim,
          }
          break
        }
      }
    } else {
      for (const cust of existingCustomers) {
        const custPhoneKey = canonicalPhoneKey(cust.phone)
        if (rowPhoneKey && custPhoneKey && rowPhoneKey === custPhoneKey) {
          mergeCandidate = {
            existingId: cust.id,
            existingName: cust.name,
            existingPhone: cust.phone,
            targetKind: 'customer',
            reason: 'نفس رقم الجوال',
            similarity: 100,
          }
          break
        }
        const sim = nameSimilarityPercent(row.name, cust.name)
        if (sim > 90) {
          mergeCandidate = {
            existingId: cust.id,
            existingName: cust.name,
            existingPhone: cust.phone,
            targetKind: 'customer',
            reason: `تشابه بالاسم (${sim}٪)`,
            similarity: sim,
          }
          break
        }
      }
    }
    return {
      ...row,
      mergeCandidate,
      mergeDecision: mergeCandidate ? row.mergeDecision : 'create_new',
    }
  })

export const executeAccountImport = (
  current: ShopData,
  rows: ImportedRowRecord[],
  sourceFileName: string,
  sourceOrigin: 'drive' | 'local',
): ImportExecutionResult => {
  const now = new Date().toISOString()
  const shopId = current.shop.id

  const nextCustomers = [...current.customers]
  const nextTransactions = [...current.transactions]
  const nextSuppliers = [...(current.suppliers ?? [])]
  const nextSupplierTxs = [...(current.supplierTransactions ?? [])]

  const createdCustomerIdsByNorm = new Map<string, string>()
  const createdSupplierIdsByNorm = new Map<string, string>()

  let importedCustomersCount = 0
  let importedInvoicesCount = 0
  let importedSuppliersCount = 0
  let totalReceivable = 0
  let totalPayable = 0

  for (const row of rows) {
    if (row.direction === 'skip' || row.direction === 'uncertain') continue

    if (row.direction === 'receivable') {
      let targetCustomerId = ''
      if (row.mergeCandidate && row.mergeCandidate.targetKind === 'customer' && row.mergeDecision === 'merge') {
        targetCustomerId = row.mergeCandidate.existingId
      } else {
        const batchKey = canonicalPhoneKey(row.phone) || row.normalizedName
        const existingInBatch = createdCustomerIdsByNorm.get(batchKey)
        if (existingInBatch && row.mergeDecision !== 'create_new') {
          targetCustomerId = existingInBatch
        } else {
          const customer: Customer = {
            id: generateId(),
            shopId,
            name: row.name,
            phone: row.phone,
            creditLimit: 0,
            cycle: 'monthly',
            openingBalance: 0,
            createdAt: now,
            updatedAt: now,
          }
          nextCustomers.unshift(customer)
          targetCustomerId = customer.id
          createdCustomerIdsByNorm.set(batchKey, customer.id)
          importedCustomersCount += 1
        }
      }

      const tx: Transaction = {
        id: generateId(),
        shopId,
        customerId: targetCustomerId,
        type: 'debt',
        items: [
          {
            productName: row.note || 'رصيد مستورد',
            qty: 1,
            unitPriceAtTime: row.amount,
            total: row.amount,
          },
        ],
        amount: row.amount,
        note: row.note || `مستورد من ${sourceFileName}`,
        createdAt: row.dateIso,
        updatedAt: now,
      }
      nextTransactions.unshift(tx)
      importedInvoicesCount += 1
      totalReceivable += row.amount
    } else if (row.direction === 'payable') {
      let targetSupplierId = ''
      if (row.mergeCandidate && row.mergeCandidate.targetKind === 'supplier' && row.mergeDecision === 'merge') {
        targetSupplierId = row.mergeCandidate.existingId
      } else {
        const batchKey = canonicalPhoneKey(row.phone) || row.normalizedName
        const existingInBatch = createdSupplierIdsByNorm.get(batchKey)
        if (existingInBatch && row.mergeDecision !== 'create_new') {
          targetSupplierId = existingInBatch
        } else {
          const supplier: Supplier = {
            id: generateId(),
            shopId,
            name: row.name,
            phone: row.phone || undefined,
            createdAt: now,
            updatedAt: now,
          }
          nextSuppliers.unshift(supplier)
          targetSupplierId = supplier.id
          createdSupplierIdsByNorm.set(batchKey, supplier.id)
          importedSuppliersCount += 1
        }
      }

      const stx: SupplierTransaction = {
        id: generateId(),
        shopId,
        supplierId: targetSupplierId,
        type: 'debt',
        amount: row.amount,
        itemsDescription: row.note || 'رصيد مورد مستورد',
        note: `مستورد من ${sourceFileName}`,
        createdAt: row.dateIso,
        updatedAt: now,
      }
      nextSupplierTxs.unshift(stx)
      totalPayable += row.amount
    }
  }

  const auditEntry: AuditLogEntry = {
    id: generateId(),
    shopId,
    entityType: 'import',
    entityId: sourceFileName,
    action: 'import',
    summary: `استيراد حسابات من ملف «${sourceFileName}» (${sourceOrigin === 'drive' ? 'Google Drive' : 'ملف محلي'})`,
    changes: [
      { field: 'اسم الملف', oldValue: '—', newValue: sourceFileName },
      { field: 'زبائن جدد', oldValue: '0', newValue: String(importedCustomersCount) },
      { field: 'فواتير مستوردة', oldValue: '0', newValue: String(importedInvoicesCount) },
      { field: 'لك عند الناس', oldValue: '0', newValue: String(totalReceivable) },
      { field: 'عليك للناس', oldValue: '0', newValue: String(totalPayable) },
    ],
    createdAt: now,
  }

  return {
    nextData: {
      ...current,
      customers: nextCustomers,
      transactions: nextTransactions,
      suppliers: nextSuppliers,
      supplierTransactions: nextSupplierTxs,
      auditLogs: [auditEntry, ...(current.auditLogs ?? [])],
    },
    importedCustomersCount,
    importedInvoicesCount,
    importedSuppliersCount,
    totalReceivable,
    totalPayable,
    auditEntry,
  }
}
