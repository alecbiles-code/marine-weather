# Data sources, coverage and limits

All facts below were checked against the live services on 2026-12-16.

## 1. Three different kinds of identifier

1. Marine forecast zone, for example `AMZ362` ("Coastal waters from Edisto Beach SC to Savannah GA out 20 NM"). A fixed area of water. The first two letters are the region (AM and AN Atlantic and Caribbean, GM Gulf, PZ Pacific coast, PK Alaska, PH Hawaii, PM Pacific islands, PS American Samoa, LM/LS/LH/LE/LO/LC/SL Great Lakes and St. Lawrence), `Z` means zone, and the number identifies the area.
2. Forecast product and its WMO transmission header, for example the Coastal Waters Forecast from Charleston, header `FZUS52 KCHS`, AWIPS id `CWFCHS`. One bulletin that carries the forecasts for many zones. `FZ` is the WMO data type for marine forecasts, the next two letters the area (`US`, `AK`, `HW`, `NT` North Atlantic, `PN` North Pacific), and `KCHS` the issuing station. The headers in use on 2026-12-16 bear out the common rule of thumb only in part: every `5x` header (for example `FZUS52`, `FZAK5x`, `FZHW5x`) was a coastal or nearshore product (`CWF`, `NSH`); `6x` headers were Alaska and Hawaii offshore forecasts and Great Lakes open-lake forecasts (`FZUS63 KMKX`); Atlantic, Gulf and Pacific offshore forecasts use `2x` headers from the Ocean Prediction Center (`FZNT22 KWBC`) and National Hurricane Center (`FZNT23 KNHC`).
3. Observing station, for example NDBC buoy `41008` (Grays Reef) or coastal station `SAXG1`. A sensor that reports conditions now. It does not issue forecasts.

The site keeps these apart: zone codes appear on the zone, headers on the product line, station ids in the observations panel.

## 2. Coverage

All 699 NWS marine zones listed by `api.weather.gov` (569 coastal, 130 offshore) are searchable and selectable. On 2026-12-16, 694 of them appeared in a current text product:

| Region | Zones | Carried by |
|---|---|---|
| AM | 106 | CWF 57, OFF 49 |
| AN | 106 | CWF 88, OFF 18 |
| GM | 106 | CWF 95, OFF 11 |
| PZ | 68 | CWF 47, OFF 19, none 2 |
| PK | 124 | CWF 113, OFF 11 |
| PH | 16 | CWF 15, OFF 1 |
| PM | 32 | CWF 10, OFF 21, none 1 |
| PS | 7 | CWF 7 |
| Great Lakes and St. Lawrence | 134 | NSH 84, GLF 48, none 2 |

The five zones with no current product were `LCZ422`, `LCZ423` (St. Clair River area), `PZZ410`, `PZZ415` (Humboldt Bay bar area) and `PMZ191`. For these the site says plainly that no current NWS text forecast lists the zone and links to the official page. Coastal Waters Forecasts (`CWF`) and nearshore forecasts (`NSH`) come from the local forecast office. Offshore forecasts (`OFF`) come from the Ocean Prediction Center, National Hurricane Center, or the Alaska and Hawaii offices. Open-lake forecasts (`GLF`) come from the Great Lakes offices.

High Seas Forecasts (`HSF`) are not included: they are not organized by marine zone.

## 3. Endpoints the site calls from the browser

All on `https://api.weather.gov`, all answered with `Access-Control-Allow-Origin: *`, no key needed.

1. `/zones?type=marine&include_geometry=false&point={lat},{lon}`: which zone contains a tapped point or the phone's location.
2. `/products/types/{CWF|NSH|GLF|OFF}/locations/{location}/latest`: the latest official product text. The site pulls out the zone's own segment by its UGC line (`AMZ362-170215-`), plus the matching synopsis segment.
3. `/zones/marine/{zone}/forecast`: fallback only, used if no listed product carries the zone. It returns 404 for offshore, Great Lakes and Alaska zones and omits advisory headlines and the synopsis, which is why it is not the main source.
4. `/alerts/active/zone/{zone}`: active warnings and advisories.
5. `/zones/marine/{zone}`: the zone boundary, fetched only when "Zone boundary map" is opened.
6. `/stations/{station}/observations/latest`: latest reading from the three nearest NDBC stations that report weather. This feed carries wind, gust, pressure and air temperature, not waves or water temperature, so each station links to its NDBC page for those.

Map tiles come from `https://tile.openstreetmap.org`, which permits light use like this with attribution. Heavy public traffic would need a different tile provider.

## 4. Sources that cannot be used directly, and why

A web page served from one site (GitHub Pages) can only read data from another site if that site sends a CORS header allowing it. Checked on 2026-12-16:

1. `https://www.ndbc.noaa.gov/data/Forecasts/FZUS52.KCHS.html` (the page the owner's father uses): no CORS header. Linked, not read.
2. `https://tgftp.nws.noaa.gov/data/forecasts/marine/...` text files: no CORS header.
3. NDBC station data and `activestations.xml`: no CORS header. The station list is therefore a snapshot made by `tools/build-data.mjs`; live readings come through `api.weather.gov` instead.
4. `https://forecast.weather.gov/shmrn.php?mz=...` does send CORS, but it is an HTML page meant for people; the API product text is the same NWS text in a stable form. It is used as the "NWS forecast page" link.

## 5. Snapshots built ahead of time

`tools/build-data.mjs` builds:

1. `docs/data/zones.json` from `/zones?type=marine` (names, office, type, time zone), each zone's boundary (reduced to a bounding box and a label point), and the UGC lines of the latest product of every `CWF`, `NSH`, `GLF` and `OFF` location, which tells the site which product to fetch for each zone. Nothing in it is typed by hand.
2. `docs/data/stations.json` from `https://www.ndbc.noaa.gov/activestations.xml`, keeping the 824 stations flagged as reporting meteorological data.

If NWS moves a zone to a different product, the site still finds the forecast through the fallback or says it cannot, and rerunning the script fixes the mapping.

## 6. How freshness is judged

1. Issue time: the product's `issuanceTime`, shown in the zone's own time zone (for example EST, AKST, HST).
2. Expiration: each zone segment's UGC line ends in an NWS expiration time (`170215` is day 17, 02:15 UTC). Past it the forecast is labeled Expired.
3. More than 12 hours since issue: labeled "Older than usual".
4. Network failure: if a copy was saved on this device it is shown labeled "Offline copy" with when it was fetched; otherwise "Unavailable". Alerts that cannot be loaded are reported as unknown, never as "none".

## 7. API quirks seen during testing

1. Browsers cannot set the `User-Agent` header that NWS asks clients to send; NWS accepts the browser's own. Every call in testing succeeded.
2. `/zones/marine/PZZ135/forecast` reported an `updated` time several hours in the future (12:32 PST at about 06:25 PST). The site uses product `issuanceTime` instead, and if a fallback time is ever in the future it shows "Check time" rather than "Current".
3. Some areas get several overlapping alerts of the same type (seen for `PKZ011`). They are shown as NWS lists them.

## 8. Hosting and visibility

GitHub Pages on a free account publishes only from public repositories. Pro, Team and Enterprise plans can publish from private repositories, but the resulting site is still public to anyone with the address; access-controlled Pages needs a GitHub Enterprise Cloud organization (GitHub Docs, checked 2026-12-16). The site holds no secrets and no personal data; favorites and saved forecasts stay in the browser's local storage on each device.
