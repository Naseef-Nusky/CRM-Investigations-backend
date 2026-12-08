const prisma = require('../lib/prisma')
const basePrisma = prisma.basePrisma
const withTenant = prisma.withTenant
const { verifyAccessToken } = require('../lib/tokens')
const { trialStatus } = require('../lib/tenant')

function isPlatformUser(user) {
  return user?.role === 'PLATFORM_ADMIN' || user?.organization?.isPlatform === true
}

async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization
    if (!header || !header.startsWith('Bearer ')) {
      const err = new Error('Authentication required')
      err.status = 401
      throw err
    }

    const token = header.slice(7)
    const payload = verifyAccessToken(token)

    if (payload.type !== 'access') {
      const err = new Error('Invalid token type')
      err.status = 401
      throw err
    }

    const user = await basePrisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        phone: true,
        twoFactorEnabled: true,
        organizationId: true,
        organization: {
          select: {
            id: true,
            name: true,
            slug: true,
            status: true,
            trialEndsAt: true,
            plan: true,
            language: true,
            tradingName: true,
            email: true,
            phone: true,
            isPlatform: true,
          },
        },
      },
    })

    if (!user || !user.isActive) {
      const err = new Error('Account inactive or not found')
      err.status = 401
      throw err
    }

    const platformSupport = Boolean(payload.platformSupport)
    if (!isPlatformUser(user) && !platformSupport) {
      const trial = trialStatus(user.organization)
      if (!trial.ok) {
        const err = new Error(trial.reason)
        err.status = 403
        throw err
      }
    }

    req.user = {
      ...user,
      platformSupport,
      supportBy: payload.supportBy || null,
    }
    withTenant(user.organizationId, () => next())
  } catch (err) {
    if (err.name === 'TokenExpiredError' || err.name === 'JsonWebTokenError') {
      err.status = 401
      err.message = 'Invalid or expired token'
    }
    next(err)
  }
}

function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      const err = new Error('Authentication required')
      err.status = 401
      return next(err)
    }
    if (roles.length && !roles.includes(req.user.role)) {
      const err = new Error('You do not have permission for this action')
      err.status = 403
      return next(err)
    }
    next()
  }
}

function requirePlatformAdmin(req, res, next) {
  if (!req.user) {
    const err = new Error('Authentication required')
    err.status = 401
    return next(err)
  }
  if (req.user.role !== 'PLATFORM_ADMIN' || !req.user.organization?.isPlatform) {
    const err = new Error('Platform admin access required')
    err.status = 403
    return next(err)
  }
  next()
}

const STAFF_ROLES = ['SUPER_ADMIN', 'MANAGEMENT', 'OFFICE_ADMIN', 'ACCOUNTS']
const ADMIN_ROLES = ['SUPER_ADMIN', 'MANAGEMENT']

module.exports = {
  authenticate,
  authorize,
  requirePlatformAdmin,
  isPlatformUser,
  STAFF_ROLES,
  ADMIN_ROLES,
}
