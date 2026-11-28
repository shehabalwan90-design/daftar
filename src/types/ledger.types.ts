export type ShopType = 'grocery' | 'pharmacy' | 'hospital' | 'cafeteria' | 'clothing' | 'mobile' | 'building' | 'produce' | 'other'
export type CycleFrequency = 'weekly' | 'monthly'
export type TransactionType = 'debt' | 'payment'
export type CurrencyCode = 'YER' | 'SAR' | 'USD'
export type DebtorRatingColor = 'green' | 'yellow' | 'red'
export type DateFilterMode = 'all' | 'today' | 'week' | 'month' | 'custom'
export type AppTab = 'home' | 'customers' | 'products' | 'suppliers' | 'blocked' | 'report' | 'collections' | 'portal' | 'settings'

export interface Shop {
  id: string
  name: string
  ownerName: string
  phone: string
  type: ShopType
  customType?: string
  currency?: CurrencyCode
  ownerId?: string
  createdAt: string
  updatedAt: string
}

export interface Customer {
  id: string
  shopId: string
  name: string
  phone: string
  creditLimit: number
  cycle: CycleFrequency
  openingBalance: number
  cycleStartedAt?: string
  blocked?: boolean
  blockedAt?: string
  createdAt: string
  updatedAt: string
}

export interface Product {
  id: string
  shopId: string
  name: string
  category: string
  price: number
  costPrice?: number
  unit: string
  stock?: number
  expiryDate?: string
  barcode?: string
  active: boolean
  updatedAt: string
}

export type ProductDraft = Omit<Product, 'id' | 'shopId' | 'updatedAt'> & { id?: string }

export interface TransactionItem {
  productId?: string
  productName: string
  qty: number
  unitPriceAtTime: number
  costPriceAtTime?: number
  total: number
}

export interface Transaction {
  id: string
  shopId: string
  customerId: string
  type: TransactionType
  invoiceId?: string
  items: TransactionItem[]
  amount: number
  note?: string
  createdAt: string
  updatedAt: string
}

export interface ArchiveCycle {
  id: string
  shopId: string
  customerId: string
  from: string
  to: string
  debt: number
  paid: number
  remaining: number
  closedAt: string
}

export interface Supplier {
  id: string
  shopId: string
  name: string
  phone?: string
  createdAt: string
  updatedAt: string
}

export interface SupplierTransaction {
  id: string
  shopId: string
  supplierId: string
  type: 'debt' | 'payment'
  amount: number
  itemsDescription?: string
  note?: string
  createdAt: string
  updatedAt: string
}

export interface CashSale {
  id: string
  shopId: string
  items: TransactionItem[]
  amount: number
  note?: string
  createdAt: string
  updatedAt: string
}

export interface ShopData {
  shop: Shop
  customers: Customer[]
  products: Product[]
  transactions: Transaction[]
  archives: ArchiveCycle[]
  suppliers?: Supplier[]
  supplierTransactions?: SupplierTransaction[]
  cashSales?: CashSale[]
}

export interface VoiceParseResult {
  action: 'record' | 'deduct' | 'balance' | 'unknown'
  customerName: string
  customerMatches: string[]
  type: TransactionType
  items: Array<{ name: string; qty: number }>
  amount?: number
  unclear: boolean
  explicitCustomer: boolean
  learnedAlias?: string
}
