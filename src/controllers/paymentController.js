const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { markChecklistByCategory } = require('../lib/checklist')
const { httpError, parsePagination, paginationMeta, toDate } = require('../lib/http')

const include = {
  client: { select: { id: true, reference: true, fullName: true } },
  investigation: { select: { id: true, reference: true, status: true } },
  recordedBy: { select: { id: true, firstName: true, lastName: true } },
}

// When money is received against a case, tick "Payment confirmed" and unblock the case.
async function applyPaymentToCase(payment, req) {
  if (!payment.investigationId) return
  if (!['PAYMENT_RECEIVED', 'PART_PAYMENT'].includes(payment.status)) return

  await markChecklistByCategory(
    payment.investigationId,
    'payment',
    payment.status === 'PAYMENT_RECEIVED' ? 'VERIFIED' : 'RECEIVED'
  )

  const inv = await prisma.investigation.findUnique({ where: { id: payment.investigationId } })
  if (inv && payment.status === 'PAYMENT_RECEIVED' && inv.status === 'AWAITING_PAYMENT') {
    await prisma.investigation.update({
      where: { id: inv.id },
      data: { status: 'AWAITING_DOCUMENTS' },
    })
    await writeAudit({
      userId: req.user.id,
      action: 'CASE_STATUS_CHANGED',
      entityType: 'Investigation',
      entityId: inv.id,
      req,
      metadata: { from: 'AWAITING_PAYMENT', to: 'AWAITING_DOCUMENTS', reason: 'Payment received' },
    })
  }
}

async function assertInvestigationMatchesClient(investigationId, clientId) {
  const inv = await prisma.investigation.findUnique({ where: { id: investigationId } })
  if (!inv) throw httpError(400, 'Investigation not found')
  if (clientId && inv.clientId !== clientId) {
    throw httpError(400, 'Investigation does not belong to this client')
  }
  return inv
}

async function listPayments(req, res) {
  const pg = parsePagination(req.query)
  const where = {}
  for (const key of ['clientId', 'investigationId', 'status']) {
    if (req.query[key]) where[key] = req.query[key]
  }
  const from = toDate(req.query.from)
  const to = toDate(req.query.to)
  if (from || to) where.receivedAt = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) }

  const [total, payments] = await Promise.all([
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      include,
      orderBy: { receivedAt: 'desc' },
      skip: pg.skip,
      take: pg.take,
    }),
  ])
  res.json({ success: true, data: { payments, pagination: paginationMeta(pg, total) } })
}

async function getPayment(req, res) {
  const payment = await prisma.payment.findUnique({ where: { id: req.params.id }, include })
  if (!payment) throw httpError(404, 'Payment not found')
  res.json({ success: true, data: { payment } })
}

async function createPayment(req, res) {
  const client = await prisma.client.findUnique({ where: { id: req.body.clientId } })
  if (!client) throw httpError(400, 'Client not found')
  if (req.body.investigationId) {
    await assertInvestigationMatchesClient(req.body.investigationId, req.body.clientId)
  }

  const payment = await prisma.payment.create({
    data: {
      clientId: req.body.clientId,
      investigationId: req.body.investigationId || null,
      amount: req.body.amount,
      method: req.body.method || null,
      terminalReference: req.body.terminalReference || null,
      status: req.body.status || 'PAYMENT_RECEIVED',
      notes: req.body.notes || null,
      receivedAt: toDate(req.body.receivedAt) || new Date(),
      recordedById: req.user.id,
    },
    include,
  })
  await applyPaymentToCase(payment, req)

  await writeAudit({
    userId: req.user.id,
    action: 'PAYMENT_RECORDED',
    entityType: 'Payment',
    entityId: payment.id,
    req,
    metadata: { amount: payment.amount, status: payment.status, investigationId: payment.investigationId },
  })
  res.status(201).json({ success: true, data: { payment } })
}

async function updatePayment(req, res) {
  const existing = await prisma.payment.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Payment not found')
  if (req.body.investigationId) {
    await assertInvestigationMatchesClient(req.body.investigationId, existing.clientId)
  }

  const data = { ...req.body }
  if (req.body.receivedAt !== undefined) data.receivedAt = toDate(req.body.receivedAt) || existing.receivedAt
  const payment = await prisma.payment.update({ where: { id: existing.id }, data, include })
  await applyPaymentToCase(payment, req)

  await writeAudit({
    userId: req.user.id,
    action: 'PAYMENT_UPDATED',
    entityType: 'Payment',
    entityId: payment.id,
    req,
    metadata: {
      before: { amount: existing.amount, status: existing.status },
      after: { amount: payment.amount, status: payment.status },
    },
  })
  res.json({ success: true, data: { payment } })
}

async function deletePayment(req, res) {
  const existing = await prisma.payment.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Payment not found')
  await prisma.payment.delete({ where: { id: existing.id } })
  await writeAudit({
    userId: req.user.id,
    action: 'PAYMENT_DELETED',
    entityType: 'Payment',
    entityId: existing.id,
    req,
    metadata: { amount: existing.amount, status: existing.status, clientId: existing.clientId },
  })
  res.json({ success: true, message: 'Payment deleted' })
}

module.exports = { listPayments, getPayment, createPayment, updatePayment, deletePayment }
