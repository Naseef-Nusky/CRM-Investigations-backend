const prisma = require('../lib/prisma')
const {
  hashPassword,
  comparePassword,
  validatePasswordStrength,
} = require('../lib/password')
const {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  hashToken,
  getRefreshExpiryDate,
} = require('../lib/tokens')
const { writeAudit } = require('../lib/audit')

const COOKIE_OPTS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/api/auth',
  maxAge: 7 * 24 * 60 * 60 * 1000,
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    role: user.role,
    phone: user.phone,
    isActive: user.isActive,
    twoFactorEnabled: Boolean(user.twoFactorEnabled),
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } })

    if (!user || !user.isActive) {
      await writeAudit({
        action: 'LOGIN_FAILED',
        req,
        metadata: { email },
      })
      return res.status(401).json({ success: false, message: 'Invalid email or password' })
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      return res.status(423).json({
        success: false,
        message: 'Account temporarily locked due to failed login attempts',
        lockedUntil: user.lockedUntil,
      })
    }

    const valid = await comparePassword(password, user.passwordHash)
    if (!valid) {
      const attempts = user.failedLoginAttempts + 1
      const maxAttempts = Number(process.env.LOCKOUT_ATTEMPTS || 5)
      const lockMinutes = Number(process.env.LOCKOUT_MINUTES || 15)
      const data = { failedLoginAttempts: attempts }
      if (attempts >= maxAttempts) {
        data.lockedUntil = new Date(Date.now() + lockMinutes * 60 * 1000)
        data.failedLoginAttempts = 0
      }
      await prisma.user.update({ where: { id: user.id }, data })
      await writeAudit({
        userId: user.id,
        action: 'LOGIN_FAILED',
        req,
      })
      return res.status(401).json({ success: false, message: 'Invalid email or password' })
    }

    if (user.twoFactorEnabled) {
      const { verifyUserTotp } = require('./twoFactorController')
      if (!req.body.totpCode) {
        return res.status(401).json({
          success: false,
          message: 'Two-factor authentication code required',
          requires2FA: true,
        })
      }
      if (!verifyUserTotp(user, req.body.totpCode)) {
        await writeAudit({ userId: user.id, action: 'LOGIN_2FA_FAILED', req })
        return res.status(401).json({
          success: false,
          message: 'Invalid two-factor authentication code',
          requires2FA: true,
        })
      }
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
      },
    })

    const accessToken = signAccessToken(user)
    const refreshToken = signRefreshToken(user)

    await prisma.refreshToken.create({
      data: {
        tokenHash: hashToken(refreshToken),
        userId: user.id,
        expiresAt: getRefreshExpiryDate(),
      },
    })

    res.cookie('refreshToken', refreshToken, COOKIE_OPTS)

    await writeAudit({
      userId: user.id,
      action: 'LOGIN_SUCCESS',
      req,
    })

    res.json({
      success: true,
      data: {
        accessToken,
        user: publicUser(user),
      },
    })
  } catch (err) {
    next(err)
  }
}

async function refresh(req, res, next) {
  try {
    const token = req.cookies?.refreshToken
    if (!token) {
      return res.status(401).json({ success: false, message: 'Refresh token missing' })
    }

    let payload
    try {
      payload = verifyRefreshToken(token)
    } catch {
      return res.status(401).json({ success: false, message: 'Invalid refresh token' })
    }

    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(token) },
    })

    if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
      return res.status(401).json({ success: false, message: 'Refresh token revoked or expired' })
    }

    const user = await prisma.user.findUnique({ where: { id: payload.sub } })
    if (!user || !user.isActive) {
      return res.status(401).json({ success: false, message: 'User not found' })
    }

    await prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    })

    const accessToken = signAccessToken(user)
    const newRefresh = signRefreshToken(user)

    await prisma.refreshToken.create({
      data: {
        tokenHash: hashToken(newRefresh),
        userId: user.id,
        expiresAt: getRefreshExpiryDate(),
      },
    })

    res.cookie('refreshToken', newRefresh, COOKIE_OPTS)

    res.json({
      success: true,
      data: {
        accessToken,
        user: publicUser(user),
      },
    })
  } catch (err) {
    next(err)
  }
}

async function logout(req, res, next) {
  try {
    const token = req.cookies?.refreshToken
    if (token) {
      await prisma.refreshToken.updateMany({
        where: { tokenHash: hashToken(token), revokedAt: null },
        data: { revokedAt: new Date() },
      })
    }
    res.clearCookie('refreshToken', { path: '/api/auth' })
    if (req.user) {
      await writeAudit({ userId: req.user.id, action: 'LOGOUT', req })
    }
    res.json({ success: true, message: 'Logged out' })
  } catch (err) {
    next(err)
  }
}

async function me(req, res) {
  res.json({ success: true, data: { user: req.user } })
}

async function createUser(req, res, next) {
  try {
    const strengthError = validatePasswordStrength(req.body.password)
    if (strengthError) {
      return res.status(400).json({ success: false, message: strengthError })
    }

    const existing = await prisma.user.findUnique({
      where: { email: req.body.email.toLowerCase() },
    })
    if (existing) {
      return res.status(409).json({ success: false, message: 'Email already registered' })
    }

    const passwordHash = await hashPassword(req.body.password)
    const user = await prisma.user.create({
      data: {
        email: req.body.email.toLowerCase(),
        passwordHash,
        firstName: req.body.firstName,
        lastName: req.body.lastName,
        phone: req.body.phone || null,
        role: req.body.role,
      },
    })

    if (req.body.role === 'INVESTIGATOR') {
      await prisma.investigatorProfile.create({
        data: { userId: user.id },
      })
    }

    await writeAudit({
      userId: req.user.id,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: user.id,
      req,
      metadata: { role: user.role, email: user.email },
    })

    res.status(201).json({ success: true, data: { user: publicUser(user) } })
  } catch (err) {
    next(err)
  }
}

async function listUsers(req, res, next) {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        phone: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    })
    res.json({ success: true, data: { users } })
  } catch (err) {
    next(err)
  }
}

module.exports = {
  login,
  refresh,
  logout,
  me,
  createUser,
  listUsers,
  publicUser,
}
