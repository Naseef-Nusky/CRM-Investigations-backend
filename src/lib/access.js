const prisma = require('./prisma')
const { httpError } = require('./http')
const { STAFF_ROLES } = require('../middleware/auth')

function isStaff(user) {
  return STAFF_ROLES.includes(user.role)
}

function isInvestigator(user) {
  return user.role === 'INVESTIGATOR'
}

function investigationLookup(param, organizationId) {
  const key = String(param || '').trim()
  if (!key) return { id: '__invalid__', organizationId }
  // Proper case ID format: INV-2026-0001 (also accept lowercase)
  if (/^INV-\d{4}-\d+$/i.test(key)) {
    return { reference: key.toUpperCase(), organizationId }
  }
  return { id: key, organizationId }
}

// Load an investigation by cuid OR case reference (INV-YYYY-NNNN).
// Investigators are scoped to their own assigned cases only.
async function loadInvestigationForUser(req, param, options = {}) {
  const where = investigationLookup(param, req.user.organizationId)
  const investigation = await prisma.investigation.findFirst({
    where,
    ...options,
  })
  if (!investigation) throw httpError(404, 'Investigation not found')
  if (isInvestigator(req.user)) {
    const assigned =
      investigation.assignedInvestigatorId !== undefined
        ? investigation.assignedInvestigatorId
        : (
            await prisma.investigation.findUnique({
              where: { id: investigation.id },
              select: { assignedInvestigatorId: true },
            })
          )?.assignedInvestigatorId
    if (assigned !== req.user.id) {
      throw httpError(403, 'You can only access cases assigned to you')
    }
  }
  return investigation
}

module.exports = { isStaff, isInvestigator, loadInvestigationForUser, investigationLookup }
