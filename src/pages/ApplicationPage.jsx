import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { RecaptchaVerifier, signInWithPhoneNumber } from 'firebase/auth'
import { httpsCallable } from 'firebase/functions'
import { ref, uploadBytes } from 'firebase/storage'
import Icon from '../components/Icon'
import useAuth from '../context/useAuth'
import { auth, db, functions, storage } from '../lib/firebase'
import { t } from '../lib/i18n'

const draftKey = 'nexora-application-draft'
const maxResumeSize = 10 * 1024 * 1024
const resumeTypes = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}

function toE164(value) {
  const trimmed = value.trim()
  const digits = trimmed.replace(/\D/g, '')
  if (trimmed.startsWith('+')) return `+${digits}`
  if (digits.length === 10) return `+91${digits}`
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`
  throw new Error('Enter a valid mobile number with country code, or a 10-digit Indian mobile number.')
}

export default function ApplicationPage({ jobs, lang }) {
  const [searchParams] = useSearchParams()
  const { user } = useAuth()
  const [step, setStep] = useState('details')
  const [draft, setDraft] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(draftKey) || '{}') } catch { return {} }
  })
  const [phone, setPhone] = useState(draft.phone || '')
  const [otp, setOtp] = useState('')
  const [confirmation, setConfirmation] = useState(null)
  const [verifiedUser, setVerifiedUser] = useState(null)
  const verifierRef = useRef(null)
  const [file, setFile] = useState(null)
  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [sendingOtp, setSendingOtp] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => () => { verifierRef.current?.clear() }, [])

  const saveDetails = (event) => {
    event.preventDefault()
    setError('')
    const data = new FormData(event.currentTarget)
    const application = Object.fromEntries(['name', 'phone', 'role', 'experience', 'location', 'availability', 'introduction', 'email'].map((key) => [key, String(data.get(key) || '').trim()]))
    try {
      application.phoneE164 = toE164(application.phone)
    } catch (err) { setError(err.message); return }
    setDraft(application)
    setPhone(application.phone)
    sessionStorage.setItem(draftKey, JSON.stringify(application))
    setStep('verify')
  }

  const sendOtp = async () => {
    setError('')
    setNotice('')
    if (!auth) { setError(t(lang, 'authSetupError')); return }
    let phoneE164
    try { phoneE164 = toE164(phone) } catch (err) { setError(err.message); return }
    setSendingOtp(true)
    const updatedDraft = { ...draft, phone, phoneE164 }
    setDraft(updatedDraft)
    sessionStorage.setItem(draftKey, JSON.stringify(updatedDraft))
    try {
      if (!verifierRef.current) {
        verifierRef.current = new RecaptchaVerifier(auth, 'nexora-recaptcha', { size: 'invisible' })
      }
      const result = await signInWithPhoneNumber(auth, phoneE164, verifierRef.current)
      setConfirmation(result)
      setNotice(t(lang, 'otpSent'))
    } catch (err) {
      setError(err.code === 'auth/invalid-phone-number' ? t(lang, 'invalidPhone') : (err.message || t(lang, 'otpSendError')))
      verifierRef.current?.clear()
      verifierRef.current = null
      document.getElementById('nexora-recaptcha')?.replaceChildren()
    } finally { setSendingOtp(false) }
  }

  const verifyOtp = async (event) => {
    event.preventDefault()
    setError('')
    if (!confirmation || !/^\d{6}$/.test(otp)) { setError(t(lang, 'invalidOtp')); return }
    try {
      const credential = await confirmation.confirm(otp)
      const verifiedPhone = credential.user.phoneNumber
      if (verifiedPhone !== draft.phoneE164) {
        setError(t(lang, 'phoneMismatch'))
        return
      }
      setVerifiedUser(credential.user)
      setStep('submit')
      setNotice(t(lang, 'phoneVerified'))
    } catch (err) { setError(err.code === 'auth/invalid-verification-code' ? t(lang, 'invalidOtp') : (err.message || t(lang, 'otpVerifyError'))) }
  }

  const submitApplication = async (event) => {
    event.preventDefault()
    setError('')
    const worker = verifiedUser || user
    if (!worker?.phoneNumber || worker.phoneNumber !== draft.phoneE164) { setError(t(lang, 'verifyPhoneFirst')); setStep('verify'); return }
    if (!db || !functions) { setError(t(lang, 'firebaseUnavailable')); return }
    let resumePath = ''
    if (file) {
      if (file.size > maxResumeSize) { setError(t(lang, 'cvSizeError')); return }
      const extension = file.name.split('.').pop()?.toLowerCase()
      if (!resumeTypes[extension]) { setError(t(lang, 'cvTypeError')); return }
      if (!storage) { setError(t(lang, 'storageSetupError')); return }
    }
    setSubmitting(true)
    try {
      if (file) {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
        resumePath = `resumes/${worker.uid}/${crypto.randomUUID()}_${safeName}`
        await uploadBytes(ref(storage, resumePath), file, { contentType: resumeTypes[file.name.split('.').pop().toLowerCase()] })
      }
      const submit = httpsCallable(functions, 'submitApplication')
      await submit({
        name: draft.name,
        phone: draft.phone,
        phoneE164: draft.phoneE164,
        role: draft.role,
        experience: draft.experience,
        location: draft.location,
        availability: draft.availability,
        introduction: draft.introduction,
        email: draft.email,
        resumePath,
        resumeName: file?.name || '',
      })
      sessionStorage.removeItem(draftKey)
      setSubmitted(true)
    } catch (err) {
      if (err.code === 'functions/already-exists') setError(t(lang, 'duplicateApplication'))
      else setError(err.message || t(lang, 'submitError'))
    } finally { setSubmitting(false) }
  }

  const selectedJob = jobs.find((job) => job.titleEn === draft.role)
  const jobLabel = lang === 'hi' ? (selectedJob?.titleHi || draft.role) : draft.role

  return (
    <main className="form-page">
      <aside className="form-sidebar"><div className="brand-mark small"><span>N</span></div><h3>{lang === 'hi' ? 'अच्छा काम, अच्छी शुरुआत।' : 'Good work starts here.'}</h3><p>{t(lang, 'applyStepsSimple')}</p><div className="trust-note">✓ <span>{t(lang, 'phonePrivate')}<br/>{t(lang, 'onlyYouAdmin')}</span></div></aside>
      <section className="application-card">
        <Link className="back-link" to="/">← {t(lang, 'backToJobs')}</Link>
        {submitted ? (
          <div className="success"><div>✓</div><h2>{t(lang, 'applicationReceived')}</h2><p>{t(lang, 'thanksApply')}</p><Link className="primary" to="/">{t(lang, 'moreJobs')}</Link></div>
        ) : (
          <>
            <span className="overline">{step === 'details' ? t(lang, 'stepOne') : step === 'verify' ? t(lang, 'verifyStep') : t(lang, 'finalStep')}</span>
            <h2>{step === 'details' ? t(lang, 'aboutYou') : step === 'verify' ? t(lang, 'verifyMobile') : t(lang, 'reviewSubmit')}</h2>
            <p className="auth-sub">{step === 'details' ? t(lang, 'fillDetailsFirst') : step === 'verify' ? t(lang, 'otpExplanation') : t(lang, 'optionalCvHint')} {step === 'submit' && <b>{jobLabel}</b>}</p>
            {error && <p className="auth-error" role="alert">{error}</p>}
            {notice && <p className="form-note" role="status">{notice}</p>}
            {step === 'details' && (
              <form className="application-form" onSubmit={saveDetails}>
                <div className="form-row"><label>{t(lang, 'fullName')} *<input name="name" required autoComplete="name" defaultValue={draft.name || ''} placeholder={lang === 'hi' ? 'अपना नाम लिखें' : 'Your name'} /></label><label>{t(lang, 'phone')} *<input name="phone" required type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={lang === 'hi' ? 'आपका मोबाइल नंबर' : '10-digit mobile number'} /></label></div>
                <div className="form-row"><label>{t(lang, 'jobWanted')} *<select name="role" required defaultValue={draft.role || searchParams.get('role') || ''}><option value="" disabled>{t(lang, 'chooseJob')}</option>{jobs.map((job) => <option key={job.id} value={job.titleEn}>{lang === 'hi' ? job.titleHi : job.titleEn}</option>)}</select></label><label>{t(lang, 'experience')}<select name="experience" defaultValue={draft.experience || 'No experience yet'}><option value="No experience yet">{t(lang, 'noExperience')}</option><option value="Less than 1 year">{t(lang, 'lessYear')}</option><option value="1–3 years">{t(lang, 'years13')}</option><option value="4–7 years">{t(lang, 'years47')}</option><option value="8+ years">{t(lang, 'years8')}</option></select></label></div>
                <div className="form-row"><label>{t(lang, 'areaCity')} *<input name="location" required autoComplete="address-level2" defaultValue={draft.location || ''} placeholder={lang === 'hi' ? 'जैसे: व्हाइटफ़ील्ड, बेंगलुरु' : 'e.g. Whitefield, Bengaluru'} /></label><label>{t(lang, 'startWhen')}<select name="availability" defaultValue={draft.availability || 'Immediately'}><option value="Immediately">{t(lang, 'immediately')}</option><option value="Within 2 weeks">{t(lang, 'withinTwoWeeks')}</option><option value="Within a month">{t(lang, 'withinMonth')}</option><option value="Need to discuss">{t(lang, 'discuss')}</option></select></label></div>
                <label>{t(lang, 'emailOptional')}<input name="email" type="email" autoComplete="email" defaultValue={draft.email || ''} placeholder={t(lang, 'emailPlaceholder')} /></label>
                <label>{t(lang, 'skillsOptional')}<textarea name="introduction" rows="3" defaultValue={draft.introduction || ''} placeholder={t(lang, 'skillsPlaceholder')}></textarea></label>
                <p className="form-note">{t(lang, 'phoneOtpBeforeSubmit')}</p>
                <button className="primary full" type="submit">{t(lang, 'continueVerify')}<Icon name="arrow" size={18}/></button>
              </form>
            )}
            {step === 'verify' && (
              <div className="application-form">
                <label>{t(lang, 'phone')}<input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" readOnly={Boolean(confirmation)} /></label>
                <div id="nexora-recaptcha"></div>
                {!confirmation ? <button className="primary full" type="button" disabled={sendingOtp} onClick={sendOtp}>{sendingOtp ? t(lang, 'pleaseWait') : t(lang, 'sendOtp')}<Icon name="arrow" size={18}/></button> : (
                  <form onSubmit={verifyOtp}>
                    <label>{t(lang, 'enterOtp')}<input value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength="6" required placeholder="123456" /></label>
                    <button className="primary full" type="submit">{t(lang, 'verifyAndContinue')}<Icon name="arrow" size={18}/></button>
                    <button className="secondary full" type="button" onClick={() => { setConfirmation(null); setOtp(''); setError('') }}>{t(lang, 'resendOtp')}</button>
                  </form>
                )}
                <button className="secondary full" type="button" onClick={() => { setStep('details'); setConfirmation(null); setError('') }}>{t(lang, 'editDetails')}</button>
              </div>
            )}
            {step === 'submit' && (
              <form className="application-form" onSubmit={submitApplication}>
                <p className="form-note">{t(lang, 'phoneVerified')}: <b>{(verifiedUser || user)?.phoneNumber}</b></p>
                <label className="resume-upload">{t(lang, 'chooseCv')} ({t(lang, 'optional')})<input type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(event) => setFile(event.target.files?.[0] || null)} /><small>{t(lang, 'pdfWordLimit')}</small></label>
                {file && <p className="file-picked">{t(lang, 'selected')} {file.name}</p>}
                <button className="primary full" type="submit" disabled={submitting}>{submitting ? t(lang, 'pleaseWait') : t(lang, 'submitApplication')}<Icon name="arrow" size={18}/></button>
              </form>
            )}
          </>
        )}
      </section>
    </main>
  )
}
