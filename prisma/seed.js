const { PrismaClient } = require('@prisma/client')
const bcrypt = require('bcryptjs')
const { provisionOrganizationDefaults } = require('../src/lib/provisionOrg')
const { withTenant } = require('../src/lib/prisma')
const { DEFAULT_CHECKLIST } = require('../src/lib/checklist')

const prisma = new PrismaClient()

async function seedCaseChecklist(investigationId) {
  const existing = await prisma.checklistItem.count({ where: { investigationId } })
  if (existing > 0) return
  await prisma.checklistItem.createMany({
    data: DEFAULT_CHECKLIST.map((item) => ({
      investigationId,
      label: item.label,
      isMandatory: true,
      status: 'OUTSTANDING',
    })),
  })
}

async function seedCompanyDummyData({ organization, admin, office, investigator }) {
  const caseCount = await prisma.investigation.count({ where: { organizationId: organization.id } })
  if (caseCount > 0) {
    console.log('Company dummy cases already present — skipping bulk demo data')
    return
  }

  const services = await prisma.service.findMany({
    where: { organizationId: organization.id },
    orderBy: { name: 'asc' },
  })
  const byName = (part) =>
    services.find((s) => s.name.toLowerCase().includes(part.toLowerCase())) || services[0]

  const clientsData = [
    {
      fullName: 'Jane Doe',
      email: 'jane.doe@example.com',
      telephone: '07999888777',
      addressLine1: '12 High Street',
      city: 'London',
      postcode: 'SW1A 1AA',
      enquirySource: 'Website',
      notes: 'Sample matrimonial enquiry client',
    },
    {
      fullName: 'James Carter',
      email: 'james.carter@example.com',
      telephone: '07700111222',
      addressLine1: '45 Queen Road',
      city: 'Manchester',
      postcode: 'M1 2AB',
      enquirySource: 'Referral',
      notes: 'Tracing enquiry — urgent',
    },
    {
      fullName: 'Sophie Khan',
      email: 'sophie.khan@example.com',
      telephone: '07822333444',
      addressLine1: '8 Bridge Lane',
      city: 'Birmingham',
      postcode: 'B1 1AA',
      enquirySource: 'Telephone',
      notes: 'Surveillance package discussion',
    },
    {
      fullName: 'Oliver Wright',
      email: 'oliver.wright@example.com',
      telephone: '07555666777',
      addressLine1: '22 Park Avenue',
      city: 'Leeds',
      postcode: 'LS1 4DY',
      enquirySource: 'Website',
      notes: 'Fraud investigation lead',
    },
    {
      fullName: 'Amelia Hughes',
      email: 'amelia.hughes@example.com',
      telephone: '07444888999',
      addressLine1: '3 Harbour View',
      city: 'Bristol',
      postcode: 'BS1 5TR',
      enquirySource: 'Email',
      notes: 'Missing person family contact',
    },
  ]

  const clients = []
  for (const row of clientsData) {
    const existing = await prisma.client.findFirst({
      where: { organizationId: organization.id, email: row.email },
    })
    if (existing) {
      clients.push(existing)
      continue
    }
    const year = new Date().getFullYear()
    const seq = String(clients.length + 1).padStart(4, '0')
    clients.push(
      await prisma.client.create({
        data: {
          organizationId: organization.id,
          reference: `CLT-${year}-${seq}`,
          ...row,
          ownerId: office.id,
        },
      })
    )
  }

  const [jane, james, sophie, oliver, amelia] = clients
  const year = new Date().getFullYear()

  const enquiries = await Promise.all([
    prisma.enquiry.create({
      data: {
        organizationId: organization.id,
        clientId: jane.id,
        serviceId: byName('Matrimonial')?.id,
        handlerId: office.id,
        summary: 'Enquiry regarding matrimonial investigation',
        status: 'QUOTED',
        source: 'CLIENT_TELEPHONE',
        notes: 'Wants discreet handling',
      },
    }),
    prisma.enquiry.create({
      data: {
        organizationId: organization.id,
        clientId: james.id,
        serviceId: byName('tracing')?.id,
        handlerId: office.id,
        summary: 'Person tracing for unpaid debt recovery',
        status: 'OPEN',
        source: 'CLIENT_EMAIL',
      },
    }),
    prisma.enquiry.create({
      data: {
        organizationId: organization.id,
        clientId: sophie.id,
        serviceId: byName('Surveillance')?.id,
        handlerId: admin.id,
        summary: 'Partner surveillance over 5 days',
        status: 'ACCEPTED',
        source: 'CLIENT_TELEPHONE',
      },
    }),
    prisma.enquiry.create({
      data: {
        organizationId: organization.id,
        clientId: amelia.id,
        serviceId: byName('Missing')?.id,
        handlerId: office.id,
        summary: 'Missing relative last seen in Bristol',
        status: 'OPEN',
        source: 'BUSINESS_EMAIL',
      },
    }),
  ])

  await prisma.quotation.createMany({
    data: [
      {
        organizationId: organization.id,
        enquiryId: enquiries[0].id,
        serviceId: byName('Matrimonial').id,
        amount: 1850,
        details: 'Matrimonial package — 3 days surveillance + report',
        status: 'ISSUED',
        followUpAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
      },
      {
        organizationId: organization.id,
        enquiryId: enquiries[2].id,
        serviceId: byName('Surveillance').id,
        amount: 2400,
        details: '5-day surveillance with daily updates',
        status: 'ACCEPTED',
      },
      {
        organizationId: organization.id,
        enquiryId: enquiries[1].id,
        serviceId: byName('tracing').id,
        amount: 650,
        details: 'Individual tracing — standard turnaround',
        status: 'ISSUED',
      },
    ],
  })

  const cases = []
  const caseSpecs = [
    {
      reference: `INV-${year}-0001`,
      clientId: jane.id,
      serviceId: byName('Matrimonial')?.id,
      status: 'QUOTED',
      quotedPrice: 1850,
      agreedPrice: null,
      instructions: 'Focus on weekday evenings. Client prefers email updates.',
      managementNotes: 'Awaiting acceptance of quotation',
    },
    {
      reference: `INV-${year}-0002`,
      clientId: sophie.id,
      serviceId: byName('Surveillance')?.id,
      status: 'IN_PROGRESS',
      quotedPrice: 2400,
      agreedPrice: 2400,
      assignedInvestigatorId: investigator.id,
      assignedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
      startDate: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
      expectedCompletionDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
      instructions: 'Cover workplace arrivals and weekend activity.',
      managementNotes: 'Allocated to Alex',
    },
    {
      reference: `INV-${year}-0003`,
      clientId: james.id,
      serviceId: byName('tracing')?.id,
      status: 'AWAITING_PAYMENT',
      quotedPrice: 650,
      agreedPrice: 650,
      instructions: 'Trace last known address in Manchester area.',
    },
    {
      reference: `INV-${year}-0004`,
      clientId: oliver.id,
      serviceId: byName('Fraud')?.id,
      status: 'READY_FOR_ALLOCATION',
      quotedPrice: 3200,
      agreedPrice: 3000,
      instructions: 'Commercial fraud — review bank correspondence first.',
      managementNotes: 'Documents verified — ready to allocate',
    },
    {
      reference: `INV-${year}-0005`,
      clientId: amelia.id,
      serviceId: byName('Missing')?.id,
      status: 'NEW_ENQUIRY',
      quotedPrice: 1200,
      instructions: 'Gather last-seen timeline from family.',
    },
  ]

  for (const spec of caseSpecs) {
    const created = await prisma.investigation.create({
      data: {
        organizationId: organization.id,
        ...spec,
      },
    })
    await seedCaseChecklist(created.id)
    cases.push(created)
  }

  await prisma.payment.createMany({
    data: [
      {
        organizationId: organization.id,
        clientId: sophie.id,
        investigationId: cases[1].id,
        amount: 1200,
        status: 'PART_PAYMENT',
        method: 'card',
        notes: '50% deposit received',
        recordedById: office.id,
        receivedAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000),
      },
      {
        organizationId: organization.id,
        clientId: james.id,
        investigationId: cases[2].id,
        amount: 650,
        status: 'AWAITING_PAYMENT',
        method: 'bank_transfer',
        notes: 'Invoice sent — awaiting funds',
        recordedById: office.id,
      },
      {
        organizationId: organization.id,
        clientId: oliver.id,
        investigationId: cases[3].id,
        amount: 3000,
        status: 'PAYMENT_RECEIVED',
        method: 'bank_transfer',
        notes: 'Full payment cleared',
        recordedById: admin.id,
        receivedAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
      },
    ],
  })

  await prisma.callLog.createMany({
    data: [
      {
        organizationId: organization.id,
        direction: 'INCOMING',
        handlerId: office.id,
        clientId: jane.id,
        telephone: jane.telephone,
        personSpokenTo: jane.fullName,
        purpose: 'Initial enquiry',
        servicesDiscussed: 'Matrimonial investigations',
        notes: 'Client requested a callback next week',
        outcome: 'FOLLOW_UP_REQUIRED',
        contactOrigin: 'CLIENT_TELEPHONE',
        followUpAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
      {
        organizationId: organization.id,
        direction: 'OUTGOING',
        handlerId: office.id,
        clientId: sophie.id,
        investigationId: cases[1].id,
        telephone: sophie.telephone,
        personSpokenTo: sophie.fullName,
        purpose: 'Progress update',
        notes: 'Confirmed day-2 surveillance findings',
        outcome: 'INVESTIGATION_UPDATE',
        contactOrigin: 'BUSINESS_TELEPHONE',
      },
      {
        organizationId: organization.id,
        direction: 'INCOMING',
        handlerId: admin.id,
        clientId: oliver.id,
        telephone: oliver.telephone,
        personSpokenTo: oliver.fullName,
        purpose: 'Payment confirmation',
        notes: 'Client confirmed bank transfer sent',
        outcome: 'PAYMENT_CONFIRMED',
        contactOrigin: 'CLIENT_TELEPHONE',
      },
    ],
  })

  await prisma.reminder.createMany({
    data: [
      {
        organizationId: organization.id,
        userId: office.id,
        clientId: jane.id,
        investigationId: cases[0].id,
        title: 'Follow up quotation with Jane Doe',
        dueAt: new Date(Date.now() + 1 * 24 * 60 * 60 * 1000),
      },
      {
        organizationId: organization.id,
        userId: office.id,
        clientId: james.id,
        investigationId: cases[2].id,
        title: 'Chase outstanding payment — James Carter',
        dueAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
      },
      {
        organizationId: organization.id,
        userId: admin.id,
        investigationId: cases[3].id,
        title: 'Allocate investigator for Oliver Wright fraud case',
        dueAt: new Date(Date.now() + 12 * 60 * 60 * 1000),
      },
    ],
  })

  console.log(
    `Dummy company data: ${clients.length} clients, ${enquiries.length} enquiries, ${cases.length} cases, quotations/payments/calls/reminders added`
  )
}

async function main() {
  const rounds = Number(process.env.BCRYPT_ROUNDS || 12)

  const platformOrg = await prisma.organization.upsert({
    where: { slug: 'platform' },
    update: { isPlatform: true, status: 'ACTIVE', plan: 'platform', trialEndsAt: null },
    create: {
      name: 'Investigators CRM Platform',
      slug: 'platform',
      status: 'ACTIVE',
      plan: 'platform',
      trialEndsAt: null,
      isPlatform: true,
    },
  })

  const platformHash = await bcrypt.hash('Platform@Secure123!', rounds)
  const platformAdmin = await prisma.user.upsert({
    where: { email: 'platform@bespoke.local' },
    update: {
      organizationId: platformOrg.id,
      role: 'PLATFORM_ADMIN',
      passwordHash: platformHash,
      isActive: true,
    },
    create: {
      organizationId: platformOrg.id,
      email: 'platform@bespoke.local',
      passwordHash: platformHash,
      firstName: 'Platform',
      lastName: 'Operator',
      role: 'PLATFORM_ADMIN',
      phone: '07000000001',
    },
  })

  const organization = await prisma.organization.upsert({
    where: { slug: 'demo-investigations' },
    update: {
      name: 'Demo Investigations',
      status: 'ACTIVE',
      plan: 'demo',
      trialEndsAt: null,
    },
    create: {
      name: 'Demo Investigations',
      slug: 'demo-investigations',
      status: 'ACTIVE',
      plan: 'demo',
      trialEndsAt: null,
    },
  })

  const passwordHash = await bcrypt.hash('Admin@Secure123!', rounds)
  const admin = await prisma.user.upsert({
    where: { email: 'admin@bespoke.local' },
    update: { organizationId: organization.id, passwordHash, isActive: true },
    create: {
      organizationId: organization.id,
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
    update: { organizationId: organization.id, passwordHash: officeHash, isActive: true },
    create: {
      organizationId: organization.id,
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
    update: { organizationId: organization.id, passwordHash: invHash, isActive: true },
    create: {
      organizationId: organization.id,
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

  // Ensure investigator profile exists on re-seed
  await prisma.investigatorProfile.upsert({
    where: { userId: investigator.id },
    update: {
      areasCovered: 'London, South East',
      specialities: 'Surveillance, Matrimonial',
      availability: 'Available',
    },
    create: {
      userId: investigator.id,
      areasCovered: 'London, South East',
      specialities: 'Surveillance, Matrimonial',
      availability: 'Available',
    },
  })

  const serviceCount = await prisma.service.count({ where: { organizationId: organization.id } })
  if (serviceCount === 0) {
    await withTenant(organization.id, () => provisionOrganizationDefaults(organization.id))
  }

  await seedCompanyDummyData({ organization, admin, office, investigator })

  console.log('Seed complete (multi-tenant SaaS)')
  console.log('Platform org: Investigators CRM Platform (slug: platform)')
  console.log('Platform Admin: platform@bespoke.local / Platform@Secure123!')
  console.log('Demo company: Demo Investigations (slug: demo-investigations)')
  console.log('Super Admin: admin@bespoke.local / Admin@Secure123!')
  console.log('Office Admin: office@bespoke.local / Office@Secure123!')
  console.log('Investigator: investigator@bespoke.local / Invest@Secure123!')
  console.log({
    platformOrgId: platformOrg.id,
    platformAdminId: platformAdmin.id,
    orgId: organization.id,
    adminId: admin.id,
    officeId: office.id,
    investigatorId: investigator.id,
  })
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
