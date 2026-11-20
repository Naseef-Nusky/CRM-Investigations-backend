const express = require('express')
const c = require('../controllers/paymentController')
const { validate } = require('../middleware/validate')
const { rejectCardData } = require('../middleware/cardGuard')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createPaymentSchema,
  updatePaymentSchema,
  listPaymentsSchema,
} = require('../validators/paymentValidators')

const router = express.Router()
router.use(authenticate, authorize(...STAFF_ROLES))

router.get('/', validate(listPaymentsSchema), c.listPayments)
router.get('/:id', validate(idParamSchema), c.getPayment)
// Card data guard runs BEFORE validation so it is rejected even if the schema would strip it.
router.post('/', rejectCardData, validate(createPaymentSchema), c.createPayment)
router.patch('/:id', rejectCardData, validate(updatePaymentSchema), c.updatePayment)
router.delete('/:id', authorize(...ADMIN_ROLES, 'ACCOUNTS'), validate(idParamSchema), c.deletePayment)

module.exports = router
