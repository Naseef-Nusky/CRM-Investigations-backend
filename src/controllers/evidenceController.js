const fs = require('fs')
const crypto = require('crypto')
const prisma = require('../lib/prisma')
const { writeAudit } = require('../lib/audit')
const { loadInvestigationForUser } = require('../lib/access')
const { httpError, sendStoredFile, toRelativeUploadPath, resolveUploadPath } = require('../lib/http')

const scope = { select: { id: true, assignedInvestigatorId: true, status: true } }

function removeFile(file) {
  if (file?.path) fs.unlink(file.path, () => {})
}

async function sha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    fs.createReadStream(filePath)
      .on('data', (d) => hash.update(d))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject)
  })
}

async function listEvidence(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id, scope)
  const evidence = await prisma.evidence.findMany({
    where: { investigationId: investigation.id },
    orderBy: { createdAt: 'desc' },
  })
  res.json({ success: true, data: { evidence } })
}

async function uploadEvidence(req, res) {
  try {
    if (!req.file) throw httpError(400, 'File is required (multipart field "file")')
    const investigation = await loadInvestigationForUser(req, req.params.id, scope)

    const evidence = await prisma.evidence.create({
      data: {
        investigationId: investigation.id,
        title: req.body?.title || req.file.originalname,
        filePath: toRelativeUploadPath(req.file.path),
        mimeType: req.file.mimetype || null,
        notes: req.body?.notes || null,
        uploadedById: req.user.id,
      },
    })
    await writeAudit({
      userId: req.user.id,
      action: 'EVIDENCE_UPLOADED',
      entityType: 'Investigation',
      entityId: investigation.id,
      req,
      metadata: {
        evidenceId: evidence.id,
        originalName: req.file.originalname,
        size: req.file.size,
        sha256: await sha256(req.file.path),
      },
    })
    res.status(201).json({ success: true, data: { evidence } })
  } catch (err) {
    removeFile(req.file)
    throw err
  }
}

async function downloadEvidence(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id, scope)
  const evidence = await prisma.evidence.findFirst({
    where: { id: req.params.evidenceId, investigationId: investigation.id },
  })
  if (!evidence) throw httpError(404, 'Evidence not found')
  await writeAudit({
    userId: req.user.id,
    action: 'EVIDENCE_DOWNLOADED',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: { evidenceId: evidence.id },
  })
  return sendStoredFile(res, evidence.filePath, evidence.title, {
    inline: String(req.query.inline || '') === '1',
  })
}

async function deleteEvidence(req, res) {
  const investigation = await loadInvestigationForUser(req, req.params.id, scope)
  const evidence = await prisma.evidence.findFirst({
    where: { id: req.params.evidenceId, investigationId: investigation.id },
  })
  if (!evidence) throw httpError(404, 'Evidence not found')
  await prisma.evidence.delete({ where: { id: evidence.id } })
  fs.unlink(resolveUploadPath(evidence.filePath), () => {})
  await writeAudit({
    userId: req.user.id,
    action: 'EVIDENCE_DELETED',
    entityType: 'Investigation',
    entityId: investigation.id,
    req,
    metadata: { evidenceId: evidence.id, title: evidence.title },
  })
  res.json({ success: true, message: 'Evidence deleted' })
}

module.exports = { listEvidence, uploadEvidence, downloadEvidence, deleteEvidence }
