const prisma = require('./prisma')

// category is used to auto-update the item when a document/form of that category arrives.
const DEFAULT_CHECKLIST = [
  { key: 'instruction_form', category: 'instruction_form', label: 'Instruction form received' },
  { key: 'confidentiality', category: 'confidentiality', label: 'Confidentiality agreement signed' },
  { key: 'questionnaire', category: 'questionnaire', label: 'Client questionnaire completed' },
  { key: 'id_received', category: 'id', label: 'ID received' },
  { key: 'id_checked', category: null, label: 'ID checked' },
  { key: 'payment_confirmed', category: 'payment', label: 'Payment confirmed' },
  { key: 'additional_docs', category: 'additional', label: 'Additional documents received' },
]

const COMPLETE_STATUSES = ['VERIFIED', 'NOT_APPLICABLE']

function normaliseCategory(category) {
  if (!category) return null
  return String(category).trim().toLowerCase().replace(/[\s-]+/g, '_')
}

async function createDefaultChecklist(investigationId) {
  const existing = await prisma.checklistItem.count({ where: { investigationId } })
  if (existing > 0) {
    return prisma.checklistItem.findMany({ where: { investigationId }, orderBy: { createdAt: 'asc' } })
  }
  await prisma.checklistItem.createMany({
    data: DEFAULT_CHECKLIST.map((item) => ({
      investigationId,
      label: item.label,
      isMandatory: true,
      status: 'OUTSTANDING',
    })),
  })
  return prisma.checklistItem.findMany({ where: { investigationId }, orderBy: { createdAt: 'asc' } })
}

async function getChecklistReadiness(investigationId) {
  const [items, investigation] = await Promise.all([
    prisma.checklistItem.findMany({ where: { investigationId, isMandatory: true } }),
    prisma.investigation.findUnique({
      where: { id: investigationId },
      select: { allocationException: true },
    }),
  ])
  const outstanding = items.filter((i) => !COMPLETE_STATUSES.includes(i.status))
  return {
    checklistComplete: items.length > 0 && outstanding.length === 0,
    outstanding,
    allocationException: investigation?.allocationException || null,
  }
}

// All mandatory items VERIFIED / NOT_APPLICABLE, or an allocation exception recorded.
async function isCaseReadyForAllocation(investigationId) {
  const r = await getChecklistReadiness(investigationId)
  return r.checklistComplete || Boolean(r.allocationException)
}

// Move an OUTSTANDING item (matched by category) to a new status (default RECEIVED).
// Never downgrades items that are already further along.
async function markChecklistByCategory(investigationId, category, status = 'RECEIVED') {
  const cat = normaliseCategory(category)
  const def = DEFAULT_CHECKLIST.find((d) => d.category === cat)
  if (!def) return null
  const item = await prisma.checklistItem.findFirst({
    where: { investigationId, label: def.label },
  })
  if (!item) return null
  const rank = { OUTSTANDING: 0, RECEIVED: 1, UNDER_REVIEW: 2, VERIFIED: 3, NOT_APPLICABLE: 3 }
  if (rank[item.status] >= rank[status]) return item
  return prisma.checklistItem.update({ where: { id: item.id }, data: { status } })
}

module.exports = {
  DEFAULT_CHECKLIST,
  COMPLETE_STATUSES,
  normaliseCategory,
  createDefaultChecklist,
  getChecklistReadiness,
  isCaseReadyForAllocation,
  markChecklistByCategory,
}
