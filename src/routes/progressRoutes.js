const express = require('express')
const c = require('../controllers/progressController')
const { validate } = require('../middleware/validate')
const { authorize, STAFF_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const { progressCreateSchema } = require('../validators/investigationValidators')

// Mounted at /api/investigations/:id/progress
const router = express.Router({ mergeParams: true })
const roles = [...STAFF_ROLES, 'INVESTIGATOR']

router.get('/', authorize(...roles), validate(idParamSchema), c.listProgress)
router.post('/', authorize(...roles), validate(progressCreateSchema), c.addProgress)

module.exports = router
