const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')

async function listEnquiries(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page || 1))
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)))
    const where = {}
    if (req.query.status) where.status = req.query.status
    if (req.query.clientId) where.clientId = req.query.clientId

    const [total, enquiries] = await Promise.all([
      prisma.enquiry.count({ where }),
      prisma.enquiry.findMany({
        where,
        include: {
          client: { select: { id: true, reference: true, fullName: true, telephone: true, email: true } },
          service: true,
          handler: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ])

    res.json({
      success: true,
      data: {
        enquiries,
        pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      },
    })
  } catch (err) {
    next(err)
  }
}

async function getEnquiry(req, res, next) {
  try {
    const enquiry = await prisma.enquiry.findUnique({
      where: { id: req.params.id },
      include: {
        client: true,
        service: true,
        handler: { select: { id: true, firstName: true, lastName: true } },
        discussions: { include: { service: true } },
        quotations: true,
      },
    })
    if (!enquiry) {
      return res.status(404).json({ success: false, message: 'Enquiry not found' })
    }
    res.json({ success: true, data: { enquiry } })
  } catch (err) {
    next(err)
  }
}

async function createEnquiry(req, res, next) {
  try {
    const client = await prisma.client.findUnique({ where: { id: req.body.clientId } })
    if (!client) {
      return res.status(400).json({ success: false, message: 'Client not found' })
    }

    const enquiry = await prisma.enquiry.create({
      data: {
        clientId: req.body.clientId,
        serviceId: req.body.serviceId || null,
        handlerId: req.user.id,
        summary: req.body.summary,
        status: req.body.status || 'OPEN',
        source: req.body.source || null,
        notes: req.body.notes || null,
      },
      include: {
        client: { select: { id: true, fullName: true } },
        service: true,
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'ENQUIRY_CREATED',
      entityType: 'Enquiry',
      entityId: enquiry.id,
      req,
    })

    res.status(201).json({ success: true, data: { enquiry } })
  } catch (err) {
    next(err)
  }
}

async function updateEnquiry(req, res, next) {
  try {
    const existing = await prisma.enquiry.findUnique({ where: { id: req.params.id } })
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Enquiry not found' })
    }

    const enquiry = await prisma.enquiry.update({
      where: { id: req.params.id },
      data: {
        serviceId: req.body.serviceId !== undefined ? req.body.serviceId : undefined,
        summary: req.body.summary,
        status: req.body.status,
        source: req.body.source,
        notes: req.body.notes,
      },
      include: {
        client: { select: { id: true, fullName: true } },
        service: true,
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'ENQUIRY_UPDATED',
      entityType: 'Enquiry',
      entityId: enquiry.id,
      req,
    })

    res.json({ success: true, data: { enquiry } })
  } catch (err) {
    next(err)
  }
}

async function deleteEnquiry(req, res, next) {
  try {
    const existing = await prisma.enquiry.findUnique({ where: { id: req.params.id } })
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Enquiry not found' })
    }

    await prisma.$transaction(async (tx) => {
      await tx.quotation.deleteMany({ where: { enquiryId: existing.id } })
      await tx.serviceDiscussion.updateMany({
        where: { enquiryId: existing.id },
        data: { enquiryId: null },
      })
      await tx.enquiry.delete({ where: { id: existing.id } })
    })

    await writeAudit({
      userId: req.user.id,
      action: 'ENQUIRY_DELETED',
      entityType: 'Enquiry',
      entityId: existing.id,
      req,
      metadata: { clientId: existing.clientId, summary: existing.summary },
    })

    res.json({ success: true, message: 'Enquiry deleted' })
  } catch (err) {
    next(err)
  }
}

module.exports = { listEnquiries, getEnquiry, createEnquiry, updateEnquiry, deleteEnquiry }
