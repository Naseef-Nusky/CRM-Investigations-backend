const prisma = require('./prisma')

async function nextSequence(model, field, prefix, organizationId) {
  const latest = await prisma[model].findFirst({
    where: {
      organizationId,
      [field]: { startsWith: prefix },
    },
    orderBy: { [field]: 'desc' },
    select: { [field]: true },
  })
  const last = latest ? parseInt(latest[field].slice(prefix.length), 10) : 0
  return (Number.isNaN(last) ? 0 : last) + 1
}

async function nextInvestigationReference(organizationId, date = new Date()) {
  const prefix = `INV-${date.getFullYear()}-`
  const seq = await nextSequence('investigation', 'reference', prefix, organizationId)
  return `${prefix}${String(seq).padStart(4, '0')}`
}

async function nextInvoiceNumber(organizationId, date = new Date()) {
  const prefix = `INVCE-${date.getFullYear()}-`
  const seq = await nextSequence('invoice', 'invoiceNumber', prefix, organizationId)
  return `${prefix}${String(seq).padStart(4, '0')}`
}

async function nextClientReference(organizationId, date = new Date()) {
  const prefix = `CLT-${date.getFullYear()}-`
  const seq = await nextSequence('client', 'reference', prefix, organizationId)
  return `${prefix}${String(seq).padStart(4, '0')}`
}

module.exports = { nextInvestigationReference, nextInvoiceNumber, nextClientReference }
