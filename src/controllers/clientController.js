const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { nextClientReference } = require('../lib/caseRef')
const { loadClientForUser } = require('../lib/clientAccess')
const { deleteClientWithRelations } = require('../lib/deleteClient')

function normalizeEmail(email) {
  if (!email || email === '') return null
  return email.toLowerCase().trim()
}

async function findDuplicates({ fullName, email, telephone, excludeId }) {
  const or = []
  if (email) or.push({ email: normalizeEmail(email) })
  if (telephone) or.push({ telephone: telephone.trim() })
  if (fullName) {
    or.push({
      fullName: { equals: fullName.trim() },
    })
  }
  if (!or.length) return []

  return prisma.client.findMany({
    where: {
      AND: [
        { OR: or },
        excludeId ? { id: { not: excludeId } } : {},
      ],
    },
    select: {
      id: true,
      reference: true,
      fullName: true,
      email: true,
      telephone: true,
    },
    take: 10,
  })
}

async function listClients(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page || 1))
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)))
    const q = (req.query.q || '').trim()

    const where = q
      ? {
          OR: [
            { reference: { contains: q } },
            { fullName: { contains: q } },
            { email: { contains: q } },
            { telephone: { contains: q } },
            { postcode: { contains: q } },
          ],
        }
      : {}

    const [total, clients] = await Promise.all([
      prisma.client.count({ where }),
      prisma.client.findMany({
        where,
        include: {
          owner: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          _count: {
            select: { investigations: true, callLogs: true, enquiries: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ])

    res.json({
      success: true,
      data: {
        clients,
        pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      },
    })
  } catch (err) {
    next(err)
  }
}

async function getClient(req, res, next) {
  try {
    const scoped = await loadClientForUser(req, req.params.id, { select: { id: true } })
    const client = await prisma.client.findUnique({
      where: { id: scoped.id },
      include: {
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        enquiries: {
          include: { service: true, handler: { select: { firstName: true, lastName: true } } },
          orderBy: { createdAt: 'desc' },
        },
        callLogs: {
          include: { handler: { select: { firstName: true, lastName: true } } },
          orderBy: { contactedAt: 'desc' },
          take: 50,
        },
        investigations: {
          include: { service: true },
          orderBy: { createdAt: 'desc' },
        },
        serviceDiscussions: {
          include: { service: true },
          orderBy: { createdAt: 'desc' },
        },
      },
    })

    if (!client) {
      return res.status(404).json({ success: false, message: 'Client not found' })
    }

    res.json({ success: true, data: { client } })
  } catch (err) {
    next(err)
  }
}

async function createClient(req, res, next) {
  try {
    const email = normalizeEmail(req.body.email)
    const duplicates = await findDuplicates({
      fullName: req.body.fullName,
      email,
      telephone: req.body.telephone,
    })

    if (duplicates.length && req.query.force !== 'true') {
      return res.status(409).json({
        success: false,
        message: 'Potential duplicate client records found',
        data: { duplicates },
      })
    }

    let client
    for (let attempt = 0; attempt < 5 && !client; attempt += 1) {
      try {
        client = await prisma.client.create({
          data: {
            reference: await nextClientReference(req.user.organizationId),
            fullName: req.body.fullName.trim(),
            addressLine1: req.body.addressLine1 || null,
            addressLine2: req.body.addressLine2 || null,
            city: req.body.city || null,
            postcode: req.body.postcode || null,
            country: req.body.country || 'United Kingdom',
            telephone: req.body.telephone || null,
            email,
            enquirySource: req.body.enquirySource || null,
            notes: req.body.notes || null,
            ownerId: req.body.ownerId || req.user.id,
            initialContactAt: req.body.initialContactAt
              ? new Date(req.body.initialContactAt)
              : new Date(),
          },
          include: {
            owner: {
              select: { id: true, firstName: true, lastName: true },
            },
          },
        })
      } catch (err) {
        if (err.code !== 'P2002' || attempt === 4) throw err
      }
    }

    await writeAudit({
      userId: req.user.id,
      action: 'CLIENT_CREATED',
      entityType: 'Client',
      entityId: client.id,
      req,
      metadata: { reference: client.reference },
    })

    res.status(201).json({
      success: true,
      data: { client, duplicatesIgnored: duplicates.length > 0 },
    })
  } catch (err) {
    next(err)
  }
}

async function updateClient(req, res, next) {
  try {
    const existing = await loadClientForUser(req, req.params.id)

    const email =
      req.body.email !== undefined ? normalizeEmail(req.body.email) : undefined

    if (req.body.fullName || email || req.body.telephone) {
      const duplicates = await findDuplicates({
        fullName: req.body.fullName || existing.fullName,
        email: email !== undefined ? email : existing.email,
        telephone: req.body.telephone !== undefined ? req.body.telephone : existing.telephone,
        excludeId: existing.id,
      })
      if (duplicates.length && req.query.force !== 'true') {
        return res.status(409).json({
          success: false,
          message: 'Potential duplicate client records found',
          data: { duplicates },
        })
      }
    }

    const data = { ...req.body }
    delete data.reference
    delete data.id
    if (email !== undefined) data.email = email
    if (data.initialContactAt) data.initialContactAt = new Date(data.initialContactAt)

    const client = await prisma.client.update({
      where: { id: existing.id },
      data,
      include: {
        owner: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'CLIENT_UPDATED',
      entityType: 'Client',
      entityId: client.id,
      req,
      metadata: { reference: client.reference },
    })

    res.json({ success: true, data: { client } })
  } catch (err) {
    next(err)
  }
}

async function checkDuplicates(req, res, next) {
  try {
    const duplicates = await findDuplicates({
      fullName: req.query.fullName,
      email: req.query.email,
      telephone: req.query.telephone,
      excludeId: req.query.excludeId,
    })
    res.json({ success: true, data: { duplicates } })
  } catch (err) {
    next(err)
  }
}

async function deleteClient(req, res, next) {
  try {
    const existing = await loadClientForUser(req, req.params.id)
    const caseCount = await prisma.investigation.count({ where: { clientId: existing.id } })

    await prisma.$transaction((tx) =>
      deleteClientWithRelations(tx, {
        clientId: existing.id,
        organizationId: req.user.organizationId,
      })
    )

    await writeAudit({
      userId: req.user.id,
      action: 'CLIENT_DELETED',
      entityType: 'Client',
      entityId: existing.id,
      req,
      metadata: { reference: existing.reference, fullName: existing.fullName, caseCount },
    })

    res.json({ success: true, message: 'Client deleted' })
  } catch (err) {
    next(err)
  }
}

module.exports = {
  listClients,
  getClient,
  createClient,
  updateClient,
  deleteClient,
  checkDuplicates,
}
