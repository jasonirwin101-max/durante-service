// POR -> dashboard status (12/7/2026, Jason: when someone changes the service
// call's Operation in POR, the dashboard follows and notifies like a
// dashboard change).
//
// porAssign.syncFromPor() reads every open, linked request's work order about
// every 10 minutes and hands the Operation to check(). POR_Op_Seen remembers
// the Operation number last seen or set by the dashboard ("none" = blank), so
// only a change made in POR since then counts, and a first look only records
// it. A change to one of the dashboard's POR statuses is applied through the
// app's own status route (same notifications, history, clock and archiving),
// as user "POR".
//
// SERVICE_STATUS_FROM_POR: off | preview (default: logs what it would change)
// | on. Logs: [status<-POR].
const jwt = require('jsonwebtoken');
const sheets = require('./sheets');
const { POR_OPERATIONS } = require('../utils/statusFlow');

const s = (v) => (v == null ? '' : String(v)).trim();
const codeOf = (v) => (s(v).match(/^(\d+)/) || [])[1] || '';
const STATUS_FOR_CODE = Object.fromEntries(Object.entries(POR_OPERATIONS).map(([st, op]) => [codeOf(op), st]));
const mode = () => {
  const m = s(process.env.SERVICE_STATUS_FROM_POR).toLowerCase();
  return m === 'on' || m === 'off' ? m : 'preview';
};

async function applyStatus(sr, status, op) {
  const token = jwt.sign({ name: 'POR', role: 'Manager', techId: 'POR' }, process.env.JWT_SECRET, { expiresIn: '5m' });
  const body = { status, fromPor: s(op) };
  if (status === 'Resolved via the Phone') body.resolutionNotes = `Set in POR (${s(sr.POR_Work_Order)})`;
  const res = await fetch(`http://127.0.0.1:${process.env.PORT || 3001}/api/requests/${encodeURIComponent(sr.SR_ID)}/status`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120 * 1000),
  });
  const j = await res.json().catch(() => ({}));
  return { ok: res.ok, error: j.error };
}

let counts = { applied: 0, previewed: 0 };
async function check(sr, op) {
  const m = mode();
  if (m === 'off') return;
  const code = codeOf(op);
  const seen = code || 'none';
  const last = s(sr.POR_Op_Seen);
  if (seen === last) return;
  // Remember it first, so a change is handled once even if applying fails.
  await sheets.updateServiceRequestField(sr.SR_ID, 'POR_Op_Seen', seen);
  if (!last) return;  // first look: just remember POR's Operation
  const status = STATUS_FOR_CODE[code];
  if (!status || status === s(sr.Current_Status)) return;  // not a dashboard status, or already there
  if (m === 'preview') {
    counts.previewed++;
    console.log(`[status<-POR] PREVIEW ${sr.SR_ID} ${sr.POR_Work_Order}: POR changed to "${s(op)}", would set the dashboard to "${status}" (now "${s(sr.Current_Status)}")`);
    return;
  }
  const r = await applyStatus(sr, status, op);
  if (r.ok) {
    counts.applied++;
    console.log(`[status<-POR] ${sr.SR_ID} ${sr.POR_Work_Order}: POR changed to "${s(op)}", dashboard set to "${status}"`);
  } else {
    console.warn(`[status<-POR] ${sr.SR_ID} ${sr.POR_Work_Order}: POR changed to "${s(op)}", couldn't set "${status}": ${r.error || 'failed'}`);
  }
}

module.exports = { check, codeOf, mode, takeCounts: () => { const c = counts; counts = { applied: 0, previewed: 0 }; return c; } };
