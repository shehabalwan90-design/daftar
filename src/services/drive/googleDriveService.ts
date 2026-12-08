import type { GoogleDriveLinkState, ShopData } from '../../types/ledger.types'
import { buildBackupPayload, formatBackupTimestampFileName } from '../storage/backupService'

const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
const GOOGLE_CLIENT_ID_KEY = 'daftar-google-client-id'
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client'

export class DriveTokenExpiredError extends Error {
  constructor(message = 'انتهت صلاحية ربط حساب قوقل (Drive). يرجى إعادة الربط للمتابعة.') {
    super(message)
    this.name = 'DriveTokenExpiredError'
  }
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
  folderName: string
  inPriorityFolder: boolean
}

export interface DriveSyncQueueState {
  dirty: boolean
  pendingCount: number
  queuedAt: string
  lastReason?: string
}

const driveStateKey = (shopId: string) => `daftar-drive-link:${shopId}`
const driveQueueKey = (shopId: string) => `daftar-drive-queue:${shopId}`

export const getGoogleClientId = (): string => {
  const envId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim()
  if (envId && !envId.includes('your-google-oauth-client-id')) return envId
  return localStorage.getItem(GOOGLE_CLIENT_ID_KEY)?.trim() ?? ''
}

export const saveGoogleClientId = (clientId: string): void => {
  const clean = clientId.trim()
  if (clean) localStorage.setItem(GOOGLE_CLIENT_ID_KEY, clean)
  else localStorage.removeItem(GOOGLE_CLIENT_ID_KEY)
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

export const connectGoogleDriveAccount = async (shopId: string, existingState?: GoogleDriveLinkState): Promise<GoogleDriveLinkState> => {
  const clientId = getGoogleClientId()
  if (!clientId) {
    throw new Error('أدخل Google Client ID أولاً في إعدادات Google Drive (أو عبر VITE_GOOGLE_CLIENT_ID).')
  }
  if (!navigator.onLine) {
    throw new Error('يلزم اتصال بالإنترنت لربط حساب Google Drive.')
  }

  await loadGoogleGsiScript()
  const oauth2 = window.google?.accounts?.oauth2
  if (!oauth2) {
    throw new Error('تعذّر تهيئة عميل Google Identity Services.')
  }

  const tokenResult = await new Promise<{ accessToken: string; expiresIn: number }>((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_DRIVE_SCOPE,
      prompt: 'consent',
      callback: response => {
        if (response.error || !response.access_token) {
          reject(new Error(response.error_description || 'تم إلغاء ربط حساب Google Drive.'))
          return
        }
        resolve({
          accessToken: response.access_token,
          expiresIn: Number(response.expires_in) || 3600,
        })
      },
      error_callback: err => {
        reject(new Error(err.message || 'تعذّر فتح نافذة صلاحيات Google Drive.'))
      },
    })
    tokenClient.requestAccessToken({ prompt: 'consent' })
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

const findFolderByName = async (accessToken: string, name: string): Promise<string | null> => {
  const q = encodeURIComponent(`mimeType='application/vnd.google-apps.folder' and name='${name}' and trashed=false`)
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=5`,
    accessToken,
  )
  if (!res.ok) throw new Error('تعذّر البحث عن مجلد النسخ الاحتياطي في Google Drive.')
  const data = (await res.json()) as { files?: Array<{ id: string; name: string }> }
  return data.files?.[0]?.id ?? null
}

const createFolder = async (accessToken: string, name: string): Promise<string> => {
  const res = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name', accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  })
  if (!res.ok) throw new Error(`تعذّر إنشاء مجلد ${name} في Google Drive.`)
  const created = (await res.json()) as { id: string }
  return created.id
}

export const resolveDriveBackupFolder = async (accessToken: string): Promise<{ folderId: string; folderName: string }> => {
  const priorityFolderId = await findFolderByName(accessToken, 'xdr_phase3b')
  if (priorityFolderId) {
    return { folderId: priorityFolderId, folderName: 'xdr_phase3b' }
  }
  const existingDaftarId = await findFolderByName(accessToken, 'Daftar')
  if (existingDaftarId) {
    return { folderId: existingDaftarId, folderName: 'Daftar' }
  }
  const createdDaftarId = await createFolder(accessToken, 'Daftar')
  return { folderId: createdDaftarId, folderName: 'Daftar' }
}

export const uploadShopBackupToDrive = async (
  shopData: ShopData,
  state: GoogleDriveLinkState,
): Promise<{ nextState: GoogleDriveLinkState; fileName: string; folderName: string }> => {
  const accessToken = requireActiveToken(state)
  const { folderId, folderName } = await resolveDriveBackupFolder(accessToken)
  const fileName = formatBackupTimestampFileName()
  const payloadText = JSON.stringify(buildBackupPayload(shopData), null, 2)

  const boundary = `daftar_boundary_${Date.now()}`
  const metadata = JSON.stringify({
    name: fileName,
    mimeType: 'application/json',
    parents: [folderId],
  })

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

  if (!uploadRes.ok) {
    throw new Error('تعذّر رفع النسخة الاحتياطية إلى Google Drive.')
  }

  const syncedAt = new Date().toISOString()
  const nextState: GoogleDriveLinkState = {
    ...state,
    tokenExpired: false,
    lastSyncAt: syncedAt,
    folderId,
    folderName,
  }
  writeDriveLinkState(shopData.shop.id, nextState)
  writeDriveQueueState(shopData.shop.id, null)
  return { nextState, fileName, folderName }
}

export const listDriveBackups = async (state: GoogleDriveLinkState): Promise<DriveBackupEntry[]> => {
  const accessToken = requireActiveToken(state)
  const q = encodeURIComponent("mimeType='application/json' and trashed=false")
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&pageSize=15&fields=files(id,name,size,modifiedTime)`,
    accessToken,
  )
  if (!res.ok) throw new Error('تعذّرت قراءة قائمة النسخ الاحتياطية من Google Drive.')
  const json = (await res.json()) as { files?: Array<{ id: string; name: string; size?: string; modifiedTime?: string }> }
  const all = (json.files ?? []).filter(f => f.name.toLowerCase().endsWith('.json'))
  const preferred = all.filter(f => f.name.startsWith('daftar-backup-'))
  const result = (preferred.length ? preferred : all).slice(0, 5)
  return result.map(item => ({
    id: item.id,
    name: item.name,
    size: Number(item.size) || 0,
    modifiedTime: item.modifiedTime ?? new Date().toISOString(),
  }))
}

export const listDriveImportFiles = async (state: GoogleDriveLinkState): Promise<DriveImportFileEntry[]> => {
  const accessToken = requireActiveToken(state)

  const folderQ = encodeURIComponent("mimeType='application/vnd.google-apps.folder' and trashed=false")
  const folderRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${folderQ}&pageSize=100&fields=files(id,name)`,
    accessToken,
  )
  const folderMap = new Map<string, string>()
  if (folderRes.ok) {
    const folderData = (await folderRes.json()) as { files?: Array<{ id: string; name: string }> }
    for (const folder of folderData.files ?? []) {
      folderMap.set(folder.id, folder.name)
    }
  }

  const filesQ = encodeURIComponent("mimeType!='application/vnd.google-apps.folder' and trashed=false")
  const filesRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${filesQ}&orderBy=modifiedTime desc&pageSize=100&fields=files(id,name,mimeType,size,modifiedTime,parents)`,
    accessToken,
  )
  if (!filesRes.ok) throw new Error('تعذّرت قراءة الملفات من Google Drive.')
  const filesJson = (await filesRes.json()) as {
    files?: Array<{ id: string; name: string; size?: string; modifiedTime?: string; parents?: string[] }>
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
    const parentId = file.parents?.[0]
    const folderName = (parentId ? folderMap.get(parentId) : undefined) ?? 'الجذر (My Drive)'
    const inPriorityFolder = folderName === 'xdr_phase3b'
    entries.push({
      id: file.id,
      name: file.name,
      extension: ext,
      size: Number(file.size) || 0,
      modifiedTime: file.modifiedTime ?? new Date().toISOString(),
      folderName,
      inPriorityFolder,
    })
  }

  return entries.sort((a, b) => {
    if (a.inPriorityFolder !== b.inPriorityFolder) return a.inPriorityFolder ? -1 : 1
    return b.modifiedTime.localeCompare(a.modifiedTime)
  })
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
