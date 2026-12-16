# Handoff

Built and tested on 2026-12-16. To publish, follow README.md section 3. In short: upload this folder to a GitHub repository, then Settings, Pages, "Deploy from a branch", `main`, `/docs`.

## 1. What works

1. Finding a zone by map tap (live NWS point lookup), "Use my location", or search on zone name or place, zone code (`AMZ362`), office (`CHS`), or product header (`FZUS52 KCHS`, which lists all seven Charleston zones). A tap on land or a harbor edge lists nearby zones and says the spot is not inside a zone. A tap far inland says no zone covers it.
2. Zone view: code, coastal or offshore, name (the NWS boundary description), issuing office, time zone, product name and header (`FZUS52 KCHS`, Coastal Waters Forecast, National Weather Service Charleston SC), and the area the product covers.
3. Forecast: the zone's segment of the latest official product, word for word. "Easy read" joins the hard-wrapped lines and bolds wind and sea figures without changing any words; "Official text" shows the product header, synopsis and zone segment exactly as transmitted. Advisory headlines from the text and active alerts from the alerts feed are shown above the forecast.
4. Freshness: issue time in the zone's local time with age, the NWS expiration time from the UGC line, and badges for Current, Older than usual, Expired, Offline copy, and Unavailable.
5. Saved zones persist in local storage across visits and keep the last forecast for reading offline, labeled as a saved copy.
6. Extras: nearest three NDBC stations with live wind, gust, pressure and air temperature (wave-only stations skipped, readings over 2 hours old flagged); zone boundary map on demand; share link per zone (`#AMZ362`); Day, Dark, and red Night themes (red keeps night vision, map tiles tinted to match), Auto follows the phone; installable to the home screen; works offline for the app itself through a small service worker.
7. Motion: magnetic buttons, sliding pill controls (Find and Saved; Easy read and Official text), and skeleton placeholders that hand off to the loaded content. All of it turns off under the phone's reduce-motion setting.

## 2. What was tested

All against the live NWS services, in headless Chrome 159 at a 390 by 844 phone viewport, with the site served from a subdirectory (`http://127.0.0.1:8765/my-repo/`) to match a GitHub Pages project address.

1. Parser unit tests: `node --test tools/nws-text.test.mjs`, 7 of 7 passing (UGC ranges and multi-line UGC, segments, periods, headlines, notes, expiration with month rollover, synopsis choice, verbatim product preamble, Great Lakes preamble synopsis).
2. CORS: `Access-Control-Allow-Origin: *` confirmed with an `Origin` header on zones, zone forecast, products, alerts and observations endpoints. Confirmed absent on the NDBC forecast page, tgftp text files and NDBC station data.
3. Zone matching: emulated location 32.2, -80.4 opened `AMZ362`; map tap at 32.0, -79.6 opened `AMZ382`; tap at 32.75, -79.88 (Charleston peninsula) listed `AMZ340`, `AMZ360`, `AMZ380`, `ANZ835` as nearby; tap at 34.0, -81.0 reported no zone.
4. Forecast retrieval and time zones: `AMZ362` (CWF, EST, with Small Craft Advisory headline and alert), `AMZ364`, `AMZ360`, `ANZ835` (OFF, `FZNT22 KWBC`, Ocean Prediction Center), `LMZ080` (GLF, `FZUS63 KMKX`), `PKZ011` (Alaska, AKST), `PHZ110` (Hawaii, HST, `FZHW50 PHFO`). For AMZ362, ANZ835, LMZ080 and PHZ110 a script compared every displayed period and every block of the Official text view against the raw product from the API: all verbatim.
5. Error states: `PZZ410` (no current product) shows Unavailable with official links; unknown code `#AMZ999` says it is not in the zone list; with api.weather.gov blocked, a saved zone shows its Offline copy and an alerts-unknown warning, and an unsaved zone shows Unavailable with no forecast text.
6. Loading: on a throttled connection the skeleton is shown, then replaced by content.
7. Favorites: saved `AMZ362`, reloaded, still listed with its saved-copy status and the count on the Saved pill.
8. Theme choice persists across reloads. Magnetic offset measured at 7 px toward the pointer and back to 0 on leave; pill glide moved from 4 px to 181 px on tap; transitions measured 0 s under reduced motion.
9. Every path in the site is relative; no request went to the server root.

## 3. Known limits

1. Wave height and water temperature are not in the api.weather.gov observation feed, and NDBC does not allow cross-site reads, so the observations panel links to each station's NDBC page for them.
2. The zone directory and station list are snapshots dated 2026-12-16. Rerun `node tools/build-data.mjs` if NWS renumbers zones (README section 5).
3. Five zones had no current text product on build day (DATA-SOURCES.md section 2); they show an honest Unavailable state.
4. Place search matches the place names inside NWS zone names (Edisto, Savannah, Charleston Harbor). There is no general town-name lookup; the map and location cover that.
5. Map tiles need a connection; offline, the map area stays blank but saved forecasts open.
6. Not tested on a physical phone or in Safari; testing used Chrome's phone emulation. Worth one check on the parents' phones after publishing, especially "Use my location", which needs the `https://` Pages address.
7. A faint tile-seam line sometimes shows across the map in Chrome at high pixel density. It is a rendering artifact of the map library, not data.
