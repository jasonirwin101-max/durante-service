import { useEffect, useState } from 'react'
import { onOutbox, flush } from '../outbox'

// Shows when the phone has no signal or updates are waiting to send (12/9/2026).
export default function OfflineBar() {
  const [s, setS] = useState(null)
  useEffect(() => onOutbox(setS), [])
  if (!s) return null
  if (s.needsLogin && s.count) {
    return (
      <div className="bg-amber-100 border-b border-amber-300 text-amber-900 text-sm px-4 py-2">
        <b>{s.count} update{s.count === 1 ? '' : 's'} saved on this phone.</b> Sign out and sign in again to send {s.count === 1 ? 'it' : 'them'}.
        <div className="text-xs opacity-80">{s.count} actualización(es) guardada(s). Cierre sesión y vuelva a entrar para enviarlas.</div>
      </div>
    )
  }
  if (!s.online) {
    return (
      <div className="bg-gray-800 text-white text-sm px-4 py-2">
        <b>No signal.</b> Your updates are saved on the phone{s.count ? ` (${s.count} waiting)` : ''} and send when you have signal.
        <div className="text-xs opacity-80">Sin señal. Sus actualizaciones se guardan en el teléfono y se envían cuando haya señal.</div>
      </div>
    )
  }
  if (s.count) {
    return (
      <div className="bg-blue-50 border-b border-blue-200 text-blue-900 text-sm px-4 py-2 flex items-center justify-between gap-3">
        <div>
          <b>{s.flushing ? 'Sending' : 'Waiting to send'} {s.count} update{s.count === 1 ? '' : 's'}...</b>
          <div className="text-xs opacity-80">{s.flushing ? 'Enviando' : 'Esperando para enviar'} {s.count} actualización(es)</div>
        </div>
        {!s.flushing && <button onClick={flush} className="min-h-[40px] px-3 rounded-lg bg-blue-600 text-white text-sm font-bold">Send now</button>}
      </div>
    )
  }
  return null
}
