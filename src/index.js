require('dotenv').config()

const express = require('express')
const cors = require('cors')
const helmet = require('helmet')
const cookieParser = require('cookie-parser')
const rateLimit = require('express-rate-limit')

const { notFound, errorHandler } = require('./middleware/errorHandler')
const authRoutes = require('./routes/authRoutes')
const clientRoutes = require('./routes/clientRoutes')
const callRoutes = require('./routes/callRoutes')
const enquiryRoutes = require('./routes/enquiryRoutes')
const dashboardRoutes = require('./routes/dashboardRoutes')
const serviceRoutes = require('./routes/serviceRoutes')
const discussionRoutes = require('./routes/discussionRoutes')
const quotationRoutes = require('./routes/quotationRoutes')
const paymentRoutes = require('./routes/paymentRoutes')
const invoiceRoutes = require('./routes/invoiceRoutes')
const investigationRoutes = require('./routes/investigationRoutes')
const documentRoutes = require('./routes/documentRoutes')
const reportRoutes = require('./routes/reportRoutes')
const emailRoutes = require('./routes/emailRoutes')
const emailTemplateRoutes = require('./routes/emailTemplateRoutes')
const cognitoRoutes = require('./routes/cognitoRoutes')
const investigatorRoutes = require('./routes/investigatorRoutes')
const reminderRoutes = require('./routes/reminderRoutes')
const financeRoutes = require('./routes/financeRoutes')
const notificationRoutes = require('./routes/notificationRoutes')
const platformRoutes = require('./routes/platformRoutes')

const app = express()
const PORT = process.env.PORT || 5001

const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)

app.set('trust proxy', 1)
app.use(helmet())
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true)
      }
      return callback(new Error('Not allowed by CORS'))
    },
    credentials: true,
  })
)
app.use(express.json({ limit: '10mb' }))
app.use(cookieParser())

app.use(
  '/api',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 500,
    standardHeaders: true,
    legacyHeaders: false,
  })
)

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    message: 'Bespoke Investigation CRM API is running',
    phase: '1-9',
  })
})

app.use('/api/auth', authRoutes)
app.use('/api/clients', clientRoutes)
app.use('/api/calls', callRoutes)
app.use('/api/enquiries', enquiryRoutes)
app.use('/api/dashboard', dashboardRoutes)
app.use('/api/services', serviceRoutes)
app.use('/api/discussions', discussionRoutes)
app.use('/api/quotations', quotationRoutes)
app.use('/api/payments', paymentRoutes)
app.use('/api/invoices', invoiceRoutes)
app.use('/api/investigations', investigationRoutes)
app.use('/api/documents', documentRoutes)
app.use('/api/reports', reportRoutes)
app.use('/api/emails', emailRoutes)
app.use('/api/email-templates', emailTemplateRoutes)
app.use('/api/cognito', cognitoRoutes)
app.use('/api/investigators', investigatorRoutes)
app.use('/api/reminders', reminderRoutes)
app.use('/api/finance', financeRoutes)
app.use('/api/notifications', notificationRoutes)
app.use('/api/organization', require('./routes/organizationRoutes'))
app.use('/api/platform', platformRoutes)

// NOTE: uploads/ is intentionally NOT served statically. Files (documents, evidence,
// invoices, reports) are only available through authenticated download endpoints.

app.use(notFound)
app.use(errorHandler)

async function checkDatabase() {
  const prisma = require('./lib/prisma')
  const dbUrl = process.env.DATABASE_URL || ''
  let host = 'unknown'
  try {
    host = new URL(dbUrl.replace(/^postgresql:/, 'http:')).hostname
  } catch {
    // ignore parse errors — still try to connect
  }

  try {
    await prisma.basePrisma.$queryRaw`SELECT 1`
    console.log(`Database: CONNECTED OK (${host})`)
    return true
  } catch (err) {
    console.error('Database: CONNECT FAILED')
    console.error(err.message)
    return false
  }
}

async function start() {
  const dbOk = await checkDatabase()
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`)
    if (!dbOk) {
      console.error('Warning: API started but database is not reachable')
    } else {
      try {
        const { startReminderWorker } = require('./lib/reminderWorker')
        startReminderWorker()
      } catch (err) {
        console.error('Reminder worker failed to start:', err.message)
      }
    }
  })
}

start()
