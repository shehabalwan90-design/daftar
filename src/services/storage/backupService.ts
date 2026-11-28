import type { ShopData } from '../../types/ledger.types'

export interface DaftarBackupFile {
  app: 'daftar'
  version: number
  exportedAt: string
  shopData: ShopData
}

export const buildBackupPayload = (data: ShopData): DaftarBackupFile => ({
  app: 'daftar',
  version: 3,
  exportedAt: new Date().toISOString(),
  shopData: data,
})

export const triggerBackupDownload = (data: ShopData): string => {
  const payload = buildBackupPayload(data)
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const dateStamp = new Date().toISOString().slice(0, 10)
  const fileName = `daftar-backup-${dateStamp}.json`
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return fileName
}

export const parseBackupFile = (rawText: string, targetShop: ShopData['shop']): ShopData => {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    throw new Error('ملف النسخة الاحتياطية غير صالح (ليس ملف JSON صحيحاً).')
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('تنسيق ملف النسخة الاحتياطية غير مدعوم.')
  }

  const candidate = 'shopData' in parsed && typeof (parsed as { shopData?: unknown }).shopData === 'object'
    ? (parsed as { shopData: Partial<ShopData> }).shopData
    : (parsed as Partial<ShopData>)

  if (!Array.isArray(candidate.customers) || !Array.isArray(candidate.transactions)) {
    throw new Error('الملف لا يحتوي على بيانات زبائن وديون صالحة.')
  }

  const now = new Date().toISOString()
  const shopId = targetShop.id
  const sourceShop = candidate.shop

  const restoredShop: ShopData['shop'] = {
    ...targetShop,
    name: sourceShop?.name?.trim() || targetShop.name,
    ownerName: sourceShop?.ownerName?.trim() || targetShop.ownerName,
    phone: sourceShop?.phone ?? targetShop.phone,
    type: sourceShop?.type ?? targetShop.type,
    customType: sourceShop?.customType ?? targetShop.customType,
    currency: sourceShop?.currency ?? targetShop.currency ?? 'YER',
    updatedAt: now,
  }

  return {
    shop: restoredShop,
    customers: candidate.customers.map(customer => ({
      ...customer,
      shopId,
    })),
    products: Array.isArray(candidate.products)
      ? candidate.products.map(product => ({ ...product, shopId }))
      : [],
    transactions: candidate.transactions.map(tx => ({
      ...tx,
      shopId,
      items: Array.isArray(tx.items) ? tx.items : [],
      amount: Number(tx.amount) || 0,
    })),
    archives: Array.isArray(candidate.archives)
      ? candidate.archives.map(archive => ({ ...archive, shopId }))
      : [],
    suppliers: Array.isArray(candidate.suppliers)
      ? candidate.suppliers.map(supplier => ({ ...supplier, shopId }))
      : [],
    supplierTransactions: Array.isArray(candidate.supplierTransactions)
      ? candidate.supplierTransactions.map(tx => ({ ...tx, shopId, amount: Number(tx.amount) || 0 }))
      : [],
    cashSales: Array.isArray(candidate.cashSales)
      ? candidate.cashSales.map(sale => ({ ...sale, shopId, items: Array.isArray(sale.items) ? sale.items : [], amount: Number(sale.amount) || 0 }))
      : [],
  }
}
