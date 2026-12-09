const express = require('express')
const c = require('../controllers/quotationController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createQuotationSchema,
  updateQuotationSchema,
  quotationStatusSchema,
  listQuotationsSchema,
} = require('../validators/quotationValidators')

const router = express.Router()
router.use(authenticate, authorize(...STAFF_ROLES))

router.get('/', validate(listQuotationsSchema), c.listQuotations)
router.get('/:id', validate(idParamSchema), c.getQuotation)
router.post('/', validate(createQuotationSchema), c.createQuotation)
router.post('/:id/send', validate(idParamSchema), c.sendQuotation)
router.patch('/:id', validate(updateQuotationSchema), c.updateQuotation)
router.patch('/:id/status', validate(quotationStatusSchema), c.updateQuotationStatus)
router.delete('/:id', authorize(...ADMIN_ROLES), validate(idParamSchema), c.deleteQuotation)

module.exports = router
