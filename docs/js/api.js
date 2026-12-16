// Network access. Every call goes to an official source; nothing here invents data.
// Browsers set their own User-Agent and do not allow scripts to change it; the NWS API
// accepts browser requests as they are (verified 2026-12-16).
import { splitSegments, synopsisFor, productPreamble } from './nws-text.js';
import { coopsBegin, coopsTime } from './hourly.js';

const API = 'https://api.weather.gov';

/** Fetch JSON or throw an Error whose .offline flag says the network itself failed. */
export async function getJSON(url, timeout = 15000) {
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  } catch (err) {
    throw Object.assign(new Error('Could not reach the server. Check the connection.'), { offline: true, cause: err });
  }
  if (!res.ok) throw Object.assign(new Error(`Server answered ${res.status}`), { status: res.status });
  return res.json();
}

let zonesP;
let stationsP;
export const loadZones = () => (zonesP ||= getJSON('data/zones.json'));
export const loadStations = () => (stationsP ||= getJSON('data/stations.json'));

/** Marine zone ids that contain a point, straight from the NWS API. */
export async function zonesAtPoint(lat, lon) {
  const p = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const j = await getJSON(`${API}/zones?type=marine&include_geometry=false&point=${p}`);
  return j.features.map((f) => f.properties.id);
}

/**
 * NWS raw gridpoint (hourly-resolution series) for a point, or null when the point is outside
 * every NWS forecast grid (for example far offshore).
 * @returns {Promise<object|null>} The gridpoint's properties.
 */
export async function pointGrid(lat, lon) {
  const p = (await getJSON(`${API}/points/${lat.toFixed(4)},${lon.toFixed(4)}`)).properties;
  if (!p?.forecastGridData) return null;
  return (await getJSON(p.forecastGridData)).properties;
}

const COOPS = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter';
let tidesP;
export const loadTideStations = () => (tidesP ||= getJSON('data/tides.json'));

/**
 * NOAA CO-OPS tide predictions in feet above MLLW, times in GMT.
 * @param {'h'|'hilo'} interval Hourly heights, or high and low times.
 * @returns {Promise<Array<{t: number, v: number, type?: 'H'|'L'}>>} t is epoch ms.
 */
export async function tidePredictions(station, beginMs, hours, interval) {
  const q = new URLSearchParams({ product: 'predictions', application: 'marine_weather_static_site', station,
    begin_date: coopsBegin(beginMs), range: String(hours), datum: 'MLLW', units: 'english', time_zone: 'gmt', interval, format: 'json' });
  const j = await getJSON(`${COOPS}?${q}`);
  // CO-OPS answers 200 with {error: {message}} when it has no predictions.
  if (!Array.isArray(j.predictions)) throw new Error(`NOAA returned no predictions: ${j.error?.message || 'no reason given'}`);
  return j.predictions.map((p) => ({ t: coopsTime(p.t), v: Number(p.v), type: p.type }));
}

export const zoneGeometry = async (id) => (await getJSON(`${API}/zones/marine/${id}`)).geometry;
export const activeAlerts = async (id) => (await getJSON(`${API}/alerts/active/zone/${id}`)).features.map((f) => f.properties);
export const latestObs = async (station) => (await getJSON(`${API}/stations/${station}/observations/latest`, 10000)).properties;

/**
 * Current official forecast for a zone: its segment of the latest text product.
 * Falls back to the API's zone forecast service when no listed product carries the zone.
 * @param {object} zone Row from zones.json.
 * @returns {Promise<object>} Plain data, safe to cache.
 */
export async function loadForecast(zone) {
  let firstErr = null;
  for (const p of zone.products) {
    try {
      const prod = await getJSON(`${API}/products/types/${p.t}/locations/${p.l}/latest`);
      const segs = splitSegments(prod.productText || '');
      const seg = segs.find((s) => s.zones.includes(zone.id));
      if (!seg) continue;
      return {
        kind: 'product', zone: zone.id, fetchedAt: Date.now(),
        product: { id: prod.id, code: prod.productCode, name: prod.productName, wmo: prod.wmoCollectiveId, office: prod.issuingOffice, issued: prod.issuanceTime },
        preamble: productPreamble(prod.productText), seg, synopsis: synopsisFor(segs, zone.id),
      };
    } catch (err) { firstErr ||= err; }
  }
  try {
    const j = await getJSON(`${API}/zones/marine/${zone.id}/forecast`);
    if (j.properties?.periods?.length) {
      return { kind: 'periods', zone: zone.id, fetchedAt: Date.now(), updated: j.properties.updated,
        periods: j.properties.periods.map((x) => ({ label: x.name, text: x.detailedForecast })) };
    }
  } catch (err) { if (err.offline) firstErr ||= err; }
  throw firstErr || Object.assign(new Error('No current NWS forecast product lists this zone.'), { missing: true });
}
