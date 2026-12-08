const fs = require('fs')
const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { markChecklistByCategory, normaliseCategory } = require('../lib/checklist')
const { isInvestigator } = require('../lib/access')
const {
  httpError,
  parsePagination,
  paginationMeta,
  sendStoredFile,
  toRelativeUploadPath,
  resolveUploadPath,
} = require('../lib/http')

const include = {
  client: { select: { id: true, fullName: true } },
  investigation: { select: { id: true, reference: true, assignedInvestigatorId: true } },
}

function removeFile(file) {
  if (file?.path) fs.unlink(file.path, () => {})
}

function strip(doc) {
  if (doc.investigation) {
    const { assignedInvestigatorId, ...inv } = doc.investigation
    return { ...doc, investigation: inv }
  }
  return doc
}

function assertDocumentAccess(req, doc) {
  if (!isInvestigator(req.user)) return
  if (!doc.investigation || doc.investigation.assignedInvestigatorId !== req.user.id) {
    throw httpError(403, 'You can only access documents for cases assigned to you')
  }
}

async function listDocuments(req, res) {
  const pg = parsePagination(req.query)
  const where = {}
  if (req.query.clientId) where.clientId = req.query.clientId
  if (req.query.investigationId) where.investigationId = req.query.investigationId
  if (req.query.category) where.category = normaliseCategory(req.query.category)
  if (isInvestigator(req.user)) where.investigation = { assignedInvestigatorId: req.user.id }

  const [total, documents] = await Promise.all([
    prisma.document.count({ where }),
    prisma.document.findMany({
      where,
      include,
      orderBy: { createdAt: 'desc' },
      skip: pg.skip,
      take: pg.take,
    }),
  ])
  res.json({
    success: true,
    data: { documents: documents.map(strip), pagination: paginationMeta(pg, total) },
  })
}

async function uploadDocument(req, res) {
  try {
    if (!req.file) throw httpError(400, 'File is required (multipart field "file")')

    let { clientId, investigationId } = req.body
    if (investigationId) {
      const inv = await prisma.investigation.findUnique({ where: { id: investigationId } })
      if (!inv) throw httpError(400, 'Investigation not found')
      if (clientId && clientId !== inv.clientId) {
        throw httpError(400, 'Investigation does not belong to this client')
      }
      clientId = inv.clientId
    } else {
      const client = await prisma.client.findUnique({ where: { id: clientId } })
      if (!client) throw httpError(400, 'Client not found')
    }

    const category = normaliseCategory(req.body.category)
    const document = await prisma.document.create({
      data: {
        clientId,
        investigationId: investigationId || null,
        title: req.body.title || req.file.originalname,
        category,
        filePath: toRelativeUploadPath(req.file.path),
        mimeType: req.file.mimetype || null,
        uploadedById: req.user.id,
      },
    })

    let checklistItem = null
    if (investigationId && category) {
      checklistItem = await markChecklistByCategory(investigationId, category, 'RECEIVED')
    }

    await writeAudit({
      userId: req.user.id,
      action: 'DOCUMENT_UPLOADED',
      entityType: 'Document',
      entityId: document.id,
      req,
      metadata: {
        investigationId,
        clientId,
        category,
        originalName: req.file.originalname,
        size: req.file.size,
        checklistItem: checklistItem ? { id: checklistItem.id, status: checklistItem.status } : undefined,
      },
    })
    res.status(201).json({ success: true, data: { document, checklistItem } })
  } catch (err) {
    removeFile(req.file)
    throw err
  }
}

async function updateDocument(req, res) {
  const existing = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!existing) throw httpError(404, 'Document not found')
  const data = { ...req.body }
  if (req.body.category !== undefined) data.category = normaliseCategory(req.body.category)
  const document = await prisma.document.update({ where: { id: existing.id }, data })

  let checklistItem = null
  if (document.investigationId && data.category && data.category !== existing.category) {
    checklistItem = await markChecklistByCategory(document.investigationId, data.category, 'RECEIVED')
  }
  await writeAudit({
    userId: req.user.id,
    action: 'DOCUMENT_UPDATED',
    entityType: 'Document',
    entityId: document.id,
    req,
    metadata: { fields: Object.keys(req.body) },
  })
  res.json({ success: true, data: { document, checklistItem } })
}

async function downloadDocument(req, res) {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id }, include })
  if (!doc) throw httpError(404, 'Document not found')
  assertDocumentAccess(req, doc)
  await writeAudit({
    userId: req.user.id,
    action: 'DOCUMENT_DOWNLOADED',
    entityType: 'Document',
    entityId: doc.id,
    req,
  })
  return sendStoredFile(res, doc.filePath, doc.title, {
    inline: String(req.query.inline || '') === '1',
  })
}

async function deleteDocument(req, res) {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } })
  if (!doc) throw httpError(404, 'Document not found')
  await prisma.document.delete({ where: { id: doc.id } })
  fs.unlink(resolveUploadPath(doc.filePath), () => {})
  await writeAudit({
    userId: req.user.id,
    action: 'DOCUMENT_DELETED',
    entityType: 'Document',
    entityId: doc.id,
    req,
    metadata: { title: doc.title, investigationId: doc.investigationId },
  })
  res.json({ success: true, message: 'Document deleted' })
}

module.exports = {
  listDocuments,
  uploadDocument,
  updateDocument,
  downloadDocument,
  deleteDocument,
}
