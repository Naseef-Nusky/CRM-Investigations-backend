const { Resend } = require('resend')
const prisma = require('./prisma')
const basePrisma = prisma.basePrisma
const { httpError } = require('./http')
const { DEFAULT_BUSINESS } = require('./pdf')

// Replace {{variable}} tokens. Unknown variables are left blank.
function renderString(text, vars = {}) {
  return String(text || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) =>
    vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : ''
  )
}

async function loadTenantBusiness() {
  const organizationId = prisma.currentOrgId()
  if (!organizationId) return null
  return basePrisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      name: true,
      tradingName: true,
      email: true,
      phone: true,
      addressLine1: true,
      addressLine2: true,
      city: true,
      postcode: true,
      country: true,
    },
  })
}

function businessDisplayName(org) {
  return org?.tradingName || org?.name || DEFAULT_BUSINESS.name
}

function businessAddress(org) {
  if (!org) return DEFAULT_BUSINESS.address || ''
  return [org.addressLine1, org.addressLine2, org.city, org.postcode, org.country]
    .filter(Boolean)
    .join(', ')
}

async function buildVariables({ clientId, investigationId, extra = {} }) {
  const org = await loadTenantBusiness()
  const vars = {
    businessName: businessDisplayName(org),
    businessEmail: org?.email || DEFAULT_BUSINESS.email || '',
    businessPhone: org?.phone || DEFAULT_BUSINESS.phone || '',
    businessAddress: businessAddress(org),
    ...extra,
  }
  let client = null
  let investigation = null
  if (investigationId) {
    investigation = await prisma.investigation.findUnique({
      where: { id: investigationId },
      include: {
        client: true,
        service: true,
        assignedInvestigator: { select: { firstName: true, lastName: true } },
      },
    })
    if (investigation) client = investigation.client
  }
  if (!client && clientId) client = await prisma.client.findUnique({ where: { id: clientId } })

  if (client) {
    vars.clientName = vars.clientName || client.fullName
    vars.clientEmail = client.email || ''
  }
  if (investigation) {
    vars.reference = vars.reference || investigation.reference
    vars.serviceName = vars.serviceName || investigation.service?.name || ''
    vars.amount = vars.amount ?? investigation.agreedPrice ?? investigation.quotedPrice ?? ''
    if (investigation.assignedInvestigator) {
      vars.investigatorName =
        vars.investigatorName ||
        `${investigation.assignedInvestigator.firstName} ${investigation.assignedInvestigator.lastName}`
    }
  }
  return { vars, client, investigation }
}

let resendClient = null
function getResend() {
  if (resendClient !== null) return resendClient || null
  const key = process.env.RESEND_API_KEY
  if (!key) {
    resendClient = false
    return null
  }
  resendClient = new Resend(key)
  return resendClient
}

function defaultFrom() {
  return (
    process.env.RESEND_FROM ||
    process.env.SMTP_FROM ||
    (DEFAULT_BUSINESS.email
      ? `${DEFAULT_BUSINESS.name} <${DEFAULT_BUSINESS.email}>`
      : null)
  )
}

/**
 * Records the email in EmailLog; sends via Resend when RESEND_API_KEY is set.
 * Optional `attachments`: [{ filename, content (Buffer|string), contentType? }]
 */
async function recordEmail({
  direction = 'OUTBOUND',
  subject,
  body,
  recipient,
  sender,
  clientId,
  investigationId,
  templateKey,
  sentAt,
  attachments,
}) {
  const from = sender || defaultFrom()
  let delivered = false
  const client = direction === 'OUTBOUND' ? getResend() : null

  if (client && recipient && from) {
    try {
      const payload = {
        from,
        to: recipient,
        subject,
        text: body || '',
      }
      if (Array.isArray(attachments) && attachments.length) {
        payload.attachments = attachments.map((a) => ({
          filename: a.filename,
          content: Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content),
          content_type: a.contentType || a.content_type,
        }))
      }
      const { data, error } = await client.emails.send(payload)
      if (error) {
        console.error('Resend delivery failed:', error.message || error)
      } else {
        delivered = true
        if (data?.id) console.info('Resend email sent:', data.id)
      }
    } catch (err) {
      console.error('Resend delivery failed:', err.message)
    }
  } else if (direction === 'OUTBOUND' && recipient && !client) {
    console.warn('Email logged only — set RESEND_API_KEY to enable delivery')
  } else if (direction === 'OUTBOUND' && recipient && !from) {
    console.warn('Email logged only — set RESEND_FROM (verified domain sender)')
  }

  const log = await prisma.emailLog.create({
    data: {
      direction,
      subject,
      body: body || null,
      recipient: recipient || null,
      sender: from,
      clientId: clientId || null,
      investigationId: investigationId || null,
      templateKey: templateKey || null,
      sentAt: sentAt || new Date(),
    },
  })
  return { log, delivered }
}

async function renderTemplateByKey(key, vars) {
  const template = await prisma.emailTemplate.findFirst({ where: { key } })
  if (!template || !template.isActive) throw httpError(404, `Email template "${key}" not found or inactive`)
  return {
    template,
    subject: renderString(template.subject, vars),
    body: renderString(template.body, vars),
  }
}

module.exports = { renderString, buildVariables, recordEmail, renderTemplateByKey, getResend }
