const prisma = require('./prisma')
const basePrisma = prisma.basePrisma

const INTERVAL_MS = Number(process.env.REMINDER_POLL_MS || 60_000)
let timer = null
let running = false

async function processDueReminders() {
  if (running) return
  running = true
  try {
    const now = new Date()
    const due = await basePrisma.reminder.findMany({
      where: {
        completedAt: null,
        dueAt: { lte: now },
      },
      take: 50,
      orderBy: { dueAt: 'asc' },
      include: {
        user: { select: { id: true, firstName: true } },
        client: { select: { fullName: true } },
        investigation: { select: { reference: true } },
      },
    })

    for (const reminder of due) {
      const title = `Reminder due: ${reminder.title}`
      const recent = await basePrisma.notification.findFirst({
        where: {
          userId: reminder.userId,
          type: 'REMINDER_DUE',
          title,
          createdAt: { gte: new Date(now.getTime() - 60 * 60 * 1000) },
        },
      })
      if (recent) continue

      const detail = [
        reminder.investigation?.reference,
        reminder.client?.fullName,
      ]
        .filter(Boolean)
        .join(' · ')

      await basePrisma.notification.create({
        data: {
          userId: reminder.userId,
          title,
          body: detail || `Due ${reminder.dueAt.toISOString()}`,
          type: 'REMINDER_DUE',
          investigationId: reminder.investigationId || null,
        },
      })
    }
  } catch (err) {
    console.error('Reminder worker error:', err.message)
  } finally {
    running = false
  }
}

function startReminderWorker() {
  if (timer) return
  // First pass shortly after boot, then on interval.
  setTimeout(() => {
    processDueReminders()
  }, 5_000)
  timer = setInterval(processDueReminders, INTERVAL_MS)
  if (typeof timer.unref === 'function') timer.unref()
  console.log(`Reminder worker started (every ${INTERVAL_MS}ms)`)
}

module.exports = { startReminderWorker, processDueReminders }
