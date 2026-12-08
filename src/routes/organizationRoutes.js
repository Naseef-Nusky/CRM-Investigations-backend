const express = require('express')
const c = require('../controllers/organizationController')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')

const router = express.Router()
router.use(authenticate)

router.get('/', authorize(...STAFF_ROLES, 'INVESTIGATOR'), c.getOrganization)
router.patch('/', authorize(...ADMIN_ROLES), c.updateOrganization)

module.exports = router
