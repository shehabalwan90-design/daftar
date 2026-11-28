import { useCallback, useEffect, useMemo, useState } from 'react'
import { demoShopData } from '../constants/demoData'
import { localStorageRepo } from '../services/storage/localStorageRepo'
import { isCloudConfigured, supabase } from '../services/storage/supabaseClient'
import { pullOwnerData, syncShopData } from '../services/storage/syncService'
import { arabicErrorMessage } from '../services/storage/errorMessages'
import { isValidCustomerName, normalizeArabicText } from '../services/customers/customerName'
import { computeDashboardMetrics } from '../services/ledger/ledgerEngine'
import { parseBackupFile, triggerBackupDownload } from '../services/storage/backupService'
import type {
  ArchiveCycle,
  CashSale,
  CurrencyCode,
  Customer,
  Product,
  ProductDraft,
  Shop,
  ShopData,
  Supplier,
  SupplierTransaction,
  Transaction,
  TransactionItem,
} from '../types/ledger.types'

const activeShopKey = 'daftar-v2-active-shop'
const pendingOwnerPhoneKey = 'daftar-v2-pending-owner-phone'

const adjustStockForItems = (
  products: Product[],
  items: TransactionItem[],
  direction: -1 | 1,
  now: string,
): Product[] => {
  if (!items.length) return products
  const deltas = new Map<string, number>()
  for (const item of items) {
    const matched = (item.productId ? products.find(p => p.id === item.productId) : undefined)
      ?? products.find(p => normalizeArabicText(p.name) === normalizeArabicText(item.productName))
    if (matched && matched.stock !== undefined) {
      deltas.set(matched.id, (deltas.get(matched.id) ?? 0) + direction * item.qty)
    }
  }
  if (!deltas.size) return products
  return products.map(product => {
    const delta = deltas.get(product.id)
    if (!delta || product.stock === undefined) return product
    const nextStock = Math.max(0, Math.round((product.stock + delta) * 100) / 100)
    return { ...product, stock: nextStock, updatedAt: now }
  })
}

export const useDaftarStore = () => {
  const [data, setData] = useState<ShopData>(demoShopData)
  const [shops, setShops] = useState<Shop[]>([demoShopData.shop])
  const [ready, setReady] = useState(false)
  const [syncState, setSyncState] = useState<'local' | 'synced' | 'offline' | 'error'>('local')
  const [errorMessage, setErrorMessage] = useState('')
  const [authUserId, setAuthUserId] = useState<string | null>(null)
  const [ownerVerificationPhone, setOwnerVerificationPhone] = useState<string | null>(() => localStorage.getItem(pendingOwnerPhoneKey))
  const [startupError, setStartupError] = useState('')

  const refresh = useCallback(async () => {
    const availableShops = await localStorageRepo.initialize()
    const visibleShops = availableShops.filter(shop => authUserId ? shop.ownerId === authUserId : !shop.ownerId)
    const linkedShopId = new URLSearchParams(window.location.search).get('shop')
    const requestedShopId = linkedShopId ?? localStorage.getItem(activeShopKey)
    const selectedShop = visibleShops.find(shop => shop.id === requestedShopId) ?? visibleShops[0]
    setShops(visibleShops)
    if (!selectedShop) {
      setReady(true)
      return
    }
    const shopData = await localStorageRepo.getShopData(selectedShop.id)
    if (shopData) setData(shopData)
    setReady(true)
  }, [authUserId])

  useEffect(() => {
    void refresh().catch(error => {
      setStartupError(arabicErrorMessage(error, 'تعذّر فتح دفتر البيانات على هذا الجهاز'))
      setReady(true)
    })
  }, [refresh])

  useEffect(() => {
    if (!ready || !authUserId || !supabase || !navigator.onLine) return
    let active = true
    void pullOwnerData().then(async ownerShops => {
      if (!active || !ownerShops.length) return
      const availableShops = await localStorageRepo.initialize()
      const currentId = localStorage.getItem(activeShopKey)
      const selected = ownerShops.find(shop => shop.id === currentId) ?? ownerShops[0]
      const next = await localStorageRepo.getShopData(selected.id)
      if (!next || !active) return
      localStorage.setItem(activeShopKey, selected.id)
      setShops(availableShops.filter(shop => shop.ownerId === authUserId))
      setData(next)
    }).catch(error => {
      if (active) {
        setSyncState('error')
        setErrorMessage(arabicErrorMessage(error, 'تعذّر تحميل بيانات محلاتك من السحابة'))
      }
    })
    return () => { active = false }
  }, [authUserId, ready])

  useEffect(() => {
    if (!supabase) return
    let active = true
    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) throw error
      if (active) setAuthUserId(data.session?.user.id ?? null)
    }).catch(error => {
      if (active) setErrorMessage(arabicErrorMessage(error, 'تعذّر التحقق من الحساب السحابي'))
    })
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      setAuthUserId(session?.user.id ?? null)
    })
    return () => { active = false; subscription.subscription.unsubscribe() }
  }, [])

  useEffect(() => {
    if (!ready || startupError) return
    void localStorageRepo.saveShopData(data).catch(error => {
      setSyncState('error')
      setErrorMessage(arabicErrorMessage(error, 'تعذّر حفظ البيانات على هذا الجهاز'))
    })
  }, [data, ready, startupError])

  useEffect(() => {
    const client = supabase
    if (!ready || startupError || !isCloudConfigured || !client) return
    if (!authUserId || data.shop.ownerId !== authUserId) {
      setSyncState('local')
      return
    }
    const sync = async () => {
      if (!navigator.onLine) { setSyncState('offline'); return }
      try {
        const synced = await syncShopData(data.shop.id)
        setSyncState(synced ? 'synced' : 'local')
        setErrorMessage('')
        if (synced) {
          const refreshed = await localStorageRepo.getShopData(data.shop.id)
          if (refreshed && JSON.stringify(refreshed) !== JSON.stringify(data)) setData(refreshed)
        }
      } catch (error) {
        setSyncState(navigator.onLine ? 'error' : 'offline')
        setErrorMessage(arabicErrorMessage(error, 'تعذّرت المزامنة، بياناتك محفوظة على هذا الجهاز'))
      }
    }
    void sync()
    const onOnline = () => { void sync() }
    window.addEventListener('online', onOnline)
    const channel = client.channel(`shop-sync-${data.shop.id}`)
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'shops', filter: `owner_id=eq.${authUserId}` }, () => {
      void pullOwnerData().then(async () => {
        const availableShops = await localStorageRepo.initialize()
        setShops(availableShops.filter(shop => shop.ownerId === authUserId))
      }).catch(error => {
        setSyncState('error')
        setErrorMessage(arabicErrorMessage(error, 'تعذّر تحديث قائمة محلاتك'))
      })
    })
    for (const table of ['customers', 'products', 'transactions', 'archives'] as const) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `shop_id=eq.${data.shop.id}` }, () => { void sync() })
    }
    channel.subscribe(status => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setSyncState('error')
        setErrorMessage('تعذّر الاتصال بالتحديثات المباشرة. ستستمر المزامنة عند عودة الاتصال')
      }
    })
    return () => {
      window.removeEventListener('online', onOnline)
      void client.removeChannel(channel)
    }
  }, [data, authUserId, ready])

  const selectShop = useCallback(async (shopId: string) => {
    try {
      const next = await localStorageRepo.getShopData(shopId)
      if (!next) return
      localStorage.setItem(activeShopKey, shopId)
      setData(next)
    } catch (error) {
      setErrorMessage(arabicErrorMessage(error, 'تعذّر فتح بيانات هذا المحل'))
      setSyncState('error')
    }
  }, [])

  const updateData = useCallback((updater: (current: ShopData) => ShopData) => setData(current => updater(current)), [])

  const setCurrency = useCallback((currency: CurrencyCode) => {
    const now = new Date().toISOString()
    updateData(current => {
      const updatedShop: Shop = { ...current.shop, currency, updatedAt: now }
      setShops(list => list.map(item => item.id === updatedShop.id ? updatedShop : item))
      return { ...current, shop: updatedShop }
    })
  }, [updateData])

  const downloadBackup = useCallback(() => triggerBackupDownload(data), [data])

  const restoreBackup = useCallback(async (rawText: string) => {
    const restored = parseBackupFile(rawText, data.shop)
    await localStorageRepo.replaceShopData(restored)
    setShops(list => list.map(item => item.id === restored.shop.id ? restored.shop : item))
    setData(restored)
    return {
      customersCount: restored.customers.length,
      transactionsCount: restored.transactions.length,
    }
  }, [data.shop])

  const createShop = useCallback(async (input: { name: string; ownerName: string; phone: string; password: string; type: Shop['type']; customType?: string }) => {
    const now = new Date().toISOString()
    const shop: Shop = { id: crypto.randomUUID(), name: input.name, ownerName: input.ownerName, phone: input.phone, type: input.type, customType: input.customType, currency: 'YER', createdAt: now, updatedAt: now }
    const newData: ShopData = { shop, customers: [], products: [], transactions: [], archives: [], suppliers: [], supplierTransactions: [], cashSales: [] }
    await localStorageRepo.saveShopData(newData)
    localStorage.setItem(activeShopKey, shop.id)
    setShops(current => [...current.filter(item => !item.ownerId), shop])
    setData(newData)

    if (supabase && navigator.onLine) {
      void (async () => {
        try {
          const { data: authData, error } = await supabase.auth.signUp({
            phone: input.phone,
            password: input.password,
            options: { data: { owner_name: input.ownerName, shop_name: input.name } },
          })
          if (error) throw error
          const ownerId = authData.user?.id
          const linkedShop = ownerId ? { ...shop, ownerId } : shop
          if (ownerId) {
            const linkedData = { ...newData, shop: linkedShop }
            await localStorageRepo.saveShopData(linkedData)
            setShops(current => current.map(item => item.id === shop.id ? linkedShop : item))
            setData(current => current.shop.id === shop.id ? linkedData : current)
          }
          const pendingPhone = authData.session ? null : input.phone
          setOwnerVerificationPhone(pendingPhone)
          if (pendingPhone) localStorage.setItem(pendingOwnerPhoneKey, pendingPhone)
          else localStorage.removeItem(pendingOwnerPhoneKey)
        } catch (error) {
          console.error('تعذّر إنشاء الحساب السحابي للمحل المحفوظ محلياً:', error)
          setSyncState('error')
          setErrorMessage(arabicErrorMessage(error, `تم حفظ المحل محلياً، لكن تعذّر إنشاء الحساب السحابي: ${error instanceof Error ? error.message : String(error)}`))
        }
      })()
    }

    return Boolean(supabase && navigator.onLine)
  }, [])

  const signInOwner = useCallback(async (phone: string, password: string) => {
    if (!supabase) return
    const { error } = await supabase.auth.signInWithPassword({ phone: phone.trim(), password })
    if (error) throw new Error(arabicErrorMessage(error, 'تعذّر تسجيل الدخول. تحقق من رقم الهاتف وكلمة المرور'))
    setOwnerVerificationPhone(null)
    localStorage.removeItem(pendingOwnerPhoneKey)
  }, [])

  const verifyOwnerOtp = useCallback(async (phone: string, token: string) => {
    if (!supabase) return
    const { error } = await supabase.auth.verifyOtp({ phone: phone.trim(), token: token.trim(), type: 'sms' })
    if (error) throw new Error(arabicErrorMessage(error, 'تعذّر التحقق من الرمز، أعد المحاولة'))
    setOwnerVerificationPhone(null)
    localStorage.removeItem(pendingOwnerPhoneKey)
  }, [])

  const signOutOwner = useCallback(async () => {
    if (!supabase) return
    const { error } = await supabase.auth.signOut()
    if (error) throw new Error(arabicErrorMessage(error, 'تعذّر تسجيل الخروج'))
  }, [])

  const addCustomer = useCallback(async (input: Omit<Customer, 'id' | 'shopId' | 'createdAt' | 'updatedAt' | 'openingBalance'>) => {
    if (!isValidCustomerName(input.name)) throw new Error('أدخل اسم الزبون الكامل')
    const now = new Date().toISOString()
    const customer: Customer = { ...input, name: input.name.trim(), id: crypto.randomUUID(), shopId: data.shop.id, openingBalance: 0, createdAt: now, updatedAt: now }
    const nextData = { ...data, customers: [customer, ...data.customers] }
    await localStorageRepo.saveShopData(nextData)
    setData(nextData)
    return customer
  }, [data])

  const toggleCustomerBlocked = useCallback((customerId: string, blocked?: boolean) => {
    const now = new Date().toISOString()
    updateData(current => ({
      ...current,
      customers: current.customers.map(customer => {
        if (customer.id !== customerId) return customer
        const nextBlocked = blocked ?? !customer.blocked
        return { ...customer, blocked: nextBlocked, blockedAt: nextBlocked ? now : undefined, updatedAt: now }
      }),
    }))
  }, [updateData])

  const saveProduct = useCallback((input: ProductDraft) => {
    const product: Product = { ...input, id: input.id ?? crypto.randomUUID(), shopId: data.shop.id, updatedAt: new Date().toISOString() }
    updateData(current => ({ ...current, products: [product, ...current.products.filter(item => item.id !== product.id)] }))
  }, [data.shop.id, updateData])

  const addTransaction = useCallback((input: {
    customerId?: string
    customerName?: string
    type: Transaction['type']
    invoiceId?: string
    items: Transaction['items']
    amount: number
    note?: string
    createdAt?: string
    transactionId?: string
  }) => {
    const now = new Date().toISOString()
    if (!input.transactionId && !input.customerId && (input.type !== 'debt' || !isValidCustomerName(input.customerName ?? ''))) {
      throw new Error(input.type === 'debt'
        ? 'أدخل اسم الزبون الكامل'
        : 'اختر زبوناً لتسجيل السداد')
    }
    updateData(current => {
      if (input.transactionId) {
        const existing = current.transactions.find(transaction => transaction.id === input.transactionId)
        if (!existing || existing.type !== 'debt') return current
        let nextProducts = adjustStockForItems(current.products, existing.items, 1, now)
        nextProducts = adjustStockForItems(nextProducts, input.items, -1, now)
        const enrichedItems = input.items.map(item => {
          if (item.costPriceAtTime !== undefined) return item
          const matched = (item.productId ? current.products.find(p => p.id === item.productId) : undefined)
            ?? current.products.find(p => normalizeArabicText(p.name) === normalizeArabicText(item.productName))
          return matched?.costPrice !== undefined ? { ...item, costPriceAtTime: matched.costPrice } : item
        })
        const updated: Transaction = { ...existing, items: enrichedItems, amount: input.amount, note: input.note, createdAt: input.createdAt ?? existing.createdAt, updatedAt: now }
        return { ...current, products: nextProducts, transactions: current.transactions.map(transaction => transaction.id === updated.id ? updated : transaction) }
      }

      let customerId = input.customerId
      let customers = current.customers
      if (!customerId && input.customerName) {
        const name = input.customerName.trim()
        const existing = current.customers.find(customer => customer.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())
        if (existing) customerId = existing.id
        else {
          const customer: Customer = {
            id: crypto.randomUUID(),
            shopId: current.shop.id,
            name,
            phone: '',
            creditLimit: 0,
            cycle: 'monthly',
            openingBalance: 0,
            createdAt: now,
            updatedAt: now,
          }
          customerId = customer.id
          customers = [customer, ...current.customers]
        }
      }
      if (!customerId) return current

      const enrichedItems = input.items.map(item => {
        if (item.costPriceAtTime !== undefined) return item
        const matched = (item.productId ? current.products.find(p => p.id === item.productId) : undefined)
          ?? current.products.find(p => normalizeArabicText(p.name) === normalizeArabicText(item.productName))
        return matched?.costPrice !== undefined ? { ...item, costPriceAtTime: matched.costPrice } : item
      })

      const nextProducts = input.type === 'debt'
        ? adjustStockForItems(current.products, enrichedItems, -1, now)
        : current.products

      const transaction: Transaction = {
        id: crypto.randomUUID(),
        shopId: current.shop.id,
        customerId,
        type: input.type,
        invoiceId: input.invoiceId,
        items: enrichedItems,
        amount: input.amount,
        note: input.note,
        createdAt: input.createdAt ?? now,
        updatedAt: now,
      }
      return { ...current, customers, products: nextProducts, transactions: [transaction, ...current.transactions] }
    })
  }, [updateData])

  const deleteTransaction = useCallback((transactionId: string) => {
    const now = new Date().toISOString()
    updateData(current => {
      const target = current.transactions.find(tx => tx.id === transactionId)
      if (!target) return current
      const nextProducts = target.type === 'debt'
        ? adjustStockForItems(current.products, target.items, 1, now)
        : current.products
      return {
        ...current,
        products: nextProducts,
        transactions: current.transactions.filter(tx => tx.id !== transactionId),
      }
    })
  }, [updateData])

  const addCashSale = useCallback((input: { items: TransactionItem[]; amount: number; note?: string; createdAt?: string }) => {
    const now = new Date().toISOString()
    updateData(current => {
      const enrichedItems = input.items.map(item => {
        if (item.costPriceAtTime !== undefined) return item
        const matched = (item.productId ? current.products.find(p => p.id === item.productId) : undefined)
          ?? current.products.find(p => normalizeArabicText(p.name) === normalizeArabicText(item.productName))
        return matched?.costPrice !== undefined ? { ...item, costPriceAtTime: matched.costPrice } : item
      })
      const nextProducts = adjustStockForItems(current.products, enrichedItems, -1, now)
      const sale: CashSale = {
        id: crypto.randomUUID(),
        shopId: current.shop.id,
        items: enrichedItems,
        amount: input.amount,
        note: input.note,
        createdAt: input.createdAt ?? now,
        updatedAt: now,
      }
      return {
        ...current,
        products: nextProducts,
        cashSales: [sale, ...(current.cashSales ?? [])],
      }
    })
  }, [updateData])

  const addSupplierDebt = useCallback((input: { supplierId?: string; supplierName?: string; supplierPhone?: string; amount: number; itemsDescription?: string; note?: string; createdAt?: string }) => {
    const now = new Date().toISOString()
    updateData(current => {
      const suppliers = current.suppliers ?? []
      let supplierId = input.supplierId
      let nextSuppliers = suppliers
      if (!supplierId && input.supplierName?.trim()) {
        const cleanName = input.supplierName.trim()
        const existing = suppliers.find(s => normalizeArabicText(s.name) === normalizeArabicText(cleanName))
        if (existing) {
          supplierId = existing.id
        } else {
          const created: Supplier = {
            id: crypto.randomUUID(),
            shopId: current.shop.id,
            name: cleanName,
            phone: input.supplierPhone?.trim() || undefined,
            createdAt: now,
            updatedAt: now,
          }
          supplierId = created.id
          nextSuppliers = [created, ...suppliers]
        }
      }
      if (!supplierId) return current
      const tx: SupplierTransaction = {
        id: crypto.randomUUID(),
        shopId: current.shop.id,
        supplierId,
        type: 'debt',
        amount: input.amount,
        itemsDescription: input.itemsDescription?.trim() || undefined,
        note: input.note?.trim() || undefined,
        createdAt: input.createdAt ?? now,
        updatedAt: now,
      }
      return {
        ...current,
        suppliers: nextSuppliers,
        supplierTransactions: [tx, ...(current.supplierTransactions ?? [])],
      }
    })
  }, [updateData])

  const paySupplier = useCallback((input: { supplierId: string; amount: number; note?: string; createdAt?: string }) => {
    const now = new Date().toISOString()
    updateData(current => {
      const tx: SupplierTransaction = {
        id: crypto.randomUUID(),
        shopId: current.shop.id,
        supplierId: input.supplierId,
        type: 'payment',
        amount: input.amount,
        note: input.note?.trim() || 'سداد للمورد',
        createdAt: input.createdAt ?? now,
        updatedAt: now,
      }
      return {
        ...current,
        supplierTransactions: [tx, ...(current.supplierTransactions ?? [])],
      }
    })
  }, [updateData])

  const closeCustomerCycle = useCallback((customerId: string, balance: { debt: number; paid: number; remaining: number }) => {
    const now = new Date().toISOString()
    const customer = data.customers.find(item => item.id === customerId)
    const start = customer?.cycleStartedAt ?? customer?.createdAt ?? now
    const archive: ArchiveCycle = { id: crypto.randomUUID(), shopId: data.shop.id, customerId, from: start, to: now, ...balance, closedAt: now }
    updateData(current => ({
      ...current,
      archives: [archive, ...current.archives],
      customers: current.customers.map(customer => customer.id === customerId ? { ...customer, openingBalance: balance.remaining, cycleStartedAt: now, updatedAt: now } : customer),
    }))
  }, [data.shop.id, updateData])

  const resetShopToEmpty = useCallback(async () => {
    const now = new Date().toISOString()
    const cleanData: ShopData = {
      shop: { ...data.shop, updatedAt: now },
      customers: [],
      products: [],
      transactions: [],
      archives: [],
      suppliers: [],
      supplierTransactions: [],
      cashSales: [],
    }
    await localStorageRepo.replaceShopData(cleanData)
    localStorage.removeItem(`daftar-ai-action-history:${data.shop.id}`)
    setData(cleanData)
  }, [data.shop])

  const totals = useMemo(() => data.customers.reduce((sum, customer) => {
    const own = data.transactions.filter(item => item.customerId === customer.id && (!customer.cycleStartedAt || item.createdAt > customer.cycleStartedAt))
    const debt = customer.openingBalance + own.filter(item => item.type === 'debt').reduce((value, item) => value + item.amount, 0)
    const paid = own.filter(item => item.type === 'payment').reduce((value, item) => value + item.amount, 0)
    return { debt: sum.debt + debt, paid: sum.paid + paid, remaining: sum.remaining + Math.max(0, debt - paid) }
  }, { debt: 0, paid: 0, remaining: 0 }), [data.customers, data.transactions])

  const dashboardMetrics = useMemo(
    () => computeDashboardMetrics(data.customers, data.transactions),
    [data.customers, data.transactions],
  )

  return {
    data,
    shops,
    ready,
    startupError,
    syncState,
    errorMessage,
    authUserId,
    ownerVerificationPhone,
    totals,
    dashboardMetrics,
    selectShop,
    updateData,
    setCurrency,
    downloadBackup,
    restoreBackup,
    createShop,
    signInOwner,
    verifyOwnerOtp,
    signOutOwner,
    addCustomer,
    toggleCustomerBlocked,
    saveProduct,
    addTransaction,
    deleteTransaction,
    addCashSale,
    addSupplierDebt,
    paySupplier,
    closeCustomerCycle,
    resetShopToEmpty,
  }
}
