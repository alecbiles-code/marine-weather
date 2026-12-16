// Parsing helpers for NWS text products (CWF, NSH, GLF, OFF).
// Shared by the site and tools/build-data.mjs. Pure functions, no DOM, no network.
// Nothing here rewrites official wording: segment and period text is returned
// exactly as issued, apart from joining hard-wrapped lines where noted.

const UGC_START = /^[A-Z]{2}Z\d{3}[->]/;
const UGC_FULL = /^([A-Z]{2}Z)(\d{3})(?:>(\d{3}))?$/;
const UGC_NUM = /^(\d{3})(?:>(\d{3}))?$/;
const PERIOD = /^\.([A-Z][A-Z0-9 ]*?)\.\.\.\s?(.*)$/;

/**
 * Expand a UGC zone line such as "AMZ350-352>354-170215-".
 * @param {string} ugc UGC text, possibly spanning several lines.
 * @returns {{zones: string[], expires: string|null}}
 */
export function parseUgc(ugc) {
  const zones = [];
  let prefix = null;
  let expires = null;
  for (const tok of ugc.replace(/\s+/g, '').split('-').filter(Boolean)) {
    if (/^\d{6}$/.test(tok)) { expires = tok; continue; }
    const full = tok.match(UGC_FULL);
    if (full) prefix = full[1];
    const m = full ? full.slice(1) : [prefix, ...(tok.match(UGC_NUM) || []).slice(1)];
    if (!prefix || !m[1]) continue;
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    for (let n = from; n <= to; n++) zones.push(prefix + String(n).padStart(3, '0'));
  }
  return { zones, expires };
}

/**
 * Split a product into its zone segments.
 * @param {string} text Full productText from api.weather.gov.
 * @returns {{zones: string[], expires: string|null, header: string[], body: string, raw: string}[]}
 */
export function splitSegments(text) {
  const out = [];
  for (const chunk of text.replace(/\r/g, '').split(/^\$\$\s*$/m)) {
    const lines = chunk.split('\n');
    const start = lines.findIndex((l) => UGC_START.test(l.trim()));
    if (start < 0) continue;
    let end = start;
    while (end < lines.length - 1 && !/-\d{6}-\s*$/.test(lines[end])) end++;
    const { zones, expires } = parseUgc(lines.slice(start, end + 1).join(''));
    const rest = lines.slice(end + 1);
    const blank = rest.findIndex((l) => l.trim() === '');
    const header = (blank < 0 ? rest : rest.slice(0, blank)).map((l) => l.trim());
    const body = (blank < 0 ? '' : rest.slice(blank + 1).join('\n')).trim();
    out.push({ zones, expires, header, body, raw: lines.slice(start).join('\n').trim() });
  }
  return out;
}

/**
 * Lines before the first zone segment, exactly as transmitted: transmission header,
 * product name, issuing office, issue time, area description, and in some products
 * (Great Lakes GLF) the synopsis. Only the leading "000" marker and blank lines are dropped.
 * @param {string} text Full productText.
 * @returns {string[]}
 */
export function productPreamble(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const start = lines.findIndex((l) => UGC_START.test(l.trim()));
  const pre = lines.slice(0, start < 0 ? lines.length : start);
  while (pre.length && (pre[0].trim() === '' || pre[0].trim() === '000')) pre.shift();
  while (pre.length && pre[pre.length - 1].trim() === '') pre.pop();
  return pre;
}

const ISSUE_TIME = /\b\d{3,4} (AM|PM) [A-Z]{2,4} [A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d{4}\b/;

/**
 * Split a preamble into the product's area description and any synopsis it carries.
 * @param {string[]} preamble From productPreamble.
 * @returns {{area: string[], synopsis: string[]}} Paragraphs, wording unchanged.
 */
export function preambleParts(preamble) {
  const paras = reflow(preamble.join('\n'));
  const after = paras.slice(paras.findIndex((p) => ISSUE_TIME.test(p)) + 1);
  const syn = after.findIndex((p) => /^\.?synopsis/i.test(p));
  return syn < 0 ? { area: after, synopsis: [] } : { area: after.slice(0, syn), synopsis: after.slice(syn) };
}

/** Join hard-wrapped lines inside a paragraph. Wording is untouched. */
export function reflow(text) {
  return text.split(/\n\s*\n/).map((p) => p.split('\n').map((l) => l.trim()).join(' ').trim())
    .filter(Boolean);
}

/**
 * Split a segment body into headlines, forecast periods, and trailing notes.
 * @param {string} body Segment body.
 * @returns {{headlines: string[], intro: string[], periods: {label: string, text: string}[], notes: string[]}}
 */
export function splitPeriods(body) {
  const intro = [];
  const notes = [];
  const periods = [];
  let cur = null;
  for (const line of body.split('\n').map((l) => l.trim())) {
    const m = line.match(PERIOD);
    if (m) {
      cur = { label: m[1], text: m[2].trim() };
      periods.push(cur);
    } else if (cur && line) {
      cur.text = `${cur.text} ${line}`.trim();
    } else {
      cur = null;
      (periods.length ? notes : intro).push(line);
    }
  }
  const isHeadline = (p) => /^\.\.\..*\.\.\.$/.test(p);
  const introParas = reflow(intro.join('\n'));
  return {
    headlines: introParas.filter(isHeadline),
    intro: introParas.filter((p) => !isHeadline(p)),
    periods,
    notes: reflow(notes.join('\n')),
  };
}

/**
 * Turn a UGC DDHHMM expiration into a Date, using the issue time for month and year.
 * @param {string|null} ddhhmm Six digits, UTC.
 * @param {string} issuedIso Product issuanceTime.
 * @returns {Date|null}
 */
export function ugcExpiry(ddhhmm, issuedIso) {
  if (!ddhhmm) return null;
  const issued = new Date(issuedIso);
  const [d, h, m] = [0, 2, 4].map((i) => Number(ddhhmm.slice(i, i + 2)));
  let t = Date.UTC(issued.getUTCFullYear(), issued.getUTCMonth(), d, h, m);
  if (t < issued.getTime() - 86400000) t = Date.UTC(issued.getUTCFullYear(), issued.getUTCMonth() + 1, d, h, m);
  return new Date(t);
}

/**
 * Pick the synopsis segment that applies to a zone, if the product has one.
 * Synopsis segments carry their own zone code (for example AMZ300 for AMZ3xx).
 * @param {ReturnType<typeof splitSegments>} segments
 * @param {string} zoneId
 * @returns {object|null}
 */
export function synopsisFor(segments, zoneId) {
  const syn = segments.filter((s) => /^\.?\s*synopsis/i.test(s.body) && !s.zones.includes(zoneId));
  if (!syn.length) return null;
  const num = Number(zoneId.slice(3));
  const same = syn.filter((s) => s.zones[0].slice(0, 3) === zoneId.slice(0, 3) && Number(s.zones[0].slice(3)) <= num);
  return same.sort((a, b) => Number(b.zones[0].slice(3)) - Number(a.zones[0].slice(3)))[0] || syn[0];
}
