export const invoicePdfBlob = async (element: HTMLElement): Promise<Blob> => {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([
    import('jspdf'),
    import('html2canvas'),
  ])
  await document.fonts.ready
  const canvas = await html2canvas(element, { scale: 2, backgroundColor: '#ffffff', logging: false })
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const margin = 12
  const contentWidth = 210 - margin * 2
  const contentHeight = 297 - margin * 2
  const sourcePageHeight = canvas.width * contentHeight / contentWidth
  const pageCount = Math.ceil(canvas.height / sourcePageHeight)

  for (let page = 0; page < pageCount; page += 1) {
    if (page > 0) pdf.addPage()
    const sourceY = page * sourcePageHeight
    const sourceHeight = Math.min(sourcePageHeight, canvas.height - sourceY)
    const pageCanvas = document.createElement('canvas')
    pageCanvas.width = canvas.width
    pageCanvas.height = Math.ceil(sourceHeight)
    const context = pageCanvas.getContext('2d')
    if (!context) throw new Error('تعذّر تجهيز صفحة PDF')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, pageCanvas.width, pageCanvas.height)
    context.drawImage(canvas, 0, sourceY, canvas.width, sourceHeight, 0, 0, canvas.width, sourceHeight)
    pdf.addImage(pageCanvas.toDataURL('image/jpeg', 0.94), 'JPEG', margin, margin, contentWidth, sourceHeight * contentWidth / canvas.width)
  }

  return pdf.output('blob')
}
