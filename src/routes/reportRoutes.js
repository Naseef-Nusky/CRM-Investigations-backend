const express = require('express')
const c = require('../controllers/reportController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createReportSchema,
  updateReportSchema,
  reviewSchema,
  approveSchema,
  sendReportSchema,
  listReportsSchema,
} = require('../validators/reportValidators')

const router = express.Router()
router.use(authenticate)

const readers = authorize(...STAFF_ROLES, 'INVESTIGATOR')
const authors = authorize('INVESTIGATOR', ...ADMIN_ROLES)
const reviewers = authorize(...ADMIN_ROLES)
const delivery = authorize(...ADMIN_ROLES, 'OFFICE_ADMIN')

router.get('/', readers, validate(listReportsSchema), c.listReports)
router.get('/:id', readers, validate(idParamSchema), c.getReport)
router.get('/:id/download', readers, validate(idParamSchema), c.downloadReport)
router.post('/', authors, validate(createReportSchema), c.createReport)
router.patch('/:id', authors, validate(updateReportSchema), c.updateReport)
router.post('/:id/submit', authors, validate(idParamSchema), c.submitReport)
router.post('/:id/approve', reviewers, validate(approveSchema), c.approveReport)
router.post('/:id/reject', reviewers, validate(reviewSchema), c.rejectReport)
router.post('/:id/request-amendments', reviewers, validate(reviewSchema), c.requestAmendments)
router.post('/:id/send', delivery, validate(sendReportSchema), c.markSent)
router.post('/:id/complete', delivery, validate(idParamSchema), c.completeCase)

module.exports = router
