const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { buildVariables, recordEmail, renderString, renderTemplateByKey } = require('../lib/email')
const { httpError, parsePagination, paginationMeta, toDate } = require('../lib/http')

const include = {
  client: { select: { id: true, reference: true, fullName: true } },
  investigation: { select: { id: true, reference: true } },
}

async function listEmails(req, res) {
  const pg = parsePagination(req.query)
  const where = {}
  for (const key of ['clientId', 'investigationId', 'direction', 'templateKey']) {
    if (req.query[key]) where[key] = req.query[key]
  }
  const [total, emails] = await Promise.all([
    prisma.emailLog.count({ where }),
    prisma.emailLog.findMany({
      where,
      include,
      orderBy: { sentAt: 'desc' },
      skip: pg.skip,
      take: pg.take,
    }),
  ])
  res.json({ success: true, data: { emails, pagination: paginationMeta(pg, total) } })
}

async function getEmail(req, res) {
  const email = await prisma.emailLog.findUnique({ where: { id: req.params.id }, include })
  if (!email) throw httpError(404, 'Email not found')
  res.json({ success: true, data: { email } })
}

async function resolveContext(body) {
  const { vars, client, investigation } = await buildVariables({
    clientId: body.clientId,
    investigationId: body.investigationId,
    extra: body.variables,
  })
  if (body.clientId && !client) throw httpError(400, 'Client not found')
  if (body.investigationId && !investigation) throw httpError(400, 'Investigation not found')
  return { vars, client, investigation }
}

async function previewEmail(req, res) {
  const { vars } = await resolveContext(req.body)
  const rendered = await renderTemplateByKey(req.body.templateKey, vars)
  res.json({ success: true, data: { subject: rendered.subject, body: rendered.body } })
}

// Creates a manual email record. Real SMTP delivery only happens if configured (see lib/email.js).
async function createEmail(req, res) {
  const { vars, client, investigation } = await resolveContext(req.body)

  let subject = req.body.subject
  let body = req.body.body
  if (req.body.templateKey) {
    const rendered = await renderTemplateByKey(req.body.templateKey, vars)
    subject = subject || rendered.subject
    body = body !== undefined ? renderString(body, vars) : rendered.body
  }

  const { log, delivered } = await recordEmail({
    direction: req.body.direction || 'OUTBOUND',
    subject,
    body,
    recipient: req.body.recipient || client?.email,
    sender: req.body.sender,
    clientId: req.body.clientId || investigation?.clientId || null,
    investigationId: req.body.investigationId || null,
    templateKey: req.body.templateKey,
    sentAt: toDate(req.body.sentAt),
  })

  await writeAudit({
    userId: req.user.id,
    action: 'EMAIL_LOGGED',
    entityType: 'EmailLog',
    entityId: log.id,
    req,
    metadata: { templateKey: log.templateKey, recipient: log.recipient, delivered },
  })
  res.status(201).json({ success: true, data: { email: log, delivered } })
}

// ---- Templates ----

async function listTemplates(req, res) {
  const templates = await prisma.emailTemplate.findMany({ orderBy: { name: 'asc' } })
  res.json({ success: true, data: { templates } })
}

async function getTemplate(req, res) {
  const template = await prisma.emailTemplate.findUnique({ where: { id: req.params.id } })
  if (!template) throw httpError(404, 'Template not found')
  res.json({ success: true, data: { template } })
}

async function createTemplate(req, res) {
  const template = await prisma.emailTemplate.create({ data: req.body })
  await writeAudit({
    userId: req.user.id,
    action: 'EMAIL_TEMPLATE_CREATED',
    entityType: 'EmailTemplate',
    entityId: template.id,
    req,
    metadata: { key: template.key },
  })
  res.status(201).json({ success: true, data: { template } })
}

async function updateTemplate(req, res) {
  const existing = await prisma.emailTemplate.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Template not found')
  const template = await prisma.emailTemplate.update({ where: { id: existing.id }, data: req.body })
  await writeAudit({
    userId: req.user.id,
    action: 'EMAIL_TEMPLATE_UPDATED',
    entityType: 'EmailTemplate',
    entityId: template.id,
    req,
    metadata: { key: template.key, fields: Object.keys(req.body) },
  })
  res.json({ success: true, data: { template } })
}

async function deleteTemplate(req, res) {
  const existing = await prisma.emailTemplate.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Template not found')
  await prisma.emailTemplate.delete({ where: { id: existing.id } })
  await writeAudit({
    userId: req.user.id,
    action: 'EMAIL_TEMPLATE_DELETED',
    entityType: 'EmailTemplate',
    entityId: existing.id,
    req,
    metadata: { key: existing.key },
  })
  res.json({ success: true, message: 'Template deleted' })
}

module.exports = {
  listEmails,
  getEmail,
  previewEmail,
  createEmail,
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
}
