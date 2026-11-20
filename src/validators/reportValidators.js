const { z } = require('zod')
const { id, idParams, pageQuery } = require('./common')

const reportStatus = z.enum(['DRAFT', 'SUBMITTED', 'AMENDMENTS_REQUIRED', 'APPROVED', 'SENT'])

const createReportSchema = z.object({
  body: z.object({
    investigationId: id,
    content: z.string().max(500000).optional(),
  }),
})

const updateReportSchema = z.object({
  params: idParams,
  body: z.object({
    content: z.string().max(500000),
  }),
})

const reviewSchema = z.object({
  params: idParams,
  body: z.object({
    comments: z.string().min(3).max(5000),
  }),
})

const approveSchema = z.object({
  params: idParams,
  body: z.object({ comments: z.string().max(5000).optional() }).optional(),
})

const sendReportSchema = z.object({
  params: idParams,
  body: z
    .object({
      recipient: z.string().email().optional(),
      notes: z.string().max(2000).optional(),
    })
    .optional(),
})

const listReportsSchema = z.object({
  query: z.object({
    investigationId: z.string().optional(),
    status: reportStatus.optional(),
    ...pageQuery,
  }),
})

module.exports = {
  createReportSchema,
  updateReportSchema,
  reviewSchema,
  approveSchema,
  sendReportSchema,
  listReportsSchema,
}
