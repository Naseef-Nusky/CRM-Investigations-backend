const { z } = require('zod')
const { idParams, listString, pageQuery } = require('./common')

const serviceBody = z.object({
  name: z.string().min(2).max(200),
  description: z.string().max(5000).optional().nullable(),
  standardPrice: z.number().min(0).optional().nullable(),
  requiredForms: listString.optional().nullable(),
  requiredInfo: z.string().max(5000).optional().nullable(),
  specialities: listString.optional().nullable(),
  reportTemplate: z.string().max(50000).optional().nullable(),
  isActive: z.boolean().optional(),
})

const createServiceSchema = z.object({ body: serviceBody })

const updateServiceSchema = z.object({
  params: idParams,
  body: serviceBody.partial(),
})

const listServicesSchema = z.object({
  query: z.object({
    q: z.string().optional(),
    active: z.enum(['true', 'false']).optional(),
    ...pageQuery,
  }),
})

module.exports = { createServiceSchema, updateServiceSchema, listServicesSchema }
