const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { httpError, parsePagination, paginationMeta } = require('../lib/http')

const include = {
  client: { select: { id: true, fullName: true } },
  service: { select: { id: true, name: true, standardPrice: true } },
  enquiry: { select: { id: true, summary: true, status: true } },
}

async function listDiscussions(req, res) {
  const pg = parsePagination(req.query)
  const where = {}
  for (const key of ['clientId', 'enquiryId', 'serviceId', 'decision']) {
    if (req.query[key]) where[key] = req.query[key]
  }
  const [total, discussions] = await Promise.all([
    prisma.serviceDiscussion.count({ where }),
    prisma.serviceDiscussion.findMany({
      where,
      include,
      orderBy: { createdAt: 'desc' },
      skip: pg.skip,
      take: pg.take,
    }),
  ])
  res.json({ success: true, data: { discussions, pagination: paginationMeta(pg, total) } })
}

async function getDiscussion(req, res) {
  const discussion = await prisma.serviceDiscussion.findUnique({
    where: { id: req.params.id },
    include,
  })
  if (!discussion) throw httpError(404, 'Discussion not found')
  res.json({ success: true, data: { discussion } })
}

async function createDiscussion(req, res) {
  const [client, service] = await Promise.all([
    prisma.client.findUnique({ where: { id: req.body.clientId } }),
    prisma.service.findUnique({ where: { id: req.body.serviceId } }),
  ])
  if (!client) throw httpError(400, 'Client not found')
  if (!service) throw httpError(400, 'Service not found')
  if (req.body.enquiryId) {
    const enquiry = await prisma.enquiry.findUnique({ where: { id: req.body.enquiryId } })
    if (!enquiry) throw httpError(400, 'Enquiry not found')
  }

  const discussion = await prisma.serviceDiscussion.create({ data: req.body, include })
  await writeAudit({
    userId: req.user.id,
    action: 'DISCUSSION_CREATED',
    entityType: 'ServiceDiscussion',
    entityId: discussion.id,
    req,
    metadata: { decision: discussion.decision },
  })
  res.status(201).json({ success: true, data: { discussion } })
}

async function updateDiscussion(req, res) {
  const existing = await prisma.serviceDiscussion.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Discussion not found')
  if (req.body.serviceId) {
    const service = await prisma.service.findUnique({ where: { id: req.body.serviceId } })
    if (!service) throw httpError(400, 'Service not found')
  }
  const discussion = await prisma.serviceDiscussion.update({
    where: { id: req.params.id },
    data: req.body,
    include,
  })
  await writeAudit({
    userId: req.user.id,
    action: 'DISCUSSION_UPDATED',
    entityType: 'ServiceDiscussion',
    entityId: discussion.id,
    req,
    metadata: { decision: discussion.decision },
  })
  res.json({ success: true, data: { discussion } })
}

module.exports = { listDiscussions, getDiscussion, createDiscussion, updateDiscussion }
