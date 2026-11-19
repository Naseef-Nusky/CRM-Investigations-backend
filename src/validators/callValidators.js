const { z } = require('zod')

const callOutcomes = [
  'NEW_ENQUIRY',
  'QUOTATION_DISCUSSED',
  'SERVICE_AGREED',
  'PAYMENT_DISCUSSED',
  'PAYMENT_CONFIRMED',
  'AWAITING_CLIENT_DECISION',
  'SERVICE_DECLINED',
  'FOLLOW_UP_REQUIRED',
  'INVESTIGATION_UPDATE',
  'GENERAL_ENQUIRY',
  'NO_ANSWER',
  'VOICEMAIL_LEFT',
]

const callBody = z.object({
  direction: z.enum(['INCOMING', 'OUTGOING']),
  contactedAt: z.string().datetime().optional().nullable(),
  telephone: z.string().max(40).optional().nullable(),
  personSpokenTo: z.string().max(200).optional().nullable(),
  clientId: z.string().optional().nullable(),
  investigationId: z.string().optional().nullable(),
  purpose: z.string().max(500).optional().nullable(),
  servicesDiscussed: z.string().max(1000).optional().nullable(),
  quotationDetails: z.string().max(2000).optional().nullable(),
  clientDecision: z.string().max(500).optional().nullable(),
  notes: z.string().max(10000).optional().nullable(),
  actionsAgreed: z.string().max(2000).optional().nullable(),
  followUpAt: z.string().datetime().optional().nullable(),
  outcome: z.enum(callOutcomes),
  contactOrigin: z
    .enum([
      'CLIENT_TELEPHONE',
      'CLIENT_EMAIL',
      'BUSINESS_TELEPHONE',
      'BUSINESS_EMAIL',
    ])
    .optional()
    .nullable(),
})

const createCallSchema = z.object({ body: callBody })

const updateCallSchema = z.object({
  params: z.object({ id: z.string().min(1) }),
  body: callBody.partial(),
})

const listCallsSchema = z.object({
  query: z.object({
    q: z.string().optional(),
    clientId: z.string().optional(),
    investigationId: z.string().optional(),
    callbacks: z.string().optional(),
    page: z.string().optional(),
    limit: z.string().optional(),
  }),
})

module.exports = { createCallSchema, updateCallSchema, listCallsSchema }
