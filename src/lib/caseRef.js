const prisma = require('./prisma')

async function nextSequence(model, field, prefix) {
  const latest = await prisma[model].findFirst({
    where: { [field]: { startsWith: prefix } },
    orderBy: { [field]: 'desc' },
    select: { [field]: true },
  })
  const last = latest ? parseInt(latest[field].slice(prefix.length), 10) : 0
  return (Number.isNaN(last) ? 0 : last) + 1
}

// INV-YYYY-0001
async function nextInvestigationReference(date = new Date()) {
  const prefix = `INV-${date.getFullYear()}-`
  const seq = await nextSequence('investigation', 'reference', prefix)
  return `${prefix}${String(seq).padStart(4, '0')}`
}

// INVCE-YYYY-0001
async function nextInvoiceNumber(date = new Date()) {
  const prefix = `INVCE-${date.getFullYear()}-`
  const seq = await nextSequence('invoice', 'invoiceNumber', prefix)
  return `${prefix}${String(seq).padStart(4, '0')}`
}

module.exports = { nextInvestigationReference, nextInvoiceNumber }
