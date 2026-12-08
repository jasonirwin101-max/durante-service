// One-time, read-only look at service calls in POR (12/8/2026, Jason: the
// office makes service calls from the rental contract: Modify, right-click
// the unit, "Create Service Call"). POR's API has no "create service call
// from a contract line", so this shows how POR records one made that way
// next to one made by this app (POST /workOrders), to copy what links it.
//
// SERVICE_CALL_DUMP=r16990,r16968   (comma separated r-numbers)
// Logs [sc-dump] lines once at startup. Nothing is written to POR.
// Remove the variable afterwards.
const POR_BASE = 'https://api.pointofrental.com/v1/apikey';
const s = (v) => (v == null ? '' : String(v)).trim();
const clip = (v, n = 1800) => { const t = JSON.stringify(v); return t && t.length > n ? `${t.slice(0, n)}…` : t; };

async function get(path) {
  const res = await fetch(`${POR_BASE}${path}`, {
    headers: { 'X-API-Key': process.env.POR_API_KEY, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(60 * 1000),
  });
  const text = await res.text().catch(() => '');
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { status: res.status, data: Array.isArray(data) ? data[0] : data };
}

async function dumpOne(id) {
  const log = (...a) => console.log('[sc-dump]', id, ...a);
  const w = await get(`/workOrders/${encodeURIComponent(id)}`);
  if (w.status >= 300 || !w.data) log(`work order: HTTP ${w.status}`);
  else {
    const { Parts, LaborTracking, ...rest } = w.data;
    log(`work order: ${clip(rest)}`);
  }
  const c = await get(`/contracts/${encodeURIComponent(id)}`);
  if (c.status >= 300 || !c.data) { log(`contract: HTTP ${c.status}`); return; }
  const d = c.data;
  log(`contract: ${clip({
    Id: d.Id, Status: d.Status, ContractStatus: d.ContractStatus, CustomerId: d.CustomerId, CustomerName: d.CustomerName,
    PONumber: d.PONumber, ContractInformation: d.ContractInformation, DepotId: d.DepotId, IsDelivery: d.IsDelivery, IsPickup: d.IsPickup,
    StartDateTime: d.StartDateTime, AdditionalFields: d.AdditionalFields, Identifiers: d.Identifiers,
    Notes: d.Notes, Workflows: d.Workflows,
  })}`);
  for (const li of d.LineItems || []) {
    log(`  line: ${clip({ Id: li.Id, Name: li.Name, Status: li.Status, Classification: li.Classification, Key: li.Identifiers && li.Identifiers.Key, StockId: li.StockId, Comments: li.Comments, AdditionalFields: li.AdditionalFields, Workflows: li.Workflows }, 700)}`);
  }
  log(`contacts: ${clip((d.Contacts || []).map((x) => ({ Type: x.Type, Name: x.Contact && x.Contact.Name })), 400)}`);
}

function start() {
  const ids = s(process.env.SERVICE_CALL_DUMP).split(/[,\s]+/).filter(Boolean).slice(0, 6);
  if (!ids.length || !process.env.POR_API_KEY) return;
  setTimeout(async () => {
    for (const id of ids) {
      try { await dumpOne(id); } catch (e) { console.log('[sc-dump]', id, `failed: ${e.message}`); }
    }
    console.log('[sc-dump] done. Remove SERVICE_CALL_DUMP in Railway.');
  }, 15 * 1000);
}

module.exports = { start };
