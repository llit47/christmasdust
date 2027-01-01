import { parseAddress } from '../utils/address.js';
import { metadata, cleanText } from '../domain/server.js';
// Restrict upstream filter operands to simple ASCII words/map IDs. They are
// configuration-derived, never taken from a public request or server response.
export function targetedTerms(rules, limit = 12) {
  const terms = [...new Set([...(rules.strong || []), ...(rules.related || [])]
    .map(term => term.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim())
    .filter(term => /^[a-z0-9]{4,32}$/.test(term)))];
  return terms.filter((term, index) => !terms.slice(0, index).some(previous => term.startsWith(previous))).slice(0, limit);
}
// Measured 2027-01-01: four requests at a time made Steam answer with silent empty lists
// (7 of 8 regions, some maps); one at a time with this pause returned every list.
export const STEAM_PAUSE_MS = 1500;
const MAX_CONSECUTIVE_FAILURES = 4;
// Public Steam Web API. Fixed origin; neither callers nor server metadata choose URLs.
export function steamDiscovery(config, rules, fetcher = fetch, log = console, pauseMs = 0) {
  let regionCursor = 0; let mapCursor = 0; let nameCursor = 0; let winterCursor = 0;
  let outageReported = false;
  return async () => {
    if (config.discoveryMode === 'seeds' || !config.steamKey) return { servers: [], disabled: true, partial: false, successfulRequests: 0 };
    const catalog = [...(rules.maps?.strong || []), ...(rules.maps?.probable || [])]
      .filter(map => /^[a-z0-9_]{3,32}$/.test(map));
    // Advance even after partial failures so unavailable maps cannot starve later entries.
    const maps = Array.from({ length: Math.min(20, catalog.length) }, (_, index) =>
      catalog[(mapCursor + index) % catalog.length]);
    mapCursor = catalog.length ? (mapCursor + maps.length) % catalog.length : 0;
    // One of the existing five name slots probes weak winter identity. "snow"
    // also matches "snowy". Skip "holiday" (not winter-specific), "ice" (e.g.
    // service/voice) and "frozen" (generic mod branding): too noisy for this budget.
    const winterTerms = ['winter', 'snow'].filter(term => rules.weak?.includes(term));
    const names = targetedTerms(rules);
    const selectedNames = Array.from({ length: Math.min(winterTerms.length ? 4 : 5, names.length) },
      (_, index) => names[(nameCursor + index) % names.length]);
    nameCursor = names.length ? (nameCursor + selectedNames.length) % names.length : 0;
    if (winterTerms.length) selectedNames.push(winterTerms[winterCursor++ % winterTerms.length]);
    winterCursor %= Math.max(1, winterTerms.length);
    // Most useful first. All eight regions together (40,000 rows) held no seasonal
    // server that names and maps had missed, so one rotating region is enough.
    const region = regionCursor; regionCursor = (regionCursor + 1) % 8;
    const requests = [
      ...[...new Set(selectedNames)].map(term => ({ filter: `\\appid\\10\\gamedir\\cstrike\\name_match\\*${term}*`, source: `name:${term}` })),
      ...maps.map(map => ({ filter: `\\appid\\10\\gamedir\\cstrike\\map\\${map}`, source: `map:${map}` })),
      { filter: `\\appid\\10\\gamedir\\cstrike\\region\\${region}`, source: 'regional' }
    ];
    const failures = new Set();
    const ask = async ({ filter, source }) => {
      const url = new URL('https://api.steampowered.com/IGameServersService/GetServerList/v1/');
      url.search = new URLSearchParams({ key: config.steamKey, filter, limit: String(config.discoveryLimit) });
      const signal = AbortSignal.timeout(config.discoveryTimeout);
      const response = await fetcher(url, { signal, redirect: 'error' });
      if (!response.ok) {
        if (Number.isInteger(response.status) && response.status >= 100 && response.status <= 599)
          failures.add(`HTTP ${response.status}`);
        throw new Error('Steam request failed');
      }
      // Bound the decoded body, including responses without Content-Length.
      const chunks = []; let bytes = 0;
      for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > 16000000) throw new Error('Steam response too large');
        chunks.push(Buffer.from(chunk));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.response;
      // Steam omits "servers" when nothing matches. That is normal for one map or
      // word, but a whole region is never empty.
      const noMatch = source !== 'regional' && body && typeof body === 'object' && !Array.isArray(body) && body.servers === undefined;
      const rows = noMatch ? [] : body?.servers;
      if (!Array.isArray(rows)) throw new Error('Invalid Steam response');
      const servers = [];
      for (const raw of rows.slice(0, config.discoveryLimit)) {
        if (Number(raw.appid) !== 10 || (raw.gamedir && raw.gamedir !== 'cstrike')) continue;
        try {
          servers.push({ ...metadata(raw), ...parseAddress(raw.addr), discoverySources: [source],
            ...(typeof raw.gametype === 'string' ? { tags: cleanText(raw.gametype) } : {}),
            ...(typeof raw.description === 'string' ? { description: cleanText(raw.description) } : {}) });
        } catch { /* reject non-public/invalid endpoints */ }
      }
      return { servers, truncated: rows.length >= config.discoveryLimit };
    };
    const results = []; let consecutive = 0;
    for (const request of requests) {
      // During an outage stop early; unasked requests count as failed.
      if (consecutive >= MAX_CONSECUTIVE_FAILURES) { results.push({ status: 'rejected' }); continue; }
      // An unreferenced pause never keeps a stopping process alive.
      if (results.length && pauseMs) await new Promise(resolve => setTimeout(resolve, pauseMs).unref());
      try { results.push({ status: 'fulfilled', value: await ask(request) }); consecutive = 0; }
      catch (reason) { results.push({ status: 'rejected', reason }); consecutive++; }
    }
    const good = results.filter(r => r.status === 'fulfilled').map(r => r.value);
    // Never log upstream errors verbatim: fetch errors can contain the keyed URL.
    if (results.some(r => r.status === 'rejected' && ['TimeoutError', 'AbortError'].includes(r.reason?.name)))
      failures.add('timeout');
    if (good.length !== results.length && !outageReported) {
      log.warn(`Steam discovery: ${results.length - good.length}/${results.length} requests failed (${[...failures].join(', ') || 'request error'})`);
    }
    outageReported = good.length !== results.length;
    const merged = new Map();
    for (const row of good.flatMap(result => result.servers)) {
      const previous = merged.get(row.id);
      merged.set(row.id, { ...previous, ...row,
        discoverySources: [...new Set([...(previous?.discoverySources || []), ...row.discoverySources])] });
    }
    return { servers: [...merged.values()], partial: good.length !== results.length || good.some(r => r.truncated), successfulRequests: good.length, disabled: false };
  };
}
