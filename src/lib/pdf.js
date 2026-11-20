const fs = require('fs')
const path = require('path')
const PDFDocument = require('pdfkit')
const { UPLOADS_ROOT, ensureDir, safeFileName, toRelativeUploadPath } = require('./http')

const DEFAULT_BUSINESS = {
  name: 'Bespoke Investigation Services',
  address: process.env.BUSINESS_ADDRESS || '',
  email: process.env.BUSINESS_EMAIL || '',
  phone: process.env.BUSINESS_PHONE || '',
}

function money(n) {
  return `£${Number(n || 0).toFixed(2)}`
}

function fmtDate(d) {
  return d ? new Date(d).toLocaleDateString('en-GB') : '-'
}

function writePdf(absPath, build) {
  ensureDir(path.dirname(absPath))
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 })
    const stream = fs.createWriteStream(absPath)
    stream.on('finish', () => resolve(toRelativeUploadPath(absPath)))
    stream.on('error', reject)
    doc.on('error', reject)
    doc.pipe(stream)
    try {
      build(doc)
    } catch (err) {
      reject(err)
    }
    doc.end()
  })
}

function header(doc, business, title) {
  doc.fontSize(20).font('Helvetica-Bold').text(business.name, { align: 'left' })
  doc.fontSize(9).font('Helvetica').fillColor('#555555')
  if (business.address) doc.text(business.address)
  if (business.email) doc.text(business.email)
  if (business.phone) doc.text(business.phone)
  doc.fillColor('#000000').moveDown()
  doc.fontSize(16).font('Helvetica-Bold').text(title)
  doc.moveDown(0.5)
  doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#999999').stroke()
  doc.moveDown()
  doc.font('Helvetica').fontSize(11)
}

// Returns the stored (backend-relative) path: uploads/invoices/{invoiceNumber}.pdf
async function generateInvoicePdf({ invoice, client, investigation, business }) {
  const biz = { ...DEFAULT_BUSINESS, ...(business || {}) }
  const abs = path.join(UPLOADS_ROOT, 'invoices', `${safeFileName(invoice.invoiceNumber)}.pdf`)

  return writePdf(abs, (doc) => {
    header(doc, biz, 'INVOICE')

    doc.fontSize(11)
    doc.text(`Invoice number: ${invoice.invoiceNumber}`)
    doc.text(`Invoice date: ${fmtDate(invoice.createdAt || new Date())}`)
    if (investigation?.reference) doc.text(`Case reference: ${investigation.reference}`)
    doc.moveDown()

    doc.font('Helvetica-Bold').text('Bill to')
    doc.font('Helvetica')
    doc.text(client?.fullName || '')
    for (const line of [client?.addressLine1, client?.addressLine2, client?.city, client?.postcode, client?.country]) {
      if (line) doc.text(line)
    }
    if (client?.email) doc.text(client.email)
    doc.moveDown(1.5)

    const top = doc.y
    doc.font('Helvetica-Bold')
    doc.text('Description', 50, top)
    doc.text('Amount', 450, top, { width: 95, align: 'right' })
    doc.moveTo(50, doc.y + 4).lineTo(545, doc.y + 4).strokeColor('#cccccc').stroke()
    doc.moveDown(0.8)

    const rowTop = doc.y
    doc.font('Helvetica')
    const description = investigation?.service?.name
      ? `${investigation.service.name}${investigation.reference ? ` (${investigation.reference})` : ''}`
      : 'Investigation services'
    doc.text(description, 50, rowTop, { width: 380 })
    doc.text(money(invoice.amount), 450, rowTop, { width: 95, align: 'right' })
    doc.moveDown(2)

    doc.font('Helvetica-Bold').fontSize(13)
    doc.text(`Total due: ${money(invoice.amount)}`, { align: 'right' })
    doc.font('Helvetica').fontSize(11).moveDown()
    doc.text(`Payment status: ${String(invoice.paymentStatus || 'AWAITING_PAYMENT').replace(/_/g, ' ')}`)
    if (invoice.paymentDate) doc.text(`Payment received: ${fmtDate(invoice.paymentDate)}`)

    doc.moveDown(3)
    doc.fontSize(9).fillColor('#777777').text(
      `${biz.name} - Strictly private and confidential. Thank you for your business.`,
      { align: 'center' }
    )
  })
}

// Returns the stored path: uploads/reports/{reference}-v{version}.pdf
async function generateReportPdf({ report, investigation, client, business }) {
  const biz = { ...DEFAULT_BUSINESS, ...(business || {}) }
  const name = safeFileName(`${investigation?.reference || report.investigationId}-v${report.version}`)
  const abs = path.join(UPLOADS_ROOT, 'reports', `${name}.pdf`)

  return writePdf(abs, (doc) => {
    header(doc, biz, 'INVESTIGATION REPORT')

    doc.fontSize(11)
    doc.text(`Case reference: ${investigation?.reference || '-'}`)
    doc.text(`Report version: ${report.version}`)
    doc.text(`Client: ${client?.fullName || '-'}`)
    if (investigation?.service?.name) doc.text(`Service: ${investigation.service.name}`)
    const inv = investigation?.assignedInvestigator
    if (inv) doc.text(`Investigator: ${inv.firstName} ${inv.lastName}`)
    doc.text(`Date: ${fmtDate(report.approvedAt || report.submittedAt || new Date())}`)
    doc.moveDown()
    doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#cccccc').stroke()
    doc.moveDown()

    const content = report.content || '(No report content recorded)'
    doc.font('Helvetica').fontSize(11).text(content, { align: 'left', lineGap: 3 })

    doc.moveDown(3)
    doc.fontSize(9).fillColor('#777777').text(
      `${biz.name} - Strictly private and confidential. Prepared for the named client only.`,
      { align: 'center' }
    )
  })
}

module.exports = { generateInvoicePdf, generateReportPdf, DEFAULT_BUSINESS }
