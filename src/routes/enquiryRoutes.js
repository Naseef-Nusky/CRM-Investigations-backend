const express = require('express')
const enquiryController = require('../controllers/enquiryController')
const { validate } = require('../middleware/validate')
const {
  createEnquirySchema,
  updateEnquirySchema,
  listEnquiriesSchema,
} = require('../validators/enquiryValidators')
const { idParamSchema } = require('../validators/clientValidators')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')

const router = express.Router()

router.use(authenticate, authorize(...STAFF_ROLES))

router.get('/', validate(listEnquiriesSchema), enquiryController.listEnquiries)
router.get('/:id', validate(idParamSchema), enquiryController.getEnquiry)
router.post('/', validate(createEnquirySchema), enquiryController.createEnquiry)
router.patch('/:id', validate(updateEnquirySchema), enquiryController.updateEnquiry)
router.delete('/:id', authorize(...ADMIN_ROLES), validate(idParamSchema), enquiryController.deleteEnquiry)

module.exports = router
