const { httpError } = require('./http')

function orgId(req) {
  const id = req.user?.organizationId
  if (!id) throw httpError(403, 'No organisation context on this account')
  return id
}

function tenantWhere(req, extra = {}) {
  return { organizationId: orgId(req), ...extra }
}

function assertSameOrg(req, record, label = 'Record') {
  if (!record) throw httpError(404, `${label} not found`)
  if (record.organizationId && record.organizationId !== orgId(req)) {
    throw httpError(404, `${label} not found`)
  }
  return record
}

function trialStatus(organization) {
  if (!organization) return { ok: false, reason: 'Organisation missing' }
  if (organization.status === 'SUSPENDED') {
    return { ok: false, reason: 'This organisation account is suspended' }
  }
  if (organization.status === 'TRIAL' && organization.trialEndsAt) {
    if (new Date(organization.trialEndsAt) < new Date()) {
      return { ok: false, reason: 'Your free trial has ended. Please upgrade to continue.' }
    }
  }
  if (organization.status === 'CANCELLED') {
    return { ok: false, reason: 'This organisation account is cancelled' }
  }
  return { ok: true }
}

function slugifyCompanyName(name) {
  return String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'company'
}

module.exports = {
  orgId,
  tenantWhere,
  assertSameOrg,
  trialStatus,
  slugifyCompanyName,
}
