export const invoicePdfBlob = async (element: HTMLElement): Promise<Blob> => {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([
    import('jspdf'),
    import('html2canvas'),
  ])
  await document.fonts.ready
  await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))

  const host = document.createElement('div')
  host.style.position = 'fixed'
  host.style.left = '-10000px'
  host.style.top = '0'
  host.style.width = '760px'
  host.style.background = '#ffffff'
  host.style.zIndex = '-1'

  const clone = element.cloneNode(true) as HTMLElement
  clone.style.width = '760px'
  clone.style.maxWidth = '760px'
  clone.style.padding = '28px'
  clone.style.fontSize = '14px'
  clone.classList.add('invoice-pdf-capture')
  host.appendChild(clone)
  document.body.appendChild(host)

  try {
    const canvas = await html2canvas(clone, {
      scale: 2,
      backgroundColor: '#ffffff',
      logging: false,
      useCORS: true,
      windowWidth: 820,
    })
    if (canvas.width <= 0 || canvas.height <= 0) {
      throw new Error('تعذّر التقاط محتوى الفاتورة')
    }
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
    const margin = 12
    const contentWidth = 210 - margin * 2
    const contentHeight = 297 - margin * 2
    const sourcePageHeight = canvas.width * contentHeight / contentWidth
    const pageCount = Math.max(1, Math.ceil(canvas.height / sourcePageHeight))

    for (let page = 0; page < pageCount; page += 1) {
      if (page > 0) pdf.addPage()
      const sourceY = page * sourcePageHeight
      const sourceHeight = Math.min(sourcePageHeight, canvas.height - sourceY)
      const pageCanvas = document.createElement('canvas')
      pageCanvas.width = canvas.width
      pageCanvas.height = Math.max(1, Math.ceil(sourceHeight))
      const context = pageCanvas.getContext('2d')
      if (!context) throw new Error('تعذّر تجهيز صفحة PDF')
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, pageCanvas.width, pageCanvas.height)
      context.drawImage(canvas, 0, sourceY, canvas.width, sourceHeight, 0, 0, canvas.width, sourceHeight)
      pdf.addImage(pageCanvas.toDataURL('image/jpeg', 0.95), 'JPEG', margin, margin, contentWidth, sourceHeight * contentWidth / canvas.width)
    }

    return pdf.output('blob')
  } finally {
    host.remove()
  }
}

export const printDocumentElement = (element: HTMLElement, title: string): boolean => {
  const iframe = document.createElement('iframe')
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = '0'
  document.body.appendChild(iframe)

  const doc = iframe.contentDocument
  const win = iframe.contentWindow
  if (!doc || !win) {
    iframe.remove()
    return false
  }

  const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
    .map(node => node.outerHTML)
    .join('\n')

  doc.open()
  doc.write(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8" />
<title>${title}</title>
${styles}
<style>
  @page { size: A4; margin: 12mm; }
  body { margin: 0; background: #fff !important; min-width: 0 !important; }
  .invoice-pdf-document { padding: 0 !important; width: 100% !important; }
</style>
</head>
<body>${element.outerHTML}</body>
</html>`)
  doc.close()

  const triggerPrint = () => {
    try {
      win.focus()
      win.print()
    } finally {
      window.setTimeout(() => iframe.remove(), 1500)
    }
  }

  window.setTimeout(triggerPrint, 350)
  return true
}
