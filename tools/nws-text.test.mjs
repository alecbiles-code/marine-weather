// Run: node --test tools/
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUgc, splitSegments, splitPeriods, ugcExpiry, synopsisFor, productPreamble, preambleParts } from '../docs/js/nws-text.js';

const PRODUCT = `000
FZUS52 KCHS 161207
CWFCHS

Coastal Waters Forecast
National Weather Service Charleston SC
707 AM EST Wed Dec 16 2026

South Santee River SC to Altamaha Sound GA out 60 NM, including
Charleston Harbor and Grays Reef National Marine Sanctuary

AMZ300-170215-
707 AM EST Wed Dec 16 2026

.Synopsis for the coastal waters of south coastal South Carolina
and north coastal Georgia...
High pressure will extend across the region.

$$

AMZ362-
364-170215-
Coastal waters from Edisto Beach SC to Savannah GA out 20 NM-
707 AM EST Wed Dec 16 2026

...SMALL CRAFT ADVISORY IN EFFECT UNTIL 2 PM EST THIS AFTERNOON...

.TODAY...NW winds 20 to 25 kt, diminishing to 10 to 15 kt. Seas
3 to 6 ft.
.TONIGHT...N winds 5 to 10 kt. Seas 2 to 3 ft.

Winds and seas higher in and near tstms.

$$
`;

test('parseUgc expands ranges, prefix reuse and prefix changes', () => {
  assert.deepEqual(parseUgc('AMZ350-352>354-GMZ001-170215-'), {
    zones: ['AMZ350', 'AMZ352', 'AMZ353', 'AMZ354', 'GMZ001'], expires: '170215',
  });
  assert.deepEqual(parseUgc('ANZ835>837-\n171000-').zones, ['ANZ835', 'ANZ836', 'ANZ837']);
});

test('splitSegments finds multi-line UGC, header and body', () => {
  const segs = splitSegments(PRODUCT);
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[1].zones, ['AMZ362', 'AMZ364']);
  assert.equal(segs[1].header[0], 'Coastal waters from Edisto Beach SC to Savannah GA out 20 NM-');
  assert.ok(segs[1].body.startsWith('...SMALL CRAFT ADVISORY'));
});

test('splitPeriods keeps official wording, separates headlines and notes', () => {
  const p = splitPeriods(splitSegments(PRODUCT)[1].body);
  assert.deepEqual(p.headlines, ['...SMALL CRAFT ADVISORY IN EFFECT UNTIL 2 PM EST THIS AFTERNOON...']);
  assert.deepEqual(p.periods.map((x) => x.label), ['TODAY', 'TONIGHT']);
  assert.equal(p.periods[0].text, 'NW winds 20 to 25 kt, diminishing to 10 to 15 kt. Seas 3 to 6 ft.');
  assert.deepEqual(p.notes, ['Winds and seas higher in and near tstms.']);
});

test('ugcExpiry handles same month and month rollover', () => {
  assert.equal(ugcExpiry('170215', '2026-12-16T12:07:00+00:00').toISOString(), '2026-12-17T02:15:00.000Z');
  assert.equal(ugcExpiry('010300', '2026-12-31T22:00:00+00:00').toISOString(), '2027-01-01T03:00:00.000Z');
  assert.equal(ugcExpiry(null, '2026-12-16T12:07:00+00:00'), null);
});

test('synopsisFor picks the synopsis segment for the zone group', () => {
  assert.deepEqual(synopsisFor(splitSegments(PRODUCT), 'AMZ362').zones, ['AMZ300']);
});

test('productPreamble keeps header lines verbatim and drops the 000 marker', () => {
  const pre = productPreamble(PRODUCT);
  assert.equal(pre[0], 'FZUS52 KCHS 161207');
  assert.ok(PRODUCT.includes(pre.join('\n')));
  assert.deepEqual(preambleParts(pre), {
    area: ['South Santee River SC to Altamaha Sound GA out 60 NM, including Charleston Harbor and Grays Reef National Marine Sanctuary'],
    synopsis: [],
  });
});

test('preambleParts separates a Great Lakes synopsis from the area text', () => {
  const glf = `FZUS63 KMKX 161348\nGLFLM\n\nOPEN LAKE FORECAST for Lake Michigan\nNational Weather Service Milwaukee/Sullivan WI\n748 AM CST Wed Dec 16 2026  \n\nFOR WATERS BEYOND FIVE NAUTICAL MILES OF SHORE ON Lake Michigan.\n\n.SYNOPSIS...\n\nSurface high pressure will continue east\nof the waters.\n\nLMZ080-162230-\n`;
  const pre = productPreamble(glf);
  assert.ok(glf.includes(pre.join('\n')));
  assert.deepEqual(preambleParts(pre), {
    area: ['FOR WATERS BEYOND FIVE NAUTICAL MILES OF SHORE ON Lake Michigan.'],
    synopsis: ['.SYNOPSIS...', 'Surface high pressure will continue east of the waters.'],
  });
});
