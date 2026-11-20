const { z } = require('zod')
const { id, idParams, pageQuery } = require('./common')

const decision = z.enum(['DISCUSSED', 'QUOTED', 'ACCEPTED', 'DECLINED'])

const discussionBody = z.object({
  clientId: id,
  enquiryId: id.optional().nullable(),
  serviceId: id,
  decision: decision.optional(),
  quotedPrice: z.number().min(0).optional().nullable(),
  agreedPrice: z.number().min(0).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
})

const createDiscussionSchema = z.object({ body: discussionBody })

const updateDiscussionSchema = z.object({
  params: idParams,
  body: discussionBody.partial().omit({ clientId: true }),
})

const listDiscussionsSchema = z.object({
  query: z.object({
    clientId: z.string().optional(),
    enquiryId: z.string().optional(),
    serviceId: z.string().optional(),
    decision: decision.optional(),
    ...pageQuery,
  }),
})

module.exports = { createDiscussionSchema, updateDiscussionSchema, listDiscussionsSchema }
