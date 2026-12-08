const { AsyncLocalStorage } = require('async_hooks')
const { PrismaClient } = require('@prisma/client')

const tenantContext = new AsyncLocalStorage()

const TENANT_MODELS = new Set([
  'User',
  'Client',
  'Service',
  'Enquiry',
  'ServiceDiscussion',
  'Quotation',
  'Investigation',
  'CallLog',
  'EmailLog',
  'Payment',
  'Invoice',
  'Document',
  'Reminder',
  'AuditLog',
  'EmailTemplate',
  'CognitoFormConfig',
])

const basePrisma = new PrismaClient()

function currentOrgId() {
  return tenantContext.getStore()?.organizationId || null
}

function withTenant(organizationId, fn) {
  // Keep ALS active for async work started inside fn (Promise-returning callbacks).
  return tenantContext.run({ organizationId }, () => Promise.resolve().then(() => fn()))
}

function injectWhere(model, args) {
  const organizationId = currentOrgId()
  if (!organizationId || !TENANT_MODELS.has(model)) return args
  return {
    ...args,
    where: { ...(args.where || {}), organizationId },
  }
}

function injectCreateData(model, args) {
  const organizationId = currentOrgId()
  if (!organizationId || !TENANT_MODELS.has(model) || !args.data) return args
  if (Array.isArray(args.data)) {
    return {
      ...args,
      data: args.data.map((row) =>
        row.organizationId ? row : { ...row, organizationId }
      ),
    }
  }
  if (args.data.organizationId) return args
  return { ...args, data: { ...args.data, organizationId } }
}

function modelToDelegate(model) {
  return model.charAt(0).toLowerCase() + model.slice(1)
}

const prisma = basePrisma.$extends({
  query: {
    $allModels: {
      async findMany({ model, args, query }) {
        return query(injectWhere(model, args))
      },
      async findFirst({ model, args, query }) {
        return query(injectWhere(model, args))
      },
      async findUnique({ model, args }) {
        const organizationId = currentOrgId()
        if (organizationId && TENANT_MODELS.has(model)) {
          return basePrisma[modelToDelegate(model)].findFirst({
            ...args,
            where: { ...(args.where || {}), organizationId },
          })
        }
        return basePrisma[modelToDelegate(model)].findUnique(args)
      },
      async count({ model, args, query }) {
        return query(injectWhere(model, args))
      },
      async create({ model, args, query }) {
        return query(injectCreateData(model, args))
      },
      async createMany({ model, args, query }) {
        return query(injectCreateData(model, args))
      },
      async updateMany({ model, args, query }) {
        return query(injectWhere(model, args))
      },
      async deleteMany({ model, args, query }) {
        return query(injectWhere(model, args))
      },
      async update({ model, args, query }) {
        const organizationId = currentOrgId()
        if (organizationId && TENANT_MODELS.has(model)) {
          const existing = await basePrisma[modelToDelegate(model)].findFirst({
            where: { ...(args.where || {}), organizationId },
            select: { id: true },
          })
          if (!existing) {
            const err = new Error('Record not found')
            err.code = 'P2025'
            throw err
          }
        }
        return query(args)
      },
      async delete({ model, args, query }) {
        const organizationId = currentOrgId()
        if (organizationId && TENANT_MODELS.has(model)) {
          const existing = await basePrisma[modelToDelegate(model)].findFirst({
            where: { ...(args.where || {}), organizationId },
            select: { id: true },
          })
          if (!existing) {
            const err = new Error('Record not found')
            err.code = 'P2025'
            throw err
          }
        }
        return query(args)
      },
    },
  },
})

prisma.withTenant = withTenant
prisma.currentOrgId = currentOrgId
prisma.basePrisma = basePrisma

module.exports = prisma
