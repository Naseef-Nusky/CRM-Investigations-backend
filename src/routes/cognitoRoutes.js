const express = require('express')
const c = require('../controllers/cognitoController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createConfigSchema,
  updateConfigSchema,
  listFormsSchema,
  sendFormsSchema,
  webhookSchema,
} = require('../validators/cognitoValidators')

const router = express.Router()

// Public webhook - protected by optional shared secret (X-Cognito-Secret / COGNITO_WEBHOOK_SECRET)
router.post('/webhook', validate(webhookSchema), c.webhook)

router.use(authenticate, authorize(...STAFF_ROLES))

router.get('/forms', validate(listFormsSchema), c.listForms)
router.post('/send-forms', validate(sendFormsSchema), c.sendForms)

router.get('/', c.listConfigs)
router.post('/', authorize(...ADMIN_ROLES), validate(createConfigSchema), c.createConfig)
router.patch('/:id', authorize(...ADMIN_ROLES), validate(updateConfigSchema), c.updateConfig)
router.delete('/:id', authorize(...ADMIN_ROLES), validate(idParamSchema), c.deleteConfig)

module.exports = router
