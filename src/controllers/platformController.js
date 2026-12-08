const prisma = require('../lib/prisma')
const basePrisma = prisma.basePrisma
const { httpError, parsePagination, paginationMeta, toDate } = require('../lib/http')
const { writeAudit } = require('../lib/audit')
const { DEFAULT_CHECKLIST } = require('../lib/checklist')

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
    const [clients, cases, enquiries, payments, quotations, services, investigators] = await Promise.all([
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

async function createClient(req, res, next) {
  try {
    const org = await requireCompany(req.params.id)
    const data = clientFields(req.body, { requireName: true })
    const ownerId = await companyStaffUserId(org.id)
    const client = await basePrisma.client.create({
      data: {
        organizationId: org.id,
        ...data,
        ownerId,
      },
    })
    await writeAudit({
      userId: req.user.id,
      action: 'PLATFORM_CLIENT_CREATE',
      entityType: 'Client',
      entityId: client.id,
      req,
      organizationId: req.user.organizationId,
      metadata: { targetOrganizationId: org.id },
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

module.exports = {
  overview,
  listOrganizations,
  getOrganization,
  updateOrganization,
  setStatus,
  extendTrial,
  setUserActive,
  getCrm,
  createClient,
  updateClient,
  createCase,
  updateCase,
  createEnquiry,
  updateEnquiry,
  createQuotation,
  updateQuotation,
  createPayment,
  updatePayment,
}
