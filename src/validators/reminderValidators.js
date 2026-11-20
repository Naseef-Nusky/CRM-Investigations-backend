const { z } = require('zod')
const { id, idParams, dateString, pageQuery } = require('./common')

const reminderBody = z.object({
  title: z.string().min(1).max(300),
  dueAt: dateString,
  clientId: id.optional().nullable(),
  investigationId: id.optional().nullable(),
})

const createReminderSchema = z.object({ body: reminderBody })

const updateReminderSchema = z.object({
  params: idParams,
  body: reminderBody.partial().extend({
    completed: z.boolean().optional(),
  }),
})

const listRemindersSchema = z.object({
  query: z.object({
    status: z.enum(['all', 'open', 'due', 'overdue', 'completed']).optional(),
    clientId: z.string().optional(),
    investigationId: z.string().optional(),
    all: z.enum(['true', 'false']).optional(),
    ...pageQuery,
  }),
})

module.exports = { createReminderSchema, updateReminderSchema, listRemindersSchema }
