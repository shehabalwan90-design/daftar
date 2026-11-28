const arabicDigitsMap = '٠١٢٣٤٥٦٧٨٩'
const persianDigitsMap = '۰۱۲۳۴۵۶۷۸۹'

export const normalizeDigits = (text: string) => text
  .replace(/[٠-٩]/g, digit => String(arabicDigitsMap.indexOf(digit)))
  .replace(/[۰-۹]/g, digit => String(persianDigitsMap.indexOf(digit)))

export const normalizeArabicText = (text: string) => normalizeDigits(text.trim().toLocaleLowerCase())
  .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
  .replace(/[أإآ]/g, 'ا')
  .replace(/ة/g, 'ه')
  .replace(/ى/g, 'ي')

export const latinNameTokens: Record<string, string> = {
  ahmed: 'احمد',
  ahmad: 'احمد',
  mohammed: 'محمد',
  mohamed: 'محمد',
  mohammad: 'محمد',
  ali: 'علي',
  saleh: 'صالح',
  salih: 'صالح',
  salem: 'سالم',
  salim: 'سالم',
  jaber: 'جابر',
  jabir: 'جابر',
  saeed: 'سعيد',
  said: 'سعيد',
  omar: 'عمر',
  umar: 'عمر',
  nasser: 'ناصر',
  nasir: 'ناصر',
  salman: 'سلمان',
  awad: 'عوض',
  aras: 'عراس',
  amin: 'امين',
  ameen: 'امين',
  abdullah: 'عبدالله',
  qasim: 'قاسم',
  qasem: 'قاسم',
  hassan: 'حسن',
  hasan: 'حسن',
  hussein: 'حسين',
  husain: 'حسين',
  khaled: 'خالد',
  khalid: 'خالد',
  ibrahim: 'ابراهيم',
  youssef: 'يوسف',
  yusuf: 'يوسف',
  bin: 'بن',
}

export const tokenizeName = (name: string): string[] => normalizeArabicText(name)
  .replace(/[^\p{L}\p{N}\s]/gu, ' ')
  .split(/\s+/)
  .filter(Boolean)
  .map(token => latinNameTokens[token] ?? token)

export const namePartCount = (name: string) => name.trim().split(/\s+/).filter(Boolean).length

export const isValidCustomerName = (name: string) => namePartCount(name) >= 1

export const hasTripleName = (name: string) => namePartCount(name) >= 3

export const includesWordSequence = (haystack: string[], needle: string[]) =>
  needle.length > 0 && haystack.some((_, index) =>
    needle.every((word, offset) => haystack[index + offset] === word),
  )

export const matchesCustomerSearch = (customer: { name: string; phone: string }, rawQuery: string): boolean => {
  const trimmed = rawQuery.trim()
  if (!trimmed) return true

  const queryDigits = normalizeDigits(trimmed).replace(/\D/g, '')
  const phoneDigits = normalizeDigits(customer.phone).replace(/\D/g, '')
  if (queryDigits && phoneDigits.includes(queryDigits)) return true

  const normalizedName = normalizeArabicText(customer.name)
  const normalizedQuery = normalizeArabicText(trimmed)
  if (normalizedName.includes(normalizedQuery)) return true

  const queryTokens = tokenizeName(trimmed)
  if (!queryTokens.length) return false

  const nameTokens = tokenizeName(customer.name)
  const latinPrefixArabic = Object.entries(latinNameTokens)
    .filter(([latin]) => latin.startsWith(normalizedQuery))
    .map(([, arabic]) => arabic)

  if (queryTokens.length === 1 && latinPrefixArabic.some(arabic => normalizedName.includes(arabic))) {
    return true
  }

  return queryTokens.every(qToken => nameTokens.some(nToken => nToken.startsWith(qToken) || nToken.includes(qToken)))
}
