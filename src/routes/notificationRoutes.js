const express = require('express')
const { authenticate } = require('../middleware/auth')
const c = require('../controllers/notificationController')

const router = express.Router()

router.use(authenticate)
router.get('/', c.listNotifications)
router.post('/read-all', c.markAllRead)
router.post('/:id/read', c.markRead)

module.exports = router
