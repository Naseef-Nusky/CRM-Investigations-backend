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
