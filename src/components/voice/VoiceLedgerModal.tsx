import { useEffect, useRef, useState } from 'react'
import {
  AlertOctagon,
  Bot,
  Check,
  History,
  Mic,
  Printer,
  Send,
  Share2,
  Trash2,
  X,
} from 'lucide-react'
import {
  runAssistantCommand,
  type AccountStatementData,
  type PendingAssistantAction,
} from '../../services/ai/assistantEngine'
import { listenForArabicSpeech } from '../../services/ai/voiceParserService'
import { invoicePdfBlob, printDocumentElement } from '../../services/invoices/invoicePdf'
import type {
  CashSale,
  Customer,
  Product,
  Supplier,
  SupplierTransaction,
  Transaction,
  TransactionItem,
  TransactionType,
} from '../../types/ledger.types'
import { Modal, useCurrency, useMoney } from '../shared'

interface ChatMessage {
  id: string
  sender: 'user' | 'bot'
  text: string
  timestamp: string
  disambiguation?: { customers: Customer[]; originalCommand: string }
  disambiguateSuppliers?: { suppliers: Supplier[]; originalCommand: string }
  pendingAction?: PendingAssistantAction
  actionStatus?: 'pending' | 'confirmed' | 'cancelled'
  statement?: AccountStatementData
  dailyReportShareText?: string
  openDailyReport?: boolean
}

interface ActionHistoryEntry {
  id: string
  summary: string
  timestamp: string
}

const historyKey = (shopId: string) => `daftar-ai-action-history:${shopId}`

const readHistory = (shopId: string): ActionHistoryEntry[] => {
  try {
    const raw = localStorage.getItem(historyKey(shopId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

const quickSuggestions = [
  'كم باقي لي عند الناس؟',
  'من أكثر واحد مديون؟',
  'كم بعت اليوم؟',
  'من اللي ما سدد له شهر؟',
  'وش المنتجات اللي بتخلص؟',
  'اعمل تقرير اليوم',
]

export const VoiceLedgerModal = ({
  customers,
  products,
  transactions,
  suppliers,
  supplierTransactions,
  cashSales,
  shopId,
  shopName,
  onSaveTransaction,
  onAddCustomer,
  onDeleteTransaction,
  onPaySupplier,
  onToggleBlock,
  onOpenDailyReport,
  onClose,
}: {
  customers: Customer[]
  products: Product[]
  transactions: Transaction[]
  suppliers: Supplier[]
  supplierTransactions: SupplierTransaction[]
  cashSales: CashSale[]
  shopId: string
  shopName: string
  onSaveTransaction: (input: { customerId: string; type: TransactionType; items: TransactionItem[]; amount: number; note?: string }) => void
  onAddCustomer: (input: { name: string; phone: string; creditLimit: number; cycle: 'monthly' }) => Promise<Customer>
  onDeleteTransaction: (transactionId: string) => void
  onPaySupplier: (input: { supplierId: string; amount: number; note?: string }) => void
  onToggleBlock: (customerId: string, blocked: boolean) => void
  onOpenDailyReport: () => void
  onClose: () => void
}) => {
  const currency = useCurrency()
  const fmt = useMoney()
  const [input, setInput] = useState('')
  const [listening, setListening] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [history, setHistory] = useState<ActionHistoryEntry[]>(() => readHistory(shopId))
  const [blockedAck, setBlockedAck] = useState<Record<string, boolean>>({})
  const [statementForPdf, setStatementForPdf] = useState<AccountStatementData | null>(null)
  const statementRef = useRef<HTMLDivElement>(null)
  const feedRef = useRef<HTMLDivElement>(null)

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      sender: 'bot',
      text: 'أهلاً بك في المساعد الذكي لدفتر! اكتب أو تكلّم باليمني كأنك تكلم العامل — مثال: «كم على أحمد؟» أو «ضيف على حساب جابر كيس سكر ب 8000» أو «اجمع لي حساب أحمد محمد علي».',
      timestamp: new Date().toISOString(),
    },
  ])

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages])

  const logHistory = (summary: string) => {
    const entry: ActionHistoryEntry = {
      id: crypto.randomUUID(),
      summary,
      timestamp: new Date().toISOString(),
    }
    const next = [entry, ...history].slice(0, 100)
    setHistory(next)
    localStorage.setItem(historyKey(shopId), JSON.stringify(next))
  }

  const submitCommand = (rawText: string) => {
    const trimmed = rawText.trim()
    if (!trimmed) return
    const now = new Date().toISOString()
    const userMsg: ChatMessage = { id: crypto.randomUUID(), sender: 'user', text: trimmed, timestamp: now }
    const lastBot = [...messages].reverse().find(m => m.sender === 'bot')
    let effectiveCommand = trimmed
    let response = runAssistantCommand(effectiveCommand, {
      shopId,
      shopName,
      currency,
      customers,
      products,
      transactions,
      suppliers,
      supplierTransactions,
      cashSales,
    })

    if (response.replyText === 'ما فهمت، ممكن تعيد؟' && lastBot?.disambiguation) {
      effectiveCommand = `${lastBot.disambiguation.originalCommand} ${trimmed}`
      response = runAssistantCommand(effectiveCommand, {
        shopId,
        shopName,
        currency,
        customers,
        products,
        transactions,
        suppliers,
        supplierTransactions,
        cashSales,
      })
    } else if (response.replyText === 'ما فهمت، ممكن تعيد؟' && lastBot?.disambiguateSuppliers) {
      effectiveCommand = `${lastBot.disambiguateSuppliers.originalCommand} ${trimmed}`
      response = runAssistantCommand(effectiveCommand, {
        shopId,
        shopName,
        currency,
        customers,
        products,
        transactions,
        suppliers,
        supplierTransactions,
        cashSales,
      })
    }

    const botMsg: ChatMessage = {
      id: crypto.randomUUID(),
      sender: 'bot',
      text: response.replyText,
      timestamp: new Date().toISOString(),
      disambiguation: response.disambiguation,
      disambiguateSuppliers: response.disambiguateSuppliers,
      pendingAction: response.pendingAction,
      actionStatus: response.pendingAction ? 'pending' : undefined,
      statement: response.statement,
      dailyReportShareText: response.dailyReportShareText,
      openDailyReport: response.openDailyReport,
    }

    setMessages(current => [...current, userMsg, botMsg])
    setInput('')
  }

  const handleConfirmAction = async (msgId: string, action: PendingAssistantAction) => {
    if (action.kind === 'add_debt' && action.customer.blocked && !blockedAck[msgId]) {
      return
    }
    let summary = ''
    if (action.kind === 'add_debt') {
      onSaveTransaction({
        customerId: action.customer.id,
        type: 'debt',
        items: action.items,
        amount: action.amount,
        note: action.note,
      })
      summary = `تسجيل دين على ${action.customer.name} بمبلغ ${fmt(action.amount)}`
    } else if (action.kind === 'add_payment') {
      onSaveTransaction({
        customerId: action.customer.id,
        type: 'payment',
        items: [],
        amount: action.amount,
        note: action.note,
      })
      summary = `تسجيل سداد من ${action.customer.name} بمبلغ ${fmt(action.amount)}`
    } else if (action.kind === 'add_customer') {
      await onAddCustomer({ name: action.name, phone: action.phone, creditLimit: 0, cycle: 'monthly' })
      summary = `إضافة زبون جديد: ${action.name}`
    } else if (action.kind === 'delete_last_tx') {
      onDeleteTransaction(action.transaction.id)
      summary = `حذف آخر عملية للزبون ${action.customer.name} (${fmt(action.transaction.amount)})`
    } else if (action.kind === 'pay_supplier') {
      onPaySupplier({ supplierId: action.supplier.id, amount: action.amount, note: 'سداد عبر المساعد الذكي' })
      summary = `سداد للمورد ${action.supplier.name} بمبلغ ${fmt(action.amount)}`
    } else if (action.kind === 'toggle_block') {
      onToggleBlock(action.customer.id, action.blocked)
      summary = `${action.blocked ? 'حظر' : 'فك الحظر عن'} ${action.customer.name}`
    }

    logHistory(summary)
    setMessages(current => [
      ...current.map(m => m.id === msgId ? { ...m, actionStatus: 'confirmed' as const } : m),
      {
        id: crypto.randomUUID(),
        sender: 'bot',
        text: `✅ تم التنفيذ والحفظ: ${summary}`,
        timestamp: new Date().toISOString(),
      },
    ])
  }

  const handleCancelAction = (msgId: string) => {
    setMessages(current => [
      ...current.map(m => m.id === msgId ? { ...m, actionStatus: 'cancelled' as const } : m),
      {
        id: crypto.randomUUID(),
        sender: 'bot',
        text: 'تم الإلغاء ولم يتسجل أي تغيير.',
        timestamp: new Date().toISOString(),
      },
    ])
  }

  const listen = async () => {
    setListening(true)
    try {
      const transcript = await listenForArabicSpeech()
      submitCommand(transcript)
    } catch (issue) {
      setMessages(current => [...current, {
        id: crypto.randomUUID(),
        sender: 'bot',
        text: issue instanceof Error ? issue.message : 'تعذّر التقاط الصوت.',
        timestamp: new Date().toISOString(),
      }])
    } finally {
      setListening(false)
    }
  }

  const exportStatementPdf = async (statement: AccountStatementData, mode: 'download' | 'print') => {
    setStatementForPdf(statement)
    window.setTimeout(() => {
      void (async () => {
        if (!statementRef.current) return
        if (mode === 'print') {
          printDocumentElement(statementRef.current, `كشف حساب ${statement.customer.name}`)
          return
        }
        const blob = await invoicePdfBlob(statementRef.current)
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = `daftar-statement-${statement.customer.name}.pdf`
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      })()
    }, 100)
  }

  const shareStatementWhatsApp = (statement: AccountStatementData) => {
    const lines = statement.lines.map(l => `- ${l.dateLabel} - ${l.itemLabel} - ${fmt(l.amount)}`).join('\n')
    const text = [
      `كشف حساب من ${shopName}`,
      `${statement.customer.name}${statement.customer.phone ? ` (${statement.customer.phone})` : ''}`,
      `الإجمالي: ${fmt(statement.totalDebt)}`,
      lines,
      `المسدّد: ${fmt(statement.totalPaid)}`,
      `المتبقي: ${fmt(statement.remaining)}`,
    ].join('\n')
    const phoneDigits = statement.customer.phone.replace(/\D/g, '')
    const url = phoneDigits
      ? `https://wa.me/${phoneDigits}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  return <Modal title="المساعد الذكي — دَفتر" onClose={onClose} wide>
    <div className="wa-chat-shell">
      <header className="wa-chat-header">
        <div className="wa-bot-avatar"><Bot size={20} /></div>
        <div className="wa-bot-meta">
          <strong>مساعد {shopName} الذكي</strong>
          <small><span className="wa-online-dot" /> يفهم اللهجة اليمنية بالصوت والكتابة</small>
        </div>
        <button type="button" className="button button-outline-light wa-history-btn" onClick={() => setShowHistory(v => !v)}>
          <History size={15} /> {showHistory ? 'المحادثة' : `السجل (${history.length})`}
        </button>
      </header>

      {showHistory ? (
        <div className="wa-history-panel">
          <div className="wa-history-head">
            <strong>سجل عمليات المساعد الذكي</strong>
            {history.length > 0 && (
              <button type="button" className="text-button" onClick={() => { setHistory([]); localStorage.removeItem(historyKey(shopId)) }}>
                <Trash2 size={14} /> مسح السجل
              </button>
            )}
          </div>
          {history.length ? (
            <div className="wa-history-list">
              {history.map(item => (
                <div key={item.id} className="wa-history-item">
                  <strong>{item.summary}</strong>
                  <small>{new Date(item.timestamp).toLocaleString('ar-YE', { dateStyle: 'medium', timeStyle: 'short' })}</small>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state compact"><strong>لا توجد عمليات مسجلة بعد</strong><p>كل عملية تؤكدها عبر المساعد ستُحفظ هنا بالتاريخ والوقت.</p></div>
          )}
        </div>
      ) : (
        <>
          <div className="wa-chat-feed" ref={feedRef}>
            {messages.map(msg => (
              <div key={msg.id} className={`wa-bubble-row ${msg.sender}`}>
                <article className={`wa-bubble ${msg.sender}`}>
                  <p className="wa-bubble-text">{msg.text}</p>

                  {msg.disambiguation && (
                    <div className="wa-choice-list">
                      {msg.disambiguation.customers.map(cust => (
                        <button
                          key={cust.id}
                          type="button"
                          className="wa-choice-btn"
                          onClick={() => submitCommand(`${msg.disambiguation!.originalCommand} ${cust.name}`)}
                        >
                          <strong>{cust.name}</strong>
                          <small dir="ltr">{cust.phone || 'لا يوجد رقم هاتف'}</small>
                        </button>
                      ))}
                    </div>
                  )}

                  {msg.disambiguateSuppliers && (
                    <div className="wa-choice-list">
                      {msg.disambiguateSuppliers.suppliers.map(sup => (
                        <button
                          key={sup.id}
                          type="button"
                          className="wa-choice-btn"
                          onClick={() => submitCommand(`${msg.disambiguateSuppliers!.originalCommand} ${sup.name}`)}
                        >
                          <strong>{sup.name}</strong>
                          <small dir="ltr">{sup.phone || 'مورد'}</small>
                        </button>
                      ))}
                    </div>
                  )}

                  {msg.pendingAction && msg.actionStatus === 'pending' && (
                    <div className="wa-confirm-box">
                      {msg.pendingAction.kind === 'add_debt' && msg.pendingAction.customer.blocked && (
                        <div className="blocked-red-warning">
                          <div className="blocked-red-warning-head">
                            <AlertOctagon size={18} />
                            <strong>انتبه! هذا الزبون عليه دين قديم وما سدد، هل أنت متأكد تبغى تدينه؟</strong>
                          </div>
                          <label className="blocked-confirm-check">
                            <input
                              type="checkbox"
                              checked={Boolean(blockedAck[msg.id])}
                              onChange={event => setBlockedAck(prev => ({ ...prev, [msg.id]: event.target.checked }))}
                            />
                            <span>نعم، متأكد أريد تسجيل الدين رغم الحظر</span>
                          </label>
                        </div>
                      )}
                      <div className="wa-confirm-actions">
                        <button
                          type="button"
                          className="button button-primary"
                          disabled={msg.pendingAction.kind === 'add_debt' && Boolean(msg.pendingAction.customer.blocked) && !blockedAck[msg.id]}
                          onClick={() => void handleConfirmAction(msg.id, msg.pendingAction!)}
                        >
                          <Check size={15} /> تأكيد
                        </button>
                        <button type="button" className="button button-quiet" onClick={() => handleCancelAction(msg.id)}>
                          <X size={15} /> إلغاء
                        </button>
                      </div>
                    </div>
                  )}

                  {msg.statement && (
                    <div className="wa-bubble-actions">
                      <button type="button" className="button button-outline" onClick={() => void exportStatementPdf(msg.statement!, 'download')}>
                        <Printer size={15} /> تنزيل PDF
                      </button>
                      <button type="button" className="button button-outline" onClick={() => void exportStatementPdf(msg.statement!, 'print')}>
                        <Printer size={15} /> طباعة
                      </button>
                      <button type="button" className="button whatsapp-button" onClick={() => shareStatementWhatsApp(msg.statement!)}>
                        <Share2 size={15} /> مشاركة واتساب
                      </button>
                    </div>
                  )}

                  {msg.dailyReportShareText && (
                    <div className="wa-bubble-actions">
                      {msg.openDailyReport && (
                        <button type="button" className="button button-outline" onClick={() => { onOpenDailyReport(); onClose() }}>
                          <Printer size={15} /> فتح التقرير وطباعة PDF
                        </button>
                      )}
                      <button
                        type="button"
                        className="button whatsapp-button"
                        onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(msg.dailyReportShareText!)}`, '_blank', 'noopener,noreferrer')}
                      >
                        <Share2 size={15} /> مشاركة واتساب
                      </button>
                    </div>
                  )}

                  <span className="wa-bubble-time">
                    {new Date(msg.timestamp).toLocaleTimeString('ar-YE', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </article>
              </div>
            ))}
          </div>

          <div className="wa-quick-chips">
            {quickSuggestions.map(chip => (
              <button key={chip} type="button" onClick={() => submitCommand(chip)}>{chip}</button>
            ))}
          </div>

          <form
            className="wa-composer"
            onSubmit={event => {
              event.preventDefault()
              submitCommand(input)
            }}
          >
            <button
              type="button"
              className={`wa-mic-btn ${listening ? 'listening' : ''}`}
              onClick={() => void listen()}
              disabled={listening}
              aria-label="تحدث بالميكروفون"
              title="اضغط للتحدث بالعربي"
            >
              <Mic size={20} />
            </button>
            <input
              value={input}
              onChange={event => setInput(event.target.value)}
              placeholder={listening ? 'أستمع إليك الآن...' : 'اكتب سؤالك أو أمرك باليمني...'}
            />
            <button type="submit" className="wa-send-btn" disabled={!input.trim()} aria-label="إرسال">
              <Send size={18} />
            </button>
          </form>
        </>
      )}
    </div>

    {statementForPdf && (
      <div style={{ position: 'fixed', left: '-10000px', top: 0, width: '760px' }}>
        <div className="invoice-pdf-document" ref={statementRef} dir="rtl">
          <header className="invoice-pdf-header">
            <div><strong>{shopName}</strong><span>كشف حساب تفصيلي</span></div>
            <b>دَفتر</b>
          </header>
          <section className="invoice-pdf-info">
            <div><small>المدين</small><strong>{statementForPdf.customer.name}</strong>{statementForPdf.customer.phone && <span>{statementForPdf.customer.phone}</span>}</div>
            <div><small>تاريخ الكشف</small><strong>{new Date().toLocaleDateString('ar-YE', { year: 'numeric', month: 'long', day: 'numeric' })}</strong></div>
          </section>
          <table className="invoice-pdf-table">
            <thead><tr><th>التاريخ والوقت</th><th>الصنف / البيان</th><th>المبلغ</th></tr></thead>
            <tbody>
              {statementForPdf.lines.length ? statementForPdf.lines.map((line, i) => (
                <tr key={i}><td>{line.dateLabel}</td><td>{line.itemLabel}</td><td>{fmt(line.amount)}</td></tr>
              )) : <tr><td colSpan={3}>لا توجد فواتير دين مسجلة</td></tr>}
            </tbody>
          </table>
          <section className="invoice-pdf-totals">
            <div><span>الإجمالي</span><strong>{fmt(statementForPdf.totalDebt)}</strong></div>
            <div><span>المسدّد</span><strong>{fmt(statementForPdf.totalPaid)}</strong></div>
            <div><span>المتبقي</span><strong>{fmt(statementForPdf.remaining)}</strong></div>
          </section>
          <footer className="invoice-pdf-footer">
            <strong>شكراً لتعاملكم معنا — Thank you</strong>
            <div className="invoice-pdf-signature"><span>التوقيع: __________________</span><span dir="ltr">Signature: __________________</span></div>
            <small>Generated by Daftar App</small>
          </footer>
        </div>
      </div>
    )}
  </Modal>
}
