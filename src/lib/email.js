const prisma = require('./prisma')
const { httpError } = require('./http')
const { DEFAULT_BUSINESS } = require('./pdf')

// Replace {{variable}} tokens. Unknown variables are left blank.
function renderString(text, vars = {}) {
  return String(text || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) =>
    vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : ''
  )
}

async function buildVariables({ clientId, investigationId, extra = {} }) {
  const vars = { businessName: DEFAULT_BUSINESS.name, ...extra }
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

let transporter = null
function getTransporter() {
  if (transporter !== null) return transporter || null
  transporter = false
  if (process.env.SMTP_HOST) {
    try {
      // nodemailer is optional - install it and set SMTP_* env vars to enable real delivery.
      // eslint-disable-next-line global-require, import/no-unresolved
      const nodemailer = require('nodemailer')
      transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
      })
    } catch {
      console.warn('SMTP_HOST is set but nodemailer is not installed - emails will only be logged')
    }
  }
  return transporter || null
}

// Records the email in EmailLog; sends via SMTP only when configured and available.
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
}) {
  const from = sender || process.env.SMTP_FROM || DEFAULT_BUSINESS.email || null
  let delivered = false
  const tx = direction === 'OUTBOUND' ? getTransporter() : null
  if (tx && recipient) {
    try {
      await tx.sendMail({ from, to: recipient, subject, text: body || '' })
      delivered = true
    } catch (err) {
      console.error('Email delivery failed:', err.message)
    }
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
  const template = await prisma.emailTemplate.findUnique({ where: { key } })
  if (!template || !template.isActive) throw httpError(404, `Email template "${key}" not found or inactive`)
  return {
    template,
    subject: renderString(template.subject, vars),
    body: renderString(template.body, vars),
  }
}

module.exports = { renderString, buildVariables, recordEmail, renderTemplateByKey }
