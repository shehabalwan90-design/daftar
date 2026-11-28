import Dexie, { type Table } from 'dexie'
import { demoShopData } from '../../constants/demoData'
import type {
  ArchiveCycle,
  CashSale,
  Customer,
  Product,
  Shop,
  ShopData,
  Supplier,
  SupplierTransaction,
  Transaction,
} from '../../types/ledger.types'

interface PendingChange {
  id: string
  shopId: string
  table: 'shops' | 'customers' | 'products' | 'transactions' | 'archives'
  recordId: string
  updatedAt: string
}

class DaftarDatabase extends Dexie {
  shops!: Table<Shop, string>
  customers!: Table<Customer, string>
  products!: Table<Product, string>
  transactions!: Table<Transaction, string>
  archives!: Table<ArchiveCycle, string>
  pendingChanges!: Table<PendingChange, string>
  suppliers!: Table<Supplier, string>
  supplierTransactions!: Table<SupplierTransaction, string>
  cashSales!: Table<CashSale, string>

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
  }
}

const db = new DaftarDatabase()
const syncTables = { shops: db.shops, customers: db.customers, products: db.products, transactions: db.transactions, archives: db.archives }

export const localStorageRepo = {
  async initialize(): Promise<Shop[]> {
    if (await db.shops.count() === 0) {
      await db.transaction('rw', db.shops, db.customers, db.products, db.transactions, db.archives, async () => {
        await db.shops.put(demoShopData.shop)
        await db.customers.bulkPut(demoShopData.customers)
        await db.products.bulkPut(demoShopData.products)
        await db.transactions.bulkPut(demoShopData.transactions)
        await db.archives.bulkPut(demoShopData.archives)
      })
    }
    return db.shops.orderBy('createdAt').toArray()
  },

  async getShopData(shopId: string): Promise<ShopData | undefined> {
    const shop = await db.shops.get(shopId)
    if (!shop) return undefined
    const [customers, products, transactions, archives, suppliers, supplierTransactions, cashSales] = await Promise.all([
      db.customers.where('shopId').equals(shopId).toArray(),
      db.products.where('shopId').equals(shopId).toArray(),
      db.transactions.where('shopId').equals(shopId).toArray(),
      db.archives.where('shopId').equals(shopId).toArray(),
      db.suppliers.where('shopId').equals(shopId).toArray(),
      db.supplierTransactions.where('shopId').equals(shopId).toArray(),
      db.cashSales.where('shopId').equals(shopId).toArray(),
    ])
    return { shop, customers, products, transactions, archives, suppliers, supplierTransactions, cashSales }
  },

  async saveShopData(data: ShopData): Promise<void> {
    const shopId = data.shop.id
    const records: Array<{ table: PendingChange['table']; record: Shop | Customer | Product | Transaction | ArchiveCycle }> = [
      { table: 'shops', record: data.shop },
      ...data.customers.map(record => ({ table: 'customers' as const, record })),
      ...data.products.map(record => ({ table: 'products' as const, record })),
      ...data.transactions.map(record => ({ table: 'transactions' as const, record })),
      ...data.archives.map(record => ({ table: 'archives' as const, record })),
    ]
    await db.transaction('rw', [db.shops, db.customers, db.products, db.transactions, db.archives, db.pendingChanges, db.suppliers, db.supplierTransactions, db.cashSales], async () => {
      for (const { table, record } of records) {
        const existing = await syncTables[table].get(record.id)
        if (existing && JSON.stringify(existing) === JSON.stringify(record)) continue
        await syncTables[table].put(record as never)
        const updatedAt = 'updatedAt' in record ? record.updatedAt : record.closedAt
        await db.pendingChanges.put({ id: `${table}:${record.id}`, shopId, table, recordId: record.id, updatedAt })
      }
      // Remove transactions deleted locally for this shop (e.g., AI delete last transaction)
      const activeTxIds = new Set(data.transactions.map(tx => tx.id))
      const storedTxs = await db.transactions.where('shopId').equals(shopId).toArray()
      for (const stored of storedTxs) {
        if (!activeTxIds.has(stored.id)) {
          await db.transactions.delete(stored.id)
        }
      }

      if (data.suppliers) {
        await db.suppliers.where('shopId').equals(shopId).delete()
        if (data.suppliers.length) await db.suppliers.bulkPut(data.suppliers)
      }
      if (data.supplierTransactions) {
        await db.supplierTransactions.where('shopId').equals(shopId).delete()
        if (data.supplierTransactions.length) await db.supplierTransactions.bulkPut(data.supplierTransactions)
      }
      if (data.cashSales) {
        await db.cashSales.where('shopId').equals(shopId).delete()
        if (data.cashSales.length) await db.cashSales.bulkPut(data.cashSales)
      }
    })
  },

  async replaceShopData(data: ShopData): Promise<void> {
    const shopId = data.shop.id
    await db.transaction('rw', [db.shops, db.customers, db.products, db.transactions, db.archives, db.pendingChanges, db.suppliers, db.supplierTransactions, db.cashSales], async () => {
      await db.customers.where('shopId').equals(shopId).delete()
      await db.products.where('shopId').equals(shopId).delete()
      await db.transactions.where('shopId').equals(shopId).delete()
      await db.archives.where('shopId').equals(shopId).delete()
      await db.suppliers.where('shopId').equals(shopId).delete()
      await db.supplierTransactions.where('shopId').equals(shopId).delete()
      await db.cashSales.where('shopId').equals(shopId).delete()
      await db.shops.put(data.shop)
      if (data.customers.length) await db.customers.bulkPut(data.customers)
      if (data.products.length) await db.products.bulkPut(data.products)
      if (data.transactions.length) await db.transactions.bulkPut(data.transactions)
      if (data.archives.length) await db.archives.bulkPut(data.archives)
      if (data.suppliers?.length) await db.suppliers.bulkPut(data.suppliers)
      if (data.supplierTransactions?.length) await db.supplierTransactions.bulkPut(data.supplierTransactions)
      if (data.cashSales?.length) await db.cashSales.bulkPut(data.cashSales)
    })
  },

  async createShop(shop: Shop): Promise<void> {
    await db.shops.put(shop)
    await db.pendingChanges.put({ id: `shops:${shop.id}`, shopId: shop.id, table: 'shops', recordId: shop.id, updatedAt: shop.updatedAt })
  },

  async getPendingChanges(): Promise<PendingChange[]> {
    return db.pendingChanges.toArray()
  },

  async getRecord(table: PendingChange['table'], id: string): Promise<Shop | Customer | Product | Transaction | ArchiveCycle | undefined> {
    return syncTables[table].get(id)
  },

  async acknowledgeChange(id: string): Promise<void> {
    await db.pendingChanges.delete(id)
  },

  async mergeCloudRecord(table: PendingChange['table'], record: Shop | Customer | Product | Transaction | ArchiveCycle): Promise<void> {
    const local = await syncTables[table].get(record.id)
    const localTime = local && ('updatedAt' in local ? local.updatedAt : local.closedAt)
    const remoteTime = 'updatedAt' in record ? record.updatedAt : record.closedAt
    if (!localTime || remoteTime > localTime) {
      if (table === 'shops' && local && 'currency' in local && !('currency' in record && record.currency)) {
        await db.shops.put({ ...(record as Shop), currency: (local as Shop).currency })
        return
      }
      await syncTables[table].put(record as never)
    }
  },
}
