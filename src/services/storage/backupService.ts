import { normalizeDigits } from '../customers/customerName'
import type {
  ArchiveCycle,
  AuditLogEntry,
  CashSale,
  Customer,
  Product,
  Shop,
  ShopData,
  Supplier,
  SupplierTransaction,
  Transaction,
} from '../../types/ledger.types'
import { generateId } from '../../utils/id'

export interface DaftarBackupFile {
  app: 'daftar'
  version: number
  exportedAt: string
  shop_id: string
  customers: Customer[]
  invoices: Transaction[]
  payments: Transaction[]
  shopData: ShopData
}

export interface ParsedBackupPreview {
  shopData: ShopData
  sourceShopId: string
  customersCount: number
  invoicesCount: number
  paymentsCount: number
  productsCount: number
}

export interface BackupMergeResult {
  merged: ShopData
  addedCustomers: number
  skippedDuplicateCustomers: number
  addedTransactions: number
  addedProducts: number
  addedSuppliers: number
}

export const formatBackupTimestampFileName = (date = new Date()): string => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `daftar-backup-${year}-${month}-${day}-${hours}-${minutes}.json`
}

export const buildBackupPayload = (data: ShopData): DaftarBackupFile => ({
  app: 'daftar',
  version: 4,
  exportedAt: new Date().toISOString(),
  shop_id: data.shop.id,
  customers: data.customers,
  invoices: data.transactions.filter(tx => tx.type === 'debt'),
  payments: data.transactions.filter(tx => tx.type === 'payment'),
  shopData: data,
})

export const triggerBackupDownload = (data: ShopData): string => {
  const payload = buildBackupPayload(data)
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const fileName = formatBackupTimestampFileName()
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return fileName
}

const normalizePhoneKey = (phone?: string): string => {
  if (!phone) return ''
  const digits = normalizeDigits(phone).replace(/\D/g, '')
  return digits.replace(/^00/, '')
}

export const parseBackupFile = (rawText: string, targetShop: Shop): ParsedBackupPreview => {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    throw new Error('ملف النسخة الاحتياطية غير صالح (ليس ملف JSON صحيحاً).')
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('تنسيق ملف النسخة الاحتياطية غير مدعوم.')
  }

  const root = parsed as Record<string, unknown>
  const shopDataObj = root.shopData && typeof root.shopData === 'object' && root.shopData !== null
    ? (root.shopData as Record<string, unknown>)
    : root

  const customersRaw = Array.isArray(shopDataObj.customers)
    ? shopDataObj.customers
    : Array.isArray(root.customers)
      ? root.customers
      : null

  const transactionsRaw = Array.isArray(shopDataObj.transactions)
    ? shopDataObj.transactions
    : null
  const invoicesRaw = Array.isArray(root.invoices)
    ? root.invoices
    : Array.isArray(shopDataObj.invoices)
      ? shopDataObj.invoices
      : null
  const paymentsRaw = Array.isArray(root.payments)
    ? root.payments
    : Array.isArray(shopDataObj.payments)
      ? shopDataObj.payments
      : null

  const hasInvoicesAndPayments = Array.isArray(invoicesRaw) && Array.isArray(paymentsRaw)
  if (!customersRaw || (!transactionsRaw && !hasInvoicesAndPayments)) {
    throw new Error('ملف النسخة غير صالح: يجب أن يحتوي على الزبائن والفواتير والدفعات (customers, invoices, payments).')
  }

  const sourceShopRecord = (shopDataObj.shop && typeof shopDataObj.shop === 'object'
    ? (shopDataObj.shop as Partial<Shop>)
    : undefined)
  const sourceShopId =
    (typeof root.shop_id === 'string' && root.shop_id.trim())
    || (typeof root.shopId === 'string' && root.shopId.trim())
    || (typeof sourceShopRecord?.id === 'string' && sourceShopRecord.id.trim())
    || ''

  if (!sourceShopId) {
    throw new Error('ملف النسخة لا يحتوي على معرّف المحل (shop_id)، لذلك تم رفض الاستعادة.')
  }

  if (sourceShopId !== targetShop.id) {
    throw new Error(`مرفوض: هذا الملف يخص محلاً آخر (${sourceShopId.slice(0, 8)}...) ولا يطابق معرّف محلك الحالي.`)
  }

  const combinedTransactions: Transaction[] = transactionsRaw
    ? (transactionsRaw as Transaction[])
    : [
        ...(invoicesRaw as Transaction[]).map(item => ({ ...item, type: 'debt' as const })),
        ...(paymentsRaw as Transaction[]).map(item => ({ ...item, type: 'payment' as const })),
      ]

  const now = new Date().toISOString()
  const shopId = targetShop.id

  const restoredShop: Shop = {
    ...targetShop,
    name: sourceShopRecord?.name?.trim() || targetShop.name,
    ownerName: sourceShopRecord?.ownerName?.trim() || targetShop.ownerName,
    phone: sourceShopRecord?.phone ?? targetShop.phone,
    email: sourceShopRecord?.email ?? targetShop.email,
    type: sourceShopRecord?.type ?? targetShop.type,
    customType: sourceShopRecord?.customType ?? targetShop.customType,
    currency: sourceShopRecord?.currency ?? targetShop.currency ?? 'YER',
    driveFolderId: targetShop.driveFolderId ?? sourceShopRecord?.driveFolderId,
    driveFolderName: targetShop.driveFolderName ?? sourceShopRecord?.driveFolderName,
    ownerId: targetShop.ownerId,
    updatedAt: now,
  }

  const normalizedCustomers: Customer[] = (customersRaw as Customer[]).map(customer => ({
    ...customer,
    id: customer.id || generateId(),
    shopId,
    creditLimit: Number(customer.creditLimit) || 0,
    openingBalance: Number(customer.openingBalance) || 0,
    cycle: customer.cycle === 'weekly' ? 'weekly' : 'monthly',
    createdAt: customer.createdAt || now,
    updatedAt: customer.updatedAt || now,
  }))

  const normalizedProducts: Product[] = Array.isArray(shopDataObj.products)
    ? (shopDataObj.products as Product[]).map(product => ({
        ...product,
        id: product.id || generateId(),
        shopId,
        price: Number(product.price) || 0,
        updatedAt: product.updatedAt || now,
      }))
    : []

  const normalizedTransactions: Transaction[] = combinedTransactions.map(tx => ({
    ...tx,
    id: tx.id || generateId(),
    shopId,
    items: Array.isArray(tx.items) ? tx.items : [],
    amount: Number(tx.amount) || 0,
    discountAmount: tx.discountAmount !== undefined ? Number(tx.discountAmount) || 0 : undefined,
    createdAt: tx.createdAt || now,
    updatedAt: tx.updatedAt || now,
  }))

  const normalizedArchives: ArchiveCycle[] = Array.isArray(shopDataObj.archives)
    ? (shopDataObj.archives as ArchiveCycle[]).map(archive => ({
        ...archive,
        id: archive.id || generateId(),
        shopId,
      }))
    : []

  const normalizedSuppliers: Supplier[] = Array.isArray(shopDataObj.suppliers)
    ? (shopDataObj.suppliers as Supplier[]).map(supplier => ({
        ...supplier,
        id: supplier.id || generateId(),
        shopId,
        createdAt: supplier.createdAt || now,
        updatedAt: supplier.updatedAt || now,
      }))
    : []

  const normalizedSupplierTxs: SupplierTransaction[] = Array.isArray(shopDataObj.supplierTransactions)
    ? (shopDataObj.supplierTransactions as SupplierTransaction[]).map(tx => ({
        ...tx,
        id: tx.id || generateId(),
        shopId,
        amount: Number(tx.amount) || 0,
        createdAt: tx.createdAt || now,
        updatedAt: tx.updatedAt || now,
      }))
    : []

  const normalizedCashSales: CashSale[] = Array.isArray(shopDataObj.cashSales)
    ? (shopDataObj.cashSales as CashSale[]).map(sale => ({
        ...sale,
        id: sale.id || generateId(),
        shopId,
        items: Array.isArray(sale.items) ? sale.items : [],
        amount: Number(sale.amount) || 0,
        createdAt: sale.createdAt || now,
        updatedAt: sale.updatedAt || now,
      }))
    : []

  const normalizedAuditLogs: AuditLogEntry[] = Array.isArray(shopDataObj.auditLogs)
    ? (shopDataObj.auditLogs as AuditLogEntry[]).map(entry => ({
        ...entry,
        id: entry.id || generateId(),
        shopId,
      }))
    : []

  const shopData: ShopData = {
    shop: restoredShop,
    customers: normalizedCustomers,
    products: normalizedProducts,
    transactions: normalizedTransactions,
    archives: normalizedArchives,
    suppliers: normalizedSuppliers,
    supplierTransactions: normalizedSupplierTxs,
    cashSales: normalizedCashSales,
    auditLogs: normalizedAuditLogs,
  }

  return {
    shopData,
    sourceShopId,
    customersCount: normalizedCustomers.length,
    invoicesCount: normalizedTransactions.filter(tx => tx.type === 'debt').length,
    paymentsCount: normalizedTransactions.filter(tx => tx.type === 'payment').length,
    productsCount: normalizedProducts.length,
  }
}

export const mergeBackupIntoShopData = (current: ShopData, incoming: ShopData): BackupMergeResult => {
  const shopId = current.shop.id
  const now = new Date().toISOString()

  const existingCustomerIds = new Set(current.customers.map(c => c.id))
  const phoneToCustomerId = new Map<string, string>()
  for (const customer of current.customers) {
    const phoneKey = normalizePhoneKey(customer.phone)
    if (phoneKey) phoneToCustomerId.set(phoneKey, customer.id)
  }

  const customerIdRemap = new Map<string, string>()
  const addedCustomersList: Customer[] = []
  let skippedDuplicateCustomers = 0

  for (const candidate of incoming.customers) {
    const phoneKey = normalizePhoneKey(candidate.phone)
    if (existingCustomerIds.has(candidate.id)) {
      customerIdRemap.set(candidate.id, candidate.id)
      skippedDuplicateCustomers += 1
      continue
    }
    if (phoneKey && phoneToCustomerId.has(phoneKey)) {
      customerIdRemap.set(candidate.id, phoneToCustomerId.get(phoneKey)!)
      skippedDuplicateCustomers += 1
      continue
    }
    const cleanCustomer: Customer = { ...candidate, shopId }
    addedCustomersList.push(cleanCustomer)
    existingCustomerIds.add(cleanCustomer.id)
    customerIdRemap.set(candidate.id, cleanCustomer.id)
    if (phoneKey) phoneToCustomerId.set(phoneKey, cleanCustomer.id)
  }

  const existingTxIds = new Set(current.transactions.map(t => t.id))
  const addedTxs: Transaction[] = []
  for (const tx of incoming.transactions) {
    if (existingTxIds.has(tx.id)) continue
    const mappedCustomerId = customerIdRemap.get(tx.customerId) ?? tx.customerId
    addedTxs.push({ ...tx, shopId, customerId: mappedCustomerId })
    existingTxIds.add(tx.id)
  }

  const existingProductIds = new Set(current.products.map(p => p.id))
  const addedProductsList = incoming.products
    .filter(p => !existingProductIds.has(p.id))
    .map(p => ({ ...p, shopId }))

  const existingArchiveIds = new Set(current.archives.map(a => a.id))
  const addedArchives = incoming.archives
    .filter(a => !existingArchiveIds.has(a.id))
    .map(a => ({ ...a, shopId, customerId: customerIdRemap.get(a.customerId) ?? a.customerId }))

  const currentSuppliers = current.suppliers ?? []
  const existingSupplierIds = new Set(currentSuppliers.map(s => s.id))
  const supplierPhoneMap = new Map<string, string>()
  for (const s of currentSuppliers) {
    const phoneKey = normalizePhoneKey(s.phone)
    if (phoneKey) supplierPhoneMap.set(phoneKey, s.id)
  }
  const supplierIdRemap = new Map<string, string>()
  const addedSuppliersList: Supplier[] = []
  for (const s of incoming.suppliers ?? []) {
    const phoneKey = normalizePhoneKey(s.phone)
    if (existingSupplierIds.has(s.id)) {
      supplierIdRemap.set(s.id, s.id)
      continue
    }
    if (phoneKey && supplierPhoneMap.has(phoneKey)) {
      supplierIdRemap.set(s.id, supplierPhoneMap.get(phoneKey)!)
      continue
    }
    addedSuppliersList.push({ ...s, shopId })
    existingSupplierIds.add(s.id)
    supplierIdRemap.set(s.id, s.id)
    if (phoneKey) supplierPhoneMap.set(phoneKey, s.id)
  }

  const currentSupplierTxs = current.supplierTransactions ?? []
  const existingSupplierTxIds = new Set(currentSupplierTxs.map(t => t.id))
  const addedSupplierTxs = (incoming.supplierTransactions ?? [])
    .filter(t => !existingSupplierTxIds.has(t.id))
    .map(t => ({ ...t, shopId, supplierId: supplierIdRemap.get(t.supplierId) ?? t.supplierId }))

  const currentCashSales = current.cashSales ?? []
  const existingCashSaleIds = new Set(currentCashSales.map(s => s.id))
  const addedCashSales = (incoming.cashSales ?? [])
    .filter(s => !existingCashSaleIds.has(s.id))
    .map(s => ({
      ...s,
      shopId,
      customerId: s.customerId ? (customerIdRemap.get(s.customerId) ?? s.customerId) : undefined,
    }))

  const currentLogs = current.auditLogs ?? []
  const existingLogIds = new Set(currentLogs.map(l => l.id))
  const addedLogs = (incoming.auditLogs ?? [])
    .filter(l => !existingLogIds.has(l.id))
    .map(l => ({ ...l, shopId }))

  return {
    merged: {
      shop: { ...current.shop, updatedAt: now },
      customers: [...addedCustomersList, ...current.customers],
      products: [...addedProductsList, ...current.products],
      transactions: [...addedTxs, ...current.transactions],
      archives: [...addedArchives, ...current.archives],
      suppliers: [...addedSuppliersList, ...currentSuppliers],
      supplierTransactions: [...addedSupplierTxs, ...currentSupplierTxs],
      cashSales: [...addedCashSales, ...currentCashSales],
      auditLogs: [...addedLogs, ...currentLogs],
    },
    addedCustomers: addedCustomersList.length,
    skippedDuplicateCustomers,
    addedTransactions: addedTxs.length,
    addedProducts: addedProductsList.length,
    addedSuppliers: addedSuppliersList.length,
  }
}
