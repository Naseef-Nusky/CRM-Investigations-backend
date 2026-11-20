const express = require('express')
const c = require('../controllers/financeController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize } = require('../middleware/auth')
const { summarySchema, exportSchema } = require('../validators/financeValidators')

const router = express.Router()
router.use(authenticate, authorize('SUPER_ADMIN', 'MANAGEMENT', 'ACCOUNTS'))

router.get('/summary', validate(summarySchema), c.getSummary)
router.get('/export', validate(exportSchema), c.exportCsv)

module.exports = router
