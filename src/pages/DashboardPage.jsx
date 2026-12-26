import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import useAuth from '../context/useAuth'
import Icon from '../components/Icon'
import { db } from '../lib/firebase'
import { collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore'
import { t } from '../lib/i18n'
import ApplicationEditForm from '../components/ApplicationEditForm'
import { ref, uploadBytes } from 'firebase/storage'
import { storage } from '../lib/firebase'
import { validateWorkVideo } from '../lib/workVideo'

const statusKeys = { New: 'newStatus', Contacted: 'contactedStatus', Interview: 'interviewStatus', Hired: 'hiredStatus', 'Not selected': 'notSelectedStatus' }

export default function DashboardPage({ lang, jobs }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [applications, setApplications] = useState([])
  const [editing, setEditing] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!db || !user) return undefined
    let byUser = []
    let byEmail = []
    const sync = () => {
      const merged = new Map([...byUser, ...byEmail].map((application) => [application.id, application]))
      setApplications([...merged.values()])
    }
    const subscriptions = [onSnapshot(query(collection(db, 'applications'), where('userId', '==', user.uid)), (snapshot) => { byUser = snapshot.docs.map((item) => ({ id: item.id, ...item.data() })); sync() }, (err) => setError(err.message))]
    if (user.email) subscriptions.push(onSnapshot(query(collection(db, 'applications'), where('email', '==', user.email.toLowerCase())), (snapshot) => { byEmail = snapshot.docs.map((item) => ({ id: item.id, ...item.data() })); sync() }, (err) => setError(err.message)))
    return () => subscriptions.forEach((unsubscribe) => unsubscribe())
  }, [user])
  const handleLogout = async () => { await logout(); navigate('/') }
  const saveApplication = async (changes) => {
    try {
      const { workVideoFile, ...details } = changes
      if (workVideoFile) {
        await validateWorkVideo(workVideoFile)
        if (!storage) throw new Error(t(lang, 'storageSetupError'))
        const videoPath = `workVideos/${user.uid}/${crypto.randomUUID()}_${workVideoFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`
        await uploadBytes(ref(storage, videoPath), workVideoFile, { contentType: workVideoFile.type })
        details.workVideoPath = videoPath
        details.workVideoName = workVideoFile.name
      }
      await updateDoc(doc(db, 'applications', editing.id), details)
      setEditing(null)
      setError('')
    } catch (err) { setError(err.message?.startsWith('workVideo') ? t(lang, err.message) : err.message) }
  }
  return <main className="auth-page dashboard-page"><section className="application-card dashboard-card"><div className="section-heading"><div><span className="overline">{t(lang, 'yourAccount')}</span><h2>{t(lang, 'yourApplications')}</h2></div><button className="secondary" onClick={handleLogout}>{t(lang, 'signOut')}</button></div>{error && <p className="auth-error" role="alert">{error}</p>}{applications.length ? <div className="table-wrap"><table><thead><tr><th>{t(lang, 'job')}</th><th>{t(lang, 'status')}</th><th></th></tr></thead><tbody>{applications.map((application) => <tr key={application.id}><td>{lang === 'hi' ? (jobs.find((job) => job.titleEn === application.role)?.titleHi || application.role) : application.role}</td><td><span className="status">{t(lang, statusKeys[application.status] || 'newStatus')}</span></td><td><button className="secondary" onClick={() => setEditing(application)}>{t(lang, 'editApplication')}</button></td></tr>)}</tbody></table></div> : <div className="success"><div><Icon name="briefcase"/></div><h2>{t(lang, 'noApplications')}</h2><p>{t(lang, 'applyWithoutAccount')}</p><button className="primary" onClick={() => navigate('/apply')}>{t(lang, 'browseJobs')}</button></div>}</section>{editing && <div className="edit-overlay"><section className="edit-card"><h2>{t(lang, 'editApplication')}</h2><ApplicationEditForm application={editing} jobs={jobs} lang={lang} allowVideo onCancel={() => setEditing(null)} onSave={saveApplication}/></section></div>}</main>
}
