const express = require('express')
const c = require('../controllers/emailController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createEmailSchema,
  previewEmailSchema,
  listEmailsSchema,
} = require('../validators/emailValidators')

const router = express.Router()
router.use(authenticate, authorize(...STAFF_ROLES))

router.get('/', validate(listEmailsSchema), c.listEmails)
router.post('/preview', validate(previewEmailSchema), c.previewEmail)
router.get('/:id', validate(idParamSchema), c.getEmail)
router.post('/', validate(createEmailSchema), c.createEmail)

module.exports = router
