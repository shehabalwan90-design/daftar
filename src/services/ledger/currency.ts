import type { CurrencyCode } from '../../types/ledger.types'

export const currencies: Array<{ code: CurrencyCode; label: string; symbol: string; unitLabel: string }> = [
  { code: 'YER', label: 'ريال يمني', symbol: 'ر.ي', unitLabel: 'ريال يمني' },
  { code: 'SAR', label: 'ريال سعودي', symbol: 'ر.س', unitLabel: 'ريال سعودي' },
  { code: 'USD', label: 'دولار أمريكي', symbol: '$', unitLabel: 'دولار' },
]

export const currencyInfo = (code: CurrencyCode = 'YER') =>
  currencies.find(item => item.code === code) ?? currencies[0]

export const formatNumber = (amount: number): string => {
  const rounded = Math.round(amount * 100) / 100
  const hasDecimals = Math.abs(rounded - Math.round(rounded)) > 0.001
  return rounded.toLocaleString('ar-YE', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: hasDecimals ? 2 : 0,
  })
}

export const formatMoney = (amount: number, code: CurrencyCode = 'YER'): string => {
  const formatted = formatNumber(amount)
  if (code === 'USD') return `$${formatted}`
  return `${formatted} ${currencyInfo(code).symbol}`
}
