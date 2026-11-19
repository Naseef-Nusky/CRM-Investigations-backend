const prisma = require('./prisma')

async function writeAudit({
  userId,
  action,
  entityType,
  entityId,
  req,
  metadata,
}) {
  try {
    await prisma.auditLog.create({
      data: {
        userId: userId || null,
        action,
        entityType: entityType || null,
        entityId: entityId || null,
        ipAddress: req?.ip || null,
        userAgent: req?.headers?.['user-agent'] || null,
        metadata: metadata ? JSON.stringify(metadata) : null,
      },
    })
  } catch (err) {
    console.error('Audit log failed:', err.message)
  }
}

module.exports = { writeAudit }
