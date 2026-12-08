const prisma = require('./prisma')
const { httpError } = require('./http')
const { STAFF_ROLES } = require('../middleware/auth')

function isStaff(user) {
  return STAFF_ROLES.includes(user.role)
}

function isInvestigator(user) {
  return user.role === 'INVESTIGATOR'
}

// Load an investigation and enforce investigator scoping (own assigned cases only).
async function loadInvestigationForUser(req, id, options = {}) {
  const investigation = await prisma.investigation.findFirst({
    where: { id, organizationId: req.user.organizationId },
    ...options,
  })
  if (!investigation) throw httpError(404, 'Investigation not found')
  if (isInvestigator(req.user)) {
    const assigned =
      investigation.assignedInvestigatorId !== undefined
        ? investigation.assignedInvestigatorId
        : (
            await prisma.investigation.findUnique({
              where: { id },
              select: { assignedInvestigatorId: true },
            })
          ).assignedInvestigatorId
    if (assigned !== req.user.id) {
      throw httpError(403, 'You can only access cases assigned to you')
    }
  }
  return investigation
}

module.exports = { isStaff, isInvestigator, loadInvestigationForUser }
