# Weather Station

A single-screen iPad dashboard, installable as a home-screen web app.

- **Weather** for saved locations (Open-Meteo, °F/mph): now, 24-hour, 10-day, UV, US AQI, wind, sunrise/sunset, golden hour, moon phase.
- **Moon** card: current phase shown with a NASA image (one of 60, rendered from Lunar Reconnaissance Orbiter data; see `img/moon/README.md`), illumination, next full and new moon, moonrise and moonset for the left-panel city.
- **Severe weather & disasters** news (GDACS).
- **Maps:** State Dept. travel advisories, NHC tropical tracker, USGS earthquakes, wildfire and smoke for California and North Carolina (NIFC, NOAA HMS).

## Install on iPad
Open the site in Safari → Share → **Add to Home Screen**.

## How data refreshes
- Weather, AQI and earthquakes load live on the iPad (every 10 minutes while open).
- `.github/workflows/data-and-deploy.yml` runs hourly: `scripts/fetch_data.py` writes `data/*.json` (travel advisories, news, fire/smoke, tropics), commits changes, and redeploys GitHub Pages. Run it by hand from the Actions tab.
- `data/status.json` records the last success or error per feed.

## Pollen
Set the repo secret `GOOGLE_POLLEN_KEY` (Google Cloud API key restricted to the Pollen API). The Action fetches pollen for the two home cities every 6 hours (~240 calls/month; Google's free cap is 5,000/month). Without the key the panel shows "not set up".

No build step: plain HTML, CSS and JavaScript. Leaflet, SunCalc and fonts (Inter, Playfair Display) are vendored in `vendor/`.
