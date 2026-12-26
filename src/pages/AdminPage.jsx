import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import useAuth from '../context/useAuth'
import Icon from '../components/Icon'
import { db, functions, storage } from '../lib/firebase'
import { addDoc, collection, doc, onSnapshot, orderBy, query, setDoc, updateDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { getDownloadURL, ref } from 'firebase/storage'
import { t } from '../lib/i18n'
import ApplicationEditForm from '../components/ApplicationEditForm'

const statuses = [['New', 'newStatus'], ['Contacted', 'contactedStatus'], ['Interview', 'interviewStatus'], ['Hired', 'hiredStatus'], ['Not selected', 'notSelectedStatus']]

export default function AdminPage({ jobs, lang }) {
  const { logout, user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [applications, setApplications] = useState([])
  const [loading, setLoading] = useState(Boolean(db))
  const [error, setError] = useState(db ? '' : t(lang, 'firebaseConfigMissing'))
  const [editingApplication, setEditingApplication] = useState(null)
  const [editingJob, setEditingJob] = useState(null)
  const [saving, setSaving] = useState(false)
  const isJobsPage = location.pathname === '/admin/jobs'

  useEffect(() => {
    if (!db) return undefined
    return onSnapshot(query(collection(db, 'applications'), orderBy('createdAt', 'desc')), (snapshot) => {
      setApplications(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })))
      setLoading(false)
      setError('')
    }, (err) => { setError(lang === 'hi' ? t(lang, 'firestoreDenied') : err.message); setLoading(false) })
  }, [lang])

  const handleLogout = async () => { await logout(); navigate('/') }
  const updateStatus = async (id, status) => {
    try { await updateDoc(doc(db, 'applications', id), { status }) }
    catch (err) { setError(lang === 'hi' ? t(lang, 'firestoreDenied') : err.message) }
  }
  const deleteApplication = async (application) => {
    if (!window.confirm(`Delete the application from ${application.name || 'this applicant'}? This cannot be undone.`)) return
    try { if (!functions) throw new Error('Firebase Functions is not configured'); await httpsCallable(functions, 'deleteApplication')({ applicationId: application.id }); setError('') }
    catch (err) { setError(lang === 'hi' ? t(lang, 'firestoreDenied') : err.message) }
  }
  const saveApplication = async (changes) => {
    try { await updateDoc(doc(db, 'applications', editingApplication.id), changes); setEditingApplication(null); setError('') }
    catch (err) { setError(err.message) }
  }
  const saveJob = async (event) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const titleEn = String(data.get('titleEn') || '').trim()
    if (!titleEn) return
    setSaving(true)
    try {
      const previous = editingJob.id ? (jobs.find((job) => job.id === editingJob.id) || {}) : {}
      const job = { ...previous, titleEn, location: String(data.get('location') || '').trim(), pay: String(data.get('pay') || '').trim(), type: String(data.get('type') || '').trim(), active: true, accent: previous.accent || 'green' }
      if (editingJob.id) await setDoc(doc(db, 'jobs', editingJob.id), job, { merge: true })
      else await addDoc(collection(db, 'jobs'), job)
      setEditingJob(null)
      setError('')
    } catch (err) { setError(err.message) } finally { setSaving(false) }
  }
  const setJobActive = async (job, active) => {
    try { await setDoc(doc(db, 'jobs', job.id), { ...job, active }, { merge: true }); setError('') }
    catch (err) { setError(err.message) }
  }
  const openResume = async (application) => {
    try {
      if (!storage) throw new Error('Storage bucket is not configured')
      const url = await getDownloadURL(ref(storage, application.resumePath))
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (err) { setError(lang === 'hi' ? t(lang, 'cvOpenError') : `Could not open CV: ${err.message}`) }
  }
  const openWorkVideo = async (application) => {
    try {
      if (!storage) throw new Error('Storage bucket is not configured')
      const url = await getDownloadURL(ref(storage, application.workVideoPath))
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (err) { setError(err.message) }
  }
  const jobTitle = (role) => lang === 'hi' ? (jobs.find((job) => job.titleEn === role)?.titleHi || role) : role
  const statusLabel = (value) => t(lang, statuses.find(([status]) => status === value)?.[1] || 'newStatus')
  const experienceLabel = (value) => lang === 'hi' ? ({ 'No experience yet': t(lang, 'noExperience'), 'Less than 1 year': t(lang, 'lessYear'), '1–3 years': t(lang, 'years13'), '4–7 years': t(lang, 'years47'), '8+ years': t(lang, 'years8') }[value] || value) : value

  return (
    <main className="admin-page">
      <aside className="admin-sidebar"><Link className="brand" to="/"><div className="brand-mark small"><span>N</span></div><strong>Nexora</strong></Link><nav><Link className={!isJobsPage ? 'selected' : ''} to="/admin/applications"><Icon name="user" size={18}/>{t(lang, 'applications')}</Link><Link className={isJobsPage ? 'selected' : ''} to="/admin/jobs"><Icon name="briefcase" size={18}/>{t(lang, 'jobOpenings')}</Link></nav><button className="logout" onClick={handleLogout}>{t(lang, 'logout')}</button></aside>
      <section className="admin-content">
        <div className="admin-heading"><div><span className="overline">{t(lang, 'recruitment')}</span><h2>{isJobsPage ? t(lang, 'jobOpenings') : t(lang, 'applications')}{!isJobsPage && <span className="admin-count">{applications.length}</span>}</h2></div><div className="admin-avatar" title={user?.email}>{user?.email?.slice(0, 2).toUpperCase() || 'AD'}</div></div>
        {error && <p className="auth-error" role="alert">{error}</p>}
        {isJobsPage ? <div className="job-admin-list"><div className="job-admin-toolbar"><p>{t(lang, 'currentJobs')}</p><button className="primary" onClick={() => setEditingJob({ id: '', titleEn: '', location: '', pay: '', type: '' })}>{t(lang, 'addJob')}</button></div>{jobs.map((job) => <div key={job.id}><Icon name="briefcase" size={18}/><b>{jobTitle(job.titleEn)}</b><span>{job.location} · {job.pay}</span><button className="secondary" onClick={() => setEditingJob(job)}>{t(lang, 'edit')}</button><button className="secondary" onClick={() => setJobActive(job, job.active === false)}>{t(lang, job.active === false ? 'restoreJob' : 'deleteJob')}</button></div>)}</div> : loading ? <p className="loading-note">{t(lang, 'loadingApplications')}</p> : <div className="table-wrap"><table><thead><tr><th>{t(lang, 'worker')}</th><th>{t(lang, 'appliedJob')}</th><th>{t(lang, 'phone')}</th><th>{t(lang, 'experienceShort')}</th><th>{t(lang, 'area')}</th><th>{t(lang, 'cv')}</th><th>{t(lang, 'additionalDetails')}</th><th>{t(lang, 'appliedOn')}</th><th>{t(lang, 'status')}</th><th></th></tr></thead><tbody>{applications.length ? applications.map((application) => <tr key={application.id}><td><b>{application.name || t(lang, 'worker')}</b>{application.email && <small className="worker-email">{application.email}</small>}</td><td>{jobTitle(application.role)}</td><td><a href={`tel:${application.phone}`}>{application.phone}</a></td><td>{experienceLabel(application.experience)}</td><td>{application.location}</td><td><div>{application.resumePath ? <button className="cv-link" onClick={() => openResume(application)}>{application.resumeName || t(lang, 'openCv')}</button> : <span className="muted">?</span>}{application.workVideoPath && <button className="cv-link" onClick={() => openWorkVideo(application)}>{application.workVideoName || t(lang, 'workVideo')}</button>}</div></td><td className="extra-details">{(() => { const details = [['permanentAddress', 'permanentAddress'], ['nativeAddress', 'nativeAddress'], ['education', 'education'], ['languagesSpoken', 'languagesSpoken'], ['previousEmployment', 'previousEmployment']].filter(([field]) => application[field]); return details.length ? details.map(([field, label]) => <div key={field}><b>{t(lang, label)}:</b> {application[field]}</div>) : '—' })()}</td><td>{application.createdAt?.toDate ? application.createdAt.toDate().toLocaleDateString(lang === 'hi' ? 'hi-IN' : lang === 'ru' ? 'ru-RU' : lang === 'uk' ? 'uk-UA' : 'en-IN') : t(lang, 'applied')}</td><td><select className="status-select" aria-label={`${t(lang, 'status')} — ${application.name}`} value={application.status || 'New'} onChange={(event) => updateStatus(application.id, event.target.value)}>{statuses.map(([value]) => <option key={value} value={value}>{statusLabel(value)}</option>)}</select></td><td><button className="secondary" onClick={() => setEditingApplication(application)}>{t(lang, 'editApplication')}</button><button className="secondary" onClick={() => deleteApplication(application)}>Delete</button></td></tr>) : <tr><td colSpan="10" className="empty">{t(lang, 'noApplicationsYet')}</td></tr>}</tbody></table></div>}
      </section>
      {editingApplication && <div className="edit-overlay"><section className="edit-card"><h2>{t(lang, 'editApplication')}</h2><ApplicationEditForm application={editingApplication} jobs={jobs} lang={lang} onCancel={() => setEditingApplication(null)} onSave={saveApplication}/></section></div>}
      {editingJob && <div className="edit-overlay"><section className="edit-card"><h2>{editingJob.id ? t(lang, 'edit') : t(lang, 'addJob')}</h2><form className="application-form" onSubmit={saveJob}><label>{t(lang, 'jobTitle')}<input name="titleEn" required defaultValue={editingJob.titleEn || ''}/></label><label>{t(lang, 'city')}<input name="location" required defaultValue={editingJob.location || ''}/></label><label>{t(lang, 'pay')}<input name="pay" defaultValue={editingJob.pay || ''}/></label><label>{t(lang, 'jobType')}<input name="type" defaultValue={editingJob.type || ''}/></label><div className="edit-form-actions"><button className="primary" disabled={saving}>{saving ? t(lang, 'pleaseWait') : t(lang, 'saveJob')}</button><button className="secondary" type="button" onClick={() => setEditingJob(null)}>{t(lang, 'cancel')}</button></div></form></section></div>}
    </main>
  )
}
