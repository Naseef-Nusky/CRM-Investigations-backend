const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { recordEmail, renderTemplateByKey, buildVariables } = require('../lib/email')
const { httpError, parsePagination, paginationMeta, toDate } = require('../lib/http')

const include = {
  service: { select: { id: true, name: true } },
  enquiry: {
    select: {
      id: true,
      summary: true,
      status: true,
      client: { select: { id: true, reference: true, fullName: true } },
    },
  },
}

function buildData(body) {
  const data = { ...body }
  if (body.followUpAt !== undefined) data.followUpAt = toDate(body.followUpAt)
  return data
}

async function syncEnquiry(enquiryId, status) {
  if (!enquiryId) return
  const map = { ISSUED: 'QUOTED', ACCEPTED: 'ACCEPTED', DECLINED: 'DECLINED' }
  if (!map[status]) return
  const enquiry = await prisma.enquiry.findUnique({ where: { id: enquiryId } })
  if (!enquiry) return
  // Only advance an enquiry that is still in an open-ish state.
  if (status === 'ISSUED' && enquiry.status !== 'OPEN') return
  await prisma.enquiry.update({ where: { id: enquiryId }, data: { status: map[status] } })
}

async function listQuotations(req, res) {
  const pg = parsePagination(req.query)
  const where = {}
  for (const key of ['status', 'enquiryId', 'serviceId']) {
    if (req.query[key]) where[key] = req.query[key]
  }
  const [total, quotations] = await Promise.all([
    prisma.quotation.count({ where }),
    prisma.quotation.findMany({
      where,
      include,
      orderBy: { createdAt: 'desc' },
      skip: pg.skip,
      take: pg.take,
    }),
  ])
  res.json({ success: true, data: { quotations, pagination: paginationMeta(pg, total) } })
}

async function getQuotation(req, res) {
  const quotation = await prisma.quotation.findUnique({ where: { id: req.params.id }, include })
  if (!quotation) throw httpError(404, 'Quotation not found')
  res.json({ success: true, data: { quotation } })
}

async function createQuotation(req, res) {
  const service = await prisma.service.findUnique({ where: { id: req.body.serviceId } })
  if (!service) throw httpError(400, 'Service not found')
  if (req.body.enquiryId) {
    const enquiry = await prisma.enquiry.findUnique({ where: { id: req.body.enquiryId } })
    if (!enquiry) throw httpError(400, 'Enquiry not found')
  }

  const quotation = await prisma.quotation.create({ data: buildData(req.body), include })
  await syncEnquiry(quotation.enquiryId, quotation.status)
  await writeAudit({
    userId: req.user.id,
    action: 'QUOTATION_CREATED',
    entityType: 'Quotation',
    entityId: quotation.id,
    req,
    metadata: { amount: quotation.amount },
  })
  res.status(201).json({ success: true, data: { quotation } })
}

async function updateQuotation(req, res) {
  const existing = await prisma.quotation.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Quotation not found')
  const quotation = await prisma.quotation.update({
    where: { id: req.params.id },
    data: buildData(req.body),
    include,
  })
  if (req.body.status && req.body.status !== existing.status) {
    await syncEnquiry(quotation.enquiryId, quotation.status)
  }
  await writeAudit({
    userId: req.user.id,
    action: 'QUOTATION_UPDATED',
    entityType: 'Quotation',
    entityId: quotation.id,
    req,
    metadata: { fields: Object.keys(req.body) },
  })
  res.json({ success: true, data: { quotation } })
}

async function updateQuotationStatus(req, res) {
  const existing = await prisma.quotation.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Quotation not found')
  if (['ACCEPTED', 'DECLINED'].includes(existing.status) && existing.status !== req.body.status) {
    throw httpError(409, `Quotation already ${existing.status.toLowerCase()}`)
  }
  const quotation = await prisma.quotation.update({
    where: { id: req.params.id },
    data: { status: req.body.status },
    include,
  })
  await syncEnquiry(quotation.enquiryId, quotation.status)
  await writeAudit({
    userId: req.user.id,
    action: `QUOTATION_${quotation.status}`,
    entityType: 'Quotation',
    entityId: quotation.id,
    req,
    metadata: { from: existing.status, to: quotation.status },
  })
  res.json({ success: true, data: { quotation } })
}

async function deleteQuotation(req, res) {
  const existing = await prisma.quotation.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Quotation not found')
  await prisma.quotation.delete({ where: { id: req.params.id } })
  await writeAudit({
    userId: req.user.id,
    action: 'QUOTATION_DELETED',
    entityType: 'Quotation',
    entityId: existing.id,
    req,
  })
  res.json({ success: true, message: 'Quotation deleted' })
}

async function sendQuotation(req, res) {
  const quotation = await prisma.quotation.findUnique({
    where: { id: req.params.id },
    include: {
      service: true,
      enquiry: { include: { client: true } },
    },
  })
  if (!quotation) throw httpError(404, 'Quotation not found')
  const client = quotation.enquiry?.client
  const recipient = req.body?.recipient || client?.email
  if (!recipient) throw httpError(400, 'Client email is required to send the quotation')

  let subject = req.body?.subject
  let body = req.body?.body
  if (!subject || !body) {
    try {
      const { vars } = await buildVariables({
        clientId: client?.id,
        extra: {
          clientName: client?.fullName || 'client',
          serviceName: quotation.service?.name || 'investigation services',
          amount: Number(quotation.amount).toFixed(2),
        },
      })
      const rendered = await renderTemplateByKey('quotation', vars)
      subject = subject || rendered.subject
      body = body || rendered.body
    } catch {
      subject = subject || `Your quotation - ${quotation.service?.name || 'services'}`
      body =
        body ||
        `Dear ${client?.fullName || 'client'},\n\nOur quotation for ${quotation.service?.name || 'services'} is £${Number(quotation.amount).toFixed(2)}.\n\n${quotation.details || ''}\n\nKind regards`
    }
  }

  const { delivered } = await recordEmail({
    direction: 'OUTBOUND',
    subject,
    body,
    recipient,
    clientId: client?.id || null,
    templateKey: 'quotation',
  })

  if (quotation.followUpAt) {
    await prisma.reminder.create({
      data: {
        organizationId: req.user.organizationId,
        userId: req.user.id,
        clientId: client?.id || null,
        title: `Quotation follow-up · ${quotation.service?.name || 'quote'}`,
        dueAt: quotation.followUpAt,
      },
    }).catch(() => {})
  }

  await writeAudit({
    userId: req.user.id,
    action: 'QUOTATION_EMAILED',
    entityType: 'Quotation',
    entityId: quotation.id,
    req,
    metadata: { recipient, delivered, amount: quotation.amount },
  })
  res.json({ success: true, data: { delivered, recipient } })
}

module.exports = {
  listQuotations,
  getQuotation,
  createQuotation,
  updateQuotation,
  updateQuotationStatus,
  deleteQuotation,
  sendQuotation,
}
