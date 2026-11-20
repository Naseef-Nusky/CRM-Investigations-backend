const { z } = require('zod')
const { id, idParams } = require('./common')

const configBody = z.object({
  name: z.string().min(2).max(200),
  formKey: z
    .string()
    .min(2)
    .max(100)
    .regex(/^[A-Za-z0-9_-]+$/, 'formKey may only contain letters, numbers, - and _'),
  formUrl: z.string().url().max(1000),
  serviceId: id.optional().nullable(),
  isActive: z.boolean().optional(),
})

const createConfigSchema = z.object({ body: configBody })

const updateConfigSchema = z.object({
  params: idParams,
  body: configBody.partial(),
})

const listFormsSchema = z.object({
  query: z.object({
    serviceId: z.string().optional(),
    all: z.enum(['true', 'false']).optional(),
  }),
})

const sendFormsSchema = z.object({
  body: z.object({
    investigationId: id,
    formKeys: z.array(z.string().min(1)).max(20).optional(),
    recipient: z.string().email().optional(),
    message: z.string().max(5000).optional(),
  }),
})

// Cognito payloads vary by form - accept any JSON object and inspect it in the controller.
const webhookSchema = z.object({
  body: z.object({}).passthrough(),
})

module.exports = {
  createConfigSchema,
  updateConfigSchema,
  listFormsSchema,
  sendFormsSchema,
  webhookSchema,
}
