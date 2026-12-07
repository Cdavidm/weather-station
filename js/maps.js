/* The four map tiles: travel advisories, tropical tracker, earthquakes, fire & smoke (CA/NC). */
(function () {
  const esc = (s) => Weather.esc(s == null ? "" : s);
  // Self-hosted vector basemap (Natural Earth, public domain): no tile service, no key.
  const BASE_STYLE = { fillColor: "#1E1E23", fillOpacity: 1, color: "#34343C", weight: 0.6, interactive: false };
  const LEVEL_COLORS = { 1: "#4F7DA8", 2: "#D2BE5A", 3: "#D88A45", 4: "#C0504D" };
  const LEVEL_NAMES = { 1: "Exercise normal precautions", 2: "Exercise increased caution", 3: "Reconsider travel", 4: "Do not travel" };

  const maps = {};       // id -> Leaflet map
  const layers = {};     // id -> layer group
  const state = {};      // tile -> data for the side panel

  function mkMap(id, opts = {}) {
    const m = L.map(id, {
      zoomControl: false, attributionControl: true, dragging: false, touchZoom: false, scrollWheelZoom: false,
      doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false, zoomSnap: 0.25,
      worldCopyJump: false, preferCanvas: true, ...opts,
    });
    m.attributionControl.setPrefix(false);
    m.createPane("base").style.zIndex = 250;
    if (opts.tiles !== false) {
      m.attributionControl.addAttribution("Natural Earth");
      getCountries().then((c) => {
        L.geoJSON(c, { pane: "base", style: BASE_STYLE }).addTo(m);
        if (opts.usStates) getUsStates().then((u) => L.geoJSON(u, { pane: "base", style: { ...BASE_STYLE, fillColor: "#1A1A1F", color: "#3A3A44" } }).addTo(m));
      }).catch(() => {});
    }
    layers[id] = L.layerGroup().addTo(m);
    maps[id] = m;
    return m;
  }

  async function getData(name) {
    const r = await fetch(`data/${name}?t=${Math.floor(Date.now() / 300000)}`);
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
    return r.json();
  }

  const ago = (iso) => {
    const ms = Date.now() - new Date(iso).getTime();
    if (isNaN(ms)) return "";
    const h = ms / 3600e3;
    if (h < 1) return `${Math.max(1, Math.round(h * 60))}m ago`;
    if (h < 48) return `${Math.round(h)}h ago`;
    return `${Math.round(h / 24)}d ago`;
  };

  let countriesP = null, usStatesP = null;
  const getCountries = () => (countriesP = countriesP || getData("countries.geojson"));
  const getUsStates = () => (usStatesP = usStatesP || getData("us-states.geojson"));

  // ------------------------------------------------------------ travel advisories
  let countries = null;
  async function travel() {
    const id = "mapTravel";
    if (!maps[id]) {
      const m = mkMap(id, { tiles: false, minZoom: 0.5, maxBounds: [[-70, -200], [85, 200]] });
      m.setView([22, 10], 0.75);
      document.getElementById("travelLegend").innerHTML = [1, 2, 3, 4]
        .map((l) => `<span><i style="background:${LEVEL_COLORS[l]}"></i>L${l}</span>`).join("") +
        '<span><i style="background:#2A2A30"></i>No advisory</span>';
    }
    const m = maps[id];
    if (!countries) countries = await getCountries();
    const data = await getData("travel.json");
    const byIso = {}, byName = {};
    for (const a of data.advisories) {
      if (a.iso3) byIso[a.iso3] = a;
      byName[a.name.toLowerCase()] = a;
    }
    const match = (p) => {
      // Natural Earth's "Palestine" covers State's separate Gaza and West Bank advisories: show the stricter.
      if (p.iso3 === "PSE") return [byIso.XGZ, byIso.XWB].filter(Boolean).sort((a, b) => b.level - a.level)[0] || null;
      for (const c of [p.iso3, ...p.codes]) if (byIso[c]) return byIso[c];
      return byName[p.name.toLowerCase()] || null;
    };
    layers[id].clearLayers();
    L.geoJSON(countries, {
      style: (f) => {
        if (f.properties.iso3 === "USA") return { fillColor: "#3A3A42", fillOpacity: 1, color: "#0D0D0F", weight: 0.5 };
        const a = match(f.properties);
        return { fillColor: a ? LEVEL_COLORS[a.level] : "#2A2A30", fillOpacity: a ? 0.85 : 1, color: "#0D0D0F", weight: 0.5 };
      },
      onEachFeature: (f, layer) => {
        const a = match(f.properties);
        const body = a
          ? `<b>${esc(a.name)}</b><br>Level ${a.level}: ${LEVEL_NAMES[a.level]}<br><span class="muted small">Updated ${esc(a.updated)}</span><br><a href="${esc(a.link)}" target="_blank" rel="noopener">Read advisory</a>`
          : `<b>${esc(f.properties.name)}</b><br><span class="muted">${f.properties.iso3 === "USA" ? "United States" : "No advisory listed"}</span>`;
        layer.bindPopup(body);
      },
    }).addTo(layers[id]);

    const counts = { 1: 0, 2: 0, 3: 0, 4: 0 };
    data.advisories.forEach((a) => counts[a.level] = (counts[a.level] || 0) + 1);
    document.getElementById("travelMeta").textContent = `L4 ${counts[4]} · L3 ${counts[3]} · ${ago(data.fetched)}`;
    state.travel = data;
  }

  function travelSide() {
    const d = state.travel;
    if (!d) return "";
    const recent = [...d.advisories].sort((a, b) => new Date(b.updated) - new Date(a.updated)).slice(0, 15);
    const l4 = d.advisories.filter((a) => a.level === 4).map((a) => esc(a.name)).sort().join(", ");
    return `<h4>Recently updated</h4><ul>${recent.map((a) => `<li><a href="${esc(a.link)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none"><b>${esc(a.name)}</b> <span style="color:${LEVEL_COLORS[a.level]}">L${a.level}</span><div class="s">${esc(a.updated)}</div></a></li>`).join("")}</ul>
      <h4>Level 4: Do not travel</h4><p>${l4}</p>
      <p class="small">Source: U.S. Department of State advisory feed. Tap a country for details.</p>`;
  }

  // ------------------------------------------------------------ tropical tracker (NHC)
  async function tropics() {
    const id = "mapTropics";
    if (!maps[id]) mkMap(id).setView([20, -95], 1.75);
    const data = await getData("tropics.json");
    const g = layers[id];
    g.clearLayers();
    const bounds = [];
    for (const s of data.storms) {
      for (const ring of s.cone) {
        L.polygon(ring.map(([x, y]) => [y, x]), { color: "#C08AB2", weight: 1, fillColor: "#8A4A78", fillOpacity: 0.25 }).addTo(g);
      }
      if (s.track.length) L.polyline(s.track.map(([x, y]) => [y, x]), { color: "#F4F1ED", weight: 1, dashArray: "3 3" }).addTo(g);
      if (s.lat != null) {
        L.circleMarker([s.lat, s.lon], { radius: 6, color: "#F4F1ED", weight: 2, fillColor: "#C0504D", fillOpacity: 1 })
          .bindTooltip(`${esc(s.classification || "")} ${esc(s.name)}`, { permanent: true, direction: "top", offset: [0, -6] })
          .bindPopup(`<b>${esc(s.name)}</b><br>${esc(s.intensity_kt)} kt · ${esc(s.pressure_mb)} mb<br>Moving ${esc(s.movement)}${s.link ? `<br><a href="${esc(s.link)}" target="_blank" rel="noopener">NHC advisory</a>` : ""}`)
          .addTo(g);
        bounds.push([s.lat, s.lon]);
      }
    }
    const note = document.getElementById("tropicsNote");
    if (!data.storms.length) {
      const mo = new Date().getMonth();
      note.textContent = mo >= 5 && mo <= 10 ? "No active Atlantic or East Pacific storms." : "No active storms. Atlantic season runs Jun 1 – Nov 30.";
    } else note.textContent = "";
    document.getElementById("tropicsMeta").textContent = `${data.storms.length || "No"} active · ${ago(data.fetched)}`;
    state.tropics = data;
  }

  function tropicsSide() {
    const d = state.tropics;
    if (!d) return "";
    if (!d.storms.length) return `<h4>Active storms</h4><p>None in the Atlantic, East or Central Pacific right now.</p><p class="small">Source: NOAA National Hurricane Center.</p>`;
    return `<h4>Active storms</h4><ul>${d.storms.map((s) => `<li><b>${esc(s.classification)} ${esc(s.name)}</b><div class="s">${esc(s.intensity_kt)} kt · ${esc(s.pressure_mb)} mb · moving ${esc(s.movement)}</div>${s.link ? `<a href="${esc(s.link)}" target="_blank" rel="noopener" style="color:var(--plum-soft)">NHC advisory</a>` : ""}</li>`).join("")}</ul><p class="small">Source: NOAA National Hurricane Center.</p>`;
  }

  // ------------------------------------------------------------ earthquakes (USGS, live)
  async function quakes() {
    const id = "mapQuakes";
    if (!maps[id]) mkMap(id).setView([25, -140], 0.75);
    const r = await fetch("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson", { cache: "no-store" });
    if (!r.ok) throw new Error("USGS HTTP " + r.status);
    const data = await r.json();
    const g = layers[id];
    g.clearLayers();
    const feats = data.features.filter((f) => f.properties.mag != null).sort((a, b) => a.properties.mag - b.properties.mag);
    for (const f of feats) {
      const p = f.properties, [lon, lat] = f.geometry.coordinates;
      const ageH = (Date.now() - p.time) / 3600e3;
      const col = ageH < 24 ? "#C0504D" : ageH < 72 ? "#D88A45" : "#C08AB2";
      L.circleMarker([lat, lon], { radius: Math.max(1.5, (p.mag - 2) * 2.2), color: col, weight: 1, fillColor: col, fillOpacity: ageH < 24 ? 0.7 : 0.35 })
        .bindPopup(`<b>M${p.mag.toFixed(1)}</b> ${esc(p.place)}<br>${new Date(p.time).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}<br><a href="${esc(p.url)}" target="_blank" rel="noopener">USGS details</a>`)
        .addTo(g);
    }
    const big = feats.filter((f) => f.properties.mag >= 6).length;
    const day = feats.filter((f) => Date.now() - f.properties.time < 864e5).length;
    document.getElementById("quakesMeta").textContent = `${day} today · ${big} M6+ this week`;
    state.quakes = feats;
  }

  function quakesSide() {
    const f = state.quakes;
    if (!f) return "";
    const top = [...f].sort((a, b) => b.properties.mag - a.properties.mag).slice(0, 12);
    const local = f.filter((q) => /\bCA\b|California|North Carolina|\bNC\b/.test(q.properties.place || "")).sort((a, b) => b.properties.time - a.properties.time).slice(0, 8);
    const li = (q) => `<li><a href="${esc(q.properties.url)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none"><b>M${q.properties.mag.toFixed(1)}</b> ${esc(q.properties.place)}<div class="s">${ago(new Date(q.properties.time).toISOString())}</div></a></li>`;
    return `<h4>Largest this week</h4><ul>${top.map(li).join("")}</ul>
      <h4>California &amp; North Carolina</h4><ul>${local.length ? local.map(li).join("") : "<li class='s'>None M2.5+ this week</li>"}</ul>
      <p class="small">Red: last 24 h · orange: 1–3 days · plum: older. Source: USGS, M2.5+ past 7 days.</p>`;
  }

  // ------------------------------------------------------------ fire & smoke (CA, NC)
  let states = null;
  const SMOKE = { Light: 0.18, Medium: 0.32, Heavy: 0.5 };
  async function fires() {
    if (!states) states = await getData("states.geojson");
    const data = await getData("fires.json");
    for (const [id, code] of [["mapFireCA", "US-CA"], ["mapFireNC", "US-NC"]]) {
      const st = code.slice(3);
      if (!maps[id]) mkMap(id, { usStates: true });
      const m = maps[id], g = layers[id];
      g.clearLayers();
      const outline = L.geoJSON(states.features.find((f) => f.properties.code === code), {
        style: { color: "#8A4A78", weight: 1.2, fill: false },
      }).addTo(g);
      m._home = outline.getBounds();
      m.fitBounds(m._home, { padding: [4, 4] });
      for (const p of data.smoke.filter((s) => s.states.includes(st))) {
        L.polygon(p.ring.map(([x, y]) => [y, x]), { stroke: false, fillColor: "#9A9AA0", fillOpacity: SMOKE[p.density] || 0.2, interactive: false }).addTo(g);
      }
      for (const h of data.hotspots.filter((x) => x.state === st)) {
        L.circleMarker([h.lat, h.lon], { radius: 1.8, stroke: false, fillColor: "#E06A3B", fillOpacity: 0.9, interactive: false }).addTo(g);
      }
      for (const f of data.incidents.filter((x) => x.state === st)) {
        const r = f.acres ? Math.min(12, 3 + Math.log10(Math.max(1, f.acres)) * 2) : 3;
        L.circleMarker([f.lat, f.lon], { radius: r, color: "#F4F1ED", weight: 1, fillColor: "#D88A45", fillOpacity: 0.85 })
          .bindPopup(`<b>${esc(f.name)} Fire</b><br>${f.county ? esc(f.county) + " County · " : ""}${f.acres != null ? Math.round(f.acres).toLocaleString() + " acres" : "size unknown"}${f.contained != null ? ` · ${f.contained}% contained` : ""}<br><span class="muted small">Discovered ${f.discovered ? new Date(f.discovered).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "—"}</span>`)
          .addTo(g);
      }
    }
    const inc = (s) => data.incidents.filter((x) => x.state === s).length;
    const smk = (s) => data.smoke.some((p) => p.states.includes(s));
    document.getElementById("firesMeta").textContent = `${inc("CA")} CA · ${inc("NC")} NC`;
    state.fires = data;
  }

  function firesSide() {
    const d = state.fires;
    if (!d) return "";
    const list = (st) => {
      const xs = d.incidents.filter((x) => x.state === st).slice(0, 12);
      return xs.length ? xs.map((f) => `<li><b>${esc(f.name)}</b><div class="s">${f.county ? esc(f.county) + " Co. · " : ""}${f.acres != null ? Math.round(f.acres).toLocaleString() + " ac" : "size n/a"}${f.contained != null ? ` · ${f.contained}% contained` : ""}</div></li>`).join("") : "<li class='s'>No active wildfire incidents</li>";
    };
    const smoke = (st) => {
      const ps = d.smoke.filter((p) => p.states.includes(st));
      if (!ps.length) return "No smoke plumes detected";
      const worst = ps.some((p) => p.density === "Heavy") ? "Heavy" : ps.some((p) => p.density === "Medium") ? "Medium" : "Light";
      return `${worst} smoke detected nearby`;
    };
    const hs = (st) => d.hotspots.filter((h) => h.state === st).length;
    return `<h4>California</h4><p>${smoke("CA")} · ${hs("CA")} satellite heat detections</p><ul>${list("CA")}</ul>
      <h4>North Carolina</h4><p>${smoke("NC")} · ${hs("NC")} satellite heat detections</p><ul>${list("NC")}</ul>
      <p class="small">Orange circles: wildfire incidents (NIFC), sized by acreage. Red dots: satellite fire detections (NOAA HMS${d.hotspots_date ? ", " + d.hotspots_date : ""}). Gray: smoke plumes${d.smoke_date ? " (" + d.smoke_date + ")" : ""}.</p>`;
  }

  // ------------------------------------------------------------ expand / collapse
  const SIDES = { travel: travelSide, tropics: tropicsSide, quakes: quakesSide, fires: firesSide };
  let expanded = null;

  function tileMaps(tile) { return [...tile.querySelectorAll(".map[id]")].map((e) => maps[e.id]).filter(Boolean); }
  function setInteractive(m, on) {
    for (const h of ["dragging", "touchZoom", "doubleClickZoom"]) on ? m[h].enable() : m[h].disable();
    if (on && !m._zc) m._zc = L.control.zoom({ position: "bottomright" }).addTo(m);
    if (!on && m._zc) { m._zc.remove(); m._zc = null; }
  }

  function expand(tile) {
    if (expanded) collapse();
    const overlay = document.getElementById("overlay");
    expanded = { tile, parent: tile.parentNode, next: tile.nextSibling };
    document.getElementById("overlayBody").appendChild(tile);
    document.getElementById("overlaySide").innerHTML = SIDES[tile.dataset.tile]();
    overlay.hidden = false;
    requestAnimationFrame(() => tileMaps(tile).forEach((m) => {
      m.invalidateSize();
      setInteractive(m, true);
      if (tile.dataset.tile === "travel") m.setView([25, 10], 2);
      if (tile.dataset.tile === "quakes") m.setView([25, -150], 2);
      if (tile.dataset.tile === "tropics") m.setView([22, -90], 3);
      if (m._home) m.fitBounds(m._home, { padding: [10, 10] });
    }));
  }

  function collapse() {
    if (!expanded) return;
    const { tile, parent, next } = expanded;
    parent.insertBefore(tile, next);
    document.getElementById("overlay").hidden = true;
    expanded = null;
    requestAnimationFrame(() => tileMaps(tile).forEach((m) => {
      m.closePopup();
      setInteractive(m, false);
      m.invalidateSize();
      if (tile.dataset.tile === "travel") m.setView([22, 10], 0.75);
      if (tile.dataset.tile === "quakes") m.setView([25, -140], 0.75);
      if (tile.dataset.tile === "tropics") m.setView([20, -95], 1.75);
      if (m._home) m.fitBounds(m._home, { padding: [4, 4] });
    }));
  }

  function init() {
    document.querySelectorAll(".tile .expand").forEach((b) => b.addEventListener("click", () => expand(b.closest(".tile"))));
    document.getElementById("overlayClose").addEventListener("click", collapse);
  }

  function invalidateAll() { Object.values(maps).forEach((m) => m.invalidateSize()); }

  window.Maps = { init, travel, tropics, quakes, fires, invalidateAll, getData, ago };
})();
