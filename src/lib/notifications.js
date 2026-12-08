const prisma = require('./prisma')
const { recordEmail, renderTemplateByKey, buildVariables } = require('./email')

async function createNotification({
  userId,
  title,
  body,
  type,
  investigationId,
}) {
  if (!userId) return null
  return prisma.notification.create({
    data: {
      userId,
      title,
      body: body || null,
      type,
      investigationId: investigationId || null,
    },
  })
}

async function notifyInvestigatorAssigned({ investigator, investigation, reqUserId }) {
  const title = `New case assigned: ${investigation.reference}`
  const body = `You have been allocated case ${investigation.reference}. Open the portal to review instructions and begin work.`
  await createNotification({
    userId: investigator.id,
    title,
    body,
    type: 'CASE_ASSIGNED',
    investigationId: investigation.id,
  })

  if (investigator.email) {
    try {
      const { vars } = await buildVariables({
        investigationId: investigation.id,
        extra: {
          investigatorName: `${investigator.firstName} ${investigator.lastName}`,
        },
      })
      let subject = title
      let emailBody = body
      try {
        const rendered = await renderTemplateByKey('investigator_allocation', vars)
        subject = rendered.subject
        emailBody = rendered.body
      } catch {
        // template optional
      }
      await recordEmail({
        subject,
        body: emailBody,
        recipient: investigator.email,
        clientId: investigation.clientId,
        investigationId: investigation.id,
        templateKey: 'investigator_allocation',
      })
    } catch (err) {
      console.error('Assignment email failed:', err.message)
    }
  }

  return { notified: true, by: reqUserId }
}

async function notifyFurtherInstructions({ investigatorId, investigation }) {
  if (!investigatorId) return null
  return createNotification({
    userId: investigatorId,
    title: `Further instructions: ${investigation.reference}`,
    body: `New or updated instructions are available for case ${investigation.reference}. Please review and acknowledge them.`,
    type: 'FURTHER_INSTRUCTIONS',
    investigationId: investigation.id,
  })
}

module.exports = {
  createNotification,
  notifyInvestigatorAssigned,
  notifyFurtherInstructions,
}
