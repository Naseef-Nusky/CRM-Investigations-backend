const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { hashPassword, validatePasswordStrength } = require('../lib/password')
const { ACTIVE_CASE_STATUSES } = require('../lib/caseStatus')
const { httpError } = require('../lib/http')

const userSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  phone: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
  investigatorProfile: true,
}

async function activeCounts() {
  const rows = await prisma.investigation.groupBy({
    by: ['assignedInvestigatorId'],
    where: { assignedInvestigatorId: { not: null }, status: { in: ACTIVE_CASE_STATUSES } },
    _count: { _all: true },
  })
  return Object.fromEntries(rows.map((r) => [r.assignedInvestigatorId, r._count._all]))
}

async function listInvestigators(req, res) {
  const where = { role: 'INVESTIGATOR' }
  if (req.query.active !== undefined) where.isActive = req.query.active === 'true'
  const [users, counts] = await Promise.all([
    prisma.user.findMany({ where, select: userSelect, orderBy: { firstName: 'asc' } }),
    activeCounts(),
  ])
  const investigators = users.map((u) => ({ ...u, activeCases: counts[u.id] || 0 }))
  res.json({ success: true, data: { investigators } })
}

async function getInvestigator(req, res) {
  const user = await prisma.user.findFirst({
    where: { id: req.params.id, role: 'INVESTIGATOR' },
    select: userSelect,
  })
  if (!user) throw httpError(404, 'Investigator not found')
  const [activeCases, totalCases] = await Promise.all([
    prisma.investigation.count({
      where: { assignedInvestigatorId: user.id, status: { in: ACTIVE_CASE_STATUSES } },
    }),
    prisma.investigation.count({ where: { assignedInvestigatorId: user.id } }),
  ])
  res.json({ success: true, data: { investigator: { ...user, activeCases, totalCases } } })
}

async function createInvestigator(req, res) {
  const strengthError = validatePasswordStrength(req.body.password)
  if (strengthError) throw httpError(400, strengthError)

  const email = req.body.email.toLowerCase()
  if (await prisma.user.findUnique({ where: { email } })) {
    throw httpError(409, 'Email already registered')
  }

  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword(req.body.password),
      firstName: req.body.firstName,
      lastName: req.body.lastName,
      phone: req.body.phone || null,
      role: 'INVESTIGATOR',
      investigatorProfile: {
        create: {
          areasCovered: req.body.areasCovered || null,
          specialities: req.body.specialities || null,
          availability: req.body.availability || null,
          notes: req.body.notes || null,
        },
      },
    },
    select: userSelect,
  })
  await writeAudit({
    userId: req.user.id,
    action: 'USER_CREATED',
    entityType: 'User',
    entityId: user.id,
    req,
    metadata: { role: 'INVESTIGATOR', email },
  })
  res.status(201).json({ success: true, data: { investigator: { ...user, activeCases: 0 } } })
}

async function updateProfile(req, res) {
  // Investigators may only edit their own profile.
  if (req.user.role === 'INVESTIGATOR' && req.user.id !== req.params.id) {
    throw httpError(403, 'You can only update your own profile')
  }
  const user = await prisma.user.findFirst({ where: { id: req.params.id, role: 'INVESTIGATOR' } })
  if (!user) throw httpError(404, 'Investigator not found')

  const profile = await prisma.investigatorProfile.upsert({
    where: { userId: user.id },
    update: req.body,
    create: { userId: user.id, ...req.body },
  })
  await writeAudit({
    userId: req.user.id,
    action: 'INVESTIGATOR_PROFILE_UPDATED',
    entityType: 'User',
    entityId: user.id,
    req,
    metadata: { fields: Object.keys(req.body) },
  })
  res.json({ success: true, data: { profile } })
}

module.exports = { listInvestigators, getInvestigator, createInvestigator, updateProfile, activeCounts }
