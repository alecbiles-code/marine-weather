// Regenerate docs/data/zones.json and docs/data/stations.json from official sources.
// Usage: node tools/build-data.mjs
// Needs network access to api.weather.gov and www.ndbc.noaa.gov. Takes a few minutes.
import { writeFile } from 'node:fs/promises';
import { splitSegments } from '../docs/js/nws-text.js';

const API = 'https://api.weather.gov';
const UA = 'marine-weather static site data builder';
const OUT = new URL('../docs/data/', import.meta.url);
// Product types that carry marine zone forecasts, in display preference order.
const PRODUCT_TYPES = ['CWF', 'NSH', 'GLF', 'OFF'];
const log = (...a) => console.error(...a);

async function get(url, kind = 'json', tries = 4) {
  for (let i = 1; ; i++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.ok) return kind === 'json' ? res.json() : res.text();
    if (res.status === 404 || i >= tries) throw new Error(`${res.status} ${url}`);
    await new Promise((r) => setTimeout(r, 1500 * i));
  }
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

/** Bounding box and label point (centroid of the largest ring) of a GeoJSON geometry. */
function shape(geom) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  let [w, s, e, n] = [180, 90, -180, -90];
  let best = { a: -1, c: null };
  for (const ring of polys.map((p) => p[0])) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const [x0, y0] = ring[i], [x1, y1] = ring[i + 1];
      const f = x0 * y1 - x1 * y0;
      a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
      w = Math.min(w, x0); e = Math.max(e, x0); s = Math.min(s, y0); n = Math.max(n, y0);
    }
    if (Math.abs(a) > best.a) best = { a: Math.abs(a), c: a ? [cx / (3 * a), cy / (3 * a)] : ring[0] };
  }
  const r = (v) => Math.round(v * 1000) / 1000;
  return best.c ? { bbox: [w, s, e, n].map(r), pt: [r(best.c[1]), r(best.c[0])] } : {};
}

async function productIndex() {
  const index = {};
  for (const type of PRODUCT_TYPES) {
    const locs = Object.keys((await get(`${API}/products/types/${type}/locations`)).locations || {});
    await pool(locs, 4, async (loc) => {
      let p;
      try { p = await get(`${API}/products/types/${type}/locations/${loc}/latest`); }
      catch (err) { log('skip', type, loc, err.message); return; }
      for (const seg of splitSegments(p.productText || '')) {
        for (const z of seg.zones) {
          (index[z] ||= []).push({ t: type, l: loc, h: `${p.wmoCollectiveId} ${p.issuingOffice}`, n: p.productName });
        }
      }
    });
    log(type, locs.length, 'locations');
  }
  return index;
}

async function zones() {
  const list = (await get(`${API}/zones?type=marine&include_geometry=false`)).features.map((f) => f.properties);
  log(list.length, 'marine zones');
  const products = await productIndex();
  const rows = await pool(list, 8, async (z, i) => {
    if (i % 100 === 0) log('geometry', i);
    let geo = {};
    try { geo = shape((await get(`${API}/zones/marine/${z.id}`)).geometry || {}); }
    catch (err) { log('no geometry', z.id, err.message); }
    const prods = [...new Map((products[z.id] || []).map((p) => [`${p.t}/${p.l}`, p])).values()]
      .sort((a, b) => PRODUCT_TYPES.indexOf(a.t) - PRODUCT_TYPES.indexOf(b.t));
    return { id: z.id, name: z.name, type: z.type, office: z.awipsLocationIdentifier, tz: z.timeZone?.[0] || null, ...geo, products: prods };
  });
  const missing = rows.filter((r) => !r.products.length).map((r) => r.id);
  log('zones without a current product:', missing.length, missing.join(' '));
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}

async function stations() {
  const xml = await get('https://www.ndbc.noaa.gov/activestations.xml', 'text');
  const attr = (tag, k) => (tag.match(new RegExp(`\\s${k}="([^"]*)"`)) || [])[1];
  return [...xml.matchAll(/<station\s[^>]*>/g)].map((m) => m[0])
    .filter((t) => attr(t, 'met') === 'y')
    .map((t) => ({ id: attr(t, 'id').toUpperCase(), name: attr(t, 'name'), lat: Number(attr(t, 'lat')), lon: Number(attr(t, 'lon')), kind: attr(t, 'type'), owner: attr(t, 'owner') }));
}

const generated = new Date().toISOString();
const z = await zones();
await writeFile(new URL('zones.json', OUT), JSON.stringify({ generated, source: `${API}/zones?type=marine`, zones: z }));
const s = await stations();
await writeFile(new URL('stations.json', OUT), JSON.stringify({ generated, source: 'https://www.ndbc.noaa.gov/activestations.xml', stations: s }));
log('wrote', z.length, 'zones and', s.length, 'stations');
