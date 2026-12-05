import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { initializeApp } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { createHash } from 'node:crypto'

initializeApp()
const db = getFirestore()
const storage = getStorage()
const REGION = 'asia-south1'
const allowedResumeTypes = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
])

function cleanString(value, field, required = false, max = 500) {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', `Invalid ${field}.`)
  const clean = value.trim()
  if ((required && !clean) || clean.length > max) throw new HttpsError('invalid-argument', `Invalid ${field}.`)
  return clean
}

function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '')
  return `+${digits}`
}

function phoneKey(phoneE164) {
  return createHash('sha256').update(phoneE164).digest('hex')
}

export const submitApplication = onCall({ region: REGION, maxInstances: 20 }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Verify your mobile number before submitting.')
  const verifiedPhone = request.auth.token.phone_number
  if (!verifiedPhone || normalizePhone(verifiedPhone) !== normalizePhone(request.data?.phoneE164)) {
    throw new HttpsError('permission-denied', 'The verified phone number must match the application phone number.')
  }

  const data = request.data || {}
  const application = {
    name: cleanString(data.name, 'name', true, 100),
    phone: cleanString(data.phone, 'phone', true, 30),
    phoneE164: normalizePhone(verifiedPhone),
    role: cleanString(data.role, 'role', true, 100),
    experience: cleanString(data.experience || 'No experience yet', 'experience', false, 80),
    location: cleanString(data.location, 'location', true, 150),
    availability: cleanString(data.availability || 'Need to discuss', 'availability', false, 80),
    introduction: cleanString(data.introduction || '', 'introduction', false, 1000),
    email: cleanString(data.email || '', 'email', false, 254),
    userId: request.auth.uid,
    resumePath: cleanString(data.resumePath || '', 'resumePath', false, 500),
    resumeName: cleanString(data.resumeName || '', 'resumeName', false, 255),
    status: 'New',
    createdAt: FieldValue.serverTimestamp(),
  }

  if (application.resumePath) {
    if (!application.resumePath.startsWith(`resumes/${request.auth.uid}/`) || !application.resumeName) {
      throw new HttpsError('invalid-argument', 'The CV upload path is invalid.')
    }
    const metadata = await storage.bucket().file(application.resumePath).getMetadata().catch(() => null)
    const fileMetadata = metadata?.[0]
    if (!fileMetadata || Number(fileMetadata.size || 0) > 10 * 1024 * 1024 || !allowedResumeTypes.has(fileMetadata.contentType)) {
      throw new HttpsError('invalid-argument', 'The uploaded CV is missing, too large, or has an unsupported file type.')
    }
  } else {
    application.resumePath = ''
    application.resumeName = ''
  }

  const digest = phoneKey(application.phoneE164)
  const keyRef = db.collection('applicationKeys').doc(digest)
  const applicationRef = db.collection('applications').doc()
  const nationalDigits = application.phoneE164.slice(-10)

  // Check records submitted before the unique-key collection was introduced.
  const [legacyE164, legacyNational, legacyRaw] = await Promise.all([
    db.collection('applications').where('phoneE164', '==', application.phoneE164).limit(1).get(),
    db.collection('applications').where('phone', '==', nationalDigits).limit(1).get(),
    db.collection('applications').where('phone', '==', application.phone).limit(1).get(),
  ])
  const legacyMatch = [legacyE164, legacyNational, legacyRaw].find((snapshot) => !snapshot.empty)
  if (legacyMatch) {
    if (application.resumePath) await storage.bucket().file(application.resumePath).delete().catch(() => {})
    throw new HttpsError('already-exists', 'An application has already been received for this mobile number.')
  }

  const outcome = await db.runTransaction(async (transaction) => {
    const keySnapshot = await transaction.get(keyRef)
    if (keySnapshot.exists) return { duplicate: true }
    transaction.create(applicationRef, application)
    transaction.create(keyRef, { applicationId: applicationRef.id, phoneHash: digest, createdAt: FieldValue.serverTimestamp() })
    return { duplicate: false }
  })

  if (outcome.duplicate) {
    if (application.resumePath) await storage.bucket().file(application.resumePath).delete().catch(() => {})
    throw new HttpsError('already-exists', 'An application has already been received for this mobile number.')
  }
  return { success: true, applicationId: applicationRef.id }
})
