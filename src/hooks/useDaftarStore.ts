import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { localStorageRepo } from '../services/storage/localStorageRepo'
import { isCloudConfigured, supabase } from '../services/storage/supabaseClient'
import { pullOwnerData, syncShopData } from '../services/storage/syncService'
import { arabicErrorMessage } from '../services/storage/errorMessages'
import {
  authSessionStorage,
  createInitialShopForAccount,
  loginWithGoogleAccount,
  loginWithPhone,
  normalizePhoneInput,
  registerWithPhone,
  type SignUpWithPhoneInput,
} from '../services/storage/authService'
import {
  applyNetStockDiffs,
  computeDashboardMetrics,
  customerBalance,
  invoiceBalances,
} from '../services/ledger/ledgerEngine'
import {
  mergeBackupIntoShopData,
  parseBackupFile,
  triggerBackupDownload,
} from '../services/storage/backupService'
import {
  connectGoogleDriveAccount,
  consumeGoogleOAuthErrorFromUrl,
  createDriveFolder,
  disconnectGoogleDriveAccount,
  downloadDriveFileText,
  DriveFolderMissingError,
  DriveFolderNotSelectedError,
  DriveTokenExpiredError,
  GoogleClientConfigError,
  listDriveBackups,
  listDriveFolders,
  readDriveLinkState,
  readDriveQueueState,
  uploadShopBackupToDrive,
  writeDriveLinkState,
  writeDriveQueueState,
  type DriveBackupEntry,
  type DriveFolderEntry,
} from '../services/drive/googleDriveService'
import { executeAccountImport, type ImportedRowRecord } from '../services/import/importEngine'
import { isValidCustomerName, normalizeArabicText } from '../services/customers/customerName'
import { formatMoney } from '../services/ledger/currency'
import { generateId } from '../utils/id'
import type {
  ArchiveCycle,
  AuditChangeField,
  AuditLogEntry,
  CashSale,
  CurrencyCode,
  Customer,
  GoogleDriveLinkState,
  InvoiceStatus,
  Product,
  ProductDraft,
  Shop,
  ShopData,
  ShopType,
  Supplier,
  SupplierTransaction,
  Transaction,
  TransactionItem,
  UserAccount,
} from '../types/ledger.types'

const activeShopKeyForAccount = (accountId: string) => `daftar-v2-active-shop:${accountId}`

const createAuditEntry = (
  shopId: string,
  entityType: AuditLogEntry['entityType'],
  entityId: string,
  action: AuditLogEntry['action'],
  summary: string,
  changes: AuditChangeField[],
  createdAt = new Date().toISOString(),
): AuditLogEntry => ({
  id: generateId(),
  shopId,
  entityType,
  entityId,
  action,
  summary,
  changes,
  createdAt,
})

const enrichItemsCost = (items: TransactionItem[], products: Product[]): TransactionItem[] =>
  items.map(item => {
    if (item.costPriceAtTime !== undefined) return item
    const matched = (item.productId ? products.find(p => p.id === item.productId) : undefined)
      ?? products.find(p => normalizeArabicText(p.name) === normalizeArabicText(item.productName))
    return matched?.costPrice !== undefined ? { ...item, costPriceAtTime: matched.costPrice } : item
  })

export type TopSyncBadgeState = 'synced' | 'offline' | 'syncing' | 'token_expired' | 'error' | 'local'

export const useDaftarStore = () => {
  const [account, setAccount] = useState<UserAccount | null>(null)
  const [data, setData] = useState<ShopData | null>(null)
  const [shops, setShops] = useState<Shop[]>([])
  const [ready, setReady] = useState(false)
  const [needsShopSetup, setNeedsShopSetup] = useState(false)
  const [syncState, setSyncState] = useState<'local' | 'synced' | 'offline' | 'error'>('local')
  const [errorMessage, setErrorMessage] = useState('')
  const [startupError, setStartupError] = useState('')
  const [authGoogleConfigError, setAuthGoogleConfigError] = useState<GoogleClientConfigError | null>(null)
  const [isOnline, setIsOnline] = useState(() => navigator.onLine)

  // Google Drive per-shop state & auto-sync queue
  const [driveState, setDriveState] = useState<GoogleDriveLinkState>({ linked: false })
  const [driveSyncing, setDriveSyncing] = useState(false)
  const [drivePending, setDrivePending] = useState(false)
  const [driveWarning, setDriveWarning] = useState('')
  const [driveFolderSelectionRequired, setDriveFolderSelectionRequired] = useState(false)
  const [driveFolderMissing, setDriveFolderMissing] = useState<{ folderId: string; folderName: string } | null>(null)

  const dataRef = useRef<ShopData | null>(null)
  const driveStateRef = useRef<GoogleDriveLinkState>(driveState)
  const driveTimerRef = useRef<number | null>(null)

  useEffect(() => { dataRef.current = data }, [data])
  useEffect(() => { driveStateRef.current = driveState }, [driveState])

  useEffect(() => {
    const onOnline = () => setIsOnline(true)
    const onOffline = () => setIsOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  const loadShopsForAccount = useCallback(async (acc: UserAccount) => {
    let ownerShops = await localStorageRepo.listShopsForOwner(acc.id)

    if (supabase && navigator.onLine && acc.supabaseUserId === acc.id) {
      try {
        const remoteShops = await pullOwnerData()
        if (remoteShops.length) {
          ownerShops = await localStorageRepo.listShopsForOwner(acc.id)
        }
      } catch (issue) {
        setSyncState('error')
        setErrorMessage(arabicErrorMessage(issue, 'تعذّر تحميل بيانات محلاتك من السحابة'))
      }
    }

    setShops(ownerShops)
    if (!ownerShops.length) {
      setData(null)
      setNeedsShopSetup(true)
      setReady(true)
      return
    }

    setNeedsShopSetup(false)
    const linkedShopId = new URLSearchParams(window.location.search).get('shop')
    const requestedShopId = linkedShopId ?? localStorage.getItem(activeShopKeyForAccount(acc.id))
    const selectedShop = ownerShops.find(s => s.id === requestedShopId) ?? ownerShops[0]
    localStorage.setItem(activeShopKeyForAccount(acc.id), selectedShop.id)
    const shopData = await localStorageRepo.getShopData(selectedShop.id, acc.id)
    setData(shopData ?? null)
    setReady(true)
  }, [])

  // Bootstrap authentication session
  useEffect(() => {
    let active = true
    const init = async () => {
      try {
        const oauthUrlError = consumeGoogleOAuthErrorFromUrl()
        if (oauthUrlError && active) {
          setAuthGoogleConfigError(oauthUrlError)
        }
        if (supabase) {
          const { data: sessionData, error } = await supabase.auth.getSession()
          if (error) throw error
          const user = sessionData.session?.user
          if (user && active) {
            const now = new Date().toISOString()
            const existing = await localStorageRepo.getAccountById(user.id)
            const acc: UserAccount = existing ?? {
              id: user.id,
              authProvider: user.app_metadata?.provider === 'google' ? 'google' : 'phone',
              phone: user.phone || undefined,
              email: user.email?.toLowerCase() || undefined,
              ownerName: (user.user_metadata?.full_name as string | undefined)
                ?? (user.user_metadata?.owner_name as string | undefined)
                ?? user.email
                ?? 'مالك المحل',
              supabaseUserId: user.id,
              createdAt: now,
              updatedAt: now,
            }
            await localStorageRepo.saveAccount(acc)
            authSessionStorage.setActiveAccountId(acc.id)
            if (!active) return
            setAccount(acc)
            await loadShopsForAccount(acc)
            return
          }
        }

        const savedId = authSessionStorage.getActiveAccountId()
        if (savedId && active) {
          const savedAcc = await localStorageRepo.getAccountById(savedId)
          if (savedAcc) {
            setAccount(savedAcc)
            await loadShopsForAccount(savedAcc)
            return
          }
          authSessionStorage.setActiveAccountId(null)
        }

        if (active) {
          setAccount(null)
          setData(null)
          setShops([])
          setReady(true)
        }
      } catch (issue) {
        if (active) {
          setStartupError(arabicErrorMessage(issue, 'تعذّر تهيئة الحساب وقاعدة البيانات'))
          setReady(true)
        }
      }
    }

    void init()

    if (supabase) {
      const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
        if (!active) return
        if (event === 'SIGNED_OUT') {
          authSessionStorage.setActiveAccountId(null)
          setAccount(null)
          setData(null)
          setShops([])
          setNeedsShopSetup(false)
          return
        }
        if (event === 'SIGNED_IN' && session?.user) {
          const user = session.user
          void (async () => {
            const now = new Date().toISOString()
            const existing = await localStorageRepo.getAccountById(user.id)
            const acc: UserAccount = existing ?? {
              id: user.id,
              authProvider: user.app_metadata?.provider === 'google' ? 'google' : 'phone',
              phone: user.phone || undefined,
              email: user.email?.toLowerCase() || undefined,
              ownerName: (user.user_metadata?.full_name as string | undefined)
                ?? (user.user_metadata?.owner_name as string | undefined)
                ?? user.email
                ?? 'مالك المحل',
              supabaseUserId: user.id,
              createdAt: now,
              updatedAt: now,
            }
            await localStorageRepo.saveAccount(acc)
            authSessionStorage.setActiveAccountId(acc.id)
            if (!active) return
            setAccount(acc)
            await loadShopsForAccount(acc)
          })()
        }
      })
      return () => {
        active = false
        sub.subscription.unsubscribe()
      }
    }
    return () => { active = false }
  }, [loadShopsForAccount])

  // Load Google Drive link & queue state whenever active shop changes
  useEffect(() => {
    if (!data?.shop.id) {
      setDriveState({ linked: false })
      setDrivePending(false)
      setDriveWarning('')
      setDriveFolderSelectionRequired(false)
      setDriveFolderMissing(null)
      return
    }
    const shopId = data.shop.id
    const link = readDriveLinkState(shopId)
    const mergedLink: GoogleDriveLinkState = link.linked
      ? {
          ...link,
          folderId: data.shop.driveFolderId ?? link.folderId,
          folderName: data.shop.driveFolderName ?? link.folderName,
        }
      : { linked: false }
    const queue = readDriveQueueState(shopId)
    setDriveState(mergedLink)
    setDrivePending(Boolean(queue?.dirty))
    setDriveWarning(mergedLink.linked && mergedLink.tokenExpired ? 'انتهت صلاحية ربط Google Drive، يرجى إعادة الربط' : '')
    setDriveFolderSelectionRequired(false)
    setDriveFolderMissing(null)
  }, [data?.shop.id, data?.shop.driveFolderId, data?.shop.driveFolderName])

  // Persist ShopData to IndexedDB whenever data changes
  useEffect(() => {
    if (!ready || startupError || !data) return
    void localStorageRepo.saveShopData(data).catch(error => {
      setSyncState('error')
      setErrorMessage(arabicErrorMessage(error, 'تعذّر حفظ البيانات على هذا الجهاز'))
    })
  }, [data, ready, startupError])

  // Supabase cloud sync (strictly scoped by shop_id and owner_id)
  useEffect(() => {
    const client = supabase
    const shopId = data?.shop.id
    const ownerId = data?.shop.ownerId
    if (!ready || startupError || !isCloudConfigured || !client || !shopId || !account) return
    if (account.supabaseUserId !== account.id || ownerId !== account.id) {
      setSyncState(isOnline ? 'local' : 'offline')
      return
    }

    const sync = async () => {
      if (!navigator.onLine) {
        setSyncState('offline')
        return
      }
      try {
        const synced = await syncShopData(shopId)
        setSyncState(synced ? 'synced' : 'local')
        setErrorMessage('')
        if (synced) {
          const refreshed = await localStorageRepo.getShopData(shopId, account.id)
          if (refreshed && JSON.stringify(refreshed) !== JSON.stringify(dataRef.current)) {
            setData(refreshed)
          }
        }
      } catch (error) {
        setSyncState(navigator.onLine ? 'error' : 'offline')
        setErrorMessage(arabicErrorMessage(error, 'تعذّرت المزامنة، بياناتك محفوظة على هذا الجهاز'))
      }
    }

    void sync()
    const onOnline = () => { void sync() }
    window.addEventListener('online', onOnline)

    const channel = client.channel(`shop-sync-${shopId}`)
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'shops', filter: `owner_id=eq.${account.id}` }, () => {
      void pullOwnerData().then(async () => {
        const ownerShops = await localStorageRepo.listShopsForOwner(account.id)
        setShops(ownerShops)
      }).catch(error => {
        setSyncState('error')
        setErrorMessage(arabicErrorMessage(error, 'تعذّر تحديث قائمة محلاتك'))
      })
    })
    for (const table of ['customers', 'products', 'transactions', 'archives', 'suppliers', 'supplier_transactions', 'cash_sales', 'audit_logs'] as const) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `shop_id=eq.${shopId}` }, () => { void sync() })
    }
    channel.subscribe(status => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setSyncState(navigator.onLine ? 'error' : 'offline')
      }
    })

    return () => {
      window.removeEventListener('online', onOnline)
      void client.removeChannel(channel)
    }
  }, [account, data, isOnline, ready, startupError])

  // Execute Google Drive upload safely (never crashes app on expired token or missing folder)
  const performDriveBackupUpload = useCallback(async (
    snapshot?: ShopData,
    overrideDriveState?: GoogleDriveLinkState,
  ): Promise<boolean> => {
    const targetData = snapshot ?? dataRef.current
    const currentDrive = overrideDriveState ?? driveStateRef.current
    if (!targetData || !currentDrive.linked) return false
    if (!navigator.onLine) {
      setDrivePending(true)
      return false
    }
    if (currentDrive.tokenExpired || !currentDrive.accessToken || (currentDrive.expiresAt && Date.now() >= currentDrive.expiresAt - 30_000)) {
      const expiredState: GoogleDriveLinkState = { ...currentDrive, accessToken: undefined, tokenExpired: true }
      writeDriveLinkState(targetData.shop.id, expiredState)
      setDriveState(expiredState)
      setDriveWarning('انتهت صلاحية ربط Google Drive، يرجى إعادة الربط في الإعدادات للمتابعة.')
      return false
    }
    if (!(targetData.shop.driveFolderId || currentDrive.folderId)) {
      setDriveFolderSelectionRequired(true)
      setDrivePending(true)
      return false
    }

    setDriveSyncing(true)
    try {
      const { nextState } = await uploadShopBackupToDrive(targetData, currentDrive)
      setDriveState(nextState)
      setDrivePending(false)
      setDriveWarning('')
      setDriveFolderMissing(null)
      return true
    } catch (issue) {
      if (issue instanceof DriveTokenExpiredError) {
        const expiredState: GoogleDriveLinkState = { ...currentDrive, accessToken: undefined, tokenExpired: true }
        writeDriveLinkState(targetData.shop.id, expiredState)
        setDriveState(expiredState)
        setDriveWarning(issue.message)
      } else if (issue instanceof DriveFolderNotSelectedError) {
        setDriveFolderSelectionRequired(true)
        setDrivePending(true)
      } else if (issue instanceof DriveFolderMissingError) {
        setDriveFolderMissing({ folderId: issue.folderId, folderName: issue.folderName })
        setDriveWarning(issue.message)
        setDrivePending(true)
      } else {
        setDriveWarning(issue instanceof Error ? issue.message : 'تعذّر رفع النسخة إلى Google Drive، ستُعاد المحاولة عند توفر الاتصال.')
        setDrivePending(true)
      }
      return false
    } finally {
      setDriveSyncing(false)
    }
  }, [])

  // Queue Google Drive auto-sync (10-second debounce when online, or queued offline until reconnect)
  const scheduleDriveAutoSync = useCallback((shopId: string, nextSnapshot: ShopData, reason?: string) => {
    const prevQueue = readDriveQueueState(shopId)
    writeDriveQueueState(shopId, {
      dirty: true,
      pendingCount: (prevQueue?.pendingCount ?? 0) + 1,
      queuedAt: new Date().toISOString(),
      lastReason: reason,
    })
    setDrivePending(true)

    if (driveTimerRef.current !== null) {
      window.clearTimeout(driveTimerRef.current)
      driveTimerRef.current = null
    }

    driveTimerRef.current = window.setTimeout(() => {
      driveTimerRef.current = null
      if (navigator.onLine && driveStateRef.current.linked && !driveStateRef.current.tokenExpired) {
        void performDriveBackupUpload(dataRef.current ?? nextSnapshot)
      }
    }, 10_000)
  }, [performDriveBackupUpload])

  useEffect(() => () => {
    if (driveTimerRef.current !== null) window.clearTimeout(driveTimerRef.current)
  }, [])

  // Auto-flush Drive queue when internet returns or on shop load with persisted offline queue
  // (Does NOT depend on `data` reference so online edits strictly obey the 10-second debounce timer.)
  const currentShopId = data?.shop.id
  useEffect(() => {
    if (!isOnline || !currentShopId) return
    if (!driveState.linked || driveState.tokenExpired) return
    const queue = readDriveQueueState(currentShopId)
    if (queue?.dirty && dataRef.current && driveTimerRef.current === null) {
      void performDriveBackupUpload(dataRef.current)
    }
  }, [currentShopId, driveState.linked, driveState.tokenExpired, isOnline, performDriveBackupUpload])

  const mutateData = useCallback((updater: (current: ShopData) => ShopData, reason?: string) => {
    setData(current => {
      if (!current) return current
      const next = updater(current)
      scheduleDriveAutoSync(next.shop.id, next, reason)
      return next
    })
  }, [scheduleDriveAutoSync])

  // --- Auth actions ---
  const signUpWithPhone = useCallback(async (input: SignUpWithPhoneInput) => {
    const res = await registerWithPhone(input)
    setAccount(res.account)
    setShops([res.shop])
    localStorage.setItem(activeShopKeyForAccount(res.account.id), res.shop.id)
    const loaded = await localStorageRepo.getShopData(res.shop.id, res.account.id)
    setData(loaded ?? null)
    setNeedsShopSetup(false)
    setReady(true)
    return res
  }, [])

  const signInWithPhone = useCallback(async (phone: string, password: string) => {
    const acc = await loginWithPhone(phone, password)
    setAccount(acc)
    await loadShopsForAccount(acc)
  }, [loadShopsForAccount])

  const signInWithGoogle = useCallback(async () => {
    const res = await loginWithGoogleAccount()
    if ('needsGoogleClientId' in res) return res
    if (res.redirected) return res
    setAccount(res.account)
    await loadShopsForAccount(res.account)
    return res
  }, [loadShopsForAccount])

  const completeInitialShopSetup = useCallback(async (input: {
    shopName: string
    ownerName: string
    phone: string
    type: ShopType
    customType?: string
    currency: CurrencyCode
  }) => {
    if (!account) throw new Error('يرجى تسجيل الدخول أولاً.')
    const shop = await createInitialShopForAccount(account, input)
    localStorage.setItem(activeShopKeyForAccount(account.id), shop.id)
    const loaded = await localStorageRepo.getShopData(shop.id, account.id)
    setShops(prev => [...prev, shop])
    setData(loaded ?? null)
    setNeedsShopSetup(false)
  }, [account])

  const signOut = useCallback(async () => {
    if (driveTimerRef.current !== null) {
      window.clearTimeout(driveTimerRef.current)
      driveTimerRef.current = null
    }
    if (supabase) {
      try { await supabase.auth.signOut() } catch { /* offline safe */ }
    }
    authSessionStorage.setActiveAccountId(null)
    setAccount(null)
    setData(null)
    setShops([])
    setNeedsShopSetup(false)
    setDriveState({ linked: false })
    setDrivePending(false)
    setDriveWarning('')
    setDriveFolderSelectionRequired(false)
    setDriveFolderMissing(null)
  }, [])

  // --- Shop selection & Settings ---
  const selectShop = useCallback(async (shopId: string) => {
    if (!account) return
    const next = await localStorageRepo.getShopData(shopId, account.id)
    if (!next) return
    localStorage.setItem(activeShopKeyForAccount(account.id), shopId)
    setData(next)
  }, [account])

  const createAdditionalShop = useCallback(async (input: {
    name: string
    ownerName: string
    phone: string
    type: ShopType
    customType?: string
    currency?: CurrencyCode
  }) => {
    if (!account) throw new Error('يرجى تسجيل الدخول أولاً.')
    const shop = await createInitialShopForAccount(account, {
      shopName: input.name,
      ownerName: input.ownerName,
      phone: input.phone,
      type: input.type,
      customType: input.customType,
      currency: input.currency ?? 'YER',
    })
    localStorage.setItem(activeShopKeyForAccount(account.id), shop.id)
    const loaded = await localStorageRepo.getShopData(shop.id, account.id)
    setShops(prev => [...prev, shop])
    if (loaded) setData(loaded)
    return shop
  }, [account])

  const updateShopSettings = useCallback((input: {
    name: string
    ownerName: string
    phone: string
    type: ShopType
    customType?: string
    currency: CurrencyCode
  }) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const oldShop = current.shop
      const updatedShop: Shop = {
        ...oldShop,
        name: input.name.trim(),
        ownerName: input.ownerName.trim() || oldShop.ownerName,
        phone: normalizePhoneInput(input.phone),
        type: input.type,
        customType: input.type === 'other' ? input.customType?.trim() : undefined,
        currency: input.currency,
        updatedAt: now,
      }
      const changes: AuditChangeField[] = []
      if (oldShop.name !== updatedShop.name) changes.push({ field: 'اسم المحل', oldValue: oldShop.name, newValue: updatedShop.name })
      if (oldShop.ownerName !== updatedShop.ownerName) changes.push({ field: 'اسم المالك', oldValue: oldShop.ownerName, newValue: updatedShop.ownerName })
      if (oldShop.phone !== updatedShop.phone) changes.push({ field: 'رقم المحل', oldValue: oldShop.phone, newValue: updatedShop.phone })
      if ((oldShop.currency ?? 'YER') !== (updatedShop.currency ?? 'YER')) {
        changes.push({ field: 'العملة', oldValue: oldShop.currency ?? 'YER', newValue: updatedShop.currency ?? 'YER' })
      }
      setShops(list => list.map(s => s.id === updatedShop.id ? updatedShop : s))
      const audit = createAuditEntry(current.shop.id, 'shop', updatedShop.id, 'edit', 'تعديل إعدادات المحل', changes, now)
      return { ...current, shop: updatedShop, auditLogs: [audit, ...(current.auditLogs ?? [])] }
    }, 'تعديل إعدادات المحل')
  }, [mutateData])

  const setCurrency = useCallback((currency: CurrencyCode) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const oldCurrency = current.shop.currency ?? 'YER'
      if (oldCurrency === currency) return current
      const updatedShop: Shop = { ...current.shop, currency, updatedAt: now }
      setShops(list => list.map(item => item.id === updatedShop.id ? updatedShop : item))
      const audit = createAuditEntry(
        current.shop.id,
        'shop',
        updatedShop.id,
        'edit',
        'تغيير عملة المحل',
        [{ field: 'العملة', oldValue: oldCurrency, newValue: currency }],
        now,
      )
      return { ...current, shop: updatedShop, auditLogs: [audit, ...(current.auditLogs ?? [])] }
    }, 'تغيير العملة')
  }, [mutateData])

  // --- Customers ---
  const addCustomer = useCallback(async (input: Omit<Customer, 'id' | 'shopId' | 'createdAt' | 'updatedAt' | 'openingBalance'>) => {
    if (!data) throw new Error('لا يوجد محل نشط.')
    if (!isValidCustomerName(input.name)) throw new Error('أدخل اسم الزبون الكامل')
    const now = new Date().toISOString()
    const customer: Customer = {
      ...input,
      name: input.name.trim(),
      phone: input.phone.trim(),
      id: generateId(),
      shopId: data.shop.id,
      openingBalance: 0,
      createdAt: now,
      updatedAt: now,
    }
    const audit = createAuditEntry(
      data.shop.id,
      'customer',
      customer.id,
      'create',
      `إضافة زبون جديد: ${customer.name}`,
      [{ field: 'الاسم', oldValue: '—', newValue: customer.name }],
      now,
    )
    const nextData: ShopData = {
      ...data,
      customers: [customer, ...data.customers],
      auditLogs: [audit, ...(data.auditLogs ?? [])],
    }
    await localStorageRepo.saveShopData(nextData)
    setData(nextData)
    scheduleDriveAutoSync(data.shop.id, nextData, 'إضافة زبون')
    return customer
  }, [data, scheduleDriveAutoSync])

  const updateCustomer = useCallback((
    customerId: string,
    input: { name: string; phone: string; creditLimit: number; cycle: Customer['cycle']; blocked?: boolean },
  ) => {
    if (!isValidCustomerName(input.name)) throw new Error('أدخل اسم الزبون الكامل')
    const now = new Date().toISOString()
    mutateData(current => {
      const existing = current.customers.find(c => c.id === customerId)
      if (!existing) return current
      const nextName = input.name.trim()
      const nextPhone = input.phone.trim()
      const nextBlocked = input.blocked ?? Boolean(existing.blocked)
      const updatedCustomer: Customer = {
        ...existing,
        name: nextName,
        phone: nextPhone,
        creditLimit: Number(input.creditLimit) || 0,
        cycle: input.cycle,
        blocked: nextBlocked,
        blockedAt: nextBlocked ? (existing.blockedAt ?? now) : undefined,
        updatedAt: now,
      }

      const changes: AuditChangeField[] = []
      if (existing.name !== nextName) changes.push({ field: 'الاسم', oldValue: existing.name, newValue: nextName })
      if (existing.phone !== nextPhone) changes.push({ field: 'رقم الجوال', oldValue: existing.phone || '—', newValue: nextPhone || '—' })
      if (existing.creditLimit !== updatedCustomer.creditLimit) {
        changes.push({ field: 'سقف الدين', oldValue: String(existing.creditLimit), newValue: String(updatedCustomer.creditLimit) })
      }
      if (existing.cycle !== updatedCustomer.cycle) {
        changes.push({ field: 'الدورة', oldValue: existing.cycle === 'weekly' ? 'أسبوعي' : 'شهري', newValue: updatedCustomer.cycle === 'weekly' ? 'أسبوعي' : 'شهري' })
      }
      if (Boolean(existing.blocked) !== nextBlocked) {
        changes.push({ field: 'الحالة', oldValue: existing.blocked ? 'ممنوع من الدين' : 'عادي', newValue: nextBlocked ? 'ممنوع من الدين' : 'عادي' })
      }

      // Cascade name update to any CashSales referencing this customerId
      const nextCashSales = (current.cashSales ?? []).map(sale =>
        sale.customerId === customerId
          ? { ...sale, customerName: nextName, updatedAt: now }
          : sale,
      )

      const audit = createAuditEntry(
        current.shop.id,
        'customer',
        customerId,
        'edit',
        `تعديل بيانات الزبون: ${nextName}`,
        changes,
        now,
      )

      return {
        ...current,
        customers: current.customers.map(c => c.id === customerId ? updatedCustomer : c),
        cashSales: nextCashSales,
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'تعديل بيانات زبون')
  }, [mutateData])

  const deleteCustomer = useCallback((customerId: string) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const target = current.customers.find(c => c.id === customerId)
      if (!target) return current
      const bal = customerBalance(target, current.transactions)
      const cur = current.shop.currency ?? 'YER'
      const audit = createAuditEntry(
        current.shop.id,
        'customer',
        customerId,
        'delete',
        `حذف الزبون «${target.name}»`,
        [
          { field: 'الاسم', oldValue: target.name, newValue: 'محذوف' },
          { field: 'الرصيد المتبقي', oldValue: formatMoney(bal.remaining, cur), newValue: '0' },
        ],
        now,
      )
      return {
        ...current,
        customers: current.customers.filter(c => c.id !== customerId),
        transactions: current.transactions.filter(tx => tx.customerId !== customerId),
        archives: current.archives.filter(a => a.customerId !== customerId),
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'حذف زبون')
  }, [mutateData])

  const toggleCustomerBlocked = useCallback((customerId: string, blocked?: boolean) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const target = current.customers.find(c => c.id === customerId)
      if (!target) return current
      const nextBlocked = blocked ?? !target.blocked
      const audit = createAuditEntry(
        current.shop.id,
        'customer',
        customerId,
        nextBlocked ? 'block' : 'unblock',
        nextBlocked ? `حظر الزبون من الدين: ${target.name}` : `فك الحظر عن الزبون: ${target.name}`,
        [{ field: 'حالة الدين', oldValue: target.blocked ? 'ممنوع' : 'عادي', newValue: nextBlocked ? 'ممنوع' : 'عادي' }],
        now,
      )
      return {
        ...current,
        customers: current.customers.map(customer =>
          customer.id === customerId
            ? { ...customer, blocked: nextBlocked, blockedAt: nextBlocked ? now : undefined, updatedAt: now }
            : customer,
        ),
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'تحديث حالة حظر زبون')
  }, [mutateData])

  // --- Products ---
  const saveProduct = useCallback((input: ProductDraft) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const existing = input.id ? current.products.find(p => p.id === input.id) : undefined
      const product: Product = {
        ...input,
        id: input.id ?? generateId(),
        shopId: current.shop.id,
        updatedAt: now,
      }
      const changes: AuditChangeField[] = []
      if (existing) {
        if (existing.name !== product.name) changes.push({ field: 'اسم المنتج', oldValue: existing.name, newValue: product.name })
        if (existing.price !== product.price) changes.push({ field: 'السعر', oldValue: String(existing.price), newValue: String(product.price) })
        if (existing.stock !== product.stock) changes.push({ field: 'المخزون', oldValue: String(existing.stock ?? '—'), newValue: String(product.stock ?? '—') })
        if (existing.expiryDate !== product.expiryDate) changes.push({ field: 'تاريخ الانتهاء', oldValue: existing.expiryDate ?? '—', newValue: product.expiryDate ?? '—' })
      } else {
        changes.push({ field: 'الاسم', oldValue: '—', newValue: product.name })
        changes.push({ field: 'السعر', oldValue: '—', newValue: String(product.price) })
      }
      const audit = createAuditEntry(
        current.shop.id,
        'product',
        product.id,
        existing ? 'edit' : 'create',
        existing ? `تعديل المنتج: ${product.name}` : `إضافة منتج: ${product.name}`,
        changes,
        now,
      )
      return {
        ...current,
        products: [product, ...current.products.filter(item => item.id !== product.id)],
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'حفظ منتج')
  }, [mutateData])

  const deleteProduct = useCallback((productId: string) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const target = current.products.find(p => p.id === productId)
      if (!target) return current
      const audit = createAuditEntry(
        current.shop.id,
        'product',
        productId,
        'delete',
        `حذف المنتج: ${target.name}`,
        [{ field: 'اسم المنتج', oldValue: target.name, newValue: 'محذوف' }],
        now,
      )
      return {
        ...current,
        products: current.products.filter(p => p.id !== productId),
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'حذف منتج')
  }, [mutateData])

  // --- Transactions (Invoices & Payments/Discounts) ---
  const addTransaction = useCallback((input: {
    customerId?: string
    customerName?: string
    type: Transaction['type']
    invoiceId?: string
    items: Transaction['items']
    amount: number
    discountAmount?: number
    paymentKind?: 'payment' | 'discount'
    note?: string
    createdAt?: string
    transactionId?: string
    invoiceStatus?: InvoiceStatus
    paidAmountOverride?: number
  }) => {
    const now = new Date().toISOString()
    if (!input.transactionId && !input.customerId && (input.type !== 'debt' || !isValidCustomerName(input.customerName ?? ''))) {
      throw new Error(input.type === 'debt' ? 'أدخل اسم الزبون الكامل' : 'اختر زبوناً لتسجيل السداد')
    }

    mutateData(current => {
      const cur = current.shop.currency ?? 'YER'
      // Helper to resolve or create customer by ID/Name
      let customers = current.customers
      let targetCustomerId = input.customerId
      if (!targetCustomerId && input.customerName?.trim()) {
        const cleanName = input.customerName.trim()
        const matched = customers.find(c => normalizeArabicText(c.name) === normalizeArabicText(cleanName))
        if (matched) {
          targetCustomerId = matched.id
        } else {
          const createdCustomer: Customer = {
            id: generateId(),
            shopId: current.shop.id,
            name: cleanName,
            phone: '',
            creditLimit: 0,
            cycle: 'monthly',
            openingBalance: 0,
            createdAt: now,
            updatedAt: now,
          }
          targetCustomerId = createdCustomer.id
          customers = [createdCustomer, ...customers]
        }
      }

      // EDIT EXISTING TRANSACTION
      if (input.transactionId) {
        const existing = current.transactions.find(tx => tx.id === input.transactionId)
        if (!existing) return current
        const resolvedCustomerId = targetCustomerId ?? existing.customerId
        const oldCustomerName = customers.find(c => c.id === existing.customerId)?.name ?? 'زبون'
        const newCustomerName = customers.find(c => c.id === resolvedCustomerId)?.name ?? 'زبون'

        if (existing.type === 'debt') {
          const enrichedItems = enrichItemsCost(input.items, current.products)
          const nextProducts = applyNetStockDiffs(current.products, existing.items, enrichedItems, now)
          const computedAmount = enrichedItems.length
            ? enrichedItems.reduce((sum, item) => sum + item.qty * item.unitPriceAtTime, 0)
            : input.amount

          const updatedInvoice: Transaction = {
            ...existing,
            customerId: resolvedCustomerId,
            items: enrichedItems.map(item => ({ ...item, total: item.qty * item.unitPriceAtTime })),
            amount: computedAmount,
            note: input.note,
            createdAt: input.createdAt ?? existing.createdAt,
            updatedAt: now,
          }

          let nextTransactions = current.transactions.map(tx => {
            if (tx.id === updatedInvoice.id) return updatedInvoice
            if (tx.type === 'payment' && tx.invoiceId === updatedInvoice.id && resolvedCustomerId !== existing.customerId) {
              return { ...tx, customerId: resolvedCustomerId, updatedAt: now }
            }
            return tx
          })

          // Apply explicit invoice status edit if requested (paid / partial / unpaid)
          const changes: AuditChangeField[] = []
          if (oldCustomerName !== newCustomerName) {
            changes.push({ field: 'الزبون', oldValue: oldCustomerName, newValue: newCustomerName })
          }
          if (existing.amount !== updatedInvoice.amount) {
            changes.push({ field: 'إجمالي الفاتورة', oldValue: formatMoney(existing.amount, cur), newValue: formatMoney(updatedInvoice.amount, cur) })
          }
          if (existing.createdAt !== updatedInvoice.createdAt) {
            changes.push({ field: 'تاريخ الفاتورة', oldValue: existing.createdAt.slice(0, 16).replace('T', ' '), newValue: updatedInvoice.createdAt.slice(0, 16).replace('T', ' ') })
          }
          if (JSON.stringify(existing.items) !== JSON.stringify(updatedInvoice.items)) {
            const oldSummary = existing.items.map(i => `${i.productName}(${i.qty}×${i.unitPriceAtTime})`).join('، ') || 'بدون أصناف'
            const newSummary = updatedInvoice.items.map(i => `${i.productName}(${i.qty}×${i.unitPriceAtTime})`).join('، ') || 'بدون أصناف'
            changes.push({ field: 'الأصناف', oldValue: oldSummary, newValue: newSummary })
          }

          if (input.invoiceStatus) {
            const currentSummary = invoiceBalances(
              current.transactions.filter(t => t.customerId === existing.customerId),
            ).find(s => s.invoice.id === existing.id)
            const prevPaid = currentSummary?.paid ?? 0
            const desiredPaid = input.invoiceStatus === 'paid'
              ? updatedInvoice.amount
              : input.invoiceStatus === 'partial'
                ? Math.min(Math.max(0, input.paidAmountOverride ?? prevPaid), updatedInvoice.amount)
                : 0

            if (Math.abs(desiredPaid - prevPaid) > 0.01) {
              nextTransactions = nextTransactions.filter(tx => !(tx.type === 'payment' && tx.invoiceId === updatedInvoice.id))
              if (desiredPaid > 0) {
                const statusPayment: Transaction = {
                  id: generateId(),
                  shopId: current.shop.id,
                  customerId: resolvedCustomerId,
                  invoiceId: updatedInvoice.id,
                  type: 'payment',
                  items: [],
                  amount: desiredPaid,
                  paymentKind: 'payment',
                  note: desiredPaid >= updatedInvoice.amount ? 'سداد الفاتورة (تعديل الحالة)' : 'سداد جزئي (تعديل الحالة)',
                  createdAt: now,
                  updatedAt: now,
                }
                nextTransactions = [statusPayment, ...nextTransactions]
              }
              changes.push({
                field: 'حالة السداد',
                oldValue: formatMoney(prevPaid, cur),
                newValue: formatMoney(desiredPaid, cur),
              })
            }
          }

          const audit = createAuditEntry(
            current.shop.id,
            'invoice',
            updatedInvoice.id,
            'edit',
            `تعديل فاتورة للزبون ${newCustomerName}`,
            changes,
            now,
          )
          return {
            ...current,
            customers,
            products: nextProducts,
            transactions: nextTransactions,
            auditLogs: [audit, ...(current.auditLogs ?? [])],
          }
        }

        // Editing a PAYMENT / DISCOUNT transaction
        const updatedPayment: Transaction = {
          ...existing,
          customerId: resolvedCustomerId,
          invoiceId: input.invoiceId !== undefined ? (input.invoiceId || undefined) : existing.invoiceId,
          items: [],
          amount: Number(input.amount) || 0,
          discountAmount: input.discountAmount !== undefined ? Number(input.discountAmount) || 0 : existing.discountAmount,
          paymentKind: input.paymentKind ?? existing.paymentKind,
          note: input.note,
          createdAt: input.createdAt ?? existing.createdAt,
          updatedAt: now,
        }
        const changes: AuditChangeField[] = []
        if (existing.amount !== updatedPayment.amount) {
          changes.push({ field: 'مبلغ الدفعة', oldValue: formatMoney(existing.amount, cur), newValue: formatMoney(updatedPayment.amount, cur) })
        }
        if ((existing.discountAmount ?? 0) !== (updatedPayment.discountAmount ?? 0)) {
          changes.push({ field: 'مبلغ الخصم', oldValue: formatMoney(existing.discountAmount ?? 0, cur), newValue: formatMoney(updatedPayment.discountAmount ?? 0, cur) })
        }
        if (existing.createdAt !== updatedPayment.createdAt) {
          changes.push({ field: 'تاريخ الدفعة', oldValue: existing.createdAt.slice(0, 16).replace('T', ' '), newValue: updatedPayment.createdAt.slice(0, 16).replace('T', ' ') })
        }
        const audit = createAuditEntry(
          current.shop.id,
          'payment',
          updatedPayment.id,
          'edit',
          `تعديل دفعة/خصم للزبون ${newCustomerName}`,
          changes,
          now,
        )
        return {
          ...current,
          customers,
          transactions: current.transactions.map(tx => tx.id === updatedPayment.id ? updatedPayment : tx),
          auditLogs: [audit, ...(current.auditLogs ?? [])],
        }
      }

      // CREATE NEW TRANSACTION
      if (!targetCustomerId) return current
      const custName = customers.find(c => c.id === targetCustomerId)?.name ?? 'زبون'
      const enrichedItems = enrichItemsCost(input.items, current.products)
      const nextProducts = input.type === 'debt'
        ? applyNetStockDiffs(current.products, [], enrichedItems, now)
        : current.products

      const transactionId = generateId()
      const transaction: Transaction = {
        id: transactionId,
        shopId: current.shop.id,
        customerId: targetCustomerId,
        type: input.type,
        invoiceId: input.invoiceId,
        items: enrichedItems.map(item => ({ ...item, total: item.qty * item.unitPriceAtTime })),
        amount: input.amount,
        discountAmount: input.discountAmount,
        paymentKind: input.paymentKind,
        note: input.note,
        createdAt: input.createdAt ?? now,
        updatedAt: now,
      }

      let nextTransactions = [transaction, ...current.transactions]
      if (input.type === 'debt' && input.invoiceStatus && input.invoiceStatus !== 'unpaid') {
        const paidNow = input.invoiceStatus === 'paid'
          ? input.amount
          : Math.min(Math.max(0, input.paidAmountOverride ?? 0), input.amount)
        if (paidNow > 0) {
          const initialPayment: Transaction = {
            id: generateId(),
            shopId: current.shop.id,
            customerId: targetCustomerId,
            invoiceId: transactionId,
            type: 'payment',
            items: [],
            amount: paidNow,
            paymentKind: 'payment',
            note: paidNow >= input.amount ? 'سداد فوري عند إنشاء الفاتورة' : 'سداد جزئي عند إنشاء الفاتورة',
            createdAt: now,
            updatedAt: now,
          }
          nextTransactions = [initialPayment, ...nextTransactions]
        }
      }

      const audit = createAuditEntry(
        current.shop.id,
        input.type === 'debt' ? 'invoice' : 'payment',
        transactionId,
        'create',
        input.type === 'debt' ? `فاتورة دين للزبون ${custName}` : `دفعة/خصم للزبون ${custName}`,
        [
          { field: 'المبلغ', oldValue: '0', newValue: formatMoney(input.amount, cur) },
          ...((input.discountAmount ?? 0) > 0
            ? [{ field: 'الخصم', oldValue: '0', newValue: formatMoney(input.discountAmount ?? 0, cur) }]
            : []),
        ],
        now,
      )

      return {
        ...current,
        customers,
        products: nextProducts,
        transactions: nextTransactions,
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, input.transactionId ? 'تعديل حركة' : 'إضافة حركة')
  }, [mutateData])

  const deleteTransaction = useCallback((transactionId: string) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const target = current.transactions.find(tx => tx.id === transactionId)
      if (!target) return current
      const cur = current.shop.currency ?? 'YER'
      const custName = current.customers.find(c => c.id === target.customerId)?.name ?? 'زبون'
      const nextProducts = target.type === 'debt'
        ? applyNetStockDiffs(current.products, target.items, [], now)
        : current.products
      const remainingTransactions = current.transactions
        .filter(tx => tx.id !== transactionId)
        .map(tx => tx.invoiceId === transactionId ? { ...tx, invoiceId: undefined, updatedAt: now } : tx)

      const audit = createAuditEntry(
        current.shop.id,
        target.type === 'debt' ? 'invoice' : 'payment',
        transactionId,
        'delete',
        target.type === 'debt' ? `حذف فاتورة دين للزبون ${custName}` : `حذف دفعة للزبون ${custName}`,
        [{ field: 'المبلغ', oldValue: formatMoney(target.amount + (target.discountAmount ?? 0), cur), newValue: 'محذوف' }],
        now,
      )
      return {
        ...current,
        products: nextProducts,
        transactions: remainingTransactions,
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'حذف حركة')
  }, [mutateData])

  // --- Cash Sales ---
  const addCashSale = useCallback((input: {
    customerId?: string
    customerName?: string
    items: TransactionItem[]
    amount: number
    note?: string
    createdAt?: string
  }) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const cur = current.shop.currency ?? 'YER'
      const enrichedItems = enrichItemsCost(input.items, current.products)
      const nextProducts = applyNetStockDiffs(current.products, [], enrichedItems, now)
      const matchedCust = input.customerId
        ? current.customers.find(c => c.id === input.customerId)
        : input.customerName?.trim()
          ? current.customers.find(c => normalizeArabicText(c.name) === normalizeArabicText(input.customerName!))
          : undefined
      const sale: CashSale = {
        id: generateId(),
        shopId: current.shop.id,
        customerId: matchedCust?.id ?? input.customerId,
        customerName: matchedCust?.name ?? (input.customerName?.trim() || undefined),
        items: enrichedItems.map(item => ({ ...item, total: item.qty * item.unitPriceAtTime })),
        amount: input.amount,
        note: input.note,
        createdAt: input.createdAt ?? now,
        updatedAt: now,
      }
      const audit = createAuditEntry(
        current.shop.id,
        'cash_sale',
        sale.id,
        'create',
        `بيع كاش${sale.customerName ? ` (${sale.customerName})` : ''}`,
        [{ field: 'الإجمالي', oldValue: '0', newValue: formatMoney(sale.amount, cur) }],
        now,
      )
      return {
        ...current,
        products: nextProducts,
        cashSales: [sale, ...(current.cashSales ?? [])],
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'تسجيل بيع كاش')
  }, [mutateData])

  const updateCashSale = useCallback((saleId: string, input: {
    customerId?: string
    customerName?: string
    items: TransactionItem[]
    amount: number
    note?: string
    createdAt?: string
  }) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const existing = (current.cashSales ?? []).find(s => s.id === saleId)
      if (!existing) return current
      const cur = current.shop.currency ?? 'YER'
      const enrichedItems = enrichItemsCost(input.items, current.products)
      const nextProducts = applyNetStockDiffs(current.products, existing.items, enrichedItems, now)
      const computedAmount = enrichedItems.length
        ? enrichedItems.reduce((sum, item) => sum + item.qty * item.unitPriceAtTime, 0)
        : input.amount
      const matchedCust = input.customerId
        ? current.customers.find(c => c.id === input.customerId)
        : input.customerName?.trim()
          ? current.customers.find(c => normalizeArabicText(c.name) === normalizeArabicText(input.customerName!))
          : undefined

      const updated: CashSale = {
        ...existing,
        customerId: matchedCust?.id,
        customerName: matchedCust?.name ?? (input.customerName?.trim() || undefined),
        items: enrichedItems.map(item => ({ ...item, total: item.qty * item.unitPriceAtTime })),
        amount: computedAmount,
        note: input.note,
        createdAt: input.createdAt ?? existing.createdAt,
        updatedAt: now,
      }
      const changes: AuditChangeField[] = []
      if (existing.amount !== updated.amount) {
        changes.push({ field: 'إجمالي الكاش', oldValue: formatMoney(existing.amount, cur), newValue: formatMoney(updated.amount, cur) })
      }
      if ((existing.customerName ?? 'زبون نقدي') !== (updated.customerName ?? 'زبون نقدي')) {
        changes.push({ field: 'الزبون', oldValue: existing.customerName ?? 'زبون نقدي', newValue: updated.customerName ?? 'زبون نقدي' })
      }
      const audit = createAuditEntry(current.shop.id, 'cash_sale', saleId, 'edit', 'تعديل فاتورة بيع كاش', changes, now)
      return {
        ...current,
        products: nextProducts,
        cashSales: (current.cashSales ?? []).map(s => s.id === saleId ? updated : s),
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'تعديل فاتورة كاش')
  }, [mutateData])

  const deleteCashSale = useCallback((saleId: string) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const existing = (current.cashSales ?? []).find(s => s.id === saleId)
      if (!existing) return current
      const cur = current.shop.currency ?? 'YER'
      const nextProducts = applyNetStockDiffs(current.products, existing.items, [], now)
      const audit = createAuditEntry(
        current.shop.id,
        'cash_sale',
        saleId,
        'delete',
        'حذف فاتورة بيع كاش',
        [{ field: 'الإجمالي', oldValue: formatMoney(existing.amount, cur), newValue: 'محذوف' }],
        now,
      )
      return {
        ...current,
        products: nextProducts,
        cashSales: (current.cashSales ?? []).filter(s => s.id !== saleId),
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'حذف فاتورة كاش')
  }, [mutateData])

  // --- Suppliers & Supplier Transactions ---
  const addSupplierDebt = useCallback((input: {
    supplierId?: string
    supplierName?: string
    supplierPhone?: string
    amount: number
    items?: TransactionItem[]
    itemsDescription?: string
    note?: string
    createdAt?: string
  }) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const cur = current.shop.currency ?? 'YER'
      const suppliers = current.suppliers ?? []
      let supplierId = input.supplierId
      let nextSuppliers = suppliers
      let resolvedName = input.supplierName?.trim() ?? ''

      if (!supplierId && resolvedName) {
        const existing = suppliers.find(s => normalizeArabicText(s.name) === normalizeArabicText(resolvedName))
        if (existing) {
          supplierId = existing.id
          resolvedName = existing.name
        } else {
          const created: Supplier = {
            id: generateId(),
            shopId: current.shop.id,
            name: resolvedName,
            phone: input.supplierPhone?.trim() || undefined,
            createdAt: now,
            updatedAt: now,
          }
          supplierId = created.id
          nextSuppliers = [created, ...suppliers]
        }
      }
      if (!supplierId) return current
      const finalAmount = input.items?.length
        ? input.items.reduce((sum, item) => sum + item.qty * item.unitPriceAtTime, 0)
        : input.amount
      const tx: SupplierTransaction = {
        id: generateId(),
        shopId: current.shop.id,
        supplierId,
        type: 'debt',
        amount: finalAmount,
        items: input.items?.length ? input.items.map(i => ({ ...i, total: i.qty * i.unitPriceAtTime })) : undefined,
        itemsDescription: input.itemsDescription?.trim() || undefined,
        note: input.note?.trim() || undefined,
        createdAt: input.createdAt ?? now,
        updatedAt: now,
      }
      const audit = createAuditEntry(
        current.shop.id,
        'supplier_tx',
        tx.id,
        'create',
        `فاتورة مورد: ${resolvedName || 'مورد'}`,
        [{ field: 'المبلغ', oldValue: '0', newValue: formatMoney(finalAmount, cur) }],
        now,
      )
      return {
        ...current,
        suppliers: nextSuppliers,
        supplierTransactions: [tx, ...(current.supplierTransactions ?? [])],
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'إضافة فاتورة مورد')
  }, [mutateData])

  const paySupplier = useCallback((input: { supplierId: string; amount: number; note?: string; createdAt?: string }) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const cur = current.shop.currency ?? 'YER'
      const supName = (current.suppliers ?? []).find(s => s.id === input.supplierId)?.name ?? 'مورد'
      const tx: SupplierTransaction = {
        id: generateId(),
        shopId: current.shop.id,
        supplierId: input.supplierId,
        type: 'payment',
        amount: input.amount,
        note: input.note?.trim() || 'سداد للمورد',
        createdAt: input.createdAt ?? now,
        updatedAt: now,
      }
      const audit = createAuditEntry(
        current.shop.id,
        'supplier_tx',
        tx.id,
        'create',
        `سداد للمورد ${supName}`,
        [{ field: 'المبلغ', oldValue: '0', newValue: formatMoney(input.amount, cur) }],
        now,
      )
      return {
        ...current,
        supplierTransactions: [tx, ...(current.supplierTransactions ?? [])],
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'سداد للمورد')
  }, [mutateData])

  const updateSupplier = useCallback((supplierId: string, input: { name: string; phone?: string }) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const existing = (current.suppliers ?? []).find(s => s.id === supplierId)
      if (!existing || !input.name.trim()) return current
      const updated: Supplier = {
        ...existing,
        name: input.name.trim(),
        phone: input.phone?.trim() || undefined,
        updatedAt: now,
      }
      const changes: AuditChangeField[] = []
      if (existing.name !== updated.name) changes.push({ field: 'اسم المورد', oldValue: existing.name, newValue: updated.name })
      if ((existing.phone ?? '') !== (updated.phone ?? '')) changes.push({ field: 'رقم الهاتف', oldValue: existing.phone ?? '—', newValue: updated.phone ?? '—' })
      const audit = createAuditEntry(current.shop.id, 'supplier', supplierId, 'edit', `تعديل المورد: ${updated.name}`, changes, now)
      return {
        ...current,
        suppliers: (current.suppliers ?? []).map(s => s.id === supplierId ? updated : s),
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'تعديل بيانات مورد')
  }, [mutateData])

  const deleteSupplier = useCallback((supplierId: string) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const existing = (current.suppliers ?? []).find(s => s.id === supplierId)
      if (!existing) return current
      const audit = createAuditEntry(
        current.shop.id,
        'supplier',
        supplierId,
        'delete',
        `حذف المورد: ${existing.name}`,
        [{ field: 'المورد', oldValue: existing.name, newValue: 'محذوف' }],
        now,
      )
      return {
        ...current,
        suppliers: (current.suppliers ?? []).filter(s => s.id !== supplierId),
        supplierTransactions: (current.supplierTransactions ?? []).filter(t => t.supplierId !== supplierId),
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'حذف مورد')
  }, [mutateData])

  const updateSupplierTransaction = useCallback((txId: string, input: {
    amount: number
    items?: TransactionItem[]
    itemsDescription?: string
    note?: string
    createdAt?: string
  }) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const existing = (current.supplierTransactions ?? []).find(t => t.id === txId)
      if (!existing) return current
      const cur = current.shop.currency ?? 'YER'
      const supName = (current.suppliers ?? []).find(s => s.id === existing.supplierId)?.name ?? 'مورد'
      const finalAmount = existing.type === 'debt' && input.items?.length
        ? input.items.reduce((sum, item) => sum + item.qty * item.unitPriceAtTime, 0)
        : input.amount
      const updated: SupplierTransaction = {
        ...existing,
        amount: finalAmount,
        items: existing.type === 'debt' && input.items?.length
          ? input.items.map(i => ({ ...i, total: i.qty * i.unitPriceAtTime }))
          : undefined,
        itemsDescription: input.itemsDescription?.trim() || undefined,
        note: input.note?.trim() || undefined,
        createdAt: input.createdAt ?? existing.createdAt,
        updatedAt: now,
      }
      const changes: AuditChangeField[] = []
      if (existing.amount !== updated.amount) {
        changes.push({ field: 'المبلغ', oldValue: formatMoney(existing.amount, cur), newValue: formatMoney(updated.amount, cur) })
      }
      if (existing.createdAt !== updated.createdAt) {
        changes.push({ field: 'التاريخ', oldValue: existing.createdAt.slice(0, 16).replace('T', ' '), newValue: updated.createdAt.slice(0, 16).replace('T', ' ') })
      }
      const audit = createAuditEntry(
        current.shop.id,
        'supplier_tx',
        txId,
        'edit',
        `تعديل ${existing.type === 'debt' ? 'فاتورة' : 'دفعة'} للمورد ${supName}`,
        changes,
        now,
      )
      return {
        ...current,
        supplierTransactions: (current.supplierTransactions ?? []).map(t => t.id === txId ? updated : t),
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'تعديل حركة مورد')
  }, [mutateData])

  const deleteSupplierTransaction = useCallback((txId: string) => {
    const now = new Date().toISOString()
    mutateData(current => {
      const existing = (current.supplierTransactions ?? []).find(t => t.id === txId)
      if (!existing) return current
      const cur = current.shop.currency ?? 'YER'
      const supName = (current.suppliers ?? []).find(s => s.id === existing.supplierId)?.name ?? 'مورد'
      const audit = createAuditEntry(
        current.shop.id,
        'supplier_tx',
        txId,
        'delete',
        `حذف ${existing.type === 'debt' ? 'فاتورة' : 'دفعة'} للمورد ${supName}`,
        [{ field: 'المبلغ', oldValue: formatMoney(existing.amount, cur), newValue: 'محذوف' }],
        now,
      )
      return {
        ...current,
        supplierTransactions: (current.supplierTransactions ?? []).filter(t => t.id !== txId),
        auditLogs: [audit, ...(current.auditLogs ?? [])],
      }
    }, 'حذف حركة مورد')
  }, [mutateData])

  // --- Close Cycle ---
  const closeCustomerCycle = useCallback((customerId: string, balance: { debt: number; paid: number; remaining: number }) => {
    if (!data) return
    const now = new Date().toISOString()
    const customer = data.customers.find(item => item.id === customerId)
    const start = customer?.cycleStartedAt ?? customer?.createdAt ?? now
    const archive: ArchiveCycle = { id: generateId(), shopId: data.shop.id, customerId, from: start, to: now, ...balance, closedAt: now }
    mutateData(current => ({
      ...current,
      archives: [archive, ...current.archives],
      customers: current.customers.map(c => c.id === customerId ? { ...c, openingBalance: balance.remaining, cycleStartedAt: now, updatedAt: now } : c),
    }), 'إغلاق دورة حساب')
  }, [data, mutateData])

  // --- Backup & Restore (Section 3) ---
  const downloadBackup = useCallback(() => {
    if (!data) return ''
    return triggerBackupDownload(data)
  }, [data])

  const restoreBackupWithMode = useCallback(async (rawText: string, mode: 'merge' | 'replace', sourceLabel = 'ملف محلي') => {
    if (!data) throw new Error('لا يوجد محل نشط.')
    const parsed = parseBackupFile(rawText, data.shop)
    const now = new Date().toISOString()

    if (mode === 'replace') {
      const audit = createAuditEntry(
        data.shop.id,
        'backup',
        sourceLabel,
        'restore',
        `استبدال بيانات المحل من نسخة احتياطية (${sourceLabel})`,
        [
          { field: 'الزبائن', oldValue: String(data.customers.length), newValue: String(parsed.customersCount) },
          { field: 'العمليات', oldValue: String(data.transactions.length), newValue: String(parsed.invoicesCount + parsed.paymentsCount) },
        ],
        now,
      )
      const nextData: ShopData = {
        ...parsed.shopData,
        auditLogs: [audit, ...(parsed.shopData.auditLogs ?? [])],
      }
      await localStorageRepo.replaceShopData(nextData)
      setShops(list => list.map(item => item.id === nextData.shop.id ? nextData.shop : item))
      setData(nextData)
      scheduleDriveAutoSync(nextData.shop.id, nextData, 'استعادة نسخة احتياطية')
      return {
        mode,
        customersCount: parsed.customersCount,
        transactionsCount: parsed.invoicesCount + parsed.paymentsCount,
        skippedDuplicates: 0,
      }
    }

    const mergeResult = mergeBackupIntoShopData(data, parsed.shopData)
    const audit = createAuditEntry(
      data.shop.id,
      'backup',
      sourceLabel,
      'restore',
      `دمج نسخة احتياطية (${sourceLabel})`,
      [
        { field: 'زبائن مضافون', oldValue: '0', newValue: String(mergeResult.addedCustomers) },
        { field: 'مكررات متجاهلة', oldValue: '0', newValue: String(mergeResult.skippedDuplicateCustomers) },
        { field: 'عمليات مضافة', oldValue: '0', newValue: String(mergeResult.addedTransactions) },
      ],
      now,
    )
    const nextData: ShopData = {
      ...mergeResult.merged,
      auditLogs: [audit, ...(mergeResult.merged.auditLogs ?? [])],
    }
    await localStorageRepo.saveShopData(nextData)
    setData(nextData)
    scheduleDriveAutoSync(nextData.shop.id, nextData, 'دمج نسخة احتياطية')
    return {
      mode,
      customersCount: mergeResult.addedCustomers,
      transactionsCount: mergeResult.addedTransactions,
      skippedDuplicates: mergeResult.skippedDuplicateCustomers,
    }
  }, [data, scheduleDriveAutoSync])

  // --- Account Import (Section 4-ب) ---
  const applyAccountImport = useCallback(async (rows: ImportedRowRecord[], sourceFileName: string, sourceOrigin: 'drive' | 'local') => {
    if (!data) throw new Error('لا يوجد محل نشط.')
    const res = executeAccountImport(data, rows, sourceFileName, sourceOrigin)
    await localStorageRepo.saveShopData(res.nextData)
    setData(res.nextData)
    scheduleDriveAutoSync(res.nextData.shop.id, res.nextData, `استيراد ${sourceFileName}`)
    return res
  }, [data, scheduleDriveAutoSync])

  // --- Reset Shop Clean ---
  const resetShopToEmpty = useCallback(async () => {
    if (!data) return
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
      auditLogs: [],
    }
    await localStorageRepo.replaceShopData(cleanData)
    localStorage.removeItem(`daftar-ai-action-history:${data.shop.id}`)
    setData(cleanData)
    scheduleDriveAutoSync(cleanData.shop.id, cleanData, 'تصفير الدفتر')
  }, [data, scheduleDriveAutoSync])

  // --- Google Drive Actions (Section 4) ---
  const setDriveSyncFolder = useCallback((folder: { id: string; name: string }) => {
    const current = dataRef.current
    if (!current) return
    const now = new Date().toISOString()
    const prevFolderName = current.shop.driveFolderName ?? 'غير محدد'
    const updatedShop: Shop = {
      ...current.shop,
      driveFolderId: folder.id,
      driveFolderName: folder.name,
      updatedAt: now,
    }
    const audit = createAuditEntry(
      current.shop.id,
      'shop',
      updatedShop.id,
      'edit',
      `اختيار مجلد Google Drive للمزامنة: ${folder.name}`,
      [{ field: 'مجلد Drive', oldValue: prevFolderName, newValue: folder.name }],
      now,
    )
    const nextSnapshot: ShopData = {
      ...current,
      shop: updatedShop,
      auditLogs: [audit, ...(current.auditLogs ?? [])],
    }
    setShops(list => list.map(s => s.id === updatedShop.id ? updatedShop : s))
    setData(nextSnapshot)
    dataRef.current = nextSnapshot

    const nextDrive: GoogleDriveLinkState = {
      ...driveStateRef.current,
      folderId: folder.id,
      folderName: folder.name,
    }
    writeDriveLinkState(current.shop.id, nextDrive)
    driveStateRef.current = nextDrive
    setDriveState(nextDrive)
    setDriveFolderSelectionRequired(false)
    setDriveFolderMissing(null)
    setDriveWarning('')

    const queue = readDriveQueueState(current.shop.id)
    if (queue?.dirty && navigator.onLine && nextDrive.linked && nextDrive.accessToken && !nextDrive.tokenExpired) {
      void performDriveBackupUpload(nextSnapshot, nextDrive)
    }
  }, [performDriveBackupUpload])

  const createAndSelectDriveFolder = useCallback(async (folderName: string): Promise<DriveFolderEntry> => {
    const created = await createDriveFolder(driveStateRef.current, folderName)
    setDriveSyncFolder({ id: created.id, name: created.name })
    return created
  }, [setDriveSyncFolder])

  const fetchDriveFolders = useCallback(async (): Promise<DriveFolderEntry[]> => {
    if (!data) return []
    try {
      return await listDriveFolders(driveStateRef.current)
    } catch (issue) {
      if (issue instanceof DriveTokenExpiredError) {
        const expired = { ...driveStateRef.current, accessToken: undefined, tokenExpired: true }
        writeDriveLinkState(data.shop.id, expired)
        setDriveState(expired)
        setDriveWarning(issue.message)
      }
      throw issue
    }
  }, [data])

  const connectDrive = useCallback(async (options?: { fullDriveAccess?: boolean; skipFolderPrompt?: boolean }) => {
    if (!data) throw new Error('لا يوجد محل نشط.')
    const baseState: GoogleDriveLinkState = {
      ...driveStateRef.current,
      folderId: data.shop.driveFolderId ?? driveStateRef.current.folderId,
      folderName: data.shop.driveFolderName ?? driveStateRef.current.folderName,
    }
    const nextState = await connectGoogleDriveAccount(data.shop.id, baseState, options)
    driveStateRef.current = nextState
    setDriveState(nextState)
    setDriveWarning('')

    const hasChosenFolder = Boolean(data.shop.driveFolderId || nextState.folderId)
    if (!hasChosenFolder && !options?.skipFolderPrompt) {
      setDriveFolderSelectionRequired(true)
      return nextState
    }

    // If folder is already selected and there are queued offline operations, flush immediately
    const queue = readDriveQueueState(data.shop.id)
    if (hasChosenFolder && queue?.dirty && navigator.onLine) {
      await performDriveBackupUpload(data, nextState)
    }
    return nextState
  }, [data, performDriveBackupUpload])

  const disconnectDrive = useCallback(() => {
    if (!data) return
    const empty = disconnectGoogleDriveAccount(data.shop.id, driveState)
    setDriveState(empty)
    setDrivePending(false)
    setDriveWarning('')
    setDriveFolderSelectionRequired(false)
    setDriveFolderMissing(null)
  }, [data, driveState])

  const uploadDriveNow = useCallback(async () => {
    if (!data) throw new Error('لا يوجد محل نشط.')
    if (!driveState.linked) throw new Error('اربط حساب قوقل أولاً.')
    if (driveState.tokenExpired || !driveState.accessToken) {
      throw new DriveTokenExpiredError()
    }
    if (!(data.shop.driveFolderId || driveState.folderId)) {
      setDriveFolderSelectionRequired(true)
      throw new DriveFolderNotSelectedError()
    }
    setDriveSyncing(true)
    try {
      const res = await uploadShopBackupToDrive(data, driveState)
      setDriveState(res.nextState)
      setDrivePending(false)
      setDriveWarning('')
      setDriveFolderMissing(null)
      return res
    } catch (issue) {
      if (issue instanceof DriveTokenExpiredError) {
        const expired = { ...driveState, accessToken: undefined, tokenExpired: true }
        writeDriveLinkState(data.shop.id, expired)
        setDriveState(expired)
        setDriveWarning(issue.message)
      } else if (issue instanceof DriveFolderMissingError) {
        setDriveFolderMissing({ folderId: issue.folderId, folderName: issue.folderName })
        setDriveWarning(issue.message)
      } else if (issue instanceof DriveFolderNotSelectedError) {
        setDriveFolderSelectionRequired(true)
      }
      throw issue
    } finally {
      setDriveSyncing(false)
    }
  }, [data, driveState])

  const fetchDriveBackups = useCallback(async (): Promise<DriveBackupEntry[]> => {
    if (!data) return []
    const folderId = data.shop.driveFolderId ?? driveState.folderId
    const folderName = data.shop.driveFolderName ?? driveState.folderName
    if (!folderId) {
      setDriveFolderSelectionRequired(true)
      throw new DriveFolderNotSelectedError()
    }
    try {
      return await listDriveBackups(driveState, folderId, folderName)
    } catch (issue) {
      if (issue instanceof DriveTokenExpiredError) {
        const expired = { ...driveState, accessToken: undefined, tokenExpired: true }
        writeDriveLinkState(data.shop.id, expired)
        setDriveState(expired)
        setDriveWarning(issue.message)
      } else if (issue instanceof DriveFolderMissingError) {
        setDriveFolderMissing({ folderId: issue.folderId, folderName: issue.folderName })
        setDriveWarning(issue.message)
      }
      throw issue
    }
  }, [data, driveState])

  const fetchDriveBackupText = useCallback(async (fileId: string): Promise<string> => {
    if (!data) throw new Error('لا يوجد محل نشط.')
    try {
      return await downloadDriveFileText(fileId, driveState)
    } catch (issue) {
      if (issue instanceof DriveTokenExpiredError) {
        const expired = { ...driveState, accessToken: undefined, tokenExpired: true }
        writeDriveLinkState(data.shop.id, expired)
        setDriveState(expired)
        setDriveWarning(issue.message)
      }
      throw issue
    }
  }, [data, driveState])

  const totals = useMemo(() => {
    if (!data) return { debt: 0, paid: 0, remaining: 0 }
    return data.customers.reduce((sum, customer) => {
      const bal = customerBalance(customer, data.transactions)
      return { debt: sum.debt + bal.debt, paid: sum.paid + bal.paid, remaining: sum.remaining + bal.remaining }
    }, { debt: 0, paid: 0, remaining: 0 })
  }, [data])

  const dashboardMetrics = useMemo(
    () => data ? computeDashboardMetrics(data.customers, data.transactions) : { todayDebts: 0, monthDebts: 0, monthPaid: 0, totalRemaining: 0, overdue30: [] },
    [data],
  )

  const topSyncBadge: TopSyncBadgeState = useMemo(() => {
    if (!isOnline) return 'offline'
    if (driveSyncing) return 'syncing'
    if (driveState.linked && driveState.tokenExpired) return 'token_expired'
    if (driveState.linked && !drivePending) return 'synced'
    if (syncState === 'synced' && !drivePending) return 'synced'
    if (syncState === 'error') return 'error'
    return drivePending && driveState.linked ? 'syncing' : 'local'
  }, [drivePending, driveState.linked, driveState.tokenExpired, driveSyncing, isOnline, syncState])

  return {
    account,
    data,
    shops,
    ready,
    needsShopSetup,
    startupError,
    authGoogleConfigError,
    clearAuthGoogleConfigError: () => setAuthGoogleConfigError(null),
    syncState,
    topSyncBadge,
    isOnline,
    errorMessage,
    driveState,
    driveSyncing,
    drivePending,
    driveWarning,
    driveFolderSelectionRequired,
    driveFolderMissing,
    totals,
    dashboardMetrics,
    signUpWithPhone,
    signInWithPhone,
    signInWithGoogle,
    completeInitialShopSetup,
    signOut,
    selectShop,
    createAdditionalShop,
    updateShopSettings,
    setCurrency,
    downloadBackup,
    restoreBackupWithMode,
    applyAccountImport,
    connectDrive,
    disconnectDrive,
    setDriveSyncFolder,
    createAndSelectDriveFolder,
    fetchDriveFolders,
    openDriveFolderPicker: () => setDriveFolderSelectionRequired(true),
    dismissDriveFolderPicker: () => setDriveFolderSelectionRequired(false),
    dismissDriveMissingFolder: () => setDriveFolderMissing(null),
    uploadDriveNow,
    fetchDriveBackups,
    fetchDriveBackupText,
    addCustomer,
    updateCustomer,
    deleteCustomer,
    toggleCustomerBlocked,
    saveProduct,
    deleteProduct,
    addTransaction,
    deleteTransaction,
    addCashSale,
    updateCashSale,
    deleteCashSale,
    addSupplierDebt,
    paySupplier,
    updateSupplier,
    deleteSupplier,
    updateSupplierTransaction,
    deleteSupplierTransaction,
    closeCustomerCycle,
    resetShopToEmpty,
  }
}
