// POR service calls -> service requests (Jason, 12/4/2026).
//
// Service calls are R-contracts in POR on the "service call" customer account
// (contract status "Service Call"; their work orders are Type "Internal
// Service", which is why the Repair Tracker skips them). Every few minutes
// this looks for open service calls opened since SERVICE_CALLS_START that are
// not yet linked to a service request (POR_Work_Order column, active or
// completed) and creates one for each, linked to its r-number.
//
// Notifications: office only. The request is created with no customer email,
// SMS_Consent "No", and Submitter "POR" (no phone, no derivable email), so the
// existing rules send nothing to a customer or submitter. service@ gets the
// usual new-request email and the alert list gets the usual text.
//
// SERVICE_CALLS_SYNC:  off | preview (default) | on
//   preview: logs what it would create, creates nothing.
// SERVICE_CALLS_START: only service calls created at/after this time
//   (default 2026-12-04 12:00 PM ET, "from now on").
// SERVICE_CALLS_EVERY_MIN: how often to check (default 10).

const sheets = require('./sheets');
const { generateSrId } = require('../utils/idGenerator');
const { STATUSES } = require('../utils/statusFlow');

const POR_BASE = 'https://api.pointofrental.com/v1/apikey';
const TIMEOUT = Number(process.env.POR_TIMEOUT_MS || 60 * 1000);
const mode = () => String(process.env.SERVICE_CALLS_SYNC || 'preview').trim().toLowerCase();
const startAt = () => new Date(process.env.SERVICE_CALLS_START || '2026-12-04T12:00:00-05:00');

const headers = () => ({ 'X-API-Key': process.env.POR_API_KEY, 'Content-Type': 'application/json' });
const s = (v) => (v == null ? '' : String(v)).trim();
function pick(o, keys) {
  for (const k of keys) if (o && o[k] != null && s(o[k]) !== '') return o[k];
  return null;
}

function isServiceCall(c) {
  return /service\s*call/i.test(s(c.ContractStatus)) || /^service\s*call/i.test(s(c.CustomerName));
}

async function porGet(path, extraHeaders = {}) {
  const res = await fetch(`${POR_BASE}${path}`, { headers: { ...headers(), ...extraHeaders }, signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`POR ${path.split('?')[0]} HTTP ${res.status}`);
  return res.json();
}

// Every open R-contract that is a service call. Also returns the distinct
// ContractStatus values seen on open R-contracts, for the log.
async function listOpenServiceCalls() {
  const out = []; const statuses = new Map();
  for (let page = 1; page <= 500; page++) {
    const data = await porGet('/contracts', { 'x-paging': JSON.stringify({ page, pageSize: 100 }) });
    const rows = Array.isArray(data) ? data : (data && (data.Data || data.data)) || [];
    for (const c of rows) {
      const id = s(pick(c, ['Id', 'Name']));
      if (!/^r/i.test(id) || s(c.Status).toLowerCase() !== 'open') continue;
      const cs = s(c.ContractStatus) || '(none)';
      statuses.set(cs, (statuses.get(cs) || 0) + 1);
      if (isServiceCall(c)) out.push(c);
    }
    if (rows.length < 100) break;
  }
  return { calls: out, statuses };
}

// ---- field mapping (tolerant: POR's nested shapes vary) ----
// The first Contacts entry is usually the "service call" account itself
// (Type "Customer"); the person on site is elsewhere. Each entry looks like
// { Type, Contact: { Name, Addresses, CompanyName, ...phones/emails } }.
// Prefer entries that aren't the customer account, then the contract's
// AdditionalFields.OrderedBy / ReceivedBy for the name.
function contactName(x) {
  return s(pick(x, ['Name', 'FullName', 'ContactName'])) || [s(x.FirstName), s(x.LastName)].filter(Boolean).join(' ');
}
function findIn(x, keyRe, itemKeys) {
  if (!x || typeof x !== 'object') return '';
  for (const [k, v] of Object.entries(x)) {
    if (!keyRe.test(k) || v == null) continue;
    if (typeof v === 'string' && s(v)) return s(v);
    if (Array.isArray(v)) for (const it of v) {
      if (typeof it === 'string' && s(it)) return s(it);
      const got = it && s(pick(it, itemKeys));
      if (got) return got;
    }
  }
  return '';
}
function contactEntries(c) {
  return (Array.isArray(c.Contacts) ? c.Contacts : []).map((e) => ({ type: s(e && e.Type), x: (e && e.Contact) || e || {} }));
}
function firstContact(c) {
  const entries = contactEntries(c);
  const isAccount = (e) => /customer/i.test(e.type) || /^service\s*call$/i.test(contactName(e.x));
  const e = entries.find((x) => !isAccount(x) && contactName(x.x)) || null;
  const af = c.AdditionalFields || {};
  const name = (e && contactName(e.x)) || s(af.OrderedBy) || s(af.ReceivedBy);
  const src = e ? e.x : {};
  const phone = findIn(src, /phone/i, ['Number', 'Phone', 'Value', 'PhoneNumber']);
  const email = findIn(src, /e-?mail/i, ['Address', 'Email', 'Value', 'EmailAddress']);
  return { name, phone, email };
}
function siteAddress(c) {
  const list = Array.isArray(c.Addresses) ? c.Addresses : [];
  const score = (a) => /job|site|ship|deliver/i.test(s(a.Type || a.AddressType || a.Name)) ? 0 : 1;
  const a = list.slice().sort((x, y) => score(x) - score(y))[0];
  if (!a) return '';
  const line = [pick(a, ['Line1', 'Address1', 'Street', 'Address']), pick(a, ['Line2', 'Address2'])].map(s).filter(Boolean).join(' ');
  const cityLine = [s(pick(a, ['City'])), [s(pick(a, ['State', 'Province'])), s(pick(a, ['Zip', 'PostalCode', 'ZipCode']))].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [line, cityLine].filter(Boolean).join(', ');
}
// Durante asset number = the part of the POR key after '#'
// ("140-15#0257" -> "0257"; longer units like "#100036").
function assetFromKey(key) {
  const k = s(key);
  const i = k.lastIndexOf('#');
  return i >= 0 ? s(k.slice(i + 1)) : k;
}
// Every asset number written on a request ("#100344 #100269", "0399").
function assetsFromText(v) {
  return (s(v).match(/\d{3,}/g) || []).map((d) => d.replace(/^0+/, '') || '0');
}
function equipment(c, wo) {
  const li = (Array.isArray(c.LineItems) ? c.LineItems : [])[0] || {};
  const name = s(pick(li, ['Name', 'ItemName', 'Description', 'StockName'])) || s(wo && wo.StockName);
  const key = s(pick(li, ['Key', 'KeyNumber'])) || s(li.Identifiers && pick(li.Identifiers, ['Key', 'KeyNumber']));
  return { name, key, asset: assetFromKey(key) };
}

function toServiceRequest(c, wo, srId, now) {
  const id = s(pick(c, ['Id', 'Name']));
  const contact = firstContact(c);
  const equip = equipment(c, wo);
  const customer = (s(c.PONumber) || s(c.CustomerName)).replace(/[\s,;.\-]+$/, '');
  const problem = s(c.ContractInformation) || s(wo && (wo.ReportedIssue || wo.Complaint)) || s(c.Notes);
  const notes = [
    `Created automatically from POR service call ${id}.`,
    equip.key ? `POR unit key: ${equip.key}.` : 'No unit on the POR service call yet.',
    contact.email ? `POR contact email: ${contact.email} (not emailed; add it to Contact Email if the customer should get updates).` : '',
  ].filter(Boolean).join(' ');
  return {
    SR_ID: srId,
    Submitted_On: now,
    Company_Name: customer,
    Contact_Name: contact.name,
    Contact_Phone: contact.phone,
    Contact_Email: '',
    Site_Address: siteAddress(c),
    Customers_Need: 'Service call',
    Asset_Number: equip.asset,
    Unit_Number: '',
    Equipment_Description: equip.name,
    Problem_Description: problem,
    Submitter_Name: 'POR',
    Submitter_Phone: '',
    Photo_1: '', Photo_2: '', Photo_3: '', Photo_4: '',
    Assigned_Tech: '',
    Current_Status: STATUSES.RECEIVED,
    Status_Updated_At: now,
    Status_Updated_By: 'POR',
    ETA: '', Scheduled_Date: '', Tech_Notes: '', Completion_Photo_URL: '',
    Tracking_URL: `${process.env.BASE_URL}/track/${srId}`,
    Satisfaction_Rating: '', Escalation_Flag: 'FALSE', PDF_Report_URL: '',
    Internal_Notes: notes,
    Operator_Issue: 'FALSE', Customer_Charged: 'FALSE', Amount_Charged: '', Service_Completed: 'FALSE',
    SMS_Consent: 'No',
    POR_Work_Order: id,
    Escalation_Sent: 'FALSE',
  };
}

// ---- Match open dashboard requests to open POR service calls (12/4/2026) ----
// Log-only suggestions for requests that have no POR_Work_Order yet, so the
// office can link them by hand. Scores: asset (number after # in the POR key) 6, phone 3,
// customer name 3 (or 2 partial), contact name 1, equipment words 1,
// opened within 1 day 2 (3 days 1). Needs an asset, phone or customer match.
const norm = (v) => s(v).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const alnum = (v) => s(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
const digits = (v) => s(v).replace(/\D/g, '').slice(-10);
const STOP = new Set(['LLC', 'INC', 'CORP', 'CO', 'THE', 'OF', 'AND', 'GROUP', 'SERVICES', 'SERVICE', 'CONSTRUCTION', 'CONTRACTING', 'COMPANY']);
const words = (v) => new Set(norm(v).split(' ').filter((w) => w.length > 2 && !STOP.has(w)));
function overlap(a, b) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}
function scoreMatch(sr, c) {
  const why = []; let score = 0;
  const items = Array.isArray(c.LineItems) ? c.LineItems : [];
  const li = items[0] || {};
  let strong = false;
  // Check every unit on the service call, not just the first.
  const wanted = assetsFromText(sr.Asset_Number);
  const hit = items.map((x) => assetFromKey(x && x.Identifiers && x.Identifiers.Key)).find((a) => a && wanted.includes(a.replace(/^0+/, '') || '0'));
  if (hit) { score += 6; strong = true; why.push('asset #' + hit); }
  const contact = firstContact(c);
  if (digits(sr.Contact_Phone).length === 10 && digits(sr.Contact_Phone) === digits(contact.phone)) { score += 3; strong = true; why.push('phone'); }
  const co = overlap(sr.Company_Name, c.PONumber);
  if (co >= 0.99) { score += 3; strong = true; why.push('customer'); } else if (co >= 0.5) { score += 2; strong = true; why.push('customer (partial)'); }
  if (contact.name && overlap(sr.Contact_Name, contact.name) >= 0.99) { score += 1; why.push('contact'); }
  if (overlap(sr.Equipment_Description, li.Name) >= 0.5) { score += 1; why.push('equipment'); }
  const d = Math.abs(new Date(sr.Submitted_On).getTime() - new Date(c.CreatedDateTime || c.StartDateTime || 0).getTime()) / 864e5;
  if (d <= 1) { score += 2; why.push('same day'); } else if (d <= 3) { score += 1; why.push('within 3 days'); }
  return { score: strong ? score : 0, why };
}
function suggestLinks(calls, active, linked) {
  const open = active.filter((r) => !s(r.POR_Work_Order) && !/complete|cancel|cannot/i.test(s(r.Current_Status)));
  const free = calls.filter((c) => !linked.has(s(pick(c, ['Id', 'Name'])).toLowerCase()));
  const lines = [];
  for (const sr of open) {
    const ranked = free.map((c) => ({ c, ...scoreMatch(sr, c) })).filter((x) => x.score >= 3).sort((a, b) => b.score - a.score).slice(0, 2);
    const head = `${sr.SR_ID} (${s(sr.Company_Name)}; ${s(sr.Equipment_Description).slice(0, 40)}${sr.Asset_Number ? '; asset ' + s(sr.Asset_Number) : ''})`;
    if (!ranked.length) { lines.push(`${head} -> no likely POR service call`); continue; }
    lines.push(`${head} -> ` + ranked.map((x) => `${s(pick(x.c, ['Id', 'Name']))} ${s(x.c.PONumber).replace(/[\s,;.]+$/, '')} [score ${x.score}: ${x.why.join(', ')}]`).join('  OR  '));
  }
  return { open: open.length, lines };
}
let suggestionsLogged = false;

let running = false;
let lastRun = null;

async function run({ forceMode } = {}) {
  const m = forceMode || mode();
  if (m === 'off') return { mode: m, skipped: 'SERVICE_CALLS_SYNC is off' };
  if (!process.env.POR_API_KEY) return { mode: m, skipped: 'POR_API_KEY not set' };
  if (running) return { mode: m, skipped: 'already running' };
  running = true;
  const out = { mode: m, start: startAt().toISOString(), open: 0, sinceStart: 0, alreadyLinked: 0, created: [], wouldCreate: [], errors: [] };
  try {
    const { calls, statuses } = await listOpenServiceCalls();
    out.open = calls.length;
    out.contractStatuses = Object.fromEntries(statuses);
    const [active, done] = await Promise.all([sheets.getAllServiceRequests(), sheets.getAllCompletedRequests().catch(() => [])]);
    const linked = new Set([...active, ...done].map((r) => s(r.POR_Work_Order).toLowerCase()).filter(Boolean));
    const start = startAt().getTime();
    let shapeLogged = false;
    // Once per server start: suggest POR service calls for open dashboard
    // requests that aren't linked yet (log only; link them by hand).
    if (!suggestionsLogged) {
      suggestionsLogged = true;
      try {
        const sug = suggestLinks(calls, active, linked);
        console.log(`[service-calls] link suggestions for ${sug.open} open request(s) with no POR service call linked:`);
        for (const l of sug.lines) console.log(`[service-calls]   ${l}`);
      } catch (e) { console.error('[service-calls] suggestions failed:', e.message); }
    }
    // Preview only: show how the newest open service call would map, even if
    // it is older than the start time, so the field mapping can be checked
    // before turning the sync on. Logged only, never created.
    if (m !== 'on' && calls.length) {
      const when = (c) => new Date(c.CreatedDateTime || c.StartDateTime || 0).getTime();
      const newest = calls.slice().sort((x, y) => when(y) - when(x))[0];
      const nid = s(pick(newest, ['Id', 'Name']));
      let nwo = null;
      try { nwo = await porGet(`/workOrders/${encodeURIComponent(nid)}`); } catch (e) { /* ok */ }
      const clip = (v) => JSON.stringify(v == null ? null : v).slice(0, 400);
      const sample = toServiceRequest(newest, nwo, '(sample)', new Date().toISOString());
      console.log(`[service-calls] sample (newest open service call, NOT created) ${nid}: CreatedDateTime=${clip(newest.CreatedDateTime)} StartDateTime=${clip(newest.StartDateTime)} WO.Type=${clip(nwo && nwo.Type)}`);
      console.log(`[service-calls] sample ${nid} raw: PONumber=${clip(newest.PONumber)} Contacts=${clip(newest.Contacts)} Addresses=${clip(newest.Addresses)} LineItem0=${clip((newest.LineItems || [])[0])} ContractInformation=${clip(newest.ContractInformation)}`);
      const af = newest.AdditionalFields || {};
      const entries = contactEntries(newest).map((e) => `${e.type || '?'}:${contactName(e.x) || '-'}{${Object.keys(e.x).filter((k) => /phone|mail|name/i.test(k)).join(',')}}`);
      console.log(`[service-calls] sample ${nid} contacts: ${entries.join(' | ') || '(none)'}; OrderedBy=${clip(af.OrderedBy)} ReceivedBy=${clip(af.ReceivedBy)} CustomerJobNumber=${clip(af.CustomerJobNumber)}`);
      console.log(`[service-calls] sample ${nid} would map to: company=${clip(sample.Company_Name)} contact=${clip(sample.Contact_Name)} phone=${clip(sample.Contact_Phone)} site=${clip(sample.Site_Address)} equipment=${clip(sample.Equipment_Description)} key=${clip(sample.Asset_Number)} problem=${clip(sample.Problem_Description)}`);
      shapeLogged = true;
    }
    for (const c of calls) {
      const id = s(pick(c, ['Id', 'Name']));
      const created = new Date(c.CreatedDateTime || c.StartDateTime || 0).getTime();
      if (!(created >= start)) continue;
      out.sinceStart++;
      if (linked.has(id.toLowerCase())) { out.alreadyLinked++; continue; }
      let wo = null;
      try { wo = await porGet(`/workOrders/${encodeURIComponent(id)}`); } catch (e) { /* contract fields are enough */ }
      if (wo && /internal\s*(repair|maintenance)/i.test(s(wo.Type))) continue; // a repair, not a service call
      if (!shapeLogged) {
        shapeLogged = true;
        const clip = (v) => JSON.stringify(v == null ? null : v).slice(0, 300);
        console.log(`[service-calls] ${id} shape: Contacts=${clip(c.Contacts)} Addresses=${clip(c.Addresses)} LineItem0=${clip((c.LineItems || [])[0])} WO.Type=${clip(wo && wo.Type)}`);
      }
      if (m !== 'on') {
        const sr = toServiceRequest(c, wo, '(preview)', new Date().toISOString());
        out.wouldCreate.push({ por: id, company: sr.Company_Name, contact: sr.Contact_Name, phone: sr.Contact_Phone, site: sr.Site_Address, equipment: sr.Equipment_Description, problem: sr.Problem_Description });
        continue;
      }
      try {
        const srId = await generateSrId();
        const now = new Date().toISOString();
        const sr = toServiceRequest(c, wo, srId, now);
        await sheets.appendServiceRequest(sr);
        linked.add(id.toLowerCase());
        const { fireNotifications } = require('./notifications');
        const n = await fireNotifications(sr, STATUSES.RECEIVED).catch((e) => { console.error('[service-calls] notify failed:', e.message); return {}; });
        await sheets.appendStatusHistory({
          SR_ID: srId, Status: STATUSES.RECEIVED, Notes: `Created from POR service call ${id}`,
          Updated_By: 'POR', Role: 'System', Timestamp: now,
          Customer_Notified: n.customerNotified ? 'TRUE' : 'FALSE', Submitter_Notified: n.submitterNotified ? 'TRUE' : 'FALSE',
          SMS_Sent: n.smsSent ? 'TRUE' : 'FALSE', Email_Sent: n.emailSent ? 'TRUE' : 'FALSE',
        });
        await alertOffice(sr);
        out.created.push({ srId, por: id, company: sr.Company_Name });
        console.log(`[service-calls] created ${srId} from POR ${id} (${sr.Company_Name})`);
      } catch (e) {
        out.errors.push(`${id}: ${e.message}`);
        console.error(`[service-calls] ${id} failed: ${e.message}`);
      }
    }
  } catch (e) {
    out.errors.push(e.message);
    console.error(`[service-calls] run failed: ${e.message}`);
  } finally {
    running = false;
  }
  lastRun = { at: new Date().toISOString(), ...out };
  const list = m === 'on' ? out.created.map((x) => `${x.srId}<-${x.por}`) : out.wouldCreate.map((x) => x.por);
  console.log(`[service-calls] ${m}: ${out.open} open service calls in POR, ${out.sinceStart} opened since ${out.start}, ${out.alreadyLinked} already linked, ` +
    `${m === 'on' ? out.created.length + ' created' : out.wouldCreate.length + ' would be created'}${list.length ? ': ' + list.join(', ') : ''}` +
    `${out.errors.length ? ' | errors: ' + out.errors.join('; ') : ''} | open R-contract statuses: ${JSON.stringify(out.contractStatuses || {})}`);
  return out;
}

// Same immediate text alert the /submit form sends (Receives_SR_Alerts list).
async function alertOffice(sr) {
  try {
    const { sendSMS } = require('./ringcentral');
    const recipients = await sheets.getAlertRecipients();
    const body = `Durante: NEW service request ${sr.SR_ID} from POR service call ${sr.POR_Work_Order}, ${sr.Company_Name}. ` +
      `Equipment: ${sr.Equipment_Description}. View: ${sr.Tracking_URL}`;
    for (const r of recipients) {
      try { await sendSMS(r.phone, body); } catch (e) { console.error(`[service-calls] alert SMS failed for ${r.name}: ${e.message}`); }
    }
  } catch (e) {
    console.error('[service-calls] alert dispatch error:', e.message);
  }
}

function start() {
  const m = mode();
  const every = Math.max(2, Number(process.env.SERVICE_CALLS_EVERY_MIN || 10)) * 60 * 1000;
  if (m === 'off') { console.log('[service-calls] off (SERVICE_CALLS_SYNC=off)'); return; }
  console.log(`[service-calls] ${m} mode, every ${every / 60000} min, service calls opened since ${startAt().toISOString()}`);
  setTimeout(() => run().catch(() => {}), 60 * 1000);
  setInterval(() => run().catch(() => {}), every);
}

module.exports = { start, run, status: () => ({ mode: mode(), start: startAt().toISOString(), lastRun }), _test: { toServiceRequest, isServiceCall, suggestLinks, scoreMatch } };
