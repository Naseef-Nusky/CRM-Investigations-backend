const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { nextInvoiceNumber } = require('../lib/caseRef')
const { generateInvoicePdf } = require('../lib/pdf')
const { httpError, parsePagination, paginationMeta, sendStoredFile, toDate } = require('../lib/http')

const include = {
  client: { select: { id: true, fullName: true, email: true } },
  investigation: { select: { id: true, reference: true, status: true } },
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

  const pdfPath = await generateInvoicePdf({ invoice, client, investigation })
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
  const client = await prisma.client.findUnique({ where: { id: invoice.clientId } })
  const pdfPath = await generateInvoicePdf({ invoice, client, investigation: invoice.investigation })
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
  const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id } })
  if (!invoice) throw httpError(404, 'Invoice not found')
  if (!invoice.pdfPath) throw httpError(404, 'Invoice PDF not generated')
  await writeAudit({
    userId: req.user.id,
    action: 'INVOICE_DOWNLOADED',
    entityType: 'Invoice',
    entityId: invoice.id,
    req,
  })
  return sendStoredFile(res, invoice.pdfPath, `${invoice.invoiceNumber}.pdf`, {
    inline: String(req.query.inline || '') === '1',
  })
}

module.exports = { listInvoices, getInvoice, createInvoice, updateInvoicePayment, downloadInvoice }
