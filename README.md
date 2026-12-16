# Marine Forecast

A small website that finds the official National Weather Service (NWS) marine forecast for a stretch of water. Tap the map, use your phone's location, or type a place, a zone code (`AMZ362`), or a product header (`FZUS52 KCHS`). The forecast text is shown exactly as NWS issued it, with the issue time, an expiration check, active advisories, nearby buoy readings, and links to the official pages.

It is a static site: plain HTML, CSS and JavaScript, no build step, no server, no API key, no account. It runs on GitHub Pages.

## 1. What is in this folder

1. `docs/` is the website. This is the only folder GitHub Pages needs to serve.
2. `docs/data/zones.json` and `docs/data/stations.json` are snapshots of the official NWS marine zone list and the NDBC station list, made by `tools/build-data.mjs`.
3. `tools/` holds the data builder and the parser tests. Not needed to run the site.
4. `PLAN.md` (design plan), `DATA-SOURCES.md` (coverage, endpoints, limits, hosting notes), `HANDOFF.md` (what works, what was tested, known limits).

## 2. Preview on your own computer

Any static file server works. With Python 3, from this folder:

```
python3 -m http.server 8000 --directory docs
```

Open http://localhost:8000/ in a browser. "Use my location" works on `localhost` and on `https://` sites only.

## 3. Publish on GitHub Pages

1. Create a new repository on github.com. Any name works, for example `marine-forecast`. The site will live at `https://YOUR-USERNAME.github.io/REPO-NAME/`. All paths in the site are relative, so the repository name does not matter and nothing needs editing.
2. Upload the contents of this folder (keep the `docs/` folder as a folder). On github.com: "Add file", then "Upload files", drag everything in, then "Commit changes". The hidden file `docs/.nojekyll` should come along; if your upload drops it the site still works.
3. Open the repository's Settings, then Pages. Under "Build and deployment", set Source to "Deploy from a branch", choose the `main` branch and the `/docs` folder, and click Save.
4. Wait a minute or two, then open `https://YOUR-USERNAME.github.io/REPO-NAME/`. The Pages settings screen shows the address once it is live.

Private repository note: on a free GitHub account, Pages only publishes from public repositories. Publishing from a private repository needs GitHub Pro, Team or Enterprise. Even then the website itself is public to anyone who has the address; only GitHub Enterprise Cloud organizations can restrict who sees a Pages site. Nothing secret is in this site, so a public repository is fine.

## 4. Using it on a phone

Open the address in Safari or Chrome and use "Add to Home Screen". It then opens like an app. Saved zones keep their last forecast on the phone, so they can still be read with no signal, clearly marked as a saved copy with its issue time.

Sharing: each zone has its own link, for example `.../REPO-NAME/#AMZ362`. The "Share link" button sends it.

## 5. Updating later

1. Site changes: edit files in `docs/` and upload them again (or commit). Pages republishes on its own within a minute or two.
2. Zone list refresh: NWS changes marine zones rarely (a few times a year at most). To refresh the snapshot, install Node.js 20 or newer and run `node tools/build-data.mjs` from this folder (about two minutes), then upload the two changed files in `docs/data/`. Forecasts, alerts and observations are always fetched live; only the zone directory and station list are snapshots.
3. Default map area: the map first opens on the South Carolina and Georgia coast. To change it, edit `DEFAULT_VIEW` at the top of `docs/js/app.js`. After the first visit the map remembers where you left it.
4. Tests for the forecast text parser: `node --test tools/nws-text.test.mjs`.

## 6. Credits

Forecasts, alerts, zones and observations: National Weather Service and National Data Buoy Center (public domain US government data). Map: OpenStreetMap contributors, drawn with Leaflet 1.9.4 (BSD 2-Clause, `docs/vendor/leaflet/LICENSE`). This site is not affiliated with NOAA or the NWS.
