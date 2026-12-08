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

router.get('/organizations/:id/crm', platformController.getCrm)
router.patch('/organizations/:id/crm/clients/:clientId', platformController.updateClient)
router.patch('/organizations/:id/crm/cases/:caseId', platformController.updateCase)
router.post('/organizations/:id/open-crm', platformController.openCompanyCrm)

module.exports = router
