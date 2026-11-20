const { z } = require('zod')
const { idParams } = require('./common')

const profileBody = z.object({
  areasCovered: z.string().max(2000).optional().nullable(),
  specialities: z.string().max(2000).optional().nullable(),
  availability: z.string().max(500).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
})

const createInvestigatorSchema = z.object({
  body: z
    .object({
      email: z.string().email(),
      password: z.string().min(12),
      firstName: z.string().min(1).max(100),
      lastName: z.string().min(1).max(100),
      phone: z.string().max(40).optional().nullable(),
    })
    .extend(profileBody.shape),
})

const updateProfileSchema = z.object({
  params: idParams,
  body: profileBody,
})

module.exports = { createInvestigatorSchema, updateProfileSchema }
