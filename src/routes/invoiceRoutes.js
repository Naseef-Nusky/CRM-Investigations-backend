const express = require('express')
const c = require('../controllers/invoiceController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createInvoiceSchema,
  updateInvoicePaymentSchema,
  listInvoicesSchema,
} = require('../validators/invoiceValidators')

const router = express.Router()
router.use(authenticate, authorize(...STAFF_ROLES))

router.get('/', validate(listInvoicesSchema), c.listInvoices)
router.get('/:id', validate(idParamSchema), c.getInvoice)
router.get('/:id/download', validate(idParamSchema), c.downloadInvoice)
router.post('/:id/send', validate(idParamSchema), c.sendInvoice)
router.post('/', validate(createInvoiceSchema), c.createInvoice)
router.patch('/:id/payment-status', validate(updateInvoicePaymentSchema), c.updateInvoicePayment)

module.exports = router
