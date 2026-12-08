const express = require('express')
const platformController = require('../controllers/platformController')
const { authenticate, requirePlatformAdmin } = require('../middleware/auth')

const router = express.Router()

router.use(authenticate, requirePlatformAdmin)

router.get('/overview', platformController.overview)
router.get('/organizations', platformController.listOrganizations)
router.get('/organizations/:id', platformController.getOrganization)
router.patch('/organizations/:id', platformController.updateOrganization)
router.post('/organizations/:id/status', platformController.setStatus)
router.post('/organizations/:id/extend-trial', platformController.extendTrial)
router.patch('/organizations/:id/users/:userId', platformController.setUserActive)

module.exports = router
