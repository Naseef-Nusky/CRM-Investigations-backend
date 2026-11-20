const prisma = require('./prisma')

const REVENUE_STATUSES = ['PAYMENT_RECEIVED', 'PART_PAYMENT']
const UNPAID_INVOICE_STATUSES = ['AWAITING_PAYMENT', 'OUTSTANDING_BALANCE', 'PART_PAYMENT']

function startOfDay(d = new Date()) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

// Monday-based week start
function startOfWeek(d = new Date()) {
  const x = startOfDay(d)
  const day = (x.getDay() + 6) % 7
  x.setDate(x.getDate() - day)
  return x
}

function startOfMonth(d = new Date()) {
  const x = startOfDay(d)
  x.setDate(1)
  return x
}

async function sumRevenue(from, to) {
  const agg = await prisma.payment.aggregate({
    _sum: { amount: true },
    _count: true,
    where: {
      status: { in: REVENUE_STATUSES },
      receivedAt: { gte: from, ...(to ? { lt: to } : {}) },
    },
  })
  return { total: agg._sum.amount || 0, count: agg._count }
}

async function revenueSnapshot() {
  const now = new Date()
  const [today, week, month] = await Promise.all([
    sumRevenue(startOfDay(now)),
    sumRevenue(startOfWeek(now)),
    sumRevenue(startOfMonth(now)),
  ])
  return { today, week, month }
}

async function outstandingInvoiceStats() {
  const agg = await prisma.invoice.aggregate({
    _sum: { amount: true },
    _count: true,
    where: { paymentStatus: { in: UNPAID_INVOICE_STATUSES } },
  })
  return { count: agg._count, total: agg._sum.amount || 0 }
}

module.exports = {
  REVENUE_STATUSES,
  UNPAID_INVOICE_STATUSES,
  startOfDay,
  startOfWeek,
  startOfMonth,
  sumRevenue,
  revenueSnapshot,
  outstandingInvoiceStats,
}
