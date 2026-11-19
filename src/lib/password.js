const bcrypt = require('bcryptjs')

const ROUNDS = Number(process.env.BCRYPT_ROUNDS || 12)

const PASSWORD_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/

function validatePasswordStrength(password) {
  if (!PASSWORD_REGEX.test(password)) {
    return 'Password must be at least 12 characters and include uppercase, lowercase, number, and special character'
  }
  return null
}

async function hashPassword(password) {
  return bcrypt.hash(password, ROUNDS)
}

async function comparePassword(password, hash) {
  return bcrypt.compare(password, hash)
}

module.exports = {
  validatePasswordStrength,
  hashPassword,
  comparePassword,
}
