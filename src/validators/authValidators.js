const { z } = require('zod')

const loginSchema = z.object({
  body: z.object({
    email: z.string().email('Valid email is required'),
    password: z.string().min(1, 'Password is required'),
    totpCode: z.string().optional().nullable(),
  }),
})

const refreshSchema = z.object({
  body: z.object({}).optional(),
})

const createUserSchema = z.object({
  body: z.object({
    email: z.string().email(),
    password: z.string().min(12),
    firstName: z.string().min(1).max(100),
    lastName: z.string().min(1).max(100),
    phone: z.string().max(40).optional().nullable(),
    role: z.enum([
      'SUPER_ADMIN',
      'MANAGEMENT',
      'OFFICE_ADMIN',
      'ACCOUNTS',
      'INVESTIGATOR',
    ]),
  }),
})

module.exports = { loginSchema, refreshSchema, createUserSchema }
