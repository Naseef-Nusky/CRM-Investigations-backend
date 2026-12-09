const express = require('express')
const c = require('../controllers/investigationController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES, ADMIN_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createInvestigationSchema,
  updateInvestigationSchema,
  listInvestigationsSchema,
  updateStatusSchema,
  allocateSchema,
  reassignSchema,
  readySchema,
} = require('../validators/investigationValidators')
const checklistRoutes = require('./checklistRoutes')
const progressRoutes = require('./progressRoutes')
const evidenceRoutes = require('./evidenceRoutes')

const router = express.Router()
router.use(authenticate)

const staffOrInvestigator = authorize(...STAFF_ROLES, 'INVESTIGATOR')

router.use('/:id/checklist', checklistRoutes)
router.use('/:id/progress', progressRoutes)
router.use('/:id/evidence', evidenceRoutes)

router.get('/', staffOrInvestigator, validate(listInvestigationsSchema), c.listInvestigations)
router.get('/:id', staffOrInvestigator, validate(idParamSchema), c.getInvestigation)
router.post('/', authorize(...STAFF_ROLES), validate(createInvestigationSchema), c.createInvestigation)
router.patch('/:id', authorize(...STAFF_ROLES), validate(updateInvestigationSchema), c.updateInvestigation)
router.delete('/:id', authorize(...ADMIN_ROLES), validate(idParamSchema), c.deleteInvestigation)
router.patch('/:id/status', staffOrInvestigator, validate(updateStatusSchema), c.updateStatus)
router.post('/:id/ready', authorize(...STAFF_ROLES), validate(readySchema), c.markReady)
router.post('/:id/allocate', authorize(...ADMIN_ROLES), validate(allocateSchema), c.allocateInvestigator)
router.post('/:id/reassign', authorize(...ADMIN_ROLES), validate(reassignSchema), c.reassignInvestigator)
router.post(
  '/:id/acknowledge-instructions',
  staffOrInvestigator,
  validate(idParamSchema),
  c.acknowledgeInstructions
)

module.exports = router
