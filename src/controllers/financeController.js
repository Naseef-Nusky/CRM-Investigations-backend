const prisma = require('../lib/prisma')
const basePrisma = prisma.basePrisma
const { writeAudit } = require('../lib/audit')
const { toCsv, toDate } = require('../lib/http')
const { fmtDateUK, fmtDateTimeUK, fmtMoney, labelStatus } = require('../lib/format')
const {
  REVENUE_STATUSES,
  UNPAID_INVOICE_STATUSES,
  startOfDay,
  startOfWeek,
  startOfMonth,
  revenueSnapshot,
  outstandingInvoiceStats,
} = require('../lib/revenue')

function pad(n) {
  return String(n).padStart(2, '0')
}

function bucketKey(date, period) {
  const d = period === 'weekly' ? startOfWeek(date) : period === 'monthly' ? startOfMonth(date) : startOfDay(date)
  const base = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
  return period === 'monthly' ? base : `${base}-${pad(d.getDate())}`
}

function defaultFrom(period, now) {
  const d = startOfDay(now)
  if (period === 'weekly') {
    d.setTime(startOfWeek(now).getTime())
    d.setDate(d.getDate() - 7 * 11)
  } else if (period === 'monthly') {
    d.setTime(startOfMonth(now).getTime())
    d.setMonth(d.getMonth() - 11)
  } else {
    d.setDate(d.getDate() - 29)
  }
  return d
}

function dateRange(query, period = 'daily') {
  const now = new Date()
  const from = toDate(query.from) || defaultFrom(period, now)
  let to = toDate(query.to)
  if (to) {
    // treat a bare "to" date as inclusive of that whole day
    to = new Date(to)
    if (/^\d{4}-\d{2}-\d{2}$/.test(query.to)) to.setDate(to.getDate() + 1)
  } else {
    to = new Date(now.getTime() + 1000)
  }
  return { from, to }
}

async function getSummary(req, res) {
  const period = req.query.period || 'daily'
  const { from, to } = dateRange(req.query, period)

  const [payments, refunds, outstandingAgg, outstandingInvoices, snapshot] = await Promise.all([
    prisma.payment.findMany({
      where: { status: { in: REVENUE_STATUSES }, receivedAt: { gte: from, lt: to } },
      include: { investigation: { select: { service: { select: { id: true, name: true } } } } },
      orderBy: { receivedAt: 'asc' },
    }),
    prisma.payment.aggregate({
      _sum: { amount: true },
      _count: true,
      where: { status: 'REFUND', receivedAt: { gte: from, lt: to } },
    }),
    outstandingInvoiceStats(),
    prisma.invoice.findMany({
      where: { paymentStatus: { in: UNPAID_INVOICE_STATUSES } },
      include: {
        client: { select: { id: true, fullName: true } },
        investigation: { select: { id: true, reference: true } },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
    }),
    revenueSnapshot(),
  ])

  const buckets = {}
  const byService = {}
  let total = 0
  for (const p of payments) {
    const key = bucketKey(p.receivedAt, period)
    buckets[key] = buckets[key] || { period: key, total: 0, count: 0 }
    buckets[key].total += p.amount
    buckets[key].count += 1
    total += p.amount

    const name = p.investigation?.service?.name || 'Unallocated / no service'
    byService[name] = byService[name] || { service: name, total: 0, count: 0 }
    byService[name].total += p.amount
    byService[name].count += 1
  }

  const round = (n) => Math.round(n * 100) / 100
  res.json({
    success: true,
    data: {
      period,
      range: { from, to },
      totalRevenue: round(total),
      paymentCount: payments.length,
      revenue: Object.values(buckets).map((b) => ({ ...b, total: round(b.total) })),
      byService: Object.values(byService)
        .map((s) => ({ ...s, total: round(s.total) }))
        .sort((a, b) => b.total - a.total),
      outstandingInvoices: { ...outstandingAgg, invoices: outstandingInvoices },
      refunds: { total: round(refunds._sum.amount || 0), count: refunds._count },
      snapshot,
    },
  })
}

async function exportCsv(req, res) {
  const type = req.query.type || 'payments'
  const { from, to } = dateRange(req.query)
  const org = await basePrisma.organization.findUnique({
    where: { id: req.user.organizationId },
    select: { name: true, slug: true },
  })
  let csv
  let filename

  if (type === 'invoices') {
    const invoices = await prisma.invoice.findMany({
      where: { createdAt: { gte: from, lt: to } },
      include: {
        client: { select: { reference: true, fullName: true, email: true } },
        investigation: { select: { reference: true, service: { select: { name: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    })
    csv = toCsv(
      [
        'Invoice Number',
        'Invoice Date',
        'Client ID',
        'Client Name',
        'Client Email',
        'Case Reference',
        'Service',
        'Amount (GBP)',
        'Payment Status',
        'Payment Date',
      ],
      invoices.map((i) => [
        i.invoiceNumber,
        fmtDateUK(i.createdAt),
        i.client?.reference || '',
        i.client?.fullName || '',
        i.client?.email || '',
        i.investigation?.reference || '',
        i.investigation?.service?.name || '',
        fmtMoney(i.amount),
        labelStatus(i.paymentStatus),
        fmtDateUK(i.paymentDate),
      ])
    )
    filename = `invoices-${fmtDateUK(new Date()).replace(/\//g, '-')}.csv`
  } else {
    const payments = await prisma.payment.findMany({
      where: { receivedAt: { gte: from, lt: to } },
      include: {
        client: { select: { reference: true, fullName: true, email: true } },
        investigation: { select: { reference: true, service: { select: { name: true } } } },
      },
      orderBy: { receivedAt: 'asc' },
    })
    csv = toCsv(
      [
        'Received At',
        'Client ID',
        'Client Name',
        'Client Email',
        'Case Reference',
        'Service',
        'Amount (GBP)',
        'Status',
        'Method',
        'Terminal Reference',
        'Notes',
      ],
      payments.map((p) => [
        fmtDateTimeUK(p.receivedAt),
        p.client?.reference || '',
        p.client?.fullName || '',
        p.client?.email || '',
        p.investigation?.reference || '',
        p.investigation?.service?.name || '',
        fmtMoney(p.amount),
        labelStatus(p.status),
        p.method || '',
        p.terminalReference || '',
        p.notes || '',
      ])
    )
    filename = `payments-${fmtDateUK(new Date()).replace(/\//g, '-')}.csv`
  }

  await writeAudit({
    userId: req.user.id,
    action: 'FINANCE_EXPORTED',
    entityType: 'Finance',
    req,
    metadata: { type, from, to, organization: org?.slug },
  })
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  res.setHeader('Cache-Control', 'private, no-store')
  res.send(csv)
}

module.exports = { getSummary, exportCsv }
