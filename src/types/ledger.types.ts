export type ShopType = 'grocery' | 'pharmacy' | 'hospital' | 'cafeteria' | 'clothing' | 'mobile' | 'building' | 'produce' | 'other'
export type CycleFrequency = 'weekly' | 'monthly'
export type TransactionType = 'debt' | 'payment'
export type InvoiceStatus = 'paid' | 'partial' | 'unpaid'
export type CurrencyCode = 'YER' | 'SAR' | 'USD'
export type DebtorRatingColor = 'green' | 'yellow' | 'red'
export type DateFilterMode = 'all' | 'today' | 'week' | 'month' | 'custom'
export type AppTab =
  | 'home'
  | 'customers'
  | 'products'
  | 'suppliers'
  | 'blocked'
  | 'report'
  | 'collections'
  | 'import'
  | 'analytics'
  | 'audit'
  | 'portal'
  | 'settings'

export interface UserAccount {
  id: string
  authProvider: 'phone' | 'google'
  phone?: string
  email?: string
  ownerName: string
  passwordHash?: string
  passwordSalt?: string
  googleSub?: string
  supabaseUserId?: string
  createdAt: string
  updatedAt: string
}

export interface Shop {
  id: string
  name: string
  ownerName: string
  phone: string
  email?: string
  type: ShopType
  customType?: string
  currency?: CurrencyCode
  ownerId?: string
  driveFolderId?: string
  driveFolderName?: string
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
  discountAmount?: number
  paymentKind?: 'payment' | 'discount'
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
  items?: TransactionItem[]
  itemsDescription?: string
  note?: string
  createdAt: string
  updatedAt: string
}

export interface CashSale {
  id: string
  shopId: string
  customerId?: string
  customerName?: string
  items: TransactionItem[]
  amount: number
  note?: string
  createdAt: string
  updatedAt: string
}

export interface AuditChangeField {
  field: string
  oldValue: string
  newValue: string
}

export interface AuditLogEntry {
  id: string
  shopId: string
  entityType: 'customer' | 'invoice' | 'payment' | 'product' | 'supplier' | 'supplier_tx' | 'cash_sale' | 'shop' | 'import' | 'backup'
  entityId: string
  action: 'create' | 'edit' | 'delete' | 'block' | 'unblock' | 'import' | 'restore'
  summary: string
  changes: AuditChangeField[]
  createdAt: string
}

export interface BeforeAfterDiff {
  label: string
  before: string
  after: string
}

export interface GoogleDriveLinkState {
  linked: boolean
  email?: string
  displayName?: string
  accessToken?: string
  expiresAt?: number
  tokenExpired?: boolean
  lastSyncAt?: string
  folderId?: string
  folderName?: string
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
  auditLogs?: AuditLogEntry[]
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
