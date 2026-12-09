// Offline outbox (12/9/2026, Jason: work like the Driver Photos app when a
// tech has no signal). Every update a tech taps (status buttons, Mark
// Complete, unit number) goes through sendUpdate():
//   - with signal it is sent right away, like before;
//   - with no signal (or the request can't get through) it is saved on the
//     phone (localStorage) with the time it was tapped, and sent in order when
//     the phone is back online. The server uses that time (clientAt) for the
//     history and the clock, and ignores a repeat of the same tap.
// The last job list and each job are also kept on the phone, so the app opens
// and shows them with no signal.
import api from './api'

const KEY = 'durante_tech_outbox'
const CACHE = 'durante_tech_cache'
const listeners = new Set()
let flushing = false
let needsLogin = false

const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] } }
const write = (items) => { localStorage.setItem(KEY, JSON.stringify(items)); emit() }
const me = () => { try { return JSON.parse(localStorage.getItem('durante_tech_user') || 'null')?.name || '' } catch { return '' } }
function emit() { const s = outboxState(); listeners.forEach((fn) => fn(s)) }

export function outboxState() {
  const items = read()
  const mine = items.filter((i) => i.user === me())
  return { count: mine.length, others: items.length - mine.length, items: mine, flushing, needsLogin, online: navigator.onLine }
}
export function onOutbox(fn) { listeners.add(fn); fn(outboxState()); return () => listeners.delete(fn) }
// Updates still waiting for one job (newest last), to show on screen.
export function pendingFor(srId) { return read().filter((i) => i.srId === srId && i.user === me()) }

// A request that never reached the server (no signal, timeout, server down).
const unreachable = (err) => !err.response || err.code === 'ECONNABORTED' || err.response.status >= 500 || err.response.status === 408 || err.response.status === 429

function newId() {
  return (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`)
}

// Send now if possible, otherwise keep it on the phone.
// Returns { sent: true, data } or { queued: true }. Throws only for a real
// answer from the server (bad request, not allowed).
export async function sendUpdate(srId, body, label) {
  const item = { id: newId(), srId, body: { ...body, clientAt: new Date().toISOString() }, label: label || body.status, at: Date.now(), user: me(), tries: 0 }
  if (navigator.onLine && !read().some((i) => i.srId === srId && i.user === item.user)) {
    try {
      const res = await api.patch(`/requests/${srId}/status`, item.body, { timeout: 25000, __outbox: true })
      return { sent: true, data: res.data }
    } catch (err) {
      if (err.response?.status === 401) { needsLogin = true }
      else if (!unreachable(err)) throw err
    }
  }
  write([...read(), item])
  flush()
  return { queued: true }
}

// Send what is waiting, oldest first; stop at the first one that can't get through.
export async function flush() {
  if (flushing || !navigator.onLine) return
  const user = me()
  if (!user || !localStorage.getItem('durante_tech_token')) return
  flushing = true
  emit()
  try {
    for (;;) {
      const item = read().find((i) => i.user === user)
      if (!item) break
      try {
        await api.patch(`/requests/${item.srId}/status`, item.body, { timeout: 25000, __outbox: true })
        write(read().filter((i) => i.id !== item.id))
      } catch (err) {
        if (err.response?.status === 401) { needsLogin = true; break }
        if (unreachable(err)) {
          write(read().map((i) => (i.id === item.id ? { ...i, tries: i.tries + 1, lastError: err.message } : i)))
          break
        }
        // The server answered no (e.g. the job no longer exists): drop it, keep a note.
        const failed = JSON.parse(localStorage.getItem(`${KEY}_failed`) || '[]')
        failed.push({ ...item, error: err.response?.data?.error || err.message, droppedAt: Date.now() })
        localStorage.setItem(`${KEY}_failed`, JSON.stringify(failed.slice(-20)))
        write(read().filter((i) => i.id !== item.id))
      }
    }
  } finally {
    flushing = false
    emit()
  }
}

export function loggedIn() { needsLogin = false; flush() }

// ---------- what was last loaded, for opening with no signal ----------
export function saveCache(key, data) {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) || '{}')
    c[key] = { at: Date.now(), data }
    // Keep the list and the 30 most recent jobs.
    const keys = Object.keys(c).filter((k) => k !== 'list').sort((a, b) => c[b].at - c[a].at)
    for (const k of keys.slice(30)) delete c[k]
    localStorage.setItem(CACHE, JSON.stringify(c))
  } catch { /* phone storage full: skip */ }
}
export function loadCache(key) {
  try { return JSON.parse(localStorage.getItem(CACHE) || '{}')[key] || null } catch { return null }
}

let started = false
export function startOutbox() {
  if (started) return
  started = true
  window.addEventListener('online', () => { emit(); flush() })
  window.addEventListener('offline', emit)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flush() })
  setInterval(flush, 30000)
  flush()
}
