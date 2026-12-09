const express = require('express')
const callController = require('../controllers/callController')
const { validate } = require('../middleware/validate')
const {
  createCallSchema,
  updateCallSchema,
  listCallsSchema,
} = require('../validators/callValidators')
const { idParamSchema } = require('../validators/clientValidators')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')

const router = express.Router()

router.use(authenticate, authorize(...STAFF_ROLES))

router.get('/', validate(listCallsSchema), callController.listCalls)
router.get('/:id', validate(idParamSchema), callController.getCall)
router.post('/', validate(createCallSchema), callController.createCall)
router.patch('/:id', validate(updateCallSchema), callController.updateCall)
router.delete('/:id', authorize(...ADMIN_ROLES), validate(idParamSchema), callController.deleteCall)

module.exports = router
