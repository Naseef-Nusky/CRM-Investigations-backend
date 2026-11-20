const express = require('express')
const c = require('../controllers/discussionController')
const { validate } = require('../middleware/validate')
const { authenticate, authorize, STAFF_ROLES } = require('../middleware/auth')
const { idParamSchema } = require('../validators/common')
const {
  createDiscussionSchema,
  updateDiscussionSchema,
  listDiscussionsSchema,
} = require('../validators/discussionValidators')

const router = express.Router()
router.use(authenticate, authorize(...STAFF_ROLES))

router.get('/', validate(listDiscussionsSchema), c.listDiscussions)
router.get('/:id', validate(idParamSchema), c.getDiscussion)
router.post('/', validate(createDiscussionSchema), c.createDiscussion)
router.patch('/:id', validate(updateDiscussionSchema), c.updateDiscussion)

module.exports = router
