const { z } = require('zod')

const summarySchema = z.object({
  query: z.object({
    period: z.enum(['daily', 'weekly', 'monthly']).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
  }),
})

const exportSchema = z.object({
  query: z.object({
    type: z.enum(['payments', 'invoices']).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
  }),
})

module.exports = { summarySchema, exportSchema }
