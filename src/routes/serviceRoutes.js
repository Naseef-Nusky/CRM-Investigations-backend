const express = require('express')
const c = require('../controllers/serviceController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createServiceSchema,
  updateServiceSchema,
  listServicesSchema,
} = require('../validators/serviceValidators')

const router = express.Router()
router.use(authenticate)

router.get('/', authorize(...STAFF_ROLES, 'INVESTIGATOR'), validate(listServicesSchema), c.listServices)
router.get('/:id', authorize(...STAFF_ROLES, 'INVESTIGATOR'), validate(idParamSchema), c.getService)
// Staff can add a service while creating cases; full edit/remove stays with management.
router.post('/', authorize(...STAFF_ROLES), validate(createServiceSchema), c.createService)
router.patch('/:id', authorize(...ADMIN_ROLES), validate(updateServiceSchema), c.updateService)
router.delete('/:id', authorize(...ADMIN_ROLES), validate(idParamSchema), c.deleteService)

module.exports = router
