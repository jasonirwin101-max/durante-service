import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import api from '../api'
import { STATUS_ES, L } from '../components/Bi'
import { saveCache, loadCache, pendingFor, onOutbox } from '../outbox'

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

function getAge(isoDate) {
  if (!isoDate) return ''
  const diff = Date.now() - new Date(isoDate).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 60) return `${mins}m`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h`
  const days = Math.floor(hrs / 24)
  return `${days}d`
}

export default function MyRequests() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [requests, setRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [cachedAt, setCachedAt] = useState(null)
  const [, setTick] = useState(0)

  useEffect(() => { loadRequests() }, [])
  useEffect(() => onOutbox(() => setTick((t) => t + 1)), [])

  async function loadRequests() {
    setLoading(true)
    setError('')
    try {
      const res = await api.get('/requests', { timeout: 20000 })
      const sorted = res.data.sort((a, b) => new Date(b.Submitted_On) - new Date(a.Submitted_On))
      setRequests(sorted)
      setCachedAt(null)
      saveCache('list', sorted)
    } catch (err) {
      // No signal: the list saved on the phone the last time (12/9/2026).
      const c = !err.response || err.response.status >= 500 ? loadCache('list') : null
      if (c) { setRequests(c.data); setCachedAt(c.at) }
      else setError('Failed to load requests / Error al cargar solicitudes')
    } finally {
      setLoading(false)
    }
  }
  // Newest status saved on the phone and not sent yet.
  const shown = (sr) => {
    const p = [...pendingFor(sr.SR_ID)].reverse().find((x) => x.label !== 'Unit number')
    return p ? (p.body.status === 'Complete' ? 'Pending Approval' : p.body.status) : sr.Current_Status
  }

  const openCount = requests.filter(r =>
    !['Complete', 'Cancelled', 'Service Canceled', 'Cannot Repair'].includes(r.Current_Status)
  ).length

  return (
    <div className="px-4 pt-4">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-lg font-bold text-gray-900">
            {L.myRequests[0]} <span className="text-sm font-normal text-gray-500">/ {L.myRequests[1]}</span>
          </h2>
          <p className="text-sm text-gray-500">{openCount} {L.open[0]} · {requests.length} {L.total[0]}</p>
        </div>
        <button
          onClick={loadRequests}
          className="min-h-[48px] min-w-[48px] flex items-center justify-center rounded-lg bg-white border border-gray-300 hover:bg-gray-50 active:bg-gray-100 transition-colors"
          aria-label="Refresh"
        >
          <svg className="w-5 h-5 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
        </button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg mb-4">{error}</div>
      )}
      {cachedAt && (
        <div className="bg-gray-100 text-gray-700 text-sm px-4 py-3 rounded-lg mb-4">
          No signal: showing your jobs as of {new Date(cachedAt).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.
          <div className="text-xs opacity-80">Sin señal: mostrando sus trabajos guardados.</div>
        </div>
      )}

      {loading ? (
        <div className="text-center text-gray-500 py-12">{L.loading[0]} / {L.loading[1]}</div>
      ) : requests.length === 0 ? (
        <div className="text-center py-12">
          <p className="text-gray-500 text-lg">{L.noRequests[0]}</p>
          <p className="text-gray-400 text-sm mt-1">{L.noRequests[1]}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {requests.map(sr => (
            <button
              key={sr.SR_ID}
              onClick={() => navigate(`/sr/${sr.SR_ID}`)}
              className="w-full bg-white rounded-xl shadow-sm border border-gray-200 p-4 text-left active:bg-gray-50 transition-colors"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-gray-900 truncate">{sr.Company_Name}</p>
                  <p className="text-sm text-gray-600 truncate mt-0.5">{sr.Equipment_Description}</p>
                </div>
                <span className="text-xs text-gray-400 whitespace-nowrap">{getAge(sr.Submitted_On)}</span>
              </div>
              <div className="flex items-center justify-between mt-3">
                <span className={`inline-block px-3 py-1 rounded-full text-xs font-medium text-white ${STATUS_COLORS[shown(sr)] || 'bg-gray-500'}`}>
                  {shown(sr)} <span className="opacity-75">/ {STATUS_ES[shown(sr)] || ''}</span>
                  {pendingFor(sr.SR_ID).length > 0 && <span className="ml-1 opacity-90">(not sent yet)</span>}
                </span>
                <span className="text-xs text-gray-400 font-mono">{sr.SR_ID}</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
