import { t } from '../lib/i18n'

const fields = ['name', 'email', 'experience', 'location', 'availability', 'introduction', 'permanentAddress', 'nativeAddress', 'education', 'languagesSpoken', 'previousEmployment']

export default function ApplicationEditForm({ application, jobs, lang, allowVideo = false, onCancel, onSave }) {
  const submit = (event) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const changes = Object.fromEntries(fields.map((field) => [field, String(data.get(field) || '').trim()]))
    changes.role = String(data.get('role') || '').trim()
    const video = data.get('workVideo')
    if (video instanceof File && video.size) changes.workVideoFile = video
    onSave(changes)
  }

  return <form className="application-form edit-application-form" onSubmit={submit}>
    <label>{t(lang, 'fullName')}<input name="name" required defaultValue={application.name || ''} /></label>
    <label>{t(lang, 'emailAddress')}<input name="email" type="email" readOnly defaultValue={application.email || ''} /></label>
    <label>{t(lang, 'jobWanted')}<select name="role" required defaultValue={application.role || ''}>{application.role && !jobs.some((job) => job.active !== false && job.titleEn === application.role) && <option value={application.role}>{application.role}</option>}{jobs.filter((job) => job.active !== false).map((job) => <option key={job.id} value={job.titleEn}>{job.titleEn}</option>)}</select></label>
    <label>{t(lang, 'experience')}<input name="experience" defaultValue={application.experience || ''} /></label>
    <label>{t(lang, 'areaCity')}<input name="location" required defaultValue={application.location || ''} /></label>
    <label>{t(lang, 'startWhen')}<input name="availability" defaultValue={application.availability || ''} /></label>
    <label>{t(lang, 'skillsOptional')}<textarea name="introduction" rows="2" defaultValue={application.introduction || ''} /></label>
    {['permanentAddress', 'nativeAddress', 'education', 'languagesSpoken', 'previousEmployment'].map((field) => <label key={field}>{t(lang, field)}<textarea name={field} rows="2" defaultValue={application[field] || ''} /></label>)}
    {allowVideo && <label className="resume-upload">{t(lang, 'workVideo')} ({t(lang, 'optional')}){application.workVideoName && <small>{t(lang, 'currentVideo')}: {application.workVideoName}</small>}<input name="workVideo" type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"/><small>{t(lang, 'workVideoLimit')}</small></label>}
    <div className="edit-form-actions"><button className="primary" type="submit">{t(lang, 'saveChanges')}</button><button className="secondary" type="button" onClick={onCancel}>{t(lang, 'cancel')}</button></div>
  </form>
}
