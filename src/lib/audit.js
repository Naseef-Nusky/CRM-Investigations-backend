const prisma = require('./prisma')
const { currentOrgId, basePrisma } = require('./prisma')

async function writeAudit({
  userId,
  action,
  entityType,
  entityId,
  req,
  metadata,
  organizationId,
}) {
  try {
    const orgId = organizationId || currentOrgId() || req?.user?.organizationId || null
    const data = {
      userId: userId || null,
      action,
      entityType: entityType || null,
      entityId: entityId || null,
      ipAddress: req?.ip || null,
      userAgent: req?.headers?.['user-agent'] || null,
      metadata: metadata ? JSON.stringify(metadata) : null,
    }
    if (orgId) {
      data.organizationId = orgId
      await prisma.auditLog.create({ data })
    } else {
      // Fallback when no tenant context (should be rare).
      console.warn('Audit log skipped (no organizationId):', action)
    }
  } catch (err) {
    console.error('Audit log failed:', err.message)
  }
}

module.exports = { writeAudit }
