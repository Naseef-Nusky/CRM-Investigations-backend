const fs = require('fs')
const path = require('path')
const PDFDocument = require('pdfkit')
const { UPLOADS_ROOT, ensureDir, safeFileName, toRelativeUploadPath } = require('./http')
const { fmtDateUK, fmtMoneyGbp, labelStatus, addressLines } = require('./format')

const DEFAULT_BUSINESS = {
  name: 'Bespoke Investigation Services',
  tradingName: '',
  address: process.env.BUSINESS_ADDRESS || '',
  email: process.env.BUSINESS_EMAIL || '',
  phone: process.env.BUSINESS_PHONE || '',
  website: '',
  companyNumber: '',
  vatNumber: '',
}

function businessFromOrg(org) {
  if (!org) return { ...DEFAULT_BUSINESS }
  const lines = addressLines(org)
  return {
    name: org.tradingName || org.name || DEFAULT_BUSINESS.name,
    legalName: org.name || DEFAULT_BUSINESS.name,
    address: lines.join(', '),
    addressLines: lines,
    email: org.email || DEFAULT_BUSINESS.email,
    phone: org.phone || DEFAULT_BUSINESS.phone,
    website: org.website || '',
    companyNumber: org.companyNumber || '',
    vatNumber: org.vatNumber || '',
  }
}

function writePdf(absPath, build) {
  ensureDir(path.dirname(absPath))
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true })
    const stream = fs.createWriteStream(absPath)
    stream.on('finish', () => resolve(toRelativeUploadPath(absPath)))
    stream.on('error', reject)
    doc.on('error', reject)
    doc.pipe(stream)
    Promise.resolve()
      .then(() => build(doc))
      .then(() => {
        const pages = doc.bufferedPageRange()
        for (let i = 0; i < pages.count; i += 1) {
          doc.switchToPage(i)
          doc.fontSize(8).fillColor('#888888')
          doc.text(`Page ${i + 1} of ${pages.count}`, 50, doc.page.height - 40, {
            width: doc.page.width - 100,
            align: 'center',
          })
        }
        doc.end()
      })
      .catch(reject)
  })
}

function drawHeader(doc, business, title) {
  const left = 50
  const right = 545

  doc.fillColor('#1b2430').font('Helvetica-Bold').fontSize(18).text(business.name, left, 50, { width: 320 })
  doc.font('Helvetica').fontSize(9).fillColor('#5b6777')
  let y = doc.y + 2
  for (const line of business.addressLines || (business.address ? [business.address] : [])) {
    doc.text(line, left, y, { width: 320 })
    y = doc.y
  }
  if (business.email) {
    doc.text(business.email, left, y, { width: 320 })
    y = doc.y
  }
  if (business.phone) {
    doc.text(business.phone, left, y, { width: 320 })
    y = doc.y
  }
  if (business.website) {
    doc.text(business.website, left, y, { width: 320 })
    y = doc.y
  }

  doc.fillColor('#00a3c4').font('Helvetica-Bold').fontSize(22).text(title, 330, 50, {
    width: right - 330,
    align: 'right',
  })

  doc.moveTo(left, Math.max(y, 110) + 10).lineTo(right, Math.max(y, 110) + 10).strokeColor('#d7dee8').lineWidth(1).stroke()
  doc.y = Math.max(y, 110) + 24
  doc.fillColor('#1a2332').font('Helvetica').fontSize(10)
}

function drawMetaRow(doc, pairs) {
  const startY = doc.y
  const colW = 240
  pairs.forEach(([label, value], index) => {
    const x = index % 2 === 0 ? 50 : 305
    const y = startY + Math.floor(index / 2) * 28
    doc.font('Helvetica').fontSize(8).fillColor('#5b6777').text(label.toUpperCase(), x, y)
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#1a2332').text(String(value || '—'), x, y + 11, { width: colW })
  })
  doc.y = startY + Math.ceil(pairs.length / 2) * 28 + 8
}

function drawTableHeader(doc, columns, y) {
  doc.rect(50, y, 495, 22).fill('#1b2430')
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9)
  let x = 58
  for (const col of columns) {
    doc.text(col.label, x, y + 7, { width: col.width, align: col.align || 'left' })
    x += col.width
  }
  return y + 22
}

function drawFooterNotes(doc, business, note) {
  const bottom = doc.page.height - 70
  if (doc.y > bottom - 40) doc.addPage()
  doc.fontSize(8).fillColor('#777777')
  const bits = []
  if (business.companyNumber) bits.push(`Company No. ${business.companyNumber}`)
  if (business.vatNumber) bits.push(`VAT No. ${business.vatNumber}`)
  if (bits.length) doc.text(bits.join('  ·  '), 50, bottom - 24, { width: 495, align: 'center' })
  doc.text(note, 50, bottom - 12, { width: 495, align: 'center' })
}

async function generateInvoicePdf({ invoice, client, investigation, business, organization }) {
  const biz = { ...DEFAULT_BUSINESS, ...businessFromOrg(organization), ...(business || {}) }
  if (!biz.addressLines && biz.address) biz.addressLines = [biz.address]
  const abs = path.join(UPLOADS_ROOT, 'invoices', `${safeFileName(invoice.invoiceNumber)}.pdf`)

  return writePdf(abs, (doc) => {
    drawHeader(doc, biz, 'INVOICE')

    drawMetaRow(doc, [
      ['Invoice number', invoice.invoiceNumber],
      ['Invoice date', fmtDateUK(invoice.createdAt || new Date())],
      ['Case reference', investigation?.reference || '—'],
      ['Payment status', labelStatus(invoice.paymentStatus || 'AWAITING_PAYMENT')],
    ])

    doc.moveDown(0.4)
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#1a2332').text('Bill to')
    doc.font('Helvetica').fontSize(10).fillColor('#1a2332')
    doc.text(client?.fullName || '—')
    if (client?.reference) doc.text(`Client ID: ${client.reference}`)
    for (const line of addressLines(client || {})) doc.text(line)
    if (client?.email) doc.text(client.email)
    if (client?.telephone) doc.text(client.telephone)
    doc.moveDown(1)

    const columns = [
      { label: 'Description', width: 300 },
      { label: 'Case', width: 100 },
      { label: 'Amount', width: 95, align: 'right' },
    ]
    let y = drawTableHeader(doc, columns, doc.y)

    const description = investigation?.service?.name || 'Investigation services'
    const caseRef = investigation?.reference || '—'
    const amount = fmtMoneyGbp(invoice.amount)
    const rowHeight = 28
    doc.rect(50, y, 495, rowHeight).strokeColor('#e5eaf0').stroke()
    doc.fillColor('#1a2332').font('Helvetica').fontSize(10)
    doc.text(description, 58, y + 9, { width: 290 })
    doc.text(caseRef, 358, y + 9, { width: 95 })
    doc.text(amount, 450, y + 9, { width: 87, align: 'right' })
    y += rowHeight

    doc.rect(50, y, 495, 32).fill('#f4f7fa')
    doc.fillColor('#1a2332').font('Helvetica-Bold').fontSize(12)
    doc.text('Total due', 58, y + 10)
    doc.text(fmtMoneyGbp(invoice.amount), 450, y + 10, { width: 87, align: 'right' })
    doc.y = y + 44

    if (invoice.paymentDate) {
      doc.font('Helvetica').fontSize(10).fillColor('#1a2332')
      doc.text(`Payment received: ${fmtDateUK(invoice.paymentDate)}`)
    }

    drawFooterNotes(
      doc,
      biz,
      `${biz.name} — Strictly private and confidential. Thank you for your business.`
    )
  })
}

async function generateReportPdf({ report, investigation, client, business, organization }) {
  const biz = { ...DEFAULT_BUSINESS, ...businessFromOrg(organization), ...(business || {}) }
  if (!biz.addressLines && biz.address) biz.addressLines = [biz.address]
  const name = safeFileName(`${investigation?.reference || report.investigationId}-v${report.version}`)
  const abs = path.join(UPLOADS_ROOT, 'reports', `${name}.pdf`)

  return writePdf(abs, (doc) => {
    drawHeader(doc, biz, 'REPORT')

    drawMetaRow(doc, [
      ['Case reference', investigation?.reference || '—'],
      ['Report version', `v${report.version}`],
      ['Client', client?.fullName || '—'],
      ['Service', investigation?.service?.name || '—'],
      [
        'Investigator',
        investigation?.assignedInvestigator
          ? `${investigation.assignedInvestigator.firstName} ${investigation.assignedInvestigator.lastName}`
          : '—',
      ],
      ['Date', fmtDateUK(report.approvedAt || report.submittedAt || new Date())],
    ])

    doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#d7dee8').stroke()
    doc.moveDown(1)

    doc.font('Helvetica-Bold').fontSize(12).fillColor('#1a2332').text('Findings / content')
    doc.moveDown(0.4)
    const content = report.content || '(No report content recorded)'
    doc.font('Helvetica').fontSize(11).fillColor('#1a2332').text(content, {
      align: 'left',
      lineGap: 4,
      paragraphGap: 8,
    })

    drawFooterNotes(
      doc,
      biz,
      `${biz.name} — Strictly private and confidential. Prepared for the named client only.`
    )
  })
}

module.exports = {
  generateInvoicePdf,
  generateReportPdf,
  DEFAULT_BUSINESS,
  businessFromOrg,
}
