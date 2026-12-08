const { PrismaClient } = require('@prisma/client')
const bcrypt = require('bcryptjs')
const { provisionOrganizationDefaults } = require('../src/lib/provisionOrg')
const { withTenant } = require('../src/lib/prisma')

const prisma = new PrismaClient()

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
    update: {},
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
    update: { organizationId: organization.id },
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
    update: { organizationId: organization.id },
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
    update: { organizationId: organization.id },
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

  const serviceCount = await prisma.service.count({ where: { organizationId: organization.id } })
  if (serviceCount === 0) {
    await withTenant(organization.id, () => provisionOrganizationDefaults(organization.id))
  }

  const existingClient = await prisma.client.findFirst({
    where: { organizationId: organization.id, email: 'jane.doe@example.com' },
  })

  if (!existingClient) {
    const client = await prisma.client.create({
      data: {
        organizationId: organization.id,
        fullName: 'Jane Doe',
        email: 'jane.doe@example.com',
        telephone: '07999888777',
        addressLine1: '12 High Street',
        city: 'London',
        postcode: 'SW1A 1AA',
        enquirySource: 'Website',
        notes: 'Sample client for demo organisation',
        ownerId: office.id,
      },
    })

    await prisma.enquiry.create({
      data: {
        organizationId: organization.id,
        clientId: client.id,
        handlerId: office.id,
        summary: 'Enquiry regarding matrimonial investigation',
        status: 'OPEN',
        source: 'CLIENT_TELEPHONE',
      },
    })

    await prisma.callLog.create({
      data: {
        organizationId: organization.id,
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

  console.log('Seed complete (multi-tenant SaaS)')
  console.log('Platform org: Investigators CRM Platform (slug: platform)')
  console.log('Platform Admin: platform@bespoke.local / Platform@Secure123!')
  console.log('Demo org: Demo Investigations (slug: demo-investigations)')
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
