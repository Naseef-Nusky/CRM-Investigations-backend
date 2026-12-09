const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { ADMIN_ROLES } = require('../middleware/auth')
const { httpError, parsePagination, paginationMeta, toDate } = require('../lib/http')

const include = {
  client: { select: { id: true, reference: true, fullName: true } },
  investigation: { select: { id: true, reference: true } },
  user: { select: { id: true, firstName: true, lastName: true } },
}

async function loadOwned(req) {
  const reminder = await prisma.reminder.findUnique({ where: { id: req.params.id }, include })
  if (!reminder) throw httpError(404, 'Reminder not found')
  if (reminder.userId !== req.user.id && !ADMIN_ROLES.includes(req.user.role)) {
    throw httpError(403, 'You can only manage your own reminders')
  }
  return reminder
}

async function assertLinks(body) {
  if (body.clientId) {
    if (!(await prisma.client.findUnique({ where: { id: body.clientId } }))) {
      throw httpError(400, 'Client not found')
    }
  }
  if (body.investigationId) {
    if (!(await prisma.investigation.findUnique({ where: { id: body.investigationId } }))) {
      throw httpError(400, 'Investigation not found')
    }
  }
}

function statusFilter(status, now) {
  switch (status) {
    case 'completed':
      return { completedAt: { not: null } }
    case 'open':
      return { completedAt: null }
    case 'due':
      return { completedAt: null, dueAt: { lte: now } }
    case 'overdue': {
      const startOfToday = new Date(now)
      startOfToday.setHours(0, 0, 0, 0)
      return { completedAt: null, dueAt: { lt: startOfToday } }
    }
    default:
      return {}
  }
}

async function listReminders(req, res) {
  const pg = parsePagination(req.query)
  const where = { ...statusFilter(req.query.status, new Date()) }
  // Admins can view everyone's reminders with ?all=true; everyone else sees only their own.
  if (!(req.query.all === 'true' && ADMIN_ROLES.includes(req.user.role))) where.userId = req.user.id
  if (req.query.clientId) where.clientId = req.query.clientId
  if (req.query.investigationId) where.investigationId = req.query.investigationId

  const [total, reminders] = await Promise.all([
    prisma.reminder.count({ where }),
    prisma.reminder.findMany({
      where,
      include,
      orderBy: { dueAt: 'asc' },
      skip: pg.skip,
      take: pg.take,
    }),
  ])
  res.json({ success: true, data: { reminders, pagination: paginationMeta(pg, total) } })
}

// Open reminders that are due now, split into overdue (before today) and due today.
async function listDue(req, res) {
  const now = new Date()
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const reminders = await prisma.reminder.findMany({
    where: { userId: req.user.id, completedAt: null, dueAt: { lte: now } },
    include,
    orderBy: { dueAt: 'asc' },
  })
  const overdue = reminders.filter((r) => r.dueAt < startOfToday)
  const dueToday = reminders.filter((r) => r.dueAt >= startOfToday)
  res.json({ success: true, data: { overdue, dueToday, total: reminders.length } })
}

async function getReminder(req, res) {
  const reminder = await loadOwned(req)
  res.json({ success: true, data: { reminder } })
}

async function createReminder(req, res) {
  await assertLinks(req.body)
  const reminder = await prisma.reminder.create({
    data: {
      userId: req.user.id,
      title: req.body.title,
      dueAt: toDate(req.body.dueAt),
      clientId: req.body.clientId || null,
      investigationId: req.body.investigationId || null,
    },
    include,
  })
  await writeAudit({
    userId: req.user.id,
    action: 'REMINDER_CREATED',
    entityType: 'Reminder',
    entityId: reminder.id,
    req,
  })
  res.status(201).json({ success: true, data: { reminder } })
}

async function updateReminder(req, res) {
  const existing = await loadOwned(req)
  await assertLinks(req.body)
  const { completed, dueAt, ...rest } = req.body
  const data = { ...rest }
  if (dueAt !== undefined) data.dueAt = toDate(dueAt)
  if (completed === true) data.completedAt = existing.completedAt || new Date()
  if (completed === false) data.completedAt = null

  const reminder = await prisma.reminder.update({ where: { id: existing.id }, data, include })
  await writeAudit({
    userId: req.user.id,
    action: 'REMINDER_UPDATED',
    entityType: 'Reminder',
    entityId: reminder.id,
    req,
    metadata: { fields: Object.keys(req.body) },
  })
  res.json({ success: true, data: { reminder } })
}

async function completeReminder(req, res) {
  const existing = await loadOwned(req)
  const reminder = await prisma.reminder.update({
    where: { id: existing.id },
    data: { completedAt: existing.completedAt || new Date() },
    include,
  })
  await writeAudit({
    userId: req.user.id,
    action: 'REMINDER_COMPLETED',
    entityType: 'Reminder',
    entityId: reminder.id,
    req,
  })
  res.json({ success: true, data: { reminder } })
}

async function deleteReminder(req, res) {
  const existing = await loadOwned(req)
  await prisma.reminder.delete({ where: { id: existing.id } })
  await writeAudit({
    userId: req.user.id,
    action: 'REMINDER_DELETED',
    entityType: 'Reminder',
    entityId: existing.id,
    req,
  })
  res.json({ success: true, message: 'Reminder deleted' })
}

module.exports = {
  listReminders,
  listDue,
  getReminder,
  createReminder,
  updateReminder,
  completeReminder,
  deleteReminder,
}
