const express = require('express')
const c = require('../controllers/documentController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const { documentUpload, withFileCleanup } = require('../lib/upload')
const {
  uploadDocumentSchema,
  listDocumentsSchema,
  updateDocumentSchema,
} = require('../validators/documentValidators')

const router = express.Router()
router.use(authenticate)

router.get('/', authorize(...STAFF_ROLES, 'INVESTIGATOR'), validate(listDocumentsSchema), c.listDocuments)
router.post(
  '/',
  authorize(...STAFF_ROLES),
  documentUpload.single('file'),
  withFileCleanup(validate(uploadDocumentSchema)),
  c.uploadDocument
)
router.patch('/:id', authorize(...STAFF_ROLES), validate(updateDocumentSchema), c.updateDocument)
router.get('/:id/download', authorize(...STAFF_ROLES, 'INVESTIGATOR'), validate(idParamSchema), c.downloadDocument)
router.delete('/:id', authorize(...ADMIN_ROLES), validate(idParamSchema), c.deleteDocument)

module.exports = router
