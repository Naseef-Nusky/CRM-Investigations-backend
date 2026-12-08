const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { generateReportPdf } = require('../lib/pdf')
const { recordEmail } = require('../lib/email')
const { isInvestigator } = require('../lib/access')
const { canTransition } = require('../lib/caseStatus')
const { httpError, parsePagination, paginationMeta, sendStoredFile } = require('../lib/http')

const OPEN_STATUSES = ['DRAFT', 'SUBMITTED', 'AMENDMENTS_REQUIRED']
const REPORTABLE_CASE_STATUSES = ['ASSIGNED', 'IN_PROGRESS', 'AWAITING_REPORT', 'AMENDMENTS_REQUIRED']

const include = {
  investigation: {
    select: {
      id: true,
      reference: true,
      status: true,
      assignedInvestigatorId: true,
      client: { select: { id: true, fullName: true } },
    },
  },
}

async function loadReport(req, id) {
  const report = await prisma.report.findUnique({ where: { id }, include })
  if (!report) throw httpError(404, 'Report not found')
  if (isInvestigator(req.user) && report.investigation.assignedInvestigatorId !== req.user.id) {
    throw httpError(403, 'You can only access reports for cases assigned to you')
  }
  return report
}

async function setCaseStatus(req, investigationId, from, to, reason) {
  if (from === to) return
  await prisma.investigation.update({
    where: { id: investigationId },
    data: {
      status: to,
      ...(to === 'COMPLETED' ? { completionDate: new Date() } : {}),
    },
  })
  await writeAudit({
    userId: req.user?.id,
    action: 'CASE_STATUS_CHANGED',
    entityType: 'Investigation',
    entityId: investigationId,
    req,
    metadata: { from, to, reason },
  })
}

async function listReports(req, res) {
  const pg = parsePagination(req.query)
  const where = {}
  if (req.query.investigationId) where.investigationId = req.query.investigationId
  if (req.query.status) where.status = req.query.status
  if (isInvestigator(req.user)) where.investigation = { assignedInvestigatorId: req.user.id }

  const [total, reports] = await Promise.all([
    prisma.report.count({ where }),
    prisma.report.findMany({
      where,
      include,
      orderBy: { updatedAt: 'desc' },
      skip: pg.skip,
      take: pg.take,
    }),
  ])
  res.json({ success: true, data: { reports, pagination: paginationMeta(pg, total) } })
}

async function getReport(req, res) {
  const report = await loadReport(req, req.params.id)
  res.json({ success: true, data: { report } })
}

async function createReport(req, res) {
  const investigation = await prisma.investigation.findUnique({
    where: { id: req.body.investigationId },
  })
  if (!investigation) throw httpError(404, 'Investigation not found')
  if (isInvestigator(req.user) && investigation.assignedInvestigatorId !== req.user.id) {
    throw httpError(403, 'You can only create reports for cases assigned to you')
  }
  if (!REPORTABLE_CASE_STATUSES.includes(investigation.status)) {
    throw httpError(409, `Cannot create a report while the case is ${investigation.status}`)
  }

  const reports = await prisma.report.findMany({
    where: { investigationId: investigation.id },
    select: { status: true, version: true },
  })
  if (reports.some((r) => OPEN_STATUSES.includes(r.status))) {
    throw httpError(409, 'An open report already exists for this case. Update it instead.')
  }
  const version = reports.reduce((m, r) => Math.max(m, r.version), 0) + 1

  const report = await prisma.report.create({
    data: {
      investigationId: investigation.id,
      content: req.body.content || null,
      version,
      status: 'DRAFT',
    },
    include,
  })
  await writeAudit({
    userId: req.user.id,
    action: 'REPORT_CREATED',
    entityType: 'Report',
    entityId: report.id,
    req,
    metadata: { investigationId: investigation.id, version },
  })
  res.status(201).json({ success: true, data: { report } })
}

async function updateReport(req, res) {
  const existing = await loadReport(req, req.params.id)
  if (!['DRAFT', 'AMENDMENTS_REQUIRED'].includes(existing.status)) {
    throw httpError(409, `Report cannot be edited while ${existing.status}`)
  }
  const report = await prisma.report.update({
    where: { id: existing.id },
    data: { content: req.body.content },
    include,
  })
  await writeAudit({
    userId: req.user.id,
    action: 'REPORT_UPDATED',
    entityType: 'Report',
    entityId: report.id,
    req,
    metadata: { version: report.version },
  })
  res.json({ success: true, data: { report } })
}

async function submitReport(req, res) {
  const existing = await loadReport(req, req.params.id)
  if (!['DRAFT', 'AMENDMENTS_REQUIRED'].includes(existing.status)) {
    throw httpError(409, `Report cannot be submitted while ${existing.status}`)
  }
  if (!existing.content || !existing.content.trim()) {
    throw httpError(400, 'Report content is required before submitting')
  }

  const resubmission = existing.status === 'AMENDMENTS_REQUIRED'
  const report = await prisma.report.update({
    where: { id: existing.id },
    data: {
      status: 'SUBMITTED',
      submittedAt: new Date(),
      version: resubmission ? existing.version + 1 : existing.version,
      pdfPath: null,
    },
    include,
  })

  const caseStatus = existing.investigation.status
  if (REPORTABLE_CASE_STATUSES.includes(caseStatus)) {
    await setCaseStatus(req, existing.investigationId, caseStatus, 'MANAGEMENT_REVIEW', 'Report submitted')
  }
  await writeAudit({
    userId: req.user.id,
    action: resubmission ? 'REPORT_RESUBMITTED' : 'REPORT_SUBMITTED',
    entityType: 'Report',
    entityId: report.id,
    req,
    metadata: { version: report.version },
  })
  res.json({ success: true, data: { report } })
}

async function requireInReview(req) {
  const existing = await loadReport(req, req.params.id)
  if (existing.status !== 'SUBMITTED') {
    throw httpError(409, `Only submitted reports can be reviewed (currently ${existing.status})`)
  }
  return existing
}

async function approveReport(req, res) {
  const existing = await requireInReview(req)
  const full = await prisma.investigation.findUnique({
    where: { id: existing.investigationId },
    include: {
      client: true,
      service: true,
      assignedInvestigator: { select: { firstName: true, lastName: true } },
    },
  })

  const approvedAt = new Date()
  const pdfPath = await generateReportPdf({
    report: { ...existing, approvedAt },
    investigation: full,
    client: full.client,
  })
  const report = await prisma.report.update({
    where: { id: existing.id },
    data: {
      status: 'APPROVED',
      approvedAt,
      pdfPath,
      managementComments: req.body?.comments || existing.managementComments,
    },
    include,
  })
  await setCaseStatus(req, existing.investigationId, existing.investigation.status, 'REPORT_APPROVED', 'Report approved')
  await writeAudit({
    userId: req.user.id,
    action: 'REPORT_APPROVED',
    entityType: 'Report',
    entityId: report.id,
    req,
    metadata: { version: report.version },
  })
  res.json({ success: true, data: { report } })
}

async function sendBack(req, res, action) {
  const existing = await requireInReview(req)
  const report = await prisma.report.update({
    where: { id: existing.id },
    data: { status: 'AMENDMENTS_REQUIRED', managementComments: req.body.comments },
    include,
  })
  await setCaseStatus(req, existing.investigationId, existing.investigation.status, 'AMENDMENTS_REQUIRED', action)
  await writeAudit({
    userId: req.user.id,
    action,
    entityType: 'Report',
    entityId: report.id,
    req,
    metadata: { version: report.version, comments: req.body.comments },
  })
  res.json({ success: true, data: { report } })
}

// Rejected reports go back to the investigator the same way as amendment requests.
const rejectReport = (req, res) => sendBack(req, res, 'REPORT_REJECTED')
const requestAmendments = (req, res) => sendBack(req, res, 'REPORT_AMENDMENTS_REQUESTED')

// Records delivery of the approved report to the client: report SENT, case REPORT_SENT.
async function markSent(req, res) {
  const existing = await loadReport(req, req.params.id)
  if (existing.status !== 'APPROVED') {
    throw httpError(409, `Only approved reports can be marked as sent (currently ${existing.status})`)
  }
  const inv = await prisma.investigation.findUnique({
    where: { id: existing.investigationId },
    include: { client: true },
  })

  const report = await prisma.report.update({
    where: { id: existing.id },
    data: { status: 'SENT', sentAt: new Date() },
    include,
  })
  await setCaseStatus(req, existing.investigationId, existing.investigation.status, 'REPORT_SENT', 'Report sent to client')

  const recipient = req.body?.recipient || inv.client.email
  await recordEmail({
    direction: 'OUTBOUND',
    subject: `Investigation report - ${inv.reference}`,
    body: req.body?.notes || `Final report v${report.version} issued for case ${inv.reference}.`,
    recipient,
    clientId: inv.clientId,
    investigationId: inv.id,
    templateKey: 'final_report',
  })
  await writeAudit({
    userId: req.user.id,
    action: 'REPORT_SENT',
    entityType: 'Report',
    entityId: report.id,
    req,
    metadata: { version: report.version, recipient },
  })
  res.json({ success: true, data: { report } })
}

// Helper endpoint: close the case once the sent report has been delivered.
async function completeCase(req, res) {
  const existing = await loadReport(req, req.params.id)
  if (existing.status !== 'SENT') {
    throw httpError(409, 'Report must be sent before the case can be completed')
  }
  if (!canTransition(existing.investigation.status, 'COMPLETED', req.user.role)) {
    throw httpError(409, `Case in status ${existing.investigation.status} cannot be completed`)
  }
  await setCaseStatus(req, existing.investigationId, existing.investigation.status, 'COMPLETED', 'Report delivered')
  const investigation = await prisma.investigation.findUnique({ where: { id: existing.investigationId } })
  res.json({ success: true, data: { investigation } })
}

async function downloadReport(req, res) {
  const report = await loadReport(req, req.params.id)
  if (!report.pdfPath) throw httpError(404, 'No PDF has been generated for this report yet')
  await writeAudit({
    userId: req.user.id,
    action: 'REPORT_DOWNLOADED',
    entityType: 'Report',
    entityId: report.id,
    req,
  })
  return sendStoredFile(res, report.pdfPath, `${report.investigation.reference}-v${report.version}.pdf`, {
    inline: String(req.query.inline || '') === '1',
  })
}

module.exports = {
  listReports,
  getReport,
  createReport,
  updateReport,
  submitReport,
  approveReport,
  rejectReport,
  requestAmendments,
  markSent,
  completeCase,
  downloadReport,
}
