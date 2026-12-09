const prisma = require('./prisma')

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
    body: 'Dear {{clientName}},\n\nWe are still awaiting documents for case {{reference}}.\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'investigation_confirmation',
    name: 'Investigation confirmation',
    subject: 'Your investigation is confirmed - {{reference}}',
    body: 'Dear {{clientName}},\n\nYour case reference is {{reference}}.\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'investigator_allocation',
    name: 'Investigator allocation (internal)',
    subject: 'New case allocated - {{reference}}',
    body: 'Hello {{investigatorName}},\n\nCase {{reference}} has been allocated to you.\n\n{{businessName}}',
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
    body: 'Dear {{clientName}},\n\nWe require further information for case {{reference}}:\n\n{{message}}\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'final_report',
    name: 'Final report',
    subject: 'Final report - {{reference}}',
    body: 'Dear {{clientName}},\n\nPlease find the final report for case {{reference}}.\n\nKind regards,\n{{businessName}}',
  },
  {
    key: 'investigation_completion',
    name: 'Investigation completion',
    subject: 'Case closed - {{reference}}',
    body: 'Dear {{clientName}},\n\nCase {{reference}} is now complete.\n\nKind regards,\n{{businessName}}',
  },
]

const COGNITO_FORMS = [
  { formKey: 'instruction_form', name: 'General client instruction form', formUrl: 'https://www.cognitoforms.com/example/InstructionForm' },
  { formKey: 'confidentiality_agreement', name: 'Confidentiality agreement', formUrl: 'https://www.cognitoforms.com/example/Confidentiality' },
  { formKey: 'missing_persons_questionnaire', name: 'Missing persons questionnaire', formUrl: 'https://www.cognitoforms.com/example/MissingPersons' },
  { formKey: 'person_tracing_questionnaire', name: 'Person tracing questionnaire', formUrl: 'https://www.cognitoforms.com/example/PersonTracing' },
  { formKey: 'company_tracing_questionnaire', name: 'Company tracing questionnaire', formUrl: 'https://www.cognitoforms.com/example/CompanyTracing' },
  { formKey: 'company_director_tracing_questionnaire', name: 'Company director tracing questionnaire', formUrl: 'https://www.cognitoforms.com/example/DirectorTracing' },
  { formKey: 'debtor_tracing_questionnaire', name: 'Debtor tracing questionnaire', formUrl: 'https://www.cognitoforms.com/example/DebtorTracing' },
  { formKey: 'matrimonial_questionnaire', name: 'Matrimonial investigation questionnaire', formUrl: 'https://www.cognitoforms.com/example/Matrimonial' },
  { formKey: 'fraud_questionnaire', name: 'Fraud investigation questionnaire', formUrl: 'https://www.cognitoforms.com/example/Fraud' },
  { formKey: 'vehicle_tracking_questionnaire', name: 'Commercial vehicle tracking questionnaire', formUrl: 'https://www.cognitoforms.com/example/VehicleTracking' },
  { formKey: 'surveillance_instruction', name: 'Surveillance instruction form', formUrl: 'https://www.cognitoforms.com/example/Surveillance' },
]

async function provisionOrganizationDefaults(organizationId) {
  for (const name of SERVICES) {
    await prisma.service.create({
      data: {
        organizationId,
        name,
        description: `${name} service`,
        standardPrice: 500,
        isActive: true,
      },
    })
  }

  for (const t of EMAIL_TEMPLATES) {
    await prisma.emailTemplate.create({
      data: { organizationId, ...t },
    })
  }

  for (const f of COGNITO_FORMS) {
    await prisma.cognitoFormConfig.create({
      data: { organizationId, ...f },
    })
  }
}

module.exports = { provisionOrganizationDefaults, SERVICES, EMAIL_TEMPLATES }
