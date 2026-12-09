const express = require('express')
const rateLimit = require('express-rate-limit')
const authController = require('../controllers/authController')
const twoFactorController = require('../controllers/twoFactorController')
const { validate } = require('../middleware/validate')
const {
  loginSchema,
  signupSchema,
  createUserSchema,
} = require('../validators/authValidators')
const {
  authenticate,
  authorize,
  ADMIN_ROLES,
} = require('../middleware/auth')

const router = express.Router()

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many login attempts. Please try again later.',
  },
})

router.post('/signup', loginLimiter, validate(signupSchema), authController.signup)
router.post('/login', loginLimiter, validate(loginSchema), authController.login)
router.post('/refresh', authController.refresh)
router.post('/logout', authController.logout)
router.get('/me', authenticate, authController.me)

router.post('/2fa/setup', authenticate, twoFactorController.setup)
router.post('/2fa/enable', authenticate, twoFactorController.enable)
router.post('/2fa/disable', authenticate, twoFactorController.disable)

router.get(
  '/users',
  authenticate,
  authorize(...ADMIN_ROLES, 'SUPER_ADMIN'),
  authController.listUsers
)
router.post(
  '/users',
  authenticate,
  authorize('SUPER_ADMIN'),
  validate(createUserSchema),
  authController.createUser
)
router.patch(
  '/users/:id',
  authenticate,
  authorize('SUPER_ADMIN', 'MANAGEMENT'),
  authController.setUserActive
)
router.delete(
  '/users/:id',
  authenticate,
  authorize('SUPER_ADMIN'),
  authController.deleteUser
)

module.exports = router
