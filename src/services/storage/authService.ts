import { normalizeDigits } from '../customers/customerName'
import type { CurrencyCode, Shop, ShopData, ShopType, UserAccount } from '../../types/ledger.types'
import { generateId } from '../../utils/id'
import { localStorageRepo } from './localStorageRepo'
import { supabase } from './supabaseClient'
import { arabicErrorMessage } from './errorMessages'
import { getGoogleClientId, loadGoogleGsiScript } from '../drive/googleDriveService'

const ACTIVE_ACCOUNT_KEY = 'daftar-v2-active-account'

export const normalizePhoneInput = (raw: string): string =>
  normalizeDigits(raw.trim()).replace(/[\s()-]/g, '')

export const canonicalPhoneKey = (raw: string): string => {
  const cleaned = normalizePhoneInput(raw).replace(/^\+/, '').replace(/^00/, '')
  return cleaned.replace(/\D/g, '')
}

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')

const randomSalt = (): string => {
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  return toHex(bytes)
}

// Pure-TS SHA-256 fallback for non-HTTPS LAN testing where crypto.subtle is unavailable
const sha256Fallback = (input: string): string => {
  const utf8 = new TextEncoder().encode(input)
  const k = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ])
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ])
  const bitLen = utf8.length * 8
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64
  const padded = new Uint8Array(paddedLen)
  padded.set(utf8)
  padded[utf8.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  const w = new Uint32Array(64)
  const rotr = (v: number, n: number) => (v >>> n) | (v << (32 - n))

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false)
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, hh] = h
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (hh + S1 + ch + k[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0
      hh = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }
    h[0] = (h[0] + a) >>> 0
    h[1] = (h[1] + b) >>> 0
    h[2] = (h[2] + c) >>> 0
    h[3] = (h[3] + d) >>> 0
    h[4] = (h[4] + e) >>> 0
    h[5] = (h[5] + f) >>> 0
    h[6] = (h[6] + g) >>> 0
    h[7] = (h[7] + hh) >>> 0
  }
  return Array.from(h, val => val.toString(16).padStart(8, '0')).join('')
}

const hashPassword = async (salt: string, password: string): Promise<string> => {
  const text = `${salt}:${password}`
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    return toHex(new Uint8Array(digest))
  }
  return sha256Fallback(text)
}

export const authSessionStorage = {
  getActiveAccountId(): string | null {
    return localStorage.getItem(ACTIVE_ACCOUNT_KEY)
  },
  setActiveAccountId(id: string | null): void {
    if (id) localStorage.setItem(ACTIVE_ACCOUNT_KEY, id)
    else localStorage.removeItem(ACTIVE_ACCOUNT_KEY)
  },
}

export interface SignUpWithPhoneInput {
  shopName: string
  ownerName: string
  phone: string
  email?: string
  password: string
  type: ShopType
  customType?: string
  currency: CurrencyCode
}

export interface SignUpResult {
  account: UserAccount
  shop: Shop
  needsOtpVerification: boolean
}

export const registerWithPhone = async (input: SignUpWithPhoneInput): Promise<SignUpResult> => {
  const cleanPhone = canonicalPhoneKey(input.phone)
  if (cleanPhone.length < 7) {
    throw new Error('أدخل رقم جوال صحيحاً (7 أرقام على الأقل).')
  }
  if (input.password.length < 6) {
    throw new Error('كلمة المرور يجب أن تكون 6 أحرف على الأقل.')
  }

  const existingLocal = await localStorageRepo.getAccountByPhone(cleanPhone)
  if (existingLocal) {
    throw new Error('رقم الجوال مسجل مسبقاً على هذا الجهاز، سجّل الدخول بدلاً من إنشاء حساب جديد.')
  }

  const now = new Date().toISOString()
  const salt = randomSalt()
  const passwordHash = await hashPassword(salt, input.password)
  let accountId = generateId()
  let supabaseUserId: string | undefined
  let needsOtpVerification = false

  if (supabase && navigator.onLine) {
    const formattedPhone = input.phone.trim().startsWith('+') ? normalizePhoneInput(input.phone) : cleanPhone
    const { data: authData, error } = await supabase.auth.signUp({
      phone: formattedPhone,
      password: input.password,
      options: {
        data: {
          owner_name: input.ownerName.trim(),
          shop_name: input.shopName.trim(),
          email: input.email?.trim() || undefined,
        },
      },
    })
    if (error) {
      throw new Error(arabicErrorMessage(error, 'تعذّر إنشاء الحساب السحابي.'))
    }
    if (authData.user?.id) {
      accountId = authData.user.id
      supabaseUserId = authData.user.id
    }
    if (!authData.session) {
      needsOtpVerification = true
    }
  }

  const account: UserAccount = {
    id: accountId,
    authProvider: 'phone',
    phone: cleanPhone,
    email: input.email?.trim().toLowerCase() || undefined,
    ownerName: input.ownerName.trim(),
    passwordHash,
    passwordSalt: salt,
    supabaseUserId,
    createdAt: now,
    updatedAt: now,
  }

  const shop: Shop = {
    id: generateId(),
    name: input.shopName.trim(),
    ownerName: input.ownerName.trim(),
    phone: normalizePhoneInput(input.phone),
    email: account.email,
    type: input.type,
    customType: input.type === 'other' ? input.customType?.trim() : undefined,
    currency: input.currency,
    ownerId: account.id,
    createdAt: now,
    updatedAt: now,
  }

  const emptyData: ShopData = {
    shop,
    customers: [],
    products: [],
    transactions: [],
    archives: [],
    suppliers: [],
    supplierTransactions: [],
    cashSales: [],
    auditLogs: [],
  }

  await localStorageRepo.saveAccount(account)
  await localStorageRepo.saveShopData(emptyData)
  authSessionStorage.setActiveAccountId(account.id)

  return { account, shop, needsOtpVerification }
}

export const loginWithPhone = async (phone: string, password: string): Promise<UserAccount> => {
  const cleanPhone = canonicalPhoneKey(phone)
  if (!cleanPhone || !password) {
    throw new Error('أدخل رقم الجوال وكلمة المرور.')
  }

  if (supabase && navigator.onLine) {
    const formattedPhone = phone.trim().startsWith('+') ? normalizePhoneInput(phone) : cleanPhone
    const { data, error } = await supabase.auth.signInWithPassword({
      phone: formattedPhone,
      password,
    })
    if (!error && data.user) {
      const now = new Date().toISOString()
      const existing = await localStorageRepo.getAccountBySupabaseId(data.user.id)
        ?? await localStorageRepo.getAccountByPhone(cleanPhone)
      const salt = existing?.passwordSalt ?? randomSalt()
      const passwordHash = await hashPassword(salt, password)
      const account: UserAccount = {
        id: data.user.id,
        authProvider: 'phone',
        phone: cleanPhone,
        email: data.user.email ?? existing?.email,
        ownerName: (data.user.user_metadata?.owner_name as string | undefined) ?? existing?.ownerName ?? 'مالك المحل',
        passwordHash,
        passwordSalt: salt,
        supabaseUserId: data.user.id,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      }
      await localStorageRepo.saveAccount(account)
      authSessionStorage.setActiveAccountId(account.id)
      return account
    }

    // Check if local-only account exists when Supabase doesn't have it or failed
    const localAcc = await localStorageRepo.getAccountByPhone(cleanPhone)
    if (localAcc && !localAcc.supabaseUserId) {
      const candidateHash = await hashPassword(localAcc.passwordSalt ?? '', password)
      if (candidateHash !== localAcc.passwordHash) {
        throw new Error('رقم الجوال أو كلمة المرور غير صحيحة.')
      }
      authSessionStorage.setActiveAccountId(localAcc.id)
      return localAcc
    }

    if (error) {
      throw new Error(arabicErrorMessage(error, 'رقم الجوال أو كلمة المرور غير صحيحة.'))
    }
  }

  // Offline or non-Supabase mode
  const account = await localStorageRepo.getAccountByPhone(cleanPhone)
  if (!account || !account.passwordHash || !account.passwordSalt) {
    throw new Error('لا يوجد حساب مسجل بهذا الرقم على هذا الجهاز. أنشئ حساباً جديداً أولاً.')
  }
  const candidateHash = await hashPassword(account.passwordSalt, password)
  if (candidateHash !== account.passwordHash) {
    throw new Error('رقم الجوال أو كلمة المرور غير صحيحة.')
  }
  authSessionStorage.setActiveAccountId(account.id)
  return account
}

export const loginWithGoogleAccount = async (): Promise<{ account: UserAccount; redirected?: boolean } | { needsGoogleClientId: true }> => {
  if (supabase) {
    if (!navigator.onLine) {
      throw new Error('يلزم اتصال بالإنترنت لتسجيل الدخول بحساب قوقل.')
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    })
    if (error) throw new Error(arabicErrorMessage(error, 'تعذّر بدء تسجيل الدخول بحساب قوقل.'))
    // Redirect flow started; caller shouldn't mutate local session yet
    return {
      account: {
        id: 'pending-oauth-redirect',
        authProvider: 'google',
        ownerName: '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      redirected: true,
    }
  }

  const clientId = getGoogleClientId()
  if (!clientId) {
    return { needsGoogleClientId: true }
  }
  if (!navigator.onLine) {
    throw new Error('يلزم اتصال بالإنترنت لتسجيل الدخول بحساب قوقل لأول مرة.')
  }

  await loadGoogleGsiScript()
  const oauth2 = window.google?.accounts?.oauth2
  if (!oauth2) {
    throw new Error('تعذّر تحميل مكتبة قوقل للمصادقة.')
  }

  const token = await new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: 'openid email profile',
      prompt: 'select_account',
      callback: response => {
        if (response.error || !response.access_token) {
          reject(new Error(response.error_description || 'تم إلغاء تسجيل الدخول بحساب قوقل.'))
          return
        }
        resolve(response.access_token)
      },
      error_callback: err => {
        reject(new Error(err.message || 'تعذّر فتح نافذة تسجيل الدخول بحساب قوقل.'))
      },
    })
    client.requestAccessToken({ prompt: 'select_account' })
  })

  const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!userRes.ok) {
    throw new Error('تعذّر جلب بيانات حساب قوقل.')
  }
  const profile = (await userRes.json()) as { sub: string; email?: string; name?: string }
  const existing = await localStorageRepo.getAccountByGoogleSub(profile.sub)
    ?? (profile.email ? await localStorageRepo.getAccountByEmail(profile.email) : undefined)
  const now = new Date().toISOString()
  const account: UserAccount = existing
    ? {
        ...existing,
        email: profile.email?.toLowerCase() ?? existing.email,
        ownerName: profile.name?.trim() || existing.ownerName,
        googleSub: profile.sub,
        updatedAt: now,
      }
    : {
        id: `google-${profile.sub}`,
        authProvider: 'google',
        email: profile.email?.toLowerCase(),
        ownerName: profile.name?.trim() || profile.email || 'مالك المحل',
        googleSub: profile.sub,
        createdAt: now,
        updatedAt: now,
      }

  await localStorageRepo.saveAccount(account)
  authSessionStorage.setActiveAccountId(account.id)
  return { account }
}

export const createInitialShopForAccount = async (
  account: UserAccount,
  input: {
    shopName: string
    ownerName: string
    phone: string
    type: ShopType
    customType?: string
    currency: CurrencyCode
  },
): Promise<Shop> => {
  const now = new Date().toISOString()
  const shop: Shop = {
    id: generateId(),
    name: input.shopName.trim(),
    ownerName: input.ownerName.trim() || account.ownerName,
    phone: normalizePhoneInput(input.phone),
    email: account.email,
    type: input.type,
    customType: input.type === 'other' ? input.customType?.trim() : undefined,
    currency: input.currency,
    ownerId: account.id,
    createdAt: now,
    updatedAt: now,
  }
  const emptyData: ShopData = {
    shop,
    customers: [],
    products: [],
    transactions: [],
    archives: [],
    suppliers: [],
    supplierTransactions: [],
    cashSales: [],
    auditLogs: [],
  }
  await localStorageRepo.saveShopData(emptyData)
  return shop
}
