// POR users (techs) by id and name (12/4/2026).
//
// POR's API has no user list, but every contract carries the assigned user as
// AdditionalFields.AssignedToId + AssignedToName (e.g. 143 / Braulio Jiminez).
// services/porServiceCalls.js hands every contract it reads to learnContract(),
// so this fills in within one import run (every 10 minutes) after a restart.
// Names are matched to the Techs tab ignoring case, accents, spaces and dots.
const s = (v) => (v == null ? '' : String(v)).trim();
const norm = (n) => s(n).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');

const byId = new Map();
const byName = new Map();

function learnContract(c) {
  const af = (c && c.AdditionalFields) || {};
  const id = s(af.AssignedToId);
  const name = s(af.AssignedToName);
  if (!id || id === '0' || !name) return;
  byId.set(id, name);
  byName.set(norm(name), id);
}

module.exports = {
  learnContract,
  norm,
  idForName: (name) => byName.get(norm(name)) || null,
  nameForId: (id) => byId.get(s(id)) || null,
  count: () => byId.size,
};
