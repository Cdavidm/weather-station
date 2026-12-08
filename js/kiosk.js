/* Kiosk mode: an optional full-screen clock + weather display that sits on top of the app.
   Self-contained: own settings (localStorage "kiosk:settings"), own data fetches, own DOM.
   It never modifies the app's DOM, state or data; it only reads the global Icons helper. */
(function () {
  "use strict";

  const KEY = "kiosk:settings";
  const CACHE_KEY = "kiosk:cache";
  const REFRESH_MS = 10 * 60e3;
  const DEFAULTS = {
    enabled: false,
    timeout: 60,                 // seconds of inactivity before the display appears
    nightStart: "22:00",
    nightEnd: "06:00",
    units: "F",
    layout: "standard",          // "standard" | "clock"
    sleepAfter: 30,              // minutes of kiosk display before going dark (0 = never)
    loc: { name: "Mountain View", admin: "California", country_code: "US", lat: 37.3861, lon: -122.0839 },
  };

  // ---------------------------------------------------------------- settings
  function load() {
    try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch (e) { return { ...DEFAULTS }; }
  }
  let S = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage full or blocked */ } }

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  const $ = (sel, root = document) => root.querySelector(sel);

  // ---------------------------------------------------------------- display layer DOM
  const layer = document.createElement("div");
  layer.className = "k-layer";
  layer.hidden = true;
  layer.setAttribute("role", "dialog");
  layer.setAttribute("aria-label", "Kiosk display. Tap anywhere to return to the app.");
  layer.innerHTML = `
    <div class="k-shift">
      <div class="k-grid">
        <section class="k-card k-clock">
          <div class="k-time"><span class="k-hm"></span><span class="k-ampm"></span></div>
          <div class="k-date"></div>
          <div class="k-place"></div>
          <div class="k-night-temp"></div>
        </section>
        <section class="k-card k-now"></section>
        <section class="k-card k-hourly"><div class="k-label"><span>Next 24 hours</span></div><div class="k-hours"></div></section>
        <section class="k-card k-daily"><div class="k-label"><span>7-day forecast</span></div><div class="k-days"></div></section>
        <section class="k-card k-sun"></section>
        <section class="k-card k-alerts"><div class="k-label"><span>Weather alerts</span><span class="k-status"></span></div><div class="k-alert-list"></div></section>
      </div>
    </div>`;
  const shiftEl = $(".k-shift", layer);

  // ---------------------------------------------------------------- data (Open-Meteo + NWS), offline-tolerant
  let cache = null;
  try { cache = JSON.parse(localStorage.getItem(CACHE_KEY)); } catch (e) { cache = null; }
  let lastError = null, retryTimer = null, retryDelay = 30e3, refreshTimer = null, inflight = null;

  const cacheKey = () => `${S.loc.lat.toFixed(3)},${S.loc.lon.toFixed(3)},${S.units}`;

  async function getJSON(url, opts) {
    const r = await fetch(url, { cache: "no-store", ...opts });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  async function fetchAll() {
    const { lat, lon } = S.loc;
    const t = S.units === "C" ? "celsius" : "fahrenheit";
    const w = S.units === "C" ? "kmh" : "mph";
    const wx = await getJSON("https://api.open-meteo.com/v1/forecast?" +
      `latitude=${lat}&longitude=${lon}&timezone=auto&forecast_days=7&forecast_hours=27` +
      "&current=temperature_2m,apparent_temperature,relative_humidity_2m,is_day,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m" +
      "&hourly=temperature_2m,precipitation_probability,weather_code,is_day" +
      "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset" +
      `&temperature_unit=${t}&wind_speed_unit=${w}`);
    let alerts = null; // null = not available for this location
    if ((S.loc.country_code || "").toUpperCase() === "US") {
      try {
        const a = await getJSON(`https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`,
          { headers: { Accept: "application/geo+json" } });
        alerts = (a.features || []).map((f) => f.properties).map((p) => ({
          event: p.event, severity: p.severity, headline: p.headline, ends: p.ends || p.expires,
        }));
      } catch (e) {
        alerts = cache && cache.key === cacheKey() ? cache.alerts : undefined; // keep last known alerts
      }
    }
    return { key: cacheKey(), fetched: Date.now(), wx, alerts };
  }

  function scheduleRefresh(ms) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, ms);
  }

  async function refresh() {
    if (!S.enabled) return;
    if (inflight) return inflight;
    clearTimeout(retryTimer);
    inflight = fetchAll().then((data) => {
      cache = data;
      lastError = null;
      retryDelay = 30e3;
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch (e) { /* ignore */ }
      scheduleRefresh(REFRESH_MS);
    }).catch((err) => {
      lastError = err;
      // Keep the last forecast on screen; retry with exponential backoff (30 s → 10 min).
      scheduleRefresh(retryDelay);
      retryDelay = Math.min(retryDelay * 2, REFRESH_MS);
    }).finally(() => { inflight = null; render(); });
    return inflight;
  }

  window.addEventListener("online", () => { retryDelay = 30e3; refresh(); });

  // ---------------------------------------------------------------- rendering
  const ORDER = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };
  const toDate = (s, off) => new Date(Date.parse(s + "Z") - off * 1000);
  const tfmt = (tz, o) => new Intl.DateTimeFormat("en-US", { timeZone: tz, ...o });
  const compass = (deg) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(deg / 45) % 8];
  const U = () => (S.units === "C" ? "km/h" : "mph");

  function renderClock() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).formatToParts(now);
    $(".k-hm", layer).textContent = parts.filter((p) => p.type !== "dayPeriod").map((p) => p.value).join("").trim();
    $(".k-ampm", layer).textContent = (parts.find((p) => p.type === "dayPeriod") || {}).value || "";
    $(".k-date", layer).textContent = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
    layer.classList.toggle("k-night", isNight(now));
  }

  function isNight(now) {
    const m = (hhmm) => { const [h, mm] = String(hhmm || "0:0").split(":").map(Number); return h * 60 + (mm || 0); };
    const t = now.getHours() * 60 + now.getMinutes(), a = m(S.nightStart), b = m(S.nightEnd);
    if (a === b) return false;
    return a < b ? t >= a && t < b : t >= a || t < b;
  }

  function render() {
    renderClock();
    $(".k-place", layer).textContent = [S.loc.name, S.loc.admin].filter(Boolean).join(", ");
    layer.dataset.layout = S.layout;
    const st = $(".k-status", layer);
    const d = cache && cache.key === cacheKey() ? cache : null;
    if (!d) {
      $(".k-now", layer).innerHTML = `<div class="k-none">${lastError ? "Weather unavailable. Retrying…" : "Loading weather…"}</div>`;
      $(".k-night-temp", layer).textContent = "";
      st.textContent = "";
      return;
    }
    const wx = d.wx, tz = wx.timezone, off = wx.utc_offset_seconds, c = wx.current, dy = wx.daily, h = wx.hourly;
    const mins = Math.round((Date.now() - d.fetched) / 60e3);
    st.textContent = lastError ? `Offline · forecast from ${new Date(d.fetched).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : mins < 1 ? "Updated now" : `Updated ${mins} min ago`;
    st.classList.toggle("k-warn", !!lastError);

    $(".k-now", layer).innerHTML = `${Icons.wx(c.weather_code, c.is_day)}
      <div class="k-now-text">
        <div class="k-temp">${Math.round(c.temperature_2m)}<sup>°${S.units}</sup></div>
        <div class="k-cond">${esc(Icons.desc(c.weather_code))}</div>
        <div class="k-sub">Feels ${Math.round(c.apparent_temperature)}° · H ${Math.round(dy.temperature_2m_max[0])}° L ${Math.round(dy.temperature_2m_min[0])}°</div>
        <div class="k-sub">Wind ${compass(c.wind_direction_10m)} ${Math.round(c.wind_speed_10m)} ${U()} · gust ${Math.round(c.wind_gusts_10m)} · Humidity ${Math.round(c.relative_humidity_2m)}%</div>
      </div>`;
    $(".k-night-temp", layer).textContent = `${Math.round(c.temperature_2m)}°${S.units}`;

    // next 24 h in 3-hour steps
    const now = Date.now(), hrs = [];
    for (let i = 0; i < h.time.length; i++) {
      const t = toDate(h.time[i], off);
      if (t.getTime() + 3600e3 <= now) continue;
      hrs.push({ t, temp: h.temperature_2m[i], pp: h.precipitation_probability[i], code: h.weather_code[i], day: h.is_day[i] });
    }
    const picks = hrs.filter((_, i) => i % 3 === 0).slice(0, 8);
    $(".k-hours", layer).innerHTML = picks.map((x, i) => `<div class="k-hr${i === 0 ? " k-first" : ""}">
      <span class="k-h">${i === 0 ? "Now" : tfmt(tz, { hour: "numeric" }).format(x.t).replace(" AM", "a").replace(" PM", "p")}</span>
      ${Icons.wx(x.code, x.day)}<span class="k-t">${Math.round(x.temp)}°</span><span class="k-p">${x.pp >= 20 ? x.pp + "%" : ""}</span></div>`).join("");

    const lo = Math.min(...dy.temperature_2m_min), hi = Math.max(...dy.temperature_2m_max), span = Math.max(1, hi - lo);
    $(".k-days", layer).innerHTML = dy.time.slice(0, 7).map((t, i) => {
      const a = dy.temperature_2m_min[i], b = dy.temperature_2m_max[i], pp = dy.precipitation_probability_max[i];
      return `<div class="k-day"><span class="k-dn">${i === 0 ? "Today" : tfmt(tz, { weekday: "short" }).format(toDate(t + "T12:00", off))}</span>
        ${Icons.wx(dy.weather_code[i], true)}<span class="k-pp">${pp >= 20 ? pp + "%" : ""}</span>
        <span class="k-lo">${Math.round(a)}°</span><span class="k-bar"><i style="left:${((a - lo) / span) * 100}%;width:${Math.max(4, ((b - a) / span) * 100)}%"></i></span><span class="k-hi">${Math.round(b)}°</span></div>`;
    }).join("");

    const tt = (s) => tfmt(tz, { hour: "numeric", minute: "2-digit" }).format(toDate(s, off));
    $(".k-sun", layer).innerHTML = `
      <div>${Icons.sunrise}<div><div class="k-v">${tt(dy.sunrise[0])}</div><div class="k-k">Sunrise</div></div></div>
      <div>${Icons.sunset}<div><div class="k-v">${tt(dy.sunset[0])}</div><div class="k-k">Sunset</div></div></div>
      <div><div><div class="k-v">${tt(dy.sunrise[1] || dy.sunrise[0])}</div><div class="k-k">Sunrise tomorrow</div></div></div>`;

    const list = $(".k-alert-list", layer);
    if (d.alerts === null) list.innerHTML = `<div class="k-none">Alerts are available for US locations only.</div>`;
    else if (d.alerts === undefined) list.innerHTML = `<div class="k-none">Alerts unavailable right now.</div>`;
    else if (!d.alerts.length) list.innerHTML = `<div class="k-none">No active National Weather Service alerts.</div>`;
    else {
      const a = [...d.alerts].sort((x, y) => (ORDER[x.severity] ?? 5) - (ORDER[y.severity] ?? 5)).slice(0, 3);
      list.innerHTML = a.map((x) => `<div class="k-alert"><span class="k-sev k-${esc(x.severity)}">${esc(x.severity || "Alert")}</span>
        <div><div class="k-ev">${esc(x.event)}</div>${x.ends ? `<div class="k-until">Until ${new Date(x.ends).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}</div>` : ""}</div></div>`).join("") +
        (d.alerts.length > 3 ? `<div class="k-none">+${d.alerts.length - 3} more</div>` : "");
    }
  }

  // ---------------------------------------------------------------- burn-in protection
  function shift() {
    const r = () => Math.round(Math.random() * 12 - 6);
    shiftEl.style.transform = `translate(${r()}px, ${r()}px)`;
  }

  // ---------------------------------------------------------------- show / hide
  let active = false, sleeping = false, shownAt = 0, lastActivity = Date.now(), swallowUntil = 0;

  function show() {
    if (active) return;
    active = true;
    sleeping = false;
    shownAt = Date.now();
    render();
    layer.hidden = false;
    requestAnimationFrame(() => layer.classList.add("k-on"));
    if (!cache || Date.now() - cache.fetched > REFRESH_MS || cache.key !== cacheKey()) refresh();
  }

  function hide() {
    if (!active) return;
    active = false;
    if (sleeping) { sleeping = false; layer.classList.remove("k-sleep"); requestWakeLock(); }
    layer.classList.remove("k-on");
    layer.hidden = true;
    lastActivity = Date.now();
  }

  // Sleep: a web page can't power the screen off, so go fully black and release the wake lock;
  // iPad Auto-Lock then turns the screen off. Waking (tap or reopening) returns to the dashboard.
  function sleep() {
    if (!active || sleeping) return;
    sleeping = true;
    layer.classList.add("k-sleep");
    releaseWakeLock();
  }

  // The tap that dismisses the display must not reach whatever is underneath.
  function dismiss(e) {
    e.preventDefault();
    e.stopPropagation();
    swallowUntil = Date.now() + 700;
    hide();
  }
  layer.addEventListener("pointerdown", dismiss);
  layer.addEventListener("touchstart", dismiss, { passive: false });
  layer.addEventListener("mousedown", dismiss);
  for (const type of ["pointerup", "mousedown", "mouseup", "touchend", "click", "dblclick", "contextmenu"]) {
    window.addEventListener(type, (e) => {
      if (Date.now() < swallowUntil) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, { capture: true, passive: false });
  }

  // ---------------------------------------------------------------- inactivity
  function activity() {
    lastActivity = Date.now();
    if (S.enabled && !wakeLock) requestWakeLock(); // a user gesture is a good moment to (re)take the lock
  }
  for (const type of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll", "input"]) {
    window.addEventListener(type, () => { if (!active) activity(); }, { capture: true, passive: true });
  }
  window.addEventListener("keydown", (e) => { if (active) { e.preventDefault(); hide(); } }, true);

  const TEXT_TYPES = new Set(["text", "search", "email", "url", "tel", "number", "password", ""]);
  function blocked() {
    const ae = document.activeElement;
    if (ae && (ae.isContentEditable || ae.tagName === "TEXTAREA" || (ae.tagName === "INPUT" && TEXT_TYPES.has(ae.type)) || ae.tagName === "SELECT")) return true;
    for (const el of document.querySelectorAll("input, textarea")) {
      if (el.tagName === "INPUT" && !TEXT_TYPES.has(el.type)) continue;
      if (el.value && el.value.trim() && el.offsetParent !== null) return true; // visible field holding unsaved text
    }
    if (document.querySelector("dialog[open]")) return true; // a modal sheet would sit above the display
    return false;
  }

  let minuteMark = -1;
  setInterval(() => {
    if (!S.enabled) return;
    if (active) {
      if (sleeping) return;
      if (S.sleepAfter > 0 && Date.now() - shownAt >= S.sleepAfter * 60e3) { sleep(); return; }
      renderClock();
      const m = new Date().getMinutes();
      if (m !== minuteMark) { minuteMark = m; shift(); render(); }
      return;
    }
    if (Date.now() - lastActivity >= S.timeout * 1000 && !document.hidden && !blocked()) show();
  }, 1000);

  // ---------------------------------------------------------------- screen wake lock
  let wakeLock = null;
  async function requestWakeLock() {
    if (sleeping || !S.enabled || !("wakeLock" in navigator) || document.hidden || wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } catch (e) { wakeLock = null; }
  }
  function releaseWakeLock() { if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; } }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    if (sleeping) hide(); // woke from sleep: show the main dashboard
    lastActivity = Date.now();
    requestWakeLock();
    if (S.enabled && (!cache || Date.now() - cache.fetched > REFRESH_MS)) refresh();
  });

  // ---------------------------------------------------------------- settings sheet
  const sheet = document.createElement("dialog");
  sheet.className = "k-sheet";
  const TIMEOUTS = [[30, "30 seconds"], [60, "1 minute"], [120, "2 minutes"], [300, "5 minutes"], [600, "10 minutes"], [900, "15 minutes"]];
  sheet.innerHTML = `
    <form method="dialog" autocomplete="off">
      <h2>Kiosk mode</h2>
      <div class="k-row"><span>Kiosk mode<span class="k-hint">Shows a clock and weather after inactivity. This iPad only.</span></span>
        <label class="k-switch"><input type="checkbox" id="kEnabled" aria-label="Kiosk mode"><i></i></label></div>
      <div class="k-row"><label for="kTimeout">Start after</label>
        <select id="kTimeout">${TIMEOUTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></div>
      <div class="k-row"><label for="kSleep">Sleep after<span class="k-hint">Goes dark so Auto-Lock can turn the screen off; wakes to the dashboard</span></label>
        <select id="kSleep"><option value="0">Never</option><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60">1 hour</option><option value="120">2 hours</option></select></div>
      <div class="k-row"><span>Night hours<span class="k-hint">Dim display: clock and temperature only</span></span>
        <span class="k-times"><input type="time" id="kNightStart" aria-label="Night starts"> to <input type="time" id="kNightEnd" aria-label="Night ends"></span></div>
      <div class="k-row k-loc">
        <div class="k-loc-head"><span>Location<span class="k-hint k-loc-cur"></span></span></div>
        <input type="search" id="kSearch" placeholder="Search city or ZIP" enterkeyhint="search">
        <ul class="k-results" id="kResults"></ul>
      </div>
      <div class="k-row"><span>Units</span>
        <span class="k-seg" role="group" aria-label="Units"><button type="button" data-units="F">°F</button><button type="button" data-units="C">°C</button></span></div>
      <div class="k-row"><label for="kLayout">Layout</label>
        <select id="kLayout"><option value="standard">Clock + full forecast</option><option value="clock">Large clock</option></select></div>
      <div class="k-actions"><button type="button" class="pill outline" id="kPreview">Preview</button><button class="pill primary" value="close">Done</button></div>
    </form>`;

  function fillSheet() {
    $("#kEnabled", sheet).checked = S.enabled;
    $("#kTimeout", sheet).value = String(S.timeout);
    if (!$("#kTimeout", sheet).value) $("#kTimeout", sheet).value = "60";
    $("#kNightStart", sheet).value = S.nightStart;
    $("#kNightEnd", sheet).value = S.nightEnd;
    $("#kLayout", sheet).value = S.layout;
    $("#kSleep", sheet).value = String(S.sleepAfter);
    if (!$("#kSleep", sheet).value) $("#kSleep", sheet).value = "30";
    $(".k-loc-cur", sheet).textContent = [S.loc.name, S.loc.admin].filter(Boolean).join(", ");
    sheet.querySelectorAll("[data-units]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.units === S.units)));
  }

  function apply(changes) {
    const wasEnabled = S.enabled;
    S = { ...S, ...changes };
    save();
    fillSheet();
    if (S.enabled && !wasEnabled) { lastActivity = Date.now(); requestWakeLock(); refresh(); }
    if (!S.enabled && wasEnabled) { hide(); releaseWakeLock(); clearTimeout(refreshTimer); }
    if (S.enabled && ("loc" in changes || "units" in changes)) refresh();
    render();
  }

  sheet.addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "kEnabled") apply({ enabled: t.checked });
    if (t.id === "kTimeout") apply({ timeout: +t.value });
    if (t.id === "kNightStart" && t.value) apply({ nightStart: t.value });
    if (t.id === "kNightEnd" && t.value) apply({ nightEnd: t.value });
    if (t.id === "kLayout") apply({ layout: t.value });
    if (t.id === "kSleep") apply({ sleepAfter: +t.value });
  });
  sheet.addEventListener("click", (e) => {
    const u = e.target.closest("[data-units]");
    if (u) apply({ units: u.dataset.units });
    const r = e.target.closest("[data-r]");
    if (r) {
      const x = sheet._results[+r.dataset.r];
      apply({ loc: { name: x.name, admin: [x.admin1, x.country_code === "US" ? null : x.country].filter(Boolean).join(", "), country_code: x.country_code, lat: x.latitude, lon: x.longitude } });
      $("#kSearch", sheet).value = "";
      $("#kResults", sheet).innerHTML = "";
    }
    if (e.target.closest("#kPreview")) {
      sheet.close();
      if (!S.enabled) apply({ enabled: true });
      show();
    }
    if (e.target === sheet) sheet.close();
  });

  let searchT = null;
  async function search(q) {
    const res = $("#kResults", sheet);
    q = q.trim();
    if (q.length < 2) { res.innerHTML = ""; return; }
    try {
      const zip = /^\d{5}$/.test(q);
      const d = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=en&format=json${zip ? "&countryCode=US" : ""}`);
      sheet._results = d.results || [];
      res.innerHTML = sheet._results.length ? sheet._results.map((x, i) => `<li><button type="button" data-r="${i}">${esc(x.name)}<div class="s">${esc([x.admin1, x.country].filter(Boolean).join(", "))}</div></button></li>`).join("") : `<li class="s">No matches</li>`;
    } catch (e) { res.innerHTML = `<li class="s">Search unavailable</li>`; }
  }
  sheet.addEventListener("input", (e) => {
    if (e.target.id !== "kSearch") return;
    clearTimeout(searchT);
    searchT = setTimeout(() => search(e.target.value), 300);
  });
  sheet.addEventListener("keydown", (e) => { if (e.target.id === "kSearch" && e.key === "Enter") { e.preventDefault(); search(e.target.value); } });
  sheet.addEventListener("close", () => { $("#kSearch", sheet).value = ""; $("#kResults", sheet).innerHTML = ""; lastActivity = Date.now(); });

  function openSettings() {
    const appDialog = document.querySelector("dialog[open]");
    if (appDialog && appDialog !== sheet) appDialog.close();
    fillSheet();
    sheet.showModal();
  }

  // ---------------------------------------------------------------- boot
  function init() {
    document.body.appendChild(layer);
    document.body.appendChild(sheet);
    document.addEventListener("click", (e) => { if (e.target.closest("#kioskSettingsLink")) { e.preventDefault(); openSettings(); } });
    if (S.enabled) { requestWakeLock(); refresh(); }
  }

  window.Kiosk = { openSettings, show, hide, refresh, sleep, get sleeping() { return sleeping; }, get settings() { return { ...S }; } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
