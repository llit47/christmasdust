import { likelyPlayers, steadyPopulation } from './population.js';
import { createHistoryPoller, HISTORY_REFRESH_MS } from './player-history.js';
import { rankServers } from './ranking.js';
import { serverCard, element } from './render.js';
import { countryFilterState, filterServers } from './filters.js';
import { isFavorite, toggleServerFavorite } from './favorites.js';
import { readPreferences, restoredSort, withSavedChoice, writePreferences } from './preferences.js';
import { hiddenEntries, hideServer, readHidden, restoreServer, writeHidden } from './hidden.js';
import { createDeferredRender, lastUpdateLabel, setLocationSort, snapshotNotice } from './view-state.js';
const $ = id => document.getElementById(id);
// One queue: a render skipped while a card is focused runs as soon as focus leaves.
const renderWhenFree = createDeferredRender(document, [$('servers'), $('hidden-section')], render);
function onRatingChange() {
  if ($('sort').value === 'recommended') renderWhenFree();
}
let showFlat = false; let histories = {}; let historyWindow = null; let historyAt = 0;
let snapshot = null; let location = null; let favoriteIds = new Set(); let loading = false; let toastTimer;
let savedPreferences; let hiddenIds = new Set(); let choicesRestored = false; let lastSuccessAt = 0;
const OUTAGE_MS = 180000; const FIRST_HISTORY_WAIT_MS = 1500;
const FLAT_MAX_AGE_MS = 7200000;
try { const saved = JSON.parse(localStorage.getItem('christmasdust.favorites') || '[]'); if (Array.isArray(saved)) favoriteIds = new Set(saved.filter(v => typeof v === 'string').slice(0, 5000)); } catch { /* Storage is optional. */ }
try { savedPreferences = readPreferences(localStorage); hiddenIds = readHidden(localStorage); }
catch { savedPreferences = readPreferences({ getItem: () => null }); }
for (const id of ['search', 'confidence', 'sort']) $(id).value = id === 'sort' ? restoredSort(savedPreferences.sort, location) : savedPreferences[id];
const toggles = { slots: 'slots', 'hide-empty': 'hideEmpty', 'hide-bots': 'hideBots', favorites: 'favorites' };
for (const [id, key] of Object.entries(toggles)) $(id).checked = savedPreferences[key];
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3000); }
function saveControls() {
  const value = { search: $('search').value, country: choicesRestored ? $('country').value : savedPreferences.country,
    map: choicesRestored ? $('map').value : savedPreferences.map, confidence: $('confidence').value,
    sort: $('sort').value, slots: $('slots').checked, hideEmpty: $('hide-empty').checked, hideBots: $('hide-bots').checked, favorites: $('favorites').checked };
  try { writePreferences(localStorage, value); } catch { /* Storage is optional. */ }
}
function saveHiddenState() {
  try { if (!writeHidden(localStorage, hiddenIds)) toast('Hidden servers are saved for this session only.'); }
  catch { toast('Hidden servers are saved for this session only.'); }
}
function hide(server) {
  if (!hideServer(server, hiddenIds)) { toast('The hidden server list is full.'); return; }
  saveHiddenState(); render();
}
function renderHidden() {
  if (!snapshot) return;
  const entries = hiddenEntries(snapshot.servers, hiddenIds);
  $('hidden-summary').textContent = `Hidden servers (${entries.length})`;
  if (!$('hidden-section').open) { $('hidden-list').replaceChildren(); return; }
  $('hidden-list').replaceChildren(...entries.map(entry => {
    const row = element(document, 'div', undefined, 'hidden-row');
    const label = element(document, 'span', entry.server ? `${entry.server.name || entry.id} · ${entry.id}` : entry.id);
    const button = element(document, 'button', 'Restore', 'button'); button.type = 'button';
    button.setAttribute('aria-label', `Restore ${entry.server?.name || entry.id}`);
    button.addEventListener('click', () => {
      if (entry.server) restoreServer(entry.server, hiddenIds); else hiddenIds.delete(entry.id);
      saveHiddenState(); render();
    });
    row.append(label, button); return row;
  }));
}
function toggleFavorite(server, event) {
  toggleServerFavorite(server, favoriteIds);
  try { localStorage.setItem('christmasdust.favorites', JSON.stringify([...favoriteIds])); } catch { toast('Favorites are saved for this session only.'); }
  render();
  // Keyboard activation keeps its place after the cards are rebuilt.
  if (event?.detail === 0) document.querySelector(`[data-favorite="${server.id}"]`)?.focus();
}
async function rate(server, value) {
  try {
    const response = await fetch('/api/ratings', { method: value === null ? 'DELETE' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value === null ? { serverId: server.id } : { serverId: server.id, value }),
      signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(response.status === 429 ? 'Rating cooldown. Try again in a minute.' : 'Could not save your rating. Try again.');
    const result = await response.json();
    for (const row of snapshot.servers) {
      if (row.id === server.id || row.duplicateEndpoints?.includes(server.id)) row.ratings = result.ratings;
    }
    return result.ratings;
  } catch (error) { toast(error.message); return null; }
}
async function copy(command) {
  try { await navigator.clipboard.writeText(command); toast('Connect command copied.'); }
  catch { $('copy-value').value = command; $('copy-dialog').showModal(); $('copy-value').select(); }
}
function options(id, values, label) {
  const select = $(id); const chosen = select.value;
  select.replaceChildren(element(document, 'option', label)); select.firstChild.value = '';
  for (const [value, title] of values) { const option = element(document, 'option', title); option.value = value; select.append(option); }
  select.value = chosen;
}
function render() {
  if (!snapshot) return;
  // Charts may keep old history, but it must not keep hiding servers after refreshes stop.
  const current = Date.now() - historyAt < FLAT_MAX_AGE_MS;
  const steadyIds = new Set(snapshot.servers.filter(row => current && steadyPopulation(histories[row.id], row)).map(row => row.id));
  const filters = { search: $('search').value, country: $('country').value,
    map: $('map').value, confidence: $('confidence').value, slots: $('slots').checked,
    favorites: $('favorites').checked, hideEmpty: $('hide-empty').checked, hideBots: $('hide-bots').checked };
  const select = flat => filterServers(snapshot.servers, { ...filters, showFlat: flat }, favoriteIds, hiddenIds, steadyIds);
  const rows = select(showFlat);
  const flatCount = select(true).length - select(false).length;
  $('flat-note').hidden = flatCount === 0;
  $('flat-count').textContent = `${flatCount} ${flatCount === 1 ? 'server' : 'servers'} with a flat player count ${showFlat ? 'shown' : 'hidden'}.`;
  $('toggle-flat').textContent = showFlat ? 'Hide' : 'Show';
  const sorted = rankServers(rows, { countryCode: snapshot.visitor.countryCode, location, sort: $('sort').value, favoriteIds, steadyIds });
  const people = sorted.filter(r => r.status === 'online' && !r.stale).reduce((sum, r) => sum + likelyPlayers(r, steadyIds.has(r.id)), 0);
  $('count').textContent = `${sorted.length} servers · about ${people} players (bots excluded)`;
  const active = ['search', 'country', 'map', 'confidence'].filter(id => $(id).value).length + Object.keys(toggles).filter(id => $(id).checked).length;
  $('reset').hidden = active === 0;
  $('toggle-filters').textContent = active ? `Filters (${active})` : 'Filters';
  $('servers').replaceChildren(...sorted.map(row => serverCard(document, row, { location, favorite: isFavorite(row, favoriteIds), toggleFavorite, hide, copy, rate, history: histories[row.id], historyWindow, steady: steadyIds.has(row.id), onRatingChange })));
  if (!sorted.length) $('servers').append(element(document, 'p', snapshot.servers.length && snapshot.servers.every(row => row.stale === true) ? 'No recently verified servers are available yet.' : snapshot.servers.length ? 'No servers match these filters. Try a broader search.' : 'No winter servers in the snapshot yet. Discovery may be warming up, or the operator may need to configure discovery or curated servers.', 'empty'));
  renderHidden();
}
async function poll() {
  if (loading || document.hidden) return;
  loading = true;
  try {
    const response = await fetch('/api/servers', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Snapshot unavailable');
    const next = await response.json();
    if (!Array.isArray(next.servers) || !next.meta || !next.visitor) throw new Error('Invalid snapshot');
    if (next.meta.ratingsPartial && snapshot) {
      // Carry forward only ratings for servers still present in this snapshot.
      const previousRatings = new Map(snapshot.servers.map(row => [row.id, row.ratings]));
      for (const row of next.servers) {
        if (row.ratings === null) row.ratings = previousRatings.get(row.id) ?? null;
      }
    }
    // The first list waits briefly for history so totals and order do not jump after it appears.
    if (!snapshot) await Promise.race([firstHistory, new Promise(resolve => setTimeout(resolve, FIRST_HISTORY_WAIT_MS))]);
    snapshot = next; lastSuccessAt = Date.now();
    const countries = countryFilterState(snapshot.servers, snapshot.meta.serverGeoipConfigured);
    const choices = (id, values) => withSavedChoice(choicesRestored ? $(id).value : savedPreferences[id], values);
    const countryChoices = choices('country', countries.choices);
    options('country', countryChoices, countries.disabled ? 'Countries unavailable' : 'All countries');
    $('country').disabled = countryChoices.length === 0;
    $('country-status').textContent = countries.message;
    const maps = [...new Set(snapshot.servers.filter(s => s.stale !== true).map(s => s.map).filter(Boolean))].sort().map(s => [s, s]);
    options('map', choices('map', maps), 'All maps');
    if (!choicesRestored) {
      $('country').value = savedPreferences.country;
      $('map').value = savedPreferences.map;
      choicesRestored = true;
    }
    saveControls();
    $('status').textContent = snapshotNotice(snapshot.meta, snapshot.servers.length > 0);
    $('last-update').textContent = lastUpdateLabel(snapshot.meta.lastLiveAt);
    $('version').textContent = `v${snapshot.version}`;
    if (!location) $('location-status').textContent = snapshot.visitor.countryCode ? `Servers in ${snapshot.visitor.countryCode} are preferred. Use your location for approximate distance; coordinates stay in this browser.` : $('country').disabled ? 'Server locations are unavailable. Your coordinates stay in this browser if you choose Use my location.' : 'Choose a country to filter, or use your location for approximate distance. Coordinates stay in this browser.';
    renderWhenFree();
  } catch {
    // One failed request says nothing about the servers; expire them only in a real outage.
    if (snapshot && Date.now() - lastSuccessAt > OUTAGE_MS) { snapshot.servers = snapshot.servers.map(row => ({ ...row, stale: true })); renderWhenFree(); }
    $('status').textContent = snapshot ? 'Connection problem. Showing the last received list; retrying automatically.' : 'Could not load the server list. Retrying automatically.'; }
  finally { loading = false; }
}
$('filters').addEventListener('submit', event => event.preventDefault());
$('filters').addEventListener('input', () => { saveControls(); render(); });
$('toggle-flat').addEventListener('click', () => { showFlat = !showFlat; render(); });
$('reset').addEventListener('click', () => {
  for (const id of ['search', 'country', 'map', 'confidence']) $(id).value = '';
  for (const id of Object.keys(toggles)) $(id).checked = false;
  saveControls(); render();
});
$('toggle-filters').addEventListener('click', () => {
  const open = $('toggle-filters').getAttribute('aria-expanded') !== 'true';
  $('toggle-filters').setAttribute('aria-expanded', String(open)); $('filters').className = open ? 'filters open' : 'filters';
});
$('hidden-section').addEventListener('toggle', renderHidden);
$('sort').addEventListener('change', () => { if ($('sort').value === 'proximity' && !location) toast('Use my location to sort by distance.'); });
$('locate').addEventListener('click', () => {
  if (location) { location = null; setLocationSort($('sort'), false); saveControls(); $('locate').textContent = '◎ Use my location'; $('location-status').textContent = 'Precise location cleared from this page.'; render(); return; }
  if (!navigator.geolocation) { toast('Location is unavailable. Country filtering still works.'); return; }
  $('locate').disabled = true; $('location-status').textContent = 'Waiting for location permission…';
  navigator.geolocation.getCurrentPosition(position => {
    location = { latitude: position.coords.latitude, longitude: position.coords.longitude };
    setLocationSort($('sort'), true); saveControls();
    $('locate').disabled = false; $('locate').textContent = '× Clear my location';
    $('location-status').textContent = 'Approximate distances enabled. Your coordinates stay in this page and disappear when you close or reload it.'; render();
  }, () => { $('locate').disabled = false; $('location-status').textContent = 'Location was unavailable or declined. All server browsing and country filters still work.'; }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
});
const pollHistory = createHistoryPoller({ fetchHistory: fetch, isHidden: () => document.hidden,
  onHistory: (next, window) => { histories = next; historyWindow = window; historyAt = Date.now(); renderWhenFree(); } });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { void poll(); void pollHistory(); }
});
const firstHistory = pollHistory(); setInterval(pollHistory, HISTORY_REFRESH_MS);
void poll(); setInterval(poll, 30000);
