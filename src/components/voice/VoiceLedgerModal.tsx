import { useEffect, useRef, useState } from 'react'
import {
  AlertOctagon,
  Bot,
  Check,
  Download,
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
import { normalizeArabicText } from '../../services/customers/customerName'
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

const cleanReplyPhrase = (text: string) =>
  normalizeArabicText(text)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const isConfirmPhrase = (text: string) =>
  /^(نعم|ايوه|ايوا|ايو|اي|ايه|تمام|تاكيد|اوكي|اوك|ok|okay|yes|تم|سجل|اكد|موافق|نفذ)$/.test(cleanReplyPhrase(text))

const isCancelPhrase = (text: string) =>
  /^(لا|الغاء|لا تلغي|الغي|وقف|كنسل|تراجع|no|cancel|stop)$/.test(cleanReplyPhrase(text))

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
  const [pendingPdfJob, setPendingPdfJob] = useState<{ statement: AccountStatementData; mode: 'download' | 'print' } | null>(null)
  const [exportingPdf, setExportingPdf] = useState(false)
  const statementRef = useRef<HTMLDivElement>(null)
  const feedRef = useRef<HTMLDivElement>(null)

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      sender: 'bot',
      text: 'أهلاً بك في المساعد الذكي لدفتر! اكتب أو تكلّم باليمني كأنك تكلم العامل — مثال: «كم على أحمد؟» أو «ضيف على حساب جابر كيس سكر ب 8000» أو «اجمع لي حساب جابر».',
      timestamp: new Date().toISOString(),
    },
  ])

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    if (!pendingPdfJob) return
    let active = true
    setExportingPdf(true)
    const raf = window.requestAnimationFrame(() => {
      void (async () => {
        try {
          if (!statementRef.current) return
          if (pendingPdfJob.mode === 'print') {
            printDocumentElement(statementRef.current, `كشف حساب ${pendingPdfJob.statement.customer.name}`)
            return
          }
          const blob = await invoicePdfBlob(statementRef.current)
          if (!active) return
          const url = URL.createObjectURL(blob)
          const anchor = document.createElement('a')
          anchor.href = url
          anchor.download = `daftar-statement-${pendingPdfJob.statement.customer.id.slice(0, 8)}.pdf`
          document.body.appendChild(anchor)
          anchor.click()
          anchor.remove()
          window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        } finally {
          if (active) {
            setExportingPdf(false)
            setPendingPdfJob(null)
          }
        }
      })()
    })
    return () => {
      active = false
      window.cancelAnimationFrame(raf)
    }
  }, [pendingPdfJob])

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

  const handleConfirmAction = async (msgId: string, action: PendingAssistantAction, spokenUserText?: string) => {
    if ((action.kind === 'add_debt') && action.customer.blocked && !blockedAck[msgId]) {
      const warnBotMsg: ChatMessage = {
        id: crypto.randomUUID(),
        sender: 'bot',
        text: '⚠️ هذا الزبون محظور من الدين! فعّل خانة الموافقة داخل البطاقة أولاً ثم اضغط أو قل «تأكيد».',
        timestamp: new Date().toISOString(),
      }
      setMessages(current => [
        ...current,
        ...(spokenUserText ? [{ id: crypto.randomUUID(), sender: 'user' as const, text: spokenUserText, timestamp: new Date().toISOString() }] : []),
        warnBotMsg,
      ])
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
    } else if (action.kind === 'create_customer_and_debt') {
      const created = await onAddCustomer({ name: action.customerName, phone: action.phone, creditLimit: 0, cycle: 'monthly' })
      onSaveTransaction({
        customerId: created.id,
        type: 'debt',
        items: action.items,
        amount: action.amount,
        note: action.note,
      })
      summary = `إضافة الزبون ${created.name} وتسجيل دين بمبلغ ${fmt(action.amount)}`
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
      ...(spokenUserText ? [{ id: crypto.randomUUID(), sender: 'user' as const, text: spokenUserText, timestamp: new Date().toISOString() }] : []),
      {
        id: crypto.randomUUID(),
        sender: 'bot',
        text: `✅ تم التنفيذ والحفظ: ${summary}`,
        timestamp: new Date().toISOString(),
      },
    ])
  }

  const handleCancelAction = (msgId: string, spokenUserText?: string) => {
    setMessages(current => [
      ...current.map(m => m.id === msgId ? { ...m, actionStatus: 'cancelled' as const } : m),
      ...(spokenUserText ? [{ id: crypto.randomUUID(), sender: 'user' as const, text: spokenUserText, timestamp: new Date().toISOString() }] : []),
      {
        id: crypto.randomUUID(),
        sender: 'bot',
        text: 'تم الإلغاء ولم يتسجل أي تغيير.',
        timestamp: new Date().toISOString(),
      },
    ])
  }

  const switchQuantityPriceMode = (msgId: string, mode: 'total' | 'per_unit') => {
    setMessages(current => current.map(msg => {
      if (msg.id !== msgId || !msg.pendingAction) return msg
      if (msg.pendingAction.kind !== 'add_debt' && msg.pendingAction.kind !== 'create_customer_and_debt') return msg
      const info = msg.pendingAction.qtyPriceInfo
      if (!info) return msg
      const total = mode === 'total' ? info.spokenPrice : info.spokenPrice * info.qty
      const unitPrice = mode === 'total'
        ? Math.round((info.spokenPrice / info.qty) * 100) / 100
        : info.spokenPrice
      const updatedItem: TransactionItem = {
        productId: info.productId,
        productName: info.itemName,
        qty: info.qty,
        unitPriceAtTime: unitPrice,
        costPriceAtTime: info.costPriceAtTime,
        total,
      }
      const customerLabel = msg.pendingAction.kind === 'add_debt'
        ? `تأكيد تسجيل دين على ${msg.pendingAction.customer.name}`
        : `الزبون «${msg.pendingAction.customerName}» غير موجود، هل أضيفه وأسجل الدين؟\n${msg.pendingAction.customerName}`
      const detail = mode === 'total'
        ? `${info.qty} × ${info.itemName} — ${fmt(total)} إجمالي (سعر الواحد: ${fmt(unitPrice)})`
        : `${info.qty} × ${info.itemName} — ${fmt(unitPrice)} للواحد (الإجمالي: ${fmt(total)})`
      return {
        ...msg,
        text: `${customerLabel}:\n${detail}`,
        pendingAction: {
          ...msg.pendingAction,
          items: [updatedItem],
          amount: total,
          qtyPriceInfo: { ...info, mode },
        },
      }
    }))
  }

  const submitCommand = (rawText: string, forcedCustomerId?: string, displayUserText?: string) => {
    const trimmed = rawText.trim()
    if (!trimmed) return

    // Task 1: Check active pending confirmation card first so voice/text "أيوه / نعم / تمام / تأكيد / أوكي / لا / إلغاء / لا تلغي / وقف" works directly!
    const activePendingMsg = [...messages].reverse().find(m => m.sender === 'bot' && m.pendingAction && m.actionStatus === 'pending')
    if (activePendingMsg?.pendingAction && !forcedCustomerId) {
      if (isConfirmPhrase(trimmed)) {
        setInput('')
        void handleConfirmAction(activePendingMsg.id, activePendingMsg.pendingAction, trimmed)
        return
      }
      if (isCancelPhrase(trimmed)) {
        setInput('')
        handleCancelAction(activePendingMsg.id, trimmed)
        return
      }
    }

    const now = new Date().toISOString()
    const userMsg: ChatMessage = { id: crypto.randomUUID(), sender: 'user', text: displayUserText ?? trimmed, timestamp: now }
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
      forcedCustomerId,
    })

    if (!forcedCustomerId && response.replyText === 'ما فهمت، ممكن تعيد؟' && lastBot?.disambiguation) {
      const typedCustomer = lastBot.disambiguation.customers.find(c =>
        normalizeArabicText(c.name) === normalizeArabicText(trimmed),
      )
      effectiveCommand = lastBot.disambiguation.originalCommand
      response = runAssistantCommand(typedCustomer ? effectiveCommand : `${effectiveCommand} ${trimmed}`, {
        shopId,
        shopName,
        currency,
        customers,
        products,
        transactions,
        suppliers,
        supplierTransactions,
        cashSales,
        forcedCustomerId: typedCustomer?.id,
      })
    } else if (!forcedCustomerId && response.replyText === 'ما فهمت، ممكن تعيد؟' && lastBot?.disambiguateSuppliers) {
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

  const shareStatementWhatsApp = (statement: AccountStatementData) => {
    const invoiceLines = statement.invoices.map(inv => {
      const itemsText = inv.items
        .map(item => `  - ${item.productName} - ${item.qty} - ${fmt(item.unitPrice)} - ${fmt(item.total)}`)
        .join('\n')
      return `فاتورة ${inv.index} (${inv.invoiceNumber}) - ${inv.dateLabel}\n${itemsText}\n  إجمالي الفاتورة: ${fmt(inv.amount)}`
    }).join('\n\n')

    const textParts = [
      `كشف حساب من ${shopName}`,
      `${statement.customer.name}${statement.customer.phone ? ` - ${statement.customer.phone}` : ''}`,
      statement.openingBalance > 0 ? `رصيد سابق مرحّل: ${fmt(statement.openingBalance)}` : '',
      invoiceLines || 'لا توجد فواتير مسجلة',
      '',
      `الإجمالي الكلي: ${fmt(statement.totalDebt)}`,
      `المسدد: ${fmt(statement.totalPaid)}`,
      statement.totalDiscounts > 0 ? `الخصومات: ${fmt(statement.totalDiscounts)}` : '',
      `المتبقي: ${fmt(statement.remaining)}`,
    ].filter(line => line !== '')

    const text = textParts.join('\n')
    const phoneDigits = statement.customer.phone.replace(/\D/g, '')
    const url = phoneDigits
      ? `https://wa.me/${phoneDigits}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  const statementForPdf = pendingPdfJob?.statement ?? null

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
                          onClick={() => submitCommand(msg.disambiguation!.originalCommand, cust.id, cust.name)}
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
                      {(msg.pendingAction.kind === 'add_debt' || msg.pendingAction.kind === 'create_customer_and_debt') && msg.pendingAction.qtyPriceInfo && (
                        <div className="wa-qty-price-toggle">
                          <small>توضيح السعر للكمية ({msg.pendingAction.qtyPriceInfo.qty}):</small>
                          <div className="wa-qty-toggle-row">
                            <button
                              type="button"
                              className={msg.pendingAction.qtyPriceInfo.mode === 'total' ? 'active' : ''}
                              onClick={() => switchQuantityPriceMode(msg.id, 'total')}
                            >
                              {fmt(msg.pendingAction.qtyPriceInfo.spokenPrice)} إجمالي للكل
                            </button>
                            <button
                              type="button"
                              className={msg.pendingAction.qtyPriceInfo.mode === 'per_unit' ? 'active' : ''}
                              onClick={() => switchQuantityPriceMode(msg.id, 'per_unit')}
                            >
                              {fmt(msg.pendingAction.qtyPriceInfo.spokenPrice)} للواحد ({fmt(msg.pendingAction.qtyPriceInfo.spokenPrice * msg.pendingAction.qtyPriceInfo.qty)})
                            </button>
                          </div>
                        </div>
                      )}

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
                      <button type="button" className="button button-outline" disabled={exportingPdf} onClick={() => setPendingPdfJob({ statement: msg.statement!, mode: 'print' })}>
                        <Printer size={15} /> طباعة PDF
                      </button>
                      <button type="button" className="button whatsapp-button" onClick={() => shareStatementWhatsApp(msg.statement!)}>
                        <Share2 size={15} /> مشاركة واتساب
                      </button>
                      <button type="button" className="button button-primary" disabled={exportingPdf} onClick={() => setPendingPdfJob({ statement: msg.statement!, mode: 'download' })}>
                        <Download size={15} /> {exportingPdf ? 'جارٍ التجهيز...' : 'تحميل PDF'}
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

          {statementForPdf.openingBalance > 0 && (
            <div className="invoice-pdf-number">
              <span>رصيد سابق مرحّل</span>
              <strong>{fmt(statementForPdf.openingBalance)}</strong>
            </div>
          )}

          {statementForPdf.invoices.length ? statementForPdf.invoices.map(inv => (
            <div key={inv.index} className="statement-pdf-invoice-block">
              <div className="invoice-pdf-number">
                <span>فاتورة {inv.index} ({inv.invoiceNumber})</span>
                <strong>{inv.dateLabel}</strong>
              </div>
              <table className="invoice-pdf-table">
                <thead><tr><th>الصنف</th><th>الكمية</th><th>سعر الواحد</th><th>الإجمالي</th></tr></thead>
                <tbody>
                  {inv.items.map((item, idx) => (
                    <tr key={idx}>
                      <td>{item.productName}</td>
                      <td>{item.qty.toLocaleString('ar-YE')}</td>
                      <td>{fmt(item.unitPrice)}</td>
                      <td>{fmt(item.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="statement-pdf-inv-total">
                <span>إجمالي الفاتورة {inv.index}:</span>
                <strong>{fmt(inv.amount)}</strong>
              </div>
            </div>
          )) : (
            <table className="invoice-pdf-table">
              <tbody><tr><td colSpan={4}>لا توجد فواتير دين مسجلة</td></tr></tbody>
            </table>
          )}

          <section className="invoice-pdf-totals">
            <div><span>الإجمالي الكلي</span><strong>{fmt(statementForPdf.totalDebt)}</strong></div>
            <div><span>المسدد</span><strong>{fmt(statementForPdf.totalPaid)}</strong></div>
            {statementForPdf.totalDiscounts > 0 && (
              <div><span>الخصومات</span><strong>{fmt(statementForPdf.totalDiscounts)}</strong></div>
            )}
            <div><span>المتبقي النهائي</span><strong>{fmt(statementForPdf.remaining)}</strong></div>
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
