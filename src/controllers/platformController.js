const prisma = require('../lib/prisma')
const basePrisma = prisma.basePrisma
const { httpError, parsePagination, paginationMeta, toDate } = require('../lib/http')
const { writeAudit } = require('../lib/audit')
const {
  signAccessToken,
  signRefreshToken,
  hashToken,
  getRefreshExpiryDate,
} = require('../lib/tokens')
const { publicUser } = require('./authController')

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

async function requireCompany(orgId) {
  const org = await basePrisma.organization.findFirst({
    where: { id: orgId, isPlatform: false },
  })
  if (!org) throw httpError(404, 'Company not found')
  return org
}

const COOKIE_OPTS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/api/auth',
  maxAge: 7 * 24 * 60 * 60 * 1000,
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
      where: { id: req.params.id, isPlatform: false },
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

async function updateOrganization(req, res, next) {
  try {
    const org = await basePrisma.organization.findFirst({
      where: { id: req.params.id, isPlatform: false },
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
      where: { id: req.params.id, isPlatform: false },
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
      where: { id: req.params.id, isPlatform: false },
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
    const user = await basePrisma.user.findFirst({
      where: {
        id: req.params.userId,
        organizationId: req.params.id,
        organization: { isPlatform: false },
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
      metadata: { targetOrganizationId: req.params.id, targetUserId: user.id, isActive },
    })

    res.json({ success: true, data: { user: updated } })
  } catch (err) {
    next(err)
  }
}

async function getCrm(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const [clients, cases, enquiries, payments, quotations] = await Promise.all([
      basePrisma.client.findMany({
        where: { organizationId: org.id },
        orderBy: { updatedAt: 'desc' },
        take: 100,
        select: {
          id: true,
          fullName: true,
          email: true,
          telephone: true,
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
        take: 100,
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
        take: 50,
        include: {
          client: { select: { id: true, fullName: true } },
        },
      }),
      basePrisma.payment.findMany({
        where: { organizationId: org.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: {
          client: { select: { id: true, fullName: true } },
          investigation: { select: { id: true, reference: true } },
        },
      }),
      basePrisma.quotation.findMany({
        where: { organizationId: org.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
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
    ])

    res.json({
      success: true,
      data: {
        organizationId: org.id,
        clients,
        cases,
        enquiries,
        payments,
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

async function updateClient(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const client = await basePrisma.client.findFirst({
      where: { id: req.params.clientId, organizationId: org.id },
    })
    if (!client) throw httpError(404, 'Client not found')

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
      if (req.body[key] !== undefined) {
        const value = req.body[key]
        data[key] = value === '' || value === null ? null : String(value)
      }
    }
    if (data.fullName !== undefined && !String(data.fullName || '').trim()) {
      throw httpError(400, 'Full name is required')
    }
    if (data.fullName) data.fullName = data.fullName.trim()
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

async function openCompanyCrm(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const orgInclude = {
      organization: {
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          trialEndsAt: true,
          plan: true,
          isPlatform: true,
        },
      },
    }
    let target = null
    for (const role of ['SUPER_ADMIN', 'MANAGEMENT', 'OFFICE_ADMIN']) {
      target = await basePrisma.user.findFirst({
        where: { organizationId: org.id, isActive: true, role },
        orderBy: { createdAt: 'asc' },
        include: orgInclude,
      })
      if (target) break
    }
    if (!target) throw httpError(404, 'No active staff user found to open this company CRM')

    const supportClaims = {
      platformSupport: true,
      supportBy: req.user.id,
    }
    const accessToken = signAccessToken(target, supportClaims)
    const refreshToken = signRefreshToken(target, supportClaims)

    await basePrisma.refreshToken.create({
      data: {
        tokenHash: hashToken(refreshToken),
        userId: target.id,
        expiresAt: getRefreshExpiryDate(),
      },
    })

    res.cookie('refreshToken', refreshToken, COOKIE_OPTS)

    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_OPEN_COMPANY_CRM',
      entityType: 'Organization',
      entityId: org.id,
      req,
      organizationId: req.user.organizationId,
      metadata: {
        targetOrganizationId: org.id,
        targetUserId: target.id,
        targetEmail: target.email,
      },
    })

    const frontendUrl = (process.env.COMPANY_FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '')
    res.json({
      success: true,
      data: {
        accessToken,
        user: {
          ...publicUser(target),
          platformSupport: true,
          supportBy: req.user.id,
        },
        frontendUrl: `${frontendUrl}/?supportToken=${encodeURIComponent(accessToken)}`,
      },
    })
  } catch (err) {
    next(err)
  }
}

module.exports = {
  overview,
  listOrganizations,
  getOrganization,
  updateOrganization,
  setStatus,
  extendTrial,
  setUserActive,
  getCrm,
  updateClient,
  updateCase,
  openCompanyCrm,
}
