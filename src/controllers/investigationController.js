const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { nextInvestigationReference } = require('../lib/caseRef')
const { createDefaultChecklist, getChecklistReadiness } = require('../lib/checklist')
const { canTransition, TRANSITIONS, PRE_ALLOCATION } = require('../lib/caseStatus')
const { isInvestigator, loadInvestigationForUser } = require('../lib/access')
const { httpError, parsePagination, paginationMeta, toDate } = require('../lib/http')
const {
  notifyInvestigatorAssigned,
  notifyFurtherInstructions,
} = require('../lib/notifications')

const listInclude = {
  client: { select: { id: true, fullName: true } },
  service: { select: { id: true, name: true } },
  assignedInvestigator: { select: { id: true, firstName: true, lastName: true } },
}

const userSelect = { id: true, firstName: true, lastName: true }

async function addSystemNote(investigationId, authorId, content) {
  return prisma.progressNote.create({ data: { investigationId, authorId, content } })
}

async function listInvestigations(req, res) {
  const pg = parsePagination(req.query)
  const where = {}
  if (req.query.status) where.status = req.query.status
  if (req.query.clientId) where.clientId = req.query.clientId
  if (req.query.investigatorId) where.assignedInvestigatorId = req.query.investigatorId
  if (req.query.q) {
    const q = req.query.q.trim()
    where.OR = [
      { reference: { contains: q } },
      { instructions: { contains: q } },
      { client: { fullName: { contains: q } } },
      { service: { name: { contains: q } } },
    ]
  }
  // Investigators only ever see their own assigned cases.
  if (isInvestigator(req.user)) where.assignedInvestigatorId = req.user.id

  const [total, investigations] = await Promise.all([
    prisma.investigation.count({ where }),
    prisma.investigation.findMany({
      where,
      include: listInclude,
      orderBy: { updatedAt: 'desc' },
      skip: pg.skip,
      take: pg.take,
    }),
  ])
  const data = isInvestigator(req.user)
    ? investigations.map(({ quotedPrice, agreedPrice, managementNotes, ...rest }) => rest)
    : investigations
  res.json({
    success: true,
    data: { investigations: data, pagination: paginationMeta(pg, total) },
  })
}

async function getInvestigation(req, res) {
  const investigator = isInvestigator(req.user)
  const scoped = await loadInvestigationForUser(req, req.params.id, {
    select: { id: true, assignedInvestigatorId: true },
  })

  const investigation = await prisma.investigation.findUnique({
    where: { id: scoped.id },
    include: {
      client: investigator
        ? { select: { id: true, reference: true, fullName: true, addressLine1: true, addressLine2: true, city: true, postcode: true, country: true } }
        : true,
      service: true,
      assignedInvestigator: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
      checklist: { orderBy: { createdAt: 'asc' } },
      payments: investigator ? false : { orderBy: { receivedAt: 'desc' } },
      invoices: investigator ? false : { orderBy: { createdAt: 'desc' } },
      documents: { orderBy: { createdAt: 'desc' } },
      evidence: { orderBy: { createdAt: 'desc' } },
      reports: { orderBy: { version: 'desc' } },
      progressNotes: { orderBy: { notedAt: 'desc' }, include: { author: { select: userSelect } } },
      callLogs: investigator
        ? false
        : { orderBy: { contactedAt: 'desc' }, include: { handler: { select: userSelect } } },
    },
  })

  const readiness = await getChecklistReadiness(investigation.id)
  if (investigator) {
    delete investigation.quotedPrice
    delete investigation.agreedPrice
    delete investigation.managementNotes
  }
  res.json({
    success: true,
    data: {
      investigation,
      readiness: {
        checklistComplete: readiness.checklistComplete,
        outstandingItems: readiness.outstanding.map((i) => i.label),
        allocationException: readiness.allocationException,
      },
    },
  })
}

async function createInvestigation(req, res) {
  const client = await prisma.client.findUnique({ where: { id: req.body.clientId } })
  if (!client) throw httpError(400, 'Client not found')

  let service = null
  if (req.body.serviceId) {
    service = await prisma.service.findUnique({ where: { id: req.body.serviceId } })
    if (!service) throw httpError(400, 'Service not found')
  }

  let investigation
  for (let attempt = 0; attempt < 5 && !investigation; attempt += 1) {
    try {
      investigation = await prisma.investigation.create({
        data: {
          reference: await nextInvestigationReference(req.user.organizationId),
          clientId: req.body.clientId,
          serviceId: req.body.serviceId || null,
          status: req.body.status || 'NEW_ENQUIRY',
          quotedPrice: req.body.quotedPrice ?? service?.standardPrice ?? null,
          agreedPrice: req.body.agreedPrice ?? null,
          instructions: req.body.instructions || null,
          managementNotes: req.body.managementNotes || null,
          expectedCompletionDate: toDate(req.body.expectedCompletionDate) || null,
        },
      })
    } catch (err) {
      if (err.code !== 'P2002' || attempt === 4) throw err
    }
  }

  await createDefaultChecklist(investigation.id)
  const full = await prisma.investigation.findUnique({
    where: { id: investigation.id },
    include: { ...listInclude, checklist: { orderBy: { createdAt: 'asc' } } },
  })

  await writeAudit({
    userId: req.user.id,
    action: 'INVESTIGATION_CREATED',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: { reference: investigation.reference, status: investigation.status },
  })
  res.status(201).json({ success: true, data: { investigation: full } })
}

async function updateInvestigation(req, res) {
  const existing = await loadInvestigationForUser(req, req.params.id)
  if (!existing) throw httpError(404, 'Investigation not found')
  if (req.body.serviceId) {
    const service = await prisma.service.findUnique({ where: { id: req.body.serviceId } })
    if (!service) throw httpError(400, 'Service not found')
  }
  const data = { ...req.body }
  if (req.body.expectedCompletionDate !== undefined) {
    data.expectedCompletionDate = toDate(req.body.expectedCompletionDate)
  }
  const instructionsChanged =
    req.body.instructions !== undefined && req.body.instructions !== existing.instructions
  if (instructionsChanged) {
    data.instructionsUpdatedAt = new Date()
    data.instructionsAcknowledgedAt = null
  }
  const investigation = await prisma.investigation.update({
    where: { id: existing.id },
    data,
    include: listInclude,
  })
  if (instructionsChanged && investigation.assignedInvestigatorId) {
    await notifyFurtherInstructions({
      investigatorId: investigation.assignedInvestigatorId,
      investigation,
    })
  }
  await writeAudit({
    userId: req.user.id,
    action: 'INVESTIGATION_UPDATED',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: { fields: Object.keys(req.body), instructionsChanged },
  })
  res.json({ success: true, data: { investigation } })
}

// Shared by PATCH /status (target READY_FOR_ALLOCATION) and POST /ready.
async function moveToReadyForAllocation(req, investigation, exceptionReason) {
  const readiness = await getChecklistReadiness(investigation.id)
  const data = { status: 'READY_FOR_ALLOCATION' }
  let usedException = false

  if (!readiness.checklistComplete) {
    const reason = exceptionReason || readiness.allocationException
    if (!reason) {
      const err = httpError(409, 'Mandatory checklist items are outstanding. Complete them or supply an allocationException reason.')
      err.details = { outstanding: readiness.outstanding.map((i) => i.label) }
      throw err
    }
    data.allocationException = reason
    usedException = true
  }

  const updated = await prisma.investigation.update({ where: { id: investigation.id }, data })
  await writeAudit({
    userId: req.user.id,
    action: usedException ? 'CASE_READY_WITH_EXCEPTION' : 'CASE_READY_FOR_ALLOCATION',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: {
      from: investigation.status,
      exception: usedException ? data.allocationException : undefined,
      outstanding: usedException ? readiness.outstanding.map((i) => i.label) : undefined,
    },
  })
  return updated
}

async function updateStatus(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id)
  const { status: to, note, force } = req.body
  const from = investigation.status

  if (to === 'ASSIGNED') {
    throw httpError(400, 'Use the allocate endpoint to assign an investigator')
  }
  const forced = force === true && req.user.role === 'SUPER_ADMIN'
  if (!forced && !canTransition(from, to, req.user.role)) {
    const err = httpError(
      409,
      `Cannot move case from ${from} to ${to}`
    )
    if (!isInvestigator(req.user)) err.details = { allowed: TRANSITIONS[from] }
    throw err
  }

  let updated
  if (to === 'READY_FOR_ALLOCATION' && !forced) {
    updated = await moveToReadyForAllocation(req, investigation, undefined)
  } else {
    const data = { status: to }
    if (to === 'COMPLETED') data.completionDate = new Date()
    if (to === 'IN_PROGRESS' && !investigation.startDate) data.startDate = new Date()
    updated = await prisma.investigation.update({ where: { id: investigation.id }, data })
    await writeAudit({
      userId: req.user.id,
      action: 'CASE_STATUS_CHANGED',
      entityType: 'Investigation',
      entityId: investigation.id,
      req,
      metadata: { from, to, forced: forced || undefined },
    })
  }

  if (note) {
    await addSystemNote(investigation.id, req.user.id, `Status changed ${from} → ${to}: ${note}`)
  }
  res.json({ success: true, data: { investigation: updated } })
}

async function markReady(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id)
  if (!canTransition(investigation.status, 'READY_FOR_ALLOCATION', req.user.role)) {
    throw httpError(409, `Case in status ${investigation.status} cannot be marked ready for allocation`)
  }
  const readiness = await getChecklistReadiness(investigation.id)
  const exception = req.body?.allocationException
  if (!readiness.checklistComplete && exception) {
    // Only management/super-admin may authorise allocation exceptions.
    if (!['SUPER_ADMIN', 'MANAGEMENT'].includes(req.user.role)) {
      throw httpError(403, 'Only management can authorise a readiness exception')
    }
  }
  const updated = await moveToReadyForAllocation(req, investigation, exception)
  res.json({ success: true, data: { investigation: updated } })
}

async function assertAssignableInvestigator(investigatorId) {
  const user = await prisma.user.findUnique({
    where: { id: investigatorId },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      role: true,
      isActive: true,
    },
  })
  if (!user || user.role !== 'INVESTIGATOR' || !user.isActive) {
    throw httpError(400, 'Investigator not found or inactive')
  }
  return user
}

async function allocateInvestigator(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id)
  if (investigation.assignedInvestigatorId || !['READY_FOR_ALLOCATION', ...PRE_ALLOCATION].includes(investigation.status)) {
    throw httpError(409, 'Case is already allocated or not in an allocatable state. Use reassign instead.')
  }
  const investigator = await assertAssignableInvestigator(req.body.investigatorId)

  // Case must be ready (checklist complete or exception) before allocation.
  const readiness = await getChecklistReadiness(investigation.id)
  const exception = req.body.allocationException || readiness.allocationException
  if (investigation.status !== 'READY_FOR_ALLOCATION' && !readiness.checklistComplete && !exception) {
    const err = httpError(409, 'Case is not ready for allocation: checklist outstanding and no allocationException provided')
    err.details = { outstanding: readiness.outstanding.map((i) => i.label) }
    throw err
  }

  const now = new Date()
  const data = {
    assignedInvestigatorId: investigator.id,
    status: 'ASSIGNED',
    startDate: now,
    assignedAt: now,
  }
  if (investigation.instructions) {
    data.instructionsUpdatedAt = now
    data.instructionsAcknowledgedAt = null
  }
  if (exception && !readiness.checklistComplete) data.allocationException = exception
  if (req.body.expectedCompletionDate !== undefined) {
    data.expectedCompletionDate = toDate(req.body.expectedCompletionDate)
  }

  const updated = await prisma.investigation.update({
    where: { id: investigation.id },
    data,
    include: listInclude,
  })
  await addSystemNote(
    investigation.id,
    req.user.id,
    `Allocated to ${investigator.firstName} ${investigator.lastName}${req.body.notes ? `: ${req.body.notes}` : ''}`
  )
  await notifyInvestigatorAssigned({
    investigator,
    investigation: updated,
    reqUserId: req.user.id,
  })
  await writeAudit({
    userId: req.user.id,
    action: 'INVESTIGATOR_ALLOCATED',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: {
      investigatorId: investigator.id,
      from: investigation.status,
      allocationException: data.allocationException,
    },
  })
  res.json({ success: true, data: { investigation: updated } })
}

async function reassignInvestigator(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id, {
    include: { assignedInvestigator: { select: userSelect } },
  })
  if (!investigation.assignedInvestigatorId) {
    throw httpError(409, 'Case has no investigator assigned. Use allocate instead.')
  }
  if (!['ASSIGNED', 'IN_PROGRESS', 'AWAITING_REPORT', 'MANAGEMENT_REVIEW', 'AMENDMENTS_REQUIRED'].includes(investigation.status)) {
    throw httpError(409, `Cannot reassign a case in status ${investigation.status}`)
  }
  if (investigation.assignedInvestigatorId === req.body.investigatorId) {
    throw httpError(400, 'Case is already assigned to this investigator')
  }
  const investigator = await assertAssignableInvestigator(req.body.investigatorId)

  const now = new Date()
  const updated = await prisma.investigation.update({
    where: { id: investigation.id },
    data: {
      assignedInvestigatorId: investigator.id,
      assignedAt: now,
      ...(investigation.instructions
        ? { instructionsUpdatedAt: now, instructionsAcknowledgedAt: null }
        : {}),
    },
    include: listInclude,
  })
  const prev = investigation.assignedInvestigator
  await addSystemNote(
    investigation.id,
    req.user.id,
    `Reassigned from ${prev.firstName} ${prev.lastName} to ${investigator.firstName} ${investigator.lastName}. Reason: ${req.body.reason}`
  )
  await notifyInvestigatorAssigned({
    investigator,
    investigation: updated,
    reqUserId: req.user.id,
  })
  await writeAudit({
    userId: req.user.id,
    action: 'INVESTIGATOR_REASSIGNED',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: {
      from: investigation.assignedInvestigatorId,
      to: investigator.id,
      reason: req.body.reason,
    },
  })
  res.json({ success: true, data: { investigation: updated } })
}

async function acknowledgeInstructions(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id)
  if (!isInvestigator(req.user) && !['SUPER_ADMIN', 'MANAGEMENT'].includes(req.user.role)) {
    throw httpError(403, 'Only the assigned investigator can acknowledge instructions')
  }
  const updated = await prisma.investigation.update({
    where: { id: investigation.id },
    data: { instructionsAcknowledgedAt: new Date() },
    include: listInclude,
  })
  await writeAudit({
    userId: req.user.id,
    action: 'INSTRUCTIONS_ACKNOWLEDGED',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
  })
  res.json({ success: true, data: { investigation: updated } })
}

async function deleteInvestigation(req, res) {
  const existing = await loadInvestigationForUser(req, req.params.id)
  if (!existing) throw httpError(404, 'Investigation not found')

  await prisma.investigation.delete({ where: { id: existing.id } })

  await writeAudit({
    userId: req.user.id,
    action: 'INVESTIGATION_DELETED',
    entityType: 'Investigation',
    entityId: existing.id,
    req,
    metadata: { reference: existing.reference, status: existing.status, clientId: existing.clientId },
  })

  res.json({ success: true, message: 'Case deleted' })
}

module.exports = {
  listInvestigations,
  getInvestigation,
  createInvestigation,
  updateInvestigation,
  deleteInvestigation,
  updateStatus,
  markReady,
  allocateInvestigator,
  reassignInvestigator,
  acknowledgeInstructions,
}
