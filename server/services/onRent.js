// Customer equipment out on rent, for the service request form (12/4/2026).
//
// Same rule as the Repair Tracker's on-rent report: page POR /contracts, skip
// internal contracts (numbers starting Q/R/L/W/T) and repair/out-of-service
// accounts, and take every line item with Status "Out", plus units called off
// rent but not picked up yet (Jason 12/4/2026: a service call is sometimes
// needed to pick one up). Every line item status seen is logged. Kept in memory and
// refreshed every 15 minutes; the form only sees it after a staff PIN check
// (routes/submit.js).
const POR_BASE = 'https://api.pointofrental.com/v1/apikey';
const TIMEOUT = Number(process.env.POR_TIMEOUT_MS || 60 * 1000);
const REFRESH_MS = 15 * 60 * 1000;
const s = (v) => (v == null ? '' : String(v)).trim();
const isRepairCustomer = (name) => /repair|out of service|hard down|service dept|service call/i.test(name || '');

let index = { at: 0, units: [], customers: new Map() };
let loading = null;

function assetFromKey(key) {
  const k = s(key);
  const i = k.lastIndexOf('#');
  return i >= 0 ? s(k.slice(i + 1)) : k;
}

// "Out" = on rent. Called-off units are still at the site waiting for pickup;
// POR's exact wording varies, so anything like "called off" / "off rent"
// counts, but never returned / checked in.
function rentState(status) {
  const st = s(status);
  if (/^out$/i.test(st)) return 'out';
  if (/return|checked\s*in|^in$|closed|cancel/i.test(st)) return null;
  if (/call|off\s*-?\s*rent|pick\s*-?\s*up|pending/i.test(st)) return 'called-off';
  return null;
}

// Where the unit is: the contract's delivery / job site address (Jason
// 12/6/2026). POR puts addresses on the contract; a Delivery or Job Site type
// wins, else the first one. Address types seen are logged with each refresh.
const SITE_TYPE = /deliver|job|site|ship/i;
function siteAddress(c, typeCounts) {
  const list = Array.isArray(c.Addresses) ? c.Addresses : [];
  for (const a of list) { const t = s(a && a.Type) || '(none)'; typeCounts.set(t, (typeCounts.get(t) || 0) + 1); }
  const has = (a) => a && (s(a.Line1) || s(a.City));
  const a = list.find((x) => has(x) && SITE_TYPE.test(s(x.Type))) || list.find(has);
  if (!a) return '';
  const cityLine = [s(a.City), [s(a.Province), s(a.PostalCode)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [s(a.Line1), s(a.Line2), s(a.Line3), cityLine].filter(Boolean).join(', ');
}

async function load() {
  const units = [];
  const statusCounts = new Map();
  const addressTypes = new Map();
  for (let page = 1; page <= 500; page++) {
    const res = await fetch(`${POR_BASE}/contracts`, {
      headers: { 'X-API-Key': process.env.POR_API_KEY, 'x-paging': JSON.stringify({ page, pageSize: 100 }) },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!res.ok) throw new Error(`POR /contracts page ${page} HTTP ${res.status}`);
    const data = await res.json();
    const rows = Array.isArray(data) ? data : (data && (data.Data || data.data)) || [];
    for (const c of rows) {
      const no = s(c.Id || c.Name);
      if (['Q', 'R', 'L', 'W', 'T'].includes(no.charAt(0).toUpperCase())) continue;
      const customer = s(c.CustomerName);
      if (!customer || isRepairCustomer(customer)) continue;
      let site = null;
      for (const li of c.LineItems || []) {
        const st = s(li.Status) || '(none)';
        statusCounts.set(st, (statusCounts.get(st) || 0) + 1);
        const state = rentState(li.Status);
        if (!state) continue;
        const key = s(li.Identifiers && li.Identifiers.Key);
        if (!key && !li.StockId) continue;  // bulk items (cones, fuel) have no unit
        units.push({
          customer,
          contract: no,
          name: s(li.Name),
          key,
          asset: assetFromKey(key),
          dueBack: s(li.DueDateTime).slice(0, 10),
          state,
          status: s(li.Status),
          stockId: li.StockId == null ? '' : String(li.StockId),
          depotId: s(c.DepotId),
          site: site == null ? (site = siteAddress(c, addressTypes)) : site,
        });
      }
    }
    if (rows.length < 100) break;
  }
  const customers = new Map();
  for (const u of units) {
    if (!customers.has(u.customer)) customers.set(u.customer, []);
    customers.get(u.customer).push(u);
  }
  index = { at: Date.now(), units, customers };
  const called = units.filter((u) => u.state === 'called-off').length;
  console.log(`[on-rent] ${units.length - called} units out on rent + ${called} called off rent, across ${customers.size} customers | line item statuses: ${JSON.stringify(Object.fromEntries(statusCounts))} | contract address types: ${JSON.stringify(Object.fromEntries(addressTypes))}, units with a site address: ${units.filter((u) => u.site).length}`);
}

function refresh() {
  if (!loading) loading = load().catch((e) => { console.error('[on-rent] refresh failed:', e.message); }).finally(() => { loading = null; });
  return loading;
}
// First load waits; after that searches use the current list and a stale
// list is refreshed in the background.
async function ensure() {
  if (!index.at) { await refresh(); return; }
  if (Date.now() - index.at >= REFRESH_MS) refresh();
}

const STOP = new Set(['LLC', 'INC', 'CORP', 'CO', 'THE', 'OF', 'AND', 'LTD', 'GROUP', 'COMPANY']);
const words = (v) => s(v).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w));

// Customers whose name contains every word typed (in any order), best first.
async function search(query) {
  if (!process.env.POR_API_KEY) return { ok: false, error: 'POR not configured' };
  await ensure();
  if (!index.at) return { ok: false, error: "Couldn't load equipment from POR. Try again in a minute." };
  const q = words(query);
  if (!q.length || s(query).length < 3) return { ok: true, customers: [], asOf: new Date(index.at).toISOString() };
  const hits = [];
  for (const [name, list] of index.customers) {
    const w = words(name);
    if (q.every((t) => w.some((x) => x.startsWith(t)))) {
      const exact = w.join(' ') === q.join(' ');
      hits.push({ name, exact, units: list.slice().sort((a, b) => a.name.localeCompare(b.name)).slice(0, 60) });
    }
  }
  hits.sort((a, b) => (b.exact - a.exact) || (b.units.length - a.units.length));
  return {
    ok: true,
    asOf: new Date(index.at).toISOString(),
    customers: hits.slice(0, 5).map(({ name, units }) => ({
      name,
      units: units.map(({ name: n, asset, key, contract, dueBack, state, status, site }) => ({ name: n, asset, key, contract, dueBack, calledOff: state === 'called-off', status, site })),
    })),
  };
}

// The unit out on rent (or called off) that matches an asset number: the
// full key (140-15#0257, letters/digits compared) or, if only one matches,
// the number after the #.
async function findUnit(asset) {
  await ensure();
  const uk = (v) => s(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const want = uk(asset);
  if (!want) return { error: 'This request has no asset number.' };
  const exact = index.units.filter((u) => uk(u.key) === want);
  if (exact.length) return { unit: exact[0] };
  const tail = want.replace(/^A/, '').replace(/^0+/, '');
  const byTag = index.units.filter((u) => (u.asset || '').replace(/^0+/, '') === tail);
  if (byTag.length === 1) return { unit: byTag[0] };
  if (byTag.length > 1) return { error: `More than one unit on rent ends in #${s(asset)}. Put the full asset number on the request (e.g. 140-15#0257).` };
  return { error: `Unit ${s(asset)} isn't out on rent or called off rent in POR, so the service call can't be opened from here.` };
}

function start() {
  if (!process.env.POR_API_KEY) return;
  setTimeout(() => refresh(), 90 * 1000);
  setInterval(() => refresh(), REFRESH_MS);
}

module.exports = { search, start, findUnit, _test: { assetFromKey, words, rentState, setIndex: (units) => {
  const customers = new Map();
  for (const u of units) { if (!customers.has(u.customer)) customers.set(u.customer, []); customers.get(u.customer).push(u); }
  index = { at: Date.now(), units, customers };
} } };
