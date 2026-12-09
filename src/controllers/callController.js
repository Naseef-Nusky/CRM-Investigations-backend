const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')

async function listCalls(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page || 1))
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)))
    const q = (req.query.q || '').trim()
    const where = {}

    if (req.query.clientId) where.clientId = req.query.clientId
    if (req.query.investigationId) where.investigationId = req.query.investigationId
    if (req.query.callbacks === 'true') {
      where.followUpAt = { lte: new Date() }
      where.outcome = { in: ['FOLLOW_UP_REQUIRED', 'AWAITING_CLIENT_DECISION', 'NO_ANSWER', 'VOICEMAIL_LEFT'] }
    }
    if (q) {
      where.OR = [
        { telephone: { contains: q } },
        { personSpokenTo: { contains: q } },
        { purpose: { contains: q } },
        { notes: { contains: q } },
        { client: { fullName: { contains: q } } },
      ]
    }

    const [total, calls] = await Promise.all([
      prisma.callLog.count({ where }),
      prisma.callLog.findMany({
        where,
        include: {
          handler: { select: { id: true, firstName: true, lastName: true } },
          client: { select: { id: true, reference: true, fullName: true, telephone: true } },
          investigation: { select: { id: true, reference: true } },
        },
        orderBy: { contactedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ])

    res.json({
      success: true,
      data: {
        calls,
        pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      },
    })
  } catch (err) {
    next(err)
  }
}

async function getCall(req, res, next) {
  try {
    const call = await prisma.callLog.findUnique({
      where: { id: req.params.id },
      include: {
        handler: { select: { id: true, firstName: true, lastName: true } },
        client: true,
        investigation: { select: { id: true, reference: true, status: true } },
      },
    })
    if (!call) {
      return res.status(404).json({ success: false, message: 'Call not found' })
    }
    res.json({ success: true, data: { call } })
  } catch (err) {
    next(err)
  }
}

function mapCallData(body, handlerId) {
  return {
    direction: body.direction,
    contactedAt: body.contactedAt ? new Date(body.contactedAt) : undefined,
    handlerId,
    telephone: body.telephone || null,
    personSpokenTo: body.personSpokenTo || null,
    clientId: body.clientId || null,
    investigationId: body.investigationId || null,
    purpose: body.purpose || null,
    servicesDiscussed: body.servicesDiscussed || null,
    quotationDetails: body.quotationDetails || null,
    clientDecision: body.clientDecision || null,
    notes: body.notes || null,
    actionsAgreed: body.actionsAgreed || null,
    followUpAt: body.followUpAt ? new Date(body.followUpAt) : null,
    outcome: body.outcome,
    contactOrigin: body.contactOrigin || null,
  }
}

async function createCall(req, res, next) {
  try {
    const data = mapCallData(req.body, req.user.id)
    if (!data.contactedAt) data.contactedAt = new Date()

    const call = await prisma.callLog.create({
      data,
      include: {
        handler: { select: { id: true, firstName: true, lastName: true } },
        client: { select: { id: true, reference: true, fullName: true } },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'CALL_CREATED',
      entityType: 'CallLog',
      entityId: call.id,
      req,
    })

    res.status(201).json({ success: true, data: { call } })
  } catch (err) {
    next(err)
  }
}

async function updateCall(req, res, next) {
  try {
    const existing = await prisma.callLog.findUnique({ where: { id: req.params.id } })
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Call not found' })
    }

    const data = mapCallData({ ...existing, ...req.body }, existing.handlerId)
    delete data.handlerId
    if (req.body.contactedAt) data.contactedAt = new Date(req.body.contactedAt)
    if (req.body.followUpAt === null) data.followUpAt = null
    else if (req.body.followUpAt) data.followUpAt = new Date(req.body.followUpAt)

    const call = await prisma.callLog.update({
      where: { id: req.params.id },
      data,
      include: {
        handler: { select: { id: true, firstName: true, lastName: true } },
        client: { select: { id: true, reference: true, fullName: true } },
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: 'CALL_UPDATED',
      entityType: 'CallLog',
      entityId: call.id,
      req,
    })

    res.json({ success: true, data: { call } })
  } catch (err) {
    next(err)
  }
}

async function deleteCall(req, res, next) {
  try {
    const existing = await prisma.callLog.findUnique({ where: { id: req.params.id } })
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Call not found' })
    }

    await prisma.callLog.delete({ where: { id: existing.id } })

    await writeAudit({
      userId: req.user.id,
      action: 'CALL_DELETED',
      entityType: 'CallLog',
      entityId: existing.id,
      req,
      metadata: {
        outcome: existing.outcome,
        clientId: existing.clientId,
        telephone: existing.telephone,
      },
    })

    res.json({ success: true, message: 'Call deleted' })
  } catch (err) {
    next(err)
  }
}

module.exports = { listCalls, getCall, createCall, updateCall, deleteCall }
