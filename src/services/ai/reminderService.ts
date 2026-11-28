import { reminderTemplate } from '../../constants/reminderTemplates'
import type { CurrencyCode } from '../../types/ledger.types'

export const createReminder = (name: string, remaining: number, dueDate: string, currency: CurrencyCode = 'YER') =>
  reminderTemplate(name, remaining, dueDate, currency)
