const express = require('express')
const platformController = require('../controllers/platformController')
const { authenticate, requirePlatformAdmin } = require('../middleware/auth')
const { documentUpload, evidenceUpload } = require('../lib/upload')

const router = express.Router()

router.use(authenticate, requirePlatformAdmin)

router.get('/overview', platformController.overview)
router.get('/organizations', platformController.listOrganizations)
router.post('/organizations', platformController.createOrganization)
router.get('/organizations/:id', platformController.getOrganization)
router.patch('/organizations/:id', platformController.updateOrganization)
router.delete('/organizations/:id', platformController.deleteOrganization)
router.post('/organizations/:id/status', platformController.setStatus)
router.post('/organizations/:id/extend-trial', platformController.extendTrial)
router.post('/organizations/:id/users', platformController.createUser)
router.patch('/organizations/:id/users/:userId', platformController.setUserActive)
router.delete('/organizations/:id/users/:userId', platformController.deleteUser)

router.get('/organizations/:id/crm', platformController.getCrm)
router.post('/organizations/:id/crm/clients', platformController.createClient)
router.patch('/organizations/:id/crm/clients/:clientId', platformController.updateClient)
router.delete('/organizations/:id/crm/clients/:clientId', platformController.deleteClient)
router.post('/organizations/:id/crm/cases', platformController.createCase)
router.patch('/organizations/:id/crm/cases/:caseId', platformController.updateCase)
router.delete('/organizations/:id/crm/cases/:caseId', platformController.deleteCase)
router.post('/organizations/:id/crm/enquiries', platformController.createEnquiry)
router.patch('/organizations/:id/crm/enquiries/:enquiryId', platformController.updateEnquiry)
router.delete('/organizations/:id/crm/enquiries/:enquiryId', platformController.deleteEnquiry)
router.post('/organizations/:id/crm/quotations', platformController.createQuotation)
router.patch('/organizations/:id/crm/quotations/:quotationId', platformController.updateQuotation)
router.delete('/organizations/:id/crm/quotations/:quotationId', platformController.deleteQuotation)
router.post('/organizations/:id/crm/payments', platformController.createPayment)
router.patch('/organizations/:id/crm/payments/:paymentId', platformController.updatePayment)
router.delete('/organizations/:id/crm/payments/:paymentId', platformController.deletePayment)
router.post('/organizations/:id/crm/calls', platformController.createCall)
router.delete('/organizations/:id/crm/calls/:callId', platformController.deleteCall)
router.post(
  '/organizations/:id/crm/documents',
  documentUpload.single('file'),
  platformController.uploadDocument
)
router.post(
  '/organizations/:id/crm/evidence',
  evidenceUpload.single('file'),
  platformController.uploadEvidence
)
router.get(
  '/organizations/:id/crm/documents/:documentId/download',
  platformController.downloadDocument
)
router.get(
  '/organizations/:id/crm/evidence/:evidenceId/download',
  platformController.downloadEvidence
)
router.get(
  '/organizations/:id/crm/invoices/:invoiceId/download',
  platformController.downloadInvoice
)

module.exports = router
