import { useState, useEffect, useRef } from 'react'
import axios from 'axios'

const api = axios.create({ baseURL: import.meta.env.VITE_API_URL ? `${import.meta.env.VITE_API_URL}/api` : '/api' })

const REQUIRED_FIELDS = [
  { key: 'companyName', label: 'Company Name' },
  { key: 'contactName', label: 'Contact Name' },
  { key: 'contactPhone', label: 'Contact Phone' },
  { key: 'contactEmail', label: 'Contact Email' },
  { key: 'siteAddress', label: 'Site Address' },
  { key: 'customersNeed', label: "Customer's Need" },
  { key: 'equipmentDescription', label: 'Equipment Description' },
  { key: 'problemDescription', label: 'Description of Issue' },
  { key: 'submitterName', label: 'Your Name' },
  { key: 'submitterPhone', label: 'Your Phone' },
]

const INITIAL = {
  companyName: '', contactName: '', contactPhone: '', contactEmail: '',
  smsConsent: '',
  siteAddress: '', customersNeed: '', assetNumber: '', equipmentDescription: '',
  problemDescription: '', submitterName: '', submitterPhone: '',
  assetUnknown: false,
}

// TEST VERSION of the service request form (12/4/2026), served at /new.
// Adds the customer's equipment on rent (after a staff PIN check) and makes
// Asset Number required unless "Not sure / not listed" is ticked. The live
// form (App.jsx) is unchanged.
export default function NewForm() {
  const [form, setForm] = useState({ ...INITIAL })
  const pickedSite = useRef('')
  const [photos, setPhotos] = useState([])
  const [previews, setPreviews] = useState([])
  const [errors, setErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [uploadProgress, setUploadProgress] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [result, setResult] = useState(null)
  const [copied, setCopied] = useState(false)

  // Submitter dropdown is driven by GET /api/submitters (Techs sheet rows
  // where Active=TRUE AND Show_In_Submit=TRUE). On fetch failure we fall
  // back to a free-text input so the form is never blocked by an API hiccup.
  const [submitters, setSubmitters] = useState([])
  const [submittersLoading, setSubmittersLoading] = useState(true)
  const [submittersError, setSubmittersError] = useState(false)

  useEffect(() => {
    let cancelled = false
    api.get('/submitters')
      .then(res => {
        if (cancelled) return
        setSubmitters(Array.isArray(res.data) ? res.data : [])
        setSubmittersError(false)
      })
      .catch(err => {
        if (cancelled) return
        console.warn('[submit] /api/submitters failed — falling back to free-text name input:', err.message)
        setSubmittersError(true)
      })
      .finally(() => { if (!cancelled) setSubmittersLoading(false) })
    return () => { cancelled = true }
  }, [])

  function update(key, value) {
    setForm(f => ({ ...f, [key]: value }))
    if (errors[key]) setErrors(e => ({ ...e, [key]: '' }))
  }

  // When a name is picked from the dropdown, auto-fill the phone field from
  // the same /api/submitters row. The user can still edit the phone after.
  function selectSubmitterName(name) {
    setForm(f => {
      const match = submitters.find(s => s.name === name)
      const next = { ...f, submitterName: name }
      if (match && match.phone) next.submitterPhone = match.phone
      return next
    })
    if (errors.submitterName) setErrors(e => ({ ...e, submitterName: '' }))
  }

  function handlePhotos(e) {
    const newFiles = Array.from(e.target.files)
    if (newFiles.length === 0) return
    const room = Math.max(0, 4 - photos.length)
    if (newFiles.length > room) {
      alert('Maximum 4 photos allowed')
    }
    const toAdd = newFiles.slice(0, room)
    if (toAdd.length === 0) { e.target.value = ''; return }
    setPhotos(prev => [...prev, ...toAdd])
    const newUrls = toAdd.map(f => URL.createObjectURL(f))
    setPreviews(prev => [...prev, ...newUrls])
    e.target.value = ''
  }

  function fmtBytes(bytes) {
    if (!bytes) return ''
    const kb = bytes / 1024
    if (kb < 1024) return `${kb.toFixed(0)} KB`
    return `${(kb / 1024).toFixed(1)} MB`
  }

  function removePhoto(index) {
    setPhotos(prev => prev.filter((_, i) => i !== index))
    setPreviews(prev => {
      URL.revokeObjectURL(prev[index])
      return prev.filter((_, i) => i !== index)
    })
  }

  function validate() {
    const errs = {}
    for (const { key, label } of REQUIRED_FIELDS) {
      if (!form[key]?.trim()) errs[key] = `${label} is required`
    }
    // Basic email format
    if (form.contactEmail && !/\S+@\S+\.\S+/.test(form.contactEmail)) {
      errs.contactEmail = 'Enter a valid email address'
    }
    // Basic phone format
    if (form.contactPhone && form.contactPhone.replace(/\D/g, '').length < 10) {
      errs.contactPhone = 'Enter a valid 10-digit phone number'
    }
    if (form.submitterPhone && form.submitterPhone.replace(/\D/g, '').length < 10) {
      errs.submitterPhone = 'Enter a valid 10-digit phone number'
    }
    if (form.smsConsent !== 'Yes' && form.smsConsent !== 'No') {
      errs.smsConsent = 'Please select Yes or No for SMS updates'
    }
    if (!form.assetUnknown && !form.assetNumber.trim()) {
      errs.assetNumber = 'Asset Number is required. Pick the unit from the list, type it, or tick "Not sure / not listed".'
    }
    setErrors(errs)
    return Object.keys(errs).length === 0
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!validate()) {
      // Scroll to first error
      const firstErr = document.querySelector('[data-error="true"]')
      if (firstErr) firstErr.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }

    setSubmitting(true)
    setSubmitError('')

    try {
      // 1. Upload photos (if any)
      let photoUrls = []
      if (photos.length > 0) {
        setUploadProgress(`Uploading ${photos.length} photo${photos.length > 1 ? 's' : ''}...`)
        try {
          const formData = new FormData()
          photos.forEach(f => formData.append('photos', f))
          const uploadRes = await api.post('/upload', formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
          })
          photoUrls = uploadRes.data.urls
          setUploadProgress('')
        } catch (uploadErr) {
          console.error('Photo upload failed:', uploadErr)
          setUploadProgress('')
          // Continue without photos — don't block the SR submission
          photoUrls = photos.map(f => `photo-pending:${f.name}`)
        }
      }

      // 2. Submit the service request
      setUploadProgress('Submitting request...')
      const res = await api.post('/submit', {
        ...form,
        assetNumber: form.assetUnknown ? '' : form.assetNumber,
        formVersion: 'new',
        photos: photoUrls,
      })

      setResult(res.data)
    } catch (err) {
      setSubmitError(err.response?.data?.error || err.response?.data?.detail || 'Failed to submit. Please try again.')
    } finally {
      setSubmitting(false)
      setUploadProgress('')
    }
  }

  function handleCopy() {
    navigator.clipboard.writeText(result.trackingUrl).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  function handleReset() {
    setForm({ ...INITIAL })
    pickedSite.current = ''
    setPhotos([])
    setErrors({})
    setSubmitError('')
    setResult(null)
    setCopied(false)
    window.scrollTo(0, 0)
  }

  // ─── Confirmation Screen ───────────────────────────────
  if (result) {
    return (
      <div className="min-h-screen bg-[#F4F2F2]">
        <Header />
        <div className="max-w-lg mx-auto px-4 py-8">
          <div className="bg-white rounded-xl shadow-lg p-6 text-center space-y-5">
            <div className="w-16 h-16 mx-auto bg-green-100 rounded-full flex items-center justify-center">
              <svg className="w-8 h-8 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h2 className="text-2xl font-bold text-gray-900">Request Submitted!</h2>
            <div className="bg-gray-50 rounded-lg p-4">
              <p className="text-sm text-gray-500">Service Request Number</p>
              <p className="text-3xl font-bold text-[#D42027] font-mono mt-1">{result.srId}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500 mb-2">Tracking Link</p>
              <div className="flex items-center gap-2 bg-gray-50 rounded-lg p-3">
                <span className="flex-1 text-sm text-gray-700 truncate font-mono">{result.trackingUrl}</span>
                <button
                  onClick={handleCopy}
                  className="flex-shrink-0 min-h-[40px] px-4 bg-[#D42027] text-white text-sm font-medium rounded-lg hover:bg-[#A81A20] active:bg-[#8C161B] transition-colors"
                >
                  {copied ? 'Copied!' : 'Copy Link'}
                </button>
              </div>
            </div>
            <p className="text-sm text-gray-600">
              The customer and submitter will receive SMS and email notifications with tracking updates.
            </p>
            <button
              onClick={handleReset}
              className="w-full min-h-[48px] border-2 border-[#D42027] text-[#D42027] font-bold rounded-lg hover:bg-red-50 active:bg-red-100 transition-colors"
            >
              Submit Another Request
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ─── Entry Form ────────────────────────────────────────
  return (
    <div className="min-h-screen bg-[#F4F2F2]">
      <Header />
      <div className="max-w-2xl mx-auto px-4 py-6">
        <div className="bg-amber-50 border border-amber-300 text-amber-900 text-sm px-4 py-3 rounded-lg mb-4">
          <strong>Test version.</strong> This page has the new equipment-on-rent lookup. Requests sent here are real.
          The regular form is still at the normal link.
        </div>
        <h2 className="text-xl font-bold text-gray-900 mb-1">New Service Request</h2>
        <p className="text-sm text-gray-500 mb-6">Fill out all required fields to submit a service request.</p>

        {submitError && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg mb-4">
            {submitError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Customer Information */}
          <FormSection title="Customer Information">
            <Field label="Company Name" required value={form.companyName} onChange={v => update('companyName', v)} error={errors.companyName} />
            <Field label="Contact Name" required hint="Person to be notified about this request" value={form.contactName} onChange={v => update('contactName', v)} error={errors.contactName} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Contact Phone" required type="tel" value={form.contactPhone} onChange={v => update('contactPhone', v)} error={errors.contactPhone} />
              <Field label="Contact Email" required type="email" value={form.contactEmail} onChange={v => update('contactEmail', v)} error={errors.contactEmail} />
            </div>
            <SmsConsentField value={form.smsConsent} onChange={v => update('smsConsent', v)} error={errors.smsConsent} />
            <Field label="Site Address" required value={form.siteAddress} onChange={v => update('siteAddress', v)} error={errors.siteAddress} />
          </FormSection>

          {/* Equipment & Issue */}
          <FormSection title="Equipment & Issue">
            <Field label="Customer's Need / Service Type" required value={form.customersNeed} onChange={v => update('customersNeed', v)} error={errors.customersNeed} placeholder="e.g. Repair, PM, Inspection" />
            <OnRentLookup
              api={api}
              companyName={form.companyName}
              submitters={submitters}
              submitterName={form.submitterName}
              selectedAsset={form.assetUnknown ? '' : form.assetNumber}
              onStaff={name => { if (!form.submitterName) selectSubmitterName(name) }}
              onPick={unit => {
                // Site Address comes from the unit's contract, unless someone
                // typed a different one (a site filled by an earlier pick is replaced).
                setForm(f => {
                  const useSite = unit.site && (!f.siteAddress.trim() || f.siteAddress === pickedSite.current)
                  if (useSite) pickedSite.current = unit.site
                  return { ...f, equipmentDescription: unit.name, assetNumber: unit.key || unit.asset, assetUnknown: false, ...(useSite ? { siteAddress: unit.site } : {}) }
                })
                setErrors(e => ({ ...e, equipmentDescription: '', assetNumber: '', ...(unit.site ? { siteAddress: '' } : {}) }))
              }}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Equipment Description" required value={form.equipmentDescription} onChange={v => update('equipmentDescription', v)} error={errors.equipmentDescription} placeholder="e.g. CAT 320 Excavator" />
              <div data-error={!!errors.assetNumber}>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Asset Number <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={form.assetUnknown ? '' : form.assetNumber}
                  disabled={form.assetUnknown}
                  onChange={e => update('assetNumber', e.target.value)}
                  placeholder={form.assetUnknown ? 'Not sure / not listed' : 'Full asset number (e.g. 140-15#0257)'}
                  className={`w-full min-h-[44px] px-3 border rounded-lg text-base focus:ring-2 focus:ring-[#D42027] focus:border-[#D42027] outline-none transition-colors disabled:bg-gray-100 ${
                    errors.assetNumber ? 'border-red-400 bg-red-50' : 'border-gray-300'
                  }`}
                />
                <label className="flex items-center gap-2 mt-2 text-sm text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.assetUnknown}
                    onChange={e => { const v = e.target.checked; setForm(f => ({ ...f, assetUnknown: v })); if (v) setErrors(er => ({ ...er, assetNumber: '' })) }}
                    className="w-4 h-4 accent-[#D42027]"
                  />
                  Not sure / not listed
                </label>
                {errors.assetNumber && <p className="text-xs text-red-600 mt-1">{errors.assetNumber}</p>}
              </div>
            </div>
            <TextArea label="Description of Issue" required value={form.problemDescription} onChange={v => update('problemDescription', v)} error={errors.problemDescription} placeholder="Describe the problem in detail..." />
          </FormSection>

          {/* Photos */}
          <FormSection title="Photos (Optional)">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Add Photos (up to 4) / Agregar Fotos (hasta 4)</label>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handlePhotos}
                disabled={photos.length >= 4}
                className="w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-[#D42027] file:text-white hover:file:bg-[#A81A20] file:cursor-pointer file:transition-colors disabled:opacity-50 disabled:file:cursor-not-allowed"
              />
              <p className="text-xs text-gray-500 mt-1">{photos.length} of 4 photos selected</p>
              {previews.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">
                  {previews.map((url, i) => (
                    <div key={i} className="relative group">
                      <img src={url} alt={`Photo ${i + 1}`} className="w-full h-24 object-cover rounded-lg border border-gray-200" />
                      <button
                        type="button"
                        onClick={() => removePhoto(i)}
                        className="absolute top-1 right-1 w-6 h-6 bg-red-600 text-white rounded-full text-xs font-bold flex items-center justify-center opacity-80 hover:opacity-100"
                      >
                        X
                      </button>
                      <p className="text-[10px] text-gray-700 truncate mt-0.5">{photos[i]?.name}</p>
                      <p className="text-[10px] text-gray-400">{fmtBytes(photos[i]?.size)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </FormSection>

          {/* Submitter */}
          <FormSection title="Submitter (DE Employee)">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:items-end">
              {submittersError ? (
                <Field
                  label="Your Name"
                  required
                  value={form.submitterName}
                  onChange={v => update('submitterName', v)}
                  error={errors.submitterName}
                  hint="Type your full name"
                />
              ) : (
                <SelectField
                  label="Your Name"
                  required
                  value={form.submitterName}
                  onChange={selectSubmitterName}
                  error={errors.submitterName}
                  options={submitters.map(s => s.name)}
                  placeholder={submittersLoading ? 'Loading names...' : 'Select your name...'}
                  disabled={submittersLoading}
                />
              )}
              <Field label="Your Phone" required type="tel" value={form.submitterPhone} onChange={v => update('submitterPhone', v)} error={errors.submitterPhone} hint="For SMS updates" />
            </div>
          </FormSection>

          {/* Submit Button */}
          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[52px] bg-[#D42027] text-white text-lg font-bold rounded-xl hover:bg-[#A81A20] active:bg-[#8C161B] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {submitting ? (uploadProgress || 'Submitting...') : 'Submit Service Request'}
          </button>
        </form>
      </div>
    </div>
  )
}

// Customer equipment on rent. The form is public, so the list only appears
// after the employee checks in with their name and People PIN (kept in memory
// for this page only). Searches the Company Name as it's typed.
function OnRentLookup({ api, companyName, submitters, submitterName, selectedAsset, onStaff, onPick }) {
  const [staff, setStaff] = useState(null)        // { name, token }
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [pin, setPin] = useState('')
  const [checking, setChecking] = useState(false)
  const [err, setErr] = useState('')
  const [query, setQuery] = useState('')
  const [touchedQuery, setTouchedQuery] = useState(false)
  const [loading, setLoading] = useState(false)
  const [results, setResults] = useState(null)
  const timer = useRef(null)

  useEffect(() => { if (!touchedQuery) setQuery(companyName) }, [companyName, touchedQuery])
  useEffect(() => { if (!name && submitterName) setName(submitterName) }, [submitterName, name])

  useEffect(() => {
    if (!staff) return
    clearTimeout(timer.current)
    const q = query.trim()
    if (q.length < 3) { setResults(null); return }
    timer.current = setTimeout(async () => {
      setLoading(true); setErr('')
      try {
        const res = await api.get('/submit/on-rent', { params: { customer: q }, headers: { Authorization: `Bearer ${staff.token}` } })
        setResults(res.data.customers || [])
      } catch (e) {
        if (e.response?.status === 401) { setStaff(null); setOpen(true); setErr('Please enter your PIN again.') }
        else setErr(e.response?.data?.error || "Couldn't look up equipment right now.")
      } finally { setLoading(false) }
    }, 450)
    return () => clearTimeout(timer.current)
  }, [query, staff, api])

  async function check(e) {
    e?.preventDefault?.()
    if (!name || !pin) { setErr('Pick your name and enter your PIN.'); return }
    setChecking(true); setErr('')
    try {
      const res = await api.post('/submit/staff-check', { name, pin })
      setStaff({ name: res.data.name, token: res.data.token })
      setPin(''); setOpen(false)
      onStaff(res.data.name)
    } catch (e2) {
      setErr(e2.response?.data?.error || 'Wrong name or PIN.')
    } finally { setChecking(false) }
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 sm:p-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="text-sm font-semibold text-gray-900">Customer's equipment on rent</p>
          <p className="text-xs text-gray-500">Units on rent or called off rent. Pick one and the equipment, asset number and site address fill in.</p>
        </div>
        {!staff && !open && (
          <button type="button" onClick={() => setOpen(true)} className="min-h-[40px] px-4 bg-[#D42027] text-white text-sm font-medium rounded-lg hover:bg-[#A81A20]">
            Find equipment on rent
          </button>
        )}
        {staff && <span className="text-xs text-gray-500">Checked in as {staff.name}</span>}
      </div>

      {!staff && open && (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2 sm:items-end">
          <div className="sm:col-span-1">
            <label className="block text-xs font-medium text-gray-700 mb-1">Your name</label>
            {submitters.length ? (
              <select value={name} onChange={e => setName(e.target.value)} className="w-full min-h-[44px] px-3 border border-gray-300 rounded-lg text-base bg-white">
                <option value="" disabled>Select your name...</option>
                {submitters.map(s => <option key={s.name} value={s.name}>{s.name}</option>)}
              </select>
            ) : (
              <input value={name} onChange={e => setName(e.target.value)} className="w-full min-h-[44px] px-3 border border-gray-300 rounded-lg text-base" />
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Your People PIN</label>
            <input type="password" inputMode="numeric" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))}
              onKeyDown={e => { if (e.key === 'Enter') check(e) }}
              className="w-full min-h-[44px] px-3 border border-gray-300 rounded-lg text-base" />
          </div>
          <button type="button" onClick={check} disabled={checking} className="min-h-[44px] px-4 bg-[#181617] text-white text-sm font-medium rounded-lg disabled:opacity-50">
            {checking ? 'Checking...' : 'Show equipment'}
          </button>
        </div>
      )}

      {staff && (
        <div className="mt-3 space-y-2">
          <input value={query} onChange={e => { setTouchedQuery(true); setQuery(e.target.value) }} placeholder="Customer name (uses Company Name above)"
            className="w-full min-h-[44px] px-3 border border-gray-300 rounded-lg text-base bg-white" />
          {loading && <p className="text-xs text-gray-500">Looking up equipment...</p>}
          {!loading && results && results.length === 0 && query.trim().length >= 3 && (
            <p className="text-sm text-gray-600">No equipment on rent found for "{query.trim()}". Type the asset number below, or tick "Not sure / not listed".</p>
          )}
          {!loading && results && results.map(c => (
            <div key={c.name} className="bg-white rounded-lg border border-gray-200">
              <p className="px-3 pt-2 text-xs font-bold uppercase tracking-wide text-gray-500">{c.name} · {c.units.length} on rent</p>
              <ul className="divide-y divide-gray-100">
                {c.units.map(u => {
                  const picked = selectedAsset && selectedAsset === (u.key || u.asset)
                  return (
                    <li key={c.name + u.key + u.contract}>
                      <button type="button" onClick={() => onPick(u)}
                        className={`w-full text-left px-3 py-2 flex items-center justify-between gap-3 hover:bg-red-50 ${picked ? 'bg-red-50' : ''}`}>
                        <span className="text-sm text-gray-900">
                          <span className="font-mono font-bold text-[#D42027] mr-2">{u.key || u.asset || '—'}</span>{u.name}
                          {u.calledOff && <span className="ml-2 inline-block text-[11px] font-semibold uppercase tracking-wide bg-amber-100 text-amber-800 border border-amber-300 rounded px-1.5 py-0.5 align-middle">Called off rent</span>}
                          {u.site && <span className="block text-xs text-gray-500 mt-0.5">{u.site}</span>}
                        </span>
                        <span className="text-xs text-gray-500 shrink-0">{picked ? 'Selected' : `Contract ${u.contract}`}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
      {err && <p className="text-xs text-red-600 mt-2">{err}</p>}
    </div>
  )
}

// Durante brand (11/25/2026): black header, logo, red rule underneath.
// Extra top room on phones so the PORTAL link doesn't sit on the logo.
function Header() {
  return (
    <header className="bg-[#181617] text-white border-b-4 border-[#D42027] px-4 pt-12 pb-4 sm:py-4 shadow-md">
      <div className="max-w-2xl mx-auto flex items-center gap-4">
        <img src="/durante-logo.png" alt="Durante Equipment" className="h-9 sm:h-11 w-auto shrink-0" />
        <div className="h-9 w-px bg-white/20" />
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-bold uppercase tracking-wide leading-tight">Service Request</h1>
          <p className="text-xs text-white/60">Old School Values. New School Speed.</p>
        </div>
      </div>
    </header>
  )
}

function FormSection({ title, children }) {
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 sm:p-5 space-y-4">
      <h3 className="font-bold text-gray-900 text-sm uppercase tracking-wide">{title}</h3>
      {children}
    </div>
  )
}

function Field({ label, required, type = 'text', value, onChange, error, hint, placeholder }) {
  return (
    <div data-error={!!error}>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      {hint && <p className="text-xs text-gray-400 mb-1">{hint}</p>}
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className={`w-full min-h-[44px] px-3 border rounded-lg text-base focus:ring-2 focus:ring-[#D42027] focus:border-[#D42027] outline-none transition-colors ${
          error ? 'border-red-400 bg-red-50' : 'border-gray-300'
        }`}
      />
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  )
}

function SelectField({ label, required, value, onChange, error, options, placeholder, disabled }) {
  return (
    <div data-error={!!error}>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        required={required}
        disabled={disabled}
        className={`w-full min-h-[44px] px-3 border rounded-lg text-base bg-white focus:ring-2 focus:ring-[#D42027] focus:border-[#D42027] outline-none transition-colors disabled:bg-gray-100 disabled:text-gray-500 ${
          error ? 'border-red-400 bg-red-50' : 'border-gray-300'
        }`}
      >
        <option value="" disabled>{placeholder || 'Select...'}</option>
        {options.map(opt => (
          <option key={opt} value={opt}>{opt}</option>
        ))}
      </select>
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  )
}

function SmsConsentField({ value, onChange, error }) {
  return (
    <div data-error={!!error}>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        Would you like to receive updates via SMS (text)? <span className="text-red-500">*</span>
      </label>
      <p className="text-xs text-gray-400 mb-2 leading-relaxed">
        Message &amp; data rates may apply. Your information will not be shared. Reply STOP to opt out.
      </p>
      <div className="flex flex-col sm:flex-row gap-2">
        {['Yes', 'No'].map(opt => {
          const selected = value === opt
          return (
            <label
              key={opt}
              className={`flex items-center gap-3 min-h-[48px] px-4 rounded-lg border-2 cursor-pointer transition-colors flex-1 ${
                selected
                  ? 'border-[#D42027] bg-red-50'
                  : error
                    ? 'border-red-400 bg-red-50/50 hover:border-red-500'
                    : 'border-gray-300 bg-white hover:border-gray-400'
              }`}
            >
              <input
                type="radio"
                name="smsConsent"
                value={opt}
                checked={selected}
                onChange={() => onChange(opt)}
                className="w-5 h-5 accent-[#D42027]"
              />
              <span className="text-base font-medium text-gray-900">{opt}</span>
            </label>
          )
        })}
      </div>
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  )
}

function TextArea({ label, required, value, onChange, error, placeholder }) {
  return (
    <div data-error={!!error}>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      <textarea
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        rows={4}
        className={`w-full px-3 py-2 border rounded-lg text-base focus:ring-2 focus:ring-[#D42027] focus:border-[#D42027] outline-none resize-none transition-colors ${
          error ? 'border-red-400 bg-red-50' : 'border-gray-300'
        }`}
      />
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  )
}
