/* Weather data (Open-Meteo) and the city panel renderer. */
(function () {
  const FORECAST = "https://api.open-meteo.com/v1/forecast";
  const AIR = "https://air-quality-api.open-meteo.com/v1/air-quality";

  const CURRENT = "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index";
  const HOURLY = "temperature_2m,precipitation_probability,weather_code,is_day,uv_index";
  const DAILY = "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max,wind_speed_10m_max,wind_gusts_10m_max";

  async function getJSON(url) {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  async function load(loc) {
    const q = `latitude=${loc.lat}&longitude=${loc.lon}&timezone=auto`;
    const [wx, aq] = await Promise.all([
      getJSON(`${FORECAST}?${q}&current=${CURRENT}&hourly=${HOURLY}&daily=${DAILY}` +
        `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&forecast_days=10&forecast_hours=48`),
      getJSON(`${AIR}?${q}&current=us_aqi,pm2_5,ozone`).catch(() => null),
    ]);
    const data = { wx, aq, fetched: Date.now() };
    try { localStorage.setItem("wx:" + loc.id, JSON.stringify(data)); } catch (e) { /* quota */ }
    return data;
  }

  function cached(loc) {
    try { return JSON.parse(localStorage.getItem("wx:" + loc.id)); } catch (e) { return null; }
  }

  // ---------- formatting helpers (all in the location's own time zone) ----------
  const fmt = (tz, opts) => new Intl.DateTimeFormat("en-US", { timeZone: tz, ...opts });
  const timeStr = (d, tz) => fmt(tz, { hour: "numeric", minute: "2-digit" }).format(d).replace(" ", " ");
  const hourStr = (d, tz) => fmt(tz, { hour: "numeric" }).format(d).replace(" AM", "a").replace(" PM", "p");
  const shortT = (d, tz) => fmt(tz, { hour: "numeric", minute: "2-digit" }).format(d).replace(" AM", "a").replace(" PM", "p");
  const dayStr = (d, tz) => fmt(tz, { weekday: "short" }).format(d);

  // Open-Meteo returns local wall-clock strings plus utc_offset_seconds.
  const toDate = (s, off) => new Date(Date.parse(s + "Z") - off * 1000);

  const compass = (deg) => ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"][Math.round(deg / 22.5) % 16];

  function aqiCat(v) {
    if (v == null) return ["—", "var(--gray)"];
    if (v <= 50) return ["Good", "var(--good)"];
    if (v <= 100) return ["Moderate", "var(--moderate)"];
    if (v <= 150) return ["Unhealthy (SG)", "var(--usg)"];
    if (v <= 200) return ["Unhealthy", "var(--unhealthy)"];
    if (v <= 300) return ["Very unhealthy", "var(--very)"];
    return ["Hazardous", "var(--hazard)"];
  }
  function uvCat(v) {
    if (v == null) return ["—", "var(--gray)"];
    if (v < 3) return ["Low", "var(--good)"];
    if (v < 6) return ["Moderate", "var(--moderate)"];
    if (v < 8) return ["High", "var(--usg)"];
    if (v < 11) return ["Very high", "var(--unhealthy)"];
    return ["Extreme", "var(--very)"];
  }

  function pollenMetric(loc) {
    const p = window.App && App.pollenFor(loc);
    if (!p) {
      const msg = loc.home ? "not set up" : "home cities only";
      return `<span class="metric" title="Pollen is fetched for Mountain View and Winston-Salem">${Icons.leaf}<span class="lbl">Pollen</span><b class="muted">${msg}</b></span>`;
    }
    const col = ["var(--gray)", "var(--good)", "var(--good)", "var(--moderate)", "var(--usg)", "var(--unhealthy)"][Math.min(5, p.value || 0)];
    return `<span class="metric" title="Google Pollen index, 0–5"><i class="dot" style="background:${col}"></i><span class="lbl">Pollen</span><b>${esc(p.summary)}</b></span>`;
  }

  function render(el, loc, data, opts = {}) {
    if (!data) {
      el.innerHTML = `<div class="wx-head"><div class="wx-title"><div class="wx-name">${esc(loc.name)}</div></div><div class="wx-actions"></div></div><div class="loading">Loading…</div>`;
      return;
    }
    const { wx, aq } = data;
    const tz = wx.timezone, off = wx.utc_offset_seconds;
    const c = wx.current, d = wx.daily, h = wx.hourly;
    const now = new Date();

    // Hourly: next 24 hours starting at the current hour
    const hrs = [];
    for (let i = 0; i < h.time.length && hrs.length < 24; i++) {
      const t = toDate(h.time[i], off);
      if (t.getTime() + 3600e3 <= now.getTime()) continue;
      hrs.push({ t, temp: h.temperature_2m[i], pp: h.precipitation_probability[i], code: h.weather_code[i], day: h.is_day[i] });
    }

    // 10-day range bar scale
    const lo = Math.min(...d.temperature_2m_min), hi = Math.max(...d.temperature_2m_max);
    const span = Math.max(1, hi - lo);

    // Sun, golden hour, moon (today, in the location's time zone)
    const sunrise = toDate(d.sunrise[0], off), sunset = toDate(d.sunset[0], off);
    const midday = new Date((sunrise.getTime() + sunset.getTime()) / 2);
    const st = SunCalc.getTimes(midday, loc.lat, loc.lon);
    const moon = SunCalc.getMoonIllumination(now);
    const goldenAM = st.goldenHourEnd && !isNaN(st.goldenHourEnd) ? `${shortT(sunrise, tz)}–${shortT(st.goldenHourEnd, tz)}` : "—";
    const goldenPM = st.goldenHour && !isNaN(st.goldenHour) ? `${shortT(st.goldenHour, tz)}–${shortT(sunset, tz)}` : "—";

    const aqi = aq && aq.current ? Math.round(aq.current.us_aqi) : null;
    const [aqiTxt, aqiCol] = aqiCat(aqi);
    const uvNow = c.uv_index != null ? c.uv_index : null;
    const uvMax = d.uv_index_max[0];
    const [uvTxt, uvCol] = uvCat(uvMax);

    const localNow = fmt(tz, { hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(now);

    el.innerHTML = `
      <div class="wx-head">
        <div class="wx-title">
          <div class="wx-name" title="${esc(loc.label || loc.name)}">${esc(loc.name)}</div>
          <div class="wx-local">${esc(loc.admin || "")} · ${localNow}</div>
        </div>
        <div class="wx-actions"></div>
      </div>
      <div class="wx-now">
        <div class="wx-temp">${Icons.wx(c.weather_code, c.is_day)}<span class="big">${Math.round(c.temperature_2m)}<sup>°</sup></span></div>
        <div>
          <div class="wx-desc">${Icons.desc(c.weather_code)}</div>
          <div class="wx-sub">Feels ${Math.round(c.apparent_temperature)}° · H ${Math.round(d.temperature_2m_max[0])}° L ${Math.round(d.temperature_2m_min[0])}°</div>
          <div class="wx-sub">Humidity ${Math.round(c.relative_humidity_2m)}%${d.precipitation_probability_max[0] != null ? ` · Rain ${d.precipitation_probability_max[0]}%` : ""}</div>
        </div>
      </div>
      <div class="metrics">
        <span class="metric">${Icons.wind}<b>${compass(c.wind_direction_10m)} ${Math.round(c.wind_speed_10m)}</b><span class="lbl">gust ${Math.round(c.wind_gusts_10m)} mph</span></span>
        <span class="metric" title="UV now ${uvNow ?? "—"}, max today ${uvMax}"><i class="dot" style="background:${uvCol}"></i><span class="lbl">UV</span><b>${uvNow != null ? Math.round(uvNow) : "—"}</b><span class="lbl">max ${Math.round(uvMax)} ${uvTxt}</span></span>
        <span class="metric" title="US AQI (modelled)"><i class="dot" style="background:${aqiCol}"></i><span class="lbl">AQI</span><b>${aqi ?? "—"}</b><span class="lbl">${aqiTxt}</span></span>
        ${pollenMetric(loc)}
      </div>
      <div class="hourly">${hrs.map((x, i) => `
        <div class="hr${i === 0 ? " now" : ""}">
          <span class="h">${i === 0 ? "Now" : hourStr(x.t, tz)}</span>
          ${Icons.wx(x.code, x.day)}
          <span class="tt">${Math.round(x.temp)}°</span>
          <span class="p">${x.pp >= 20 ? x.pp + "%" : ""}</span>
        </div>`).join("")}
      </div>
      <div class="daily">${d.time.map((t, i) => {
        const dmin = d.temperature_2m_min[i], dmax = d.temperature_2m_max[i];
        const left = ((dmin - lo) / span) * 100, width = Math.max(4, ((dmax - dmin) / span) * 100);
        const pp = d.precipitation_probability_max[i];
        return `<div class="day">
          <span class="dn">${i === 0 ? "Today" : dayStr(toDate(t + "T12:00", off), tz)}</span>
          ${Icons.wx(d.weather_code[i], true)}
          <span class="pp">${pp >= 20 ? pp + "%" : ""}</span>
          <span class="lo">${Math.round(dmin)}°</span>
          <span class="bar"><i style="left:${left}%;width:${width}%"></i></span>
          <span class="hi">${Math.round(dmax)}°</span>
        </div>`;
      }).join("")}
      </div>
      <div class="sunrow">
        <div class="sun">${Icons.sunrise}<div><div class="v">${timeStr(sunrise, tz)}</div><div class="k">Sunrise</div></div></div>
        <div class="sun">${Icons.sunset}<div><div class="v">${timeStr(sunset, tz)}</div><div class="k">Sunset</div></div></div>
        <div class="sun" title="Golden hour: morning ${goldenAM}, evening ${goldenPM}">${Icons.golden}<div><div class="v">${goldenPM}</div><div class="k">Golden hour</div></div></div>
        <div class="sun"><span class="moon">${Icons.moon(moon.phase)}</span><div><div class="v">${Math.round(moon.fraction * 100)}%</div><div class="k">${Icons.moonName(moon.phase)}</div></div></div>
      </div>`;
    if (opts.stale) el.querySelector(".wx-local").insertAdjacentHTML("beforeend", ' · <span style="color:var(--usg)">offline</span>');
  }

  function renderError(el, loc, err) {
    el.innerHTML = `<div class="wx-head"><div class="wx-title"><div class="wx-name">${esc(loc.name)}</div></div><div class="wx-actions"></div></div><div class="err">Couldn't load weather.<br><span class="small muted">${esc(String(err.message || err))}</span></div>`;
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m])); }

  window.Weather = { load, cached, render, renderError, esc, aqiCat };
})();
