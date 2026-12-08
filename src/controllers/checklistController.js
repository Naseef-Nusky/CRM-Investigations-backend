const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { getChecklistReadiness } = require('../lib/checklist')
const { loadInvestigationForUser } = require('../lib/access')
const { httpError } = require('../lib/http')

const scope = { select: { id: true, assignedInvestigatorId: true } }

function readinessPayload(r) {
  return {
    checklistComplete: r.checklistComplete,
    outstandingItems: r.outstanding.map((i) => i.label),
    allocationException: r.allocationException,
  }
}

async function listChecklist(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id, scope)
  const [items, readiness] = await Promise.all([
    prisma.checklistItem.findMany({
      where: { investigationId: investigation.id },
      orderBy: { createdAt: 'asc' },
    }),
    getChecklistReadiness(investigation.id),
  ])
  res.json({ success: true, data: { items, readiness: readinessPayload(readiness) } })
}

async function addChecklistItem(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id, scope)
  const item = await prisma.checklistItem.create({
    data: {
      investigationId: investigation.id,
      label: req.body.label,
      isMandatory: req.body.isMandatory ?? false,
    },
  })
  await writeAudit({
    userId: req.user.id,
    action: 'CHECKLIST_ITEM_ADDED',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: { itemId: item.id, label: item.label },
  })
  res.status(201).json({ success: true, data: { item } })
}

async function patchChecklistItem(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id, scope)
  const existing = await prisma.checklistItem.findFirst({
    where: { id: req.params.itemId, investigationId: investigation.id },
  })
  if (!existing) throw httpError(404, 'Checklist item not found')

  const item = await prisma.checklistItem.update({ where: { id: existing.id }, data: req.body })
  const readiness = await getChecklistReadiness(investigation.id)
  await writeAudit({
    userId: req.user.id,
    action: 'CHECKLIST_ITEM_UPDATED',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: { itemId: item.id, label: item.label, from: existing.status, to: item.status },
  })
  res.json({ success: true, data: { item, readiness: readinessPayload(readiness) } })
}

module.exports = { listChecklist, addChecklistItem, patchChecklistItem }
