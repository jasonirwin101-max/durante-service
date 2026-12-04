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
  let r = await porJson('POST', '/workOrders', body);
  if (r.status === 400) {
    // "$Field: Exceed maximum length of N": trim that field and try once more.
    const m = /\$(\w+): Exceed maximum length of (\d+)/i.exec(JSON.stringify(r.data || ''));
    if (m && typeof body[m[1]] === 'string') {
      body[m[1]] = body[m[1]].slice(0, Number(m[2]));
      r = await porJson('POST', '/workOrders', body);
    }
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

  // Read it back so the log shows what POR kept.
  try {
    const g = await porJson('GET', `/workOrders/${encodeURIComponent(id)}`);
    const w = g.data || {};
    console.log(`[open-service-call] ${srId} -> ${id} by ${byName}: unit ${unit.key} (stock ${unit.stockId}) from ${unit.contract} | POR shows Type=${JSON.stringify(w.Type)} StockName=${JSON.stringify(w.StockName)} CustomerId=${JSON.stringify(w.CustomerId)} Status=${JSON.stringify(w.Status)}`);
  } catch (e) {
    console.log(`[open-service-call] ${srId} -> ${id} by ${byName} (read-back failed: ${e.message})`);
  }
  return { ok: true, id, unit: { key: unit.key, name: unit.name, contract: unit.contract } };
}

module.exports = { openServiceCall };
