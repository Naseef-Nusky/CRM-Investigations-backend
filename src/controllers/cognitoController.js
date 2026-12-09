const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { recordEmail } = require('../lib/email')
const { markChecklistByCategory } = require('../lib/checklist')
const {
  UPLOADS_ROOT,
  httpError,
  ensureDir,
  safeFileName,
  toRelativeUploadPath,
} = require('../lib/http')

// ---- Config CRUD ----

async function listConfigs(req, res) {
  const where = {}
  if (req.query.serviceId) where.serviceId = req.query.serviceId
  const configs = await prisma.cognitoFormConfig.findMany({ where, orderBy: { name: 'asc' } })
  res.json({ success: true, data: { configs } })
}

async function createConfig(req, res) {
  if (req.body.serviceId) {
    const service = await prisma.service.findUnique({ where: { id: req.body.serviceId } })
    if (!service) throw httpError(400, 'Service not found')
  }
  const config = await prisma.cognitoFormConfig.create({ data: req.body })
  await writeAudit({
    userId: req.user.id,
    action: 'COGNITO_CONFIG_CREATED',
    entityType: 'CognitoFormConfig',
    entityId: config.id,
    req,
    metadata: { formKey: config.formKey },
  })
  res.status(201).json({ success: true, data: { config } })
}

async function updateConfig(req, res) {
  const existing = await prisma.cognitoFormConfig.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Form config not found')
  const config = await prisma.cognitoFormConfig.update({ where: { id: existing.id }, data: req.body })
  await writeAudit({
    userId: req.user.id,
    action: 'COGNITO_CONFIG_UPDATED',
    entityType: 'CognitoFormConfig',
    entityId: config.id,
    req,
    metadata: { fields: Object.keys(req.body) },
  })
  res.json({ success: true, data: { config } })
}

async function deleteConfig(req, res) {
  const existing = await prisma.cognitoFormConfig.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Form config not found')
  await prisma.cognitoFormConfig.delete({ where: { id: existing.id } })
  await writeAudit({
    userId: req.user.id,
    action: 'COGNITO_CONFIG_DELETED',
    entityType: 'CognitoFormConfig',
    entityId: existing.id,
    req,
    metadata: { formKey: existing.formKey },
  })
  res.json({ success: true, message: 'Form config deleted' })
}

// Forms for a service: those linked to it plus generic forms (no service) - active only.
async function formsForService(serviceId, includeInactive = false) {
  return prisma.cognitoFormConfig.findMany({
    where: {
      ...(includeInactive ? {} : { isActive: true }),
      ...(serviceId ? { OR: [{ serviceId }, { serviceId: null }] } : {}),
    },
    orderBy: { name: 'asc' },
  })
}

async function listForms(req, res) {
  const forms = await formsForService(req.query.serviceId, req.query.all === 'true')
  res.json({ success: true, data: { forms } })
}

function buildFormUrl(formUrl, reference, organizationId) {
  try {
    const url = new URL(formUrl)
    url.searchParams.set('investigationReference', reference)
    url.searchParams.set('organizationId', organizationId)
    // Cognito Forms entry pre-fill so the reference is carried back in the webhook payload.
    url.searchParams.set(
      'entry',
      JSON.stringify({ investigationReference: reference, organizationId })
    )
    return url.toString()
  } catch {
    return formUrl
  }
}

async function sendForms(req, res) {
  const investigation = await prisma.investigation.findFirst({
    where: { id: req.body.investigationId },
    include: { client: true, service: true },
  })
  if (!investigation) throw httpError(400, 'Investigation not found')

  let forms = await formsForService(investigation.serviceId)
  if (req.body.formKeys?.length) {
    forms = forms.filter((f) => req.body.formKeys.includes(f.formKey))
    if (forms.length === 0) throw httpError(400, 'None of the requested forms are available for this case')
  }
  if (forms.length === 0) throw httpError(409, 'No active forms configured for this service')

  const recipient = req.body.recipient || investigation.client.email
  const links = forms.map((f) =>
    `- ${f.name}: ${buildFormUrl(f.formUrl, investigation.reference, investigation.organizationId)}`
  )
  const body = [
    `Dear ${investigation.client.fullName},`,
    '',
    `Please complete the following form(s) for case reference ${investigation.reference}:`,
    '',
    ...links,
    '',
    req.body.message || 'Please quote your case reference in all correspondence.',
    '',
    'Kind regards,',
    'Bespoke Investigation Services',
  ].join('\n')

  const { log, delivered } = await recordEmail({
    direction: 'OUTBOUND',
    subject: `Forms to complete - ${investigation.reference}`,
    body,
    recipient,
    clientId: investigation.clientId,
    investigationId: investigation.id,
    templateKey: 'request_docs',
  })
  await writeAudit({
    userId: req.user.id,
    action: 'COGNITO_FORMS_SENT',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: { formKeys: forms.map((f) => f.formKey), recipient, emailLogId: log.id, delivered },
  })
  res.status(201).json({
    success: true,
    data: { email: log, delivered, forms: forms.map((f) => ({ formKey: f.formKey, name: f.name })) },
  })
}

// ---- Webhook ----

function secretMatches(provided) {
  const expected = process.env.COGNITO_WEBHOOK_SECRET
  const requireSecret = process.env.NODE_ENV === 'production' || process.env.COGNITO_REQUIRE_SECRET === '1'
  if (!expected) {
    // In production the webhook secret must be configured.
    return !requireSecret
  }
  if (!provided) return false
  const a = Buffer.from(String(provided))
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

function pick(...values) {
  for (const v of values) {
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim()
  }
  return null
}

function inferCategory(formKey, formName) {
  const text = `${formKey || ''} ${formName || ''}`.toLowerCase()
  if (text.includes('instruction')) return 'instruction_form'
  if (text.includes('confiden')) return 'confidentiality'
  if (text.includes('questionnaire')) return 'questionnaire'
  if (/\bid\b|identity|passport|verification/.test(text)) return 'id'
  return 'other'
}

async function webhook(req, res) {
  if (!secretMatches(req.headers['x-cognito-secret'])) {
    await writeAudit({ action: 'COGNITO_WEBHOOK_REJECTED', req, metadata: { reason: 'bad secret' } })
    throw httpError(401, 'Invalid webhook secret')
  }

  const payload = req.body || {}
  const entry = payload.Entry || payload.entry || {}
  const form = payload.Form || payload.form || {}

  const reference = pick(
    payload.investigationReference,
    entry.investigationReference,
    payload.InvestigationReference,
    entry.InvestigationReference
  )
  const formKey = pick(payload.formKey, form.InternalName, form.internalName, form.Name, form.name, entry.formKey)
  const organizationId = pick(
    payload.organizationId,
    entry.organizationId,
    payload.OrganizationId,
    entry.OrganizationId
  )
  const submissionId = pick(
    payload.externalSubmissionId,
    entry.externalSubmissionId,
    entry.Id,
    payload.Id,
    entry.Number,
    payload.EntryNumber
  )

  if (!reference) {
    await writeAudit({
      action: 'COGNITO_WEBHOOK_UNMATCHED',
      req,
      metadata: { reason: 'no investigationReference', formKey, submissionId },
    })
    return res.status(202).json({ success: true, matched: false, message: 'No investigation reference in payload' })
  }

  const prismaMod = require('../lib/prisma')
  const investigation = await prismaMod.basePrisma.investigation.findFirst({
    where: {
      reference,
      ...(organizationId ? { organizationId } : {}),
    },
  })
  if (!investigation) {
    await writeAudit({
      action: 'COGNITO_WEBHOOK_UNMATCHED',
      req,
      metadata: { reason: 'reference not found', reference, organizationId, formKey, submissionId },
    })
    return res.status(202).json({ success: true, matched: false, message: 'Investigation not found' })
  }

  return prismaMod.withTenant(investigation.organizationId, async () => {
  // Duplicate protection (Cognito retries webhooks).
  const externalId = submissionId ? `cognito:${formKey || 'form'}:${submissionId}` : null
  if (externalId) {
    const dup = await prisma.document.findFirst({ where: { externalId } })
    if (dup) {
      return res.json({ success: true, matched: true, duplicate: true, documentId: dup.id })
    }
  }

  const config = formKey ? await prisma.cognitoFormConfig.findFirst({ where: { formKey } }) : null
  const formName = config?.name || form.Name || form.name || formKey || 'Cognito form'
  const category = inferCategory(formKey, formName)

  const dir = path.join(UPLOADS_ROOT, 'documents')
  ensureDir(dir)
  const fileName = `cognito-${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safeFileName(
    submissionId || 'submission'
  )}.json`
  const abs = path.join(dir, fileName)
  fs.writeFileSync(abs, JSON.stringify(payload, null, 2))

  let document
  try {
    document = await prisma.document.create({
      data: {
        clientId: investigation.clientId,
        investigationId: investigation.id,
        title: `${formName} submission${submissionId ? ` #${submissionId}` : ''}`,
        category,
        filePath: toRelativeUploadPath(abs),
        mimeType: 'application/json',
        externalId,
      },
    })
  } catch (err) {
    fs.unlink(abs, () => {})
    if (err.code === 'P2002') {
      return res.json({ success: true, matched: true, duplicate: true })
    }
    throw err
  }

  const checklistItem = await markChecklistByCategory(investigation.id, category, 'RECEIVED')
  await writeAudit({
    action: 'COGNITO_SUBMISSION_RECEIVED',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: {
      reference,
      formKey,
      submissionId,
      documentId: document.id,
      category,
      checklistItemId: checklistItem?.id,
    },
  })

  // Notify office/management staff that paperwork arrived.
  try {
    const staff = await prismaMod.basePrisma.user.findMany({
      where: {
        organizationId: investigation.organizationId,
        isActive: true,
        role: { in: ['SUPER_ADMIN', 'MANAGEMENT', 'OFFICE_ADMIN'] },
      },
      select: { id: true },
    })
    await Promise.all(
      staff.map((u) =>
        prismaMod.basePrisma.notification.create({
          data: {
            userId: u.id,
            title: `Cognito form received · ${investigation.reference}`,
            body: `${formName} submitted for case ${investigation.reference}.`,
            type: 'COGNITO_SUBMISSION',
            investigationId: investigation.id,
          },
        })
      )
    )
  } catch (err) {
    console.error('Cognito staff notify failed:', err.message)
  }

  res.status(201).json({
    success: true,
    matched: true,
    duplicate: false,
    documentId: document.id,
    checklistUpdated: Boolean(checklistItem),
  })
  })
}

module.exports = {
  listConfigs,
  createConfig,
  updateConfig,
  deleteConfig,
  listForms,
  sendForms,
  webhook,
}
