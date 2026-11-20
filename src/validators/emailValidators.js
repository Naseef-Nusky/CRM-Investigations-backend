const { z } = require('zod')
const { id, idParams, dateString, pageQuery } = require('./common')

const createEmailSchema = z.object({
  body: z
    .object({
      direction: z.enum(['OUTBOUND', 'INBOUND']).optional(),
      clientId: id.optional().nullable(),
      investigationId: id.optional().nullable(),
      recipient: z.string().email().optional().nullable(),
      sender: z.string().max(200).optional().nullable(),
      subject: z.string().min(1).max(300).optional(),
      body: z.string().max(100000).optional(),
      templateKey: z.string().max(100).optional().nullable(),
      variables: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
      sentAt: dateString.optional(),
    })
    .refine((b) => b.templateKey || (b.subject && b.body !== undefined), {
      message: 'Provide templateKey, or both subject and body',
    }),
})

const previewEmailSchema = z.object({
  body: z.object({
    templateKey: z.string().min(1),
    clientId: id.optional().nullable(),
    investigationId: id.optional().nullable(),
    variables: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  }),
})

const listEmailsSchema = z.object({
  query: z.object({
    clientId: z.string().optional(),
    investigationId: z.string().optional(),
    direction: z.string().optional(),
    templateKey: z.string().optional(),
    ...pageQuery,
  }),
})

const templateBody = z.object({
  key: z
    .string()
    .min(2)
    .max(100)
    .regex(/^[a-z0-9_]+$/, 'key must be lowercase letters, numbers and underscores'),
  name: z.string().min(2).max(200),
  subject: z.string().min(1).max(300),
  body: z.string().min(1).max(100000),
  isActive: z.boolean().optional(),
})

const createTemplateSchema = z.object({ body: templateBody })

const updateTemplateSchema = z.object({
  params: idParams,
  body: templateBody.partial(),
})

module.exports = {
  createEmailSchema,
  previewEmailSchema,
  listEmailsSchema,
  createTemplateSchema,
  updateTemplateSchema,
}
