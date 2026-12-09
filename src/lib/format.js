function labelStatus(value) {
  if (value == null || value === '') return ''
  return String(value)
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function fmtDateUK(value) {
  if (!value) return ''
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yyyy = d.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

function fmtDateTimeUK(value) {
  if (!value) return ''
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const date = fmtDateUK(d)
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${date} ${hh}:${min}`
}

function fmtMoney(value) {
  const n = Number(value || 0)
  return n.toFixed(2)
}

function fmtMoneyGbp(value) {
  return `£${fmtMoney(value)}`
}

function addressLines(entity = {}) {
  return [
    entity.addressLine1,
    entity.addressLine2,
    [entity.city, entity.postcode].filter(Boolean).join(', '),
    entity.country,
  ].filter(Boolean)
}

module.exports = {
  labelStatus,
  fmtDateUK,
  fmtDateTimeUK,
  fmtMoney,
  fmtMoneyGbp,
  addressLines,
}
