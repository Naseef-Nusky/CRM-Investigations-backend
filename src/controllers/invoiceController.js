const fs = require('fs')
const prisma = require('../lib/prisma')
const basePrisma = prisma.basePrisma
const { writeAudit } = require('../lib/audit')
const { nextInvoiceNumber } = require('../lib/caseRef')
const { generateInvoicePdf } = require('../lib/pdf')
const { recordEmail } = require('../lib/email')
const {
  httpError,
  parsePagination,
  paginationMeta,
  sendStoredFile,
  toDate,
  resolveUploadPath,
} = require('../lib/http')

const include = {
  client: { select: { id: true, reference: true, fullName: true, email: true } },
  investigation: { select: { id: true, reference: true, status: true } },
}

async function loadOrganization(organizationId) {
  if (!organizationId) return null
  return basePrisma.organization.findUnique({ where: { id: organizationId } })
}

async function listInvoices(req, res) {
  const pg = parsePagination(req.query)
  const where = {}
  for (const key of ['clientId', 'investigationId', 'paymentStatus']) {
    if (req.query[key]) where[key] = req.query[key]
  }
  const [total, invoices] = await Promise.all([
    prisma.invoice.count({ where }),
    prisma.invoice.findMany({
      where,
      include,
      orderBy: { createdAt: 'desc' },
      skip: pg.skip,
      take: pg.take,
    }),
  ])
  res.json({ success: true, data: { invoices, pagination: paginationMeta(pg, total) } })
}

async function getInvoice(req, res) {
  const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id }, include })
  if (!invoice) throw httpError(404, 'Invoice not found')
  res.json({ success: true, data: { invoice } })
}

async function createInvoice(req, res) {
  let { clientId, investigationId, amount } = req.body
  let investigation = null

  if (investigationId) {
    investigation = await prisma.investigation.findUnique({
      where: { id: investigationId },
      include: { service: true },
    })
    if (!investigation) throw httpError(400, 'Investigation not found')
    if (clientId && clientId !== investigation.clientId) {
      throw httpError(400, 'Investigation does not belong to this client')
    }
    clientId = investigation.clientId
    if (amount === undefined) amount = investigation.agreedPrice ?? investigation.quotedPrice ?? undefined
  }
  if (amount === undefined) throw httpError(400, 'amount is required (no agreed or quoted price on the case)')

  const client = await prisma.client.findUnique({ where: { id: clientId } })
  if (!client) throw httpError(400, 'Client not found')

  // Retry on the (unlikely) unique-number race between concurrent requests.
  let invoice
  for (let attempt = 0; attempt < 5 && !invoice; attempt += 1) {
    try {
      invoice = await prisma.invoice.create({
        data: {
          invoiceNumber: await nextInvoiceNumber(req.user.organizationId),
          clientId,
          investigationId: investigationId || null,
          amount,
        },
      })
    } catch (err) {
      if (err.code !== 'P2002' || attempt === 4) throw err
    }
  }

  const organization = await loadOrganization(req.user.organizationId)
  const pdfPath = await generateInvoicePdf({ invoice, client, investigation, organization })
  invoice = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { pdfPath },
    include,
  })

  await writeAudit({
    userId: req.user.id,
    action: 'INVOICE_CREATED',
    entityType: 'Invoice',
    entityId: invoice.id,
    req,
    metadata: { invoiceNumber: invoice.invoiceNumber, amount: invoice.amount },
  })
  res.status(201).json({ success: true, data: { invoice } })
}

async function updateInvoicePayment(req, res) {
  const existing = await prisma.invoice.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Invoice not found')

  const isPaid = req.body.paymentStatus === 'PAYMENT_RECEIVED'
  const invoice = await prisma.invoice.update({
    where: { id: existing.id },
    data: {
      paymentStatus: req.body.paymentStatus,
      paymentDate: isPaid ? toDate(req.body.paymentDate) || new Date() : toDate(req.body.paymentDate) ?? null,
    },
    include: { ...include, investigation: { select: { id: true, reference: true, status: true, service: true } } },
  })

  // Re-render the PDF so it reflects the new payment status.
  const [client, organization] = await Promise.all([
    prisma.client.findUnique({ where: { id: invoice.clientId } }),
    loadOrganization(req.user.organizationId),
  ])
  const pdfPath = await generateInvoicePdf({
    invoice,
    client,
    investigation: invoice.investigation,
    organization,
  })
  await prisma.invoice.update({ where: { id: invoice.id }, data: { pdfPath } })

  await writeAudit({
    userId: req.user.id,
    action: 'INVOICE_PAYMENT_STATUS_UPDATED',
    entityType: 'Invoice',
    entityId: invoice.id,
    req,
    metadata: { from: existing.paymentStatus, to: invoice.paymentStatus },
  })
  res.json({ success: true, data: { invoice: { ...invoice, pdfPath } } })
}

async function downloadInvoice(req, res) {
  const invoice = await prisma.invoice.findUnique({
    where: { id: req.params.id },
    include: {
      client: true,
      investigation: { include: { service: true } },
    },
  })
  if (!invoice) throw httpError(404, 'Invoice not found')

  // Always re-render so branding, UK dates, and payment status stay current.
  const organization = await loadOrganization(req.user.organizationId)
  const pdfPath = await generateInvoicePdf({
    invoice,
    client: invoice.client,
    investigation: invoice.investigation,
    organization,
  })
  if (pdfPath !== invoice.pdfPath) {
    await prisma.invoice.update({ where: { id: invoice.id }, data: { pdfPath } })
  }

  await writeAudit({
    userId: req.user.id,
    action: 'INVOICE_DOWNLOADED',
    entityType: 'Invoice',
    entityId: invoice.id,
    req,
  })
  return sendStoredFile(res, pdfPath, `${invoice.invoiceNumber}.pdf`, {
    inline: String(req.query.inline || '') === '1',
  })
}

async function sendInvoice(req, res) {
  const invoice = await prisma.invoice.findUnique({
    where: { id: req.params.id },
    include: {
      client: true,
      investigation: { include: { service: true } },
    },
  })
  if (!invoice) throw httpError(404, 'Invoice not found')
  const recipient = req.body?.recipient || invoice.client?.email
  if (!recipient) throw httpError(400, 'Client email is required to send the invoice')

  const organization = await loadOrganization(req.user.organizationId)
  const pdfPath = await generateInvoicePdf({
    invoice,
    client: invoice.client,
    investigation: invoice.investigation,
    organization,
  })
  if (pdfPath !== invoice.pdfPath) {
    await prisma.invoice.update({ where: { id: invoice.id }, data: { pdfPath } })
  }

  const abs = resolveUploadPath(pdfPath)
  const attachments = [
    {
      filename: `${invoice.invoiceNumber}.pdf`,
      content: fs.readFileSync(abs),
      contentType: 'application/pdf',
    },
  ]
  const { delivered } = await recordEmail({
    direction: 'OUTBOUND',
    subject: req.body?.subject || `Invoice ${invoice.invoiceNumber}`,
    body:
      req.body?.body ||
      `Dear ${invoice.client?.fullName || 'client'},\n\nPlease find attached invoice ${invoice.invoiceNumber} for £${Number(invoice.amount).toFixed(2)}.\n\nKind regards`,
    recipient,
    clientId: invoice.clientId,
    investigationId: invoice.investigationId,
    templateKey: 'payment_confirmation',
    attachments,
  })

  await writeAudit({
    userId: req.user.id,
    action: 'INVOICE_EMAILED',
    entityType: 'Invoice',
    entityId: invoice.id,
    req,
    metadata: { recipient, delivered, invoiceNumber: invoice.invoiceNumber },
  })
  res.json({ success: true, data: { delivered, pdfPath, recipient } })
}

async function deleteInvoice(req, res) {
  const existing = await prisma.invoice.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Invoice not found')

  await prisma.invoice.delete({ where: { id: existing.id } })

  await writeAudit({
    userId: req.user.id,
    action: 'INVOICE_DELETED',
    entityType: 'Invoice',
    entityId: existing.id,
    req,
    metadata: { invoiceNumber: existing.invoiceNumber, amount: existing.amount },
  })

  res.json({ success: true, message: 'Invoice deleted' })
}

module.exports = {
  listInvoices,
  getInvoice,
  createInvoice,
  updateInvoicePayment,
  deleteInvoice,
  downloadInvoice,
  sendInvoice,
}
