import type { Customer, Product, VoiceParseResult } from '../../types/ledger.types'
import { includesWordSequence, normalizeArabicText, normalizeDigits, tokenizeName } from '../customers/customerName'

const numberWords: Record<string, number> = {
  واحد: 1, واحدة: 1, واحده: 1, اثنين: 2, اثنتين: 2, اثنان: 2, اثنتان: 2,
  ثلاثة: 3, ثلاث: 3, اربعة: 4, اربع: 4, خمسه: 5, خمسة: 5, ستة: 6, سبعة: 7,
  ثمانية: 8, تسعة: 9, عشرة: 10,
}

const latinWords: Record<string, string> = {
  sajel: 'سجل', sajil: 'سجل', sajjel: 'سجل', record: 'سجل', add: 'سجل',
  ala: 'على', alaa: 'على', on: 'على', ikhsim: 'اخصم', ekhsim: 'اخصم',
  deduct: 'اخصم', khasim: 'اخصم', min: 'من', kam: 'كم', baqi: 'باقي',
  balance: 'رصيد', ahmed: 'احمد', ahmad: 'احمد', mohammed: 'محمد',
  mohamed: 'محمد', mohammad: 'محمد', ali: 'علي', saleh: 'صالح',
  salem: 'سالم', salim: 'سالم', jaber: 'جابر', jabir: 'جابر',
  saeed: 'سعيد', said: 'سعيد', omar: 'عمر', nasser: 'ناصر',
  salman: 'سلمان', awad: 'عوض', aras: 'عراس',
  kees: 'كيس', bag: 'كيس', sukkar: 'سكر', sugar: 'سكر',
  shareet: 'شريط', strip: 'شريط', mudad: 'مضاد', hayawi: 'حيوي',
  pay: 'سدد', paid: 'سدد', yes: 'aywa', no: 'لا',
}

const normalize = (text: string) => normalizeArabicText(text)
  .replace(/[^\p{L}\p{N}\s]/gu, ' ')
  .split(/\s+/)
  .filter(Boolean)
  .map(word => latinWords[word] ?? word)

const quantityValues: Record<string, number> = { ...numberWords, ثلاثه: 3 }

const matchCustomersInUtterance = (input: string, words: string[], customers: Customer[]): Customer[] => {
  const tokenized = customers.map(customer => ({ customer, tokens: tokenizeName(customer.name) }))

  // 1. Exact full-name sequence match (prefer longest matching full name)
  const fullMatches = tokenized.filter(item => includesWordSequence(words, item.tokens))
  if (fullMatches.length) {
    const maxLen = Math.max(...fullMatches.map(item => item.tokens.length))
    const longest = fullMatches.filter(item => item.tokens.length === maxLen).map(item => item.customer)
    if (longest.length) return longest
  }

  // 2. Phone match
  const spokenDigits = normalizeDigits(input).replace(/\D/g, '')
  if (spokenDigits.length >= 7) {
    const phoneMatches = customers.filter(customer => {
      const phone = normalizeDigits(customer.phone).replace(/\D/g, '')
      return phone.length >= 7 && spokenDigits.includes(phone)
    })
    if (phoneMatches.length) return phoneMatches
  }

  // 3. Longest prefix / contiguous token match (e.g. "أحمد محمد" matches "أحمد محمد علي" & "أحمد محمد عراس", not "أحمد صالح")
  let bestPrefixLen = 0
  let prefixMatches: Customer[] = []
  for (const item of tokenized) {
    for (let len = item.tokens.length; len >= 1; len -= 1) {
      if (includesWordSequence(words, item.tokens.slice(0, len))) {
        if (len > bestPrefixLen) {
          bestPrefixLen = len
          prefixMatches = [item.customer]
        } else if (len === bestPrefixLen) {
          prefixMatches.push(item.customer)
        }
        break
      }
    }
  }
  if (prefixMatches.length) return prefixMatches

  // 4. Single non-first token match (if unique or mentioned explicitly)
  const tokenMatches = tokenized.filter(item => item.tokens.some(token => token.length >= 2 && words.includes(token)))
  return tokenMatches.map(item => item.customer)
}

export const parseArabicVoice = (
  input: string,
  customers: Customer[],
  products: Product[],
): VoiceParseResult => {
  const words = normalize(input)
  const normalizedText = words.join(' ')
  const balanceRequest = /(^| )(كم|كام) .*باقي|رصيد|balance/.test(normalizedText)
    || /(^| )(كم|كام) (علي|عليه|له|حساب)( |$)/.test(normalizedText)
    || normalizedText.includes('كم باقي')
    || normalizedText.includes('كم حساب')
    || normalizedText.includes('كم علي')
    || normalizedText.includes('اجمع لي حساب')
    || normalizedText.includes('اجمع حساب')
  const deductRequest = /(^| )(اخصم|خصم|سدد|دفع|استلمت|حول)( |$)/.test(normalizedText)
  const action: VoiceParseResult['action'] = balanceRequest ? 'balance' : deductRequest ? 'deduct' : /(^| )(سجل|ضيف|اضف|دين|اخذ|اشتري)( |$)/.test(normalizedText) ? 'record' : 'unknown'
  const type = action === 'deduct' ? 'payment' : 'debt'

  const matchedCustomers = matchCustomersInUtterance(input, words, customers)
  const selectedCustomer = matchedCustomers.length === 1 ? matchedCustomers[0] : undefined
  const explicitCustomer = Boolean(selectedCustomer)

  const productMatch = products
    .filter(product => product.active)
    .map(product => ({ product, nameWords: normalize(product.name) }))
    .filter(item => includesWordSequence(words, item.nameWords))
    .sort((left, right) => right.nameWords.length - left.nameWords.length)[0]
  const matchedProductWords = productMatch?.nameWords ?? []
  const productIndexes = matchedProductWords.length
    ? words.findIndex((_, index) => matchedProductWords.every((word, offset) => words[index + offset] === word))
    : -1

  const excludedWords = new Set([
    ...(selectedCustomer ? tokenizeName(selectedCustomer.name) : matchedCustomers.flatMap(c => tokenizeName(c.name))),
    ...matchedProductWords,
    'سجل', 'ضيف', 'اضف', 'على', 'علي', 'دين', 'اخذ', 'اشتري', 'اخصم', 'خصم', 'من', 'سدد',
    'دفع', 'استلمت', 'حول', 'كم', 'كام', 'باقي', 'رصيد', 'ريال', 'ر',
    'حساب', 'مبلغ', 'بمبلغ', 'قيمة', 'بمقدار', 'حبة', 'كيس', 'علبة',
    'قطعة', 'شريط', 'عدد', 'ل', 'له', 'ب', 'ان', 'انه', 'اجمع', 'لي',
  ])
  const remainingWords = words.filter(word => !excludedWords.has(word) && !/^\d+$/.test(word))
  const phoneDigits = selectedCustomer?.phone ? normalizeDigits(selectedCustomer.phone).replace(/\D/g, '') : ''
  const numericWords = words.filter(word => /^\d+$/.test(word) && word !== phoneDigits)
  const productQuantity = productMatch
    ? [...words.slice(0, productIndexes), ...words.slice(productIndexes + matchedProductWords.length)]
      .map(word => /^\d+$/.test(word) && word !== phoneDigits ? Number(word) : quantityValues[word])
      .find(value => value !== undefined && value > 0)
    : undefined
  const spokenQuantity = words.map(word => /^\d+$/.test(word) && word !== phoneDigits ? Number(word) : quantityValues[word])
    .find(value => value !== undefined && value > 0)
  const items = productMatch
    ? [{ name: productMatch.product.name, qty: productQuantity ?? spokenQuantity ?? 1 }]
    : remainingWords.length
      ? [{ name: remainingWords.join(' '), qty: spokenQuantity ?? 1 }]
      : []
  const amount = (action === 'deduct' || !items.length) && numericWords.length
    ? Number(numericWords.find(word => Number(word) > 10) ?? numericWords[0])
    : undefined
  const ambiguous = matchedCustomers.length > 1
  const unclear = action === 'unknown'
    || !selectedCustomer
    || (action !== 'balance' && !items.length && !amount)
    || ambiguous

  return {
    action,
    customerName: selectedCustomer?.name ?? '',
    customerMatches: matchedCustomers.map(customer => customer.name),
    type,
    items: action === 'deduct' ? [] : items,
    amount,
    unclear,
    explicitCustomer,
  }
}

export const listenForArabicSpeech = (): Promise<string> => new Promise((resolve, reject) => {
  const SpeechRecognition = window.SpeechRecognition ?? window.webkitSpeechRecognition
  if (!SpeechRecognition) {
    reject(new Error('المتصفح لا يدعم التعرّف على الصوت، يمكنك الكتابة في المربع أدناه.'))
    return
  }
  const recognition = new SpeechRecognition()
  recognition.lang = 'ar-SA'
  recognition.interimResults = false
  recognition.maxAlternatives = 1
  let settled = false
  recognition.onresult = event => {
    settled = true
    resolve(event.results[0][0].transcript)
  }
  recognition.onerror = () => {
    if (settled) return
    settled = true
    reject(new Error('تعذّر التقاط الصوت، تأكد من السماح للميكروفون وتحدث بوضوح.'))
  }
  recognition.start()
})
