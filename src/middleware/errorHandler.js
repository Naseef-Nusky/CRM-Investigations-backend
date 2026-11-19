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
    })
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
