export interface ParsedTableData {
  fileName: string
  headers: string[]
  rows: string[][]
  totalRowCount: number
}

const decodeTextSmart = (buffer: ArrayBuffer): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    try {
      return new TextDecoder('windows-1256').decode(buffer)
    } catch {
      return new TextDecoder('utf-8').decode(buffer)
    }
  }
}

const detectCsvDelimiter = (sample: string): string => {
  const candidates = [',', ';', '\t']
  const firstLines = sample.split(/\r?\n/).slice(0, 5).join('\n')
  let best = ','
  let bestCount = -1
  for (const delim of candidates) {
    let count = 0
    let inQuotes = false
    for (let i = 0; i < firstLines.length; i += 1) {
      const ch = firstLines[i]
      if (ch === '"') inQuotes = !inQuotes
      else if (!inQuotes && ch === delim) count += 1
    }
    if (count > bestCount) {
      bestCount = count
      best = delim
    }
  }
  return best
}

const parseCsvGrid = (rawText: string): string[][] => {
  const clean = rawText.replace(/^\uFEFF/, '')
  const delim = detectCsvDelimiter(clean)
  const grid: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i]
    const next = clean[i + 1]
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === delim) {
      row.push(cell.trim())
      cell = ''
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim())
      grid.push(row)
      row = []
      cell = ''
      i += 1
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim())
      grid.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim())
    grid.push(row)
  }
  return grid.filter(r => r.some(val => val !== ''))
}

// Compact pure-TS RFC 1951 deflate-raw fallback when DecompressionStream is unavailable
const inflateRawFallback = (src: Uint8Array): Uint8Array => {
  let pos = 0
  let bitBuf = 0
  let bitCnt = 0
  const out: number[] = []

  const readBits = (n: number): number => {
    while (bitCnt < n) {
      if (pos >= src.length) throw new Error('ملف XLSX مضغوط بشكل غير مكتمل.')
      bitBuf |= src[pos++] << bitCnt
      bitCnt += 8
    }
    const val = bitBuf & ((1 << n) - 1)
    bitBuf >>>= n
    bitCnt -= n
    return val
  }

  const buildTree = (lengths: number[]) => {
    const maxLen = Math.max(0, ...lengths)
    const counts = new Int32Array(maxLen + 1)
    for (const l of lengths) if (l > 0) counts[l] += 1
    const offsets = new Int32Array(maxLen + 1)
    let sum = 0
    for (let bits = 1; bits <= maxLen; bits += 1) {
      offsets[bits] = sum
      sum += counts[bits]
    }
    const table = new Int32Array(sum)
    for (let sym = 0; sym < lengths.length; sym += 1) {
      const len = lengths[sym]
      if (len > 0) table[offsets[len]++] = sym
    }
    return { counts, table, maxLen }
  }

  const decodeSym = (tree: ReturnType<typeof buildTree>): number => {
    let code = 0
    let first = 0
    let index = 0
    for (let len = 1; len <= tree.maxLen; len += 1) {
      code |= readBits(1)
      const count = tree.counts[len]
      if (code - count < first) {
        return tree.table[index + (code - first)]
      }
      index += count
      first += count
      first <<= 1
      code <<= 1
    }
    throw new Error('تعذّر فك ضغط بيانات XLSX.')
  }

  const lenBase = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
  const lenExtra = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
  const distBase = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
  const distExtra = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
  const clOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

  let bfinal = 0
  do {
    bfinal = readBits(1)
    const btype = readBits(2)
    if (btype === 0) {
      bitBuf = 0
      bitCnt = 0
      const len = src[pos] | (src[pos + 1] << 8)
      pos += 4
      for (let i = 0; i < len; i += 1) out.push(src[pos++])
      continue
    }
    let litTree: ReturnType<typeof buildTree>
    let distTree: ReturnType<typeof buildTree>
    if (btype === 1) {
      const litLens = new Array<number>(288).fill(8)
      for (let i = 144; i <= 255; i += 1) litLens[i] = 9
      for (let i = 256; i <= 279; i += 1) litLens[i] = 7
      litTree = buildTree(litLens)
      distTree = buildTree(new Array<number>(32).fill(5))
    } else if (btype === 2) {
      const hlit = readBits(5) + 257
      const hdist = readBits(5) + 1
      const hclen = readBits(4) + 4
      const clLens = new Array<number>(19).fill(0)
      for (let i = 0; i < hclen; i += 1) clLens[clOrder[i]] = readBits(3)
      const clTree = buildTree(clLens)
      const lens: number[] = []
      while (lens.length < hlit + hdist) {
        const sym = decodeSym(clTree)
        if (sym < 16) lens.push(sym)
        else if (sym === 16) {
          const rep = 3 + readBits(2)
          const prev = lens[lens.length - 1] ?? 0
          for (let i = 0; i < rep; i += 1) lens.push(prev)
        } else if (sym === 17) {
          const rep = 3 + readBits(3)
          for (let i = 0; i < rep; i += 1) lens.push(0)
        } else {
          const rep = 11 + readBits(7)
          for (let i = 0; i < rep; i += 1) lens.push(0)
        }
      }
      litTree = buildTree(lens.slice(0, hlit))
      distTree = buildTree(lens.slice(hlit))
    } else {
      throw new Error('تنسيق ضغط غير مدعوم في ملف XLSX.')
    }

    while (true) {
      const sym = decodeSym(litTree)
      if (sym < 256) out.push(sym)
      else if (sym === 256) break
      else {
        const li = sym - 257
        const len = lenBase[li] + readBits(lenExtra[li])
        const di = decodeSym(distTree)
        const dist = distBase[di] + readBits(distExtra[di])
        for (let i = 0; i < len; i += 1) out.push(out[out.length - dist])
      }
    }
  } while (!bfinal)

  return new Uint8Array(out)
}

const inflateRaw = async (compressed: Uint8Array): Promise<Uint8Array> => {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('deflate-raw')
      const stream = new Blob([compressed.buffer.slice(compressed.byteOffset, compressed.byteOffset + compressed.byteLength) as ArrayBuffer]).stream().pipeThrough(ds)
      const ab = await new Response(stream).arrayBuffer()
      return new Uint8Array(ab)
    } catch {
      return inflateRawFallback(compressed)
    }
  }
  return inflateRawFallback(compressed)
}

const unzipEntries = async (buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> => {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)

  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1
  const minOffset = Math.max(0, bytes.length - 65557)
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset === -1) {
    throw new Error('ملف XLSX غير صالح أو تالف.')
  }

  const cdCount = view.getUint16(eocdOffset + 10, true)
  const cdOffset = view.getUint32(eocdOffset + 16, true)
  const decoder = new TextDecoder('utf-8')
  const files = new Map<string, Uint8Array>()

  let ptr = cdOffset
  for (let idx = 0; idx < cdCount; idx += 1) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break
    const method = view.getUint16(ptr + 10, true)
    const compressedSize = view.getUint32(ptr + 20, true)
    const nameLen = view.getUint16(ptr + 28, true)
    const extraLen = view.getUint16(ptr + 30, true)
    const commentLen = view.getUint16(ptr + 32, true)
    const localHeaderOffset = view.getUint32(ptr + 42, true)
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen))
    ptr += 46 + nameLen + extraLen + commentLen

    if (name.endsWith('/')) continue
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue
    const localNameLen = view.getUint16(localHeaderOffset + 26, true)
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const slice = bytes.subarray(dataStart, dataStart + compressedSize)

    if (method === 0) {
      files.set(name, slice)
    } else if (method === 8) {
      files.set(name, await inflateRaw(slice))
    }
  }

  return files
}

const colLettersToIndex = (ref: string): number => {
  const letters = ref.replace(/\d+/g, '').toUpperCase()
  let col = 0
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64)
  }
  return Math.max(0, col - 1)
}

const excelSerialToIsoDate = (serial: number): string => {
  const utcDays = Math.floor(serial - 25569)
  const date = new Date(utcDays * 86400 * 1000)
  if (Number.isNaN(date.getTime())) return String(serial)
  return date.toISOString().slice(0, 10)
}

const BUILTIN_DATE_NUMFMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47])

const parseXlsxGrid = async (buffer: ArrayBuffer): Promise<string[][]> => {
  const entries = await unzipEntries(buffer)
  const decoder = new TextDecoder('utf-8')
  const parser = new DOMParser()

  // 1. Shared strings
  const sharedStrings: string[] = []
  const sstBytes = entries.get('xl/sharedStrings.xml')
  if (sstBytes) {
    const doc = parser.parseFromString(decoder.decode(sstBytes), 'application/xml')
    const sis = doc.getElementsByTagName('si')
    for (let i = 0; i < sis.length; i += 1) {
      const ts = sis[i].getElementsByTagName('t')
      let text = ''
      for (let j = 0; j < ts.length; j += 1) {
        text += ts[j].textContent ?? ''
      }
      sharedStrings.push(text)
    }
  }

  // 2. Styles to recognize date cells
  const dateStyleIndexes = new Set<number>()
  const stylesBytes = entries.get('xl/styles.xml')
  if (stylesBytes) {
    const doc = parser.parseFromString(decoder.decode(stylesBytes), 'application/xml')
    const customDateFmtIds = new Set<number>()
    const numFmts = doc.getElementsByTagName('numFmt')
    for (let i = 0; i < numFmts.length; i += 1) {
      const id = Number(numFmts[i].getAttribute('numFmtId'))
      const code = (numFmts[i].getAttribute('formatCode') ?? '').toLowerCase()
      if (/[ymd]/.test(code) && !/\[h\]/.test(code)) {
        customDateFmtIds.add(id)
      }
    }
    const cellXfs = doc.getElementsByTagName('cellXfs')[0]
    if (cellXfs) {
      const xfs = cellXfs.getElementsByTagName('xf')
      for (let i = 0; i < xfs.length; i += 1) {
        const fmtId = Number(xfs[i].getAttribute('numFmtId'))
        if (BUILTIN_DATE_NUMFMTS.has(fmtId) || customDateFmtIds.has(fmtId)) {
          dateStyleIndexes.add(i)
        }
      }
    }
  }

  // 3. Locate first worksheet path via workbook.xml + rels
  let sheetPath = 'xl/worksheets/sheet1.xml'
  const wbBytes = entries.get('xl/workbook.xml')
  const relsBytes = entries.get('xl/_rels/workbook.xml.rels')
  if (wbBytes && relsBytes) {
    const wbDoc = parser.parseFromString(decoder.decode(wbBytes), 'application/xml')
    const relsDoc = parser.parseFromString(decoder.decode(relsBytes), 'application/xml')
    const firstSheet = wbDoc.getElementsByTagName('sheet')[0]
    const rId = firstSheet?.getAttribute('r:id') ?? firstSheet?.getAttribute('id')
    if (rId) {
      const rels = relsDoc.getElementsByTagName('Relationship')
      for (let i = 0; i < rels.length; i += 1) {
        if (rels[i].getAttribute('Id') === rId) {
          const target = rels[i].getAttribute('Target') ?? ''
          sheetPath = target.startsWith('/') ? target.slice(1) : target.startsWith('xl/') ? target : `xl/${target}`
          break
        }
      }
    }
  }

  const sheetBytes = entries.get(sheetPath) ?? entries.get('xl/worksheets/sheet1.xml')
  if (!sheetBytes) {
    throw new Error('لم يتم العثور على ورقة بيانات داخل ملف XLSX.')
  }

  const sheetDoc = parser.parseFromString(decoder.decode(sheetBytes), 'application/xml')
  const rowNodes = sheetDoc.getElementsByTagName('row')
  const grid: string[][] = []

  for (let r = 0; r < rowNodes.length; r += 1) {
    const rowCells: string[] = []
    const cellNodes = rowNodes[r].getElementsByTagName('c')
    for (let c = 0; c < cellNodes.length; c += 1) {
      const cell = cellNodes[c]
      const ref = cell.getAttribute('r') ?? ''
      const colIdx = ref ? colLettersToIndex(ref) : c
      const type = cell.getAttribute('t') ?? ''
      const styleIdx = cell.getAttribute('s') ? Number(cell.getAttribute('s')) : -1
      let val = ''

      if (type === 'inlineStr') {
        const ts = cell.getElementsByTagName('t')
        for (let j = 0; j < ts.length; j += 1) val += ts[j].textContent ?? ''
      } else {
        const vNode = cell.getElementsByTagName('v')[0]
        const raw = vNode?.textContent ?? ''
        if (type === 's') {
          val = sharedStrings[Number(raw)] ?? ''
        } else if (type === 'b') {
          val = raw === '1' ? 'نعم' : 'لا'
        } else if (type === 'str' || type === 'e') {
          val = raw
        } else if (raw !== '' && styleIdx >= 0 && dateStyleIndexes.has(styleIdx) && Number.isFinite(Number(raw))) {
          val = excelSerialToIsoDate(Number(raw))
        } else {
          val = raw
        }
      }
      while (rowCells.length <= colIdx) rowCells.push('')
      rowCells[colIdx] = val.trim()
    }
    if (rowCells.some(v => v !== '')) {
      grid.push(rowCells)
    }
  }

  return grid
}

const extractArrayFromJson = (parsed: unknown): Record<string, unknown>[] => {
  if (Array.isArray(parsed)) {
    return parsed.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('تنسيق ملف JSON غير مدعوم للاستيراد.')
  }
  const obj = parsed as Record<string, unknown>
  for (const key of ['rows', 'records', 'data', 'accounts', 'entries', 'items', 'customers', 'transactions', 'invoices']) {
    if (Array.isArray(obj[key])) {
      return (obj[key] as unknown[]).filter(
        (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
      )
    }
  }
  if (obj.shopData && typeof obj.shopData === 'object' && obj.shopData !== null) {
    const inner = obj.shopData as Record<string, unknown>
    if (Array.isArray(inner.customers)) {
      return (inner.customers as unknown[]).filter(
        (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
      )
    }
  }
  throw new Error('لم يتم العثور على مصفوفة صفوف أو حسابات صالحة داخل ملف JSON.')
}

const parseJsonGrid = (rawText: string): string[][] => {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('ملف JSON غير صالح.')
  }
  const objects = extractArrayFromJson(parsed)
  if (!objects.length) {
    throw new Error('الملف فارغ ولا يحتوي على سجلات.')
  }
  const headerSet = new Set<string>()
  for (const row of objects) {
    Object.keys(row).forEach(k => headerSet.add(k))
  }
  const headers = [...headerSet]
  const rows = objects.map(row =>
    headers.map(h => {
      const value = row[h]
      if (value === null || value === undefined) return ''
      if (typeof value === 'object') return JSON.stringify(value)
      return String(value).trim()
    }),
  )
  return [headers, ...rows]
}

const normalizeGrid = (fileName: string, grid: string[][]): ParsedTableData => {
  if (!grid.length) {
    throw new Error('الملف فارغ ولا يحتوي على أي صفوف.')
  }
  const maxCols = Math.max(...grid.map(r => r.length))
  const rawHeaders = grid[0]
  const headers: string[] = []
  for (let i = 0; i < maxCols; i += 1) {
    const label = rawHeaders[i]?.trim()
    headers.push(label || `عمود ${i + 1}`)
  }
  const rows = grid.slice(1).map(r => {
    const padded = [...r]
    while (padded.length < maxCols) padded.push('')
    return padded
  }).filter(r => r.some(cell => cell !== ''))

  if (!rows.length) {
    throw new Error('الملف يحتوي على العناوين فقط ولا توجد فيه صفوف بيانات.')
  }

  return {
    fileName,
    headers,
    rows,
    totalRowCount: rows.length,
  }
}

export const parseSpreadsheetBuffer = async (fileName: string, buffer: ArrayBuffer): Promise<ParsedTableData> => {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.xlsx')) {
    const grid = await parseXlsxGrid(buffer)
    return normalizeGrid(fileName, grid)
  }
  const text = decodeTextSmart(buffer)
  if (lower.endsWith('.json')) {
    return normalizeGrid(fileName, parseJsonGrid(text))
  }
  if (lower.endsWith('.csv')) {
    return normalizeGrid(fileName, parseCsvGrid(text))
  }
  throw new Error('صيغة الملف غير مدعومة. الصيغ المدعومة هي: .csv و .xlsx و .json فقط.')
}
