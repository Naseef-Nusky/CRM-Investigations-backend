const { z } = require('zod')

const clientBody = z.object({
  fullName: z.string().min(2).max(200),
  addressLine1: z.string().max(200).optional().nullable(),
  addressLine2: z.string().max(200).optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  postcode: z.string().max(20).optional().nullable(),
  country: z.string().max(100).optional().nullable(),
  telephone: z.string().max(40).optional().nullable(),
  email: z.string().email().optional().nullable().or(z.literal('')),
  enquirySource: z.string().max(100).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
  ownerId: z.string().optional().nullable(),
  initialContactAt: z.string().datetime().optional().nullable(),
})

const createClientSchema = z.object({ body: clientBody })

const updateClientSchema = z.object({
  params: z.object({ id: z.string().min(1) }),
  body: clientBody.partial(),
})

const listClientsSchema = z.object({
  query: z.object({
    q: z.string().optional(),
    page: z.string().optional(),
    limit: z.string().optional(),
  }),
})

const idParamSchema = z.object({
  params: z.object({ id: z.string().min(1) }),
})

module.exports = {
  createClientSchema,
  updateClientSchema,
  listClientsSchema,
  idParamSchema,
}
