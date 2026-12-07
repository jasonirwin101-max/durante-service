// Assigned tech, both ways between the dashboard and POR (12/4/2026).
//
// Dashboard -> POR: routes/serviceRequests.js calls pushAssignment() when the
// office changes the tech on a request linked to a POR work order. It sets the
// work order's AssignedRemoteUserId and reads it back.
// POR -> dashboard: syncFromPor() (every import run, ~10 min) reads each open,
// linked request's work order. POR_Assigned_Seen remembers the POR assignee
// last seen or set by us ("none" = unassigned). Only a change since then moves
// the dashboard, so a first look just records POR's value (no overwrite) and a
// failed push is never undone by the sync.
const sheets = require('./sheets');
const porUsers = require('./porUsers');

const POR_BASE = 'https://api.pointofrental.com/v1/apikey';
const TIMEOUT = Number(process.env.POR_TIMEOUT_MS || 60 * 1000);
const s = (v) => (v == null ? '' : String(v)).trim();
const seenValue = (id) => (s(id) && s(id) !== '0' ? s(id) : 'none');

async function porJson(method, path, body) {
  const res = await fetch(`${POR_BASE}${path}`, {
    method,
    headers: { 'X-API-Key': process.env.POR_API_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const text = await res.text().catch(() => '');
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { status: res.status, data };
}
async function readAssignee(wo) {
  const g = await porJson('GET', `/workOrders/${encodeURIComponent(wo)}`);
  if (g.status < 200 || g.status >= 300 || !g.data) return { ok: false };
  const d = Array.isArray(g.data) ? g.data[0] : g.data;
  return { ok: true, id: s(d && d.AssignedRemoteUserId), op: d ? d.Operation : undefined };
}

// Returns { ok, seen } or { ok: false, warning }.
async function pushAssignment(sr, techName) {
  const wo = s(sr.POR_Work_Order);
  if (!wo || !process.env.POR_API_KEY) return { ok: true, skipped: true };
  let target = null;
  if (s(techName)) {
    target = porUsers.idForName(techName);
    if (!target) {
      return { ok: false, warning: `Saved here, but POR wasn't updated: POR doesn't know ${techName} as a user yet (they've never been assigned anything in POR, or their name is spelled differently there). Assign them in POR once and it will work from then on.` };
    }
  }
  try {
    const before = await readAssignee(wo);
    if (before.ok && seenValue(before.id) === seenValue(target)) return { ok: true, seen: seenValue(target), unchanged: true };
    const tries = target ? [target, Number(target)].filter((x, i) => i === 0 || Number.isFinite(x)) : [null, '0'];
    for (const v of tries) {
      const p = await porJson('PATCH', `/workOrders/${encodeURIComponent(wo)}`, { AssignedRemoteUserId: v });
      if (p.status < 200 || p.status >= 300) continue;
      const after = await readAssignee(wo);
      // Safety: if POR moved the Operation while changing the tech, put it back.
      if (after.ok && before.ok && before.op != null && JSON.stringify(after.op) !== JSON.stringify(before.op)) {
        await porJson('PATCH', `/workOrders/${encodeURIComponent(wo)}`, { Operation: before.op });
      }
      if (after.ok && seenValue(after.id) === seenValue(target)) {
        console.log(`[assign->POR] ${sr.SR_ID} ${wo} -> ${techName || 'unassigned'}${target ? ' (POR ' + target + ')' : ''}`);
        return { ok: true, seen: seenValue(target) };
      }
    }
    const now = await readAssignee(wo).catch(() => ({}));
    console.warn(`[assign->POR] ${sr.SR_ID} ${wo} -> ${techName || 'unassigned'}: POR did not keep it (sent ${JSON.stringify(target)}, POR had ${JSON.stringify(before.id)}, now shows ${JSON.stringify(now.id)})`);
    return { ok: false, warning: 'Saved here, but POR did not take the tech change. Try again, or change it in POR.' };
  } catch (e) {
    console.error(`[assign->POR] ${sr.SR_ID} ${wo}: ${e.message}`);
    return { ok: false, warning: "Saved here, but POR couldn't be reached to change the tech. Try again in a minute." };
  }
}

// Diagnostic (12/4/2026): the work order's AssignedRemoteUserId next to the
// same r-number's contract "Assigned To", once per work order per server
// start, to see whether POR uses the same user numbers for both.
const pairLogged = new Set();
async function logIdPair(wo, woId) {
  if (pairLogged.has(wo)) return;
  pairLogged.add(wo);
  try {
    const c = await porJson('GET', `/contracts/${encodeURIComponent(wo)}`);
    const d = (Array.isArray(c.data) ? c.data[0] : c.data) || {};
    const af = d.AdditionalFields || {};
    console.log(`[assign-ids] ${wo}: work order AssignedRemoteUserId=${JSON.stringify(woId)} (${porUsers.nameForId(woId) || 'no contract name for that number'}) | contract AssignedToId=${JSON.stringify(af.AssignedToId)} AssignedToName=${JSON.stringify(af.AssignedToName)}`);
  } catch (e) {
    console.log(`[assign-ids] ${wo}: ${e.message}`);
  }
}

const unmatched = new Set();
async function syncFromPor() {
  if (!process.env.POR_API_KEY) return;
  const [active, techs] = await Promise.all([sheets.getAllServiceRequests(), sheets.getAllTechs()]);
  const open = active.filter((r) => s(r.POR_Work_Order) && !/complete|cancel|cannot/i.test(s(r.Current_Status)));
  let changed = 0, baselined = 0;
  for (const sr of open) {
    let a;
    try { a = await readAssignee(s(sr.POR_Work_Order)); } catch { continue; }
    if (!a.ok) continue;
    const seen = seenValue(a.id);
    const last = s(sr.POR_Assigned_Seen);
    await logIdPair(s(sr.POR_Work_Order), a.id);
    // Status: follow an Operation changed in POR (12/7/2026).
    try { await require('./porStatusSync').check(sr, a.op); } catch (e) { console.error(`[status<-POR] ${sr.SR_ID}: ${e.message}`); }
    // First look: just remember POR's value, unless the dashboard has no tech
    // and POR has one (then the dashboard takes POR's, 12/6/2026).
    if (!last && (seen === 'none' || s(sr.Assigned_Tech))) {
      await sheets.updateServiceRequestField(sr.SR_ID, 'POR_Assigned_Seen', seen);
      baselined++;
      continue;
    }
    // Same as last time: nothing to do, unless the dashboard has no tech and
    // POR has one (e.g. picked in POR before this was checked, 12/6/2026).
    const fillEmpty = seen !== 'none' && !s(sr.Assigned_Tech);
    if (seen === last && !fillEmpty) continue;
    if (seen === last && unmatched.has(`${sr.SR_ID}:${seen}`)) continue;  // already logged, not on the Techs list
    // Changed in POR since we last looked.
    const updates = { POR_Assigned_Seen: seen };
    let note;
    if (seen === 'none') {
      updates.Assigned_Tech = '';
      note = `Tech unassigned in POR (${sr.POR_Work_Order})`;
    } else {
      const porName = porUsers.nameForId(a.id);
      const tech = porName && techs.find((t) => t.Active === 'TRUE' && porUsers.norm(t.Full_Name) === porUsers.norm(porName));
      if (tech) {
        updates.Assigned_Tech = tech.Full_Name;
        note = `Tech changed in POR to ${tech.Full_Name} (${sr.POR_Work_Order})`;
      } else {
        unmatched.add(`${sr.SR_ID}:${seen}`);
        console.warn(`[assign<-POR] ${sr.SR_ID} ${sr.POR_Work_Order}: POR assigned user ${a.id}${porName ? ' (' + porName + ')' : ''}, not matched to the Techs list`);
      }
    }
    if (seen === last && !note) continue;
    await sheets.updateServiceRequestFields(sr.SR_ID, updates);
    if (note) {
      changed++;
      console.log(`[assign<-POR] ${sr.SR_ID}: ${note}`);
      await sheets.appendStatusHistory({
        SR_ID: sr.SR_ID, Status: s(sr.Current_Status), Notes: note, Updated_By: 'POR', Role: 'System',
        Timestamp: new Date().toISOString(), Customer_Notified: 'FALSE', Submitter_Notified: 'FALSE', SMS_Sent: 'FALSE', Email_Sent: 'FALSE',
      }).catch(() => {});
    }
  }
  if (changed || baselined) console.log(`[assign<-POR] ${open.length} linked open request(s): ${changed} tech change(s) from POR, ${baselined} first look(s); POR users known: ${porUsers.count()}`);
  const st = require('./porStatusSync');
  const c = st.takeCounts();
  if (c.applied || c.previewed) console.log(`[status<-POR] ${st.mode()}: ${c.applied} status change(s) applied from POR, ${c.previewed} previewed`);
}

module.exports = { pushAssignment, syncFromPor };
