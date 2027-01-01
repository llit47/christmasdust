import { cleanText } from './server.js';

export const normalizedName = value => cleanText(value).normalize('NFKC').toLowerCase()
  .replace(/\p{Cf}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const latency = row => Number.isFinite(row.backendQueryMs) && row.backendQueryMs >= 0 ? row.backendQueryMs : Infinity;
const joinable = row => !row.password && row.players < row.maxPlayers;
const compare = (a, b) => Number(joinable(b)) - Number(joinable(a)) ||
  (a.misses ?? 0) - (b.misses ?? 0) || latency(a) - latency(b) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// A visibility filter only: preserve the endpoint records for monitoring and persistence.
export function filterSameNameMirrors(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.stale || row.status !== 'online' || row.curated || row.classification?.confidence === 'curated') continue;
    // Live updates and snapshot restoration already compute these map signals.
    if (row.classification?.signals?.some(signal => signal.field === 'map' && signal.points > 0 &&
      ['known-strong-map', 'explicit'].includes(signal.kind))) continue;
    const name = normalizedName(row.name);
    if (!name) continue;
    const group = groups.get(name) ?? { ips: new Set(), members: [] };
    group.ips.add(row.ip); group.members.push(row); groups.set(name, group);
  }
  const suppressed = new Set();
  for (const { ips, members } of groups.values()) {
    if (ips.size < 5) continue;
    // All members are fresh and responding. Keep a playable endpoint when possible.
    const representative = members.reduce((best, row) => compare(row, best) < 0 ? row : best);
    for (const row of members) if (row.id !== representative.id) suppressed.add(row.id);
  }
  return rows.filter(row => !suppressed.has(row.id));
}
