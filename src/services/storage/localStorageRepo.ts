import Dexie, { type Table } from 'dexie'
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
  UserAccount,
} from '../../types/ledger.types'

export type SyncTableName =
  | 'shops'
  | 'customers'
  | 'products'
  | 'transactions'
  | 'archives'
  | 'suppliers'
  | 'supplierTransactions'
  | 'cashSales'
  | 'auditLogs'

export interface PendingChange {
  id: string
  shopId: string
  table: SyncTableName
  recordId: string
  updatedAt: string
}

export interface DeletedRecord {
  id: string
  shopId: string
  table: Exclude<SyncTableName, 'shops'>
  recordId: string
  deletedAt: string
}

type SyncRecord =
  | Shop
  | Customer
  | Product
  | Transaction
  | ArchiveCycle
  | Supplier
  | SupplierTransaction
  | CashSale
  | AuditLogEntry

class DaftarDatabase extends Dexie {
  accounts!: Table<UserAccount, string>
  shops!: Table<Shop, string>
  customers!: Table<Customer, string>
  products!: Table<Product, string>
  transactions!: Table<Transaction, string>
  archives!: Table<ArchiveCycle, string>
  pendingChanges!: Table<PendingChange, string>
  deletedRecords!: Table<DeletedRecord, string>
  suppliers!: Table<Supplier, string>
  supplierTransactions!: Table<SupplierTransaction, string>
  cashSales!: Table<CashSale, string>
  auditLogs!: Table<AuditLogEntry, string>

  constructor() {
    super('daftar-v2-offline-ledger')
    this.version(2).stores({
      shops: 'id, phone, createdAt, updatedAt',
      customers: 'id, shopId, name, phone, updatedAt',
      products: 'id, shopId, name, category, active, updatedAt',
      transactions: 'id, shopId, customerId, createdAt, updatedAt',
      archives: 'id, shopId, customerId, closedAt',
      pendingChanges: 'id, shopId, table, recordId, updatedAt',
    })
    this.version(3).stores({
      shops: 'id, phone, createdAt, updatedAt',
      customers: 'id, shopId, name, phone, updatedAt',
      products: 'id, shopId, name, category, active, updatedAt',
      transactions: 'id, shopId, customerId, createdAt, updatedAt',
      archives: 'id, shopId, customerId, closedAt',
      pendingChanges: 'id, shopId, table, recordId, updatedAt',
      suppliers: 'id, shopId, name, updatedAt',
      supplierTransactions: 'id, shopId, supplierId, createdAt, updatedAt',
      cashSales: 'id, shopId, createdAt, updatedAt',
    })
    this.version(4).stores({
      accounts: 'id, authProvider, phone, email, googleSub, supabaseUserId, updatedAt',
      shops: 'id, ownerId, phone, createdAt, updatedAt',
      customers: 'id, shopId, name, phone, updatedAt',
      products: 'id, shopId, name, category, active, updatedAt',
      transactions: 'id, shopId, customerId, createdAt, updatedAt',
      archives: 'id, shopId, customerId, closedAt',
      pendingChanges: 'id, shopId, table, recordId, updatedAt',
      deletedRecords: 'id, shopId, table, recordId, deletedAt',
      suppliers: 'id, shopId, name, updatedAt',
      supplierTransactions: 'id, shopId, supplierId, createdAt, updatedAt',
      cashSales: 'id, shopId, createdAt, updatedAt',
      auditLogs: 'id, shopId, entityType, entityId, createdAt',
    })
  }
}

const db = new DaftarDatabase()

const syncTables: Record<SyncTableName, Table<SyncRecord, string>> = {
  shops: db.shops as unknown as Table<SyncRecord, string>,
  customers: db.customers as unknown as Table<SyncRecord, string>,
  products: db.products as unknown as Table<SyncRecord, string>,
  transactions: db.transactions as unknown as Table<SyncRecord, string>,
  archives: db.archives as unknown as Table<SyncRecord, string>,
  suppliers: db.suppliers as unknown as Table<SyncRecord, string>,
  supplierTransactions: db.supplierTransactions as unknown as Table<SyncRecord, string>,
  cashSales: db.cashSales as unknown as Table<SyncRecord, string>,
  auditLogs: db.auditLogs as unknown as Table<SyncRecord, string>,
}

const recordTimestamp = (record: SyncRecord): string => {
  if ('updatedAt' in record && record.updatedAt) return record.updatedAt
  if ('closedAt' in record && record.closedAt) return record.closedAt
  if ('createdAt' in record && record.createdAt) return record.createdAt
  return new Date().toISOString()
}

const allStores = [
  db.shops,
  db.customers,
  db.products,
  db.transactions,
  db.archives,
  db.pendingChanges,
  db.deletedRecords,
  db.suppliers,
  db.supplierTransactions,
  db.cashSales,
  db.auditLogs,
]

export const localStorageRepo = {
  async listShopsForOwner(ownerId: string): Promise<Shop[]> {
    if (!ownerId) return []
    const shops = await db.shops.where('ownerId').equals(ownerId).toArray()
    return shops.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  },

  async saveAccount(account: UserAccount): Promise<void> {
    await db.accounts.put(account)
  },

  async getAccountById(id: string): Promise<UserAccount | undefined> {
    return db.accounts.get(id)
  },

  async getAccountByPhone(phone: string): Promise<UserAccount | undefined> {
    const clean = phone.trim()
    if (!clean) return undefined
    return db.accounts.where('phone').equals(clean).first()
  },

  async getAccountByGoogleSub(googleSub: string): Promise<UserAccount | undefined> {
    if (!googleSub) return undefined
    return db.accounts.where('googleSub').equals(googleSub).first()
  },

  async getAccountByEmail(email: string): Promise<UserAccount | undefined> {
    const clean = email.trim().toLowerCase()
    if (!clean) return undefined
    return db.accounts.where('email').equals(clean).first()
  },

  async getAccountBySupabaseId(supabaseUserId: string): Promise<UserAccount | undefined> {
    if (!supabaseUserId) return undefined
    return db.accounts.where('supabaseUserId').equals(supabaseUserId).first()
  },

  async getShopData(shopId: string, expectedOwnerId?: string): Promise<ShopData | undefined> {
    const shop = await db.shops.get(shopId)
    if (!shop) return undefined
    if (expectedOwnerId !== undefined && shop.ownerId !== expectedOwnerId) return undefined

    const [
      customers,
      products,
      transactions,
      archives,
      suppliers,
      supplierTransactions,
      cashSales,
      auditLogs,
    ] = await Promise.all([
      db.customers.where('shopId').equals(shopId).toArray(),
      db.products.where('shopId').equals(shopId).toArray(),
      db.transactions.where('shopId').equals(shopId).toArray(),
      db.archives.where('shopId').equals(shopId).toArray(),
      db.suppliers.where('shopId').equals(shopId).toArray(),
      db.supplierTransactions.where('shopId').equals(shopId).toArray(),
      db.cashSales.where('shopId').equals(shopId).toArray(),
      db.auditLogs.where('shopId').equals(shopId).toArray(),
    ])

    return {
      shop,
      customers,
      products,
      transactions,
      archives,
      suppliers,
      supplierTransactions,
      cashSales,
      auditLogs: auditLogs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    }
  },

  async saveShopData(data: ShopData): Promise<void> {
    const shopId = data.shop.id
    const now = new Date().toISOString()

    const collections: Array<{ table: Exclude<SyncTableName, 'shops'>; list: SyncRecord[] }> = [
      { table: 'customers', list: data.customers.map(item => ({ ...item, shopId })) },
      { table: 'products', list: data.products.map(item => ({ ...item, shopId })) },
      { table: 'transactions', list: data.transactions.map(item => ({ ...item, shopId })) },
      { table: 'archives', list: data.archives.map(item => ({ ...item, shopId })) },
      { table: 'suppliers', list: (data.suppliers ?? []).map(item => ({ ...item, shopId })) },
      { table: 'supplierTransactions', list: (data.supplierTransactions ?? []).map(item => ({ ...item, shopId })) },
      { table: 'cashSales', list: (data.cashSales ?? []).map(item => ({ ...item, shopId })) },
      { table: 'auditLogs', list: (data.auditLogs ?? []).map(item => ({ ...item, shopId })) },
    ]

    await db.transaction('rw', allStores, async () => {
      // Save shop
      const existingShop = await db.shops.get(shopId)
      if (!existingShop || JSON.stringify(existingShop) !== JSON.stringify(data.shop)) {
        await db.shops.put(data.shop)
        await db.pendingChanges.put({
          id: `shops:${shopId}`,
          shopId,
          table: 'shops',
          recordId: shopId,
          updatedAt: data.shop.updatedAt,
        })
      }

      for (const { table, list } of collections) {
        const activeIds = new Set(list.map(item => item.id))
        const store = syncTables[table]

        for (const record of list) {
          const existing = await store.get(record.id)
          if (existing && JSON.stringify(existing) === JSON.stringify(record)) continue
          await store.put(record)
          await db.pendingChanges.put({
            id: `${table}:${record.id}`,
            shopId,
            table,
            recordId: record.id,
            updatedAt: recordTimestamp(record),
          })
          await db.deletedRecords.delete(`${table}:${record.id}`)
        }

        const storedForShop = await store.where('shopId').equals(shopId).toArray()
        for (const stored of storedForShop) {
          if (!activeIds.has(stored.id)) {
            await store.delete(stored.id)
            await db.pendingChanges.delete(`${table}:${stored.id}`)
            await db.deletedRecords.put({
              id: `${table}:${stored.id}`,
              shopId,
              table,
              recordId: stored.id,
              deletedAt: now,
            })
          }
        }
      }
    })
  },

  async replaceShopData(data: ShopData): Promise<void> {
    const shopId = data.shop.id
    const now = new Date().toISOString()

    await db.transaction('rw', allStores, async () => {
      const childTables: Array<{ table: Exclude<SyncTableName, 'shops'>; list: SyncRecord[] }> = [
        { table: 'customers', list: data.customers.map(item => ({ ...item, shopId })) },
        { table: 'products', list: data.products.map(item => ({ ...item, shopId })) },
        { table: 'transactions', list: data.transactions.map(item => ({ ...item, shopId })) },
        { table: 'archives', list: data.archives.map(item => ({ ...item, shopId })) },
        { table: 'suppliers', list: (data.suppliers ?? []).map(item => ({ ...item, shopId })) },
        { table: 'supplierTransactions', list: (data.supplierTransactions ?? []).map(item => ({ ...item, shopId })) },
        { table: 'cashSales', list: (data.cashSales ?? []).map(item => ({ ...item, shopId })) },
        { table: 'auditLogs', list: (data.auditLogs ?? []).map(item => ({ ...item, shopId })) },
      ]

      await db.shops.put(data.shop)
      await db.pendingChanges.put({
        id: `shops:${shopId}`,
        shopId,
        table: 'shops',
        recordId: shopId,
        updatedAt: data.shop.updatedAt,
      })

      for (const { table, list } of childTables) {
        const store = syncTables[table]
        const oldRows = await store.where('shopId').equals(shopId).toArray()
        const newIds = new Set(list.map(item => item.id))
        for (const oldRow of oldRows) {
          if (!newIds.has(oldRow.id)) {
            await db.deletedRecords.put({
              id: `${table}:${oldRow.id}`,
              shopId,
              table,
              recordId: oldRow.id,
              deletedAt: now,
            })
          }
        }
        await store.where('shopId').equals(shopId).delete()
        if (list.length) {
          await store.bulkPut(list)
          for (const item of list) {
            await db.pendingChanges.put({
              id: `${table}:${item.id}`,
              shopId,
              table,
              recordId: item.id,
              updatedAt: recordTimestamp(item),
            })
            await db.deletedRecords.delete(`${table}:${item.id}`)
          }
        }
      }
    })
  },

  async createShop(shop: Shop): Promise<void> {
    await db.shops.put(shop)
    await db.pendingChanges.put({
      id: `shops:${shop.id}`,
      shopId: shop.id,
      table: 'shops',
      recordId: shop.id,
      updatedAt: shop.updatedAt,
    })
  },

  async getPendingChanges(shopId?: string): Promise<PendingChange[]> {
    if (shopId) return db.pendingChanges.where('shopId').equals(shopId).toArray()
    return db.pendingChanges.toArray()
  },

  async getDeletedRecords(shopId?: string): Promise<DeletedRecord[]> {
    if (shopId) return db.deletedRecords.where('shopId').equals(shopId).toArray()
    return db.deletedRecords.toArray()
  },

  async getRecord(table: SyncTableName, id: string): Promise<SyncRecord | undefined> {
    return syncTables[table].get(id)
  },

  async acknowledgeChange(id: string): Promise<void> {
    await db.pendingChanges.delete(id)
  },

  async acknowledgeDelete(id: string): Promise<void> {
    await db.deletedRecords.delete(id)
  },

  async mergeCloudRecord(table: SyncTableName, record: SyncRecord): Promise<void> {
    const local = await syncTables[table].get(record.id)
    const localTime = local ? recordTimestamp(local) : undefined
    const remoteTime = recordTimestamp(record)
    if (!localTime || remoteTime > localTime) {
      if (table === 'shops' && local && 'currency' in local) {
        const localShop = local as Shop
        const remoteShop = record as Shop
        await db.shops.put({
          ...remoteShop,
          currency: remoteShop.currency ?? localShop.currency,
          driveFolderId: remoteShop.driveFolderId ?? localShop.driveFolderId,
          driveFolderName: remoteShop.driveFolderName ?? localShop.driveFolderName,
        })
        return
      }
      await syncTables[table].put(record)
    }
  },
}
