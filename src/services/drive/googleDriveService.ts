import type { GoogleDriveLinkState, ShopData } from '../../types/ledger.types'
import { buildBackupPayload, formatBackupTimestampFileName } from '../storage/backupService'

const GOOGLE_DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
const GOOGLE_DRIVE_FULL_SCOPE = 'https://www.googleapis.com/auth/drive'
const GOOGLE_CLIENT_ID_KEY = 'daftar-google-client-id'
const GOOGLE_VERIFIED_CLIENT_KEY = 'daftar-google-verified-client'
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client'

export const GOOGLE_CLIENT_ID_SETUP_MESSAGE =
  'لم يتم إعداد Google Client ID. اذهب إلى Google Cloud Console > Credentials > أنشئ OAuth Client ID من نوع Web، وأضف رابط موقعك في Authorized JavaScript origins، ثم الصق الـ Client ID هنا'

export type GoogleClientConfigReason =
  | 'missing'
  | 'invalid_format'
  | 'invalid_client'
  | 'origin_mismatch'
  | 'popup_closed'

export class GoogleClientConfigError extends Error {
  reason: GoogleClientConfigReason
  technicalDetail?: string

  constructor(reason: GoogleClientConfigReason, technicalDetail?: string) {
    super(GOOGLE_CLIENT_ID_SETUP_MESSAGE)
    this.name = 'GoogleClientConfigError'
    this.reason = reason
    this.technicalDetail = technicalDetail
  }
}

export class DriveTokenExpiredError extends Error {
  constructor(message = 'انتهت صلاحية ربط حساب قوقل (Drive). يرجى إعادة الربط للمتابعة.') {
    super(message)
    this.name = 'DriveTokenExpiredError'
  }
}

export class DriveFolderNotSelectedError extends Error {
  constructor(message = 'لم يتم اختيار مجلد المزامنة في Google Drive بعد.') {
    super(message)
    this.name = 'DriveFolderNotSelectedError'
  }
}

export class DriveFolderMissingError extends Error {
  folderId: string
  folderName: string

  constructor(folderId: string, folderName: string) {
    super(`المجلد المختار «${folderName || folderId}» غير موجود أو تم حذفه في Google Drive.`)
    this.name = 'DriveFolderMissingError'
    this.folderId = folderId
    this.folderName = folderName || 'المجلد المختار'
  }
}

export interface DriveFolderEntry {
  id: string
  name: string
  modifiedTime: string
  isRoot?: boolean
}

export interface DriveBackupEntry {
  id: string
  name: string
  size: number
  modifiedTime: string
}

export interface DriveImportFileEntry {
  id: string
  name: string
  extension: 'csv' | 'xlsx' | 'json'
  size: number
  modifiedTime: string
  folderId: string
  folderName: string
}

export interface DriveSyncQueueState {
  dirty: boolean
  pendingCount: number
  queuedAt: string
  lastReason?: string
}

const driveStateKey = (shopId: string) => `daftar-drive-link:${shopId}`
const driveQueueKey = (shopId: string) => `daftar-drive-queue:${shopId}`
const driveSkippedKey = (shopId: string) => `daftar-drive-skipped:${shopId}`

export const readDriveSyncSkipped = (shopId: string): boolean => {
  if (typeof localStorage === 'undefined') return false
  try {
    return localStorage.getItem(driveSkippedKey(shopId)) === '1'
  } catch {
    return false
  }
}

export const writeDriveSyncSkipped = (shopId: string, skipped: boolean): void => {
  if (typeof localStorage === 'undefined') return
  try {
    if (skipped) localStorage.setItem(driveSkippedKey(shopId), '1')
    else localStorage.removeItem(driveSkippedKey(shopId))
  } catch {
    // ignore storage errors
  }
}

export const sanitizeGoogleClientId = (raw: string): string =>
  raw.trim().replace(/^["']+|["']+$/g, '').trim()

export const isValidGoogleClientIdFormat = (clientId: string): boolean => {
  const clean = sanitizeGoogleClientId(clientId)
  if (!clean) return false
  const lower = clean.toLowerCase()
  if (
    lower.includes('your-google-oauth-client-id') ||
    lower.includes('your-client-id') ||
    lower.includes('placeholder') ||
    lower.includes('example') ||
    lower.includes('changeme')
  ) {
    return false
  }
  return /^\d{6,}-[a-z0-9._-]+\.apps\.googleusercontent\.com$/i.test(clean)
}

export const isGoogleClientErrorText = (...parts: Array<string | undefined | null>): boolean => {
  const joined = parts
    .filter((p): p is string => Boolean(p && p.trim()))
    .join(' ')
    .toLowerCase()
  if (!joined) return false
  return (
    joined.includes('invalid_client') ||
    joined.includes('oauth client was not found') ||
    joined.includes('client was not found') ||
    joined.includes('unauthorized_client') ||
    joined.includes('deleted_client') ||
    joined.includes('origin_mismatch') ||
    joined.includes('redirect_uri_mismatch') ||
    joined.includes('idpiframe_initialization_failed') ||
    joined.includes('missing required parameter: client_id') ||
    joined.includes('invalid client_id') ||
    joined.includes('not a valid origin') ||
    joined.includes('لم يتم إعداد google client id')
  )
}

export const asGoogleClientConfigError = (issue: unknown): GoogleClientConfigError | null => {
  if (issue instanceof GoogleClientConfigError) return issue
  const text = issue instanceof Error ? `${issue.name} ${issue.message}` : typeof issue === 'string' ? issue : ''
  if (!text || !isGoogleClientErrorText(text)) return null
  const reason: GoogleClientConfigReason = text.toLowerCase().includes('origin') ? 'origin_mismatch' : 'invalid_client'
  return new GoogleClientConfigError(reason, issue instanceof Error ? issue.message : text)
}

const currentOriginKey = (): string => {
  if (typeof window === 'undefined') return 'node'
  return window.location?.origin || 'unknown'
}

const verifiedStorageKey = (): string => `${GOOGLE_VERIFIED_CLIENT_KEY}:${currentOriginKey()}`

const isGoogleClientVerifiedForOrigin = (clientId: string): boolean => {
  if (typeof localStorage === 'undefined') return false
  try {
    return localStorage.getItem(verifiedStorageKey()) === sanitizeGoogleClientId(clientId)
  } catch {
    return false
  }
}

const markGoogleClientVerifiedForOrigin = (clientId: string): void => {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(verifiedStorageKey(), sanitizeGoogleClientId(clientId))
  } catch {
    // ignore storage quota errors
  }
}

export const clearVerifiedGoogleClientForOrigin = (): void => {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(verifiedStorageKey())
  } catch {
    // ignore
  }
}

export const getGoogleClientId = (): string => {
  if (typeof localStorage !== 'undefined') {
    const stored = sanitizeGoogleClientId(localStorage.getItem(GOOGLE_CLIENT_ID_KEY) ?? '')
    if (stored) return stored
  }
  const envId = sanitizeGoogleClientId((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '')
  if (envId && !envId.toLowerCase().includes('your-google-oauth-client-id')) return envId
  return ''
}

export const saveGoogleClientId = (clientId: string): void => {
  if (typeof localStorage === 'undefined') return
  const clean = sanitizeGoogleClientId(clientId)
  const previous = sanitizeGoogleClientId(localStorage.getItem(GOOGLE_CLIENT_ID_KEY) ?? '')
  if (clean) localStorage.setItem(GOOGLE_CLIENT_ID_KEY, clean)
  else localStorage.removeItem(GOOGLE_CLIENT_ID_KEY)
  if (clean !== previous) {
    clearVerifiedGoogleClientForOrigin()
  }
}

export const readDriveLinkState = (shopId: string): GoogleDriveLinkState => {
  try {
    const raw = localStorage.getItem(driveStateKey(shopId))
    if (!raw) return { linked: false }
    const parsed = JSON.parse(raw) as GoogleDriveLinkState
    if (parsed.linked && parsed.expiresAt && Date.now() >= parsed.expiresAt - 30_000) {
      return { ...parsed, accessToken: undefined, tokenExpired: true }
    }
    return parsed
  } catch {
    return { linked: false }
  }
}

export const writeDriveLinkState = (shopId: string, state: GoogleDriveLinkState): void => {
  if (!state.linked) {
    localStorage.removeItem(driveStateKey(shopId))
    return
  }
  localStorage.setItem(driveStateKey(shopId), JSON.stringify(state))
  writeDriveSyncSkipped(shopId, false)
}

export const readDriveQueueState = (shopId: string): DriveSyncQueueState | null => {
  try {
    const raw = localStorage.getItem(driveQueueKey(shopId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as DriveSyncQueueState
    return parsed.dirty ? parsed : null
  } catch {
    return null
  }
}

export const writeDriveQueueState = (shopId: string, queue: DriveSyncQueueState | null): void => {
  if (!queue || !queue.dirty) {
    localStorage.removeItem(driveQueueKey(shopId))
    return
  }
  localStorage.setItem(driveQueueKey(shopId), JSON.stringify(queue))
}

let gsiLoadPromise: Promise<void> | null = null

export const loadGoogleGsiScript = (): Promise<void> => {
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  if (!navigator.onLine) {
    return Promise.reject(new Error('يلزم اتصال بالإنترنت لتحميل ربط قوقل.'))
  }
  if (gsiLoadPromise) return gsiLoadPromise

  gsiLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_URL}"]`)
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', () => {
        gsiLoadPromise = null
        reject(new Error('تعذّر تحميل خدمة Google Identity Services.'))
      }, { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = GIS_SCRIPT_URL
    script.async = true
    script.defer = true
    script.onload = () => resolve()
    script.onerror = () => {
      gsiLoadPromise = null
      reject(new Error('تعذّر تحميل خدمة Google Identity Services.'))
    }
    document.head.appendChild(script)
  })

  return gsiLoadPromise
}

const driveFetch = async (url: string, accessToken: string, init: RequestInit = {}): Promise<Response> => {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      Authorization: `Bearer ${accessToken}`,
    },
  })
  if (response.status === 401) {
    throw new DriveTokenExpiredError()
  }
  return response
}

const requireActiveToken = (state: GoogleDriveLinkState): string => {
  if (!state.linked) {
    throw new Error('حساب قوقل غير مربوط بعد.')
  }
  if (!state.accessToken || state.tokenExpired || (state.expiresAt && Date.now() >= state.expiresAt - 30_000)) {
    throw new DriveTokenExpiredError()
  }
  return state.accessToken
}

export const consumeGoogleOAuthErrorFromUrl = (): GoogleClientConfigError | null => {
  if (typeof window === 'undefined') return null
  const searchParams = new URLSearchParams(window.location.search)
  const hashRaw = window.location.hash.replace(/^#/, '')
  const hashParams = new URLSearchParams(hashRaw)

  const errCode = searchParams.get('error') ?? hashParams.get('error')
  const errDesc = searchParams.get('error_description') ?? hashParams.get('error_description')
  if (!errCode && !errDesc) return null

  const combined = `${errCode ?? ''} ${errDesc ?? ''}`.trim()
  const lower = combined.toLowerCase()
  const isClientConfigIssue =
    isGoogleClientErrorText(errCode, errDesc) ||
    lower.includes('provider is not enabled') ||
    lower.includes('unsupported provider')

  if (!isClientConfigIssue) return null

  try {
    for (const key of ['error', 'error_code', 'error_description']) {
      searchParams.delete(key)
      hashParams.delete(key)
    }
    const cleanSearch = searchParams.toString()
    const cleanHash = hashParams.toString()
    const nextUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${cleanHash ? `#${cleanHash}` : ''}`
    window.history.replaceState({}, document.title, nextUrl)
  } catch {
    // ignore history errors
  }

  return new GoogleClientConfigError(
    lower.includes('origin') ? 'origin_mismatch' : 'invalid_client',
    errDesc || errCode || undefined,
  )
}

export const requestGoogleAccessToken = async (options: {
  scope: string
  prompt?: string
  cancelErrorMessage?: string
}): Promise<{ accessToken: string; expiresIn: number; clientId: string }> => {
  const clientId = getGoogleClientId()
  if (!clientId) {
    throw new GoogleClientConfigError('missing')
  }
  if (!isValidGoogleClientIdFormat(clientId)) {
    throw new GoogleClientConfigError(
      'invalid_format',
      'صيغة Google Client ID غير صالحة (يجب أن تكون من نوع Web وتنتهي بـ .apps.googleusercontent.com).',
    )
  }
  if (!navigator.onLine) {
    throw new Error('يلزم اتصال بالإنترنت لربط حساب قوقل.')
  }

  await loadGoogleGsiScript()
  const oauth2 = window.google?.accounts?.oauth2
  if (!oauth2) {
    throw new Error('تعذّر تهيئة عميل Google Identity Services.')
  }

  const prompt = options.prompt ?? 'consent'

  return new Promise<{ accessToken: string; expiresIn: number; clientId: string }>((resolve, reject) => {
    let settled = false
    const finishResolve = (res: { accessToken: string; expiresIn: number; clientId: string }) => {
      if (settled) return
      settled = true
      markGoogleClientVerifiedForOrigin(clientId)
      resolve(res)
    }
    const finishReject = (err: Error) => {
      if (settled) return
      settled = true
      reject(err)
    }

    try {
      const tokenClient = oauth2.initTokenClient({
        client_id: clientId,
        scope: options.scope,
        prompt,
        callback: response => {
          if (isGoogleClientErrorText(response.error, response.error_description)) {
            clearVerifiedGoogleClientForOrigin()
            const detail = [response.error, response.error_description].filter(Boolean).join(' — ')
            const reason: GoogleClientConfigReason = detail.toLowerCase().includes('origin')
              ? 'origin_mismatch'
              : 'invalid_client'
            finishReject(new GoogleClientConfigError(reason, detail))
            return
          }
          if (response.error === 'access_denied') {
            finishReject(new Error('تم رفض منح صلاحية حساب قوقل.'))
            return
          }
          if (response.error || !response.access_token) {
            finishReject(new Error(response.error_description || options.cancelErrorMessage || 'تم إلغاء ربط حساب قوقل.'))
            return
          }
          finishResolve({
            accessToken: response.access_token,
            expiresIn: Number(response.expires_in) || 3600,
            clientId,
          })
        },
        error_callback: err => {
          const detail = [err.type, err.message].filter(Boolean).join(' — ')
          if (isGoogleClientErrorText(err.type, err.message)) {
            clearVerifiedGoogleClientForOrigin()
            const reason: GoogleClientConfigReason = detail.toLowerCase().includes('origin')
              ? 'origin_mismatch'
              : 'invalid_client'
            finishReject(new GoogleClientConfigError(reason, detail))
            return
          }
          if (err.type === 'popup_failed_to_open') {
            finishReject(new Error('تعذّر فتح نافذة قوقل المنبثقة. اسمح بالنوافذ المنبثقة لهذا الموقع وأعد المحاولة.'))
            return
          }
          if (err.type === 'popup_closed') {
            if (!isGoogleClientVerifiedForOrigin(clientId)) {
              finishReject(new GoogleClientConfigError(
                'popup_closed',
                'أُغلقت نافذة قوقل قبل إكمال الربط (غالباً بسبب خطأ invalid_client / OAuth client was not found أو عدم إضافة رابط الموقع في Authorized JavaScript origins).',
              ))
              return
            }
            finishReject(new Error(options.cancelErrorMessage || 'تم إغلاق نافذة قوقل قبل إكمال الربط.'))
            return
          }
          clearVerifiedGoogleClientForOrigin()
          finishReject(new GoogleClientConfigError('invalid_client', detail || undefined))
        },
      })
      tokenClient.requestAccessToken({ prompt })
    } catch (issue) {
      clearVerifiedGoogleClientForOrigin()
      const converted = asGoogleClientConfigError(issue)
      finishReject(converted ?? new GoogleClientConfigError('invalid_client', issue instanceof Error ? issue.message : String(issue)))
    }
  })
}

export const connectGoogleDriveAccount = async (
  shopId: string,
  existingState?: GoogleDriveLinkState,
  options?: { fullDriveAccess?: boolean },
): Promise<GoogleDriveLinkState> => {
  const scope = options?.fullDriveAccess ? GOOGLE_DRIVE_FULL_SCOPE : GOOGLE_DRIVE_FILE_SCOPE
  const tokenResult = await requestGoogleAccessToken({
    scope,
    prompt: 'consent',
    cancelErrorMessage: 'تم إلغاء ربط حساب Google Drive.',
  })

  const aboutRes = await driveFetch(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)',
    tokenResult.accessToken,
  )
  if (!aboutRes.ok) {
    throw new Error('تم منح الصلاحية لكن تعذّرت قراءة معلومات الحساب من Drive.')
  }
  const aboutJson = (await aboutRes.json()) as { user?: { emailAddress?: string; displayName?: string } }

  const nextState: GoogleDriveLinkState = {
    linked: true,
    email: aboutJson.user?.emailAddress ?? existingState?.email,
    displayName: aboutJson.user?.displayName ?? existingState?.displayName,
    accessToken: tokenResult.accessToken,
    expiresAt: Date.now() + tokenResult.expiresIn * 1000,
    tokenExpired: false,
    lastSyncAt: existingState?.lastSyncAt,
    folderId: existingState?.folderId,
    folderName: existingState?.folderName,
  }
  writeDriveLinkState(shopId, nextState)
  return nextState
}

export const disconnectGoogleDriveAccount = (shopId: string, state: GoogleDriveLinkState): GoogleDriveLinkState => {
  if (state.accessToken && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(state.accessToken)
    } catch {
      // ignore revoke failures when offline
    }
  }
  const empty: GoogleDriveLinkState = { linked: false }
  writeDriveLinkState(shopId, empty)
  writeDriveQueueState(shopId, null)
  return empty
}

export const listDriveFolders = async (state: GoogleDriveLinkState): Promise<DriveFolderEntry[]> => {
  const accessToken = requireActiveToken(state)
  const q = encodeURIComponent("mimeType='application/vnd.google-apps.folder' and trashed=false")
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&pageSize=100&fields=files(id,name,modifiedTime)`,
    accessToken,
  )
  if (!res.ok) {
    throw new Error('تعذّرت قراءة قائمة المجلدات من Google Drive.')
  }
  const data = (await res.json()) as { files?: Array<{ id: string; name: string; modifiedTime?: string }> }
  return (data.files ?? []).map(item => ({
    id: item.id,
    name: item.name,
    modifiedTime: item.modifiedTime ?? new Date().toISOString(),
  }))
}

export const createDriveFolder = async (state: GoogleDriveLinkState, folderName: string): Promise<DriveFolderEntry> => {
  const accessToken = requireActiveToken(state)
  const cleanName = folderName.trim()
  if (!cleanName) {
    throw new Error('أدخل اسم المجلد الجديد.')
  }
  const res = await driveFetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,modifiedTime',
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: cleanName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    },
  )
  if (!res.ok) {
    throw new Error(`تعذّر إنشاء مجلد «${cleanName}» في Google Drive.`)
  }
  const created = (await res.json()) as { id: string; name: string; modifiedTime?: string }
  return {
    id: created.id,
    name: created.name,
    modifiedTime: created.modifiedTime ?? new Date().toISOString(),
  }
}

export const verifyDriveFolderExists = async (
  accessToken: string,
  folderId: string,
  folderName: string,
): Promise<{ id: string; name: string }> => {
  if (folderId === 'root') {
    return { id: 'root', name: 'الجذر (My Drive)' }
  }
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType,trashed`,
    accessToken,
  )
  if (res.status === 404 || res.status === 403) {
    throw new DriveFolderMissingError(folderId, folderName)
  }
  if (!res.ok) {
    throw new Error('تعذّر التحقق من وجود مجلد المزامنة في Google Drive.')
  }
  const meta = (await res.json()) as { id: string; name: string; mimeType?: string; trashed?: boolean }
  if (meta.trashed || meta.mimeType !== 'application/vnd.google-apps.folder') {
    throw new DriveFolderMissingError(folderId, folderName)
  }
  return { id: meta.id, name: meta.name }
}

export const uploadShopBackupToDrive = async (
  shopData: ShopData,
  state: GoogleDriveLinkState,
): Promise<{ nextState: GoogleDriveLinkState; fileName: string; folderId: string; folderName: string }> => {
  const accessToken = requireActiveToken(state)
  const folderId = shopData.shop.driveFolderId || state.folderId
  const folderName = shopData.shop.driveFolderName || state.folderName || 'المجلد المختار'
  if (!folderId) {
    throw new DriveFolderNotSelectedError()
  }

  const verified = await verifyDriveFolderExists(accessToken, folderId, folderName)
  const fileName = formatBackupTimestampFileName()
  const payloadText = JSON.stringify(buildBackupPayload(shopData), null, 2)

  const boundary = `daftar_boundary_${Date.now()}`
  const metadataObj: Record<string, unknown> = {
    name: fileName,
    mimeType: 'application/json',
  }
  if (verified.id !== 'root') {
    metadataObj.parents = [verified.id]
  }
  const metadata = JSON.stringify(metadataObj)

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    payloadText,
    `--${boundary}--`,
  ].join('\r\n')

  const uploadRes = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,modifiedTime',
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipartBody,
    },
  )

  if (uploadRes.status === 404) {
    throw new DriveFolderMissingError(verified.id, verified.name)
  }
  if (!uploadRes.ok) {
    throw new Error('تعذّر رفع النسخة الاحتياطية إلى Google Drive.')
  }

  const syncedAt = new Date().toISOString()
  const nextState: GoogleDriveLinkState = {
    ...state,
    tokenExpired: false,
    lastSyncAt: syncedAt,
    folderId: verified.id,
    folderName: verified.name,
  }
  writeDriveLinkState(shopData.shop.id, nextState)
  writeDriveQueueState(shopData.shop.id, null)
  return { nextState, fileName, folderId: verified.id, folderName: verified.name }
}

export const listDriveBackups = async (
  state: GoogleDriveLinkState,
  targetFolderId?: string,
  targetFolderName?: string,
): Promise<DriveBackupEntry[]> => {
  const accessToken = requireActiveToken(state)
  const folderId = targetFolderId || state.folderId
  const folderName = targetFolderName || state.folderName || 'المجلد المختار'
  if (!folderId) {
    throw new DriveFolderNotSelectedError()
  }

  const verified = await verifyDriveFolderExists(accessToken, folderId, folderName)
  const parentClause = `'${verified.id}' in parents`
  const q = encodeURIComponent(`${parentClause} and mimeType!='application/vnd.google-apps.folder' and trashed=false`)
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&pageSize=25&fields=files(id,name,size,modifiedTime)`,
    accessToken,
  )
  if (!res.ok) throw new Error('تعذّرت قراءة قائمة النسخ الاحتياطية من Google Drive.')
  const json = (await res.json()) as { files?: Array<{ id: string; name: string; size?: string; modifiedTime?: string }> }
  const allJson = (json.files ?? []).filter(f => f.name.toLowerCase().endsWith('.json'))
  const preferred = allJson.filter(f => f.name.startsWith('daftar-backup-'))
  const result = (preferred.length ? preferred : allJson).slice(0, 5)
  return result.map(item => ({
    id: item.id,
    name: item.name,
    size: Number(item.size) || 0,
    modifiedTime: item.modifiedTime ?? new Date().toISOString(),
  }))
}

export const listDriveImportFilesInFolder = async (
  state: GoogleDriveLinkState,
  folderId: string,
  folderName: string,
): Promise<DriveImportFileEntry[]> => {
  const accessToken = requireActiveToken(state)
  const verified = await verifyDriveFolderExists(accessToken, folderId, folderName)

  const q = encodeURIComponent(`'${verified.id}' in parents and mimeType!='application/vnd.google-apps.folder' and trashed=false`)
  const filesRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&pageSize=100&fields=files(id,name,mimeType,size,modifiedTime,parents)`,
    accessToken,
  )
  if (!filesRes.ok) throw new Error('تعذّرت قراءة الملفات من المجلد المختار في Google Drive.')
  const filesJson = (await filesRes.json()) as {
    files?: Array<{ id: string; name: string; size?: string; modifiedTime?: string }>
  }

  const entries: DriveImportFileEntry[] = []
  for (const file of filesJson.files ?? []) {
    const lower = file.name.toLowerCase()
    const ext = lower.endsWith('.csv')
      ? 'csv'
      : lower.endsWith('.xlsx')
        ? 'xlsx'
        : lower.endsWith('.json')
          ? 'json'
          : null
    if (!ext) continue
    entries.push({
      id: file.id,
      name: file.name,
      extension: ext,
      size: Number(file.size) || 0,
      modifiedTime: file.modifiedTime ?? new Date().toISOString(),
      folderId: verified.id,
      folderName: verified.name,
    })
  }

  return entries
}

export const downloadDriveFileBuffer = async (fileId: string, state: GoogleDriveLinkState): Promise<ArrayBuffer> => {
  const accessToken = requireActiveToken(state)
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    accessToken,
  )
  if (!res.ok) throw new Error('تعذّر تنزيل الملف من Google Drive.')
  return res.arrayBuffer()
}

export const downloadDriveFileText = async (fileId: string, state: GoogleDriveLinkState): Promise<string> => {
  const buf = await downloadDriveFileBuffer(fileId, state)
  return new TextDecoder('utf-8').decode(buf)
}

export const formatFileSize = (bytes: number): string => {
  if (!bytes || bytes < 1024) return `${Math.max(bytes, 1)} بايت`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} كيلوبايت`
  return `${(bytes / (1024 * 1024)).toFixed(2)} ميجابايت`
}
