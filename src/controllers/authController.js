const prisma = require('../lib/prisma')
const basePrisma = prisma.basePrisma
const withTenant = prisma.withTenant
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
const { trialStatus, slugifyCompanyName } = require('../lib/tenant')
const { provisionOrganizationDefaults } = require('../lib/provisionOrg')

const IS_PROD = process.env.NODE_ENV === 'production'
// Separate cookies so company CRM and platform admin can stay logged in together.
const CRM_REFRESH_COOKIE = 'crmRefreshToken'
const PLATFORM_REFRESH_COOKIE = 'platformRefreshToken'
const LEGACY_REFRESH_COOKIE = 'refreshToken'

const COOKIE_OPTS = {
  httpOnly: true,
  secure: IS_PROD,
  // Lax works for localhost (same-site, different ports). Production cross-site needs None+Secure.
  sameSite: IS_PROD && process.env.COOKIE_SAMESITE === 'none' ? 'none' : 'lax',
  path: '/api/auth',
  maxAge: 7 * 24 * 60 * 60 * 1000,
}

const TRIAL_DAYS = Number(process.env.TRIAL_DAYS || 30)

function isPlatformAdminUser(user) {
  return user?.role === 'PLATFORM_ADMIN' && Boolean(user?.organization?.isPlatform)
}

function refreshCookieNameForUser(user) {
  return isPlatformAdminUser(user) ? PLATFORM_REFRESH_COOKIE : CRM_REFRESH_COOKIE
}

function readRefreshToken(req) {
  const scope = String(req.query?.scope || req.body?.scope || '').toLowerCase()
  if (scope === 'platform') {
    return req.cookies?.[PLATFORM_REFRESH_COOKIE] || req.cookies?.[LEGACY_REFRESH_COOKIE] || null
  }
  if (scope === 'crm') {
    return req.cookies?.[CRM_REFRESH_COOKIE] || req.cookies?.[LEGACY_REFRESH_COOKIE] || null
  }
  return (
    req.cookies?.[CRM_REFRESH_COOKIE] ||
    req.cookies?.[PLATFORM_REFRESH_COOKIE] ||
    req.cookies?.[LEGACY_REFRESH_COOKIE] ||
    null
  )
}

function setRefreshCookie(res, user, token) {
  const name = refreshCookieNameForUser(user)
  res.cookie(name, token, COOKIE_OPTS)
  // Drop legacy shared cookie so apps stop overwriting each other.
  res.clearCookie(LEGACY_REFRESH_COOKIE, { path: '/api/auth' })
}

function clearRefreshCookies(res) {
  res.clearCookie(CRM_REFRESH_COOKIE, { path: '/api/auth' })
  res.clearCookie(PLATFORM_REFRESH_COOKIE, { path: '/api/auth' })
  res.clearCookie(LEGACY_REFRESH_COOKIE, { path: '/api/auth' })
}

function publicUser(user) {
  const organization = user.organization
    ? {
        id: user.organization.id,
        name: user.organization.name,
        slug: user.organization.slug,
        status: user.organization.status,
        trialEndsAt: user.organization.trialEndsAt,
        plan: user.organization.plan,
        language: user.organization.language,
        tradingName: user.organization.tradingName || null,
        email: user.organization.email || null,
        phone: user.organization.phone || null,
        isPlatform: Boolean(user.organization.isPlatform),
      }
    : null
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    role: user.role,
    phone: user.phone,
    isActive: user.isActive,
    twoFactorEnabled: Boolean(user.twoFactorEnabled),
    organizationId: user.organizationId,
    organization,
    isPlatformAdmin: user.role === 'PLATFORM_ADMIN' && Boolean(organization?.isPlatform),
    platformSupport: Boolean(user.platformSupport),
    supportBy: user.supportBy || null,
  }
}

async function loadUserWithOrg(where) {
  return basePrisma.user.findUnique({
    where,
    include: {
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
}

async function issueSession(res, user, req, extraClaims = {}) {
  const accessToken = signAccessToken(user, extraClaims)
  const refreshToken = signRefreshToken(user, extraClaims)

  await basePrisma.refreshToken.create({
    data: {
      tokenHash: hashToken(refreshToken),
      userId: user.id,
      expiresAt: getRefreshExpiryDate(),
    },
  })

  setRefreshCookie(res, user, refreshToken)

  await writeAudit({
    userId: user.id,
    action: 'LOGIN_SUCCESS',
    req,
    organizationId: user.organizationId,
    metadata: { organizationId: user.organizationId },
  })

  return {
    accessToken,
    user: publicUser({ ...user, ...extraClaims }),
  }
}

async function signup(req, res, next) {
  try {
    const strengthError = validatePasswordStrength(req.body.password)
    if (strengthError) {
      return res.status(400).json({ success: false, message: strengthError })
    }

    const email = req.body.email.toLowerCase().trim()
    const existing = await basePrisma.user.findUnique({ where: { email } })
    if (existing) {
      return res.status(409).json({ success: false, message: 'Email already registered' })
    }

    let slug = slugifyCompanyName(req.body.slug || req.body.companyName)
    const slugTaken = await basePrisma.organization.findUnique({ where: { slug } })
    if (slugTaken) {
      slug = `${slug}-${Date.now().toString(36).slice(-4)}`
    }

    const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000)
    const passwordHash = await hashPassword(req.body.password)

    const result = await basePrisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: req.body.companyName.trim(),
          slug,
          status: 'TRIAL',
          trialEndsAt,
          plan: 'trial',
          language: req.body.language || 'en-GB',
          dataRegion: 'UK',
        },
      })

      const user = await tx.user.create({
        data: {
          organizationId: organization.id,
          email,
          passwordHash,
          firstName: req.body.firstName.trim(),
          lastName: req.body.lastName.trim(),
          phone: req.body.phone || null,
          role: 'SUPER_ADMIN',
        },
      })

      return { organization, user }
    })

    await withTenant(result.organization.id, () => provisionOrganizationDefaults(result.organization.id))

    const user = await loadUserWithOrg({ id: result.user.id })
    await writeAudit({
      userId: user.id,
      action: 'ORG_SIGNUP',
      entityType: 'Organization',
      entityId: result.organization.id,
      req,
      organizationId: result.organization.id,
      metadata: { slug, trialEndsAt },
    })

    const session = await issueSession(res, user, req)
    res.status(201).json({
      success: true,
      data: {
        ...session,
        organization: publicUser(user).organization,
        trialDays: TRIAL_DAYS,
      },
    })
  } catch (err) {
    next(err)
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body
    const user = await loadUserWithOrg({ email: email.toLowerCase() })

    if (!user || !user.isActive) {
      await writeAudit({
        action: 'LOGIN_FAILED',
        req,
        metadata: { email },
      })
      return res.status(401).json({ success: false, message: 'Invalid email or password' })
    }

    const ok = await comparePassword(password, user.passwordHash)
    if (!ok) {
      const attempts = (user.failedLoginAttempts || 0) + 1
      const lockoutAt = Number(process.env.LOCKOUT_ATTEMPTS || 5)
      const lockMinutes = Number(process.env.LOCKOUT_MINUTES || 15)
      const data = { failedLoginAttempts: attempts }
      if (attempts >= lockoutAt) {
        data.lockedUntil = new Date(Date.now() + lockMinutes * 60 * 1000)
      }
      await basePrisma.user.update({ where: { id: user.id }, data })
      await writeAudit({
        userId: user.id,
        action: 'LOGIN_FAILED',
        req,
      })
      return res.status(401).json({ success: false, message: 'Invalid email or password' })
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      return res.status(423).json({
        success: false,
        message: 'Account temporarily locked. Try again later.',
      })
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

    const isPlatformAdmin = user.role === 'PLATFORM_ADMIN' && user.organization?.isPlatform
    if (!isPlatformAdmin) {
      const trial = trialStatus(user.organization)
      if (!trial.ok) {
        return res.status(403).json({ success: false, message: trial.reason })
      }
    }

    await basePrisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
      },
    })

    const session = await issueSession(res, user, req)
    res.json({ success: true, data: session })
  } catch (err) {
    next(err)
  }
}

async function refresh(req, res, next) {
  try {
    const token = readRefreshToken(req)
    if (!token) {
      return res.status(401).json({ success: false, message: 'Refresh token missing' })
    }

    let payload
    try {
      payload = verifyRefreshToken(token)
    } catch {
      clearRefreshCookies(res)
      return res.status(401).json({ success: false, message: 'Invalid refresh token' })
    }

    const stored = await basePrisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(token) },
    })

    if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
      clearRefreshCookies(res)
      return res.status(401).json({ success: false, message: 'Refresh token revoked or expired' })
    }

    const user = await loadUserWithOrg({ id: payload.sub })
    if (!user || !user.isActive) {
      clearRefreshCookies(res)
      return res.status(401).json({ success: false, message: 'User not found' })
    }

    const isPlatformAdmin = isPlatformAdminUser(user)
    const platformSupport = Boolean(payload.platformSupport)
    if (!isPlatformAdmin && !platformSupport) {
      const trial = trialStatus(user.organization)
      if (!trial.ok) {
        return res.status(403).json({ success: false, message: trial.reason })
      }
    }

    await basePrisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    })

    const supportClaims = platformSupport
      ? { platformSupport: true, supportBy: payload.supportBy || null }
      : {}
    const accessToken = signAccessToken(user, supportClaims)
    const newRefresh = signRefreshToken(user, supportClaims)

    await basePrisma.refreshToken.create({
      data: {
        tokenHash: hashToken(newRefresh),
        userId: user.id,
        expiresAt: getRefreshExpiryDate(),
      },
    })

    setRefreshCookie(res, user, newRefresh)

    res.json({
      success: true,
      data: {
        accessToken,
        user: publicUser({
          ...user,
          platformSupport,
          supportBy: payload.supportBy || null,
        }),
      },
    })
  } catch (err) {
    next(err)
  }
}

async function logout(req, res, next) {
  try {
    const token = readRefreshToken(req)
    if (token) {
      await basePrisma.refreshToken.updateMany({
        where: { tokenHash: hashToken(token), revokedAt: null },
        data: { revokedAt: new Date() },
      })
    }
    clearRefreshCookies(res)
    if (req.user) {
      await writeAudit({ userId: req.user.id, action: 'LOGOUT', req })
    }
    res.json({ success: true, message: 'Logged out' })
  } catch (err) {
    next(err)
  }
}

async function me(req, res) {
  res.json({ success: true, data: { user: publicUser(req.user) } })
}

async function createUser(req, res, next) {
  try {
    const strengthError = validatePasswordStrength(req.body.password)
    if (strengthError) {
      return res.status(400).json({ success: false, message: strengthError })
    }

    const existing = await basePrisma.user.findUnique({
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

    res.status(201).json({ success: true, data: { user: publicUser({ ...user, organization: req.user.organization }) } })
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
        organizationId: true,
      },
      orderBy: { createdAt: 'desc' },
    })
    res.json({ success: true, data: { users } })
  } catch (err) {
    next(err)
  }
}

async function setUserActive(req, res, next) {
  try {
    const isActive = Boolean(req.body.isActive)
    const user = await prisma.user.findFirst({
      where: { id: req.params.id },
    })
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' })
    }
    if (user.id === req.user.id) {
      return res.status(400).json({ success: false, message: 'You cannot deactivate your own account' })
    }
    if (user.role === 'PLATFORM_ADMIN') {
      return res.status(400).json({ success: false, message: 'Cannot change platform admins here' })
    }
    if (user.role === 'SUPER_ADMIN' && req.user.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ success: false, message: 'Only a super admin can change another super admin' })
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { isActive },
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
        organizationId: true,
      },
    })

    await writeAudit({
      userId: req.user.id,
      action: isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      entityType: 'User',
      entityId: user.id,
      req,
      metadata: { email: user.email, isActive },
    })

    res.json({ success: true, data: { user: updated } })
  } catch (err) {
    next(err)
  }
}

async function deleteUser(req, res, next) {
  try {
    const user = await prisma.user.findFirst({
      where: { id: req.params.id },
    })
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' })
    }
    if (user.id === req.user.id) {
      return res.status(400).json({ success: false, message: 'You cannot delete your own account' })
    }
    if (user.role === 'PLATFORM_ADMIN') {
      return res.status(400).json({ success: false, message: 'Cannot delete platform admins here' })
    }
    if (user.role === 'SUPER_ADMIN' && req.user.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ success: false, message: 'Only a super admin can delete another super admin' })
    }

    await prisma.$transaction(async (tx) => {
      await tx.client.updateMany({ where: { ownerId: user.id }, data: { ownerId: null } })
      await tx.investigation.updateMany({
        where: { assignedInvestigatorId: user.id },
        data: { assignedInvestigatorId: null },
      })
      await tx.enquiry.updateMany({ where: { handlerId: user.id }, data: { handlerId: null } })
      await tx.payment.updateMany({ where: { recordedById: user.id }, data: { recordedById: null } })
      await tx.progressNote.updateMany({ where: { authorId: user.id }, data: { authorId: null } })
      await tx.auditLog.updateMany({ where: { userId: user.id }, data: { userId: null } })
      // Call logs require a handler — reassign to the acting admin.
      await tx.callLog.updateMany({ where: { handlerId: user.id }, data: { handlerId: req.user.id } })
      await tx.user.delete({ where: { id: user.id } })
    })

    await writeAudit({
      userId: req.user.id,
      action: 'USER_DELETED',
      entityType: 'User',
      entityId: user.id,
      req,
      metadata: { email: user.email, role: user.role },
    })

    res.json({ success: true, message: 'User deleted' })
  } catch (err) {
    next(err)
  }
}

module.exports = {
  signup,
  login,
  refresh,
  logout,
  me,
  createUser,
  listUsers,
  setUserActive,
  deleteUser,
  publicUser,
}
