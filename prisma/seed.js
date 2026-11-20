const { PrismaClient } = require('@prisma/client')
const bcrypt = require('bcryptjs')

const prisma = new PrismaClient()

const SERVICES = [
  'Missing persons investigations',
  'Individual/person tracing',
  'Company tracing',
  'Company director tracing',
  'Debtor tracing',
  'Matrimonial investigations',
  'Partner infidelity investigations',
  'Fraud investigations',
  'Commercial vehicle tracking',
  'Surveillance',
  'Other investigation services',
]

const EMAIL_TEMPLATES = [
  {
    key: 'enquiry_ack',
    name: 'Enquiry acknowledgement',
    subject: 'Thank you for your enquiry - {{businessName}}',
    body: 'Dear {{clientName}},\n\nThank you for contacting {{businessName}}. We have received your enquiry and a member of our team will be in touch shortly.\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'quotation',
    name: 'Quotation',
    subject: 'Your quotation - {{serviceName}}',
    body: 'Dear {{clientName}},\n\nFurther to our discussion, our quotation for {{serviceName}} is £{{amount}}.\n\nPlease let us know if you would like to proceed.\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'payment_confirmation',
    name: 'Payment confirmation',
    subject: 'Payment received - {{reference}}',
    body: 'Dear {{clientName}},\n\nWe confirm receipt of your payment of £{{amount}} for case {{reference}}. Thank you.\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'request_docs',
    name: 'Request documents / forms',
    subject: 'Documents required - {{reference}}',
    body: 'Dear {{clientName}},\n\nTo proceed with case {{reference}}, please complete and return the following:\n\n{{formLinks}}\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'missing_docs',
    name: 'Missing documents reminder',
    subject: 'Outstanding documents - {{reference}}',
    body: 'Dear {{clientName}},\n\nWe are still awaiting the following documents for case {{reference}}:\n\n{{message}}\n\nWe cannot begin work until these are received.\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'investigation_confirmation',
    name: 'Investigation confirmation',
    subject: 'Your investigation is confirmed - {{reference}}',
    body: 'Dear {{clientName}},\n\nWe are pleased to confirm your {{serviceName}} instruction. Your case reference is {{reference}} - please quote it in all correspondence.\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'investigator_allocation',
    name: 'Investigator allocation (internal)',
    subject: 'New case allocated - {{reference}}',
    body: 'Hello {{investigatorName}},\n\nCase {{reference}} ({{serviceName}}) has been allocated to you. Please review the case file and begin work.\n\n{{businessName}}',
  },
  {
    key: 'progress_update',
    name: 'Progress update',
    subject: 'Progress update - {{reference}}',
    body: 'Dear {{clientName}},\n\nAn update on case {{reference}}:\n\n{{message}}\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'request_info',
    name: 'Request further information',
    subject: 'Further information required - {{reference}}',
    body: 'Dear {{clientName}},\n\nTo progress case {{reference}} we require the following information:\n\n{{message}}\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'final_report',
    name: 'Final report',
    subject: 'Final report - {{reference}}',
    body: 'Dear {{clientName}},\n\nPlease find attached the final report for case {{reference}}.\n\nThis report is strictly confidential and prepared for you only.\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'investigation_completion',
    name: 'Investigation completion',
    subject: 'Case closed - {{reference}}',
    body: 'Dear {{clientName}},\n\nYour investigation {{reference}} is now complete. Thank you for instructing {{businessName}}.\n\nKind regards,\n{{businessName}}',
  },
]

// Placeholder URLs - replace with the real Cognito Forms URLs in the admin UI.
const COGNITO_FORMS = [
  { formKey: 'instruction_form', name: 'Instruction Form', formUrl: 'https://www.cognitoforms.com/BespokeInvestigation/InstructionForm' },
  { formKey: 'confidentiality_agreement', name: 'Confidentiality Agreement', formUrl: 'https://www.cognitoforms.com/BespokeInvestigation/ConfidentialityAgreement' },
  { formKey: 'client_questionnaire', name: 'Client Questionnaire', formUrl: 'https://www.cognitoforms.com/BespokeInvestigation/ClientQuestionnaire' },
  { formKey: 'id_verification', name: 'ID Verification', formUrl: 'https://www.cognitoforms.com/BespokeInvestigation/IDVerification' },
  {
    formKey: 'missing_person_questionnaire',
    name: 'Missing Person Questionnaire',
    formUrl: 'https://www.cognitoforms.com/BespokeInvestigation/MissingPersonQuestionnaire',
    serviceName: 'Missing persons investigations',
  },
  {
    formKey: 'surveillance_questionnaire',
    name: 'Surveillance Questionnaire',
    formUrl: 'https://www.cognitoforms.com/BespokeInvestigation/SurveillanceQuestionnaire',
    serviceName: 'Surveillance',
  },
]

async function main() {
  const rounds = Number(process.env.BCRYPT_ROUNDS || 12)
  const passwordHash = await bcrypt.hash('Admin@Secure123!', rounds)

  const admin = await prisma.user.upsert({
    where: { email: 'admin@bespoke.local' },
    update: {},
    create: {
      email: 'admin@bespoke.local',
      passwordHash,
      firstName: 'System',
      lastName: 'Administrator',
      role: 'SUPER_ADMIN',
      phone: '07000000000',
    },
  })

  const officeHash = await bcrypt.hash('Office@Secure123!', rounds)
  const office = await prisma.user.upsert({
    where: { email: 'office@bespoke.local' },
    update: {},
    create: {
      email: 'office@bespoke.local',
      passwordHash: officeHash,
      firstName: 'Office',
      lastName: 'Admin',
      role: 'OFFICE_ADMIN',
    },
  })

  const invHash = await bcrypt.hash('Invest@Secure123!', rounds)
  const investigator = await prisma.user.upsert({
    where: { email: 'investigator@bespoke.local' },
    update: {},
    create: {
      email: 'investigator@bespoke.local',
      passwordHash: invHash,
      firstName: 'Alex',
      lastName: 'Investigator',
      role: 'INVESTIGATOR',
      phone: '07111111111',
      investigatorProfile: {
        create: {
          areasCovered: 'London, South East',
          specialities: 'Surveillance, Matrimonial',
          availability: 'Available',
        },
      },
    },
  })

  for (const name of SERVICES) {
    await prisma.service.upsert({
      where: { name },
      update: {},
      create: {
        name,
        description: `${name} service`,
        standardPrice: 500,
        isActive: true,
      },
    })
  }

  for (const t of EMAIL_TEMPLATES) {
    await prisma.emailTemplate.upsert({
      where: { key: t.key },
      update: {},
      create: t,
    })
  }

  for (const f of COGNITO_FORMS) {
    const { serviceName, ...data } = f
    const service = serviceName ? await prisma.service.findUnique({ where: { name: serviceName } }) : null
    await prisma.cognitoFormConfig.upsert({
      where: { formKey: data.formKey },
      update: {},
      create: { ...data, serviceId: service?.id || null },
    })
  }

  const existingClient = await prisma.client.findFirst({
    where: { email: 'jane.doe@example.com' },
  })

  if (!existingClient) {
    const client = await prisma.client.create({
      data: {
        fullName: 'Jane Doe',
        email: 'jane.doe@example.com',
        telephone: '07999888777',
        addressLine1: '12 High Street',
        city: 'London',
        postcode: 'SW1A 1AA',
        enquirySource: 'Website',
        notes: 'Sample client for Phase 1 demo',
        ownerId: office.id,
      },
    })

    await prisma.enquiry.create({
      data: {
        clientId: client.id,
        handlerId: office.id,
        summary: 'Enquiry regarding matrimonial investigation',
        status: 'OPEN',
        source: 'CLIENT_TELEPHONE',
      },
    })

    await prisma.callLog.create({
      data: {
        direction: 'INCOMING',
        handlerId: office.id,
        clientId: client.id,
        telephone: '07999888777',
        personSpokenTo: 'Jane Doe',
        purpose: 'Initial enquiry',
        servicesDiscussed: 'Matrimonial investigations',
        notes: 'Client requested a callback next week',
        outcome: 'FOLLOW_UP_REQUIRED',
        contactOrigin: 'CLIENT_TELEPHONE',
        followUpAt: new Date(Date.now() - 60 * 60 * 1000),
      },
    })
  }

  console.log('Seed complete')
  console.log('Super Admin: admin@bespoke.local / Admin@Secure123!')
  console.log('Office Admin: office@bespoke.local / Office@Secure123!')
  console.log('Investigator: investigator@bespoke.local / Invest@Secure123!')
  console.log({ adminId: admin.id, officeId: office.id, investigatorId: investigator.id })
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
