const prisma = require('./prisma')
const { httpError } = require('./http')

function clientLookup(param, organizationId) {
  const key = String(param || '').trim()
  if (!key) return { id: '__invalid__', organizationId }
  // Proper client ID format: CLT-2026-0001
  if (/^CLT-\d{4}-\d+$/i.test(key)) {
    return { reference: key.toUpperCase(), organizationId }
  }
  return { id: key, organizationId }
}

async function loadClientForUser(req, param, options = {}) {
  const where = clientLookup(param, req.user.organizationId)
  const client = await prisma.client.findFirst({
    where,
    ...options,
  })
  if (!client) throw httpError(404, 'Client not found')
  return client
}

module.exports = { clientLookup, loadClientForUser }
