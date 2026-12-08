const { z } = require('zod')

const loginSchema = z.object({
  body: z.object({
    email: z.string().email('Valid email is required'),
    password: z.string().min(1, 'Password is required'),
    totpCode: z.string().optional().nullable(),
  }),
})

const signupSchema = z.object({
  body: z.object({
    companyName: z.string().min(2).max(120),
    slug: z
      .string()
      .min(2)
      .max(48)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Subdomain may only use lowercase letters, numbers and hyphens')
      .optional()
      .nullable(),
    firstName: z.string().min(1).max(100),
    lastName: z.string().min(1).max(100),
    email: z.string().email(),
    password: z.string().min(12),
    phone: z.string().max(40).optional().nullable(),
    language: z.string().min(2).max(20).optional().nullable(),
    agreePrivacy: z.literal(true, { errorMap: () => ({ message: 'You must agree to the Privacy Policy' }) }),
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

module.exports = { loginSchema, signupSchema, refreshSchema, createUserSchema }
