import { useState, useEffect } from 'react'
import api from '../api'
import { useAuth } from '../context/AuthContext'
import { formatTimestampShort, dateTimeLocalToIso } from '../utils/datetime'

// POR's Work Order Operations 700-799, in POR's order (12/7/2026). Each one
// sets the linked service call's Operation in POR (server: porStatusOps.js).
const ALL_STATUSES = [
  'Acknowledged', 'Called Customer - Left Message', 'Waiting on Customer to call back',
  'Resolved via the Phone', 'Outside Vendor Dispatched', 'Dispatched', 'On Site',
  'Work Started', 'Parts Needed', 'Parts Request Sent', 'Parts On Order', 'Parts Received',
  'Service Paused', 'Left Site - Will Schedule Return',
  'Unit Needs to be Swapped', 'Unit Has Been Swapped', 'Pending Approval',
  'Cannot Repair', 'Service Canceled',
]
const isSwap = (s) => s === 'Unit to be Swapped' || s === 'Unit Needs to be Swapped'

const STATUS_COLORS = {
  'Received': 'bg-gray-500', 'Acknowledged': 'bg-blue-500',
  'Called Customer - Left Message': 'bg-indigo-500',
  'Waiting on Customer to call back': 'bg-indigo-600',
  'Scheduled': 'bg-orange-500',
  'Dispatched': 'bg-orange-500',
  'Outside Vendor Dispatched': 'bg-blue-600',
  'On Site': 'bg-green-600', 'Diagnosing': 'bg-blue-600',
  'In Progress': 'bg-green-600', 'Parts Needed': 'bg-orange-500', 'Parts Ordered': 'bg-orange-500',
  'Parts Arrived': 'bg-green-500',
  'Service is on hold': 'bg-amber-500',
  'Left Site - Will Schedule Return': 'bg-blue-500',
  'Unit to be Swapped': 'bg-purple-600', 'Unit Has Been Swapped': 'bg-purple-700',
  'Pending Approval': 'bg-yellow-500', 'Resolved via the Phone': 'bg-green-700',
  'Complete': 'bg-green-700',
  'Follow-Up Required': 'bg-orange-600',
  'Cannot Repair': 'bg-red-600', 'Cancelled': 'bg-gray-400',
  'Work Started': 'bg-green-600', 'Service Paused': 'bg-amber-500',
  'Unit Needs to be Swapped': 'bg-purple-600', 'Service Canceled': 'bg-gray-400',
  'Parts Request Sent': 'bg-orange-500', 'Parts On Order': 'bg-orange-500', 'Parts Received': 'bg-green-500',
}

export default function SRDetailPanel({ srId, techs, onUpdate, onClose, readOnly = false }) {
  const { user } = useAuth()
  const canEdit = !readOnly && user?.role === 'Manager'
  const [sr, setSr] = useState(null)
  const [loading, setLoading] = useState(true)

  // Status override
  const [newStatus, setNewStatus] = useState('')
  const [statusNotes, setStatusNotes] = useState('')
  const [eta, setEta] = useState('')
  const [scheduledDate, setScheduledDate] = useState('')
  const [resolutionNotes, setResolutionNotes] = useState('')
  const [statusUpdating, setStatusUpdating] = useState(false)

  // Assign tech
  const [assignedTech, setAssignedTech] = useState('')
  const [techSaving, setTechSaving] = useState(false)

  // Internal notes
  const [internalNotes, setInternalNotes] = useState('')
  const [notesSaving, setNotesSaving] = useState(false)

  // Re-send
  const [resending, setResending] = useState(false)

  // Approve / Reject (Pending Approval SRs)
  const [approving, setApproving] = useState(false)
  const [rejecting, setRejecting] = useState(false)

  // Reopen (completed SRs)
  const [showReopen, setShowReopen] = useState(false)
  const [reopenPassword, setReopenPassword] = useState('')
  const [reopening, setReopening] = useState(false)
  const [reopenError, setReopenError] = useState('')

  // Feedback
  const [msg, setMsg] = useState('')
  const [msgType, setMsgType] = useState('success')

  useEffect(() => { loadDetail() }, [srId])

  async function loadDetail() {
    setLoading(true)
    try {
      const res = await api.get(`/requests/${srId}`)
      setSr(res.data)
      setAssignedTech(res.data.Assigned_Tech || '')
      setInternalNotes(res.data.Internal_Notes || '')
      setNewStatus('')
      setStatusNotes('')
      setEta('')
      setScheduledDate('')
    } catch {
      showMsg('Failed to load SR', 'error')
    } finally {
      setLoading(false)
    }
  }

  function showMsg(text, type = 'success') {
    setMsg(text)
    setMsgType(type)
    setTimeout(() => setMsg(''), 4000)
  }

  async function handleStatusUpdate() {
    if (!newStatus) return
    if (newStatus === 'Resolved via the Phone' && !resolutionNotes.trim()) {
      showMsg('Resolution Notes are required', 'error')
      return
    }
    setStatusUpdating(true)
    try {
      const body = { status: newStatus }
      if (statusNotes.trim()) body.notes = statusNotes.trim()
      if (eta.trim()) {
        // "Unit to be Swapped" uses a datetime-local picker — convert to ISO
        // (ET wall-time → UTC) so the server stores a TZ-anchored value.
        // Free-text ETAs ("Between 2-4 PM") pass through unchanged.
        body.eta = isSwap(newStatus) ? dateTimeLocalToIso(eta) : eta.trim()
      }
      if (scheduledDate) body.scheduledDate = dateTimeLocalToIso(scheduledDate)
      if (newStatus === 'Resolved via the Phone') body.resolutionNotes = resolutionNotes.trim()
      body.porSync = true
      // TEST BUILD ONLY (12/7/2026): status changes notify nobody. Remove for go-live.
      body.quiet = true
      const res = await api.patch(`/requests/${srId}/status`, body)
      if (res.data?.porWarning) showMsg(res.data.porWarning, 'error')
      else showMsg(`Status updated to ${newStatus}${res.data?.porUpdated ? ' (POR updated too)' : ''}`)
      setNewStatus('')
      setStatusNotes('')
      setEta('')
      setScheduledDate('')
      setResolutionNotes('')
      await loadDetail()
      onUpdate()
    } catch (err) {
      showMsg(err.response?.data?.error || 'Failed', 'error')
    } finally {
      setStatusUpdating(false)
    }
  }

  async function handleAssignTech() {
    if (assignedTech === (sr?.Assigned_Tech || '')) return
    setTechSaving(true)
    try {
      const res = await api.patch(`/requests/${srId}`, { Assigned_Tech: assignedTech })
      // The tech also goes to the linked POR work order (12/4/2026).
      if (res.data?.porWarning) showMsg(res.data.porWarning, 'error')
      else showMsg(`Assigned to ${assignedTech || 'nobody'}${res.data?.porUpdated ? ' (POR updated too)' : ''}`)
      await loadDetail()
      onUpdate()
    } catch (err) {
      showMsg(err.response?.data?.error || 'Failed', 'error')
    } finally {
      setTechSaving(false)
    }
  }

  async function handleSaveNotes() {
    setNotesSaving(true)
    try {
      await api.patch(`/requests/${srId}`, { Internal_Notes: internalNotes })
      showMsg('Internal notes saved')
      await loadDetail()
    } catch (err) {
      showMsg(err.response?.data?.error || 'Failed', 'error')
    } finally {
      setNotesSaving(false)
    }
  }

  async function handleApprove() {
    if (!confirm('Approve this SR and notify the customer?')) return
    setApproving(true)
    try {
      await api.post(`/sr/${srId}/approve`)
      showMsg('Approved — customer notified')
      await loadDetail()
      onUpdate()
    } catch (err) {
      showMsg(err.response?.data?.error || 'Failed to approve', 'error')
    } finally {
      setApproving(false)
    }
  }

  async function handleReject() {
    if (!confirm('Reject this completion and send back to the tech?')) return
    setRejecting(true)
    try {
      await api.post(`/sr/${srId}/reject`)
      showMsg('Sent back to tech')
      await loadDetail()
      onUpdate()
    } catch (err) {
      showMsg(err.response?.data?.error || 'Failed to reject', 'error')
    } finally {
      setRejecting(false)
    }
  }

  async function handleReopen() {
    if (!reopenPassword.trim()) {
      setReopenError('Password is required')
      return
    }
    setReopening(true)
    setReopenError('')
    try {
      await api.post(`/sr/${srId}/reopen`, { password: reopenPassword })
      setShowReopen(false)
      setReopenPassword('')
      showMsg('SR reopened — back in active status')
      await loadDetail()
      onUpdate()
    } catch (err) {
      if (err.response?.status === 401) {
        setReopenError('Incorrect password')
      } else {
        setReopenError(err.response?.data?.error || 'Failed to reopen')
      }
    } finally {
      setReopening(false)
    }
  }

  async function handleResend() {
    setResending(true)
    try {
      const res = await api.post(`/notify/${srId}`)
      const n = res.data.notifications
      showMsg(`Re-sent — SMS: ${n.smsSent ? 'Yes' : 'No'}, Email: ${n.emailSent ? 'Yes' : 'No'}`)
    } catch (err) {
      showMsg(err.response?.data?.error || 'Failed', 'error')
    } finally {
      setResending(false)
    }
  }

  if (loading) return <div className="bg-white rounded-lg border border-gray-200 p-6 text-gray-500">Loading...</div>
  if (!sr) return null

  return (
    <div className="bg-white rounded-lg border border-gray-200 shadow-sm overflow-hidden max-h-[calc(100vh-160px)] overflow-y-auto">
      {/* Header */}
      <div className="sticky top-0 bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between z-10">
        <div>
          <span className="font-mono text-sm text-gray-500">{sr.SR_ID}</span>
          <span className={`ml-2 inline-block px-2 py-0.5 rounded-full text-xs font-medium text-white ${STATUS_COLORS[sr.Current_Status] || 'bg-gray-500'}`}>
            {sr.Current_Status}
          </span>
          {sr.Escalation_Flag === 'TRUE' && (
            <span className="ml-2 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700">ESCALATED</span>
          )}
        </div>
        <button onClick={onClose} className="text-gray-400 hover:text-gray-700 p-1" title="Close">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
        </button>
      </div>

      <div className="p-4 space-y-4">
        {/* Feedback */}
        {msg && (
          <div className={`px-3 py-2 rounded text-sm font-medium ${msgType === 'error' ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
            {msg}
          </div>
        )}

        {/* Service Time Clock */}
        <ClockSection sr={sr} />

        {/* Customer Info */}
        <Section title="Customer">
          <Row label="Company" value={sr.Company_Name} />
          <Row label="Contact" value={sr.Contact_Name} />
          <Row label="Phone" value={sr.Contact_Phone} link={`tel:${sr.Contact_Phone}`} />
          <Row label="Email" value={sr.Contact_Email} link={`mailto:${sr.Contact_Email}`} />
          <SmsConsentRow consent={sr.SMS_Consent} />
          <Row label="Site" value={sr.Site_Address} />
          <Row label="Submitted By" value={sr.Submitter_Name} />
          <Row label="Submitter Phone" value={sr.Submitter_Phone} />
        </Section>

        {/* Equipment */}
        <Section title="Equipment">
          <Row label="Description" value={sr.Equipment_Description} />
          <Row label="Asset #" value={sr.Asset_Number} />
          <Row label="Unit #" value={sr.Unit_Number} />
          <Row label="Problem" value={sr.Problem_Description} />
          <Row label="Customer Need" value={sr.Customers_Need} />
        </Section>

        {/* Photos */}
        {[sr.Photo_1, sr.Photo_2, sr.Photo_3, sr.Photo_4].some(p => p) && (
          <Section title="Photos">
            <div className="grid grid-cols-2 gap-2">
              {[sr.Photo_1, sr.Photo_2, sr.Photo_3, sr.Photo_4].map((photo, i) => {
                if (!photo) return null
                const API = import.meta.env.VITE_API_URL || ''
                let url = photo
                // Fix URLs pointing to Netlify instead of Railway
                if (url.includes('.netlify.app/uploads/')) {
                  url = `${API}/uploads/${url.split('/uploads/')[1]}`
                }
                // Add protocol if missing
                if (url && !url.startsWith('http') && !url.startsWith('data:')) {
                  url = url.startsWith('/') ? `${API}${url}` : `https://${url}`
                }
                return (
                  <a
                    key={i}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block rounded-lg border border-gray-200 overflow-hidden hover:border-[#D42027] transition-colors"
                  >
                    <img
                      src={url}
                      alt={`Photo ${i + 1}`}
                      className="w-full h-28 object-cover bg-gray-100"
                      onError={e => { e.target.onerror = null; e.target.src = ''; e.target.className = 'hidden' }}
                    />
                  </a>
                )
              })}
            </div>
          </Section>
        )}

        {/* Assigned Tech (read-only for Sales, editable for Manager) */}
        <Section title={canEdit ? 'Assign Tech' : 'Assigned Tech'}>
          {canEdit ? (
            <div className="flex gap-2">
              <select
                value={assignedTech}
                onChange={e => setAssignedTech(e.target.value)}
                className="flex-1 h-8 px-2 text-sm border border-gray-300 rounded bg-white focus:ring-1 focus:ring-[#D42027] outline-none"
              >
                <option value="">Unassigned</option>
                {techs.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}
                {/* Keep showing a tech who is no longer on the Assign Tech list. */}
                {sr.Assigned_Tech && !techs.some(t => t.name === sr.Assigned_Tech) && (
                  <option value={sr.Assigned_Tech}>{sr.Assigned_Tech}</option>
                )}
              </select>
              {assignedTech !== (sr.Assigned_Tech || '') && (
                <button
                  onClick={handleAssignTech}
                  disabled={techSaving}
                  className="h-8 px-3 text-sm font-medium text-white bg-[#D42027] rounded hover:bg-[#A81A20] disabled:opacity-50"
                >
                  {techSaving ? '...' : 'Save'}
                </button>
              )}
            </div>
          ) : (
            <p className="text-sm text-gray-900">{sr.Assigned_Tech || <span className="text-gray-400 italic">Unassigned</span>}</p>
          )}
        </Section>

        {/* POR Work Order */}
        <Section title="POR Work Order">
          <PorWorkOrderSection
            srId={srId}
            linkedWoNumber={sr.POR_Work_Order || ''}
            companyName={sr.Company_Name || ''}
            rentContract={sr.POR_Rent_Contract || ''}
            canEdit={canEdit}
            onChange={() => { loadDetail(); onUpdate(); }}
            onError={(m) => showMsg(m, 'error')}
            onSuccess={(m) => showMsg(m, 'success')}
          />
        </Section>

        {/* Status Override (Managers only) */}
        {canEdit && <Section title="Update Status">
          <div className="space-y-2">
            <select
              value={newStatus}
              onChange={e => setNewStatus(e.target.value)}
              className="w-full h-8 px-2 text-sm border border-gray-300 rounded bg-white focus:ring-1 focus:ring-[#D42027] outline-none"
            >
              <option value="">Select new status...</option>
              {ALL_STATUSES.filter(s => s !== sr.Current_Status).map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            {newStatus && (
              <>
                <input
                  type="text"
                  value={statusNotes}
                  onChange={e => setStatusNotes(e.target.value)}
                  placeholder="Notes (optional)"
                  className="w-full h-8 px-2 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-[#D42027] outline-none"
                />
                {(newStatus === 'Dispatched' || newStatus === 'Parts Ordered' || newStatus === 'Parts On Order') && (
                  <input
                    type="text"
                    value={eta}
                    onChange={e => setEta(e.target.value)}
                    placeholder="ETA (e.g., Between 2-4 PM)"
                    className="w-full h-8 px-2 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-[#D42027] outline-none"
                  />
                )}
                {newStatus === 'Scheduled' && (
                  <input
                    type="datetime-local"
                    value={scheduledDate}
                    onChange={e => setScheduledDate(e.target.value)}
                    className="w-full h-8 px-2 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-[#D42027] outline-none"
                  />
                )}
                {isSwap(newStatus) && (
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">
                      Swap ETA / Date & Time <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="datetime-local"
                      value={eta}
                      onChange={e => setEta(e.target.value)}
                      className="w-full h-8 px-2 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-[#D42027] outline-none"
                      required
                    />
                    {!eta && <p className="text-xs text-red-500 mt-1">Date and time required for unit swap</p>}
                  </div>
                )}
                {newStatus === 'Resolved via the Phone' && (
                  <div className="rounded border border-green-300 bg-green-50 p-2">
                    <label className="block text-xs font-bold text-green-800 mb-1">
                      Resolution Notes <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      value={resolutionNotes}
                      onChange={e => setResolutionNotes(e.target.value)}
                      rows={3}
                      placeholder="Briefly describe how you resolved this over the phone (e.g. 'Walked customer through GPS reset')"
                      className="w-full px-2 py-1.5 text-sm border border-green-300 rounded bg-white focus:ring-1 focus:ring-[#D42027] outline-none resize-none"
                      autoFocus
                    />
                  </div>
                )}
                <button
                  onClick={handleStatusUpdate}
                  disabled={
                    statusUpdating ||
                    (isSwap(newStatus) && !eta) ||
                    (newStatus === 'Resolved via the Phone' && !resolutionNotes.trim())
                  }
                  className="w-full h-8 text-sm font-medium text-white bg-[#D42027] rounded hover:bg-[#A81A20] disabled:opacity-50"
                >
                  {statusUpdating
                    ? 'Updating...'
                    : newStatus === 'Resolved via the Phone'
                      ? 'Save & Notify Customer'
                      : `Set to ${newStatus}`}
                </button>
              </>
            )}
          </div>
        </Section>}

        {/* Internal Notes (editable for Manager, read-only for Sales) */}
        <Section title="Internal Notes">
          <p className="text-xs text-gray-400 mb-1">Not visible to customer or in notifications</p>
          {canEdit ? (
            <>
              <textarea
                value={internalNotes}
                onChange={e => setInternalNotes(e.target.value)}
                rows={3}
                className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-[#D42027] outline-none resize-none"
              />
              {internalNotes !== (sr.Internal_Notes || '') && (
                <button
                  onClick={handleSaveNotes}
                  disabled={notesSaving}
                  className="mt-1 h-8 px-3 text-sm font-medium text-white bg-[#D42027] rounded hover:bg-[#A81A20] disabled:opacity-50"
                >
                  {notesSaving ? 'Saving...' : 'Save Notes'}
                </button>
              )}
            </>
          ) : (
            sr.Internal_Notes
              ? <NoteLines value={sr.Internal_Notes} />
              : <p className="text-sm text-gray-400 italic">No internal notes</p>
          )}
        </Section>

        {/* Financial */}
        {(sr.Operator_Issue === 'TRUE' || sr.Customer_Charged === 'TRUE' || sr.Amount_Charged) && (
          <Section title="Financial">
            <Row label="Operator Issue" value={sr.Operator_Issue === 'TRUE' ? 'Yes' : 'No'} />
            <Row label="Customer Charged" value={sr.Customer_Charged === 'TRUE' ? 'Yes' : 'No'} />
            <Row label="Amount" value={sr.Amount_Charged ? `$${sr.Amount_Charged}` : ''} />
          </Section>
        )}

        {/* Approve / Reject (Pending Approval SRs, Manager only) */}
        {canEdit && sr.Current_Status === 'Pending Approval' && (
          <div className="rounded-lg border-2 border-yellow-300 bg-yellow-50 p-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-yellow-800 font-bold text-sm">⏳ Awaiting Approval</span>
              <span className="text-xs text-yellow-700">— tech marked complete, review before customer is notified</span>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleApprove}
                disabled={approving || rejecting}
                className="flex-1 h-10 text-sm font-bold text-white bg-green-600 rounded-lg hover:bg-green-700 disabled:opacity-50"
              >
                {approving ? 'Approving...' : '✓ Approve & Send to Customer'}
              </button>
              <button
                onClick={handleReject}
                disabled={approving || rejecting}
                className="flex-1 h-10 text-sm font-bold text-white bg-[#D42027] rounded-lg hover:bg-[#A81A20] disabled:opacity-50"
              >
                {rejecting ? 'Rejecting...' : '✗ Reject — Send Back to Tech'}
              </button>
            </div>
          </div>
        )}

        {/* Re-send Notifications (Managers only) */}
        {canEdit && (
          <button
            onClick={handleResend}
            disabled={resending}
            className="w-full h-9 text-sm font-medium border-2 border-[#D42027] text-[#D42027] rounded-lg hover:bg-red-50 disabled:opacity-50 transition-colors"
          >
            {resending ? 'Sending...' : 'Re-send Notifications'}
          </button>
        )}

        {/* Reopen (Complete or Resolved via the Phone SRs, Manager regardless of readOnly) */}
        {user?.role === 'Manager' && (sr.Current_Status === 'Complete' || sr.Current_Status === 'Resolved via the Phone') && (
          <button
            onClick={() => { setShowReopen(true); setReopenError(''); setReopenPassword(''); }}
            className="w-full h-9 text-sm font-medium border-2 border-gray-400 text-gray-700 rounded-lg hover:bg-gray-100 transition-colors"
          >
            🔓 Reopen Service Request
          </button>
        )}

        {/* Reopen modal */}
        {showReopen && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-lg w-full max-w-md p-5 space-y-4">
              <h3 className="text-lg font-bold text-gray-900">Reopen Service Request</h3>
              <p className="text-sm text-gray-700">
                This will move <span className="font-mono font-semibold">{sr.SR_ID}</span> back to active status. This action will be logged. Enter password to confirm:
              </p>
              <input
                type="password"
                value={reopenPassword}
                onChange={e => { setReopenPassword(e.target.value); setReopenError(''); }}
                onKeyDown={e => { if (e.key === 'Enter') handleReopen() }}
                placeholder="Password"
                autoFocus
                className="w-full h-9 px-3 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-[#D42027] outline-none"
              />
              {reopenError && (
                <p className="text-sm text-red-600">{reopenError}</p>
              )}
              <div className="flex gap-2 pt-2">
                <button
                  onClick={() => { setShowReopen(false); setReopenPassword(''); setReopenError(''); }}
                  className="flex-1 h-9 text-sm font-medium border border-gray-300 text-gray-700 rounded hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  onClick={handleReopen}
                  disabled={reopening}
                  className="flex-1 h-9 text-sm font-medium text-white bg-[#D42027] rounded hover:bg-[#A81A20] disabled:opacity-50"
                >
                  {reopening ? 'Reopening...' : 'Reopen'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Customer Update (Tech_Notes — sent to customer) */}
        {sr.Tech_Notes && (
          <Section title={sr.Tech_Notes_Original ? 'Customer Update (EN)' : 'Customer Update'}>
            <NoteLines value={sr.Tech_Notes} />
          </Section>
        )}

        {sr.Tech_Notes_Original && (
          <Section title="Customer Update (ES)">
            <NoteLines value={sr.Tech_Notes_Original} italic />
          </Section>
        )}

        {sr.Internal_Notes_Original && (
          <Section title="Internal Notes (ES)">
            <NoteLines value={sr.Internal_Notes_Original} italic />
          </Section>
        )}

        {/* Timeline */}
        {sr.statusHistory && sr.statusHistory.length > 0 && (
          <Section title="Status History">
            <div className="space-y-2">
              {[...sr.statusHistory].reverse().map((h, i) => (
                <div key={i} className="flex gap-2">
                  <div className="flex flex-col items-center">
                    <div className={`w-2.5 h-2.5 rounded-full mt-1.5 ${STATUS_COLORS[h.Status] || 'bg-gray-400'}`} />
                    {i < sr.statusHistory.length - 1 && <div className="w-px flex-1 bg-gray-200 mt-0.5" />}
                  </div>
                  <div className="flex-1 pb-2 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-gray-900">{h.Status}</span>
                      <div className="flex gap-1">
                        {h.SMS_Sent === 'TRUE' && <span className="text-[10px] px-1 py-0.5 bg-green-100 text-green-700 rounded">SMS</span>}
                        {h.Email_Sent === 'TRUE' && <span className="text-[10px] px-1 py-0.5 bg-blue-100 text-blue-700 rounded">Email</span>}
                      </div>
                    </div>
                    {h.Notes && <p className="text-xs text-gray-600 mt-0.5">{h.Notes}</p>}
                    <p className="text-xs text-gray-400 mt-0.5">
                      {h.Updated_By} ({h.Role}) · {fmtTime(h.Timestamp)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </Section>
        )}
      </div>
    </div>
  )
}

function Section({ title, children }) {
  return (
    <div>
      <h4 className="text-xs font-semibold text-gray-500 uppercase mb-2">{title}</h4>
      <div className="space-y-1">{children}</div>
    </div>
  )
}

function NoteLines({ value, italic = false }) {
  const lines = String(value || '').split('\n').map(l => l.trim()).filter(Boolean)
  if (lines.length === 0) return null
  return (
    <div className={`space-y-1 text-sm ${italic ? 'italic text-gray-500' : 'text-gray-700'}`}>
      {lines.map((line, i) => (
        <div key={i} className="leading-relaxed">{line}</div>
      ))}
    </div>
  )
}

function SmsConsentRow({ consent }) {
  const optedIn = consent === 'Yes'
  const optedOut = consent === 'No'
  const label = optedIn ? '✓ Opted In' : optedOut ? '✗ Opted Out' : '— Not specified'
  const color = optedIn ? 'text-green-600' : optedOut ? 'text-red-600' : 'text-gray-400'
  return (
    <div className="flex gap-2 text-sm">
      <span className="text-gray-500 w-28 flex-shrink-0">SMS Updates</span>
      <span className={`font-medium ${color}`}>{label}</span>
    </div>
  )
}

function Row({ label, value, link }) {
  if (!value) return null
  return (
    <div className="flex gap-2 text-sm">
      <span className="text-gray-500 w-28 flex-shrink-0">{label}</span>
      {link ? (
        <a href={link} className="text-[#D42027] hover:underline truncate">{value}</a>
      ) : (
        <span className="text-gray-900 truncate">{value}</span>
      )}
    </div>
  )
}

function fmtTime(iso) {
  return formatTimestampShort(iso)
}

function fmtClockHMS(sec) {
  const total = Math.max(0, Math.floor(sec || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return [
    h > 0 ? String(h).padStart(2, '0') : null,
    String(m).padStart(2, '0'),
    String(s).padStart(2, '0'),
  ].filter(Boolean).join(':')
}

function ClockSection({ sr }) {
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    if (sr?.Clock_Status !== 'running') return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [sr?.Clock_Status, sr?.Clock_Start])

  const status = sr?.Clock_Status || ''
  if (!status) return null

  const totalSec = parseInt(sr.Clock_Total_Seconds || '0', 10) || 0
  let displaySec = totalSec
  if (status === 'running' && sr.Clock_Start) {
    const elapsed = Math.max(0, Math.floor((now - new Date(sr.Clock_Start).getTime()) / 1000))
    displaySec = totalSec + elapsed
  }

  const badge = status === 'running'
    ? { label: 'Running', cls: 'bg-green-100 text-green-700' }
    : status === 'paused'
      ? { label: 'Paused', cls: 'bg-amber-100 text-amber-700' }
      : { label: 'Stopped', cls: 'bg-gray-100 text-gray-700' }

  const totalDisplay = status === 'stopped'
    ? (sr.Total_Service_Time || fmtClockHMS(displaySec))
    : fmtClockHMS(displaySec)

  return (
    <div>
      <h4 className="text-xs font-semibold text-gray-500 uppercase mb-2">Service Time</h4>
      <div className="flex items-center gap-3">
        <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${badge.cls}`}>
          {badge.label}
        </span>
        <span className="font-mono text-lg font-semibold text-gray-900 tabular-nums">{totalDisplay}</span>
      </div>
    </div>
  )
}

// POR's API can't set PO Number or Job Number (tested 12/4/2026), so the
// office types them into the service call. Shown when this app opened it.
function PorTypeIn({ companyName, rentContract }) {
  const [copied, setCopied] = useState('')
  const po = String(companyName || '').trim().replace(/[\s,;.\-]+$/, '')
  const job = `From Cntr #${String(rentContract).replace(/^#/, '')}`
  const copy = async (label, text) => {
    try { await navigator.clipboard.writeText(text); setCopied(label); setTimeout(() => setCopied(''), 1500) } catch { /* clipboard blocked */ }
  }
  const Row = ({ label, value }) => (
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs text-gray-500 w-24 shrink-0">{label}</span>
      <span className="text-sm font-mono text-gray-900 flex-1 truncate" title={value}>{value}</span>
      <button type="button" onClick={() => copy(label, value)} className="text-xs font-medium text-[#D42027] hover:underline shrink-0">
        {copied === label ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
  return (
    <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 space-y-1">
      <p className="text-xs font-semibold text-amber-800">Type these into the service call in POR</p>
      <Row label="PO Number" value={po} />
      <Row label="Job Number" value={job} />
    </div>
  )
}

function PorWorkOrderSection({ srId, linkedWoNumber, companyName, rentContract, canEdit, onChange, onError, onSuccess }) {
  const [woInput, setWoInput] = useState('')
  const [lookupLoading, setLookupLoading] = useState(false)
  const [preview, setPreview] = useState(null)
  const [previewError, setPreviewError] = useState('')
  const [linkSaving, setLinkSaving] = useState(false)
  const [unlinkSaving, setUnlinkSaving] = useState(false)
  const [linkedWo, setLinkedWo] = useState(null)
  const [linkedLoadError, setLinkedLoadError] = useState('')
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState('')

  useEffect(() => {
    let cancelled = false
    if (!linkedWoNumber) {
      setLinkedWo(null)
      setLinkedLoadError('')
      return
    }
    api.get(`/por/workorders/${encodeURIComponent(linkedWoNumber)}`)
      .then(res => { if (!cancelled) { setLinkedWo(res.data); setLinkedLoadError('') } })
      .catch(err => {
        if (cancelled) return
        setLinkedWo(null)
        setLinkedLoadError(err.response?.status === 404 ? 'Linked WO not found in POR' : 'Unable to load WO details')
      })
    return () => { cancelled = true }
  }, [linkedWoNumber])

  async function handleLookup() {
    const id = woInput.trim()
    if (!id) return
    setLookupLoading(true)
    setPreview(null)
    setPreviewError('')
    try {
      const res = await api.get(`/por/workorders/${encodeURIComponent(id)}`)
      setPreview(res.data)
    } catch (err) {
      setPreviewError(err.response?.status === 404
        ? 'Work order not found in POR'
        : (err.response?.data?.error || 'POR API unavailable'))
    } finally {
      setLookupLoading(false)
    }
  }

  async function handleLink() {
    if (!preview) return
    setLinkSaving(true)
    try {
      const woNumber = preview.Name || preview.Id
      await api.post('/por/link', { srId, workOrderNumber: woNumber })
      onSuccess(`Linked WO ${woNumber}`)
      setWoInput('')
      setPreview(null)
      onChange()
    } catch (err) {
      onError(err.response?.data?.error || 'Failed to link work order')
    } finally {
      setLinkSaving(false)
    }
  }

  // Open a service call in POR for this request (12/4/2026). The server
  // finds the unit from the asset number, opens it on the service call
  // account and links the new r-number here.
  async function handleOpenInPor() {
    if (!window.confirm('Open a service call in POR for this request?')) return
    setOpening(true)
    setOpenError('')
    try {
      const res = await api.post(`/por/service-calls/open/${encodeURIComponent(srId)}`)
      onSuccess(`Service call ${res.data.id} opened in POR`)
      onChange()
    } catch (err) {
      setOpenError(err.response?.data?.error || "Couldn't open the service call in POR.")
    } finally {
      setOpening(false)
    }
  }

  async function handleUnlink() {
    setUnlinkSaving(true)
    try {
      await api.delete(`/por/link/${encodeURIComponent(srId)}`)
      onSuccess('Unlinked')
      onChange()
    } catch (err) {
      onError(err.response?.data?.error || 'Failed to unlink')
    } finally {
      setUnlinkSaving(false)
    }
  }

  if (linkedWoNumber) {
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700">
            ✓ WO Linked: {linkedWoNumber}
          </span>
          {canEdit && (
            <button
              onClick={handleUnlink}
              disabled={unlinkSaving}
              className="text-xs text-gray-500 hover:text-red-600 underline disabled:opacity-50"
            >
              {unlinkSaving ? '...' : '× Unlink'}
            </button>
          )}
        </div>
        {rentContract && <PorTypeIn companyName={companyName} rentContract={rentContract} />}
        {linkedLoadError && <p className="text-xs text-amber-600">{linkedLoadError}</p>}
        {linkedWo && <WoCard wo={linkedWo} />}
      </div>
    )
  }

  if (!canEdit) {
    return <p className="text-sm text-gray-400 italic">No POR work order linked</p>
  }

  return (
    <div className="space-y-2">
      <button
        onClick={handleOpenInPor}
        disabled={opening}
        className="w-full h-9 text-sm font-semibold text-white bg-[#181617] rounded hover:bg-black disabled:opacity-50"
      >
        {opening ? 'Opening in POR...' : 'Open service call in POR'}
      </button>
      {openError && <p className="text-sm text-red-600">{openError}</p>}
      <p className="text-xs text-gray-400">Or link one that's already open:</p>
      <div className="flex gap-2">
        <input
          type="text"
          value={woInput}
          onChange={e => setWoInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') handleLookup() }}
          placeholder="Enter Work Order Number"
          className="flex-1 h-8 px-2 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-[#D42027] outline-none"
        />
        <button
          onClick={handleLookup}
          disabled={lookupLoading || !woInput.trim()}
          className="h-8 px-3 text-sm font-medium text-white bg-[#D42027] rounded hover:bg-[#A81A20] disabled:opacity-50"
        >
          {lookupLoading ? '...' : '🔍 Look Up'}
        </button>
      </div>
      {previewError && <p className="text-sm text-red-600">{previewError}</p>}
      {preview && (
        <div className="space-y-2">
          <WoCard wo={preview} truncateComplaint />
          <button
            onClick={handleLink}
            disabled={linkSaving}
            className="w-full h-8 text-sm font-medium text-white bg-green-600 rounded hover:bg-green-700 disabled:opacity-50"
          >
            {linkSaving ? 'Linking...' : 'Link to SR'}
          </button>
        </div>
      )}
    </div>
  )
}

function WoCard({ wo, truncateComplaint = false }) {
  const number = wo.Name || wo.Id || ''
  const complaint = truncateComplaint && wo.Complaint && wo.Complaint.length > 150
    ? wo.Complaint.substring(0, 150) + '…'
    : wo.Complaint
  return (
    <div className="bg-gray-50 border border-gray-200 rounded p-3 space-y-1.5 text-sm">
      <div className="flex items-center gap-2 mb-1">
        <span className="font-mono text-xs text-gray-500">WO</span>
        <span className="font-semibold text-gray-900">{number}</span>
      </div>
      <WoField label="Reported Issue" value={wo.ReportedIssue} />
      <WoField label="Complaint" value={complaint} multiline />
      <WoField label="Cause" value={wo.Cause} multiline />
      <WoField label="Correction" value={wo.Correction} multiline />
      <WoField label="Other Comments" value={wo.OtherComments} multiline />
    </div>
  )
}

function WoField({ label, value, multiline = false }) {
  if (!value) return null
  return (
    <div>
      <div className="text-xs text-gray-500 mb-0.5">{label}</div>
      <div className={`text-sm text-gray-900 ${multiline ? 'whitespace-pre-wrap' : 'truncate'}`}>{value}</div>
    </div>
  )
}
