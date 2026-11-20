const { z } = require('zod')

const id = z.string().min(1).max(60)

const dateString = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), { message: 'Invalid date' })

const idParams = z.object({ id })

const idParamSchema = z.object({ params: idParams })

const pageQuery = {
  page: z.string().optional(),
  limit: z.string().optional(),
}

// Accepts "a, b" or ["a", "b"] and normalises to a comma-separated string.
const listString = z
  .union([z.string().max(2000), z.array(z.string().max(200)).max(50)])
  .transform((v) => (Array.isArray(v) ? v.join(',') : v))

const caseStatusEnum = z.enum([
  'NEW_ENQUIRY',
  'QUOTED',
  'AWAITING_PAYMENT',
  'AWAITING_DOCUMENTS',
  'UNDER_VERIFICATION',
  'READY_FOR_ALLOCATION',
  'ASSIGNED',
  'IN_PROGRESS',
  'AWAITING_REPORT',
  'MANAGEMENT_REVIEW',
  'AMENDMENTS_REQUIRED',
  'REPORT_APPROVED',
  'REPORT_SENT',
  'COMPLETED',
  'CANCELLED',
])

const paymentStatusEnum = z.enum([
  'AWAITING_PAYMENT',
  'PAYMENT_RECEIVED',
  'PART_PAYMENT',
  'OUTSTANDING_BALANCE',
  'REFUND',
  'CANCELLED',
])

module.exports = {
  id,
  dateString,
  idParams,
  idParamSchema,
  pageQuery,
  listString,
  caseStatusEnum,
  paymentStatusEnum,
}
