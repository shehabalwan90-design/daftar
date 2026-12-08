import { localStorageRepo, type SyncTableName } from './localStorageRepo'
import { supabase } from './supabaseClient'
import type {
  ArchiveCycle,
  AuditLogEntry,
  CashSale,
  Customer,
  Product,
  Shop,
  Supplier,
  SupplierTransaction,
  Transaction,
} from '../../types/ledger.types'

type CloudTableName =
  | 'shops'
  | 'customers'
  | 'products'
  | 'transactions'
  | 'archives'
  | 'suppliers'
  | 'supplier_transactions'
  | 'cash_sales'
  | 'audit_logs'

const localToCloudTable: Record<SyncTableName, CloudTableName> = {
  shops: 'shops',
  customers: 'customers',
  products: 'products',
  transactions: 'transactions',
  archives: 'archives',
  suppliers: 'suppliers',
  supplierTransactions: 'supplier_transactions',
  cashSales: 'cash_sales',
  auditLogs: 'audit_logs',
}

const syncOrder: SyncTableName[] = [
  'shops',
  'customers',
  'products',
  'suppliers',
  'transactions',
  'supplierTransactions',
  'cashSales',
  'archives',
  'auditLogs',
]

type AnyRecord =
  | Shop
  | Customer
  | Product
  | Transaction
  | ArchiveCycle
  | Supplier
  | SupplierTransaction
  | CashSale
  | AuditLogEntry

const toCloudRow = (table: SyncTableName, record: AnyRecord, userId: string): Record<string, unknown> => {
  if (table === 'shops') {
    const shop = record as Shop
    return {
      id: shop.id,
      owner_id: userId,
      name: shop.name,
      owner_name: shop.ownerName,
      phone: shop.phone,
      email: shop.email ?? null,
      type: shop.type,
      custom_type: shop.customType ?? null,
      currency: shop.currency ?? 'YER',
      drive_folder_id: shop.driveFolderId ?? null,
      drive_folder_name: shop.driveFolderName ?? null,
      created_at: shop.createdAt,
      updated_at: shop.updatedAt,
    }
  }
  if (table === 'customers') {
    const customer = record as Customer
    return {
      id: customer.id,
      shop_id: customer.shopId,
      name: customer.name,
      phone: customer.phone,
      credit_limit: customer.creditLimit,
      cycle: customer.cycle,
      opening_balance: customer.openingBalance,
      cycle_started_at: customer.cycleStartedAt ?? null,
      blocked: Boolean(customer.blocked),
      blocked_at: customer.blockedAt ?? null,
      created_at: customer.createdAt,
      updated_at: customer.updatedAt,
    }
  }
  if (table === 'products') {
    const product = record as Product
    return {
      id: product.id,
      shop_id: product.shopId,
      name: product.name,
      category: product.category,
      price: product.price,
      cost_price: product.costPrice ?? null,
      unit: product.unit,
      stock: product.stock ?? null,
      expiry_date: product.expiryDate ?? null,
      barcode: product.barcode ?? null,
      active: product.active,
      updated_at: product.updatedAt,
    }
  }
  if (table === 'transactions') {
    const tx = record as Transaction
    return {
      id: tx.id,
      shop_id: tx.shopId,
      customer_id: tx.customerId,
      invoice_id: tx.invoiceId ?? null,
      type: tx.type,
      items: tx.items,
      amount: tx.amount,
      discount_amount: tx.discountAmount ?? 0,
      payment_kind: tx.paymentKind ?? null,
      note: tx.note ?? null,
      created_at: tx.createdAt,
      updated_at: tx.updatedAt,
    }
  }
  if (table === 'archives') {
    const archive = record as ArchiveCycle
    return {
      id: archive.id,
      shop_id: archive.shopId,
      customer_id: archive.customerId,
      from_at: archive.from,
      to_at: archive.to,
      debt: archive.debt,
      paid: archive.paid,
      remaining: archive.remaining,
      closed_at: archive.closedAt,
      updated_at: archive.closedAt,
    }
  }
  if (table === 'suppliers') {
    const supplier = record as Supplier
    return {
      id: supplier.id,
      shop_id: supplier.shopId,
      name: supplier.name,
      phone: supplier.phone ?? null,
      created_at: supplier.createdAt,
      updated_at: supplier.updatedAt,
    }
  }
  if (table === 'supplierTransactions') {
    const stx = record as SupplierTransaction
    return {
      id: stx.id,
      shop_id: stx.shopId,
      supplier_id: stx.supplierId,
      type: stx.type,
      amount: stx.amount,
      items: stx.items ?? [],
      items_description: stx.itemsDescription ?? null,
      note: stx.note ?? null,
      created_at: stx.createdAt,
      updated_at: stx.updatedAt,
    }
  }
  if (table === 'cashSales') {
    const sale = record as CashSale
    return {
      id: sale.id,
      shop_id: sale.shopId,
      customer_id: sale.customerId ?? null,
      customer_name: sale.customerName ?? null,
      items: sale.items,
      amount: sale.amount,
      note: sale.note ?? null,
      created_at: sale.createdAt,
      updated_at: sale.updatedAt,
    }
  }
  const audit = record as AuditLogEntry
  return {
    id: audit.id,
    shop_id: audit.shopId,
    entity_type: audit.entityType,
    entity_id: audit.entityId,
    action: audit.action,
    summary: audit.summary,
    changes: audit.changes,
    created_at: audit.createdAt,
    updated_at: audit.createdAt,
  }
}

const fromCloudRow = (table: SyncTableName, row: Record<string, unknown>): AnyRecord => {
  if (table === 'shops') {
    return {
      id: row.id as string,
      ownerId: row.owner_id as string,
      name: row.name as string,
      ownerName: row.owner_name as string,
      phone: row.phone as string,
      email: typeof row.email === 'string' ? row.email : undefined,
      type: row.type as Shop['type'],
      customType: typeof row.custom_type === 'string' ? row.custom_type : undefined,
      currency: (typeof row.currency === 'string' ? row.currency : 'YER') as Shop['currency'],
      driveFolderId: typeof row.drive_folder_id === 'string' ? row.drive_folder_id : undefined,
      driveFolderName: typeof row.drive_folder_name === 'string' ? row.drive_folder_name : undefined,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    }
  }
  if (table === 'customers') {
    return {
      id: row.id as string,
      shopId: row.shop_id as string,
      name: row.name as string,
      phone: row.phone as string,
      creditLimit: Number(row.credit_limit) || 0,
      cycle: row.cycle as Customer['cycle'],
      openingBalance: Number(row.opening_balance) || 0,
      cycleStartedAt: typeof row.cycle_started_at === 'string' ? row.cycle_started_at : undefined,
      blocked: Boolean(row.blocked),
      blockedAt: typeof row.blocked_at === 'string' ? row.blocked_at : undefined,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    }
  }
  if (table === 'products') {
    return {
      id: row.id as string,
      shopId: row.shop_id as string,
      name: row.name as string,
      category: row.category as string,
      price: Number(row.price) || 0,
      costPrice: row.cost_price !== null && row.cost_price !== undefined ? Number(row.cost_price) : undefined,
      unit: row.unit as string,
      stock: row.stock !== null && row.stock !== undefined ? Number(row.stock) : undefined,
      expiryDate: typeof row.expiry_date === 'string' ? row.expiry_date : undefined,
      barcode: typeof row.barcode === 'string' ? row.barcode : undefined,
      active: Boolean(row.active),
      updatedAt: row.updated_at as string,
    }
  }
  if (table === 'transactions') {
    return {
      id: row.id as string,
      shopId: row.shop_id as string,
      customerId: row.customer_id as string,
      invoiceId: typeof row.invoice_id === 'string' ? row.invoice_id : undefined,
      type: row.type as Transaction['type'],
      items: Array.isArray(row.items) ? (row.items as Transaction['items']) : [],
      amount: Number(row.amount) || 0,
      discountAmount: row.discount_amount !== null && row.discount_amount !== undefined ? Number(row.discount_amount) : undefined,
      paymentKind: row.payment_kind === 'discount' || row.payment_kind === 'payment' ? row.payment_kind : undefined,
      note: typeof row.note === 'string' ? row.note : undefined,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    }
  }
  if (table === 'archives') {
    return {
      id: row.id as string,
      shopId: row.shop_id as string,
      customerId: row.customer_id as string,
      from: row.from_at as string,
      to: row.to_at as string,
      debt: Number(row.debt) || 0,
      paid: Number(row.paid) || 0,
      remaining: Number(row.remaining) || 0,
      closedAt: row.closed_at as string,
    }
  }
  if (table === 'suppliers') {
    return {
      id: row.id as string,
      shopId: row.shop_id as string,
      name: row.name as string,
      phone: typeof row.phone === 'string' ? row.phone : undefined,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    }
  }
  if (table === 'supplierTransactions') {
    return {
      id: row.id as string,
      shopId: row.shop_id as string,
      supplierId: row.supplier_id as string,
      type: row.type as SupplierTransaction['type'],
      amount: Number(row.amount) || 0,
      items: Array.isArray(row.items) ? (row.items as SupplierTransaction['items']) : undefined,
      itemsDescription: typeof row.items_description === 'string' ? row.items_description : undefined,
      note: typeof row.note === 'string' ? row.note : undefined,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    }
  }
  if (table === 'cashSales') {
    return {
      id: row.id as string,
      shopId: row.shop_id as string,
      customerId: typeof row.customer_id === 'string' ? row.customer_id : undefined,
      customerName: typeof row.customer_name === 'string' ? row.customer_name : undefined,
      items: Array.isArray(row.items) ? (row.items as CashSale['items']) : [],
      amount: Number(row.amount) || 0,
      note: typeof row.note === 'string' ? row.note : undefined,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    }
  }
  return {
    id: row.id as string,
    shopId: row.shop_id as string,
    entityType: row.entity_type as AuditLogEntry['entityType'],
    entityId: row.entity_id as string,
    action: row.action as AuditLogEntry['action'],
    summary: row.summary as string,
    changes: Array.isArray(row.changes) ? (row.changes as AuditLogEntry['changes']) : [],
    createdAt: row.created_at as string,
  }
}

export const syncShopData = async (shopId: string): Promise<boolean> => {
  if (!supabase || !navigator.onLine) return false
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
  if (sessionError) throw sessionError
  const userId = sessionData.session?.user.id
  if (!userId) return false

  // 1. Push pending upserts in dependency order
  const queued = await localStorageRepo.getPendingChanges(shopId)
  const rank = Object.fromEntries(syncOrder.map((name, idx) => [name, idx])) as Record<SyncTableName, number>
  for (const change of queued.sort((a, b) => rank[a.table] - rank[b.table])) {
    const record = await localStorageRepo.getRecord(change.table, change.recordId)
    if (!record) {
      await localStorageRepo.acknowledgeChange(change.id)
      continue
    }
    const cloudTable = localToCloudTable[change.table]
    const payload = toCloudRow(change.table, record, userId)
    const { error } = await supabase.from(cloudTable).upsert(payload as never, { onConflict: 'id' })
    if (error) throw error
    await localStorageRepo.acknowledgeChange(change.id)
  }

  // 2. Push pending deletions
  const deleted = await localStorageRepo.getDeletedRecords(shopId)
  for (const item of deleted) {
    const cloudTable = localToCloudTable[item.table]
    const { error } = await supabase.from(cloudTable).delete().eq('id', item.recordId).eq('shop_id', shopId)
    if (error) throw error
    await localStorageRepo.acknowledgeDelete(item.id)
  }

  // 3. Pull remote updates strictly filtered by shop_id
  for (const table of syncOrder) {
    const cloudTable = localToCloudTable[table]
    const query = table === 'shops'
      ? supabase.from(cloudTable).select('*').eq('id', shopId).eq('owner_id', userId)
      : supabase.from(cloudTable).select('*').eq('shop_id', shopId)
    const { data, error } = await query
    if (error) throw error
    for (const row of data ?? []) {
      await localStorageRepo.mergeCloudRecord(table, fromCloudRow(table, row as Record<string, unknown>))
    }
  }
  return true
}

export const pullOwnerData = async (): Promise<Shop[]> => {
  if (!supabase || !navigator.onLine) return []
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
  if (sessionError) throw sessionError
  const userId = sessionData.session?.user.id
  if (!userId) return []

  const { data: shops, error: shopsError } = await supabase.from('shops').select('*').eq('owner_id', userId)
  if (shopsError) throw shopsError
  const ownerShops: Shop[] = []

  for (const shopRow of shops ?? []) {
    const shop = fromCloudRow('shops', shopRow as Record<string, unknown>) as Shop
    ownerShops.push(shop)
    await localStorageRepo.mergeCloudRecord('shops', shop)

    for (const table of syncOrder.filter(name => name !== 'shops')) {
      const cloudTable = localToCloudTable[table]
      const { data, error } = await supabase.from(cloudTable).select('*').eq('shop_id', shop.id)
      if (error) throw error
      for (const row of data ?? []) {
        await localStorageRepo.mergeCloudRecord(table, fromCloudRow(table, row as Record<string, unknown>))
      }
    }
  }
  return ownerShops
}
