const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { httpError, parsePagination, paginationMeta } = require('../lib/http')

// NOTE: Express 5 forwards rejected promises from async handlers to the error middleware.

async function listServices(req, res) {
  const pg = parsePagination(req.query, 100, 200)
  const where = {}
  if (req.query.active !== undefined) where.isActive = req.query.active === 'true'
  else if (req.user.role === 'INVESTIGATOR') where.isActive = true
  if (req.query.q) where.name = { contains: req.query.q }

  const [total, services] = await Promise.all([
    prisma.service.count({ where }),
    prisma.service.findMany({ where, orderBy: { name: 'asc' }, skip: pg.skip, take: pg.take }),
  ])
  res.json({ success: true, data: { services, pagination: paginationMeta(pg, total) } })
}

async function getService(req, res) {
  const service = await prisma.service.findUnique({ where: { id: req.params.id } })
  if (!service) throw httpError(404, 'Service not found')
  res.json({ success: true, data: { service } })
}

async function createService(req, res) {
  const service = await prisma.service.create({ data: req.body })
  await writeAudit({
    userId: req.user.id,
    action: 'SERVICE_CREATED',
    entityType: 'Service',
    entityId: service.id,
    req,
  })
  res.status(201).json({ success: true, data: { service } })
}

async function updateService(req, res) {
  const existing = await prisma.service.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Service not found')
  const service = await prisma.service.update({ where: { id: req.params.id }, data: req.body })
  await writeAudit({
    userId: req.user.id,
    action: 'SERVICE_UPDATED',
    entityType: 'Service',
    entityId: service.id,
    req,
    metadata: { fields: Object.keys(req.body) },
  })
  res.json({ success: true, data: { service } })
}

// Deactivates services already used by cases; deletes unused ones.
async function deleteService(req, res) {
  const existing = await prisma.service.findUnique({
    where: { id: req.params.id },
    include: {
      _count: { select: { investigations: true, discussions: true, enquiries: true, quotations: true } },
    },
  })
  if (!existing) throw httpError(404, 'Service not found')
  const inUse = Object.values(existing._count).some((n) => n > 0)

  if (inUse) {
    await prisma.service.update({ where: { id: existing.id }, data: { isActive: false } })
  } else {
    await prisma.service.delete({ where: { id: existing.id } })
  }
  await writeAudit({
    userId: req.user.id,
    action: inUse ? 'SERVICE_DEACTIVATED' : 'SERVICE_DELETED',
    entityType: 'Service',
    entityId: existing.id,
    req,
  })
  res.json({
    success: true,
    message: inUse ? 'Service is in use and was deactivated' : 'Service deleted',
    data: { deactivated: inUse },
  })
}

module.exports = { listServices, getService, createService, updateService, deleteService }
