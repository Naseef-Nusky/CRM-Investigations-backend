const express = require('express')
const c = require('../controllers/checklistController')
const { validate } = require('../middleware/validate')
const { authorize, STAFF_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  checklistPatchSchema,
  checklistCreateSchema,
} = require('../validators/investigationValidators')

// Mounted at /api/investigations/:id/checklist (authentication applied by parent router)
const router = express.Router({ mergeParams: true })

router.get('/', authorize(...STAFF_ROLES, 'INVESTIGATOR'), validate(idParamSchema), c.listChecklist)
router.post('/', authorize(...STAFF_ROLES), validate(checklistCreateSchema), c.addChecklistItem)
router.patch('/:itemId', authorize(...STAFF_ROLES), validate(checklistPatchSchema), c.patchChecklistItem)

module.exports = router
