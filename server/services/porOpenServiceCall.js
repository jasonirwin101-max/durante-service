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
// Tested live 12/4/2026: POR ignores them on an update (every work order
// PATCH answers 200 and keeps nothing; the contract PATCH says
// UseWorkOrderEndpoint) and on create. They are still sent with each new
// service call, and the read-back below logs whether POR kept them, so they
// start working by themselves if POR ever allows it. Until then the
// dashboard shows both values for the office to type in (POR_Rent_Contract).
// Search the logs for [po-job].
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
// opts.auto: opened by the request form itself (routes/submit.js).
async function openServiceCall(srId, byName, opts = {}) {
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
  // PO cut to 20 characters like POR's own (r16998: "MIAMI CHRISTMAS LIGH").
  const poJob = Object.fromEntries(Object.entries({
    CustomerPurchaseOrder: cleanCustomer(sr.Company_Name).slice(0, 20).trim(),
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
  // The link to the rental contract: POR's own "Create Service Call" (Modify
  // the contract, right-click the unit) keeps it in the work order's
  // AdditionalFields.RelatedContractId (r16998, 12/8/2026), not the
  // top-level RelatedContractId this app sent before (POR dropped that).
  const link = unit.contract ? { RelatedContractId: s(unit.contract) } : {};
  const withPoJob = { ...body, AdditionalFields: { ...link, ...poJob }, ...(poJob.CustomerPurchaseOrder ? { PONumber: poJob.CustomerPurchaseOrder } : {}) };
  let r = await post(withPoJob);
  if (r.status === 400) {
    console.warn(`[po-job] ${srId}: POR refused the service call with PO/Job (${porReason(r)}); opening it without them`);
    r = await post({ ...body, ...(unit.contract ? { AdditionalFields: { ...link } } : {}) });
    if (r.status === 400) r = await post({ ...body });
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

  // POR_Assigned_Seen 'none': a new call has no tech, so a tech picked in POR
  // later moves to the dashboard on the next check (porAssign.syncFromPor).
  await sheets.updateServiceRequestFields(srId, { POR_Work_Order: id, POR_Rent_Contract: s(unit.contract), POR_Assigned_Seen: 'none' });
  await sheets.appendStatusHistory({
    SR_ID: srId, Status: s(sr.Current_Status), Notes: `Service call ${id} opened in POR for unit ${unit.key} (from contract ${unit.contract})`,
    Updated_By: byName, Role: opts.auto ? 'System' : 'Manager', Timestamp: now.toISOString(),
    Customer_Notified: 'FALSE', Submitter_Notified: 'FALSE', SMS_Sent: 'FALSE', Email_Sent: 'FALSE',
  }).catch((e) => console.error('[open-service-call] history failed:', e.message));

  // The contract link: if POR didn't keep it from the create, set it on the
  // work order (keeping the Operation), then read back and log.
  if (unit.contract) {
    try {
      const want = s(unit.contract);
      const read = async () => { const g = await porJson('GET', `/workOrders/${encodeURIComponent(id)}`); return (Array.isArray(g.data) ? g.data[0] : g.data) || {}; };
      let w = await read();
      let via = 'create';
      if (s(w.AdditionalFields && w.AdditionalFields.RelatedContractId) !== want) {
        const before = w.Operation;
        const p = await porJson('PATCH', `/workOrders/${encodeURIComponent(id)}`, { AdditionalFields: { RelatedContractId: want } });
        w = await read();
        via = `update (HTTP ${p.status})`;
        if (before != null && JSON.stringify(w.Operation) !== JSON.stringify(before)) await porJson('PATCH', `/workOrders/${encodeURIComponent(id)}`, { Operation: before });
      }
      const kept = s(w.AdditionalFields && w.AdditionalFields.RelatedContractId) === want;
      console.log(`[link] ${id}: rental contract ${want} ${kept ? `linked (via ${via})` : `NOT linked (tried create and update; POR shows ${JSON.stringify((w.AdditionalFields || {}).RelatedContractId)})`}`);
    } catch (e) { console.error(`[link] ${id}: ${e.message}`); }
  }

  // Did POR keep the PO / Job Number we sent? (It doesn't today.)
  try {
    const k = await readPoJob(id);
    console.log(`[po-job] ${id}: ${k.po || k.job ? `POR kept PO "${k.po}" / Job "${k.job}"` : `POR didn't keep them; the dashboard shows PO "${poJob.CustomerPurchaseOrder || ''}" / Job "${poJob.CustomerJobNumber || ''}" to type in`}`);
  } catch (e) { console.error(`[po-job] ${id}: ${e.message}`); }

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

// Called by routes/submit.js right after a request from the form is saved,
// when the employee picked the unit (Jason 12/6/2026). Never throws; a
// failure leaves a history note so the office uses the dashboard button.
async function autoOpen(srId, submitterName) {
  if (String(process.env.AUTO_OPEN_SERVICE_CALLS || 'on').toLowerCase() === 'off') return;
  try {
    const r = await openServiceCall(srId, `${s(submitterName) || 'Request form'} (automatic)`, { auto: true });
    if (r.ok) { console.log(`[auto-open] ${srId} -> ${r.id}`); return; }
    console.warn(`[auto-open] ${srId}: not opened: ${r.error}`);
    await sheets.appendStatusHistory({
      SR_ID: srId, Status: 'Received',
      Notes: `POR service call not opened automatically: ${r.error} Use "Open service call in POR" on the dashboard.`,
      Updated_By: 'System', Role: 'System', Timestamp: new Date().toISOString(),
      Customer_Notified: 'FALSE', Submitter_Notified: 'FALSE', SMS_Sent: 'FALSE', Email_Sent: 'FALSE',
    }).catch(() => {});
  } catch (e) {
    console.error(`[auto-open] ${srId}: ${e.message}`);
  }
}

module.exports = { openServiceCall, autoOpen };
