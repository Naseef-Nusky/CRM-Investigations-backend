const express = require('express')
const c = require('../controllers/investigatorController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createInvestigatorSchema,
  updateProfileSchema,
} = require('../validators/investigatorValidators')

const router = express.Router()
router.use(authenticate)

router.get('/', authorize(...STAFF_ROLES), c.listInvestigators)
router.post('/', authorize(...ADMIN_ROLES), validate(createInvestigatorSchema), c.createInvestigator)
router.get('/:id', authorize(...STAFF_ROLES), validate(idParamSchema), c.getInvestigator)
router.patch(
  '/:id/profile',
  authorize(...ADMIN_ROLES, 'INVESTIGATOR'),
  validate(updateProfileSchema),
  c.updateProfile
)

module.exports = router
