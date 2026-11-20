const { TOTP, Secret } = require('otpauth')
const QRCode = require('qrcode')
const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')

function buildTotp(secretBase32, email) {
  return new TOTP({
    issuer: 'Bespoke Investigation CRM',
    label: email,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secretBase32),
  })
}

async function setup(req, res, next) {
  try {
    const secret = new Secret({ size: 20 })
    const totp = buildTotp(secret.base32, req.user.email)
    await prisma.user.update({
      where: { id: req.user.id },
      data: {
        twoFactorSecret: secret.base32,
        twoFactorEnabled: false,
      },
    })
    const otpauth = totp.toString()
    const qrCodeDataUrl = await QRCode.toDataURL(otpauth)
    res.json({
      success: true,
      data: {
        secret: secret.base32,
        otpauth,
        qrCodeDataUrl,
        message: 'Scan the QR code, then confirm with a 6-digit code',
      },
    })
  } catch (err) {
    next(err)
  }
}

async function enable(req, res, next) {
  try {
    const code = String(req.body.code || '').trim()
    const user = await prisma.user.findUnique({ where: { id: req.user.id } })
    if (!user?.twoFactorSecret) {
      return res.status(400).json({
        success: false,
        message: 'Run 2FA setup first',
      })
    }
    const totp = buildTotp(user.twoFactorSecret, user.email)
    const delta = totp.validate({ token: code, window: 1 })
    if (delta === null) {
      return res.status(400).json({ success: false, message: 'Invalid authentication code' })
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { twoFactorEnabled: true },
    })
    await writeAudit({
      userId: user.id,
      action: 'TWO_FACTOR_ENABLED',
      req,
    })
    res.json({ success: true, message: 'Two-factor authentication enabled' })
  } catch (err) {
    next(err)
  }
}

async function disable(req, res, next) {
  try {
    const code = String(req.body.code || '').trim()
    const user = await prisma.user.findUnique({ where: { id: req.user.id } })
    if (!user?.twoFactorEnabled || !user.twoFactorSecret) {
      return res.status(400).json({ success: false, message: '2FA is not enabled' })
    }
    const totp = buildTotp(user.twoFactorSecret, user.email)
    if (totp.validate({ token: code, window: 1 }) === null) {
      return res.status(400).json({ success: false, message: 'Invalid authentication code' })
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { twoFactorEnabled: false, twoFactorSecret: null },
    })
    await writeAudit({ userId: user.id, action: 'TWO_FACTOR_DISABLED', req })
    res.json({ success: true, message: 'Two-factor authentication disabled' })
  } catch (err) {
    next(err)
  }
}

function verifyUserTotp(user, code) {
  if (!user.twoFactorEnabled || !user.twoFactorSecret) return true
  const totp = buildTotp(user.twoFactorSecret, user.email)
  return totp.validate({ token: String(code || ''), window: 1 }) !== null
}

module.exports = { setup, enable, disable, verifyUserTotp }
