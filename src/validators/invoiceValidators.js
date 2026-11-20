const { z } = require('zod')
const { id, idParams, dateString, paymentStatusEnum, pageQuery } = require('./common')

const createInvoiceSchema = z.object({
  body: z
    .object({
      clientId: id.optional(),
      investigationId: id.optional(),
      amount: z.number().positive().optional(),
    })
    .refine((b) => b.clientId || b.investigationId, {
      message: 'clientId or investigationId is required',
    }),
})

const updateInvoicePaymentSchema = z.object({
  params: idParams,
  body: z.object({
    paymentStatus: paymentStatusEnum,
    paymentDate: dateString.optional().nullable(),
  }),
})

const listInvoicesSchema = z.object({
  query: z.object({
    clientId: z.string().optional(),
    investigationId: z.string().optional(),
    paymentStatus: paymentStatusEnum.optional(),
    ...pageQuery,
  }),
})

module.exports = { createInvoiceSchema, updateInvoicePaymentSchema, listInvoicesSchema }
