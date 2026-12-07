// Dashboard status -> POR work order Operation (12/7/2026, Jason: the
// dashboard statuses are POR's 700-series Work Order Operations and a status
// change on the dashboard sets the service call's Operation in POR).
//
// Same rules as the Repair Tracker (learned 12/3/2026): only names on POR's
// Work Order Operation list are kept (GET /workOrders/lookup/operations, paged
// with x-paging); POR answers 200 even when it drops a value, so every change
// is read back, and the previous Operation (and assigned tech) are put back if
// POR didn't keep it. Never throws.
//
// While the new statuses are tested on the test dashboard, only status
// changes sent with porSync:true update POR. SERVICE_STATUS_TO_POR=on makes
// every dashboard status change update POR (for go-live).
const { POR_OPERATIONS } = require('../utils/statusFlow');

const POR_BASE = 'https://api.pointofrental.com/v1/apikey';
const TIMEOUT = Number(process.env.POR_TIMEOUT_MS || 60 * 1000);
const s = (v) => (v == null ? '' : String(v)).trim();
const codeOf = (v) => (s(v).match(/^(\d+)/) || [])[1] || '';

async function porJson(method, path, body, extraHeaders) {
  const res = await fetch(`${POR_BASE}${path}`, {
    method,
    headers: { 'X-API-Key': process.env.POR_API_KEY, 'Content-Type': 'application/json', ...(extraHeaders || {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const text = await res.text().catch(() => '');
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { status: res.status, data };
}
const ok = (r) => r.status >= 200 && r.status < 300;
const one = (d) => (Array.isArray(d) ? d[0] : d) || null;

// POR's own spelling of each Work Order Operation, cached for an hour.
let lookup = { at: 0, names: [] };
async function operationNames() {
  if (lookup.names.length && Date.now() - lookup.at < 3600e3) return lookup.names;
  const names = [];
  try {
    for (let page = 1; page <= 20; page++) {
      const r = await porJson('GET', '/workOrders/lookup/operations', null, { 'x-paging': JSON.stringify({ page, pageSize: 100 }) });
      if (!ok(r)) break;
      const list = Array.isArray(r.data) ? r.data : (r.data && (r.data.Data || r.data.data || r.data.Items)) || [];
      let added = 0;
      for (const e of list) {
        const v = e && typeof e === 'object' ? Object.values(e).find((x) => typeof x === 'string' && /^\d+\s*-/.test(x.trim())) : e;
        if (v && !names.includes(s(v))) { names.push(s(v)); added++; }
      }
      if (list.length < 100 || !added) break;
    }
  } catch (e) {
    console.log(`[status->POR] operation lookup failed: ${e.message}`);
  }
  if (names.length) lookup = { at: Date.now(), names };
  return names;
}

async function readWo(wo) {
  const r = await porJson('GET', `/workOrders/${encodeURIComponent(wo)}`);
  const d = ok(r) && one(r.data);
  return d ? { ok: true, op: d.Operation, tech: d.AssignedRemoteUserId } : { ok: false };
}

// Returns { ok, skipped?, label?, warning? }.
async function setStatusOperation(sr, status) {
  const want = POR_OPERATIONS[status];
  if (!want) return { ok: true, skipped: 'no POR operation for this status' };
  const wo = s(sr.POR_Work_Order);
  if (!wo) return { ok: false, warning: "Saved here. POR wasn't updated: this request isn't linked to a POR work order." };
  if (!process.env.POR_API_KEY) return { ok: false, warning: "Saved here. POR isn't set up for this app." };
  try {
    const code = codeOf(want);
    const names = await operationNames();
    const label = names.find((n) => codeOf(n) === code) || want;
    const before = await readWo(wo);
    if (!before.ok) return { ok: false, warning: `Saved here. POR couldn't be read for ${wo}, so its Operation wasn't changed.` };
    if (codeOf(before.op) === code) return { ok: true, label, unchanged: true };

    const p = await porJson('PATCH', `/workOrders/${encodeURIComponent(wo)}`, { Operation: label });
    const after = await readWo(wo);
    const saved = ok(p) && after.ok && codeOf(after.op) === code;
    if (after.ok && before.tech != null && s(after.tech) !== s(before.tech)) {
      await porJson('PATCH', `/workOrders/${encodeURIComponent(wo)}`, { AssignedRemoteUserId: before.tech });
    }
    if (saved) {
      console.log(`[status->POR] ${sr.SR_ID} ${wo}: "${status}" -> Operation "${label}"`);
      return { ok: true, label };
    }
    if (after.ok && before.op != null && JSON.stringify(after.op) !== JSON.stringify(before.op)) {
      await porJson('PATCH', `/workOrders/${encodeURIComponent(wo)}`, { Operation: before.op });
    }
    console.warn(`[status->POR] ${sr.SR_ID} ${wo}: POR did not keep Operation "${label}" (HTTP ${p.status}, now ${JSON.stringify(after.op)}${names.length && !names.some((n) => codeOf(n) === code) ? `; ${code} is not on POR's Work Order Operation list` : ''})`);
    return { ok: false, warning: `Saved here, but POR didn't take Operation "${label}" on ${wo}. Set it in POR.` };
  } catch (e) {
    console.error(`[status->POR] ${sr.SR_ID} ${wo}: ${e.message}`);
    return { ok: false, warning: `Saved here, but POR couldn't be reached to change ${wo}'s Operation. Set it in POR.` };
  }
}

module.exports = { setStatusOperation };
