const prisma = require('../lib/prisma')
const basePrisma = prisma.basePrisma
const withTenant = prisma.withTenant
const {
  httpError,
  parsePagination,
  paginationMeta,
  toDate,
  sendStoredFile,
  toRelativeUploadPath,
} = require('../lib/http')
const { writeAudit } = require('../lib/audit')
const { DEFAULT_CHECKLIST } = require('../lib/checklist')
const { deleteClientWithRelations } = require('../lib/deleteClient')
const { hashPassword, validatePasswordStrength } = require('../lib/password')
const { slugifyCompanyName } = require('../lib/tenant')
const { provisionOrganizationDefaults } = require('../lib/provisionOrg')

const TRIAL_DAYS = Number(process.env.TRIAL_DAYS || 30)

const CALL_OUTCOMES = new Set([
  'NEW_ENQUIRY',
  'QUOTATION_DISCUSSED',
  'SERVICE_AGREED',
  'PAYMENT_DISCUSSED',
  'PAYMENT_CONFIRMED',
  'AWAITING_CLIENT_DECISION',
  'SERVICE_DECLINED',
  'FOLLOW_UP_REQUIRED',
  'INVESTIGATION_UPDATE',
  'GENERAL_ENQUIRY',
  'NO_ANSWER',
  'VOICEMAIL_LEFT',
])
const CALL_DIRECTIONS = new Set(['INCOMING', 'OUTGOING'])

const ORG_STATUSES = new Set(['TRIAL', 'ACTIVE', 'SUSPENDED', 'CANCELLED'])
const CASE_STATUSES = new Set([
  'NEW_ENQUIRY',
  'QUOTED',
  'AWAITING_PAYMENT',
  'AWAITING_DOCUMENTS',
  'UNDER_VERIFICATION',
  'READY_FOR_ALLOCATION',
  'ASSIGNED',
  'IN_PROGRESS',
  'AWAITING_REPORT',
  'MANAGEMENT_REVIEW',
  'AMENDMENTS_REQUIRED',
  'REPORT_APPROVED',
  'REPORT_SENT',
  'COMPLETED',
  'CANCELLED',
])

function companyLookup(param) {
  const key = String(param || '').trim()
  if (!key) return { id: '__invalid__', isPlatform: false }
  return {
    isPlatform: false,
    OR: [{ id: key }, { slug: key.toLowerCase() }],
  }
}

async function requireCompany(orgParam) {
  const org = await basePrisma.organization.findFirst({
    where: companyLookup(orgParam),
  })
  if (!org) throw httpError(404, 'Company not found')
  return org
}

async function companyStaffUserId(orgId) {
  for (const role of ['SUPER_ADMIN', 'MANAGEMENT', 'OFFICE_ADMIN', 'ACCOUNTS']) {
    const user = await basePrisma.user.findFirst({
      where: { organizationId: orgId, isActive: true, role },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    })
    if (user) return user.id
  }
  return null
}

const ENQUIRY_STATUSES = new Set(['OPEN', 'QUOTED', 'ACCEPTED', 'DECLINED', 'CLOSED'])
const PAYMENT_STATUSES = new Set([
  'AWAITING_PAYMENT',
  'PAYMENT_RECEIVED',
  'PART_PAYMENT',
  'OUTSTANDING_BALANCE',
  'REFUND',
  'CANCELLED',
])
const QUOTE_STATUSES = new Set(['ISSUED', 'ACCEPTED', 'DECLINED', 'EXPIRED'])

function clientFields(body, { requireName = false } = {}) {
  const data = {}
  for (const key of [
    'fullName',
    'email',
    'telephone',
    'addressLine1',
    'addressLine2',
    'city',
    'postcode',
    'country',
    'enquirySource',
    'notes',
  ]) {
    if (body[key] !== undefined) {
      const value = body[key]
      data[key] = value === '' || value === null ? null : String(value)
    }
  }
  if (data.fullName) data.fullName = data.fullName.trim()
  if (requireName && !data.fullName) throw httpError(400, 'Full name is required')
  if (data.fullName !== undefined && !data.fullName) throw httpError(400, 'Full name is required')
  return data
}

async function nextCaseReference(organizationId, date = new Date()) {
  const prefix = `INV-${date.getFullYear()}-`
  const latest = await basePrisma.investigation.findFirst({
    where: { organizationId, reference: { startsWith: prefix } },
    orderBy: { reference: 'desc' },
    select: { reference: true },
  })
  const last = latest ? parseInt(latest.reference.slice(prefix.length), 10) : 0
  const seq = (Number.isNaN(last) ? 0 : last) + 1
  return `${prefix}${String(seq).padStart(4, '0')}`
}

async function seedCaseChecklist(investigationId) {
  const existing = await basePrisma.checklistItem.count({ where: { investigationId } })
  if (existing > 0) return
  await basePrisma.checklistItem.createMany({
    data: DEFAULT_CHECKLIST.map((item) => ({
      investigationId,
      label: item.label,
      isMandatory: true,
      status: 'OUTSTANDING',
    })),
  })
}

function serializeOrg(org, extras = {}) {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    status: org.status,
    plan: org.plan,
    trialEndsAt: org.trialEndsAt,
    language: org.language,
    dataRegion: org.dataRegion,
    tradingName: org.tradingName || null,
    email: org.email || null,
    phone: org.phone || null,
    website: org.website || null,
    addressLine1: org.addressLine1 || null,
    addressLine2: org.addressLine2 || null,
    city: org.city || null,
    postcode: org.postcode || null,
    country: org.country || null,
    companyNumber: org.companyNumber || null,
    vatNumber: org.vatNumber || null,
    isPlatform: org.isPlatform,
    createdAt: org.createdAt,
    updatedAt: org.updatedAt,
    ...extras,
  }
}

async function overview(req, res, next) {
  try {
    const [total, trial, active, suspended, cancelled, users, cases] = await Promise.all([
      basePrisma.organization.count({ where: { isPlatform: false } }),
      basePrisma.organization.count({ where: { isPlatform: false, status: 'TRIAL' } }),
      basePrisma.organization.count({ where: { isPlatform: false, status: 'ACTIVE' } }),
      basePrisma.organization.count({ where: { isPlatform: false, status: 'SUSPENDED' } }),
      basePrisma.organization.count({ where: { isPlatform: false, status: 'CANCELLED' } }),
      basePrisma.user.count({
        where: { organization: { isPlatform: false } },
      }),
      basePrisma.investigation.count({
        where: { organization: { isPlatform: false } },
      }),
    ])

    const trialEndingSoon = await basePrisma.organization.count({
      where: {
        isPlatform: false,
        status: 'TRIAL',
        trialEndsAt: {
          gte: new Date(),
          lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      },
    })

    res.json({
      success: true,
      data: {
        organizations: { total, trial, active, suspended, cancelled, trialEndingSoon },
        users,
        cases,
      },
    })
  } catch (err) {
    next(err)
  }
}

async function listOrganizations(req, res, next) {
  try {
    const { page, limit, skip, take } = parsePagination(req.query, 20, 100)
    const q = String(req.query.q || '').trim()
    const status = String(req.query.status || '').trim().toUpperCase()

    const where = {
      isPlatform: false,
      ...(ORG_STATUSES.has(status) ? { status } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q } },
              { slug: { contains: q } },
            ],
          }
        : {}),
    }

    const [total, rows] = await Promise.all([
      basePrisma.organization.count({ where }),
      basePrisma.organization.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          _count: {
            select: {
              users: true,
              clients: true,
              investigations: true,
            },
          },
        },
      }),
    ])

    res.json({
      success: true,
      data: {
        organizations: rows.map((org) =>
          serializeOrg(org, {
            counts: {
              users: org._count.users,
              clients: org._count.clients,
              cases: org._count.investigations,
            },
          })
        ),
        meta: paginationMeta({ page, limit }, total),
      },
    })
  } catch (err) {
    next(err)
  }
}

async function getOrganization(req, res, next) {
  try {
    const org = await basePrisma.organization.findFirst({
      where: companyLookup(req.params.id),
      include: {
        users: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            role: true,
            isActive: true,
            lastLoginAt: true,
            createdAt: true,
            phone: true,
          },
        },
        _count: {
          select: {
            users: true,
            clients: true,
            investigations: true,
            quotations: true,
            payments: true,
            invoices: true,
          },
        },
      },
    })

    if (!org) throw httpError(404, 'Company not found')

    res.json({
      success: true,
      data: {
        organization: serializeOrg(org, {
          counts: {
            users: org._count.users,
            clients: org._count.clients,
            cases: org._count.investigations,
            quotations: org._count.quotations,
            payments: org._count.payments,
            invoices: org._count.invoices,
          },
          users: org.users,
        }),
      },
    })
  } catch (err) {
    next(err)
  }
}

async function createOrganization(req, res, next) {
  try {
    const companyName = String(req.body.companyName || req.body.name || '').trim()
    if (companyName.length < 2) throw httpError(400, 'Company name is required')

    const adminEmail = String(req.body.adminEmail || req.body.email || '').trim().toLowerCase()
    if (!adminEmail || !adminEmail.includes('@')) throw httpError(400, 'Admin email is required')

    const firstName = String(req.body.adminFirstName || req.body.firstName || '').trim()
    const lastName = String(req.body.adminLastName || req.body.lastName || '').trim()
    if (!firstName || !lastName) throw httpError(400, 'Admin first and last name are required')

    const password = String(req.body.adminPassword || req.body.password || '')
    const strengthError = validatePasswordStrength(password)
    if (strengthError) throw httpError(400, strengthError)

    const existingUser = await basePrisma.user.findUnique({ where: { email: adminEmail } })
    if (existingUser) throw httpError(409, 'Admin email already registered')

    let slug = slugifyCompanyName(req.body.slug || companyName)
    if (!slug) throw httpError(400, 'Valid subdomain slug is required')
    const slugTaken = await basePrisma.organization.findUnique({ where: { slug } })
    if (slugTaken) {
      slug = `${slug}-${Date.now().toString(36).slice(-4)}`
    }

    const status = String(req.body.status || 'TRIAL').toUpperCase()
    if (!ORG_STATUSES.has(status)) throw httpError(400, 'Invalid status')

    const plan = String(req.body.plan || (status === 'ACTIVE' ? 'standard' : 'trial')).trim() || 'trial'
    let trialEndsAt = null
    if (status === 'TRIAL') {
      trialEndsAt =
        toDate(req.body.trialEndsAt) ||
        new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000)
    } else if (req.body.trialEndsAt) {
      trialEndsAt = toDate(req.body.trialEndsAt) ?? null
    }

    const passwordHash = await hashPassword(password)
    const profile = {}
    for (const field of [
      'tradingName',
      'phone',
      'website',
      'addressLine1',
      'addressLine2',
      'city',
      'postcode',
      'country',
      'companyNumber',
      'vatNumber',
    ]) {
      if (req.body[field] === undefined || req.body[field] === null || req.body[field] === '') continue
      profile[field] = String(req.body[field]).trim()
    }
    if (req.body.contactEmail) profile.email = String(req.body.contactEmail).trim().toLowerCase()
    else if (req.body.companyEmail) profile.email = String(req.body.companyEmail).trim().toLowerCase()

    const result = await basePrisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: companyName,
          slug,
          status,
          plan,
          trialEndsAt,
          language: String(req.body.language || 'en-GB').trim() || 'en-GB',
          dataRegion: 'UK',
          isPlatform: false,
          ...profile,
        },
      })

      const user = await tx.user.create({
        data: {
          organizationId: organization.id,
          email: adminEmail,
          passwordHash,
          firstName,
          lastName,
          phone: req.body.adminPhone ? String(req.body.adminPhone).trim() : null,
          role: 'SUPER_ADMIN',
        },
      })

      return { organization, user }
    })

    await withTenant(result.organization.id, () => provisionOrganizationDefaults(result.organization.id))

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_ORG_CREATED',
      entityType: 'Organization',
      entityId: result.organization.id,
      req,
      organizationId: req.user.organizationId,
      metadata: {
        targetOrganizationId: result.organization.id,
        slug,
        adminUserId: result.user.id,
        status,
        plan,
      },
    })

    res.status(201).json({
      success: true,
      data: {
        organization: serializeOrg(result.organization, {
          counts: { users: 1, clients: 0, cases: 0, quotations: 0, payments: 0, invoices: 0 },
        }),
        adminUser: {
          id: result.user.id,
          email: result.user.email,
          firstName: result.user.firstName,
          lastName: result.user.lastName,
          role: result.user.role,
        },
      },
    })
  } catch (err) {
    next(err)
  }
}

async function updateOrganization(req, res, next) {
  try {
    const org = await basePrisma.organization.findFirst({
      where: companyLookup(req.params.id),
    })
    if (!org) throw httpError(404, 'Company not found')

    const data = {}
    if (req.body.name !== undefined) {
      const name = String(req.body.name || '').trim()
      if (!name) throw httpError(400, 'Company name is required')
      data.name = name
    }
    if (req.body.plan !== undefined) {
      data.plan = String(req.body.plan || 'trial').trim() || 'trial'
    }
    if (req.body.status !== undefined) {
      const status = String(req.body.status).toUpperCase()
      if (!ORG_STATUSES.has(status)) throw httpError(400, 'Invalid status')
      data.status = status
    }
    if (req.body.trialEndsAt !== undefined) {
      const trialEndsAt = toDate(req.body.trialEndsAt)
      if (req.body.trialEndsAt !== null && req.body.trialEndsAt !== '' && trialEndsAt === undefined) {
        throw httpError(400, 'Invalid trial end date')
      }
      data.trialEndsAt = trialEndsAt ?? null
    }
    if (req.body.language !== undefined) {
      data.language = String(req.body.language || 'en-GB')
    }
    const profileFields = [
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
    ]
    for (const field of profileFields) {
      if (req.body[field] === undefined) continue
      const value = req.body[field] === null ? null : String(req.body[field] || '').trim()
      data[field] = value || null
      if (field === 'email' && data.email) data.email = data.email.toLowerCase()
    }

    if (!Object.keys(data).length) throw httpError(400, 'No changes provided')

    const updated = await basePrisma.organization.update({
      where: { id: org.id },
      data,
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_ORG_UPDATE',
      entityType: 'Organization',
      entityId: org.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, changes: data },
    })

    res.json({ success: true, data: { organization: serializeOrg(updated) } })
  } catch (err) {
    next(err)
  }
}

async function setStatus(req, res, next) {
  try {
    const status = String(req.body.status || '').toUpperCase()
    if (!ORG_STATUSES.has(status)) throw httpError(400, 'Invalid status')

    const org = await basePrisma.organization.findFirst({
      where: companyLookup(req.params.id),
    })
    if (!org) throw httpError(404, 'Company not found')

    const data = { status }
    if (status === 'ACTIVE' && org.status === 'TRIAL') {
      data.trialEndsAt = null
      if (!req.body.plan) data.plan = 'standard'
    }
    if (req.body.plan) data.plan = String(req.body.plan)

    const updated = await basePrisma.organization.update({
      where: { id: org.id },
      data,
    })

    await writeAudit({
      userId: req.user.id,
      action: `PLATFORM_ORG_${status}`,
      entityType: 'Organization',
      entityId: org.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, previousStatus: org.status, status },
    })

    res.json({ success: true, data: { organization: serializeOrg(updated) } })
  } catch (err) {
    next(err)
  }
}

async function extendTrial(req, res, next) {
  try {
    const days = Math.min(365, Math.max(1, parseInt(req.body.days, 10) || 30))
    const org = await basePrisma.organization.findFirst({
      where: companyLookup(req.params.id),
    })
    if (!org) throw httpError(404, 'Company not found')

    const base =
      org.trialEndsAt && new Date(org.trialEndsAt) > new Date()
        ? new Date(org.trialEndsAt)
        : new Date()
    const trialEndsAt = new Date(base.getTime() + days * 24 * 60 * 60 * 1000)

    const updated = await basePrisma.organization.update({
      where: { id: org.id },
      data: {
        status: 'TRIAL',
        plan: org.plan === 'standard' || org.plan === 'demo' ? 'trial' : org.plan || 'trial',
        trialEndsAt,
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_ORG_EXTEND_TRIAL',
      entityType: 'Organization',
      entityId: org.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, days, trialEndsAt },
    })

    res.json({ success: true, data: { organization: serializeOrg(updated) } })
  } catch (err) {
    next(err)
  }
}

async function setUserActive(req, res, next) {
  try {
    const isActive = Boolean(req.body.isActive)
    const org = await requireCompany(req.params.id)
    const user = await basePrisma.user.findFirst({
      where: {
        id: req.params.userId,
        organizationId: org.id,
      },
    })
    if (!user) throw httpError(404, 'User not found')
    if (user.role === 'PLATFORM_ADMIN') throw httpError(400, 'Cannot change platform admins here')

    const updated = await basePrisma.user.update({
      where: { id: user.id },
      data: { isActive },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        phone: true,
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: isActive ? 'PLATFORM_USER_ACTIVATE' : 'PLATFORM_USER_DEACTIVATE',
      entityType: 'User',
      entityId: user.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, targetUserId: user.id, isActive },
    })

    res.json({ success: true, data: { user: updated } })
  } catch (err) {
    next(err)
  }
}

async function deleteOrganization(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const confirm = String(req.body?.confirm || req.query.confirm || '').trim()
    if (confirm !== org.slug && confirm !== org.name) {
      throw httpError(400, `Type the company slug "${org.slug}" to confirm deletion`)
    }

    await basePrisma.organization.delete({ where: { id: org.id } })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_ORG_DELETED',
      entityType: 'Organization',
      entityId: org.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { slug: org.slug, name: org.name },
    })

    res.json({ success: true, message: 'Company deleted' })
  } catch (err) {
    next(err)
  }
}

async function deleteClient(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const client = await basePrisma.client.findFirst({
      where: { id: req.params.clientId, organizationId: org.id },
    })
    if (!client) throw httpError(404, 'Client not found')

    await basePrisma.$transaction((tx) =>
      deleteClientWithRelations(tx, { clientId: client.id, organizationId: org.id })
    )

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_CLIENT_DELETE',
      entityType: 'Client',
      entityId: client.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, reference: client.reference, fullName: client.fullName },
    })

    res.json({ success: true, message: 'Client deleted' })
  } catch (err) {
    next(err)
  }
}

async function deleteCase(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const investigation = await basePrisma.investigation.findFirst({
      where: { id: req.params.caseId, organizationId: org.id },
    })
    if (!investigation) throw httpError(404, 'Case not found')

    await basePrisma.investigation.delete({ where: { id: investigation.id } })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_CASE_DELETE',
      entityType: 'Investigation',
      entityId: investigation.id,
      req,
      organizationId: req.user.organizationId,
      metadata: {
        targetOrganizationId: org.id,
        reference: investigation.reference,
        status: investigation.status,
      },
    })

    res.json({ success: true, message: 'Case deleted' })
  } catch (err) {
    next(err)
  }
}

async function createUser(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const strengthError = validatePasswordStrength(req.body.password)
    if (strengthError) throw httpError(400, strengthError)

    const email = String(req.body.email || '').trim().toLowerCase()
    const firstName = String(req.body.firstName || '').trim()
    const lastName = String(req.body.lastName || '').trim()
    const role = String(req.body.role || 'OFFICE_ADMIN').toUpperCase()
    const allowed = new Set(['SUPER_ADMIN', 'MANAGEMENT', 'OFFICE_ADMIN', 'ACCOUNTS', 'INVESTIGATOR'])
    if (!email || !firstName || !lastName) throw httpError(400, 'Name and email are required')
    if (!allowed.has(role)) throw httpError(400, 'Invalid role')

    const existing = await basePrisma.user.findUnique({ where: { email } })
    if (existing) throw httpError(409, 'Email already registered')

    const passwordHash = await hashPassword(req.body.password)
    const user = await basePrisma.user.create({
      data: {
        organizationId: org.id,
        email,
        passwordHash,
        firstName,
        lastName,
        phone: req.body.phone || null,
        role,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        phone: true,
        createdAt: true,
        lastLoginAt: true,
      },
    })

    if (role === 'INVESTIGATOR') {
      await basePrisma.investigatorProfile.create({ data: { userId: user.id } })
    }

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_USER_CREATE',
      entityType: 'User',
      entityId: user.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, email, role },
    })

    res.status(201).json({ success: true, data: { user } })
  } catch (err) {
    next(err)
  }
}

async function deleteUser(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const user = await basePrisma.user.findFirst({
      where: { id: req.params.userId, organizationId: org.id },
    })
    if (!user) throw httpError(404, 'User not found')
    if (user.role === 'PLATFORM_ADMIN') throw httpError(400, 'Cannot delete platform admins here')

    const fallbackHandler =
      (await companyStaffUserId(org.id)) ||
      (
        await basePrisma.user.findFirst({
          where: { organizationId: org.id, id: { not: user.id }, isActive: true },
          select: { id: true },
        })
      )?.id

    await basePrisma.$transaction(async (tx) => {
      await tx.client.updateMany({ where: { ownerId: user.id }, data: { ownerId: null } })
      await tx.investigation.updateMany({
        where: { assignedInvestigatorId: user.id },
        data: { assignedInvestigatorId: null },
      })
      await tx.enquiry.updateMany({ where: { handlerId: user.id }, data: { handlerId: null } })
      await tx.payment.updateMany({ where: { recordedById: user.id }, data: { recordedById: null } })
      await tx.progressNote.updateMany({ where: { authorId: user.id }, data: { authorId: null } })
      await tx.auditLog.updateMany({ where: { userId: user.id }, data: { userId: null } })
      if (fallbackHandler) {
        await tx.callLog.updateMany({ where: { handlerId: user.id }, data: { handlerId: fallbackHandler } })
      } else {
        const calls = await tx.callLog.count({ where: { handlerId: user.id } })
        if (calls) throw httpError(409, 'Cannot delete the last staff user with call history')
      }
      await tx.user.delete({ where: { id: user.id } })
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_USER_DELETE',
      entityType: 'User',
      entityId: user.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, email: user.email, role: user.role },
    })

    res.json({ success: true, message: 'User deleted' })
  } catch (err) {
    next(err)
  }
}

async function deletePayment(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const payment = await basePrisma.payment.findFirst({
      where: { id: req.params.paymentId, organizationId: org.id },
    })
    if (!payment) throw httpError(404, 'Payment not found')

    await basePrisma.payment.delete({ where: { id: payment.id } })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_PAYMENT_DELETE',
      entityType: 'Payment',
      entityId: payment.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, amount: payment.amount, status: payment.status },
    })

    res.json({ success: true, message: 'Payment deleted' })
  } catch (err) {
    next(err)
  }
}

async function getCrm(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const [clients, cases, enquiries, payments, quotations, services, investigators, documents, calls, invoices, evidence] =
      await Promise.all([
        basePrisma.client.findMany({
          where: { organizationId: org.id },
          orderBy: { updatedAt: 'desc' },
          take: 200,
          select: {
            id: true,
            fullName: true,
            email: true,
            telephone: true,
            addressLine1: true,
            city: true,
            postcode: true,
            enquirySource: true,
            notes: true,
            createdAt: true,
            updatedAt: true,
            _count: { select: { investigations: true } },
          },
        }),
        basePrisma.investigation.findMany({
          where: { organizationId: org.id },
          orderBy: { updatedAt: 'desc' },
          take: 200,
          include: {
            client: { select: { id: true, fullName: true, email: true, telephone: true } },
            service: { select: { id: true, name: true } },
            assignedInvestigator: {
              select: { id: true, firstName: true, lastName: true, email: true },
            },
          },
        }),
        basePrisma.enquiry.findMany({
          where: { organizationId: org.id },
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: {
            client: { select: { id: true, fullName: true } },
            service: { select: { id: true, name: true } },
          },
        }),
        basePrisma.payment.findMany({
          where: { organizationId: org.id },
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: {
            client: { select: { id: true, fullName: true } },
            investigation: { select: { id: true, reference: true } },
          },
        }),
        basePrisma.quotation.findMany({
          where: { organizationId: org.id },
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: {
            service: { select: { id: true, name: true } },
            enquiry: {
              select: {
                id: true,
                client: { select: { id: true, fullName: true } },
              },
            },
          },
        }),
        basePrisma.service.findMany({
          where: { organizationId: org.id, isActive: true },
          orderBy: { name: 'asc' },
          select: { id: true, name: true, standardPrice: true },
        }),
        basePrisma.user.findMany({
          where: { organizationId: org.id, role: 'INVESTIGATOR', isActive: true },
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
          select: { id: true, firstName: true, lastName: true, email: true },
        }),
        basePrisma.document.findMany({
          where: { organizationId: org.id },
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: {
            client: { select: { id: true, fullName: true } },
            investigation: { select: { id: true, reference: true } },
          },
        }),
        basePrisma.callLog.findMany({
          where: { organizationId: org.id },
          orderBy: { contactedAt: 'desc' },
          take: 100,
          include: {
            client: { select: { id: true, fullName: true } },
            investigation: { select: { id: true, reference: true } },
            handler: { select: { id: true, firstName: true, lastName: true } },
          },
        }),
        basePrisma.invoice.findMany({
          where: { organizationId: org.id },
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: {
            client: { select: { id: true, fullName: true } },
            investigation: { select: { id: true, reference: true } },
          },
        }),
        basePrisma.evidence.findMany({
          where: { investigation: { organizationId: org.id } },
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: {
            investigation: { select: { id: true, reference: true, clientId: true } },
          },
        }),
      ])

    res.json({
      success: true,
      data: {
        organizationId: org.id,
        clients,
        cases,
        enquiries,
        payments,
        services,
        investigators,
        documents,
        calls,
        invoices,
        evidence,
        quotations: quotations.map((q) => ({
          ...q,
          client: q.enquiry?.client || null,
        })),
      },
    })
  } catch (err) {
    next(err)
  }
}

async function nextClientReference(organizationId, date = new Date()) {
  const prefix = `CLT-${date.getFullYear()}-`
  const latest = await basePrisma.client.findFirst({
    where: { organizationId, reference: { startsWith: prefix } },
    orderBy: { reference: 'desc' },
    select: { reference: true },
  })
  const last = latest ? parseInt(latest.reference.slice(prefix.length), 10) : 0
  const seq = (Number.isNaN(last) ? 0 : last) + 1
  return `${prefix}${String(seq).padStart(4, '0')}`
}

async function createClient(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const data = clientFields(req.body, { requireName: true })
    const ownerId = await companyStaffUserId(org.id)
    let client
    for (let attempt = 0; attempt < 5 && !client; attempt += 1) {
      try {
        client = await basePrisma.client.create({
          data: {
            organizationId: org.id,
            reference: await nextClientReference(org.id),
            ...data,
            ownerId,
          },
        })
      } catch (err) {
        if (err.code !== 'P2002' || attempt === 4) throw err
      }
    }
    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_CLIENT_CREATE',
      entityType: 'Client',
      entityId: client.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, reference: client.reference },
    })
    res.status(201).json({ success: true, data: { client } })
  } catch (err) {
    next(err)
  }
}

async function updateClient(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const client = await basePrisma.client.findFirst({
      where: { id: req.params.clientId, organizationId: org.id },
    })
    if (!client) throw httpError(404, 'Client not found')

    const data = clientFields(req.body)
    if (!Object.keys(data).length) throw httpError(400, 'No changes provided')

    const updated = await basePrisma.client.update({ where: { id: client.id }, data })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_CLIENT_UPDATE',
      entityType: 'Client',
      entityId: client.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, changes: data },
    })

    res.json({ success: true, data: { client: updated } })
  } catch (err) {
    next(err)
  }
}

async function createCase(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const client = await basePrisma.client.findFirst({
      where: { id: req.body.clientId, organizationId: org.id },
    })
    if (!client) throw httpError(400, 'Client not found')

    let service = null
    if (req.body.serviceId) {
      service = await basePrisma.service.findFirst({
        where: { id: req.body.serviceId, organizationId: org.id },
      })
      if (!service) throw httpError(400, 'Service not found')
    }

    const status = String(req.body.status || 'NEW_ENQUIRY').toUpperCase()
    if (!CASE_STATUSES.has(status)) throw httpError(400, 'Invalid case status')

    let created = null
    for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
      try {
        created = await basePrisma.investigation.create({
          data: {
            organizationId: org.id,
            reference: await nextCaseReference(org.id),
            clientId: client.id,
            serviceId: service?.id || null,
            status,
            quotedPrice:
              req.body.quotedPrice !== undefined && req.body.quotedPrice !== ''
                ? Number(req.body.quotedPrice)
                : service?.standardPrice ?? null,
            agreedPrice:
              req.body.agreedPrice !== undefined && req.body.agreedPrice !== ''
                ? Number(req.body.agreedPrice)
                : null,
            instructions: req.body.instructions || null,
            managementNotes: req.body.managementNotes || null,
          },
        })
      } catch (err) {
        if (err.code !== 'P2002' || attempt === 4) throw err
      }
    }
    await seedCaseChecklist(created.id)
    const investigation = await basePrisma.investigation.findUnique({
      where: { id: created.id },
      include: {
        client: { select: { id: true, fullName: true, email: true, telephone: true } },
        service: { select: { id: true, name: true } },
        assignedInvestigator: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_CASE_CREATE',
      entityType: 'Investigation',
      entityId: investigation.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, reference: investigation.reference },
    })

    res.status(201).json({ success: true, data: { case: investigation } })
  } catch (err) {
    next(err)
  }
}

async function updateCase(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const investigation = await basePrisma.investigation.findFirst({
      where: { id: req.params.caseId, organizationId: org.id },
    })
    if (!investigation) throw httpError(404, 'Case not found')

    const data = {}
    if (req.body.status !== undefined) {
      const status = String(req.body.status).toUpperCase()
      if (!CASE_STATUSES.has(status)) throw httpError(400, 'Invalid case status')
      data.status = status
    }
    if (req.body.serviceId !== undefined) {
      if (!req.body.serviceId) data.serviceId = null
      else {
        const service = await basePrisma.service.findFirst({
          where: { id: req.body.serviceId, organizationId: org.id },
        })
        if (!service) throw httpError(400, 'Service not found')
        data.serviceId = service.id
      }
    }
    if (req.body.assignedInvestigatorId !== undefined) {
      if (!req.body.assignedInvestigatorId) {
        data.assignedInvestigatorId = null
      } else {
        const invUser = await basePrisma.user.findFirst({
          where: {
            id: req.body.assignedInvestigatorId,
            organizationId: org.id,
            role: 'INVESTIGATOR',
          },
        })
        if (!invUser) throw httpError(400, 'Investigator not found')
        data.assignedInvestigatorId = invUser.id
        data.assignedAt = new Date()
        if (!data.status && investigation.status === 'READY_FOR_ALLOCATION') {
          data.status = 'ASSIGNED'
        }
      }
    }
    if (req.body.instructions !== undefined) {
      data.instructions = req.body.instructions ? String(req.body.instructions) : null
      data.instructionsUpdatedAt = new Date()
    }
    if (req.body.managementNotes !== undefined) {
      data.managementNotes = req.body.managementNotes ? String(req.body.managementNotes) : null
    }
    if (req.body.agreedPrice !== undefined) {
      const n = req.body.agreedPrice === null || req.body.agreedPrice === '' ? null : Number(req.body.agreedPrice)
      if (n !== null && Number.isNaN(n)) throw httpError(400, 'Invalid agreed price')
      data.agreedPrice = n
    }
    if (req.body.quotedPrice !== undefined) {
      const n = req.body.quotedPrice === null || req.body.quotedPrice === '' ? null : Number(req.body.quotedPrice)
      if (n !== null && Number.isNaN(n)) throw httpError(400, 'Invalid quoted price')
      data.quotedPrice = n
    }
    if (!Object.keys(data).length) throw httpError(400, 'No changes provided')

    const updated = await basePrisma.investigation.update({
      where: { id: investigation.id },
      data,
      include: {
        client: { select: { id: true, fullName: true, email: true, telephone: true } },
        service: { select: { id: true, name: true } },
        assignedInvestigator: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_CASE_UPDATE',
      entityType: 'Investigation',
      entityId: investigation.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, changes: data },
    })

    res.json({ success: true, data: { case: updated } })
  } catch (err) {
    next(err)
  }
}

async function createEnquiry(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const client = await basePrisma.client.findFirst({
      where: { id: req.body.clientId, organizationId: org.id },
    })
    if (!client) throw httpError(400, 'Client not found')
    const summary = String(req.body.summary || '').trim()
    if (!summary) throw httpError(400, 'Summary is required')

    const status = String(req.body.status || 'OPEN').toUpperCase()
    if (!ENQUIRY_STATUSES.has(status)) throw httpError(400, 'Invalid enquiry status')

    if (req.body.serviceId) {
      const service = await basePrisma.service.findFirst({
        where: { id: req.body.serviceId, organizationId: org.id },
      })
      if (!service) throw httpError(400, 'Service not found')
    }

    const handlerId = await companyStaffUserId(org.id)
    const enquiry = await basePrisma.enquiry.create({
      data: {
        organizationId: org.id,
        clientId: client.id,
        serviceId: req.body.serviceId || null,
        handlerId,
        summary,
        status,
        source: req.body.source || null,
        notes: req.body.notes || null,
      },
      include: {
        client: { select: { id: true, fullName: true } },
        service: { select: { id: true, name: true } },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_ENQUIRY_CREATE',
      entityType: 'Enquiry',
      entityId: enquiry.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id },
    })

    res.status(201).json({ success: true, data: { enquiry } })
  } catch (err) {
    next(err)
  }
}

async function updateEnquiry(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const enquiry = await basePrisma.enquiry.findFirst({
      where: { id: req.params.enquiryId, organizationId: org.id },
    })
    if (!enquiry) throw httpError(404, 'Enquiry not found')

    const data = {}
    if (req.body.summary !== undefined) {
      data.summary = String(req.body.summary || '').trim()
      if (!data.summary) throw httpError(400, 'Summary is required')
    }
    if (req.body.status !== undefined) {
      const status = String(req.body.status).toUpperCase()
      if (!ENQUIRY_STATUSES.has(status)) throw httpError(400, 'Invalid enquiry status')
      data.status = status
    }
    if (req.body.notes !== undefined) data.notes = req.body.notes ? String(req.body.notes) : null
    if (!Object.keys(data).length) throw httpError(400, 'No changes provided')

    const updated = await basePrisma.enquiry.update({
      where: { id: enquiry.id },
      data,
      include: {
        client: { select: { id: true, fullName: true } },
        service: { select: { id: true, name: true } },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_ENQUIRY_UPDATE',
      entityType: 'Enquiry',
      entityId: enquiry.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, changes: data },
    })

    res.json({ success: true, data: { enquiry: updated } })
  } catch (err) {
    next(err)
  }
}

async function deleteEnquiry(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const enquiry = await basePrisma.enquiry.findFirst({
      where: { id: req.params.enquiryId, organizationId: org.id },
    })
    if (!enquiry) throw httpError(404, 'Enquiry not found')

    await basePrisma.$transaction(async (tx) => {
      await tx.quotation.deleteMany({ where: { enquiryId: enquiry.id } })
      await tx.serviceDiscussion.updateMany({
        where: { enquiryId: enquiry.id },
        data: { enquiryId: null },
      })
      await tx.enquiry.delete({ where: { id: enquiry.id } })
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_ENQUIRY_DELETE',
      entityType: 'Enquiry',
      entityId: enquiry.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, clientId: enquiry.clientId },
    })

    res.json({ success: true, message: 'Enquiry deleted' })
  } catch (err) {
    next(err)
  }
}

async function createQuotation(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const service = await basePrisma.service.findFirst({
      where: { id: req.body.serviceId, organizationId: org.id },
    })
    if (!service) throw httpError(400, 'Service not found')

    let enquiryId = req.body.enquiryId || null
    if (enquiryId) {
      const enquiry = await basePrisma.enquiry.findFirst({
        where: { id: enquiryId, organizationId: org.id },
      })
      if (!enquiry) throw httpError(400, 'Enquiry not found')
    }

    const amount = Number(req.body.amount)
    if (Number.isNaN(amount)) throw httpError(400, 'Amount is required')
    const status = String(req.body.status || 'ISSUED').toUpperCase()
    if (!QUOTE_STATUSES.has(status)) throw httpError(400, 'Invalid quotation status')

    const quotation = await basePrisma.quotation.create({
      data: {
        organizationId: org.id,
        serviceId: service.id,
        enquiryId,
        amount,
        details: req.body.details || null,
        status,
      },
      include: {
        service: { select: { id: true, name: true } },
        enquiry: {
          select: { id: true, client: { select: { id: true, fullName: true } } },
        },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_QUOTATION_CREATE',
      entityType: 'Quotation',
      entityId: quotation.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, amount },
    })

    res.status(201).json({
      success: true,
      data: { quotation: { ...quotation, client: quotation.enquiry?.client || null } },
    })
  } catch (err) {
    next(err)
  }
}

async function updateQuotation(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const quotation = await basePrisma.quotation.findFirst({
      where: { id: req.params.quotationId, organizationId: org.id },
    })
    if (!quotation) throw httpError(404, 'Quotation not found')

    const data = {}
    if (req.body.amount !== undefined) {
      const amount = Number(req.body.amount)
      if (Number.isNaN(amount)) throw httpError(400, 'Invalid amount')
      data.amount = amount
    }
    if (req.body.status !== undefined) {
      const status = String(req.body.status).toUpperCase()
      if (!QUOTE_STATUSES.has(status)) throw httpError(400, 'Invalid quotation status')
      data.status = status
    }
    if (req.body.details !== undefined) data.details = req.body.details ? String(req.body.details) : null
    if (!Object.keys(data).length) throw httpError(400, 'No changes provided')

    const updated = await basePrisma.quotation.update({
      where: { id: quotation.id },
      data,
      include: {
        service: { select: { id: true, name: true } },
        enquiry: {
          select: { id: true, client: { select: { id: true, fullName: true } } },
        },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_QUOTATION_UPDATE',
      entityType: 'Quotation',
      entityId: quotation.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, changes: data },
    })

    res.json({
      success: true,
      data: { quotation: { ...updated, client: updated.enquiry?.client || null } },
    })
  } catch (err) {
    next(err)
  }
}

async function deleteQuotation(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const quotation = await basePrisma.quotation.findFirst({
      where: { id: req.params.quotationId, organizationId: org.id },
    })
    if (!quotation) throw httpError(404, 'Quotation not found')

    await basePrisma.quotation.delete({ where: { id: quotation.id } })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_QUOTATION_DELETE',
      entityType: 'Quotation',
      entityId: quotation.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, amount: quotation.amount },
    })

    res.json({ success: true, message: 'Quotation deleted' })
  } catch (err) {
    next(err)
  }
}

async function createPayment(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const client = await basePrisma.client.findFirst({
      where: { id: req.body.clientId, organizationId: org.id },
    })
    if (!client) throw httpError(400, 'Client not found')

    const amount = Number(req.body.amount)
    if (Number.isNaN(amount)) throw httpError(400, 'Amount is required')

    const status = String(req.body.status || 'PAYMENT_RECEIVED').toUpperCase()
    if (!PAYMENT_STATUSES.has(status)) throw httpError(400, 'Invalid payment status')

    let investigationId = req.body.investigationId || null
    if (investigationId) {
      const inv = await basePrisma.investigation.findFirst({
        where: { id: investigationId, organizationId: org.id, clientId: client.id },
      })
      if (!inv) throw httpError(400, 'Case not found for this client')
    }

    const recordedById = await companyStaffUserId(org.id)
    const payment = await basePrisma.payment.create({
      data: {
        organizationId: org.id,
        clientId: client.id,
        investigationId,
        amount,
        status,
        method: req.body.method || null,
        notes: req.body.notes || null,
        recordedById,
        receivedAt: toDate(req.body.receivedAt) || new Date(),
      },
      include: {
        client: { select: { id: true, fullName: true } },
        investigation: { select: { id: true, reference: true } },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_PAYMENT_CREATE',
      entityType: 'Payment',
      entityId: payment.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, amount, status },
    })

    res.status(201).json({ success: true, data: { payment } })
  } catch (err) {
    next(err)
  }
}

async function updatePayment(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const payment = await basePrisma.payment.findFirst({
      where: { id: req.params.paymentId, organizationId: org.id },
    })
    if (!payment) throw httpError(404, 'Payment not found')

    const data = {}
    if (req.body.amount !== undefined) {
      const amount = Number(req.body.amount)
      if (Number.isNaN(amount)) throw httpError(400, 'Invalid amount')
      data.amount = amount
    }
    if (req.body.status !== undefined) {
      const status = String(req.body.status).toUpperCase()
      if (!PAYMENT_STATUSES.has(status)) throw httpError(400, 'Invalid payment status')
      data.status = status
    }
    if (req.body.method !== undefined) data.method = req.body.method ? String(req.body.method) : null
    if (req.body.notes !== undefined) data.notes = req.body.notes ? String(req.body.notes) : null
    if (!Object.keys(data).length) throw httpError(400, 'No changes provided')

    const updated = await basePrisma.payment.update({
      where: { id: payment.id },
      data,
      include: {
        client: { select: { id: true, fullName: true } },
        investigation: { select: { id: true, reference: true } },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_PAYMENT_UPDATE',
      entityType: 'Payment',
      entityId: payment.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, changes: data },
    })

    res.json({ success: true, data: { payment: updated } })
  } catch (err) {
    next(err)
  }
}

async function createCall(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const direction = String(req.body.direction || 'INCOMING').toUpperCase()
    const outcome = String(req.body.outcome || '').toUpperCase()
    if (!CALL_DIRECTIONS.has(direction)) throw httpError(400, 'Invalid call direction')
    if (!CALL_OUTCOMES.has(outcome)) throw httpError(400, 'Invalid call outcome')

    let clientId = req.body.clientId || null
    if (clientId) {
      const client = await basePrisma.client.findFirst({
        where: { id: clientId, organizationId: org.id },
      })
      if (!client) throw httpError(400, 'Client not found')
    }

    let investigationId = req.body.investigationId || null
    if (investigationId) {
      const inv = await basePrisma.investigation.findFirst({
        where: { id: investigationId, organizationId: org.id },
      })
      if (!inv) throw httpError(400, 'Case not found')
      if (!clientId) clientId = inv.clientId
    }

    const handlerId = await companyStaffUserId(org.id)
    const call = await basePrisma.callLog.create({
      data: {
        organizationId: org.id,
        direction,
        outcome,
        handlerId,
        clientId,
        investigationId,
        telephone: req.body.telephone || null,
        personSpokenTo: req.body.personSpokenTo || null,
        purpose: req.body.purpose || null,
        servicesDiscussed: req.body.servicesDiscussed || null,
        notes: req.body.notes || null,
        actionsAgreed: req.body.actionsAgreed || null,
        followUpAt: toDate(req.body.followUpAt),
        contactedAt: toDate(req.body.contactedAt) || new Date(),
      },
      include: {
        client: { select: { id: true, fullName: true } },
        investigation: { select: { id: true, reference: true } },
        handler: { select: { id: true, firstName: true, lastName: true } },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_CALL_CREATE',
      entityType: 'CallLog',
      entityId: call.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id },
    })

    res.status(201).json({ success: true, data: { call } })
  } catch (err) {
    next(err)
  }
}

async function deleteCall(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const call = await basePrisma.callLog.findFirst({
      where: { id: req.params.callId, organizationId: org.id },
    })
    if (!call) throw httpError(404, 'Call not found')

    await basePrisma.callLog.delete({ where: { id: call.id } })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_CALL_DELETE',
      entityType: 'CallLog',
      entityId: call.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, outcome: call.outcome },
    })

    res.json({ success: true, message: 'Call deleted' })
  } catch (err) {
    next(err)
  }
}

async function uploadDocument(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    if (!req.file) throw httpError(400, 'File is required (multipart field "file")')

    let clientId = req.body.clientId || null
    let investigationId = req.body.investigationId || null

    if (investigationId) {
      const inv = await basePrisma.investigation.findFirst({
        where: { id: investigationId, organizationId: org.id },
      })
      if (!inv) throw httpError(400, 'Case not found')
      clientId = clientId || inv.clientId
    } else if (clientId) {
      const client = await basePrisma.client.findFirst({
        where: { id: clientId, organizationId: org.id },
      })
      if (!client) throw httpError(400, 'Client not found')
    } else {
      throw httpError(400, 'clientId or investigationId is required')
    }

    const document = await basePrisma.document.create({
      data: {
        organizationId: org.id,
        clientId,
        investigationId,
        title: req.body.title || req.file.originalname,
        category: req.body.category || null,
        filePath: toRelativeUploadPath(req.file.path),
        mimeType: req.file.mimetype || null,
        uploadedById: req.user.id,
      },
      include: {
        client: { select: { id: true, fullName: true } },
        investigation: { select: { id: true, reference: true } },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_DOCUMENT_UPLOAD',
      entityType: 'Document',
      entityId: document.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id },
    })

    res.status(201).json({ success: true, data: { document } })
  } catch (err) {
    next(err)
  }
}

async function uploadEvidence(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    if (!req.file) throw httpError(400, 'File is required (multipart field "file")')
    const investigationId = req.body.investigationId
    if (!investigationId) throw httpError(400, 'investigationId is required')

    const inv = await basePrisma.investigation.findFirst({
      where: { id: investigationId, organizationId: org.id },
    })
    if (!inv) throw httpError(400, 'Case not found')

    const evidence = await basePrisma.evidence.create({
      data: {
        investigationId: inv.id,
        title: req.body.title || req.file.originalname,
        notes: req.body.notes || null,
        filePath: toRelativeUploadPath(req.file.path),
        mimeType: req.file.mimetype || null,
        uploadedById: req.user.id,
      },
      include: {
        investigation: { select: { id: true, reference: true } },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_EVIDENCE_UPLOAD',
      entityType: 'Evidence',
      entityId: evidence.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id, investigationId: inv.id },
    })

    res.status(201).json({ success: true, data: { evidence } })
  } catch (err) {
    next(err)
  }
}

async function downloadDocument(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const doc = await basePrisma.document.findFirst({
      where: { id: req.params.documentId, organizationId: org.id },
    })
    if (!doc) throw httpError(404, 'Document not found')
    return sendStoredFile(res, doc.filePath, doc.title, {
      inline: String(req.query.inline || '') === '1',
    })
  } catch (err) {
    next(err)
  }
}

async function downloadEvidence(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const evidence = await basePrisma.evidence.findFirst({
      where: {
        id: req.params.evidenceId,
        investigation: { organizationId: org.id },
      },
    })
    if (!evidence) throw httpError(404, 'Evidence not found')
    return sendStoredFile(res, evidence.filePath, evidence.title, {
      inline: String(req.query.inline || '') === '1',
    })
  } catch (err) {
    next(err)
  }
}

async function downloadInvoice(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const invoice = await basePrisma.invoice.findFirst({
      where: { id: req.params.invoiceId, organizationId: org.id },
    })
    if (!invoice) throw httpError(404, 'Invoice not found')
    if (!invoice.pdfPath) throw httpError(404, 'Invoice PDF not available')
    return sendStoredFile(res, invoice.pdfPath, `${invoice.invoiceNumber}.pdf`, {
      inline: String(req.query.inline || '') === '1',
    })
  } catch (err) {
    next(err)
  }
}

module.exports = {
  overview,
  listOrganizations,
  getOrganization,
  createOrganization,
  updateOrganization,
  deleteOrganization,
  setStatus,
  extendTrial,
  setUserActive,
  createUser,
  deleteUser,
  getCrm,
  createClient,
  updateClient,
  deleteClient,
  createCase,
  updateCase,
  deleteCase,
  createEnquiry,
  updateEnquiry,
  deleteEnquiry,
  createQuotation,
  updateQuotation,
  deleteQuotation,
  createPayment,
  updatePayment,
  deletePayment,
  createCall,
  deleteCall,
  uploadDocument,
  uploadEvidence,
  downloadDocument,
  downloadEvidence,
  downloadInvoice,
}
