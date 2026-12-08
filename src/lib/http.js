const fs = require('fs')
const path = require('path')

// Backend root (…/backend) and the uploads root used for every stored file.
const BACKEND_ROOT = path.resolve(__dirname, '..', '..')
const UPLOADS_ROOT = path.join(BACKEND_ROOT, 'uploads')

function httpError(status, message) {
  const err = new Error(message)
  err.status = status
  return err
}

function parsePagination(query = {}, defaultLimit = 20, maxLimit = 100) {
  const page = Math.max(1, parseInt(query.page, 10) || 1)
  const limit = Math.min(maxLimit, Math.max(1, parseInt(query.limit, 10) || defaultLimit))
  return { page, limit, skip: (page - 1) * limit, take: limit }
}

function paginationMeta({ page, limit }, total) {
  return { page, limit, total, pages: Math.ceil(total / limit) }
}

function toDate(value) {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? undefined : d
}

// Stored file paths are relative to the backend root (e.g. uploads/documents/x.pdf).
// Resolve them and make sure they never escape the uploads directory.
function resolveUploadPath(relPath) {
  if (!relPath) throw httpError(404, 'File not found')
  const abs = path.resolve(BACKEND_ROOT, relPath)
  if (abs !== UPLOADS_ROOT && !abs.startsWith(UPLOADS_ROOT + path.sep)) {
    throw httpError(403, 'Invalid file path')
  }
  return abs
}

function toRelativeUploadPath(absPath) {
  return path.relative(BACKEND_ROOT, absPath).split(path.sep).join('/')
}

function sendStoredFile(res, relPath, downloadName, { inline = false } = {}) {
  const abs = resolveUploadPath(relPath)
  if (!fs.existsSync(abs)) throw httpError(404, 'File no longer exists on disk')
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const name = downloadName || path.basename(abs)
  if (inline) {
    return res.sendFile(abs, {
      headers: {
        'Content-Disposition': `inline; filename="${String(name).replace(/"/g, '')}"`,
      },
    })
  }
  return res.download(abs, name)
}

function safeFileName(name) {
  return String(name || 'file').replace(/[^a-zA-Z0-9._-]+/g, '_')
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

// Neutralise spreadsheet formula injection in CSV exports.
function csvCell(value) {
  if (value === null || value === undefined) return ''
  let s = value instanceof Date ? value.toISOString() : String(value)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`
  return s
}

function toCsv(headers, rows) {
  const lines = [headers.map(csvCell).join(',')]
  for (const row of rows) lines.push(row.map(csvCell).join(','))
  return lines.join('\n')
}

module.exports = {
  BACKEND_ROOT,
  UPLOADS_ROOT,
  httpError,
  parsePagination,
  paginationMeta,
  toDate,
  resolveUploadPath,
  toRelativeUploadPath,
  sendStoredFile,
  safeFileName,
  ensureDir,
  csvCell,
  toCsv,
}
