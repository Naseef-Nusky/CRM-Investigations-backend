const prisma = require('../lib/prisma')
const basePrisma = prisma.basePrisma
const { writeAudit } = require('../lib/audit')
const { httpError } = require('../lib/http')

const PROFILE_FIELDS = [
  'name',
  'tradingName',
  'email',
  'phone',
  'website',
  'addressLine1',
  'addressLine2',
  'city',
  'postcode',
  'country',
  'companyNumber',
  'vatNumber',
  'language',
]

function serializeProfile(org) {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    status: org.status,
    plan: org.plan,
    trialEndsAt: org.trialEndsAt,
    language: org.language,
    dataRegion: org.dataRegion,
    tradingName: org.tradingName,
    email: org.email,
    phone: org.phone,
    website: org.website,
    addressLine1: org.addressLine1,
    addressLine2: org.addressLine2,
    city: org.city,
    postcode: org.postcode,
    country: org.country,
    companyNumber: org.companyNumber,
    vatNumber: org.vatNumber,
    isPlatform: org.isPlatform,
    updatedAt: org.updatedAt,
  }
}

function cleanText(value, { max = 500, allowEmpty = true } = {}) {
  if (value === undefined) return undefined
  if (value === null) return null
  const text = String(value).trim()
  if (!text) return allowEmpty ? null : ''
  return text.slice(0, max)
}

async function getOrganization(req, res) {
  const org = await basePrisma.organization.findUnique({
    where: { id: req.user.organizationId },
  })
  if (!org || org.isPlatform) throw httpError(404, 'Company not found')
  res.json({ success: true, data: { organization: serializeProfile(org) } })
}

async function updateOrganization(req, res) {
  const org = await basePrisma.organization.findUnique({
    where: { id: req.user.organizationId },
  })
  if (!org || org.isPlatform) throw httpError(404, 'Company not found')

  const data = {}
  for (const field of PROFILE_FIELDS) {
    if (req.body[field] === undefined) continue
    if (field === 'name') {
      const name = cleanText(req.body.name, { max: 200, allowEmpty: false })
      if (!name) throw httpError(400, 'Company name is required')
      data.name = name
      continue
    }
    if (field === 'language') {
      data.language = cleanText(req.body.language, { max: 20 }) || 'en-GB'
      continue
    }
    if (field === 'email') {
      const email = cleanText(req.body.email, { max: 320 })
      data.email = email ? email.toLowerCase() : null
      continue
    }
    if (field === 'website') {
      data.website = cleanText(req.body.website, { max: 500 })
      continue
    }
    data[field] = cleanText(req.body[field], { max: field === 'addressLine1' || field === 'addressLine2' ? 300 : 120 })
  }

  if (!Object.keys(data).length) throw httpError(400, 'No changes provided')

  const updated = await basePrisma.organization.update({
    where: { id: org.id },
    data,
  })

  await writeAudit({
    userId: req.user.id,
    action: 'ORGANIZATION_PROFILE_UPDATED',
    entityType: 'Organization',
    entityId: org.id,
    req,
    metadata: { fields: Object.keys(data) },
  })

  res.json({ success: true, data: { organization: serializeProfile(updated) } })
}

module.exports = { getOrganization, updateOrganization, serializeProfile, PROFILE_FIELDS }
