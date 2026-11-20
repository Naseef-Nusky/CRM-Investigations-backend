const { ZodError } = require('zod')

function notFound(req, res) {
  res.status(404).json({ success: false, message: 'Route not found' })
}

function errorHandler(err, req, res, next) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: err.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    })
  }

  if (err.name === 'UnauthorizedError' || err.status === 401) {
    return res.status(401).json({
      success: false,
      message: err.message || 'Unauthorized',
    })
  }

  if (err.status === 403) {
    return res.status(403).json({
      success: false,
      message: err.message || 'Forbidden',
    })
  }

  if (err.status === 409) {
    return res.status(409).json({
      success: false,
      message: err.message || 'Conflict',
      details: err.details,
    })
  }

  if (err.name === 'MulterError') {
    return res.status(400).json({
      success: false,
      message: err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : err.message,
    })
  }

  if (err.code === 'P2002') {
    return res.status(409).json({
      success: false,
      message: 'A record with these unique values already exists',
    })
  }

  if (err.code === 'P2025') {
    return res.status(404).json({ success: false, message: 'Record not found' })
  }

  if (err.code === 'P2003') {
    return res.status(409).json({
      success: false,
      message: 'This record is referenced by other records',
    })
  }

  // Deliberate client errors (400, 404, ...) thrown via httpError keep their message.
  if (err.status && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ success: false, message: err.message, details: err.details })
  }

  console.error(err)
  res.status(err.status || 500).json({
    success: false,
    message:
      process.env.NODE_ENV === 'production'
        ? 'Internal server error'
        : err.message || 'Internal server error',
  })
}

module.exports = { notFound, errorHandler }
