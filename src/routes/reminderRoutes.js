const express = require('express')
const c = require('../controllers/reminderController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createReminderSchema,
  updateReminderSchema,
  listRemindersSchema,
} = require('../validators/reminderValidators')

const router = express.Router()
router.use(authenticate, authorize(...STAFF_ROLES, 'INVESTIGATOR'))

router.get('/', validate(listRemindersSchema), c.listReminders)
router.get('/due', c.listDue)
router.get('/:id', validate(idParamSchema), c.getReminder)
router.post('/', validate(createReminderSchema), c.createReminder)
router.patch('/:id', validate(updateReminderSchema), c.updateReminder)
router.post('/:id/complete', validate(idParamSchema), c.completeReminder)
router.delete('/:id', validate(idParamSchema), c.deleteReminder)

module.exports = router
