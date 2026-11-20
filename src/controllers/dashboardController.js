const prisma = require('../lib/prisma')
const { revenueSnapshot, outstandingInvoiceStats } = require('../lib/revenue')
const { ACTIVE_CASE_STATUSES } = require('../lib/caseStatus')

async function getDashboard(req, res, next) {
  try {
    const now = new Date()
    const startOfDay = new Date(now)
    startOfDay.setHours(0, 0, 0, 0)

    const sevenDaysAgo = new Date(now)
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)

    const [
      newClients,
      openEnquiries,
      callsToday,
      outstandingCallbacks,
      recentCalls,
      recentClients,
    ] = await Promise.all([
      prisma.client.count({ where: { createdAt: { gte: sevenDaysAgo } } }),
      prisma.enquiry.count({ where: { status: { in: ['OPEN', 'QUOTED'] } } }),
      prisma.callLog.count({ where: { contactedAt: { gte: startOfDay } } }),
      prisma.callLog.count({
        where: {
          followUpAt: { lte: now },
          outcome: {
            in: [
              'FOLLOW_UP_REQUIRED',
              'AWAITING_CLIENT_DECISION',
              'NO_ANSWER',
              'VOICEMAIL_LEFT',
            ],
          },
        },
      }),
      prisma.callLog.findMany({
        take: 8,
        orderBy: { contactedAt: 'desc' },
        include: {
          client: { select: { id: true, fullName: true } },
          handler: { select: { firstName: true, lastName: true } },
        },
      }),
      prisma.client.findMany({
        take: 8,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          fullName: true,
          telephone: true,
          email: true,
          createdAt: true,
          enquirySource: true,
        },
      }),
    ])

    const callbacks = await prisma.callLog.findMany({
      where: {
        followUpAt: { lte: now },
        outcome: {
          in: [
            'FOLLOW_UP_REQUIRED',
            'AWAITING_CLIENT_DECISION',
            'NO_ANSWER',
            'VOICEMAIL_LEFT',
          ],
        },
      },
      take: 10,
      orderBy: { followUpAt: 'asc' },
      include: {
        client: { select: { id: true, fullName: true, telephone: true } },
        handler: { select: { firstName: true, lastName: true } },
      },
    })

    const [
      quotationGroups,
      caseGroups,
      revenue,
      outstandingInvoices,
      pendingPayments,
      workloadGroups,
      investigators,
      myReminders,
    ] = await Promise.all([
      prisma.quotation.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.investigation.groupBy({ by: ['status'], _count: { _all: true } }),
      revenueSnapshot(),
      outstandingInvoiceStats(),
      prisma.payment.count({ where: { status: { in: ['AWAITING_PAYMENT', 'OUTSTANDING_BALANCE'] } } }),
      prisma.investigation.groupBy({
        by: ['assignedInvestigatorId'],
        where: { assignedInvestigatorId: { not: null }, status: { in: ACTIVE_CASE_STATUSES } },
        _count: { _all: true },
      }),
      prisma.user.findMany({
        where: { role: 'INVESTIGATOR', isActive: true },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          investigatorProfile: { select: { availability: true } },
        },
        orderBy: { firstName: 'asc' },
      }),
      prisma.reminder.count({
        where: { userId: req.user.id, completedAt: null, dueAt: { lte: now } },
      }),
    ])

    const quotations = { ISSUED: 0, ACCEPTED: 0, DECLINED: 0, EXPIRED: 0 }
    for (const g of quotationGroups) quotations[g.status] = g._count._all
    quotations.total = Object.values(quotations).reduce((a, b) => a + b, 0)

    const caseStatusCounts = {}
    for (const g of caseGroups) caseStatusCounts[g.status] = g._count._all

    const workloadMap = Object.fromEntries(
      workloadGroups.map((g) => [g.assignedInvestigatorId, g._count._all])
    )
    const investigatorWorkload = investigators.map((u) => ({
      id: u.id,
      name: `${u.firstName} ${u.lastName}`,
      availability: u.investigatorProfile?.availability || null,
      activeCases: workloadMap[u.id] || 0,
    }))

    res.json({
      success: true,
      data: {
        stats: {
          newClients,
          openEnquiries,
          callsToday,
          outstandingCallbacks,
          dueReminders: myReminders,
          readyForAllocation: caseStatusCounts.READY_FOR_ALLOCATION || 0,
          awaitingManagementReview: caseStatusCounts.MANAGEMENT_REVIEW || 0,
        },
        quotations,
        payments: {
          revenueToday: revenue.today.total,
          revenueWeek: revenue.week.total,
          revenueMonth: revenue.month.total,
          paymentsToday: revenue.today.count,
          outstandingInvoices,
          pendingPayments,
        },
        caseStatusCounts,
        investigatorWorkload,
        recentCalls,
        recentClients,
        callbacks,
      },
    })
  } catch (err) {
    next(err)
  }
}

async function globalSearch(req, res, next) {
  try {
    const q = (req.query.q || '').trim()
    if (!q || q.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Search query must be at least 2 characters',
      })
    }

    const [clients, investigations, calls] = await Promise.all([
      prisma.client.findMany({
        where: {
          OR: [
            { fullName: { contains: q } },
            { email: { contains: q } },
            { telephone: { contains: q } },
          ],
        },
        take: 10,
        select: {
          id: true,
          fullName: true,
          email: true,
          telephone: true,
        },
      }),
      prisma.investigation.findMany({
        where: {
          OR: [
            { reference: { contains: q } },
            { client: { fullName: { contains: q } } },
          ],
        },
        take: 10,
        select: {
          id: true,
          reference: true,
          status: true,
          client: { select: { id: true, fullName: true } },
        },
      }),
      prisma.callLog.findMany({
        where: {
          OR: [
            { telephone: { contains: q } },
            { personSpokenTo: { contains: q } },
            { notes: { contains: q } },
          ],
        },
        take: 10,
        select: {
          id: true,
          telephone: true,
          personSpokenTo: true,
          outcome: true,
          contactedAt: true,
          client: { select: { id: true, fullName: true } },
        },
      }),
    ])

    res.json({
      success: true,
      data: { clients, investigations, calls },
    })
  } catch (err) {
    next(err)
  }
}

async function listServices(req, res, next) {
  try {
    const services = await prisma.service.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    })
    res.json({ success: true, data: { services } })
  } catch (err) {
    next(err)
  }
}

async function investigatorDashboard(req, res, next) {
  try {
    const investigations = await prisma.investigation.findMany({
      where: { assignedInvestigatorId: req.user.id },
      include: {
        client: { select: { id: true, fullName: true } },
        service: { select: { id: true, name: true } },
      },
      orderBy: { updatedAt: 'desc' },
    })

    const stats = {
      assigned: investigations.length,
      active: investigations.filter((i) =>
        ['ASSIGNED', 'IN_PROGRESS'].includes(i.status)
      ).length,
      awaitingReport: investigations.filter((i) =>
        ['AWAITING_REPORT', 'AMENDMENTS_REQUIRED'].includes(i.status)
      ).length,
      completed: investigations.filter((i) => i.status === 'COMPLETED').length,
    }

    res.json({
      success: true,
      data: { stats, investigations },
    })
  } catch (err) {
    next(err)
  }
}

module.exports = {
  getDashboard,
  globalSearch,
  listServices,
  investigatorDashboard,
}
