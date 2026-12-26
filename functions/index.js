import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { Buffer } from 'node:buffer'
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { defineSecret } from 'firebase-functions/params'
import nodemailer from 'nodemailer'

initializeApp()
const db = getFirestore()
const storage = getStorage()
const REGION = 'asia-south1'
const SMTP_HOST = defineSecret('SMTP_HOST')
const SMTP_PORT = defineSecret('SMTP_PORT')
const SMTP_USER = defineSecret('SMTP_USER')
const SMTP_PASS = defineSecret('SMTP_PASS')
const SMTP_FROM = defineSecret('SMTP_FROM')
const smtpSecrets = [SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM]
const allowedResumeTypes = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
])
const allowedWorkVideoTypes = new Set(['video/mp4', 'video/webm', 'video/quicktime'])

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

function emailOtpRef(email) {
  const id = createHash('sha256').update(email).digest('hex')
  return db.collection('emailSignupOtps').doc(id)
}

function otpDigest(email, code) {
  return createHmac('sha256', SMTP_PASS.value()).update(`${email}:${code}`).digest('hex')
}

export const sendEmailSignupOtp = onCall({ region: REGION, maxInstances: 5, secrets: smtpSecrets }, async (request) => {
  const email = cleanString(request.data?.email, 'email', true, 254).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpsError('invalid-argument', 'Enter a valid email address.')
  const ref = emailOtpRef(email)
  const now = Date.now()
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const codeHash = otpDigest(email, code)

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref)
    const lastSentAt = snapshot.data()?.lastSentAt?.toMillis?.() || 0
    if (lastSentAt && now - lastSentAt < 60_000) throw new HttpsError('resource-exhausted', 'Wait one minute before requesting another code.')
    transaction.set(ref, {
      codeHash,
      attempts: 0,
      lastSentAt: Timestamp.fromMillis(now),
      expiresAt: Timestamp.fromMillis(now + 10 * 60_000),
      verifiedUntil: null,
    })
  })

  try {
    const port = Number(SMTP_PORT.value())
    const transporter = nodemailer.createTransport({
      host: SMTP_HOST.value(),
      port,
      secure: port === 465,
      auth: { user: SMTP_USER.value(), pass: SMTP_PASS.value() },
    })
    await transporter.sendMail({
      from: SMTP_FROM.value(),
      to: email,
      subject: 'Your Nexora signup verification code',
      text: `Your Nexora verification code is ${code}. It expires in 10 minutes.`,
      html: `<p>Your Nexora verification code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p>This code expires in 10 minutes.</p>`,
    })
  } catch (error) {
    await ref.delete().catch(() => {})
    console.error('Email OTP delivery failed', error)
    throw new HttpsError('internal', 'Could not send the verification email. Check the email service configuration.')
  }
  return { sent: true }
})

export const verifyEmailSignupOtp = onCall({ region: REGION, maxInstances: 10, secrets: [SMTP_PASS] }, async (request) => {
  const email = cleanString(request.data?.email, 'email', true, 254).toLowerCase()
  const code = cleanString(request.data?.code, 'code', true, 6)
  if (!/^\d{6}$/.test(code)) throw new HttpsError('invalid-argument', 'Enter the 6-digit verification code.')
  const ref = emailOtpRef(email)
  const now = Date.now()
  const verified = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref)
    if (!snapshot.exists) throw new HttpsError('failed-precondition', 'Request a new email verification code.')
    const record = snapshot.data()
    if (record.verifiedUntil?.toMillis?.() > now) return true
    if (!record.expiresAt || record.expiresAt.toMillis() <= now) {
      transaction.delete(ref)
      return false
    }
    if ((record.attempts || 0) >= 5) {
      transaction.delete(ref)
      return false
    }
    const supplied = Buffer.from(otpDigest(email, code), 'hex')
    const expected = Buffer.from(record.codeHash, 'hex')
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      transaction.update(ref, { attempts: (record.attempts || 0) + 1 })
      return false
    }
    transaction.update(ref, { verifiedUntil: Timestamp.fromMillis(now + 10 * 60_000) })
    return true
  })
  if (!verified) throw new HttpsError('invalid-argument', 'That code is invalid or expired. Request a new code and try again.')
  return { verified: true }
})

export const completeEmailSignupOtp = onCall({ region: REGION, maxInstances: 10, secrets: [SMTP_PASS] }, async (request) => {
  const email = request.auth?.token?.email?.toLowerCase()
  if (!email) throw new HttpsError('unauthenticated', 'Sign in with the verified email address first.')
  const ref = emailOtpRef(email)
  const canComplete = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref)
    if (!snapshot.exists) return false
    const verifiedUntil = snapshot.data()?.verifiedUntil?.toMillis?.()
    return Boolean(verifiedUntil && verifiedUntil > Date.now())
  })
  if (!canComplete) throw new HttpsError('failed-precondition', 'Verify your email code before completing signup.')
  await getAuth().updateUser(request.auth.uid, { emailVerified: true })
  await ref.delete()
  return { complete: true }
})

export const deleteApplication = onCall({ region: REGION, maxInstances: 10 }, async (request) => {
  if (request.auth?.token?.email?.toLowerCase() !== 'inticlixu@gmail.com') {
    throw new HttpsError('permission-denied', 'Only an admin can delete applications.')
  }
  const applicationId = cleanString(request.data?.applicationId, 'applicationId', true, 150)
  const applicationRef = db.collection('applications').doc(applicationId)
  const snapshot = await applicationRef.get()
  if (!snapshot.exists) return { deleted: false }
  const application = snapshot.data()
  const keyRef = application.phoneE164 ? db.collection('applicationKeys').doc(phoneKey(normalizePhone(application.phoneE164))) : null
  await db.runTransaction(async (transaction) => {
    transaction.delete(applicationRef)
    if (keyRef) transaction.delete(keyRef)
  })
  await Promise.all([application.resumePath, application.workVideoPath].filter(Boolean).map((path) => storage.bucket().file(path).delete().catch(() => {})))
  return { deleted: true }
})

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
    email: cleanString(data.email || '', 'email', false, 254).toLowerCase(),
    permanentAddress: cleanString(data.permanentAddress || '', 'permanentAddress', false, 500),
    nativeAddress: cleanString(data.nativeAddress || '', 'nativeAddress', false, 500),
    education: cleanString(data.education || '', 'education', false, 500),
    languagesSpoken: cleanString(data.languagesSpoken || '', 'languagesSpoken', false, 300),
    previousEmployment: cleanString(data.previousEmployment || '', 'previousEmployment', false, 1000),
    userId: request.auth.uid,
    resumePath: cleanString(data.resumePath || '', 'resumePath', false, 500),
    resumeName: cleanString(data.resumeName || '', 'resumeName', false, 255),
    workVideoPath: cleanString(data.workVideoPath || '', 'workVideoPath', false, 500),
    workVideoName: cleanString(data.workVideoName || '', 'workVideoName', false, 255),
    status: 'New',
    createdAt: FieldValue.serverTimestamp(),
  }

  if (application.email) {
    const emailVerification = await emailOtpRef(application.email).get()
    const verifiedUntil = emailVerification.data()?.verifiedUntil?.toMillis?.() || 0
    if (verifiedUntil <= Date.now()) throw new HttpsError('failed-precondition', 'Verify your email address before submitting the application.')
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

  if (application.workVideoPath) {
    if (!application.workVideoPath.startsWith(`workVideos/${request.auth.uid}/`) || !application.workVideoName) {
      throw new HttpsError('invalid-argument', 'The work video path is invalid.')
    }
    const metadata = await storage.bucket().file(application.workVideoPath).getMetadata().catch(() => null)
    const fileMetadata = metadata?.[0]
    if (!fileMetadata || Number(fileMetadata.size || 0) > 100 * 1024 * 1024 || !allowedWorkVideoTypes.has(fileMetadata.contentType)) {
      throw new HttpsError('invalid-argument', 'The work video is missing, too large, or has an unsupported file type.')
    }
  } else {
    application.workVideoPath = ''
    application.workVideoName = ''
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
    if (application.workVideoPath) await storage.bucket().file(application.workVideoPath).delete().catch(() => {})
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
    if (application.workVideoPath) await storage.bucket().file(application.workVideoPath).delete().catch(() => {})
    throw new HttpsError('already-exists', 'An application has already been received for this mobile number.')
  }
  return { success: true, applicationId: applicationRef.id }
})
