const express = require('express')
const dashboardController = require('../controllers/dashboardController')
const { authenticate, authorize, STAFF_ROLES } = require('../middleware/auth')

const router = express.Router()

router.get(
  '/',
  authenticate,
  authorize(...STAFF_ROLES),
  dashboardController.getDashboard
)

router.get(
  '/search',
  authenticate,
  authorize(...STAFF_ROLES),
  dashboardController.globalSearch
)

router.get(
  '/services',
  authenticate,
  authorize(...STAFF_ROLES, 'INVESTIGATOR'),
  dashboardController.listServices
)

router.get(
  '/investigator',
  authenticate,
  authorize('INVESTIGATOR', 'SUPER_ADMIN', 'MANAGEMENT'),
  dashboardController.investigatorDashboard
)

module.exports = router
