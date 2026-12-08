const crypto = require('crypto')
const jwt = require('jsonwebtoken')

function signAccessToken(user, extra = {}) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      type: 'access',
      ...extra,
    },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: process.env.JWT_ACCESS_EXPIRES || '15m' }
  )
}

function signRefreshToken(user, extra = {}) {
  return jwt.sign(
    {
      sub: user.id,
      type: 'refresh',
      ...extra,
    },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: process.env.JWT_REFRESH_EXPIRES || '7d' }
  )
}

function verifyAccessToken(token) {
  return jwt.verify(token, process.env.JWT_ACCESS_SECRET)
}

function verifyRefreshToken(token) {
  return jwt.verify(token, process.env.JWT_REFRESH_SECRET)
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

function getRefreshExpiryDate() {
  const days = 7
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000)
}

module.exports = {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  hashToken,
  getRefreshExpiryDate,
}
