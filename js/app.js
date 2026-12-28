/* App shell: locations, panels, news, refresh loop, add-location dialog. */
(function () {
  const esc = Weather.esc;
  const DEFAULTS = [
    { id: "mtv", name: "Mountain View", admin: "California", lat: 37.3861, lon: -122.0839, home: true },
    { id: "ws", name: "Winston-Salem", admin: "North Carolina", lat: 36.0999, lon: -80.2442, home: true },
  ];
  const WX_EVERY = 10 * 60e3, DATA_EVERY = 15 * 60e3, QUAKE_EVERY = 10 * 60e3;

  // ---------- persisted state ----------
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };
  let locations = store.get("locations", DEFAULTS);
  let slots = store.get("slots", { a: "mtv", b: "ws" });
  const wxData = {};
  let pollen = null;
  let lastRefresh = 0;

  const byId = (id) => locations.find((l) => l.id === id);
  function saveLocs() { store.set("locations", locations); store.set("slots", slots); }
  function ensureSlots() {
    if (!byId(slots.a)) slots.a = locations[0] && locations[0].id;
    if (!byId(slots.b) || slots.b === slots.a) slots.b = (locations.find((l) => l.id !== slots.a) || {}).id;
  }

  // ---------- clock ----------
  function tick() {
    const u = document.getElementById("updated");
    if (u && lastRefresh) {
      const mins = Math.round((Date.now() - lastRefresh) / 60e3);
      u.textContent = mins < 1 ? "Updated now" : `Updated ${mins}m ago`;
      u.classList.toggle("stale", mins > 30);
    }
  }

  // ---------- chips + panels ----------
  // Panel headers carry the controls: left panel = last-updated (tap to refresh),
  // right panel = chips for saved cities not on screen + the Add button.
  function renderActions() {
    const a = document.querySelector("#panelA .wx-actions");
    const b = document.querySelector("#panelB .wx-actions");
    if (a) a.innerHTML = `<button class="updated" id="updated" type="button" title="Refresh now">${lastRefresh ? "" : "Updating…"}</button>`;
    if (b) {
      const chips = locations.filter((l) => l.id !== slots.a && l.id !== slots.b).map((l) => {
        const d = wxData[l.id];
        const c = d && d.wx && d.wx.current;
        return `<button class="chip" data-id="${esc(l.id)}" type="button">${c ? Icons.wx(c.weather_code, c.is_day) : ""}<span>${esc(l.name)}</span>${c ? `<span class="t">${Math.round(c.temperature_2m)}°</span>` : ""}</button>`;
      }).join("");
      b.innerHTML = chips + `<button class="pill primary add" id="addBtn" type="button" aria-label="Add location"><span class="plus">+</span> Add</button>`;
    }
    tick();
  }
  const renderChips = renderActions;

  function renderPanels() {
    for (const [slot, elId] of [["a", "panelA"], ["b", "panelB"]]) {
      const loc = byId(slots[slot]);
      const el = document.getElementById(elId);
      if (!loc) { el.innerHTML = `<div class="loading">Add a location</div>`; continue; }
      const d = wxData[loc.id];
      if (d && d.error && !d.wx) Weather.renderError(el, loc, d.error);
      else Weather.render(el, loc, d && d.wx ? d : null, { stale: d && d.error });
    }
    renderMoon();
    renderActions();
  }

  function renderMoon() {
    const loc = byId(slots.a);
    const d = loc && wxData[loc.id];
    try { Moon.render(loc, d && d.wx ? d.wx.timezone : null); } catch (e) { console.warn(e); }
  }

  async function refreshWeather() {
    await Promise.all(locations.map(async (loc) => {
      try {
        wxData[loc.id] = await Weather.load(loc);
      } catch (err) {
        const c = Weather.cached(loc);
        wxData[loc.id] = c ? { ...c, error: err } : { error: err };
      }
    }));
    lastRefresh = Date.now();
    renderPanels();
  }

  // ---------- pollen (filled by the data Action once a key is configured) ----------
  async function refreshPollen() {
    try { pollen = await Maps.getData("pollen.json"); } catch (e) { pollen = null; }
  }
  function pollenFor(loc) {
    if (!pollen || !pollen.locations) return null;
    const p = pollen.locations[loc.id];
    return p || null;
  }

  // ---------- news ----------
  // GDACS headlines start with the alert colour ("Green earthquake…"); the tag already shows it.
  const LEVEL_WORD = { Green: "low impact", Orange: "moderate", Red: "severe" };
  function cleanTitle(t) {
    const s = String(t || "").replace(/^(green|orange|red)\s+/i, "").replace(/^alert\s+(for\s+)?/i, "").replace(/\s+notification\b/i, "");
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  async function refreshNews() {
    const list = document.getElementById("newsList");
    try {
      const d = await Maps.getData("news.json");
      document.getElementById("newsMeta").textContent = Maps.ago(d.fetched);
      if (!d.items.length) { list.innerHTML = `<li class="muted">No significant events right now.</li>`; return; }
      list.innerHTML = d.items.map((n) => `<li><a href="${esc(n.link)}" target="_blank" rel="noopener">
        <div class="news-tags"><span class="tag ${esc(n.level)}" title="GDACS alert level: ${esc(n.level)}">${esc(n.type)} · ${LEVEL_WORD[n.level] || esc(n.level)}</span>${n.country ? `<span class="tag">${esc(n.country)}</span>` : ""}<span class="news-time">${Maps.ago(n.time)}</span></div>
        <div class="news-title">${esc(cleanTitle(n.title))}</div>
        ${n.summary && n.summary !== n.title ? `<div class="news-sum">${esc(n.summary)}</div>` : ""}
      </a></li>`).join("");
    } catch (e) {
      if (!list.children.length) list.innerHTML = `<li class="muted">News feed unavailable.</li>`;
    }
  }

  // ---------- maps ----------
  function safe(fn, metaId) {
    return fn().catch((e) => {
      console.warn(e);
      const m = document.getElementById(metaId);
      if (m && !m.textContent) m.textContent = "unavailable";
    });
  }
  const refreshData = () => Promise.all([
    safe(Maps.travel, "travelMeta"), safe(Maps.tropics, "tropicsMeta"), safe(Maps.fires, "firesMeta"),
    refreshNews(), refreshPollen().then(renderPanels),
  ]);
  const refreshQuakes = () => safe(Maps.quakes, "quakesMeta");

  function refreshAll() { refreshWeather(); refreshData(); refreshQuakes(); }

  // ---------- add-location dialog ----------
  let searchTimer = null;
  function renderSaved() {
    document.getElementById("savedList").innerHTML = locations.map((l) => `<li>
      <div><div>${esc(l.name)}</div><div class="s">${esc(l.admin || "")}${l.id === slots.a ? " · left panel" : l.id === slots.b ? " · right panel" : ""}</div></div>
      <span>
        <button class="pill" type="button" data-show="a" data-id="${esc(l.id)}" style="height:30px;padding:0 10px">Left</button>
        <button class="pill" type="button" data-show="b" data-id="${esc(l.id)}" style="height:30px;padding:0 10px">Right</button>
        ${locations.length > 1 ? `<button class="rm" type="button" data-rm="${esc(l.id)}" aria-label="Remove ${esc(l.name)}">×</button>` : ""}
      </span></li>`).join("");
  }

  async function search(q) {
    const res = document.getElementById("searchResults");
    if (q.trim().length < 2) { res.innerHTML = ""; return; }
    try {
      const zip = /^\d{5}$/.test(q.trim());
      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q.trim())}&count=8&language=en&format=json${zip ? "&countryCode=US" : ""}`;
      const d = await (await fetch(url)).json();
      const rs = d.results || [];
      res.innerHTML = rs.length ? rs.map((r, i) => `<li><button class="row" type="button" data-i="${i}">
        <div>${esc(r.name)}</div><div class="s">${esc([r.admin1, r.country].filter(Boolean).join(", "))}</div></button></li>`).join("")
        : `<li class="s">No matches</li>`;
      res._results = rs;
    } catch (e) {
      res.innerHTML = `<li class="s">Search unavailable</li>`;
    }
  }

  function addLocation(r) {
    const id = `g${r.id}`;
    if (!byId(id)) {
      locations.push({ id, name: r.name, admin: [r.admin1, r.country_code === "US" ? null : r.country].filter(Boolean).join(", "), lat: r.latitude, lon: r.longitude });
    }
    slots.b = id;
    ensureSlots();
    saveLocs();
    renderSaved();
    renderChips();
    refreshWeather();
  }

  function initDialog() {
    const dlg = document.getElementById("addDialog");
    const input = document.getElementById("searchInput");
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#addBtn")) return;
      input.value = "";
      document.getElementById("searchResults").innerHTML = "";
      renderSaved();
      dlg.showModal();
      setTimeout(() => input.focus(), 50);
    });
    input.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => search(input.value), 300); });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); search(input.value); } });
    document.getElementById("searchResults").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-i]");
      if (!b) return;
      addLocation(e.currentTarget._results[+b.dataset.i]);
      input.value = "";
      e.currentTarget.innerHTML = "";
    });
    document.getElementById("savedList").addEventListener("click", (e) => {
      const show = e.target.closest("[data-show]");
      const rm = e.target.closest("[data-rm]");
      if (show) {
        const other = show.dataset.show === "a" ? "b" : "a";
        if (slots[other] === show.dataset.id) slots[other] = slots[show.dataset.show];
        slots[show.dataset.show] = show.dataset.id;
      } else if (rm) {
        locations = locations.filter((l) => l.id !== rm.dataset.rm);
        ensureSlots();
      } else return;
      saveLocs(); renderSaved(); renderChips(); renderPanels();
    });
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  }

  // ---------- boot ----------
  function init() {
    ensureSlots();
    locations.forEach((l) => { const c = Weather.cached(l); if (c) wxData[l.id] = c; });
    renderChips();
    renderPanels();
    tick();
    Maps.init();
    initDialog();

    document.addEventListener("click", (e) => {
      if (e.target.closest("#updated")) { refreshAll(); return; }
      const b = e.target.closest(".wx-actions .chip");
      if (!b || b.dataset.id === slots.a || b.dataset.id === slots.b) return;
      slots.b = b.dataset.id;
      saveLocs(); renderChips(); renderPanels();
    });

    refreshAll();
    setInterval(tick, 20e3);
    setInterval(() => { if (!document.hidden) renderMoon(); }, 5 * 60e3);
    setInterval(() => { if (!document.hidden) refreshWeather(); }, WX_EVERY);
    setInterval(() => { if (!document.hidden) refreshData(); }, DATA_EVERY);
    setInterval(() => { if (!document.hidden) refreshQuakes(); }, QUAKE_EVERY);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && Date.now() - lastRefresh > 5 * 60e3) refreshAll();
    });
    window.addEventListener("resize", () => Maps.invalidateAll());

    if ("serviceWorker" in navigator) {
      const hadController = !!navigator.serviceWorker.controller;
      // When a new version of the app takes over, reload once so the new code runs.
      navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController) location.reload(); });
      navigator.serviceWorker.register("sw.js").then((reg) => {
        document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
      }).catch(() => {});
    }
  }

  window.App = { pollenFor };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
