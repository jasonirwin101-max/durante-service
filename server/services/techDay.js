// Field tech activity for one day (12/8/2026, Jason: John Durante wants a
// morning email of what every tech worked on). The Repair Tracker builds and
// sends that email; it asks this app for the field side:
//   GET /api/reports/tech-day?date=YYYY-MM-DD   (Eastern day)
//   header X-App-Key = TECH_REPORT_KEY, or the PEOPLE_APP_KEY both apps share
//
// Everything comes from the StatusHistory tab. Time on a job follows the same
// clock as the dashboard (routes/serviceRequests.js computeClockUpdates):
// Dispatched / On Site / Work Started start it, Left Site / Service Paused
// pause it, Pending Approval / Complete stop it (canceled ones stop it too
// here). The clock time inside that Eastern day is counted. Each job also
// carries its clock segments (start and end) and that day's notes (12/9/2026). A clock still
// running at the end of the tech's day is cut at their last activity that day
// and marked, so a forgotten clock doesn't add the whole night.
const crypto = require('crypto');
const sheets = require('./sheets');

const s = (v) => (v == null ? '' : String(v)).trim();
const START = new Set(['Dispatched', 'On Site', 'Work Started']);
const PAUSE = new Set(['Left Site - Will Schedule Return', 'Service Paused']);
const STOP = new Set(['Pending Approval', 'Complete']);
const END = new Set(['Cancelled', 'Service Canceled', 'Cannot Repair', 'Resolved via the Phone']);
const DONE = new Set(['Pending Approval', 'Complete', 'Resolved via the Phone']);
const ROBOTS = /^(system|por|por sync)$/i;

// Midnight Eastern for a YYYY-MM-DD, as a UTC time in ms.
function etMidnight(date) {
  const [y, m, d] = date.split('-').map(Number);
  let guess = Date.UTC(y, m - 1, d, 5);
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date(guess)).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, p.hour === '24' ? 0 : +p.hour, +p.minute);
    guess -= asUtc - Date.UTC(y, m - 1, d);
  }
  return guess;
}
function dayBounds(date) {
  const start = etMidnight(date);
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return { start, end: etMidnight(next) };
}

async function fieldDay(date) {
  const { start, end } = dayBounds(date);
  const rows = await sheets.getRows('StatusHistory');
  const bySr = new Map();
  for (const r of rows.slice(1)) {
    const at = Date.parse(r[5] || '');
    if (!r[0] || !Number.isFinite(at)) continue;
    if (!bySr.has(r[0])) bySr.set(r[0], []);
    bySr.get(r[0]).push({ status: s(r[1]), by: s(r[3]), role: s(r[4]), at, notes: s(r[2]) });
  }
  // Only requests with something on or before that day that could reach it.
  const touched = [...bySr.entries()].filter(([, ev]) => ev.some((e) => e.at >= start - 30 * 864e5 && e.at < end));
  if (!touched.length) return { date, techs: [] };

  const info = new Map();
  for (const sr of [...(await sheets.getAllServiceRequests()), ...(await sheets.getAllCompletedRequests())]) info.set(sr.SR_ID, sr);

  const techs = new Map();
  const tech = (name) => {
    const k = name.toLowerCase();
    if (!techs.has(k)) techs.set(k, { name, first: null, last: null, jobs: new Map() });
    return techs.get(k);
  };
  const job = (t, srId) => {
    if (!t.jobs.has(srId)) {
      const sr = info.get(srId) || {};
      t.jobs.set(srId, {
        id: srId, por: s(sr.POR_Work_Order), customer: s(sr.Company_Name),
        equipment: s(sr.Equipment_Description), asset: s(sr.Asset_Number),
        seconds: 0, completed: false, statuses: [], lastStatus: '', open: false, carried: false, segments: [],
      });
    }
    return t.jobs.get(srId);
  };
  const touch = (t, at) => {
    if (at < start || at >= end) return;
    if (t.first == null || at < t.first) t.first = at;
    if (t.last == null || at > t.last) t.last = at;
  };
  // Whose job is it: the tech who made the change, else the assigned tech.
  const whoFor = (e, srId) => {
    if (e.role === 'Tech' && e.by && !ROBOTS.test(e.by)) return e.by;
    const a = s((info.get(srId) || {}).Assigned_Tech);
    return a && !/unassigned/i.test(a) ? a : '';
  };

  // A clock left running from an earlier day isn't counted at all (it would
  // overlap the tech's real jobs); the job is flagged instead (12/9/2026).
  const fromFor = (run) => (run.from >= start ? run.from : null);

  const openSegs = [];
  const dayStatuses = new Map(); // srId -> that day's status changes
  for (const [srId, ev] of touched) {
    ev.sort((a, b) => a.at - b.at);
    let run = null; // { from, who }
    for (const e of ev) {
      const inDay = e.at >= start && e.at < end;
      if (inDay) {
        if (!dayStatuses.has(srId)) dayStatuses.set(srId, []);
        dayStatuses.get(srId).push({ at: new Date(e.at).toISOString(), status: e.status, by: e.by, role: e.role, notes: e.notes });
        // A tech's own change counts as working on it; the office finishing it
        // (Pending Approval, Complete) counts for the assigned tech.
        const who = whoFor(e, srId);
        if (who && (e.role === 'Tech' || DONE.has(e.status))) {
          const t = tech(who);
          if (e.role === 'Tech') touch(t, e.at);
          const j = job(t, srId);
          if (DONE.has(e.status)) j.completed = true;
        }
      }
      const closes = PAUSE.has(e.status) || STOP.has(e.status) || END.has(e.status);
      if (run && closes) {
        const from = fromFor(run);
        const to = Math.min(e.at, end);
        if (from != null && to > from) {
          const t = tech(run.who);
          const jj = job(t, srId);
          jj.seconds += (to - from) / 1000;
          jj.segments.push({ from: new Date(from).toISOString(), to: new Date(to).toISOString(), open: false, carried: run.from < start });
          if (run.from < start) jj.carried = true;
          if (run.own && run.from >= start) touch(t, run.from);
          if (e.role === 'Tech' && e.at < end) touch(t, e.at);
        } else if (run.from < start && e.at >= start) {
          // Left running overnight and closed before the tech did anything that day.
          const tk = techs.get(run.who.toLowerCase());
          if (tk && tk.jobs.has(srId)) tk.jobs.get(srId).carried = true;
        }
        run = null;
      } else if (!run && START.has(e.status)) {
        const who2 = whoFor(e, srId);
        if (who2) run = { from: e.at, who: who2, own: e.role === 'Tech' };
      }
    }
    if (run && run.from < end) openSegs.push({ srId, run });
  }
  // Clocks still running: count up to the tech's last activity that day.
  for (const { srId, run } of openSegs) {
    const known = techs.get(run.who.toLowerCase());
    // Left running from an earlier day and nothing from that tech today: skip.
    if (run.from < start && !(known && known.last != null)) continue;
    const from = fromFor(run);
    if (from == null) continue;
    const t = tech(run.who);
    const until = Math.min(end, Math.max(t.last || 0, from));
    const j = job(t, srId);
    j.seconds += Math.max(0, (until - from) / 1000);
    j.segments.push({ from: new Date(from).toISOString(), to: new Date(until).toISOString(), open: true, carried: run.from < start });
    j.open = true;
    if (run.from < start) j.carried = true;
    if (run.own && run.from >= start) touch(t, run.from);
  }

  const out = [...techs.values()]
    .map((t) => ({
      name: t.name,
      first: t.first ? new Date(t.first).toISOString() : null,
      last: t.last ? new Date(t.last).toISOString() : null,
      jobs: [...t.jobs.values()].map((j) => {
        const all = dayStatuses.get(j.id) || [];
        const st = all.map(({ at, status, by }) => ({ at, status, by }));
        // Notes typed that day (tech or office), for the time sheet (12/9/2026).
        // The rating link's token rides in the history note; it isn't for people.
        const tidy = (t) => s(t).replace(/\s*\|?\s*RATING_TOKEN:\s*[A-Za-z0-9]+/g, '').trim();
        const notes = all.filter((x) => tidy(x.notes) && x.role !== 'System' && !ROBOTS.test(x.by))
          .map((x) => ({ at: x.at, by: x.by, text: tidy(x.notes).slice(0, 600) }));
        return { ...j, seconds: Math.round(j.seconds), statuses: st, notes, lastStatus: st.length ? st[st.length - 1].status : s((info.get(j.id) || {}).Current_Status) };
      }),
    }))
    .filter((t) => t.jobs.length);
  return { date, techs: out };
}

function keyOk(given) {
  const want = s(process.env.TECH_REPORT_KEY) || s(process.env.PEOPLE_APP_KEY);
  const a = Buffer.from(s(given));
  const b = Buffer.from(want);
  return !!want && a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Express handler for GET /api/reports/tech-day
async function handler(req, res) {
  if (!keyOk(req.get('X-App-Key'))) return res.status(401).json({ error: 'not allowed' });
  const date = s(req.query.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'date=YYYY-MM-DD' });
  try {
    const r = await fieldDay(date);
    console.log(`[tech-day] ${date}: ${r.techs.length} field techs, ${r.techs.reduce((n, t) => n + t.jobs.length, 0)} jobs`);
    res.json(r);
  } catch (e) {
    console.error(`[tech-day] ${date}: ${e.message}`);
    res.status(500).json({ error: 'could not read the service requests' });
  }
}

module.exports = { fieldDay, handler, dayBounds };
