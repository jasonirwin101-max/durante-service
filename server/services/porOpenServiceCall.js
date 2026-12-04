// Open a POR service call from a dashboard request (12/4/2026, Jason: the
// office clicks "Open service call in POR" on the request).
//
// POR's create-work-order API (POST /workOrders, checked against POR's
// OpenAPI spec) takes the unit (StockId, DepotId), the customer account, Type,
// the contract the work came from (RelatedContractId) and text fields. It has
// no PO Number, contacts or job-site address, so the customer, contact, phone,
// site and SR number go into Complaint / OtherComments.
//
// The unit comes from the customer's equipment on rent (services/onRent.js)
// matched by the request's asset number. The account is the "service call"
// account POR's existing service calls use (SERVICE_CALL_CUSTOMER_ID, or the
// one seen by services/porServiceCalls.js). The new r-number is linked to the
// request right away, so the import never makes a second request for it.
const sheets = require('./sheets');
const onRent = require('./onRent');
const serviceCalls = require('./porServiceCalls');

const POR_BASE = 'https://api.pointofrental.com/v1/apikey';
const TIMEOUT = Number(process.env.POR_TIMEOUT_MS || 60 * 1000);
const s = (v) => (v == null ? '' : String(v)).trim();
const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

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
// POR's error text without anything that could echo request headers.
function porReason(r) {
  const d = r.data || {};
  const msg = [d.message, d.Message, d.title, d.detail].filter(Boolean).join(' ');
  return String(msg || '').split('Request:')[0].replace(/[A-Za-z0-9_\-]{32,}/g, '[long value]').trim().slice(0, 200);
}

// PO Number = the customer, Job Number = "From Cntr #<rental contract>", the
// way the office fills in POR's service calls by hand (Jason 12/4/2026).
// POR's API spec lists PO Number and Customer Job Number as read-only on
// contracts and leaves them out of the work order create/update, so this
// tries the work order's AdditionalFields (the spec's own example has a
// purchase order there) and then the contract, checks what POR kept, and
// logs it. It never fails the service call. Search the logs for [po-job].
const cleanCustomer = (v) => s(v).replace(/[\s,;.\-]+$/, '');
async function readPoJob(id) {
  const out = { po: '', job: '', woAF: null, cAF: null };
  try {
    const c = await porJson('GET', `/contracts/${encodeURIComponent(id)}`);
    const d = Array.isArray(c.data) ? c.data[0] : c.data;
    if (c.status >= 200 && c.status < 300 && d) {
      const af = d.AdditionalFields || {};
      out.cAF = af;
      out.po = s(d.PONumber) || s(af.CustomerPurchaseOrder);
      out.job = s(af.CustomerJobNumber);
    }
  } catch { /* logged by caller */ }
  return out;
}
async function setPoJob(id, customer, rentalContract) {
  const po = cleanCustomer(customer);
  const job = s(rentalContract) ? `From Cntr #${s(rentalContract).replace(/^#/, '')}` : '';
  if (!po && !job) return { ok: false, why: 'nothing to set' };
  const before = await readPoJob(id);
  // POR may have cut a long customer name to fit, so a start of it counts.
  const done = (r) => (!po || (!!r.po && po.toUpperCase().startsWith(r.po.toUpperCase()))) && (!job || r.job === job);
  if (done(before)) {
    console.log(`[po-job] ${id}: PO Number "${before.po}", Job Number "${before.job}" already in POR`);
    return { ok: true, already: true, po, job };
  }
  const g = await porJson('GET', `/workOrders/${encodeURIComponent(id)}`);
  const wo = (Array.isArray(g.data) ? g.data[0] : g.data) || {};
  // Only the values being set (a blank never clears what's there).
  const only = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
  const tries = [
    ['workOrders', { AdditionalFields: only({ CustomerPurchaseOrder: po, CustomerJobNumber: job }) }],
    ['workOrders', { AdditionalFields: only({ PONumber: po, purchaseOrderNumber: po, PurchaseOrderNumber: po, JobNumber: job, CustomerJobNumber: job }) }],
    ['workOrders', only({ PONumber: po, CustomerJobNumber: job })],
    ['contracts', { AdditionalFields: only({ CustomerPurchaseOrder: po, CustomerJobNumber: job }) }],
  ];
  const results = [];
  for (const [route, body] of tries) {
    let r;
    try { r = await porJson('PATCH', `/${route}/${encodeURIComponent(id)}`, body); } catch (e) { results.push(`${route} ${e.message}`); continue; }
    results.push(`${route} ${Object.keys(body.AdditionalFields || body).join('+')} HTTP ${r.status}${r.status >= 300 ? ' ' + porReason(r) : ''}`);
    if (r.status < 200 || r.status >= 300) continue;
    // Safety: put the Operation / tech back if POR moved them.
    if (route === 'workOrders') {
      const a = await porJson('GET', `/workOrders/${encodeURIComponent(id)}`);
      const w = (Array.isArray(a.data) ? a.data[0] : a.data) || {};
      const fix = {};
      if (wo.Operation != null && JSON.stringify(w.Operation) !== JSON.stringify(wo.Operation)) fix.Operation = wo.Operation;
      if (wo.AssignedRemoteUserId != null && s(w.AssignedRemoteUserId) !== s(wo.AssignedRemoteUserId)) fix.AssignedRemoteUserId = wo.AssignedRemoteUserId;
      if (Object.keys(fix).length) await porJson('PATCH', `/workOrders/${encodeURIComponent(id)}`, fix);
    }
    const after = await readPoJob(id);
    if (done(after)) {
      console.log(`[po-job] ${id}: PO Number "${po}", Job Number "${job}" set (${results.join('; ')})`);
      return { ok: true, po, job };
    }
  }
  const last = await readPoJob(id);
  const woAfter = await porJson('GET', `/workOrders/${encodeURIComponent(id)}`).catch(() => ({}));
  const wAF = ((Array.isArray(woAfter.data) ? woAfter.data[0] : woAfter.data) || {}).AdditionalFields;
  console.warn(`[po-job] ${id}: POR didn't keep PO "${po}" / Job "${job}". Tries: ${results.join('; ')} | contract now PO=${JSON.stringify(last.po)} Job=${JSON.stringify(last.job)} AF keys=${JSON.stringify(Object.keys(last.cAF || {}))} | work order AF=${JSON.stringify(wAF || null).slice(0, 300)}`);
  return { ok: false, po, job };
}

// Service calls opened from the dashboard before this existed (r16964), and
// any linked one with a blank PO: tried once per server start.
const poJobTried = new Set();
async function backfillPoJob() {
  if (!process.env.POR_API_KEY) return;
  const all = await sheets.getAllServiceRequests();
  for (const sr of all) {
    const id = s(sr.POR_Work_Order);
    if (!id || poJobTried.has(id) || /complete|cancel|cannot/i.test(s(sr.Current_Status))) continue;
    if (/^por$/i.test(s(sr.Submitter_Name))) continue;  // imported from POR: the office already filled them
    poJobTried.add(id);
    try {
      const now = await readPoJob(id);
      if (now.po && now.job) continue;
      const g = await porJson('GET', `/workOrders/${encodeURIComponent(id)}`);
      const wo = (Array.isArray(g.data) ? g.data[0] : g.data) || {};
      await setPoJob(id, now.po ? '' : sr.Company_Name, now.job ? '' : s(wo.RelatedContractId));
    } catch (e) {
      console.error(`[po-job] ${id}: ${e.message}`);
    }
  }
}

async function openServiceCall(srId, byName) {
  if (!process.env.POR_API_KEY) return { ok: false, error: 'POR is not set up for this app.' };
  const sr = await sheets.getServiceRequestById(srId);
  if (!sr) return { ok: false, status: 404, error: 'Service request not found.' };
  if (s(sr.POR_Work_Order)) return { ok: false, status: 409, error: `Already linked to ${s(sr.POR_Work_Order)}.` };

  const asset = s(sr.Asset_Number);
  if (!asset || /not sure/i.test(asset)) return { ok: false, status: 400, error: 'Put the unit\'s asset number on the request first (the full number, e.g. 140-15#0257).' };
  const found = await onRent.findUnit(asset);
  if (found.error) return { ok: false, status: 400, error: found.error };
  const unit = found.unit;
  if (!unit.stockId) return { ok: false, status: 400, error: `POR has no stock id for unit ${unit.key}.` };

  const accountId = serviceCalls.accountId();
  if (!accountId) return { ok: false, status: 503, error: 'Still learning the service call account from POR. Try again in a few minutes.' };

  const problem = s(sr.Problem_Description) || 'Service call';
  const contactLine = [s(sr.Contact_Name), s(sr.Contact_Phone)].filter(Boolean).join(' ');
  const now = new Date();
  const body = {
    StockId: unit.stockId,
    ...(unit.depotId ? { DepotId: unit.depotId } : {}),
    CustomerId: String(accountId),
    RelatedContractId: unit.contract,
    OpenDateTime: iso(now),
    DueDateTime: iso(new Date(now.getTime() + 86400e3)),
    Status: 'Open',
    Type: 'Internal Service',
    IsCustomerWO: false,
    Complaint: `${problem} (Service request ${srId})`.slice(0, 900),
    ReportedIssue: problem.slice(0, 50),
    OtherComments: [
      `Customer: ${s(sr.Company_Name)}`,
      contactLine ? `Contact: ${contactLine}` : '',
      s(sr.Site_Address) ? `Site: ${s(sr.Site_Address)}` : '',
      `Service request ${srId}, opened from the service dashboard by ${byName}.`,
    ].filter(Boolean).join('\n'),
  };
  // PO Number / Job Number: POR ignores them on an update (log 12/4/2026),
  // so they're also sent with the new service call. If POR refuses the extra
  // fields, it's opened without them.
  const poJob = Object.fromEntries(Object.entries({
    CustomerPurchaseOrder: cleanCustomer(sr.Company_Name),
    CustomerJobNumber: unit.contract ? `From Cntr #${s(unit.contract).replace(/^#/, '')}` : '',
  }).filter(([, v]) => v));
  // "$Field: Exceed maximum length of N": trim that field (top level or in
  // AdditionalFields) and try once more.
  const post = async (b) => {
    let res = await porJson('POST', '/workOrders', b);
    const m = res.status === 400 && /\$(\w+): Exceed maximum length of (\d+)/i.exec(JSON.stringify(res.data || ''));
    if (m) {
      const n = Number(m[2]);
      let trimmed = false;
      if (typeof b[m[1]] === 'string') { b[m[1]] = b[m[1]].slice(0, n).trim(); trimmed = true; }
      if (b.AdditionalFields && typeof b.AdditionalFields[m[1]] === 'string') { b.AdditionalFields[m[1]] = b.AdditionalFields[m[1]].slice(0, n).trim(); trimmed = true; }
      if (trimmed) res = await porJson('POST', '/workOrders', b);
    }
    return res;
  };
  const withPoJob = { ...body, AdditionalFields: { ...poJob }, ...(poJob.CustomerPurchaseOrder ? { PONumber: poJob.CustomerPurchaseOrder } : {}) };
  let r = await post(withPoJob);
  if (r.status === 400) {
    console.warn(`[po-job] ${srId}: POR refused the service call with PO/Job (${porReason(r)}); opening it without them`);
    r = await post({ ...body });
  }
  if (r.status < 200 || r.status >= 300) {
    const why = porReason(r);
    console.error(`[open-service-call] ${srId} unit ${unit.key}: POR HTTP ${r.status} ${why}`);
    return { ok: false, status: 502, error: `POR didn't open the service call (HTTP ${r.status}${why ? ': ' + why : ''}).` };
  }
  const d = Array.isArray(r.data) ? r.data[0] : r.data;
  const id = s(d && (d.Id || d.Name || d.WorkOrderId));
  if (!id) {
    console.error(`[open-service-call] ${srId}: POR answered ${r.status} without an id`);
    return { ok: false, status: 502, error: 'POR opened something but didn\'t say its number. Check POR before trying again.' };
  }

  await sheets.updateServiceRequestField(srId, 'POR_Work_Order', id);
  await sheets.appendStatusHistory({
    SR_ID: srId, Status: s(sr.Current_Status), Notes: `Service call ${id} opened in POR for unit ${unit.key} (from contract ${unit.contract})`,
    Updated_By: byName, Role: 'Manager', Timestamp: now.toISOString(),
    Customer_Notified: 'FALSE', Submitter_Notified: 'FALSE', SMS_Sent: 'FALSE', Email_Sent: 'FALSE',
  }).catch((e) => console.error('[open-service-call] history failed:', e.message));

  // PO Number and Job Number, like the office does by hand.
  try { await setPoJob(id, sr.Company_Name, unit.contract); } catch (e) { console.error(`[po-job] ${id}: ${e.message}`); }

  // Read it back so the log shows what POR kept.
  try {
    const g = await porJson('GET', `/workOrders/${encodeURIComponent(id)}`);
    const w = g.data || {};
    console.log(`[open-service-call] ${srId} -> ${id} by ${byName}: unit ${unit.key} (stock ${unit.stockId}) from ${unit.contract} | POR shows Type=${JSON.stringify(w.Type)} StockName=${JSON.stringify(w.StockName)} CustomerId=${JSON.stringify(w.CustomerId)} Status=${JSON.stringify(w.Status)} RelatedContractId=${JSON.stringify(w.RelatedContractId)} AF=${JSON.stringify(w.AdditionalFields || null).slice(0, 200)}`);
  } catch (e) {
    console.log(`[open-service-call] ${srId} -> ${id} by ${byName} (read-back failed: ${e.message})`);
  }
  return { ok: true, id, unit: { key: unit.key, name: unit.name, contract: unit.contract } };
}

module.exports = { openServiceCall, setPoJob, backfillPoJob };
