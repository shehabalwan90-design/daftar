import { useMemo, useRef, useState } from 'react'
import {
  AlertOctagon,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Cloud,
  Download,
  FileSpreadsheet,
  FolderOpen,
  Printer,
  Share2,
  Upload,
} from 'lucide-react'
import type { GoogleDriveLinkState, ShopData } from '../../types/ledger.types'
import {
  buildAnalysisWhatsAppText,
  computeAnalysisReport,
  extractExternalEntries,
  extractShopLedgerEntries,
  type AnalyzerEntry,
} from '../../services/analytics/dataAnalyzer'
import {
  validateColumnMapping,
  type ColumnMappingConfig,
  type MappedColumnRole,
} from '../../services/import/importEngine'
import { parseSpreadsheetBuffer, type ParsedTableData } from '../../services/import/spreadsheetParser'
import {
  asGoogleClientConfigError,
  createDriveFolder,
  downloadDriveFileBuffer,
  GoogleClientConfigError,
  type DriveFolderEntry,
  type DriveImportFileEntry,
} from '../../services/drive/googleDriveService'
import { DriveImportBrowserModal } from '../drive/DriveFolderPickerModal'
import { GoogleClientConfigModal } from '../drive/GoogleClientConfigModal'
import { invoicePdfBlob, printDocumentElement } from '../../services/invoices/invoicePdf'
import { useCurrency, useMoney } from '../shared'

const analyzerRoleOptions: Array<{ id: MappedColumnRole; label: string }> = [
  { id: 'ignore', label: 'تجاهل هذا العمود' },
  { id: 'name', label: 'الاسم (إجباري)' },
  { id: 'amount', label: 'المبلغ (إجباري)' },
  { id: 'direction', label: 'النوع: له أو عليه' },
  { id: 'date', label: 'التاريخ' },
  { id: 'phone', label: 'رقم الجوال' },
  { id: 'note', label: 'ملاحظة' },
]

export const DataAnalysisView = ({
  data,
  driveState,
  onConnectDrive,
  onAdoptSyncFolder,
  onToast,
}: {
  data: ShopData
  driveState: GoogleDriveLinkState
  onConnectDrive: (options?: { fullDriveAccess?: boolean; skipFolderPrompt?: boolean }) => Promise<GoogleDriveLinkState>
  onAdoptSyncFolder: (folder: { id: string; name: string }) => void
  onToast: (message: string) => void
}) => {
  const fmt = useMoney()
  const currency = useCurrency()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const reportRef = useRef<HTMLDivElement>(null)

  const [sourceMode, setSourceMode] = useState<'shop' | 'external'>('shop')
  const [parsedTable, setParsedTable] = useState<ParsedTableData | null>(null)
  const [mapping, setMapping] = useState<ColumnMappingConfig>({})
  const [externalStep, setExternalStep] = useState<'pick' | 'map' | 'confirm_uncertain' | 'done'>('pick')
  const [externalEntries, setExternalEntries] = useState<AnalyzerEntry[]>([])
  const [confirmedMerges, setConfirmedMerges] = useState<Record<string, boolean>>({})
  const [driveModalOpen, setDriveModalOpen] = useState(false)
  const [googleConfigError, setGoogleConfigError] = useState<GoogleClientConfigError | null>(null)
  const [busy, setBusy] = useState(false)
  const [busyPdf, setBusyPdf] = useState(false)
  const [error, setError] = useState('')

  const shopEntries = useMemo(() => extractShopLedgerEntries(data), [data])
  const activeEntries = sourceMode === 'shop' ? shopEntries : externalEntries

  const report = useMemo(
    () => computeAnalysisReport(activeEntries, confirmedMerges),
    [activeEntries, confirmedMerges],
  )

  const handleLocalFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const buf = await file.arrayBuffer()
      const table = await parseSpreadsheetBuffer(file.name, buf)
      const initial: ColumnMappingConfig = {}
      table.headers.forEach((_, idx) => { initial[idx] = 'ignore' })
      setParsedTable(table)
      setMapping(initial)
      setConfirmedMerges({})
      setExternalStep('map')
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'تعذّرت قراءة الملف')
    } finally {
      setBusy(false)
    }
  }

  const openDriveOrThrow = async () => {
    setError('')
    if (!driveState.linked || driveState.tokenExpired || !driveState.accessToken) {
      await onConnectDrive({ skipFolderPrompt: true })
    }
    setDriveModalOpen(true)
  }

  const handleOpenDrive = async () => {
    setBusy(true)
    try {
      await openDriveOrThrow()
    } catch (issue) {
      const configErr = asGoogleClientConfigError(issue)
      if (configErr) {
        setError('')
        setGoogleConfigError(configErr)
      } else {
        setError(issue instanceof Error ? issue.message : 'تعذّر الاتصال بـ Google Drive')
      }
    } finally {
      setBusy(false)
    }
  }

  const handlePickDrive = async (entry: DriveImportFileEntry) => {
    setBusy(true)
    setError('')
    try {
      const buf = await downloadDriveFileBuffer(entry.id, driveState)
      const table = await parseSpreadsheetBuffer(entry.name, buf)
      const initial: ColumnMappingConfig = {}
      table.headers.forEach((_, idx) => { initial[idx] = 'ignore' })
      setParsedTable(table)
      setMapping(initial)
      setConfirmedMerges({})
      setDriveModalOpen(false)
      setExternalStep('map')
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'تعذّر تنزيل الملف من Drive')
    } finally {
      setBusy(false)
    }
  }

  const handleRoleChange = (colIdx: number, role: MappedColumnRole) => {
    setMapping(prev => {
      const next = { ...prev }
      if (role !== 'ignore') {
        for (const [k, v] of Object.entries(next)) {
          if (v === role) next[Number(k)] = 'ignore'
        }
      }
      next[colIdx] = role
      return next
    })
  }

  const runMappingToEntries = () => {
    if (!parsedTable) return
    const check = validateColumnMapping(mapping)
    if (!check.valid) {
      setError(`لا يمكن التخمين: اختر عمود ${check.missing.join(' و')} يدوياً للمتابعة.`)
      return
    }
    setError('')
    const entries = extractExternalEntries(parsedTable, mapping)
    if (!entries.length) {
      setError('لم يتم العثور على صفوف صالحة في الملف.')
      return
    }
    setExternalEntries(entries)
    const hasUncertain = entries.some(e => e.direction === 'uncertain')
    setExternalStep(hasUncertain ? 'confirm_uncertain' : 'done')
  }

  const downloadPdf = async () => {
    if (!reportRef.current) return
    setBusyPdf(true)
    try {
      const blob = await invoicePdfBlob(reportRef.current)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `daftar-analysis-${new Date().toISOString().slice(0, 10)}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      onToast('تم تنزيل تقرير تحليل البيانات بصيغة PDF')
    } catch (issue) {
      onToast(issue instanceof Error ? issue.message : 'تعذّر إنشاء PDF')
    } finally {
      setBusyPdf(false)
    }
  }

  const printReport = () => {
    if (!reportRef.current) return
    printDocumentElement(reportRef.current, `تحليل الحسابات - ${data.shop.name}`)
  }

  const shareWhatsApp = () => {
    const text = buildAnalysisWhatsAppText(data.shop.name, report, currency)
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer')
  }

  const uncertainExternal = externalEntries.filter(e => e.direction === 'uncertain')
  const showReportBody = sourceMode === 'shop' || externalStep === 'done'

  return (
    <div className="report-layout">
      <section className="content-card">
        <div className="section-heading inside">
          <div>
            <h2>تحليل البيانات الذكي (محلي 100٪)</h2>
            <p>تحليل بيانات دفترك الحالي أو ملف خارجي دون إرسال أي بيانات لخوادم خارجية</p>
          </div>
          {showReportBody && (
            <div className="heading-actions report-actions">
              <button className="button button-outline" disabled={busyPdf} onClick={() => void downloadPdf()}>
                <Download size={16} /> {busyPdf ? 'جارٍ التجهيز...' : 'تصدير PDF'}
              </button>
              <button className="button button-outline" onClick={printReport}>
                <Printer size={16} /> طباعة
              </button>
              <button className="button whatsapp-button" onClick={shareWhatsApp}>
                <Share2 size={16} /> مشاركة واتساب
              </button>
            </div>
          )}
        </div>

        <div className="subtab-bar" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === 'shop'}
            className={`subtab-btn ${sourceMode === 'shop' ? 'active' : ''}`}
            onClick={() => { setSourceMode('shop'); setError('') }}
          >
            <BarChart3 size={16} /> تحليل الدفتر الحالي ({data.shop.name})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === 'external'}
            className={`subtab-btn ${sourceMode === 'external' ? 'active' : ''}`}
            onClick={() => { setSourceMode('external'); setError('') }}
          >
            <FileSpreadsheet size={16} /> تحليل ملف خارجي (.csv / .xlsx / .json)
          </button>
        </div>

        {error && (
          <div className="inline-alert" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}

        {sourceMode === 'external' && externalStep === 'pick' && (
          <div className="import-source-grid">
            <div className="import-source-card">
              <span className="setting-icon"><Upload size={22} /></span>
              <h3>رفع ملف من جهازك</h3>
              <p>اختر ملف <code>.csv</code> أو <code>.xlsx</code> أو <code>.json</code> لتحليله محلياً.</p>
              <button type="button" className="button button-primary" disabled={busy} onClick={() => fileInputRef.current?.click()}>
                <FileSpreadsheet size={16} /> اختيار ملف من الجهاز
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.json"
                className="sr-only-input"
                onChange={e => void handleLocalFile(e)}
              />
            </div>

            <div className="import-source-card">
              <span className="setting-icon"><Cloud size={22} /></span>
              <h3>اختيار ملف من Google Drive</h3>
              <p>حلّل ملفاتك في Google Drive محلياً بدون تغيير الملف الأصلي.</p>
              <button type="button" className="button button-outline" disabled={busy} onClick={() => void handleOpenDrive()}>
                <FolderOpen size={16} /> اختر من Google Drive
              </button>
            </div>
          </div>
        )}

        {sourceMode === 'external' && externalStep === 'map' && parsedTable && (
          <div className="form-stack">
            <div className="payment-invoice-summary">
              <strong>ملف: {parsedTable.fileName}</strong>
              <span>معاينة أول 5 صفوف — حدد كل عمود يدوياً (لا يتم التخمين أبداً)</span>
            </div>
            <div className="preview-table-wrap">
              <table className="invoice-pdf-table">
                <thead>
                  <tr>{parsedTable.headers.map((h, i) => <th key={i}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {parsedTable.rows.slice(0, 5).map((r, ri) => (
                    <tr key={ri}>{parsedTable.headers.map((_, ci) => <td key={ci}>{r[ci] || '—'}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="column-mapping-grid">
              {parsedTable.headers.map((header, idx) => (
                <div key={idx} className="column-mapping-card">
                  <div>
                    <strong>{header}</strong>
                    <small>مثال: {parsedTable.rows[0]?.[idx] || 'فارغ'}</small>
                  </div>
                  <select value={mapping[idx] ?? 'ignore'} onChange={e => handleRoleChange(idx, e.target.value as MappedColumnRole)}>
                    {analyzerRoleOptions.map(opt => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
                  </select>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => setExternalStep('pick')}>تغيير الملف</button>
              <button type="button" className="button button-primary" onClick={runMappingToEntries}>تحليل الملف</button>
            </div>
          </div>
        )}

        {sourceMode === 'external' && externalStep === 'confirm_uncertain' && (
          <div className="form-stack">
            <div className="blocked-red-warning">
              <div className="blocked-red-warning-head">
                <AlertTriangle size={20} />
                <strong>
                  توجد {uncertainExternal.length} صفوف «غير مؤكدة» (لا نفترض أبداً أنها «له»). حدد نوع كل صف:
                </strong>
              </div>
              <div className="uncertain-rows-list">
                {externalEntries.map((entry, idx) => entry.direction === 'uncertain' && (
                  <div key={entry.id} className="uncertain-row-card">
                    <div>
                      <strong>{entry.name} — {fmt(entry.amount)}</strong>
                      <small>النوع في الملف: «{entry.rawDirection || 'غير محدد'}»</small>
                    </div>
                    <div className="inline-row-actions">
                      <button
                        type="button"
                        className="button button-primary tiny-btn"
                        onClick={() => setExternalEntries(prev => prev.map((it, i) => i === idx ? { ...it, direction: 'receivable' } : it))}
                      >
                        له (لك عند الناس)
                      </button>
                      <button
                        type="button"
                        className="button button-outline tiny-btn"
                        onClick={() => setExternalEntries(prev => prev.map((it, i) => i === idx ? { ...it, direction: 'payable' } : it))}
                      >
                        عليه (عليك للناس)
                      </button>
                      <button
                        type="button"
                        className="button button-quiet tiny-btn"
                        onClick={() => setExternalEntries(prev => prev.map((it, i) => i === idx ? { ...it, direction: 'skip' } : it))}
                      >
                        تجاهل
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="button button-quiet" onClick={() => setExternalStep('map')}>رجوع</button>
              <button
                type="button"
                className="button button-primary"
                disabled={uncertainExternal.length > 0}
                onClick={() => setExternalStep('done')}
              >
                عرض التقرير النهائي
              </button>
            </div>
          </div>
        )}

        {showReportBody && (
          <div className="form-stack">
            {sourceMode === 'external' && (
              <div className="backup-actions">
                <button type="button" className="button button-quiet tiny-btn" onClick={() => setExternalStep('pick')}>
                  تحليل ملف خارجي آخر
                </button>
              </div>
            )}

            {report.mergeSuggestions.length > 0 && (
              <div className="suggestion-merge-panel">
                <h3>اقتراحات دمج الأسماء المتشابهة (&gt;90٪ أو نفس الجوال) — للتأكيد فقط</h3>
                <div className="uncertain-rows-list">
                  {report.mergeSuggestions.map(pair => (
                    <div key={pair.pairKey} className="merge-candidate-card">
                      <div>
                        <strong>
                          «{pair.secondaryName}» و «{pair.primaryName}» ({pair.reason})
                        </strong>
                        <small>هل تريد اعتبارهما حساباً واحداً في التقرير؟</small>
                      </div>
                      <button
                        type="button"
                        className={`button tiny-btn ${pair.confirmed ? 'button-primary' : 'button-outline'}`}
                        onClick={() => setConfirmedMerges(prev => ({ ...prev, [pair.pairKey]: !prev[pair.pairKey] }))}
                      >
                        <CheckCircle2 size={14} /> {pair.confirmed ? 'مدموج ✓ (اضغط لإلغاء الدمج)' : 'تأكيد الدمج كحساب واحد'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="invoice-pdf-document report-document" ref={reportRef} dir="rtl">
              <header className="invoice-pdf-header">
                <div>
                  <strong>{data.shop.name}</strong>
                  <span>تقرير تحليل الحسابات ({sourceMode === 'shop' ? 'الدفتر الحالي' : parsedTable?.fileName})</span>
                </div>
                <b>{new Date().toLocaleDateString('ar-YE', { year: 'numeric', month: 'long', day: 'numeric' })}</b>
              </header>

              <div className="report-kpi-grid analysis-kpi-grid">
                <div className="report-kpi highlight">
                  <span>إجمالي لك عند الناس (له)</span>
                  <strong>{fmt(report.totalReceivable)}</strong>
                </div>
                <div className="report-kpi">
                  <span>إجمالي عليك للناس (عليه)</span>
                  <strong>{fmt(report.totalPayable)}</strong>
                </div>
                <div className={`report-kpi ${report.netBalance >= 0 ? 'highlight' : ''}`}>
                  <span>{report.netBalance >= 0 ? 'الصافي (لك)' : 'الصافي (عليك)'}</span>
                  <strong>{fmt(Math.abs(report.netBalance))}</strong>
                </div>
              </div>

              <div className="analysis-two-cols">
                <section className="report-section">
                  <h3>أكبر 5 مدينين لك</h3>
                  {report.top5Debtors.length ? (
                    <table className="invoice-pdf-table">
                      <thead><tr><th>#</th><th>الاسم</th><th>المبلغ</th></tr></thead>
                      <tbody>
                        {report.top5Debtors.map((item, idx) => (
                          <tr key={item.name}>
                            <td>{idx + 1}</td>
                            <td>{item.name}</td>
                            <td>{fmt(item.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className="report-empty-note">لا توجد ديون لك عند الناس.</p>
                  )}
                </section>

                <section className="report-section">
                  <h3>أكبر 5 ديون عليك</h3>
                  {report.top5Payables.length ? (
                    <table className="invoice-pdf-table">
                      <thead><tr><th>#</th><th>المورد / الدائن</th><th>المبلغ</th></tr></thead>
                      <tbody>
                        {report.top5Payables.map((item, idx) => (
                          <tr key={item.name}>
                            <td>{idx + 1}</td>
                            <td>{item.name}</td>
                            <td>{fmt(item.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className="report-empty-note">لا توجد ديون عليك للناس.</p>
                  )}
                </section>
              </div>

              <section className="report-section">
                <h3><AlertOctagon size={17} /> الديون الأقدم من 30 يوم ({report.overdue30.length.toLocaleString('ar-YE')})</h3>
                {report.overdue30.length ? (
                  <table className="invoice-pdf-table">
                    <thead><tr><th>الاسم</th><th>النوع</th><th>العمر (أيام)</th><th>المبلغ</th></tr></thead>
                    <tbody>
                      {report.overdue30.map((item, idx) => (
                        <tr key={`${item.name}-${idx}`}>
                          <td>{item.name}</td>
                          <td>{item.direction === 'receivable' ? 'لك عند الناس' : 'عليك للناس'}</td>
                          <td>{item.daysOld.toLocaleString('ar-YE')} يوم</td>
                          <td>{fmt(item.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="report-empty-note">لا توجد ديون أقدم من 30 يوماً.</p>
                )}
              </section>

              <footer className="invoice-pdf-footer">
                <small>تحليل محلي خاص بالمحل — Generated by Daftar App</small>
              </footer>
            </div>
          </div>
        )}
      </section>

      {driveModalOpen && (
        <DriveImportBrowserModal
          title="اختر ملفاً من Google Drive للتحليل"
          actionLabel="اختيار وتحليل"
          currentSyncFolderId={data.shop.driveFolderId ?? driveState.folderId}
          driveState={driveState}
          onSelectFile={handlePickDrive}
          onAdoptSyncFolder={folder => {
            onAdoptSyncFolder(folder)
            onToast(`تم اعتماد «${folder.name}» كمجلد المزامنة الحالي`)
          }}
          onCreateFolder={(name: string): Promise<DriveFolderEntry> => createDriveFolder(driveState, name)}
          onRequestFullDriveAccess={() => onConnectDrive({ fullDriveAccess: true, skipFolderPrompt: true })}
          onClose={() => setDriveModalOpen(false)}
        />
      )}

      {googleConfigError && (
        <GoogleClientConfigModal
          initialError={googleConfigError}
          onRetry={openDriveOrThrow}
          onSkipWithoutSync={() => {
            setGoogleConfigError(null)
            setError('')
            onToast('تم تخطي المزامنة السحابية — يمكنك رفع ملف محلي أو تحليل دفترك الحالي بدون مزامنة.')
          }}
          onClose={() => setGoogleConfigError(null)}
        />
      )}
    </div>
  )
}
