const { z } = require('zod')

const enquiryBody = z.object({
  clientId: z.string().min(1),
  serviceId: z.string().optional().nullable(),
  summary: z.string().min(3).max(2000),
  status: z
    .enum(['OPEN', 'QUOTED', 'ACCEPTED', 'DECLINED', 'CLOSED'])
    .optional(),
  source: z
    .enum([
      'CLIENT_TELEPHONE',
      'CLIENT_EMAIL',
      'BUSINESS_TELEPHONE',
      'BUSINESS_EMAIL',
    ])
    .optional()
    .nullable(),
  notes: z.string().max(5000).optional().nullable(),
})

const createEnquirySchema = z.object({ body: enquiryBody })

const updateEnquirySchema = z.object({
  params: z.object({ id: z.string().min(1) }),
  body: enquiryBody.partial().omit({ clientId: true }).extend({
    clientId: z.string().optional(),
  }),
})

const listEnquiriesSchema = z.object({
  query: z.object({
    status: z.string().optional(),
    clientId: z.string().optional(),
    page: z.string().optional(),
    limit: z.string().optional(),
  }),
})

module.exports = {
  createEnquirySchema,
  updateEnquirySchema,
  listEnquiriesSchema,
}
