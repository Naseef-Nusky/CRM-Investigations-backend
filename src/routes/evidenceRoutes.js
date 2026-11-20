const express = require('express')
const c = require('../controllers/evidenceController')
const { validate } = require('../middleware/validate')
const { authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const { evidenceUpload, withFileCleanup } = require('../lib/upload')
const {
  evidenceParamsSchema,
  evidenceUploadSchema,
} = require('../validators/investigationValidators')

// Mounted at /api/investigations/:id/evidence
const router = express.Router({ mergeParams: true })
const roles = [...STAFF_ROLES, 'INVESTIGATOR']

router.get('/', authorize(...roles), validate(idParamSchema), c.listEvidence)
router.post(
  '/',
  authorize(...roles),
  evidenceUpload.single('file'),
  withFileCleanup(validate(evidenceUploadSchema)),
  c.uploadEvidence
)
router.get('/:evidenceId/download', authorize(...roles), validate(evidenceParamsSchema), c.downloadEvidence)
router.delete('/:evidenceId', authorize(...ADMIN_ROLES), validate(evidenceParamsSchema), c.deleteEvidence)

module.exports = router
