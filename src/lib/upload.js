const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const multer = require('multer')
const { UPLOADS_ROOT, ensureDir, httpError } = require('./http')

const ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.txt', '.rtf', '.json',
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic',
  '.mp4', '.mov', '.avi', '.mp3', '.m4a', '.wav',
  '.zip',
])

function makeUpload(subdir, { maxSizeMb = 25 } = {}) {
  const dir = path.join(UPLOADS_ROOT, subdir)
  ensureDir(dir)

  return multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => cb(null, dir),
      filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase()
        cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`)
      },
    }),
    limits: { fileSize: maxSizeMb * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase()
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        return cb(httpError(400, `File type ${ext || '(none)'} is not allowed`))
      }
      cb(null, true)
    },
  })
}

// Wrap a middleware (e.g. validate(schema)) so an uploaded file is removed if it fails.
function withFileCleanup(middleware) {
  return (req, res, next) =>
    middleware(req, res, (err) => {
      if (err && req.file) fs.unlink(req.file.path, () => {})
      next(err)
    })
}

module.exports = {
  withFileCleanup,
  documentUpload: makeUpload('documents', { maxSizeMb: 25 }),
  evidenceUpload: makeUpload('evidence', { maxSizeMb: 100 }),
  ALLOWED_EXTENSIONS,
}
