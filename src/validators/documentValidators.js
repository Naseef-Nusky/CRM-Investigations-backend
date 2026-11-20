const { z } = require('zod')
const { id, idParams, pageQuery } = require('./common')

const uploadDocumentSchema = z.object({
  body: z
    .object({
      clientId: id.optional(),
      investigationId: id.optional(),
      title: z.string().max(200).optional(),
      category: z.string().max(60).optional(),
    })
    .refine((b) => b.clientId || b.investigationId, {
      message: 'clientId or investigationId is required',
    }),
})

const listDocumentsSchema = z.object({
  query: z.object({
    clientId: z.string().optional(),
    investigationId: z.string().optional(),
    category: z.string().optional(),
    ...pageQuery,
  }),
})

const updateDocumentSchema = z.object({
  params: idParams,
  body: z.object({
    title: z.string().min(1).max(200).optional(),
    category: z.string().max(60).optional().nullable(),
  }),
})

module.exports = { uploadDocumentSchema, listDocumentsSchema, updateDocumentSchema }
