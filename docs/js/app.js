import { loadZones, loadStations, zonesAtPoint, zoneGeometry, activeAlerts, latestObs, loadForecast, pointGrid, loadTideStations, tidePredictions } from './api.js';
import { splitPeriods, ugcExpiry, reflow, preambleParts } from './nws-text.js';
import { nm, nearest, gridRows, nextHours, HOUR } from './hourly.js';
import { magnetic, pill, swap } from './motion.js';

// Map view used on first visit, before any spot has been picked: the SC and GA coast.
const DEFAULT_VIEW = { lat: 32.3, lon: -80.2, zoom: 7 };
// A product older than this is flagged "older than usual" even before it expires.
const OLD_HOURS = 12;
// Observations older than this are flagged as old.
const OBS_OLD_HOURS = 2;
const CACHE_MAX = 15;
// Hours shown in the hour-by-hour table.
const HOURS = 48;
// Tide stations farther than this from the point are not used: their tides would not describe the water there.
const TIDE_MAX_NM = 30;

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};

let zones = [];
let byId = new Map();
let current = null;
let findMap = null;
let navSelect = () => {};
/** The point the hour-by-hour panel and tides describe: the spot picked on the map or by location, else the zone's center. */
let spot = null;

// ---------- formatting ----------

function fmtTime(iso, tz) {
  const opts = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' };
  try { return new Intl.DateTimeFormat('en-US', { ...opts, timeZone: tz || undefined }).format(new Date(iso)); }
  catch { return new Date(iso).toLocaleString(); }
}

function ago(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60} min ago` : `${Math.floor(h / 24)} days ago`;
}

/** Bold wind, gust and sea figures for scanning. The words themselves are unchanged. */
const emphasize = (text) => esc(text).replace(/\b(\d+(?: to \d+)? (?:kt|knots|ft|feet|foot))\b/g, '<b>$1</b>');

// ---------- favorites and offline copies ----------

const favs = () => store.get('mw.favs', []);
function cachePut(data) {
  const c = store.get('mw.cache', {});
  c[data.zone] = data;
  const keep = new Set([...favs(), ...Object.values(c).sort((a, b) => b.fetchedAt - a.fetchedAt).slice(0, CACHE_MAX).map((x) => x.zone)]);
  store.set('mw.cache', Object.fromEntries(Object.entries(c).filter(([k]) => keep.has(k))));
}
const cacheGet = (id) => store.get('mw.cache', {})[id] || null;

function toggleFav(id) {
  const f = favs();
  store.set('mw.favs', f.includes(id) ? f.filter((x) => x !== id) : [...f, id]);
  renderSaved();
  renderSaveBtn();
}

// ---------- freshness ----------

/**
 * Status of a forecast: current, old, expired, or future-dated (inconsistent).
 * @returns {{cls: string, label: string, detail: string}}
 */
function freshness(data, tz) {
  const now = Date.now();
  const issued = data.kind === 'product' ? data.product.issued : data.updated;
  const age = now - new Date(issued).getTime();
  const exp = data.kind === 'product' ? ugcExpiry(data.seg.expires, issued) : null;
  if (age < -10 * 60000) return { cls: 'warn', label: 'Check time', detail: 'The issue time reported by NWS is in the future. Check the official source.' };
  if (exp && now > exp.getTime()) return { cls: 'bad', label: 'Expired', detail: `NWS set this forecast to expire ${fmtTime(exp, tz)}. No newer one was found.` };
  if (age > OLD_HOURS * 3600000) return { cls: 'warn', label: 'Older than usual', detail: `Issued ${ago(age)}. Marine forecasts are usually updated several times a day.` };
  return { cls: 'ok', label: 'Current', detail: exp ? `Expires ${fmtTime(exp, tz)} (NWS expiration time; a newer forecast is normally out before then).` : '' };
}

// ---------- search ----------

function search(q) {
  const s = q.trim().toUpperCase().replace(/\s+/g, ' ');
  if (s.length < 2) return [];
  const words = s.split(' ');
  const scored = [];
  for (const z of zones) {
    const hay = `${z.id} ${z.name} ${z.office} ${z.products.map((p) => `${p.h} ${p.t}`).join(' ')}`.toUpperCase();
    if (!words.every((w) => hay.includes(w))) continue;
    const score = z.id === s ? 0 : z.id.startsWith(s) ? 1 : z.products.some((p) => p.h === s) ? 2 : z.name.toUpperCase().startsWith(s) ? 3 : 4;
    scored.push([score, z]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].id.localeCompare(b[1].id)).slice(0, 40).map((x) => x[1]);
}

function zoneItem(z, extra = '', at = '') {
  return `<li><a class="item" href="#${z.id}${at}"><span class="code">${esc(z.id)}</span>
    <span class="item-main"><span class="item-name">${esc(z.name)}</span>
    <span class="item-sub">${esc(z.type)} · office ${esc(z.office)}${z.products[0] ? ` · ${esc(z.products[0].h)}` : ''}${extra}</span></span></a></li>`;
}

function initSearch() {
  const input = $('#q');
  const out = $('#results');
  const run = () => {
    const r = search(input.value);
    out.hidden = !input.value.trim();
    out.innerHTML = r.length ? r.map((z) => zoneItem(z)).join('') : '<li class="empty">No zone matches. Try a place name on the coast, a zone code like AMZ362, or a header like FZUS52 KCHS.</li>';
  };
  input.addEventListener('input', run);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const first = out.querySelector('a'); if (first) location.hash = first.getAttribute('href'); }
  });
  out.addEventListener('click', () => { input.value = ''; out.hidden = true; });
}

// ---------- map and point lookup ----------

const tileUrl = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const tileOpts = { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' };

function initFindMap() {
  if (!window.L) { $('#map').innerHTML = '<p class="empty">Map could not load. Search and location still work.</p>'; return; }
  const v = store.get('mw.view', DEFAULT_VIEW);
  findMap = L.map('map', { zoomControl: true, attributionControl: true }).setView([v.lat, v.lon], v.zoom);
  L.tileLayer(tileUrl, tileOpts).addTo(findMap);
  findMap.on('click', (e) => pickPoint(e.latlng.lat, e.latlng.lng));
  findMap.on('moveend', () => {
    const c = findMap.getCenter();
    store.set('mw.view', { lat: c.lat, lon: c.lng, zoom: findMap.getZoom() });
  });
}

let pin = null;
function setPin(lat, lon) {
  if (!findMap) return;
  pin?.remove();
  pin = L.circleMarker([lat, lon], { radius: 9, weight: 3, className: 'pin' }).addTo(findMap);
}

/** Zones whose bounding box is near a point, closest label point first. Used only when no zone contains the point. */
function nearbyZones(lat, lon) {
  const pad = 0.2;
  const near = zones.filter((z) => z.bbox && lon >= z.bbox[0] - pad && lon <= z.bbox[2] + pad && lat >= z.bbox[1] - pad && lat <= z.bbox[3] + pad);
  return near.map((z) => [nm(lat, lon, z.pt[0], z.pt[1]), z]).sort((a, b) => a[0] - b[0]).slice(0, 5).map((x) => x[1]);
}

async function pickPoint(lat, lon) {
  const status = $('#find-status');
  const list = $('#nearby');
  setPin(lat, lon);
  list.hidden = true;
  status.className = 'status busy';
  status.textContent = `Finding the marine zone at ${lat.toFixed(3)}, ${lon.toFixed(3)}...`;
  let ids;
  try { ids = await zonesAtPoint(lat, lon); }
  catch (err) { status.className = 'status error'; status.textContent = `Zone lookup failed: ${err.message} You can still search by name or code.`; return; }
  const found = ids.map((id) => byId.get(id)).filter(Boolean);
  // The point rides along in the address (#AMZ362@32.400,-80.300) so the hourly panel and a shared link describe this spot.
  if (found.length === 1) { status.textContent = ''; status.className = 'status'; location.hash = `${found[0].id}@${lat.toFixed(3)},${lon.toFixed(3)}`; return; }
  const options = found.length ? found : nearbyZones(lat, lon);
  status.className = 'status';
  status.textContent = found.length ? 'This spot is in more than one marine zone. Pick one:'
    : options.length ? 'That spot is not inside a marine forecast zone (it may be land or a harbor edge). Zones nearby:'
      : 'No marine forecast zone covers that spot. Try tapping open water closer to the coast or a lake.';
  // Several zones contain the spot: keep the spot. None does (land, harbor edge): each zone uses its own center.
  list.innerHTML = options.map((z) => zoneItem(z, '', found.length ? `@${lat.toFixed(3)},${lon.toFixed(3)}` : '')).join('');
  list.hidden = !options.length;
}

function initLocate() {
  const btn = $('#locate');
  btn.addEventListener('click', () => {
    const status = $('#find-status');
    if (!navigator.geolocation) { status.className = 'status error'; status.textContent = 'This browser cannot share its location.'; return; }
    status.className = 'status busy';
    status.textContent = 'Getting your location...';
    navigator.geolocation.getCurrentPosition(
      (p) => { findMap?.setView([p.coords.latitude, p.coords.longitude], Math.max(findMap.getZoom(), 9)); pickPoint(p.coords.latitude, p.coords.longitude); },
      (e) => { status.className = 'status error'; status.textContent = e.code === 1 ? 'Location permission was denied. Tap the map or search instead.' : 'Could not get your location. Tap the map or search instead.'; },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 120000 },
    );
  });
}

// ---------- zone view ----------

const views = ['find', 'saved', 'zone'];
function showView(name) {
  views.forEach((v) => { $(`#view-${v}`).hidden = v !== name; });
  navSelect(name === 'zone' ? null : name);
  if (name === 'find') requestAnimationFrame(() => findMap?.invalidateSize());
}

function renderSaveBtn() {
  if (!current) return;
  const on = favs().includes(current.id);
  const b = $('#save');
  b.setAttribute('aria-pressed', String(on));
  b.querySelector('span').textContent = on ? 'Saved' : 'Save';
}

async function openZone(z, at) {
  current = z;
  spot = at || { lat: z.pt[0], lon: z.pt[1], center: true };
  showView('zone');
  window.scrollTo(0, 0);
  document.title = `${z.id} marine forecast`;
  $('#zone-code').textContent = z.id;
  $('#zone-type').textContent = z.type === 'offshore' ? 'Offshore' : 'Coastal / nearshore';
  $('#zone-name').textContent = z.name;
  $('#zone-meta').textContent = `Issuing office ${z.office}${z.tz ? ` · Times shown in ${z.tz.replace('_', ' ')}` : ''}`;
  renderSaveBtn();
  renderSources(z, null);
  resetBoundary();
  loadZoneForecast(z);
  loadPoint(z, spot);
  loadObs(z);
}

async function loadZoneForecast(z) {
  const box = $('#fc');
  swap(box, 'loading');
  const [fc, al] = await Promise.allSettled([loadForecast(z), activeAlerts(z.id)]);
  if (current !== z) return;
  let html;
  if (fc.status === 'fulfilled') {
    cachePut(fc.value);
    html = forecastHtml(z, fc.value, null);
    renderSources(z, fc.value);
  } else {
    const cached = cacheGet(z.id);
    html = cached ? forecastHtml(z, cached, fc.reason) : errorHtml(fc.reason);
    if (cached) renderSources(z, cached);
  }
  $('#fc-content').innerHTML = alertsHtml(al, z.tz) + html;
  const p = $('#fc-content .pill');
  if (p) pill(p, (v) => { $('#fc-plain').hidden = v !== 'plain'; $('#fc-raw').hidden = v !== 'raw'; });
  $('#fc-retry')?.addEventListener('click', () => loadZoneForecast(z));
  swap(box, 'ready');
  renderSaved();
}

function errorHtml(err) {
  const msg = err?.missing
    ? 'No current NWS text forecast lists this zone. NWS may not be issuing a routine forecast for it right now (some bar and seasonal zones). Use the official links below.'
    : `${esc(err?.message || 'Unknown error')} Nothing is shown rather than an old or guessed forecast.`;
  return `<div class="state error"><span class="badge bad">Unavailable</span><p>Could not load the forecast. ${msg}</p>
    <button id="fc-retry" class="btn" type="button" data-magnetic><span>Try again</span></button></div>`;
}

function alertsHtml(res, tz) {
  if (res.status === 'rejected') return `<div class="alerts"><p class="state warn">Could not check active alerts (${esc(res.reason.message)}). Do not assume there are none; check the official source.</p></div>`;
  const list = res.value.filter((a) => a.status !== 'Test');
  if (!list.length) return '<div class="alerts"><p class="fine">No active NWS alerts for this zone right now.</p></div>';
  return `<div class="alerts">${list.map((a) => {
    const cls = /warning/i.test(a.event) ? 'bad' : /advisory|watch/i.test(a.event) ? 'warn' : 'info';
    const until = a.ends || a.expires;
    return `<div class="alert ${cls}"><div class="a-head"><b>${esc(a.event)}</b>${until ? `<span>until ${esc(fmtTime(until, tz))}</span>` : ''}</div>
      <p>${esc(a.headline || '')}</p><details><summary>Full alert text</summary><pre>${esc([a.description, a.instruction].filter(Boolean).join('\n\n'))}</pre></details></div>`;
  }).join('')}</div>`;
}

function freshHtml(z, data, err) {
  const f = freshness(data, z.tz);
  const issued = data.kind === 'product' ? data.product.issued : data.updated;
  const offline = err ? `<span class="badge muted">Offline copy</span>` : '';
  const note = err ? `<p class="state warn">Could not reach NWS (${esc(err.message)}). Showing the copy saved on this device ${esc(ago(Date.now() - data.fetchedAt))}.</p>` : '';
  return `<div class="fresh"><div class="fresh-row"><div class="badges"><span class="badge ${f.cls}">${f.label}</span>${offline}</div>
    <p class="issued">Issued <b>${esc(fmtTime(issued, z.tz))}</b> <span class="muted">(${esc(ago(Date.now() - new Date(issued)))})</span></p></div>
    ${f.detail ? `<p class="fine">${esc(f.detail)}</p>` : ''}${note}</div>`;
}

function forecastHtml(z, data, err) {
  if (data.kind === 'periods') return periodsOnlyHtml(z, data, err);
  const { product, seg, synopsis, preamble } = data;
  const parts = splitPeriods(seg.body);
  const office = (preamble.find((l) => /^\s*(National Weather Service|NWS)\b/i.test(l)) || '').trim();
  const pre = preambleParts(preamble);
  const area = pre.area.join(' ');
  const synParas = synopsis ? reflow(synopsis.body) : pre.synopsis;
  const synLabel = synopsis ? ` <span class="code sm">${esc(synopsis.zones[0])}</span>` : '';
  const raw = [...preamble, '', ...(synopsis ? [synopsis.raw, '', '$$', ''] : []), seg.raw, '', '$$'].join('\n');
  return `${freshHtml(z, data, err)}
    <p class="product"><span class="code">${esc(product.wmo)} ${esc(product.office)}</span> ${esc(product.name)}${office ? ` · ${esc(office)}` : ''}</p>
    ${parts.headlines.map((h) => `<p class="headline">${esc(h)}</p>`).join('')}
    ${viewPill()}
    <div id="fc-plain">
      ${parts.intro.map((p) => `<p class="intro">${emphasize(p)}</p>`).join('')}
      ${periodsList(parts.periods)}
      ${parts.notes.map((p) => `<p class="note">${emphasize(p)}</p>`).join('')}
      ${area ? `<p class="fine">From the ${esc(product.wmo)} ${esc(product.office)} header: ${esc(area)}</p>` : ''}
      ${synParas.length ? `<details class="synopsis" open><summary>Synopsis${synLabel}</summary>${synParas.map((p) => `<p>${esc(p)}</p>`).join('')}</details>` : ''}
    </div>
    <pre id="fc-raw" class="raw" hidden>${esc(raw)}</pre>`;
}

function periodsOnlyHtml(z, data, err) {
  const raw = data.periods.map((p) => `${p.label}: ${p.text}`).join('\n\n');
  return `${freshHtml(z, data, err)}
    <p class="product"><span class="code">api.weather.gov</span> NWS zone forecast service. Advisory headlines and synopsis are not included in this feed; check the official source for them.</p>
    ${viewPill()}<div id="fc-plain">${periodsList(data.periods)}</div><pre id="fc-raw" class="raw" hidden>${esc(raw)}</pre>`;
}

const viewPill = () => `<div class="pill sm" role="tablist" aria-label="Forecast format"><span class="pill-glide" aria-hidden="true"></span>
  <button role="tab" type="button" data-fmt="plain" aria-selected="true">Easy read</button>
  <button role="tab" type="button" data-fmt="raw" aria-selected="false" tabindex="-1">Official text</button></div>`;

const periodsList = (periods) => `<ol class="periods">${periods.map((p, i) =>
  `<li style="--i:${i}"><span class="p-label">${esc(p.label)}</span><p>${emphasize(p.text)}</p></li>`).join('')}</ol>`;

// ---------- hour by hour and tides ----------

const fmt = (ms, tz, opts) => new Intl.DateTimeFormat('en-US', { ...opts, timeZone: tz || undefined }).format(ms);
const dayKey = (ms, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined }).format(ms);
const dayLabel = (ms, tz) => fmt(ms, tz, { weekday: 'short', month: 'short', day: 'numeric' });
const clock = (ms, tz) => fmt(ms, tz, { hour: 'numeric', minute: '2-digit' });
const tzAbbr = (ms, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, timeZoneName: 'short' }).formatToParts(ms).find((p) => p.type === 'timeZoneName')?.value || '';
const compass = (deg) => (deg == null ? '' : COMPASS[Math.round(deg / 22.5) % 16]);
const spotLabel = (at) => `${at.center ? "the zone's center point" : 'the spot you picked'}, ${Math.abs(at.lat).toFixed(3)}°${at.lat < 0 ? 'S' : 'N'} ${Math.abs(at.lon).toFixed(3)}°${at.lon < 0 ? 'W' : 'E'}`;
const link = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`;
const tidePage = (id) => `https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${encodeURIComponent(id)}`;

/**
 * Tides for a point: high and low times at the nearest NOAA station, and hourly heights at the
 * nearest station that publishes them (subordinate stations publish only highs and lows).
 */
async function loadTides(at, hours) {
  const { stations } = await loadTideStations();
  const near = nearest(stations, at.lat, at.lon);
  if (!near || near.nm > TIDE_MAX_NM) return { near, tooFar: true };
  let hourlyAt = near.item.type === 'R' ? near : nearest(stations.filter((s) => s.type === 'R'), at.lat, at.lon);
  if (hourlyAt && hourlyAt.nm > TIDE_MAX_NM) hourlyAt = null;
  const [hilo, hourly] = await Promise.allSettled([
    // A day either side, so "today" is complete in any US time zone.
    tidePredictions(near.item.id, hours[0] - 24 * HOUR, 96, 'hilo'),
    hourlyAt ? tidePredictions(hourlyAt.item.id, hours[0], hours.length, 'h') : null,
  ]);
  return { near, hilo, hourlyAt, hourly, fetchedAt: Date.now() };
}

async function loadPoint(z, at) {
  const boxes = [$('#hr'), $('#tide')];
  boxes.forEach((b) => swap(b, 'loading'));
  const hours = nextHours(Date.now(), HOURS);
  const [grid, tide] = await Promise.allSettled([pointGrid(at.lat, at.lon), loadTides(at, hours)]);
  if (current !== z || spot !== at) return;
  $('#tide-content').innerHTML = tideHtml(z, at, tide);
  $('#hr-content').innerHTML = hourlyHtml(z, at, grid, tide, hours);
  document.querySelectorAll('.point-retry').forEach((b) => b.addEventListener('click', () => loadPoint(z, at)));
  boxes.forEach((b) => swap(b, 'ready'));
}

const retryBtn = () => '<button class="btn point-retry" type="button" data-magnetic><span>Try again</span></button>';
const unavailable = (what, err) => `<div class="state error"><span class="badge bad">Unavailable</span>
  <p>Could not load ${what}: ${esc(err?.message || 'unknown error')} Nothing is shown rather than guessed numbers.</p>${retryBtn()}</div>`;

function tideHtml(z, at, res) {
  if (res.status === 'rejected') return unavailable('the NOAA tide station list', res.reason);
  const { near, tooFar, hilo, hourlyAt, hourly, fetchedAt } = res.value;
  const map = link('https://tidesandcurrents.noaa.gov/tide_predictions.html', 'NOAA tide prediction stations map');
  if (tooFar) {
    return `<p class="empty">No NOAA tide prediction station within ${TIDE_MAX_NM} nm of ${esc(spotLabel(at))}${near ? ` (the nearest, ${esc(near.item.name)}, is ${Math.round(near.nm)} nm away)` : ''}. Tides that far off would not describe this water, so none are shown. ${map}</p>`;
  }
  const s = near.item;
  const head = `<div class="t-station"><span class="code">${esc(s.id)}</span><b>${esc(s.name)}${s.state ? `, ${esc(s.state)}` : ''}</b>
    <span class="muted">${near.nm.toFixed(1)} nm from ${esc(spotLabel(at))}</span></div>
    <p class="fine">Nearest NOAA tide prediction station to this point. Tides here can differ in time and height from the station's, more so the farther away it is.</p>`;
  const days = hilo.status === 'fulfilled' ? hiloHtml(hilo.value, z.tz) : unavailable('high and low tide times', hilo.reason);
  let hourlyNote = '';
  if (!hourlyAt) hourlyNote = `<p class="fine">No station within ${TIDE_MAX_NM} nm publishes hourly tide heights, so the hour-by-hour table has no tide column.</p>`;
  else if (hourlyAt.item.id !== s.id) {
    hourlyNote = `<p class="fine">This station publishes high and low times only. Hourly tide heights in the table below are from
      <span class="code sm">${esc(hourlyAt.item.id)}</span> ${esc(hourlyAt.item.name)}, ${hourlyAt.nm.toFixed(1)} nm away, the nearest station that publishes them.</p>`;
  }
  if (hourlyAt && hourly.status === 'rejected') hourlyNote += `<p class="state warn">Hourly tide heights could not load (${esc(hourly.reason.message)}).</p>`;
  return `${head}${days}${hourlyNote}
    <p class="fine">Predicted by NOAA from tide tables, not measured: strong wind and low or high pressure can push the water higher or lower. Heights in feet above mean lower low water (MLLW). Times in ${esc(tzAbbr(Date.now(), z.tz))}. Fetched ${esc(clock(fetchedAt, z.tz))}.</p>
    <p class="fine">${link(tidePage(s.id), `NOAA tide predictions for ${s.id}`)}${hourlyAt && hourlyAt.item.id !== s.id ? ` · ${link(tidePage(hourlyAt.item.id), `for ${hourlyAt.item.id}`)}` : ''}</p>`;
}

/** Today's and tomorrow's highs and lows, in the zone's time zone. Past ones are dimmed. */
function hiloHtml(events, tz) {
  const now = Date.now();
  const keys = [dayKey(now, tz), dayKey(now + 24 * HOUR, tz)];
  const days = keys.map((k, i) => {
    const list = events.filter((e) => dayKey(e.t, tz) === k);
    const title = `${i ? 'Tomorrow' : 'Today'}, ${dayLabel(i ? now + 24 * HOUR : now, tz)}`;
    const rows = list.map((e) => `<li class="${e.t < now ? 'past' : ''}"><span class="t-kind ${e.type === 'H' ? 'hi' : 'lo'}">${e.type === 'H' ? 'High' : 'Low'}</span>
      <b>${esc(clock(e.t, tz))}</b><span>${e.v.toFixed(1)} ft</span></li>`).join('');
    return `<div class="t-day"><h3>${esc(title)}</h3>${rows ? `<ul>${rows}</ul>` : '<p class="fine">No high or low listed by NOAA.</p>'}</div>`;
  });
  return `<div class="t-days">${days.join('')}</div>`;
}

const MISSING = {
  wind: 'Wind: not available here. The NWS grid has no wind forecast for this point in the next 48 hours.',
  gust: 'Gusts: not available here. The NWS grid has no gust forecast for this point in the next 48 hours.',
  wave: 'Wave height: not available here. The NWS grid has no wave forecast for this point, as is usual in harbors, rivers, sounds and on land. The official text above gives the zone\'s seas or waves.',
};

function hourlyHtml(z, at, grid, tide, hours) {
  if (grid.status === 'rejected') return unavailable('the NWS hourly forecast for this point', grid.reason);
  const props = grid.value;
  if (!props) {
    return `<p class="empty">NWS has no gridded hourly forecast at ${esc(spotLabel(at))}: the point is outside the NWS forecast grids, which end some distance offshore. The official text forecast above covers this zone.</p>`;
  }
  let rows;
  try { rows = gridRows(props, hours); } catch (err) { return unavailable('the NWS hourly forecast for this point', err); }
  const t = tide.status === 'fulfilled' && tide.value.hourly?.status === 'fulfilled' ? tide.value : null;
  const tideAt = new Map((t?.hourly.value || []).map((p) => [p.t, p.v]));
  const cols = ['wind', 'gust', 'wave'].filter((k) => rows.some((r) => r[k] != null));
  const showTide = rows.some((r) => tideAt.has(r.t));
  const age = Date.now() - new Date(props.updateTime);
  const badge = age < -10 * 60000 ? '<span class="badge warn">Check time</span>'
    : !cols.length ? '<span class="badge bad">No values</span>'
      : age > OLD_HOURS * 3600000 ? '<span class="badge warn">Older than usual</span>' : '<span class="badge ok">Current</span>';
  const tzA = tzAbbr(hours[0], z.tz);
  const head = `<div class="fresh-row">${badge}<p class="issued">NWS gridded forecast, updated <b>${esc(fmtTime(props.updateTime, z.tz))}</b> <span class="muted">(${esc(ago(age))})</span></p></div>
    <p class="fine">For one point, not the whole zone: ${esc(spotLabel(at))} (NWS grid ${esc(props.gridId)} ${props.gridX},${props.gridY}). Conditions elsewhere in the zone can differ; tap the map to pick another spot.</p>`;
  const notes = ['wind', 'gust', 'wave'].filter((k) => !cols.includes(k)).map((k) => `<p class="state warn">${MISSING[k]}</p>`).join('');
  const tideNote = showTide ? '' : '<p class="fine">Tide: no hourly heights for this point; see Tides above.</p>';
  const links = `<p class="fine">${link(`https://forecast.weather.gov/MapClick.php?lat=${at.lat.toFixed(4)}&lon=${at.lon.toFixed(4)}&FcstType=graphical`, 'NWS hourly graph for this point')} · ${link(props['@id'] || `https://api.weather.gov/gridpoints/${props.gridId}/${props.gridX},${props.gridY}`, 'this gridpoint on api.weather.gov (JSON)')}</p>`;
  if (!cols.length) return `${head}${notes}<p class="state warn">The NWS grid has no wind or wave values for the next ${HOURS} hours here, so there is nothing to show.</p>${links}`;
  const label = { wind: 'Wind<small>kt</small>', gust: 'Gust<small>kt</small>', wave: 'Waves<small>ft</small>' };
  const cell = { wind: (r) => r.wind == null ? null : `${compass(r.dir)} ${Math.round(r.wind)}`, gust: (r) => r.gust == null ? null : Math.round(r.gust), wave: (r) => r.wave == null ? null : Math.round(r.wave) };
  const td = (v) => (v == null ? '<td class="na">n/a</td>' : `<td>${esc(v)}</td>`);
  let lastDay = '';
  const body = rows.map((r) => {
    const k = dayKey(r.t, z.tz);
    const day = k === lastDay ? '' : `<tr class="day"><th colspan="${cols.length + 1 + showTide}" scope="colgroup">${esc(dayLabel(r.t, z.tz))}</th></tr>`;
    lastDay = k;
    const tv = tideAt.get(r.t);
    return `${day}<tr><th scope="row">${esc(fmt(r.t, z.tz, { hour: 'numeric' }))}</th>${cols.map((c) => td(cell[c](r))).join('')}${showTide ? td(tv == null ? null : tv.toFixed(1)) : ''}</tr>`;
  }).join('');
  return `${head}${notes}
    <table class="hours"><thead><tr><th scope="col">${esc(tzA)}</th>${cols.map((c) => `<th scope="col">${label[c]}</th>`).join('')}${showTide ? '<th scope="col">Tide<small>ft</small></th>' : ''}</tr></thead>
    <tbody>${body}</tbody></table>
    <p class="fine">Wind and gusts in knots; direction is where the wind blows from. Waves: NWS gridded wave height in feet (significant wave height; some waves will be higher). ${showTide ? `Tide: predicted height in feet above MLLW at NOAA station ${esc(t.hourlyAt.item.id)} ${esc(t.hourlyAt.item.name)}, ${t.hourlyAt.nm.toFixed(1)} nm away.` : ''} Times in ${esc(tzA)}.</p>
    ${tideNote}${links}`;
}

// ---------- observations ----------

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const val = (q) => (q && q.value != null ? q.value : null);
const hasMet = (o) => ['windSpeed', 'temperature', 'barometricPressure', 'seaLevelPressure'].some((k) => val(o?.[k]) != null);
const kt = (q) => (val(q) == null ? null : Math.round(val(q) / 1.852));

async function loadObs(z) {
  const box = $('#obs');
  swap(box, 'loading');
  let html;
  try {
    const { stations } = await loadStations();
    const near = stations.map((s) => [nm(z.pt[0], z.pt[1], s.lat, s.lon), s]).filter((x) => x[0] <= 100)
      .sort((a, b) => a[0] - b[0]).slice(0, 6);
    const obs = await Promise.allSettled(near.map(([, s]) => latestObs(s.id)));
    if (current !== z) return;
    // Wave-only stations return observations with no wind, pressure or temperature; skip them.
    const rows = near.map((n, i) => [...n, obs[i]]).filter(([, , r]) => r.status === 'fulfilled' && hasMet(r.value)).slice(0, 3);
    html = rows.length ? `<ul class="obs-list">${rows.map(([d, s, r]) => obsHtml(s, d, r, z.tz)).join('')}</ul>`
      : `<p class="empty">${near.length ? 'No recent readings from the observing stations near this zone.' : 'No NDBC observing station within 100 nm of this zone.'}</p>`;
  } catch (err) {
    html = `<p class="state error">Could not load station data: ${esc(err.message)}</p>`;
  }
  $('#obs-content').innerHTML = html;
  swap(box, 'ready');
}

function obsHtml(s, dist, res, tz) {
  const link = `https://www.ndbc.noaa.gov/station_page.php?station=${encodeURIComponent(s.id.toLowerCase())}`;
  const head = `<div class="o-head"><span class="code">${esc(s.id)}</span><span>${esc(s.name || s.owner)}</span><span class="muted">${esc(s.kind)} · ${Math.round(dist)} nm from zone center</span></div>`;
  if (res.status === 'rejected' || !res.value?.timestamp) {
    return `<li class="obs">${head}<p class="fine">No recent reading through api.weather.gov. <a href="${link}" target="_blank" rel="noopener">NDBC station page</a></p></li>`;
  }
  const o = res.value;
  const age = Date.now() - new Date(o.timestamp);
  const dir = val(o.windDirection);
  const temp = val(o.temperature);
  const pres = val(o.barometricPressure) ?? val(o.seaLevelPressure);
  const cell = (v, u) => `<div><span class="v">${v ?? 'n/a'}</span><span class="u">${u}</span></div>`;
  return `<li class="obs">${head}<div class="o-vals">
    ${cell(kt(o.windSpeed) == null ? null : `${dir == null ? '' : COMPASS[Math.round(dir / 22.5) % 16] + ' '}${kt(o.windSpeed)}`, 'wind kt')}
    ${cell(kt(o.windGust), 'gust kt')}${cell(pres == null ? null : Math.round(pres / 100), 'pressure mb')}
    ${cell(temp == null ? null : Math.round(temp * 9 / 5 + 32), 'air °F')}</div>
    <p class="fine">${age > OBS_OLD_HOURS * 3600000 ? '<span class="badge warn">Old reading</span> ' : ''}Observed ${esc(fmtTime(o.timestamp, tz))} (${esc(ago(age))}) · <a href="${link}" target="_blank" rel="noopener">waves and water temp on NDBC</a></p></li>`;
}

// ---------- sources and boundary ----------

function renderSources(z, data) {
  const links = [[`https://forecast.weather.gov/shmrn.php?mz=${z.id.toLowerCase()}`, `NWS forecast page for ${z.id}`]];
  if (data?.kind === 'product') {
    const p = data.product;
    links.push([`https://www.ndbc.noaa.gov/data/Forecasts/${p.wmo}.${p.office}.html`, `Full ${p.wmo} ${p.office} product (NDBC text page)`]);
    links.push([`https://api.weather.gov/products/${p.id}`, 'This exact product on api.weather.gov (JSON)']);
  }
  links.push([`https://api.weather.gov/alerts/active/zone/${z.id}`, 'Active alerts for this zone (JSON)']);
  links.push(['https://www.weather.gov/marine/', 'NWS Marine Forecasts home']);
  $('#sources').innerHTML = links.map(([u, t]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('');
}

let zoneMap = null;
function resetBoundary() {
  $('#boundary').open = false;
  zoneMap?.remove();
  zoneMap = null;
  $('#zone-map').innerHTML = '';
}

async function showBoundary() {
  const z = current;
  if (!$('#boundary').open || zoneMap || !window.L) return;
  zoneMap = L.map('zone-map', { scrollWheelZoom: false }).setView(z.pt, 8);
  L.tileLayer(tileUrl, tileOpts).addTo(zoneMap);
  try {
    const layer = L.geoJSON(await zoneGeometry(z.id), { className: 'zone-shape' });
    if (current !== z || !zoneMap) return;
    layer.addTo(zoneMap);
    zoneMap.fitBounds(layer.getBounds(), { padding: [12, 12] });
  } catch (err) {
    L.popup().setLatLng(z.pt).setContent(`Boundary could not load: ${esc(err.message)}`).openOn(zoneMap);
  }
}

// ---------- saved list ----------

function renderSaved() {
  const ids = favs();
  $('#saved-count').textContent = ids.length ? ids.length : '';
  $('#saved-empty').hidden = ids.length > 0;
  $('#saved').innerHTML = ids.map((id) => byId.get(id)).filter(Boolean).map((z) => {
    const c = cacheGet(z.id);
    if (!c) return zoneItem(z);
    const f = freshness(c, z.tz);
    const issued = c.kind === 'product' ? c.product.issued : c.updated;
    return zoneItem(z, ` · <span class="badge ${f.cls} sm">${f.label}</span> saved copy issued ${esc(ago(Date.now() - new Date(issued)))}`);
  }).join('');
}

// ---------- theme, share, routing, start ----------

const THEMES = ['auto', 'day', 'dark', 'red'];
const THEME_LABEL = { auto: 'Auto', day: 'Day', dark: 'Dark', red: 'Night red' };
function initTheme() {
  const btn = $('#theme');
  const apply = (t) => {
    document.documentElement.dataset.theme = t;
    btn.textContent = THEME_LABEL[t];
    btn.setAttribute('aria-label', `Color theme: ${THEME_LABEL[t]}. Tap to change.`);
  };
  // Stored as a plain string (the inline script in index.html reads it that way before first paint), not JSON.
  let saved = null;
  try { saved = localStorage.getItem('mw.theme'); } catch { /* storage blocked */ }
  apply(THEMES.includes(saved) ? saved : 'auto');
  btn.addEventListener('click', () => {
    const t = THEMES[(THEMES.indexOf(document.documentElement.dataset.theme) + 1) % THEMES.length];
    localStorage.setItem('mw.theme', t);
    apply(t);
  });
}

async function share() {
  const url = location.href;
  const btn = $('#share span');
  try {
    if (navigator.share) await navigator.share({ title: `${current.id} marine forecast`, url });
    else { await navigator.clipboard.writeText(url); btn.textContent = 'Link copied'; setTimeout(() => { btn.textContent = 'Share link'; }, 2000); }
  } catch { /* user closed the share sheet */ }
}

function route() {
  const [h, at] = decodeURIComponent(location.hash.slice(1)).trim().toUpperCase().split('@');
  if (h === 'SAVED') return showView('saved');
  const ll = /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(at || '');
  if (byId.has(h)) return openZone(byId.get(h), ll && { lat: Number(ll[1]), lon: Number(ll[2]) });
  current = null;
  document.title = 'Marine Forecast';
  showView('find');
  if (/^[A-Z]{2}Z\d{3}$/.test(h)) {
    $('#find-status').className = 'status error';
    $('#find-status').textContent = `${h} is not in the NWS marine zone list.`;
  }
}

async function start() {
  initTheme();
  magnetic();
  navSelect = pill($('#nav'), (v) => { location.hash = v === 'saved' ? 'saved' : ''; });
  try {
    const data = await loadZones();
    zones = data.zones;
    byId = new Map(zones.map((z) => [z.id, z]));
    $('#zones-date').textContent = new Date(data.generated).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch (err) {
    $('#find-status').className = 'status error';
    $('#find-status').textContent = `The zone list could not load (${err.message}). Reload the page.`;
  }
  initSearch();
  initLocate();
  initFindMap();
  $('#save').addEventListener('click', () => current && toggleFav(current.id));
  $('#share').addEventListener('click', share);
  $('#refresh').addEventListener('click', () => current && (loadZoneForecast(current), loadPoint(current, spot), loadObs(current)));
  $('#boundary').addEventListener('toggle', showBoundary);
  addEventListener('hashchange', route);
  renderSaved();
  route();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start);
else start();
