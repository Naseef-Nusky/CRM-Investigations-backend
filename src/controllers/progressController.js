const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { loadInvestigationForUser } = require('../lib/access')
const { toDate } = require('../lib/http')

const author = { select: { id: true, firstName: true, lastName: true, role: true } }
const scope = { select: { id: true, assignedInvestigatorId: true, status: true } }

async function listProgress(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id, scope)
  const notes = await prisma.progressNote.findMany({
    where: { investigationId: investigation.id },
    include: { author },
    orderBy: { notedAt: 'desc' },
  })
  res.json({ success: true, data: { notes } })
}

async function addProgress(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id, scope)
  const category = ['PROGRESS', 'OBSERVATION', 'FINDING', 'ACTIVITY'].includes(req.body.category)
    ? req.body.category
    : 'PROGRESS'
  const note = await prisma.progressNote.create({
    data: {
      investigationId: investigation.id,
      authorId: req.user.id,
      content: req.body.content,
      category,
      notedAt: toDate(req.body.notedAt) || new Date(),
    },
    include: { author },
  })
  await writeAudit({
    userId: req.user.id,
    action: 'PROGRESS_NOTE_ADDED',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: { noteId: note.id, category },
  })
  res.status(201).json({ success: true, data: { note } })
}

module.exports = { listProgress, addProgress }
