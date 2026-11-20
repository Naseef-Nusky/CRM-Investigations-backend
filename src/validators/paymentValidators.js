const { z } = require('zod')
const { id, idParams, dateString, paymentStatusEnum, pageQuery } = require('./common')

const paymentBody = z.object({
  clientId: id,
  investigationId: id.optional().nullable(),
  amount: z.number().positive(),
  method: z.string().max(50).optional().nullable(),
  terminalReference: z.string().max(100).optional().nullable(),
  status: paymentStatusEnum.optional(),
  notes: z.string().max(2000).optional().nullable(),
  receivedAt: dateString.optional(),
})

const createPaymentSchema = z.object({ body: paymentBody })

const updatePaymentSchema = z.object({
  params: idParams,
  body: paymentBody.partial().omit({ clientId: true }),
})

const listPaymentsSchema = z.object({
  query: z.object({
    clientId: z.string().optional(),
    investigationId: z.string().optional(),
    status: paymentStatusEnum.optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    ...pageQuery,
  }),
})

module.exports = { createPaymentSchema, updatePaymentSchema, listPaymentsSchema }
