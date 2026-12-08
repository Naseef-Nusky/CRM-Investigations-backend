const { z } = require('zod')
const { id, idParams, dateString, caseStatusEnum, pageQuery } = require('./common')

const createInvestigationSchema = z.object({
  body: z.object({
    clientId: id,
    serviceId: id.optional().nullable(),
    status: z.enum(['NEW_ENQUIRY', 'AWAITING_PAYMENT']).optional(),
    quotedPrice: z.number().min(0).optional().nullable(),
    agreedPrice: z.number().min(0).optional().nullable(),
    instructions: z.string().max(20000).optional().nullable(),
    managementNotes: z.string().max(10000).optional().nullable(),
    expectedCompletionDate: dateString.optional().nullable(),
  }),
})

const updateInvestigationSchema = z.object({
  params: idParams,
  body: z.object({
    serviceId: id.optional().nullable(),
    quotedPrice: z.number().min(0).optional().nullable(),
    agreedPrice: z.number().min(0).optional().nullable(),
    instructions: z.string().max(20000).optional().nullable(),
    managementNotes: z.string().max(10000).optional().nullable(),
    expectedCompletionDate: dateString.optional().nullable(),
  }),
})

const listInvestigationsSchema = z.object({
  query: z.object({
    status: caseStatusEnum.optional(),
    clientId: z.string().optional(),
    investigatorId: z.string().optional(),
    q: z.string().max(200).optional(),
    ...pageQuery,
  }),
})

const updateStatusSchema = z.object({
  params: idParams,
  body: z.object({
    status: caseStatusEnum,
    note: z.string().max(2000).optional(),
    force: z.boolean().optional(),
  }),
})

const allocateSchema = z.object({
  params: idParams,
  body: z.object({
    investigatorId: id,
    expectedCompletionDate: dateString.optional().nullable(),
    allocationException: z.string().min(10).max(2000).optional(),
    notes: z.string().max(2000).optional(),
  }),
})

const reassignSchema = z.object({
  params: idParams,
  body: z.object({
    investigatorId: id,
    reason: z.string().min(3).max(2000),
  }),
})

const readySchema = z.object({
  params: idParams,
  body: z
    .object({
      allocationException: z.string().min(10).max(2000).optional(),
    })
    .optional(),
})

const progressCreateSchema = z.object({
  params: idParams,
  body: z.object({
    content: z.string().min(1).max(10000),
    notedAt: dateString.optional(),
    category: z.enum(['PROGRESS', 'OBSERVATION', 'FINDING', 'ACTIVITY']).optional(),
  }),
})

const checklistParamsSchema = z.object({
  params: z.object({ id, itemId: id }),
})

const checklistPatchSchema = z.object({
  params: z.object({ id, itemId: id }),
  body: z
    .object({
      status: z.enum(['OUTSTANDING', 'RECEIVED', 'UNDER_REVIEW', 'VERIFIED', 'NOT_APPLICABLE']).optional(),
      label: z.string().min(2).max(200).optional(),
      isMandatory: z.boolean().optional(),
    })
    .refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' }),
})

const checklistCreateSchema = z.object({
  params: idParams,
  body: z.object({
    label: z.string().min(2).max(200),
    isMandatory: z.boolean().optional(),
  }),
})

const evidenceParamsSchema = z.object({
  params: z.object({ id, evidenceId: id }),
})

const evidenceUploadSchema = z.object({
  params: idParams,
  body: z
    .object({
      title: z.string().max(200).optional(),
      notes: z.string().max(5000).optional(),
    })
    .optional(),
})

module.exports = {
  createInvestigationSchema,
  updateInvestigationSchema,
  listInvestigationsSchema,
  updateStatusSchema,
  allocateSchema,
  reassignSchema,
  readySchema,
  progressCreateSchema,
  checklistParamsSchema,
  checklistPatchSchema,
  checklistCreateSchema,
  evidenceParamsSchema,
  evidenceUploadSchema,
}
