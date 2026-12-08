import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  BadgeCheck,
  Cloud,
  CloudUpload,
  Coins,
  Database,
  Download,
  Folder,
  FolderSync,
  History,
  KeyRound,
  LockKeyhole,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Store,
  Trash2,
  Unlink,
  Upload,
  UserCheck,
  WifiOff,
} from 'lucide-react'
import type {
  CurrencyCode,
  GoogleDriveLinkState,
  Shop,
  ShopType,
  UserAccount,
} from '../../types/ledger.types'
import { currencies } from '../../services/ledger/currency'
import { parseBackupFile, type ParsedBackupPreview } from '../../services/storage/backupService'
import { isCloudConfigured } from '../../services/storage/supabaseClient'
import {
  asGoogleClientConfigError,
  formatFileSize,
  GoogleClientConfigError,
  readDriveSyncSkipped,
  writeDriveSyncSkipped,
  type DriveBackupEntry,
} from '../../services/drive/googleDriveService'
import { shopTypes } from '../../constants/shopTypes'
import { GoogleClientConfigModal } from '../drive/GoogleClientConfigModal'
import { ShopSetupView } from '../shops/ShopSetupView'
import { BackupRestoreChoiceModal, ConfirmModal, Field, Modal } from '../shared'

export const SettingsView = ({
  account,
  shop,
  shops,
  syncState,
  driveState,
  driveSyncing,
  drivePending,
  driveWarning,
  onSelectShop,
  onCreateShop,
  onUpdateShopSettings,
  onChangeCurrency,
  onDownloadBackup,
  onRestoreBackupWithMode,
  onResetDemoData,
  onConnectDrive,
  onDisconnectDrive,
  onOpenDriveFolderPicker,
  onUploadDriveNow,
  onFetchDriveBackups,
  onFetchDriveBackupText,
  onSignOut,
  onOpenAuditLog,
  onToast,
}: {
  account: UserAccount | null
  shop: Shop
  shops: Shop[]
  syncState: 'local' | 'synced' | 'offline' | 'error'
  driveState: GoogleDriveLinkState
  driveSyncing: boolean
  drivePending: boolean
  driveWarning: string
  onSelectShop: (id: string) => void
  onCreateShop: (input: { name: string; ownerName: string; phone: string; type: ShopType; customType?: string; currency?: CurrencyCode }) => Promise<unknown>
  onUpdateShopSettings: (input: { name: string; ownerName: string; phone: string; type: ShopType; customType?: string; currency: CurrencyCode }) => void
  onChangeCurrency: (currency: CurrencyCode) => void
  onDownloadBackup: () => string
  onRestoreBackupWithMode: (rawText: string, mode: 'merge' | 'replace', sourceLabel?: string) => Promise<{
    mode: 'merge' | 'replace'
    customersCount: number
    transactionsCount: number
    skippedDuplicates: number
  }>
  onResetDemoData: () => Promise<void>
  onConnectDrive: () => Promise<GoogleDriveLinkState>
  onDisconnectDrive: () => void
  onOpenDriveFolderPicker: () => void
  onUploadDriveNow: () => Promise<{ fileName: string; folderName: string }>
  onFetchDriveBackups: () => Promise<DriveBackupEntry[]>
  onFetchDriveBackupText: (fileId: string) => Promise<string>
  onSignOut: () => Promise<void>
  onOpenAuditLog: () => void
  onToast: (message: string) => void
}) => {
  const [showSetup, setShowSetup] = useState(false)
  const [backupError, setBackupError] = useState('')
  const [restoring, setRestoring] = useState(false)
  const [pendingRestore, setPendingRestore] = useState<{
    rawText: string
    sourceLabel: string
    preview: ParsedBackupPreview
  } | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [confirmSignOut, setConfirmSignOut] = useState(false)

  // Editable shop settings state
  const [shopName, setShopName] = useState(shop.name)
  const [ownerName, setOwnerName] = useState(shop.ownerName)
  const [shopPhone, setShopPhone] = useState(shop.phone)
  const [shopType, setShopType] = useState<ShopType>(shop.type)
  const [customType, setCustomType] = useState(shop.customType ?? '')

  useEffect(() => {
    setShopName(shop.name)
    setOwnerName(shop.ownerName)
    setShopPhone(shop.phone)
    setShopType(shop.type)
    setCustomType(shop.customType ?? '')
  }, [shop.id, shop.name, shop.ownerName, shop.phone, shop.type, shop.customType])

  // Google Drive UI state
  const [driveError, setDriveError] = useState('')
  const [driveBusy, setDriveBusy] = useState(false)
  const [driveBackupsModal, setDriveBackupsModal] = useState<DriveBackupEntry[] | null>(null)
  const [googleConfigPrompt, setGoogleConfigPrompt] = useState<{ open: boolean; error: GoogleClientConfigError | null } | null>(null)
  const [driveSkipped, setDriveSkipped] = useState(() => readDriveSyncSkipped(shop.id))

  useEffect(() => {
    setDriveSkipped(driveState.linked ? false : readDriveSyncSkipped(shop.id))
  }, [shop.id, driveState.linked])

  const fileInputRef = useRef<HTMLInputElement>(null)
  const activeCurrency = shop.currency ?? 'YER'
  const statusText = syncState === 'synced' ? 'متصل ومتزامن' : syncState === 'offline' ? 'تعمل دون إنترنت' : syncState === 'error' ? 'تعذّرت المزامنة' : 'حفظ محلي على هذا الجهاز'

  const handleSaveShopSettings = (event: React.FormEvent) => {
    event.preventDefault()
    if (!shopName.trim()) return
    onUpdateShopSettings({
      name: shopName.trim(),
      ownerName: ownerName.trim() || shop.ownerName,
      phone: shopPhone.trim(),
      type: shopType,
      customType: shopType === 'other' ? customType.trim() : undefined,
      currency: activeCurrency,
    })
    onToast('تم حفظ تعديلات إعدادات المحل')
  }

  const handleRestoreFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBackupError('')
    try {
      const text = await file.text()
      const preview = parseBackupFile(text, shop)
      setPendingRestore({
        rawText: text,
        sourceLabel: file.name,
        preview,
      })
    } catch (issue) {
      setBackupError(issue instanceof Error ? issue.message : 'تعذّرت قراءة ملف النسخة الاحتياطية')
    }
  }

  const executeRestoreMode = async (mode: 'merge' | 'replace') => {
    if (!pendingRestore) return
    setRestoring(true)
    setBackupError('')
    try {
      const stats = await onRestoreBackupWithMode(pendingRestore.rawText, mode, pendingRestore.sourceLabel)
      if (mode === 'merge') {
        onToast(`تم الدمج: أُضيف ${stats.customersCount} زبون و ${stats.transactionsCount} عملية (تجاهل ${stats.skippedDuplicates} مكرر برقم الجوال)`)
      } else {
        onToast(`تم استبدال بيانات المحل بالكامل (${stats.customersCount} زبون، ${stats.transactionsCount} عملية)`)
      }
      setPendingRestore(null)
    } catch (issue) {
      setBackupError(issue instanceof Error ? issue.message : 'تعذّرت استعادة النسخة الاحتياطية')
      setPendingRestore(null)
    } finally {
      setRestoring(false)
    }
  }

  const connectDriveOrThrow = async () => {
    setDriveError('')
    const res = await onConnectDrive()
    writeDriveSyncSkipped(shop.id, false)
    setDriveSkipped(false)
    onToast(`تم ربط Google Drive (${res.email ?? 'بنجاح'})`)
  }

  const handleConnectDrive = async () => {
    setDriveBusy(true)
    try {
      await connectDriveOrThrow()
    } catch (issue) {
      const configErr = asGoogleClientConfigError(issue)
      if (configErr) {
        setDriveError('')
        setGoogleConfigPrompt({ open: true, error: configErr })
      } else {
        setDriveError(issue instanceof Error ? issue.message : 'تعذّر ربط حساب قوقل')
      }
    } finally {
      setDriveBusy(false)
    }
  }

  const handleUploadDriveNow = async () => {
    setDriveError('')
    setDriveBusy(true)
    try {
      const res = await onUploadDriveNow()
      onToast(`تم رفع النسخة الاحتياطية إلى مجلد ${res.folderName}: ${res.fileName}`)
    } catch (issue) {
      setDriveError(issue instanceof Error ? issue.message : 'تعذّر رفع النسخة إلى Drive')
    } finally {
      setDriveBusy(false)
    }
  }

  const handleOpenDriveRestore = async () => {
    setDriveError('')
    setDriveBusy(true)
    try {
      const files = await onFetchDriveBackups()
      setDriveBackupsModal(files)
    } catch (issue) {
      setDriveError(issue instanceof Error ? issue.message : 'تعذّرت قراءة النسخ من Google Drive')
    } finally {
      setDriveBusy(false)
    }
  }

  const handlePickDriveBackup = async (entry: DriveBackupEntry) => {
    setDriveError('')
    setDriveBusy(true)
    try {
      const text = await onFetchDriveBackupText(entry.id)
      const preview = parseBackupFile(text, shop)
      setDriveBackupsModal(null)
      setPendingRestore({
        rawText: text,
        sourceLabel: `Google Drive: ${entry.name}`,
        preview,
      })
    } catch (issue) {
      setDriveError(issue instanceof Error ? issue.message : 'تعذّرت استعادة الملف من Drive')
    } finally {
      setDriveBusy(false)
    }
  }

  const activeDriveFolderId = shop.driveFolderId ?? driveState.folderId
  const activeDriveFolderName = shop.driveFolderName ?? driveState.folderName

  return (
    <div className="settings-layout">
      {/* 1. Account & Sign Out */}
      <section className="content-card settings-card">
        <div className="section-heading inside">
          <div>
            <h2>حسابي والجلسة الحالية</h2>
            <p>كل حساب معزول تماماً في دفتريه المحلي والسحابي (`shop_id` فريد)</p>
          </div>
          <button
            type="button"
            className="button button-danger-outline"
            onClick={() => setConfirmSignOut(true)}
          >
            <LogOut size={16} /> تسجيل خروج
          </button>
        </div>

        <div className="account-info-grid">
          <div className="account-info-item">
            <span className="setting-icon"><Store size={18} /></span>
            <div>
              <small>اسم المحل</small>
              <strong>{shop.name}</strong>
            </div>
          </div>
          <div className="account-info-item">
            <span className="setting-icon"><UserCheck size={18} /></span>
            <div>
              <small>الإيميل / الحساب</small>
              <strong dir="ltr">{account?.email || shop.email || account?.phone || shop.phone || 'حساب محلي'}</strong>
            </div>
          </div>
          <div className="account-info-item">
            <span className="setting-icon"><LockKeyhole size={18} /></span>
            <div>
              <small>معرّف المحل (shop_id)</small>
              <strong dir="ltr" className="shop-id-code">{shop.id}</strong>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Edit Shop Settings */}
      <section className="content-card settings-card">
        <div className="section-heading inside">
          <div>
            <h2>تعديل بيانات المحل</h2>
            <p>تعديل اسم المحل، اسم المالك، رقم المحل، ونوع النشاط</p>
          </div>
          <span className="setting-icon"><Pencil size={18} /></span>
        </div>

        <form className="form-stack" onSubmit={handleSaveShopSettings}>
          <div className="form-row">
            <Field label="اسم المحل">
              <input required value={shopName} onChange={e => setShopName(e.target.value)} />
            </Field>
            <Field label="اسم المالك">
              <input required value={ownerName} onChange={e => setOwnerName(e.target.value)} />
            </Field>
          </div>
          <div className="form-row">
            <Field label="رقم المحل / الجوال">
              <input required type="tel" dir="ltr" value={shopPhone} onChange={e => setShopPhone(e.target.value)} />
            </Field>
            <Field label="نوع المحل">
              <select value={shopType} onChange={e => setShopType(e.target.value as ShopType)}>
                {shopTypes.map(item => (
                  <option key={item.id} value={item.id}>{item.icon} {item.label}</option>
                ))}
              </select>
            </Field>
          </div>
          {shopType === 'other' && (
            <Field label="تفصيل نوع المحل">
              <input required value={customType} onChange={e => setCustomType(e.target.value)} />
            </Field>
          )}
          <div className="modal-actions">
            <button type="submit" className="button button-primary">حفظ بيانات المحل</button>
          </div>
        </form>
      </section>

      {/* 3. Currency */}
      <section className="content-card settings-card">
        <div className="section-heading inside">
          <div>
            <h2>عملة المحل</h2>
            <p>تظهر الأسعار والديون بالعملة المختارة دون تحويل الأرقام القديمة</p>
          </div>
          <span className="setting-icon"><Coins size={19} /></span>
        </div>
        <div className="currency-grid" role="radiogroup" aria-label="اختر عملة المحل">
          {currencies.map(item => (
            <button
              key={item.code}
              type="button"
              role="radio"
              aria-checked={activeCurrency === item.code}
              className={`currency-option ${activeCurrency === item.code ? 'selected' : ''}`}
              onClick={() => {
                onChangeCurrency(item.code)
                onToast(`تم تغيير عملة العرض إلى ${item.label}`)
              }}
            >
              <strong>{item.symbol}</strong>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* 4. Google Drive Cloud Sync & Auto-Sync (Section 4) */}
      <section className="content-card settings-card">
        <div className="section-heading inside">
          <div>
            <h2>النسخ السحابي — Google Drive</h2>
            <p>مزامنة تلقائية بعد كل عملية بـ 10 ثوانٍ، وحفظ في طابور عند انقطاع النت</p>
          </div>
          <span className="setting-icon"><FolderSync size={19} /></span>
        </div>

        {driveState.linked ? (
          <div className="drive-linked-box">
            <div className="drive-account-row">
              <span className="setting-icon"><BadgeCheck size={19} /></span>
              <div>
                <strong>{driveState.email || driveState.displayName || 'حساب قوقل مربوط'}</strong>
                <small>
                  آخر مزامنة: {driveState.lastSyncAt
                    ? new Date(driveState.lastSyncAt).toLocaleString('ar-YE', { dateStyle: 'medium', timeStyle: 'short' })
                    : 'لم تتم مزامنة بعد'}
                  {drivePending ? ' • يوجد تعديلات بانتظار الرفع' : ''}
                  {driveSyncing ? ' • جارٍ الرفع الآن...' : ''}
                </small>
              </div>
              <button
                type="button"
                className="button button-quiet"
                onClick={() => {
                  onDisconnectDrive()
                  onToast('تم فك ارتباط حساب Google Drive')
                }}
              >
                <Unlink size={15} /> فك الارتباط
              </button>
            </div>

            <div className="drive-folder-status-row">
              <div className="drive-folder-meta">
                <span className="setting-icon"><Folder size={18} /></span>
                <div>
                  <strong>مجلد المزامنة الحالي: {activeDriveFolderName || 'لم يتم اختيار مجلد بعد'}</strong>
                  <small>
                    {activeDriveFolderId
                      ? `يتم الرفع والاسترجاع في هذا المجلد (معرف المحل: ${shop.id.slice(0, 8)}...)`
                      : 'اختر مجلد المزامنة من حسابك في Google Drive لتبدأ المزامنة التلقائية.'}
                  </small>
                </div>
              </div>
              <button
                type="button"
                className="button button-outline tiny-btn"
                disabled={driveBusy}
                onClick={onOpenDriveFolderPicker}
              >
                <Folder size={14} /> {activeDriveFolderId ? 'تغيير المجلد' : 'اختر مجلد المزامنة'}
              </button>
            </div>

            {(driveState.tokenExpired || driveWarning) && (
              <div className="inline-alert warning-alert" role="alert">
                <AlertTriangle size={16} />
                <span>{driveWarning || 'انتهت صلاحية ربط Google Drive، يرجى إعادة الربط للمتابعة.'}</span>
                <button type="button" className="button button-primary tiny-btn" disabled={driveBusy} onClick={() => void handleConnectDrive()}>
                  <RefreshCw size={14} /> إعادة الربط
                </button>
              </div>
            )}

            <div className="backup-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={driveBusy || driveSyncing}
                onClick={() => void handleUploadDriveNow()}
              >
                <CloudUpload size={16} /> {driveBusy || driveSyncing ? 'جارٍ الرفع...' : 'رفع الآن إلى Drive'}
              </button>
              <button
                type="button"
                className="button button-outline"
                disabled={driveBusy}
                onClick={() => void handleOpenDriveRestore()}
              >
                <Download size={16} /> استرجاع من Drive
              </button>
              <button
                type="button"
                className="button button-quiet"
                onClick={() => setGoogleConfigPrompt({ open: true, error: null })}
              >
                <KeyRound size={15} /> إعداد Client ID
              </button>
            </div>
          </div>
        ) : (
          <div className="form-stack">
            <p className="confirm-modal-message">
              اربط حساب قوقل بصلاحية <code>drive.file</code> فقط، ثم اختر بنفسك مجلد المزامنة من قائمة مجلدات Drive (أو أنشئ مجلداً بالاسم الذي يناسبك).
            </p>
            {driveSkipped && (
              <div className="drive-skipped-note" role="status">
                <WifiOff size={15} />
                <span>تم تخطي المزامنة مؤقتاً — التطبيق يعمل محلياً بالكامل ويمكنك ربط حساب قوقل في أي وقت.</span>
              </div>
            )}
            <div className="backup-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={driveBusy}
                onClick={() => void handleConnectDrive()}
              >
                <Cloud size={17} /> {driveBusy ? 'جارٍ الربط...' : 'ربط حساب قوقل'}
              </button>
              <button
                type="button"
                className="button button-quiet"
                onClick={() => setGoogleConfigPrompt({ open: true, error: null })}
              >
                <KeyRound size={15} /> إعداد Google Client ID
              </button>
            </div>
          </div>
        )}
        {driveError && <div className="inline-alert auth-error" role="alert">{driveError}</div>}
      </section>

      {/* 5. Manual JSON Backup & Restore (Section 3) */}
      <section className="content-card settings-card">
        <div className="section-heading inside">
          <div>
            <h2>النسخ الاحتياطي اليدوي وإدارة البيانات</h2>
            <p>تنزيل نسخة JSON واستعادتها (دمج أو استبدال) بعد التحقق من تطابق معرّف المحل</p>
          </div>
        </div>
        <div className="backup-actions">
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              const fileName = onDownloadBackup()
              onToast(`تم تنزيل النسخة الاحتياطية: ${fileName}`)
            }}
          >
            <Download size={17} /> تنزيل نسخة JSON
          </button>
          <button
            type="button"
            className="button button-outline"
            disabled={restoring}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={17} /> {restoring ? 'جارٍ الاستعادة...' : 'رفع / استعادة نسخة'}
          </button>
          <button
            type="button"
            className="button button-outline"
            onClick={onOpenAuditLog}
          >
            <History size={17} /> سجل العمليات والتعديلات
          </button>
          <button
            type="button"
            className="button button-danger-outline"
            onClick={() => setConfirmReset(true)}
          >
            <Trash2 size={17} /> بدء دفتر نظيف — مسح بيانات المحل
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="sr-only-input"
            aria-label="رفع ملف النسخة الاحتياطية"
            onChange={event => void handleRestoreFile(event)}
          />
        </div>
        {backupError && <div className="inline-alert auth-error" role="alert">{backupError}</div>}
      </section>

      {/* 6. Shops owned by current account */}
      <section className="content-card settings-card">
        <div className="section-heading inside">
          <div>
            <h2>محلاتك في هذا الحساب</h2>
            <p>لكل محل `shop_id` مستقل تماماً عن المحلات الأخرى</p>
          </div>
          <button className="button button-primary" onClick={() => setShowSetup(true)}>
            <Plus size={17} /> إضافة محل
          </button>
        </div>
        <div className="settings-shop-list">
          {shops.map(item => (
            <button
              key={item.id}
              className={`settings-shop ${item.id === shop.id ? 'current' : ''}`}
              onClick={() => onSelectShop(item.id)}
            >
              <span className="settings-shop-icon"><Store size={20} /></span>
              <span>
                <strong>{item.name}</strong>
                <small>{item.ownerName} • {item.phone}</small>
              </span>
              {item.id === shop.id && <BadgeCheck size={19} />}
            </button>
          ))}
        </div>
      </section>

      {/* 7. Local & Supabase status */}
      <section className="content-card settings-card">
        <div className="section-heading inside">
          <div>
            <h2>قاعدة البيانات والمزامنة</h2>
            <p>بياناتك محفوظة محلياً في IndexedDB مع `shop_id` وتُزامن عند الاتصال</p>
          </div>
        </div>
        <div className="setting-row">
          <span className="setting-icon"><Database size={19} /></span>
          <div><strong>قاعدة البيانات المحلية (IndexedDB)</strong><small>حفظ فوري للعمل دون إنترنت مفلتر بمعرّف محلك فقط</small></div>
          <span className="setting-state good">مفعّلة</span>
        </div>
        <div className="setting-row">
          <span className="setting-icon">{isCloudConfigured ? <Cloud size={19} /> : <WifiOff size={19} />}</span>
          <div><strong>المزامنة السحابية (Supabase RLS)</strong><small>{isCloudConfigured ? 'سياسات الأمان RLS تفصل بيانات كل محل عن الآخر' : 'يعمل محلياً في IndexedDB مع Google Drive'}</small></div>
          <span className={`setting-state ${isCloudConfigured ? 'good' : ''}`}>{isCloudConfigured ? statusText : 'محلي + Drive'}</span>
        </div>
      </section>

      {showSetup && (
        <ShopSetupView
          defaultOwnerName={account?.ownerName ?? shop.ownerName}
          defaultPhone={shop.phone}
          onCreate={async input => {
            await onCreateShop(input)
            onToast(`تم إنشاء المحل النظيف «${input.name}»`)
            return true
          }}
          onClose={() => setShowSetup(false)}
        />
      )}

      {pendingRestore && (
        <BackupRestoreChoiceModal
          sourceLabel={pendingRestore.sourceLabel}
          customersCount={pendingRestore.preview.customersCount}
          invoicesCount={pendingRestore.preview.invoicesCount}
          paymentsCount={pendingRestore.preview.paymentsCount}
          productsCount={pendingRestore.preview.productsCount}
          busy={restoring}
          onChooseMode={executeRestoreMode}
          onClose={() => setPendingRestore(null)}
        />
      )}

      {driveBackupsModal && (
        <Modal title="استرجاع نسخة من Google Drive (آخر 5 نسخ)" onClose={() => setDriveBackupsModal(null)} wide>
          <div className="form-stack">
            {driveBackupsModal.length ? (
              <div className="drive-backup-list">
                {driveBackupsModal.map(entry => (
                  <div key={entry.id} className="drive-backup-row">
                    <div>
                      <strong dir="ltr">{entry.name}</strong>
                      <small>
                        {new Date(entry.modifiedTime).toLocaleString('ar-YE', { dateStyle: 'medium', timeStyle: 'short' })}
                        {' • '}
                        {formatFileSize(entry.size)}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="button button-primary tiny-btn"
                      disabled={driveBusy}
                      onClick={() => void handlePickDriveBackup(entry)}
                    >
                      اختيار للاستعادة
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-state compact">
                <Cloud size={28} />
                <strong>لا توجد نسخ احتياطية في Google Drive</strong>
                <p>اضغط «رفع الآن إلى Drive» لحفظ أول نسخة احتياطية.</p>
              </div>
            )}
            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => setDriveBackupsModal(null)}>إغلاق</button>
            </div>
          </div>
        </Modal>
      )}

      {googleConfigPrompt?.open && (
        <GoogleClientConfigModal
          initialError={googleConfigPrompt.error}
          onRetry={connectDriveOrThrow}
          onSkipWithoutSync={() => {
            writeDriveSyncSkipped(shop.id, true)
            setDriveSkipped(true)
            setDriveError('')
            setGoogleConfigPrompt(null)
            onToast('تم تخطي المزامنة الآن — يمكنك العمل محلياً والربط لاحقاً من الإعدادات.')
          }}
          onClose={() => setGoogleConfigPrompt(null)}
        />
      )}

      {confirmReset && (
        <ConfirmModal
          title="هل أنت متأكد من مسح البيانات؟"
          message={`سيتم مسح جميع الزبائن والديون والمنتجات والموردين في «${shop.name}» لبدء دفتر نظيف من الصفر.`}
          confirmLabel="نعم، ابدأ دفتراً نظيفاً"
          danger
          onConfirm={async () => {
            await onResetDemoData()
            onToast('تم مسح البيانات وبدء دفتر نظيف')
          }}
          onClose={() => setConfirmReset(false)}
        />
      )}

      {confirmSignOut && (
        <ConfirmModal
          title="تسجيل الخروج"
          message="هل تريد تسجيل الخروج من هذا الحساب؟ بياناتك تبقى محفوظة ومعزولة لهذا الحساب."
          confirmLabel="نعم، تسجيل الخروج"
          onConfirm={onSignOut}
          onClose={() => setConfirmSignOut(false)}
        />
      )}
    </div>
  )
}
