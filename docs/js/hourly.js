// Pure helpers for the hour-by-hour panel and tides: no network, no DOM.
// Shared by the site and tools/hourly.test.mjs.

export const HOUR = 3600000;

/** Distance in nautical miles between two points (haversine). */
export function nm(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 3440.065 * 2 * Math.asin(Math.sqrt(a));
}

/**
 * Closest item to a point.
 * @param {Array<{lat: number, lon: number}>} list
 * @returns {{item: object, nm: number} | null}
 */
export function nearest(list, lat, lon) {
  let best = null;
  for (const item of list) {
    const d = nm(lat, lon, item.lat, item.lon);
    if (!best || d < best.nm) best = { item, nm: d };
  }
  return best;
}

/** Milliseconds in an ISO 8601 duration as NWS writes them: PT3H, P2DT20H, P7D, PT30M. */
export function durationMs(d) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(d);
  if (!m || d === 'P' || d.endsWith('T')) throw new Error(`Unrecognized NWS duration "${d}"`);
  return ((Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 60 + Number(m[3] || 0)) * 60000;
}

/**
 * Value of an NWS gridpoint series at each hour. Each series value covers "start/duration".
 * @param {{values?: Array<{validTime: string, value: number|null}>}} series
 * @param {number[]} hours Hour starts, epoch ms.
 * @returns {Array<number|null>} null where the series has no value for that hour.
 */
export function atHours(series, hours) {
  const spans = (series?.values || []).map(({ validTime, value }) => {
    const [start, dur] = validTime.split('/');
    const t = Date.parse(start);
    return [t, t + durationMs(dur), value];
  });
  return hours.map((h) => spans.find(([a, b]) => h >= a && h < b)?.[2] ?? null);
}

const TO_KT = { 'wmoUnit:km_h-1': 1 / 1.852, 'wmoUnit:m_s-1': 3600 / 1852, 'wmoUnit:kt': 1 };
const TO_FT = { 'wmoUnit:m': 1 / 0.3048, 'wmoUnit:ft': 1 };

/** Series values at each hour converted with a unit table; all null if the unit is not one we know. */
function converted(series, hours, table) {
  const f = table[series?.uom];
  return atHours(f ? series : null, hours).map((v) => (v == null ? null : v * f));
}

/**
 * Hourly rows from the properties of an NWS raw gridpoint (/gridpoints/{wfo}/{x},{y}).
 * @returns {Array<{t: number, wind: number|null, dir: number|null, gust: number|null, wave: number|null}>}
 *   Wind and gust in knots, wave height in feet, direction in degrees (the direction the wind comes from).
 */
export function gridRows(props, hours) {
  const wind = converted(props.windSpeed, hours, TO_KT);
  const gust = converted(props.windGust, hours, TO_KT);
  // Harbor, river and land gridpoints carry waveHeight as one 0 spanning the whole week (seen at
  // CHS 88,76 in Charleston Harbor on 2026-12-16): that means no wave forecast, not flat calm.
  // ponytail: a genuinely calm week on open water would also read as "no wave forecast"; never seen.
  const noWaves = !(props.waveHeight?.values || []).some((v) => v.value);
  const wave = noWaves ? hours.map(() => null) : converted(props.waveHeight, hours, TO_FT);
  const dir = atHours(props.windDirection, hours);
  return hours.map((t, i) => ({ t, wind: wind[i], dir: dir[i], gust: gust[i], wave: wave[i] }));
}

/** Hour starts (epoch ms) from the current hour on. */
export const nextHours = (now, n) => Array.from({ length: n }, (_, i) => Math.floor(now / HOUR) * HOUR + i * HOUR);

/** CO-OPS time "2026-12-16 04:57", requested with time_zone=gmt, as epoch ms. */
export const coopsTime = (t) => Date.parse(`${t.replace(' ', 'T')}Z`);

/** CO-OPS begin_date ("20261216 15:00", GMT) for an epoch ms. */
export const coopsBegin = (ms) => new Date(ms).toISOString().replace(/^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d).*$/, '$1$2$3 $4');
