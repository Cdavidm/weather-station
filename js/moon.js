/* Moon phase card: NASA photo-realistic frame for the current phase, illumination, age,
   next full/new moon, and moonrise/moonset for the left-panel city. */
(function () {
  // 60 frames, one per 1/60 of the synodic month (~11.8 h apart). Frame k shows phase k/60.
  // Source: NASA SVS "Moon Phase and Libration, 2027" (LRO LROC WAC + LOLA data), see img/moon/README.md.
  const FRAMES = 60;
  const SYNODIC = 29.530589;
  const HOUR = 3600e3;

  const phaseAt = (t) => SunCalc.getMoonIllumination(new Date(t)).phase;

  // Principal phases get their name for ±1 day; the rest are crescents/gibbous.
  function phaseName(p) {
    const tol = 1 / SYNODIC;
    const near = (x) => Math.min(Math.abs(p - x), 1 - Math.abs(p - x)) <= tol;
    if (near(0)) return "New moon";
    if (near(0.25)) return "First quarter";
    if (near(0.5)) return "Full moon";
    if (near(0.75)) return "Last quarter";
    if (p < 0.25) return "Waxing crescent";
    if (p < 0.5) return "Waxing gibbous";
    if (p < 0.75) return "Waning gibbous";
    return "Waning crescent";
  }

  // Next time phase passes `target` (0 = new, 0.5 = full): hourly scan, then 5-minute refine.
  function nextPhase(from, target) {
    const dist = (p) => ((p - target) % 1 + 1) % 1; // 0 right after the event, ~1 just before
    let t = from, prev = dist(phaseAt(t));
    for (let i = 0; i < 31 * 24; i++) {
      const t2 = t + HOUR, d = dist(phaseAt(t2));
      if (d < prev) {
        let a = t;
        for (let s = 0; s < 12; s++) { const m = a + 5 * 60e3; if (dist(phaseAt(m)) < 0.5) break; a = m; }
        return new Date(a);
      }
      t = t2; prev = d;
    }
    return null;
  }

  const fmt = (tz, o) => new Intl.DateTimeFormat("en-US", { timeZone: tz, ...o });
  const dateStr = (d, tz) => `${fmt(tz, { weekday: "short" }).format(d)} ${fmt(tz, { month: "short", day: "numeric" }).format(d)}`;
  const timeStr = (d, tz) => fmt(tz, { hour: "numeric", minute: "2-digit" }).format(d).replace(" AM", "a").replace(" PM", "p");

  // Moonrise/set for the location's calendar day containing `now`.
  function riseSet(loc, tz, now) {
    // SunCalc searches the 24 h from local midnight of the *device*; walk days and keep
    // the events that fall on today's date in the location's zone.
    const today = fmt(tz, { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    const out = {};
    for (const off of [-1, 0, 1]) {
      const r = SunCalc.getMoonTimes(new Date(now.getTime() + off * 24 * HOUR), loc.lat, loc.lon);
      for (const k of ["rise", "set"]) {
        if (r[k] && !out[k] && fmt(tz, { year: "numeric", month: "2-digit", day: "2-digit" }).format(r[k]) === today) out[k] = r[k];
      }
    }
    return out;
  }

  let lastKey = null;
  function render(loc, tz) {
    const el = document.getElementById("moonCard");
    if (!el) return;
    const now = new Date();
    tz = tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const ill = SunCalc.getMoonIllumination(now);
    const frame = Math.round(ill.phase * FRAMES) % FRAMES;
    const name = phaseName(ill.phase);
    const age = ill.phase * SYNODIC;
    const full = nextPhase(now.getTime(), 0.5), nu = nextPhase(now.getTime(), 0);
    const rs = loc ? riseSet(loc, tz, now) : {};
    const key = [frame, name, Math.round(ill.fraction * 100), loc && loc.id, rs.rise && rs.rise.getTime(), rs.set && rs.set.getTime(), full && full.toDateString()].join("|");
    if (key === lastKey) return;
    lastKey = key;

    const src = `img/moon/moon-${String(frame).padStart(2, "0")}.jpg`;
    const events = [[full, "Full"], [nu, "New"]].filter((e) => e[0]).sort((a, b) => a[0] - b[0]);
    const esc = Weather.esc;
    el.innerHTML = `
      <div class="moon-photo"><img src="${src}" alt="${name}, ${Math.round(ill.fraction * 100)}% illuminated" decoding="async"></div>
      <div class="moon-info">
        <h2>Moon</h2>
        <div class="moon-name">${name}</div>
        <div class="moon-sub">${Math.round(ill.fraction * 100)}% lit · day ${age.toFixed(1)}</div>
        <dl class="moon-rows">
          ${events.map(([d, k]) => `<dt>${k}</dt><dd>${dateStr(d, tz)}</dd>`).join("")}
          ${loc ? `<dt>Rise</dt><dd>${rs.rise ? timeStr(rs.rise, tz) : "—"}<span class="muted"> · set </span>${rs.set ? timeStr(rs.set, tz) : "—"}</dd>` : ""}
        </dl>
        ${loc ? `<div class="moon-loc">Times for ${esc(loc.name)}</div>` : ""}
      </div>`;
  }

  window.Moon = { render, phaseName, nextPhase };
})();
