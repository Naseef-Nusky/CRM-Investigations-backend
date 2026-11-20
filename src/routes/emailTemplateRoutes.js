const express = require('express')
const c = require('../controllers/emailController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createTemplateSchema,
  updateTemplateSchema,
} = require('../validators/emailValidators')

const router = express.Router()
router.use(authenticate)

router.get('/', authorize(...STAFF_ROLES), c.listTemplates)
router.get('/:id', authorize(...STAFF_ROLES), validate(idParamSchema), c.getTemplate)
router.post('/', authorize(...ADMIN_ROLES), validate(createTemplateSchema), c.createTemplate)
router.patch('/:id', authorize(...ADMIN_ROLES), validate(updateTemplateSchema), c.updateTemplate)
router.delete('/:id', authorize(...ADMIN_ROLES), validate(idParamSchema), c.deleteTemplate)

module.exports = router
