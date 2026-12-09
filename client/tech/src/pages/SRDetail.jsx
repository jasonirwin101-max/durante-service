import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import api from '../api'
import { STATUS_ES, L } from '../components/Bi'
import { formatTimestampShort } from '../utils/datetime'
import { sendUpdate, pendingFor, onOutbox, saveCache, loadCache } from '../outbox'

// 12/7/2026 (Jason): Work Started replaces Diagnosing, Service Paused replaces
// In Progress. Every button also sets the service call's Operation in POR
// (porSync); Mark Complete goes to Pending Approval (POR 740).
const TECH_STATUSES = ['Dispatched', 'On Site', 'Work Started', 'Service Paused', 'Parts Needed', 'Left Site - Will Schedule Return', 'Complete']

const STATUS_COLORS = {
  'Received': 'bg-gray-500', 'Acknowledged': 'bg-blue-500', 'Scheduled': 'bg-orange-500',
  'Dispatched': 'bg-orange-500', 'On Site': 'bg-green-600', 'Diagnosing': 'bg-blue-600',
  'In Progress': 'bg-green-600', 'Parts Needed': 'bg-orange-500', 'Parts Ordered': 'bg-orange-500',
  'Parts Arrived': 'bg-green-500', 'Left Site - Will Schedule Return': 'bg-blue-500',
  'Complete': 'bg-green-700', 'Follow-Up Required': 'bg-orange-600',
  'Cannot Repair': 'bg-red-600', 'Cancelled': 'bg-gray-400',
  'Work Started': 'bg-green-600', 'Service Paused': 'bg-amber-500',
  'Called Customer - Left Message': 'bg-indigo-500', 'Waiting on Customer to call back': 'bg-indigo-600',
  'Resolved via the Phone': 'bg-green-700', 'Outside Vendor Dispatched': 'bg-blue-600',
  'Parts Request Sent': 'bg-orange-500', 'Parts On Order': 'bg-orange-500', 'Parts Received': 'bg-green-500',
  'Unit Needs to be Swapped': 'bg-purple-600', 'Unit Has Been Swapped': 'bg-purple-700',
  'Pending Approval': 'bg-yellow-500', 'Service Canceled': 'bg-gray-400',
}

const STATUS_BTN = {
  'Dispatched': { color: 'bg-orange-500 active:bg-orange-600' },
  'On Site': { color: 'bg-green-600 active:bg-green-700' },
  'Work Started': { color: 'bg-green-600 active:bg-green-700' },
  'Service Paused': { color: 'bg-amber-500 active:bg-amber-600' },
  'Parts Needed': { color: 'bg-orange-500 active:bg-orange-600' },
  'Left Site - Will Schedule Return': { color: 'bg-[#2196F3] active:bg-[#1976D2]' },
  'Complete': { color: 'bg-[#D42027] active:bg-[#A81A20]' },
}

export default function SRDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [sr, setSr] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [updating, setUpdating] = useState(false)
  const [internalNotes, setInternalNotes] = useState('')
  const [customerNotes, setCustomerNotes] = useState('')
  const [eta, setEta] = useState('')
  const [unitNumber, setUnitNumber] = useState('')
  const [unitSaving, setUnitSaving] = useState(false)
  const [showComplete, setShowComplete] = useState(false)
  const [completeCustomerNotes, setCompleteCustomerNotes] = useState('')
  const [completeInternalNotes, setCompleteInternalNotes] = useState('')
  const [completeError, setCompleteError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')
  const [cachedAt, setCachedAt] = useState(null) // showing the copy saved on the phone
  const [, setTick] = useState(0)

  useEffect(() => { loadSR() }, [id])
  // Re-draw when saved updates are sent (12/9/2026); reload once they all went.
  useEffect(() => {
    let had = pendingFor(id).length
    return onOutbox(() => {
      setTick((t) => t + 1)
      const now = pendingFor(id).length
      if (had && !now && navigator.onLine) loadSR(true)
      had = now
    })
  }, [id])

  async function loadSR(quiet = false) {
    if (!quiet) setLoading(true)
    setError('')
    try {
      const res = await api.get(`/requests/${id}`, { timeout: 20000 })
      setSr(res.data)
      setUnitNumber(res.data.Unit_Number || '')
      setCachedAt(null)
      saveCache(`sr:${id}`, res.data)
    } catch (err) {
      const c = !err.response || err.response.status >= 500 ? loadCache(`sr:${id}`) : null
      if (c) {
        setSr(c.data)
        setUnitNumber((u) => u || c.data.Unit_Number || '')
        setCachedAt(c.at)
      } else {
        setError('Failed to load service request / Error al cargar solicitud')
      }
    } finally {
      setLoading(false)
    }
  }
  const SAVED_MSG = 'Saved on the phone. It sends when you have signal / Guardado en el teléfono. Se envía cuando haya señal'

  async function handleStatusUpdate(status) {
    if (status === 'Complete') { setShowComplete(true); return }
    setUpdating(true)
    setStatusMsg('')
    try {
      const body = { status }
      if (customerNotes.trim()) body.customerNotes = customerNotes.trim()
      if (internalNotes.trim()) body.internalNotes = internalNotes.trim()
      if (eta.trim()) body.eta = eta.trim()
      body.porSync = true
      const r = await sendUpdate(id, body, status)
      setCustomerNotes('')
      setInternalNotes('')
      setEta('')
      if (r.queued) {
        setStatusMsg(`${status}: ${SAVED_MSG}`)
      } else {
        setStatusMsg(`${status} / ${STATUS_ES[status]}`)
        await loadSR(true)
        setTimeout(() => setStatusMsg(''), 3000)
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Status update failed / Error al actualizar')
    } finally {
      setUpdating(false)
    }
  }

  async function handleComplete() {
    if (!completeCustomerNotes.trim()) {
      setCompleteError(`${L.notesRequired[0]} / ${L.notesRequired[1]}`)
      return
    }
    setUpdating(true)
    setCompleteError('')
    try {
      const body = { status: 'Complete', customerNotes: completeCustomerNotes.trim() }
      if (completeInternalNotes.trim()) body.internalNotes = completeInternalNotes.trim()
      body.porSync = true
      const r = await sendUpdate(id, body, 'Complete')
      setShowComplete(false)
      setCompleteCustomerNotes('')
      setCompleteInternalNotes('')
      if (r.queued) {
        setStatusMsg(`Complete: ${SAVED_MSG}`)
      } else {
        setStatusMsg('Complete / Completado')
        await loadSR(true)
      }
    } catch (err) {
      setCompleteError(err.response?.data?.error || 'Failed / Error')
    } finally {
      setUpdating(false)
    }
  }

  async function saveUnitNumber() {
    if (unitNumber === (sr?.Unit_Number || '')) return
    setUnitSaving(true)
    try {
      const r = await sendUpdate(id, { status: shownStatus, unitNumber: unitNumber.trim() }, 'Unit number')
      if (r.queued) setStatusMsg(`Unit number: ${SAVED_MSG}`)
      else await loadSR(true)
    } catch { /* silent */ } finally { setUnitSaving(false) }
  }

  if (loading) return <div className="text-center text-gray-500 py-12">{L.loading[0]} / {L.loading[1]}</div>
  if (error && !sr) return (
    <div className="px-4 pt-6">
      <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg">{error}</div>
    </div>
  )
  if (!sr) return null

  // Updates saved on the phone and not sent yet: show the newest status.
  const pending = pendingFor(id)
  const lastPending = [...pending].reverse().find((p) => p.label !== 'Unit number')
  const shownStatus = lastPending ? (lastPending.body.status === 'Complete' ? 'Pending Approval' : lastPending.body.status) : sr.Current_Status
  const isComplete = ['Complete', 'Cancelled', 'Service Canceled', 'Cannot Repair'].includes(shownStatus)

  return (
    <div className="px-4 pt-4 pb-8 space-y-4">

      {/* Status Badge + SR ID */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4">
        <div className="flex items-center justify-between">
          <span className={`inline-block px-4 py-1.5 rounded-full text-sm font-bold text-white ${STATUS_COLORS[shownStatus] || 'bg-gray-500'}`}>
            {shownStatus} <span className="font-normal opacity-75">/ {STATUS_ES[shownStatus]}</span>
          </span>
          <span className="text-sm font-mono text-gray-400">{sr.SR_ID}</span>
        </div>
        {pending.length > 0 && (
          <div className="mt-2 text-xs text-blue-800 bg-blue-50 rounded-lg px-3 py-2">
            {pending.length} update{pending.length === 1 ? '' : 's'} saved on this phone, waiting to send: {pending.map((p) => `${p.label} (${new Date(p.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })})`).join(', ')}
          </div>
        )}
        {cachedAt && (
          <div className="mt-2 text-xs text-gray-600 bg-gray-100 rounded-lg px-3 py-2">
            No signal: showing this job as of {new Date(cachedAt).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })} / Sin señal: datos guardados
          </div>
        )}
      </div>

      <ClockDisplay sr={sr} />

      {statusMsg && (
        <div className="bg-green-50 border border-green-200 text-green-700 text-sm px-4 py-3 rounded-lg font-medium">{statusMsg}</div>
      )}
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg">
          {error} <button onClick={() => setError('')} className="ml-2 underline">OK</button>
        </div>
      )}

      {/* Customer Info */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 space-y-3">
        <h3 className="font-bold text-gray-900">{L.customer[0]} <span className="text-sm font-normal text-gray-500">/ {L.customer[1]}</span></h3>
        <BiRow en="Company" es="Compañía" value={sr.Company_Name} />
        <BiRow en="Contact" es="Contacto" value={sr.Contact_Name} />
        <BiRow en="Phone" es="Teléfono" value={sr.Contact_Phone} link={`tel:${sr.Contact_Phone}`} />
        <BiRow en="Site Address" es="Dirección del Sitio" value={sr.Site_Address} />
        {sr.Site_Address && (
          <a
            href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(sr.Site_Address)}`}
            target="_blank" rel="noreferrer"
            className="w-full min-h-[48px] rounded-xl bg-[#181617] text-white font-bold active:bg-black flex flex-col items-center justify-center"
          >
            <span className="text-base">Directions</span>
            <span className="text-xs opacity-75">Cómo Llegar</span>
          </a>
        )}
      </div>

      {/* Equipment Info */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 space-y-3">
        <h3 className="font-bold text-gray-900">{L.equipment[0]} <span className="text-sm font-normal text-gray-500">/ {L.equipment[1]}</span></h3>
        <BiRow en="Description" es="Descripción" value={sr.Equipment_Description} />
        <BiRow en="Asset #" es="Activo #" value={sr.Asset_Number} />
        <BiRow en="Problem" es="Problema" value={sr.Problem_Description} />

        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">
            {L.unitNumber[0]} <span className="opacity-70">/ {L.unitNumber[1]}</span>
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={unitNumber}
              onChange={e => setUnitNumber(e.target.value)}
              placeholder={`${L.enterUnit[0]} / ${L.enterUnit[1]}`}
              disabled={isComplete}
              className="flex-1 min-h-[48px] px-3 border border-gray-300 rounded-lg text-base focus:ring-2 focus:ring-[#D42027] focus:border-[#D42027] outline-none disabled:bg-gray-100"
            />
            {!isComplete && unitNumber !== (sr.Unit_Number || '') && (
              <button onClick={saveUnitNumber} disabled={unitSaving}
                className="min-h-[48px] px-4 bg-[#D42027] text-white text-sm font-medium rounded-lg active:bg-[#A81A20] disabled:opacity-50">
                {unitSaving ? '...' : `${L.save[0]} / ${L.save[1]}`}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Notes + ETA */}
      {!isComplete && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 space-y-4">
          <h3 className="font-bold text-gray-900">{L.addNotes[0]} <span className="text-sm font-normal text-gray-500">/ {L.addNotes[1]}</span></h3>

          {/* Customer Update — sent to customer */}
          <div className="rounded-lg border-2 border-blue-200 bg-blue-50 p-3">
            <label className="block text-sm font-bold text-blue-900 mb-1">
              📱 Customer Update / Actualización al Cliente
            </label>
            <p className="text-xs text-blue-700 mb-2">Sent to customer / Enviado al cliente</p>
            <textarea
              value={customerNotes}
              onChange={e => setCustomerNotes(e.target.value)}
              placeholder="Message to include in customer notification / Mensaje para incluir en notificación"
              rows={3}
              className="w-full px-3 py-2 border border-blue-300 rounded-lg text-base bg-white focus:ring-2 focus:ring-[#D42027] focus:border-[#D42027] outline-none resize-none"
            />
          </div>

          {/* Internal Notes — office only */}
          <div className="rounded-lg border-2 border-gray-300 bg-gray-50 p-3">
            <label className="block text-sm font-bold text-gray-800 mb-1">
              🔒 Internal Notes / Notas Internas
            </label>
            <p className="text-xs text-gray-600 mb-2">Office use only / Solo para uso interno</p>
            <textarea
              value={internalNotes}
              onChange={e => setInternalNotes(e.target.value)}
              placeholder="Notes for office use only / Notas solo para uso interno"
              rows={3}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base bg-white focus:ring-2 focus:ring-[#D42027] focus:border-[#D42027] outline-none resize-none"
            />
          </div>

          <input
            type="text"
            value={eta}
            onChange={e => setEta(e.target.value)}
            placeholder={`${L.etaPlaceholder[0]} / ${L.etaPlaceholder[1]}`}
            className="w-full min-h-[48px] px-3 border border-gray-300 rounded-lg text-base focus:ring-2 focus:ring-[#D42027] focus:border-[#D42027] outline-none"
          />
        </div>
      )}

      {/* Tech Notes History */}
      {sr.Tech_Notes && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4">
          <h3 className="font-bold text-gray-900 mb-2">{L.techNotes[0]} <span className="text-sm font-normal text-gray-500">/ {L.techNotes[1]}</span></h3>
          <div className="space-y-1 text-sm text-gray-700">
            {String(sr.Tech_Notes).split('\n').map(l => l.trim()).filter(Boolean).map((line, i) => (
              <div key={i} className="leading-relaxed">{line}</div>
            ))}
          </div>
        </div>
      )}

      {/* Status Buttons */}
      {!isComplete && (
        <div className="space-y-3">
          <h3 className="font-bold text-gray-900 px-1">{L.updateStatus[0]} <span className="text-sm font-normal text-gray-500">/ {L.updateStatus[1]}</span></h3>
          <div className="grid grid-cols-2 gap-3">
            {TECH_STATUSES.filter(s => s !== 'Complete').map(status => (
              <button
                key={status}
                onClick={() => handleStatusUpdate(status)}
                disabled={updating || shownStatus === status}
                className={`min-h-[56px] rounded-xl text-white font-bold transition-colors disabled:opacity-40 ${STATUS_BTN[status].color} flex flex-col items-center justify-center px-2`}
              >
                <span className="text-sm">{status}</span>
                <span className="text-xs opacity-75">{STATUS_ES[status]}</span>
              </button>
            ))}
          </div>

          <button
            onClick={() => handleStatusUpdate('Complete')}
            disabled={updating}
            className="w-full min-h-[56px] rounded-xl bg-[#D42027] text-white font-bold active:bg-[#A81A20] disabled:opacity-50 transition-colors flex flex-col items-center justify-center"
          >
            <span className="text-lg">{L.markComplete[0]}</span>
            <span className="text-sm opacity-75">{L.markComplete[1]}</span>
          </button>
        </div>
      )}

      {/* Complete Modal */}
      {showComplete && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-t-2xl sm:rounded-2xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="text-xl font-bold text-gray-900">
              {L.markComplete[0]} <span className="text-base font-normal text-gray-500">/ {L.markComplete[1]}</span>
            </h3>
            <p className="text-sm text-gray-600">
              <strong>{sr.SR_ID}</strong> — {sr.Equipment_Description}
            </p>

            {completeError && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg">{completeError}</div>
            )}

            <div className="rounded-lg border-2 border-blue-200 bg-blue-50 p-3">
              <label className="block text-sm font-bold text-blue-900 mb-1">
                📱 Customer Update / Actualización al Cliente <span className="text-red-500">*</span>
              </label>
              <p className="text-xs text-blue-700 mb-2">Sent to customer / Enviado al cliente</p>
              <textarea
                value={completeCustomerNotes}
                onChange={e => setCompleteCustomerNotes(e.target.value)}
                placeholder="Summary of work completed / Resumen del trabajo realizado"
                rows={3}
                className="w-full px-3 py-2 border border-blue-300 rounded-lg text-base bg-white focus:ring-2 focus:ring-[#D42027] focus:border-[#D42027] outline-none resize-none"
                autoFocus
              />
            </div>

            <div className="rounded-lg border-2 border-gray-300 bg-gray-50 p-3">
              <label className="block text-sm font-bold text-gray-800 mb-1">
                🔒 Internal Notes / Notas Internas
              </label>
              <p className="text-xs text-gray-600 mb-2">Office use only — optional / Solo para uso interno — opcional</p>
              <textarea
                value={completeInternalNotes}
                onChange={e => setCompleteInternalNotes(e.target.value)}
                placeholder="Notes for office use only / Notas solo para uso interno"
                rows={2}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base bg-white focus:ring-2 focus:ring-[#D42027] focus:border-[#D42027] outline-none resize-none"
              />
            </div>

            <div className="flex gap-3 pt-2">
              <button
                onClick={() => { setShowComplete(false); setCompleteError('') }}
                className="flex-1 min-h-[52px] rounded-xl border-2 border-gray-300 text-gray-700 font-bold text-base active:bg-gray-100 transition-colors"
              >
                <div>{L.cancel[0]}</div>
                <div className="text-xs font-normal opacity-60">{L.cancel[1]}</div>
              </button>
              <button
                onClick={handleComplete}
                disabled={updating || !completeCustomerNotes.trim()}
                className="flex-1 min-h-[52px] rounded-xl bg-[#D42027] text-white font-bold text-base active:bg-[#A81A20] disabled:opacity-50 transition-colors"
              >
                <div>{updating ? L.completing[0] : L.confirmComplete[0]}</div>
                <div className="text-xs font-normal opacity-75">{updating ? L.completing[1] : L.confirmComplete[1]}</div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Timeline */}
      {sr.statusHistory && sr.statusHistory.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4">
          <h3 className="font-bold text-gray-900 mb-3">{L.timeline[0]} <span className="text-sm font-normal text-gray-500">/ {L.timeline[1]}</span></h3>
          <div className="space-y-3">
            {[...sr.statusHistory].reverse().map((h, i) => (
              <div key={i} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <div className={`w-3 h-3 rounded-full mt-1 ${STATUS_COLORS[h.Status] || 'bg-gray-400'}`} />
                  {i < sr.statusHistory.length - 1 && <div className="w-px flex-1 bg-gray-200 mt-1" />}
                </div>
                <div className="pb-3 flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-900">{h.Status} <span className="font-normal text-gray-500">/ {STATUS_ES[h.Status] || ''}</span></p>
                  {h.Notes && <p className="text-xs text-gray-600 mt-0.5">{h.Notes}</p>}
                  <p className="text-xs text-gray-400 mt-0.5">{h.Updated_By} · {formatTime(h.Timestamp)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function BiRow({ en, es, value, link }) {
  if (!value) return null
  return (
    <div>
      <p className="text-xs font-medium text-gray-500">{en} <span className="opacity-70">/ {es}</span></p>
      {link ? (
        <a href={link} className="text-base text-[#D42027] font-medium">{value}</a>
      ) : (
        <p className="text-base text-gray-900">{value}</p>
      )}
    </div>
  )
}

function formatTime(iso) {
  return formatTimestampShort(iso)
}

function fmtHMS(sec) {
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

function ClockDisplay({ sr }) {
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    if (sr?.Clock_Status !== 'running') return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [sr?.Clock_Status, sr?.Clock_Start])

  if (!sr) return null
  const status = sr.Clock_Status || ''
  if (!status) return null

  const totalSec = parseInt(sr.Clock_Total_Seconds || '0', 10) || 0
  let displaySec = totalSec
  if (status === 'running' && sr.Clock_Start) {
    const elapsed = Math.max(0, Math.floor((now - new Date(sr.Clock_Start).getTime()) / 1000))
    displaySec = totalSec + elapsed
  }

  if (status === 'running') {
    return (
      <div className="bg-green-50 border-2 border-green-500 rounded-xl p-4">
        <div className="text-xs font-bold text-green-700 uppercase tracking-wide">⏱ Time on Job / Tiempo en el Trabajo</div>
        <div className="text-3xl font-mono font-bold text-green-800 tabular-nums mt-1">{fmtHMS(displaySec)}</div>
      </div>
    )
  }
  if (status === 'paused') {
    return (
      <div className="bg-amber-50 border-2 border-amber-400 rounded-xl p-4">
        <div className="text-xs font-bold text-amber-700 uppercase tracking-wide">⏸ Paused / Pausado</div>
        <div className="text-3xl font-mono font-bold text-amber-800 tabular-nums mt-1">{fmtHMS(displaySec)}</div>
      </div>
    )
  }
  // stopped
  return (
    <div className="bg-gray-50 border-2 border-gray-300 rounded-xl p-4">
      <div className="text-xs font-bold text-gray-600 uppercase tracking-wide">✓ Completed / Completado</div>
      <div className="text-2xl font-bold text-gray-800 mt-1">Total: {sr.Total_Service_Time || fmtHMS(displaySec)}</div>
    </div>
  )
}
