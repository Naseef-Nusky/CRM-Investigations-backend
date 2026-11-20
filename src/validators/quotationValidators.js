const { z } = require('zod')
const { id, idParams, dateString, pageQuery } = require('./common')

const status = z.enum(['ISSUED', 'ACCEPTED', 'DECLINED', 'EXPIRED'])

const quotationBody = z.object({
  enquiryId: id.optional().nullable(),
  serviceId: id,
  amount: z.number().min(0),
  details: z.string().max(10000).optional().nullable(),
  status: status.optional(),
  followUpAt: dateString.optional().nullable(),
})

const createQuotationSchema = z.object({ body: quotationBody })

const updateQuotationSchema = z.object({
  params: idParams,
  body: quotationBody.partial(),
})

const quotationStatusSchema = z.object({
  params: idParams,
  body: z.object({ status }),
})

const listQuotationsSchema = z.object({
  query: z.object({
    status: status.optional(),
    enquiryId: z.string().optional(),
    serviceId: z.string().optional(),
    ...pageQuery,
  }),
})

module.exports = {
  createQuotationSchema,
  updateQuotationSchema,
  quotationStatusSchema,
  listQuotationsSchema,
}
