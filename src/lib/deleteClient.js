/**
 * Hard-delete a client and related CRM records that don't cascade automatically.
 * Investigation.client and Quotation.enquiry lack onDelete: Cascade.
 */
async function deleteClientWithRelations(tx, { clientId, organizationId }) {
  const enquiries = await tx.enquiry.findMany({
    where: { clientId, organizationId },
    select: { id: true },
  })
  const enquiryIds = enquiries.map((e) => e.id)

  if (enquiryIds.length) {
    await tx.quotation.deleteMany({ where: { enquiryId: { in: enquiryIds } } })
    await tx.serviceDiscussion.updateMany({
      where: { enquiryId: { in: enquiryIds } },
      data: { enquiryId: null },
    })
  }

  await tx.investigation.deleteMany({ where: { clientId, organizationId } })
  await tx.client.delete({ where: { id: clientId } })
}

module.exports = { deleteClientWithRelations }
