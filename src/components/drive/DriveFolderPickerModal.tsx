import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowRight, CheckCircle2, Folder, FolderPlus, RefreshCw } from 'lucide-react'
import type { GoogleDriveLinkState } from '../../types/ledger.types'
import {
  asGoogleClientConfigError,
  DriveFolderMissingError,
  formatFileSize,
  GoogleClientConfigError,
  listDriveFolders,
  listDriveImportFilesInFolder,
  type DriveFolderEntry,
  type DriveImportFileEntry,
} from '../../services/drive/googleDriveService'
import { GoogleClientConfigModal } from './GoogleClientConfigModal'
import { Field, Modal } from '../shared'

export const DriveFolderPickerModal = ({
  title = 'اختر مجلد المزامنة في Google Drive',
  subtitle = 'سيُحفظ معرف هذا المجلد مع محلك الحالي ويُستخدم في كل عمليات الرفع والاستعادة والاستيراد.',
  currentFolderId,
  driveState,
  onFetchFolders,
  onSelectFolder,
  onCreateFolder,
  onRequestFullDriveAccess,
  onClose,
}: {
  title?: string
  subtitle?: string
  currentFolderId?: string
  driveState: GoogleDriveLinkState
  onFetchFolders: () => Promise<DriveFolderEntry[]>
  onSelectFolder: (folder: { id: string; name: string }) => void
  onCreateFolder: (folderName: string) => Promise<DriveFolderEntry>
  onRequestFullDriveAccess?: () => Promise<GoogleDriveLinkState>
  onClose: () => void
}) => {
  const [folders, setFolders] = useState<DriveFolderEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [newFolderName, setNewFolderName] = useState('')
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [googleConfigError, setGoogleConfigError] = useState<GoogleClientConfigError | null>(null)

  const loadFolders = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const list = await onFetchFolders()
      setFolders(list)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'تعذّر جلب المجلدات من Google Drive.')
    } finally {
      setLoading(false)
    }
  }, [onFetchFolders])

  useEffect(() => {
    if (driveState.linked && !driveState.tokenExpired && driveState.accessToken) {
      void loadFolders()
    } else {
      setLoading(false)
    }
  }, [driveState.linked, driveState.tokenExpired, driveState.accessToken, loadFolders])

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!newFolderName.trim()) return
    setBusy(true)
    setError('')
    try {
      const created = await onCreateFolder(newFolderName.trim())
      setNewFolderName('')
      setShowCreateForm(false)
      onSelectFolder({ id: created.id, name: created.name })
      onClose()
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'تعذّر إنشاء المجلد.')
    } finally {
      setBusy(false)
    }
  }

  const requestFullAccessOrThrow = async () => {
    if (!onRequestFullDriveAccess) return
    await onRequestFullDriveAccess()
    await loadFolders()
  }

  const handleFullAccess = async () => {
    if (!onRequestFullDriveAccess) return
    setBusy(true)
    setError('')
    try {
      await requestFullAccessOrThrow()
    } catch (issue) {
      const configErr = asGoogleClientConfigError(issue)
      if (configErr) {
        setGoogleConfigError(configErr)
      } else {
        setError(issue instanceof Error ? issue.message : 'تعذّر جلب المجلدات القديمة.')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="form-stack">
        <p className="confirm-modal-message">{subtitle}</p>

        {error && (
          <div className="inline-alert" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}

        <div className="backup-actions">
          <button type="button" className="button button-outline tiny-btn" disabled={loading || busy} onClick={() => void loadFolders()}>
            <RefreshCw size={14} /> تحديث قائمة المجلدات
          </button>
          <button type="button" className="button button-primary tiny-btn" disabled={busy} onClick={() => setShowCreateForm(v => !v)}>
            <FolderPlus size={14} /> إنشاء مجلد جديد
          </button>
          {onRequestFullDriveAccess && (
            <button type="button" className="button button-quiet tiny-btn" disabled={busy} onClick={() => void handleFullAccess()}>
              <Folder size={14} /> إظهار المجلدات القديمة في Drive
            </button>
          )}
        </div>

        {showCreateForm && (
          <form className="drive-create-folder-box" onSubmit={e => void handleCreate(e)}>
            <Field label="اسم المجلد الجديد في Google Drive">
              <input
                autoFocus
                required
                value={newFolderName}
                onChange={e => setNewFolderName(e.target.value)}
                placeholder="اكتب اسم المجلد الذي تريده"
              />
            </Field>
            <div className="inline-row-actions">
              <button type="button" className="button button-quiet tiny-btn" onClick={() => setShowCreateForm(false)}>إلغاء</button>
              <button type="submit" className="button button-primary tiny-btn" disabled={busy || !newFolderName.trim()}>
                {busy ? 'جارٍ الإنشاء...' : 'إنشاء واختيار المجلد'}
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="empty-state compact">
            <strong>جارٍ تحميل مجلدات Google Drive...</strong>
          </div>
        ) : (
          <div className="drive-backup-list">
            {folders.map(folder => {
              const isSelected = folder.id === currentFolderId
              return (
                <div key={folder.id} className={`drive-backup-row ${isSelected ? 'selected-folder' : ''}`}>
                  <div className="drive-folder-meta">
                    <Folder size={18} />
                    <div>
                      <strong>
                        {folder.name}
                        {isSelected && <span className="audit-badge action-create"> المجلد الحالي ✓</span>}
                      </strong>
                      <small>
                        آخر تعديل: {new Date(folder.modifiedTime).toLocaleDateString('ar-YE')}
                      </small>
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`button tiny-btn ${isSelected ? 'button-outline' : 'button-primary'}`}
                    onClick={() => {
                      onSelectFolder({ id: folder.id, name: folder.name })
                      onClose()
                    }}
                  >
                    <CheckCircle2 size={14} /> {isSelected ? 'مُختار' : 'اختيار هذا المجلد'}
                  </button>
                </div>
              )
            })}

            {!folders.length && (
              <div className="empty-state compact">
                <Folder size={28} />
                <strong>لم تظهر مجلدات بعد</strong>
                <p>اضغط «إنشاء مجلد جديد» لإنشاء مجلد باسم تختاره، أو اضغط «إظهار المجلدات القديمة في Drive» لاختيار مجلد سابق.</p>
              </div>
            )}

            <div className={`drive-backup-row ${currentFolderId === 'root' ? 'selected-folder' : ''}`}>
              <div className="drive-folder-meta">
                <Folder size={18} />
                <div>
                  <strong>
                    الجذر الرئيسي (My Drive)
                    {currentFolderId === 'root' && <span className="audit-badge action-create"> المجلد الحالي ✓</span>}
                  </strong>
                  <small>حفظ الملفات مباشرة في الصفحة الرئيسية لـ Google Drive</small>
                </div>
              </div>
              <button
                type="button"
                className="button button-outline tiny-btn"
                onClick={() => {
                  onSelectFolder({ id: 'root', name: 'الجذر (My Drive)' })
                  onClose()
                }}
              >
                اختيار الجذر
              </button>
            </div>
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="button button-quiet" onClick={onClose}>إغلاق</button>
        </div>
      </div>

      {googleConfigError && (
        <GoogleClientConfigModal
          initialError={googleConfigError}
          onRetry={requestFullAccessOrThrow}
          onSkipWithoutSync={() => {
            setGoogleConfigError(null)
            onClose()
          }}
          onClose={() => setGoogleConfigError(null)}
        />
      )}
    </Modal>
  )
}

export const DriveMissingFolderModal = ({
  missingFolder,
  onCreateNewFolder,
  onChooseOtherFolder,
  onClose,
}: {
  missingFolder: { folderId: string; folderName: string }
  onCreateNewFolder: (folderName: string) => Promise<void>
  onChooseOtherFolder: () => void
  onClose: () => void
}) => {
  const [creating, setCreating] = useState(false)
  const [folderName, setFolderName] = useState(missingFolder.folderName || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!folderName.trim()) return
    setBusy(true)
    setError('')
    try {
      await onCreateNewFolder(folderName.trim())
      onClose()
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'تعذّر إنشاء المجلد.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="مجلد المزامنة غير موجود" onClose={onClose}>
      <div className="form-stack">
        <div className="blocked-red-warning" role="alert">
          <div className="blocked-red-warning-head">
            <AlertTriangle size={20} />
            <strong>المجلد المختار «{missingFolder.folderName}» غير موجود أو تم حذفه في Google Drive.</strong>
          </div>
          <p className="confirm-modal-message">
            لن ننشئ أي مجلد تلقائياً. اختر ما تريد فعله:
          </p>
        </div>

        {error && <div className="inline-alert" role="alert">{error}</div>}

        {creating ? (
          <form className="form-stack" onSubmit={e => void handleCreate(e)}>
            <Field label="اسم المجلد الجديد">
              <input
                autoFocus
                required
                value={folderName}
                onChange={e => setFolderName(e.target.value)}
                placeholder="أدخل اسم المجلد"
              />
            </Field>
            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => setCreating(false)}>رجوع</button>
              <button type="submit" className="button button-primary" disabled={busy || !folderName.trim()}>
                {busy ? 'جارٍ الإنشاء...' : 'إنشاء المجلد والمتابعة'}
              </button>
            </div>
          </form>
        ) : (
          <div className="restore-mode-grid">
            <button type="button" className="button button-primary" onClick={() => setCreating(true)}>
              <FolderPlus size={16} /> إنشاء مجلد جديد
            </button>
            <button
              type="button"
              className="button button-outline"
              onClick={() => {
                onClose()
                onChooseOtherFolder()
              }}
            >
              <Folder size={16} /> اختيار مجلد آخر من Drive
            </button>
          </div>
        )}

        {!creating && (
          <div className="modal-actions">
            <button type="button" className="button button-quiet" onClick={onClose}>لاحقاً</button>
          </div>
        )}
      </div>
    </Modal>
  )
}


export const DriveImportBrowserModal = ({
  title = 'اختر ملفاً من Google Drive (.csv, .xlsx, .json)',
  actionLabel = 'اختيار الملف',
  currentSyncFolderId,
  driveState,
  onSelectFile,
  onAdoptSyncFolder,
  onCreateFolder,
  onRequestFullDriveAccess,
  onClose,
}: {
  title?: string
  actionLabel?: string
  currentSyncFolderId?: string
  driveState: GoogleDriveLinkState
  onSelectFile: (entry: DriveImportFileEntry) => Promise<void>
  onAdoptSyncFolder?: (folder: { id: string; name: string }) => void
  onCreateFolder?: (folderName: string) => Promise<DriveFolderEntry>
  onRequestFullDriveAccess?: () => Promise<GoogleDriveLinkState>
  onClose: () => void
}) => {
  const [view, setView] = useState<'folders' | 'files'>('folders')
  const [folders, setFolders] = useState<DriveFolderEntry[]>([])
  const [selectedFolder, setSelectedFolder] = useState<{ id: string; name: string } | null>(null)
  const [files, setFiles] = useState<DriveImportFileEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [missingErrorFolder, setMissingErrorFolder] = useState<{ id: string; name: string } | null>(null)
  const [newFolderName, setNewFolderName] = useState('')
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [googleConfigError, setGoogleConfigError] = useState<GoogleClientConfigError | null>(null)

  const loadFolders = useCallback(async (activeState = driveState) => {
    setLoading(true)
    setError('')
    try {
      const list = await listDriveFolders(activeState)
      setFolders(list)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'تعذّر تحميل مجلدات Google Drive.')
    } finally {
      setLoading(false)
    }
  }, [driveState])

  useEffect(() => {
    void loadFolders()
  }, [loadFolders])

  const openFolder = async (folder: { id: string; name: string }) => {
    setLoading(true)
    setError('')
    setMissingErrorFolder(null)
    setSelectedFolder(folder)
    try {
      const list = await listDriveImportFilesInFolder(driveState, folder.id, folder.name)
      setFiles(list)
      setView('files')
    } catch (issue) {
      if (issue instanceof DriveFolderMissingError) {
        setMissingErrorFolder({ id: issue.folderId, name: issue.folderName })
      } else {
        setError(issue instanceof Error ? issue.message : 'تعذّرت قراءة ملفات المجلد المختار.')
      }
    } finally {
      setLoading(false)
    }
  }

  const requestFullAccessOrThrow = async () => {
    if (!onRequestFullDriveAccess) return
    const updated = await onRequestFullDriveAccess()
    await loadFolders(updated)
  }

  const handleFullAccess = async () => {
    if (!onRequestFullDriveAccess) return
    setBusy(true)
    setError('')
    try {
      await requestFullAccessOrThrow()
    } catch (issue) {
      const configErr = asGoogleClientConfigError(issue)
      if (configErr) {
        setGoogleConfigError(configErr)
      } else {
        setError(issue instanceof Error ? issue.message : 'تعذّر عرض المجلدات القديمة.')
      }
    } finally {
      setBusy(false)
    }
  }

  const handleCreateFolder = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!onCreateFolder || !newFolderName.trim()) return
    setBusy(true)
    setError('')
    try {
      const created = await onCreateFolder(newFolderName.trim())
      setNewFolderName('')
      setShowCreateForm(false)
      setMissingErrorFolder(null)
      await loadFolders()
      await openFolder({ id: created.id, name: created.name })
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'تعذّر إنشاء المجلد.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="form-stack">
        {error && (
          <div className="inline-alert" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}

        {missingErrorFolder && (
          <div className="blocked-red-warning" role="alert">
            <div className="blocked-red-warning-head">
              <AlertTriangle size={18} />
              <strong>المجلد المختار «{missingErrorFolder.name}» غير موجود. اختر مجلداً آخر أو أنشئ مجلداً جديداً:</strong>
            </div>
            <div className="inline-row-actions">
              {onCreateFolder && (
                <button type="button" className="button button-primary tiny-btn" onClick={() => setShowCreateForm(true)}>
                  <FolderPlus size={14} /> إنشاء مجلد جديد
                </button>
              )}
              <button type="button" className="button button-outline tiny-btn" onClick={() => { setMissingErrorFolder(null); setView('folders') }}>
                اختيار مجلد آخر
              </button>
            </div>
          </div>
        )}

        {view === 'folders' ? (
          <>
            <p className="confirm-modal-message">
              <strong>الخطوة 1:</strong> اختر المجلد من Google Drive لعرض ملفات <code>.csv</code> و <code>.xlsx</code> و <code>.json</code> داخله:
            </p>
            <div className="backup-actions">
              <button type="button" className="button button-outline tiny-btn" disabled={loading || busy} onClick={() => void loadFolders()}>
                <RefreshCw size={14} /> تحديث المجلدات
              </button>
              {onCreateFolder && (
                <button type="button" className="button button-quiet tiny-btn" disabled={busy} onClick={() => setShowCreateForm(v => !v)}>
                  <FolderPlus size={14} /> إنشاء مجلد جديد
                </button>
              )}
              {onRequestFullDriveAccess && (
                <button type="button" className="button button-quiet tiny-btn" disabled={busy} onClick={() => void handleFullAccess()}>
                  <Folder size={14} /> إظهار كل مجلدات Drive القديمة
                </button>
              )}
            </div>

            {showCreateForm && onCreateFolder && (
              <form className="drive-create-folder-box" onSubmit={e => void handleCreateFolder(e)}>
                <Field label="اسم المجلد الجديد">
                  <input required value={newFolderName} onChange={e => setNewFolderName(e.target.value)} placeholder="اكتب اسم المجلد" />
                </Field>
                <div className="inline-row-actions">
                  <button type="button" className="button button-quiet tiny-btn" onClick={() => setShowCreateForm(false)}>إلغاء</button>
                  <button type="submit" className="button button-primary tiny-btn" disabled={busy}>إنشاء وفتح</button>
                </div>
              </form>
            )}

            {loading ? (
              <div className="empty-state compact"><strong>جارٍ تحميل مجلدات Google Drive...</strong></div>
            ) : (
              <div className="drive-backup-list">
                {folders.map(folder => {
                  const isSyncFolder = folder.id === currentSyncFolderId
                  return (
                    <div key={folder.id} className={`drive-backup-row ${isSyncFolder ? 'selected-folder' : ''}`}>
                      <div className="drive-folder-meta">
                        <Folder size={18} />
                        <div>
                          <strong>
                            {folder.name}
                            {isSyncFolder && <span className="audit-badge action-create"> مجلد المزامنة الحالي</span>}
                          </strong>
                          <small>{new Date(folder.modifiedTime).toLocaleDateString('ar-YE')}</small>
                        </div>
                      </div>
                      <button type="button" className="button button-primary tiny-btn" disabled={loading} onClick={() => void openFolder({ id: folder.id, name: folder.name })}>
                        فتح المجلد
                      </button>
                    </div>
                  )
                })}

                <div className={`drive-backup-row ${currentSyncFolderId === 'root' ? 'selected-folder' : ''}`}>
                  <div className="drive-folder-meta">
                    <Folder size={18} />
                    <div>
                      <strong>
                        الجذر الرئيسي (My Drive)
                        {currentSyncFolderId === 'root' && <span className="audit-badge action-create"> مجلد المزامنة الحالي</span>}
                      </strong>
                      <small>استعراض الملفات الموجودة مباشرة في جذر Drive</small>
                    </div>
                  </div>
                  <button type="button" className="button button-outline tiny-btn" disabled={loading} onClick={() => void openFolder({ id: 'root', name: 'الجذر (My Drive)' })}>
                    فتح الجذر
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="backup-actions">
              <button type="button" className="button button-quiet tiny-btn" onClick={() => { setView('folders'); setError('') }}>
                <ArrowRight size={14} /> الرجوع لقائمة المجلدات
              </button>
              {onAdoptSyncFolder && selectedFolder && selectedFolder.id !== currentSyncFolderId && (
                <button
                  type="button"
                  className="button button-outline tiny-btn"
                  onClick={() => onAdoptSyncFolder(selectedFolder)}
                >
                  <CheckCircle2 size={14} /> اعتماد «{selectedFolder.name}» كمجلد للمزامنة
                </button>
              )}
            </div>

            <div className="payment-invoice-summary">
              <strong>المجلد المختار: {selectedFolder?.name}</strong>
              <span>يتم عرض ملفات .csv و .xlsx و .json داخل هذا المجلد فقط.</span>
            </div>

            {loading ? (
              <div className="empty-state compact"><strong>جارٍ قراءة الملفات...</strong></div>
            ) : files.length ? (
              <div className="drive-backup-list">
                {files.map(file => (
                  <div key={file.id} className="drive-backup-row">
                    <div>
                      <strong dir="ltr">{file.name}</strong>
                      <small>
                        {formatFileSize(file.size)} • {new Date(file.modifiedTime).toLocaleDateString('ar-YE')}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="button button-primary tiny-btn"
                      disabled={busy}
                      onClick={() => {
                        setBusy(true)
                        void onSelectFile(file).finally(() => setBusy(false))
                      }}
                    >
                      {busy ? 'جارٍ التنزيل...' : actionLabel}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-state compact">
                <Folder size={28} />
                <strong>لا توجد ملفات .csv أو .xlsx أو .json داخل «{selectedFolder?.name}»</strong>
                <p>ارجع واختر مجلداً آخر من قائمة المجلدات.</p>
              </div>
            )}
          </>
        )}

        <div className="modal-actions">
          <button type="button" className="button button-quiet" onClick={onClose}>إغلاق</button>
        </div>
      </div>

      {googleConfigError && (
        <GoogleClientConfigModal
          initialError={googleConfigError}
          onRetry={requestFullAccessOrThrow}
          onSkipWithoutSync={() => {
            setGoogleConfigError(null)
            onClose()
          }}
          onClose={() => setGoogleConfigError(null)}
        />
      )}
    </Modal>
  )
}
