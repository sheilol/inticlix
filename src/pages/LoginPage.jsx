import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { RecaptchaVerifier, signInWithPhoneNumber } from 'firebase/auth'
import useAuth from '../context/useAuth'
import { auth, functions } from '../lib/firebase'
import { httpsCallable } from 'firebase/functions'
import Icon from '../components/Icon'
import { authErrorMessage, t } from '../lib/i18n'

function toE164(value, lang) {
  const digits = value.trim().replace(/\D/g, '')
  if (value.trim().startsWith('+')) return `+${digits}`
  if (digits.length === 10) return `+91${digits}`
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`
  throw new Error(t(lang, 'invalidPhone'))
}

export default function LoginPage({ lang }) {
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [creatingAccount, setCreatingAccount] = useState(false)
  const [phoneMode, setPhoneMode] = useState(false)
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState('')
  const [confirmation, setConfirmation] = useState(null)
  const [emailOtpRequired, setEmailOtpRequired] = useState(false)
  const [emailOtpSent, setEmailOtpSent] = useState(false)
  const [emailOtp, setEmailOtp] = useState('')
  const [otpEmail, setOtpEmail] = useState('')
  const verifierRef = useRef(null)
  const { signInWithGoogle, signInWithFacebook, signInWithEmail, createAccountWithEmail, firebaseConfigured, isAdmin, user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const finishLogin = () => navigate(location.state?.from || (isAdmin ? '/admin/applications' : '/dashboard'), { replace: true })

  useEffect(() => () => verifierRef.current?.clear(), [])
  useEffect(() => { if (user) finishLogin() }, [user, isAdmin])

  const handleProvider = async (provider) => {
    setError('')
    setSubmitting(true)
    try { await provider(); finishLogin() } catch (err) { setError(authErrorMessage(err, lang)) } finally { setSubmitting(false) }
  }

  const handleEmail = async (event) => {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    const data = new FormData(event.currentTarget)
    try {
      const email = String(data.get('email') || '').trim().toLowerCase()
      const password = String(data.get('password') || '')
      if (creatingAccount && emailOtpRequired) {
        if (!emailOtpSent || email !== otpEmail) {
          const sendCode = httpsCallable(functions, 'sendEmailSignupOtp')
          await sendCode({ email })
          setOtpEmail(email)
          setEmailOtpSent(true)
          setEmailOtp('')
          return
        }
        const verifyCode = httpsCallable(functions, 'verifyEmailSignupOtp')
        await verifyCode({ email, code: emailOtp })
        await createAccountWithEmail(email, password)
        const complete = httpsCallable(functions, 'completeEmailSignupOtp')
        await complete()
        await auth.currentUser?.reload()
      } else if (creatingAccount) await createAccountWithEmail(email, password)
      else await signInWithEmail(email, password)
      finishLogin()
    } catch (err) { setError(authErrorMessage(err, lang)) } finally { setSubmitting(false) }
  }

  const sendOtp = async () => {
    setError('')
    if (!auth) { setError(t(lang, 'authSetupError')); return }
    let normalized
    try { normalized = toE164(phone, lang) } catch (err) { setError(err.message); return }
    setSubmitting(true)
    try {
      if (!verifierRef.current) {
        verifierRef.current = new RecaptchaVerifier(auth, 'login-recaptcha', { size: 'invisible' })
      }
      const result = await signInWithPhoneNumber(auth, normalized, verifierRef.current)
      setConfirmation(result)
    } catch (err) {
      setError(authErrorMessage(err, lang))
      verifierRef.current?.clear()
      verifierRef.current = null
      document.getElementById('login-recaptcha')?.replaceChildren()
    } finally { setSubmitting(false) }
  }

  const verifyOtp = async (event) => {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      await confirmation.confirm(otp)
      navigate(location.state?.from || '/dashboard', { replace: true })
    } catch (err) { setError(authErrorMessage(err, lang)) } finally { setSubmitting(false) }
  }

  return (
    <main className="auth-page"><section className="auth-card">
      <Link className="back-link" to="/">← {t(lang, 'back')}</Link>
      <div className="auth-icon"><Icon name="user" size={24}/></div>
      <h2>{location.state?.from?.startsWith('/apply') ? t(lang, 'signInFinish') : t(lang, 'welcomeBack')}</h2>
      <p className="auth-sub">{location.state?.messageKey ? t(lang, location.state.messageKey) : (creatingAccount ? t(lang, 'createAccountContinue') : t(lang, 'continueProviders'))}</p>
      {!firebaseConfigured && <p className="auth-error">{t(lang, 'authSetupError')}</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
      <div className="auth-switch" style={{ marginBottom: 18 }}>
        <button type="button" onClick={() => { setPhoneMode(false); setError('') }}>{t(lang, 'emailLogin')}</button>
        <span> · </span>
        <button type="button" onClick={() => { setPhoneMode(true); setError('') }}>{t(lang, 'phoneLogin')}</button>
      </div>
      {phoneMode ? (
        <div className="application-form">
          {!confirmation ? <>
            <label>{t(lang, 'phone')}<input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" readOnly={Boolean(confirmation)} placeholder={lang === 'hi' ? '10 अंकों का मोबाइल नंबर' : '10-digit mobile number'} /></label>
            <div id="login-recaptcha"></div>
            <button className="primary full" type="button" disabled={submitting} onClick={sendOtp}>{submitting ? t(lang, 'pleaseWait') : t(lang, 'sendOtp')}<Icon name="arrow" size={18}/></button>
          </> : <form onSubmit={verifyOtp}>
            <label>{t(lang, 'enterOtp')}<input value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength="6" required placeholder="123456" /></label>
            <button className="primary full" type="submit" disabled={submitting}>{submitting ? t(lang, 'pleaseWait') : t(lang, 'verifyAndContinue')}<Icon name="arrow" size={18}/></button>
            <button className="secondary full" type="button" onClick={() => { setConfirmation(null); setOtp('') }}>{t(lang, 'resendOtp')}</button>
          </form>}
        </div>
      ) : <>
        <div className="social-login">
          <button type="button" className="google-btn" disabled={submitting} onClick={() => handleProvider(signInWithGoogle)}>G <span>{lang === 'hi' ? 'Google से जारी रखें' : 'Continue with Google'}</span></button>
          <button type="button" className="facebook-btn" disabled={submitting} onClick={() => handleProvider(signInWithFacebook)}>f <span>{lang === 'hi' ? 'Facebook से जारी रखें' : 'Continue with Facebook'}</span></button>
        </div>
        <div className="auth-divider"><span>{lang === 'hi' ? 'या ईमेल इस्तेमाल करें' : 'or use email'}</span></div>
        <form onSubmit={handleEmail}>
          <label>{t(lang, 'emailAddress')}<input name="email" required type="email" autoComplete="email" placeholder="you@example.com" onChange={(event) => { const email = event.target.value.trim().toLowerCase(); if (emailOtpSent && email !== otpEmail) { setEmailOtpSent(false); setEmailOtp('') } }} /></label>
          <label>{t(lang, 'password')}<input name="password" required type="password" minLength="6" autoComplete={creatingAccount ? 'new-password' : 'current-password'} placeholder={t(lang, 'passwordPlaceholder')} /></label>
          {creatingAccount && <label className="optional-checkbox"><input type="checkbox" checked={emailOtpRequired} onChange={(event) => { setEmailOtpRequired(event.target.checked); setError('') }} />{t(lang, 'verifyEmailOptional')}</label>}
          {creatingAccount && emailOtpRequired && emailOtpSent && <label>{t(lang, 'enterEmailCode')}<input value={emailOtp} onChange={(event) => setEmailOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength="6" required placeholder="123456" /><small>{t(lang, 'emailCodeSent')}</small></label>}
          <button className="primary full" type="submit" disabled={submitting}>{submitting ? t(lang, 'pleaseWait') : creatingAccount && emailOtpRequired && !emailOtpSent ? t(lang, 'sendEmailCode') : creatingAccount ? t(lang, 'createAccount') : t(lang, 'signIn')}<Icon name="arrow" size={18}/></button>
        </form>
        <p className="auth-switch">{creatingAccount ? t(lang, 'alreadyAccount') : t(lang, 'newHere')} <button type="button" onClick={() => { setCreatingAccount(!creatingAccount); setError('') }}>{creatingAccount ? t(lang, 'signIn') : t(lang, 'createAccount')}</button></p>
      </>}
    </section></main>
  )
}
