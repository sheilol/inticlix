import { initializeApp } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { createHash } from 'node:crypto'

initializeApp()
const db = getFirestore()

function normalizePhone(value) {
  let digits = String(value || '').replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1)
  if (digits.length === 10) digits = `91${digits}`
  return digits ? `+${digits}` : ''
}

async function main() {
  const snapshot = await db.collection('applications').get()
  const records = snapshot.docs.sort((a, b) => {
    const at = a.data().createdAt?.toMillis?.() || 0
    const bt = b.data().createdAt?.toMillis?.() || 0
    return at - bt
  })
  let indexed = 0
  let skipped = 0
  const duplicates = []

  for (const record of records) {
    const data = record.data()
    const phone = normalizePhone(data.phoneE164 || data.phone)
    if (!phone || phone.length < 9) { skipped += 1; continue }
    const digest = createHash('sha256').update(phone).digest('hex')
    const keyRef = db.collection('applicationKeys').doc(digest)
    const result = await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(keyRef)
      if (existing.exists) return existing.data().applicationId === record.id ? 'same' : 'duplicate'
      transaction.create(keyRef, {
        applicationId: record.id,
        phoneHash: digest,
        createdAt: data.createdAt || FieldValue.serverTimestamp(),
        migrated: true,
      })
      return 'created'
    })
    if (result === 'created') indexed += 1
    else if (result === 'duplicate') duplicates.push({ applicationId: record.id, phone })
    else skipped += 1
  }

  process.stdout.write(JSON.stringify({ scanned: records.length, indexed, skipped, duplicateRecords: duplicates }, null, 2) + '\n')
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error}\n`)
  process.exitCode = 1
})
