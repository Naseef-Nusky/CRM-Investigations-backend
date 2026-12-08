const prisma = require('../lib/prisma')
const { httpError } = require('../lib/http')
const { writeAudit } = require('../lib/audit')

async function listNotifications(req, res) {
  const unreadOnly = req.query.unread === 'true'
  const where = {
    userId: req.user.id,
    ...(unreadOnly ? { readAt: null } : {}),
  }
  const [notifications, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where,
      include: {
        investigation: { select: { id: true, reference: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Number(req.query.limit) || 50, 100),
    }),
    prisma.notification.count({ where: { userId: req.user.id, readAt: null } }),
  ])
  res.json({ success: true, data: { notifications, unreadCount } })
}

async function markRead(req, res) {
  const existing = await prisma.notification.findFirst({
    where: { id: req.params.id, userId: req.user.id },
  })
  if (!existing) throw httpError(404, 'Notification not found')
  const notification = await prisma.notification.update({
    where: { id: existing.id },
    data: { readAt: existing.readAt || new Date() },
  })
  res.json({ success: true, data: { notification } })
}

async function markAllRead(req, res) {
  const result = await prisma.notification.updateMany({
    where: { userId: req.user.id, readAt: null },
    data: { readAt: new Date() },
  })
  await writeAudit({
    userId: req.user.id,
    action: 'NOTIFICATIONS_MARKED_READ',
    req,
    metadata: { count: result.count },
  })
  res.json({ success: true, data: { count: result.count } })
}

module.exports = { listNotifications, markRead, markAllRead }
