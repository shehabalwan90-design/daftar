import { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cloud,
  FileSpreadsheet,
  FolderOpen,
  Upload,
} from 'lucide-react'
import type {
  Customer,
  GoogleDriveLinkState,
  Supplier,
} from '../../types/ledger.types'
import {
  downloadDriveFileBuffer,
  DriveTokenExpiredError,
  formatFileSize,
  listDriveImportFiles,
  type DriveImportFileEntry,
} from '../../services/drive/googleDriveService'
import { parseSpreadsheetBuffer, type ParsedTableData } from '../../services/import/spreadsheetParser'
import {
  buildImportedRows,
  refreshMergeCandidatesForRows,
  validateColumnMapping,
  type ColumnMappingConfig,
  type ImportDirectionMode,
  type ImportedRowRecord,
  type ImportExecutionResult,
  type MappedColumnRole,
} from '../../services/import/importEngine'
import { Modal, useMoney } from '../shared'

const roleOptions: Array<{ id: MappedColumnRole; label: string }> = [
  { id: 'ignore', label: 'تجاهل هذا العمود' },
  { id: 'name', label: 'الاسم (إجباري)' },
  { id: 'amount', label: 'المبلغ (إجباري)' },
  { id: 'phone', label: 'رقم الجوال' },
  { id: 'date', label: 'التاريخ' },
  { id: 'direction', label: 'النوع (له أو عليه)' },
  { id: 'note', label: 'ملاحظة' },
]

export const ImportAccountsView = ({
  customers,
  suppliers,
  driveState,
  onConnectDrive,
  onExecuteImport,
  onToast,
}: {
  customers: Customer[]
  suppliers: Supplier[]
  driveState: GoogleDriveLinkState
  onConnectDrive: () => Promise<GoogleDriveLinkState>
  onExecuteImport: (rows: ImportedRowRecord[], fileName: string, origin: 'drive' | 'local') => Promise<ImportExecutionResult>
  onToast: (message: string) => void
}) => {
  const fmt = useMoney()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [step, setStep] = useState<'source' | 'mapping' | 'direction' | 'merge' | 'report'>('source')
  const [sourceOrigin, setSourceOrigin] = useState<'drive' | 'local'>('local')
  const [parsedTable, setParsedTable] = useState<ParsedTableData | null>(null)
  const [mapping, setMapping] = useState<ColumnMappingConfig>({})
  const [directionMode, setDirectionMode] = useState<ImportDirectionMode>('mixed')
  const [rows, setRows] = useState<ImportedRowRecord[]>([])
  const [resultReport, setResultReport] = useState<ImportExecutionResult | null>(null)

  const [driveModalOpen, setDriveModalOpen] = useState(false)
  const [driveFiles, setDriveFiles] = useState<DriveImportFileEntry[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const initMappingFromTable = (table: ParsedTableData, origin: 'drive' | 'local') => {
    // Do NOT guess columns! Every column starts unassigned ('ignore') so user maps explicitly.
    const initial: ColumnMappingConfig = {}
    table.headers.forEach((_, idx) => { initial[idx] = 'ignore' })
    setParsedTable(table)
    setMapping(initial)
    setSourceOrigin(origin)
    setResultReport(null)
    setError('')
    setStep('mapping')
  }

  const handleLocalFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const buffer = await file.arrayBuffer()
      const table = await parseSpreadsheetBuffer(file.name, buffer)
      initMappingFromTable(table, 'local')
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'تعذّرت قراءة الملف')
    } finally {
      setBusy(false)
    }
  }

  const handleOpenDrivePicker = async () => {
    setError('')
    setBusy(true)
    try {
      let activeDrive = driveState
      if (!activeDrive.linked || activeDrive.tokenExpired || !activeDrive.accessToken) {
        activeDrive = await onConnectDrive()
      }
      const files = await listDriveImportFiles(activeDrive)
      setDriveFiles(files)
      setDriveModalOpen(true)
    } catch (issue) {
      if (issue instanceof DriveTokenExpiredError) {
        setError('انتهت صلاحية ربط Google Drive، اضغط «اختر من Google Drive» لإعادة الربط.')
      } else {
        setError(issue instanceof Error ? issue.message : 'تعذّر عرض ملفات Google Drive')
      }
    } finally {
      setBusy(false)
    }
  }

  const handleSelectDriveFile = async (entry: DriveImportFileEntry) => {
    setBusy(true)
    setError('')
    try {
      const buffer = await downloadDriveFileBuffer(entry.id, driveState)
      const table = await parseSpreadsheetBuffer(entry.name, buffer)
      setDriveModalOpen(false)
      initMappingFromTable(table, 'drive')
      onToast(`تم تنزيل «${entry.name}» من Google Drive للمعاينة`)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'تعذّر تنزيل الملف من Drive')
    } finally {
      setBusy(false)
    }
  }

  const mappingCheck = useMemo(() => validateColumnMapping(mapping), [mapping])

  const handleRoleChange = (colIndex: number, role: MappedColumnRole) => {
    setMapping(prev => {
      const next = { ...prev }
      if (role !== 'ignore') {
        for (const [k, v] of Object.entries(next)) {
          if (v === role) next[Number(k)] = 'ignore'
        }
      }
      next[colIndex] = role
      return next
    })
  }

  const goFromMappingToDirection = () => {
    if (!parsedTable) return
    if (!mappingCheck.valid) {
      setError(`أوقفنا الاستيراد: يرجى تحديد عمود ${mappingCheck.missing.join(' و')} يدوياً أولاً (لا يتم التخمين أبداً).`)
      return
    }
    setError('')
    const built = buildImportedRows(parsedTable, mapping, directionMode, customers, suppliers)
    if (!built.length) {
      setError('لم نجد صفوفاً تحتوي على اسم ومبلغ صحيحين حسب الأعمدة المختارة.')
      return
    }
    setRows(built)
    setStep('direction')
  }

  const applyDirectionMode = (nextMode: ImportDirectionMode) => {
    setDirectionMode(nextMode)
    if (!parsedTable) return
    const rebuilt = buildImportedRows(parsedTable, mapping, nextMode, customers, suppliers)
    setRows(rebuilt)
  }

  const uncertainRows = useMemo(() => rows.filter(r => r.direction === 'uncertain'), [rows])
  const mergeCandidates = useMemo(() => rows.filter(r => r.mergeCandidate && r.direction !== 'skip'), [rows])

  const goFromDirectionToMerge = () => {
    if (uncertainRows.length > 0) {
      setError(`يوجد ${uncertainRows.length} صفوف «غير مؤكدة». يرجى تحديد نوع كل صف (لك عند الناس / عليك للناس / تجاهل) قبل المتابعة.`)
      return
    }
    setError('')
    setRows(prev => refreshMergeCandidatesForRows(prev, customers, suppliers))
    setStep('merge')
  }

  const finalizeImport = async () => {
    if (!parsedTable) return
    setBusy(true)
    setError('')
    try {
      const res = await onExecuteImport(rows, parsedTable.fileName, sourceOrigin)
      setResultReport(res)
      setStep('report')
      onToast(`تم استيراد ${res.importedCustomersCount} زبون و ${res.importedInvoicesCount} فاتورة بنجاح`)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'تعذّر إكمال الاستيراد')
    } finally {
      setBusy(false)
    }
  }

  const resetWizard = () => {
    setStep('source')
    setParsedTable(null)
    setMapping({})
    setRows([])
    setResultReport(null)
    setError('')
  }

  return (
    <div className="import-layout">
      <section className="content-card">
        <div className="section-heading inside">
          <div>
            <h2>استيراد حسابات من تطبيق آخر</h2>
            <p>استورد حساباتك من ملف CSV أو Excel (.xlsx) أو JSON عبر Google Drive أو من جهازك مباشرةً</p>
          </div>
          {step !== 'source' && (
            <button type="button" className="button button-quiet" onClick={resetWizard}>
              بدء استيراد جديد
            </button>
          )}
        </div>

        <div className="wizard-steps" aria-label="خطوات الاستيراد">
          <span className={step === 'source' ? 'active' : 'done'}>1. اختيار الملف</span>
          <span className={step === 'mapping' ? 'active' : step === 'direction' || step === 'merge' || step === 'report' ? 'done' : ''}>2. مطابقة الأعمدة</span>
          <span className={step === 'direction' ? 'active' : step === 'merge' || step === 'report' ? 'done' : ''}>3. التمييز (لك / عليك)</span>
          <span className={step === 'merge' ? 'active' : step === 'report' ? 'done' : ''}>4. الدمج والتأكيد</span>
          <span className={step === 'report' ? 'active' : ''}>5. التقرير</span>
        </div>

        {error && (
          <div className="inline-alert" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}

        {step === 'source' && (
          <div className="import-source-grid">
            <div className="import-source-card">
              <span className="setting-icon"><Cloud size={22} /></span>
              <h3>اختر من Google Drive</h3>
              <p>استعرض ملفات <code>.csv</code> و <code>.xlsx</code> و <code>.json</code> في مجلد <code>xdr_phase3b</code> والمجلدات الأخرى ونزّلها مباشرة داخل التطبيق دون حذف الملف الأصلي.</p>
              <button type="button" className="button button-primary" disabled={busy} onClick={() => void handleOpenDrivePicker()}>
                <FolderOpen size={17} /> {busy ? 'جارٍ الاتصال بـ Drive...' : 'اختر من Google Drive'}
              </button>
            </div>

            <div className="import-source-card">
              <span className="setting-icon"><Upload size={22} /></span>
              <h3>اختر ملفاً من جهازك</h3>
              <p>للمستخدمين بدون Google Drive: ارفع ملف <code>.csv</code> أو <code>.xlsx</code> أو <code>.json</code> من الجوال أو الكمبيوتر بنفس الخطوات.</p>
              <button type="button" className="button button-outline" disabled={busy} onClick={() => fileInputRef.current?.click()}>
                <FileSpreadsheet size={17} /> اختيار ملف محلي
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.json"
                className="sr-only-input"
                onChange={event => void handleLocalFile(event)}
              />
            </div>
          </div>
        )}

        {step === 'mapping' && parsedTable && (
          <div className="form-stack">
            <div className="payment-invoice-summary">
              <strong>ملف: {parsedTable.fileName}</strong>
              <span>عدد الصفوف المقروءة: {parsedTable.totalRowCount.toLocaleString('ar-YE')} صف</span>
            </div>

            <div>
              <h3>معاينة أول 5 صفوف</h3>
              <div className="preview-table-wrap">
                <table className="invoice-pdf-table">
                  <thead>
                    <tr>
                      {parsedTable.headers.map((header, idx) => (
                        <th key={idx}>{header}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {parsedTable.rows.slice(0, 5).map((row, rIdx) => (
                      <tr key={rIdx}>
                        {parsedTable.headers.map((_, cIdx) => (
                          <td key={cIdx}>{row[cIdx] || '—'}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3>مطابقة الأعمدة يدوياً (هذا العمود يقابل ماذا عندنا؟)</h3>
              <p className="form-hint">لا يقوم التطبيق بتخمين الأعمدة أبداً. يجب تحديد عمود <strong>الاسم</strong> وعمود <strong>المبلغ</strong> يدوياً للمتابعة.</p>
              <div className="column-mapping-grid">
                {parsedTable.headers.map((header, idx) => (
                  <div key={idx} className="column-mapping-card">
                    <div>
                      <strong>{header}</strong>
                      <small>مثال: {parsedTable.rows[0]?.[idx] || 'فارغ'}</small>
                    </div>
                    <select
                      aria-label={`مطابقة عمود ${header}`}
                      value={mapping[idx] ?? 'ignore'}
                      onChange={e => handleRoleChange(idx, e.target.value as MappedColumnRole)}
                    >
                      {roleOptions.map(opt => (
                        <option key={opt.id} value={opt.id}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => setStep('source')}>
                <ArrowRight size={16} /> رجوع
              </button>
              <button type="button" className="button button-primary" onClick={goFromMappingToDirection}>
                متابعة لخطوة التمييز <ArrowLeft size={16} />
              </button>
            </div>
          </div>
        )}

        {step === 'direction' && (
          <div className="form-stack">
            <div>
              <h3>هل هذا الملف كله «لك عند الناس» أم «عليك للناس» أم «مختلط»؟</h3>
              <div className="currency-grid">
                <button
                  type="button"
                  className={`currency-option ${directionMode === 'all_receivable' ? 'selected' : ''}`}
                  onClick={() => applyDirectionMode('all_receivable')}
                >
                  <strong>له</strong>
                  <span>كله لك عند الناس (زبائن)</span>
                </button>
                <button
                  type="button"
                  className={`currency-option ${directionMode === 'all_payable' ? 'selected' : ''}`}
                  onClick={() => applyDirectionMode('all_payable')}
                >
                  <strong>عليه</strong>
                  <span>كله عليك للناس (موردين)</span>
                </button>
                <button
                  type="button"
                  className={`currency-option ${directionMode === 'mixed' ? 'selected' : ''}`}
                  onClick={() => applyDirectionMode('mixed')}
                >
                  <strong>مختلط</strong>
                  <span>حسب عمود النوع (أو تأكيد يدوي)</span>
                </button>
              </div>
            </div>

            {uncertainRows.length > 0 && (
              <div className="blocked-red-warning">
                <div className="blocked-red-warning-head">
                  <AlertTriangle size={20} />
                  <strong>توجد {uncertainRows.length} صفوف «غير مؤكدة» — اختر نوع كل صف قبل الاستيراد:</strong>
                </div>
                <div className="uncertain-rows-list">
                  {rows.map((row, idx) => row.direction === 'uncertain' && (
                    <div key={row.rowIndex} className="uncertain-row-card">
                      <div>
                        <strong>{row.name} — {fmt(row.amount)}</strong>
                        <small>القيمة في الملف: «{row.rawDirection || 'غير محدد'}» {row.note ? `• ${row.note}` : ''}</small>
                      </div>
                      <div className="inline-row-actions">
                        <button
                          type="button"
                          className="button button-primary tiny-btn"
                          onClick={() => setRows(prev => prev.map((r, i) => i === idx ? { ...r, direction: 'receivable' } : r))}
                        >
                          لك عند الناس (زبون)
                        </button>
                        <button
                          type="button"
                          className="button button-outline tiny-btn"
                          onClick={() => setRows(prev => prev.map((r, i) => i === idx ? { ...r, direction: 'payable' } : r))}
                        >
                          عليك للناس (مورد)
                        </button>
                        <button
                          type="button"
                          className="button button-quiet tiny-btn"
                          onClick={() => setRows(prev => prev.map((r, i) => i === idx ? { ...r, direction: 'skip' } : r))}
                        >
                          تجاهل
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="payment-invoice-summary">
              <strong>ملخص التصنيف الحالي:</strong>
              <span>لك عند الناس (زبائن): {rows.filter(r => r.direction === 'receivable').length} صف ({fmt(rows.filter(r => r.direction === 'receivable').reduce((s, r) => s + r.amount, 0))})</span>
              <span>عليك للناس (موردين): {rows.filter(r => r.direction === 'payable').length} صف ({fmt(rows.filter(r => r.direction === 'payable').reduce((s, r) => s + r.amount, 0))})</span>
              <span>غير مؤكد: {uncertainRows.length} صف</span>
            </div>

            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => setStep('mapping')}>
                <ArrowRight size={16} /> رجوع لمطابقة الأعمدة
              </button>
              <button type="button" className="button button-primary" onClick={goFromDirectionToMerge}>
                متابعة لخطوة الدمج <ArrowLeft size={16} />
              </button>
            </div>
          </div>
        )}

        {step === 'merge' && (
          <div className="form-stack">
            <h3>مراجعة التكرارات والدمج ({mergeCandidates.length} تطابق محتمل)</h3>
            {mergeCandidates.length > 0 ? (
              <div className="uncertain-rows-list">
                {rows.map((row, idx) => row.mergeCandidate && row.direction !== 'skip' && (
                  <div key={row.rowIndex} className="merge-candidate-card">
                    <div>
                      <strong>
                        «{row.mergeCandidate.existingName}» موجود ({row.mergeCandidate.reason})، هل تريد دمج حسابه القديم مع هذا؟
                      </strong>
                      <small>
                        الصف المستورد: {row.name} {row.phone ? `(${row.phone})` : ''} • المبلغ: {fmt(row.amount)}
                      </small>
                    </div>
                    <div className="inline-row-actions">
                      <button
                        type="button"
                        className={`button tiny-btn ${row.mergeDecision === 'merge' ? 'button-primary' : 'button-outline'}`}
                        onClick={() => setRows(prev => prev.map((r, i) => i === idx ? { ...r, mergeDecision: 'merge' } : r))}
                      >
                        نعم، دمج مع الحساب الموجود
                      </button>
                      <button
                        type="button"
                        className={`button tiny-btn ${row.mergeDecision === 'create_new' ? 'button-dark' : 'button-quiet'}`}
                        onClick={() => setRows(prev => prev.map((r, i) => i === idx ? { ...r, mergeDecision: 'create_new' } : r))}
                      >
                        إنشاء حساب جديد
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="setup-hint">
                <CheckCircle2 size={17} />
                <span>لا توجد أسماء أو أرقام جوال مكررة؛ سيتم إنشاء الحسابات الجديدة تلقائياً.</span>
              </div>
            )}

            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => setStep('direction')}>
                <ArrowRight size={16} /> رجوع
              </button>
              <button type="button" className="button button-primary" disabled={busy} onClick={() => void finalizeImport()}>
                <CheckCircle2 size={17} /> {busy ? 'جارٍ الاستيراد...' : 'تنفيذ الاستيراد الآن'}
              </button>
            </div>
          </div>
        )}

        {step === 'report' && resultReport && (
          <div className="form-stack">
            <div className="payment-invoice-summary">
              <strong>تم استيراد البيانات بنجاح ✓</strong>
              <span>
                تم استيراد {resultReport.importedCustomersCount} زبون، {resultReport.importedInvoicesCount} فاتورة، إجمالي لك عند الناس {fmt(resultReport.totalReceivable)}، إجمالي عليك للناس {fmt(resultReport.totalPayable)}.
              </span>
              {resultReport.importedSuppliersCount > 0 && (
                <span>موردون جدد مضافون: {resultReport.importedSuppliersCount}</span>
              )}
              <span>تم حفظ العملية في سجل العمليات باسم الملف وتاريخه، ولم يتم حذف الملف الأصلي من Google Drive.</span>
            </div>
            <div className="modal-actions">
              <button type="button" className="button button-primary" onClick={resetWizard}>
                استيراد ملف آخر
              </button>
            </div>
          </div>
        )}
      </section>

      {driveModalOpen && (
        <Modal title="اختر ملفاً من Google Drive (.csv, .xlsx, .json)" onClose={() => setDriveModalOpen(false)} wide>
          <div className="form-stack">
            {driveFiles.length ? (
              <div className="drive-backup-list">
                {driveFiles.map(file => (
                  <div key={file.id} className="drive-backup-row">
                    <div>
                      <strong dir="ltr">{file.name}</strong>
                      <small>
                        المجلد: <b>{file.folderName}</b>
                        {file.inPriorityFolder ? ' ★' : ''}
                        {' • '}
                        {formatFileSize(file.size)}
                        {' • '}
                        {new Date(file.modifiedTime).toLocaleDateString('ar-YE')}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="button button-primary tiny-btn"
                      disabled={busy}
                      onClick={() => void handleSelectDriveFile(file)}
                    >
                      {busy ? 'جارٍ التنزيل...' : 'استيراد هذا الملف'}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-state compact">
                <FolderOpen size={28} />
                <strong>لم يتم العثور على ملفات .csv أو .xlsx أو .json في Drive</strong>
                <p>تأكد من وجود ملفات داخل مجلد <code>xdr_phase3b</code> أو أعد رفعها إلى Drive.</p>
              </div>
            )}
            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => setDriveModalOpen(false)}>إغلاق</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
