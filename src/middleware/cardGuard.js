// Payments are recorded manually from the card terminal. Raw card data must never
// reach this API or the database (PCI-DSS) - reject it outright.
const FORBIDDEN_KEYS = new Set([
  'cardnumber', 'card_number', 'cardno', 'card', 'pan', 'cvv', 'cvv2', 'cvc', 'cvc2',
  'securitycode', 'security_code', 'cardexpiry', 'card_expiry', 'expirydate', 'expiry',
  'track1', 'track2', 'pin',
])

function luhnValid(digits) {
  let sum = 0
  let alt = false
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = Number(digits[i])
    if (alt) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
    alt = !alt
  }
  return sum % 10 === 0
}

function containsCardNumber(text) {
  if (typeof text !== 'string') return false
  const matches = text.match(/\b(?:\d[ -]?){13,19}\b/g) || []
  return matches.some((m) => luhnValid(m.replace(/[ -]/g, '')))
}

function scan(value, depth = 0) {
  if (depth > 5 || value === null || typeof value !== 'object') return false
  return Object.entries(value).some(([k, v]) => {
    if (FORBIDDEN_KEYS.has(k.toLowerCase())) return true
    if (typeof v === 'string') return containsCardNumber(v)
    return scan(v, depth + 1)
  })
}

function rejectCardData(req, res, next) {
  if (scan(req.body)) {
    return res.status(400).json({
      success: false,
      message:
        'Card details must never be entered into the CRM. Record only the terminal reference and amount.',
    })
  }
  next()
}

module.exports = { rejectCardData }
