import type { CurrencyCode } from '../types/ledger.types'
import { formatMoney } from '../services/ledger/currency'

export const reminderTemplate = (name: string, remaining: number, dueDate: string, currency: CurrencyCode = 'YER') =>
  `السلام عليكم ${name}، نذكّركم بكل لطف بأن المبلغ المتبقي من حسابكم ${formatMoney(remaining, currency)}، وموعد السداد ${dueDate}. شاكرين لكم ثقتكم، ونسعد بخدمتكم دائماً.`
