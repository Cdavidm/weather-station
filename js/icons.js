/* Thin-line weather icons (24x24, stroke = currentColor) and WMO weather-code lookup. */
(function () {
  const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>';
  const MOON = '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>';
  const CLOUD = '<path d="M7 18h10.5a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6 1.2A3.5 3.5 0 0 0 7 18z"/>';
  const CLOUD_UP = '<path d="M7 15h10.5a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6 1.2A3.5 3.5 0 0 0 7 15z"/>';
  const PSUN = '<path d="M8 3v1.2M3.5 8h1.2M4.8 4.8l.9.9M11.2 4.8l-.9.9"/><path d="M5.6 10.2A3 3 0 1 1 10.7 7"/><path d="M9 20h9a3.5 3.5 0 0 0 .3-7 4.8 4.8 0 0 0-9.2 1A3 3 0 0 0 9 20z"/>';
  const PMOON = '<path d="M10.5 6.8A4 4 0 0 1 5 2.5a4.2 4.2 0 1 0 5.5 4.3z"/><path d="M9 20h9a3.5 3.5 0 0 0 .3-7 4.8 4.8 0 0 0-9.2 1A3 3 0 0 0 9 20z"/>';
  const RAIN = CLOUD_UP + '<path d="M9 18l-1 3M13 18l-1 3M17 18l-1 3"/>';
  const DRIZZLE = CLOUD_UP + '<path d="M9 18.5v1M13 18.5v1M17 18.5v1M11 21v.5M15 21v.5"/>';
  const SNOW = CLOUD_UP + '<path d="M9 18.5v.01M13 19v.01M17 18.5v.01M11 21.5v.01M15 21.5v.01" stroke-width="2.2"/>';
  const SLEET = CLOUD_UP + '<path d="M9 18l-1 3M17 18l-1 3"/><path d="M13 19.5v.01" stroke-width="2.2"/>';
  const THUNDER = CLOUD_UP + '<path d="M13 15.5l-2 3.5h3l-2 3.5"/>';
  const FOG = '<path d="M4 9h16M3 13h18M5 17h14"/>';
  const WIND = '<path d="M3 9h11a3 3 0 1 0-3-3M3 15h15a3 3 0 1 1-3 3M3 12h8"/>';
  const SUNRISE = '<path d="M5 18a7 7 0 0 1 14 0M3 21h18M12 3v5M9.5 5.5L12 3l2.5 2.5"/>';
  const SUNSET = '<path d="M5 18a7 7 0 0 1 14 0M3 21h18M12 3v5M9.5 5.5L12 8l2.5-2.5"/>';
  const GOLDEN = '<circle cx="12" cy="15" r="4"/><path d="M3 21h18M12 6v2M5.6 9.6l1.4 1.4M18.4 9.6L17 11M2.5 15h2M19.5 15h2"/>';
  const DROP = '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>';
  const LEAF = '<path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14zM5 19l7-7"/>';
  const UV = SUN;
  const AIR = '<path d="M3 8h10a2.5 2.5 0 1 0-2.5-2.5M3 16h13a2.5 2.5 0 1 1-2.5 2.5M3 12h16"/>';

  const svg = (p, cls) => `<svg viewBox="0 0 24 24" aria-hidden="true"${cls ? ` class="${cls}"` : ""}>${p}</svg>`;

  // WMO code -> [description, dayIcon, nightIcon]
  const WMO = {
    0: ["Clear", SUN, MOON], 1: ["Mostly clear", SUN, MOON], 2: ["Partly cloudy", PSUN, PMOON], 3: ["Overcast", CLOUD, CLOUD],
    45: ["Fog", FOG, FOG], 48: ["Freezing fog", FOG, FOG],
    51: ["Light drizzle", DRIZZLE, DRIZZLE], 53: ["Drizzle", DRIZZLE, DRIZZLE], 55: ["Heavy drizzle", DRIZZLE, DRIZZLE],
    56: ["Freezing drizzle", SLEET, SLEET], 57: ["Freezing drizzle", SLEET, SLEET],
    61: ["Light rain", RAIN, RAIN], 63: ["Rain", RAIN, RAIN], 65: ["Heavy rain", RAIN, RAIN],
    66: ["Freezing rain", SLEET, SLEET], 67: ["Freezing rain", SLEET, SLEET],
    71: ["Light snow", SNOW, SNOW], 73: ["Snow", SNOW, SNOW], 75: ["Heavy snow", SNOW, SNOW], 77: ["Snow grains", SNOW, SNOW],
    80: ["Light showers", RAIN, RAIN], 81: ["Showers", RAIN, RAIN], 82: ["Heavy showers", RAIN, RAIN],
    85: ["Snow showers", SNOW, SNOW], 86: ["Heavy snow showers", SNOW, SNOW],
    95: ["Thunderstorms", THUNDER, THUNDER], 96: ["Thunderstorms, hail", THUNDER, THUNDER], 99: ["Severe thunderstorms", THUNDER, THUNDER],
  };

  window.Icons = {
    svg,
    wx(code, isDay = true) {
      const w = WMO[code] || ["—", CLOUD, CLOUD];
      return svg(isDay ? w[1] : w[2]);
    },
    desc(code) { return (WMO[code] || ["—"])[0]; },
    sunrise: svg(SUNRISE), sunset: svg(SUNSET), golden: svg(GOLDEN), wind: svg(WIND),
    drop: svg(DROP), leaf: svg(LEAF), uv: svg(UV), air: svg(AIR),
    // Moon drawn from phase (0 new, .25 first quarter, .5 full, .75 last quarter)
    moon(phase) {
      const r = 9, cx = 12, cy = 12;
      const lit = "#F4F1ED", dark = "#2A2A30";
      const k = Math.cos(2 * Math.PI * phase); // 1 at new, -1 at full
      const waxing = phase < 0.5;
      const rx = Math.abs(k) * r;
      // Terminator ellipse; outer limb semicircle on the lit side.
      const sweepLimb = waxing ? 1 : 0;
      const sweepTerm = k > 0 ? (waxing ? 0 : 1) : (waxing ? 1 : 0);
      const d = `M${cx} ${cy - r} A${r} ${r} 0 0 ${sweepLimb} ${cx} ${cy + r} A${rx} ${r} 0 0 ${sweepTerm} ${cx} ${cy - r}Z`;
      return `<svg viewBox="0 0 24 24" aria-hidden="true" style="stroke:none"><circle cx="${cx}" cy="${cy}" r="${r}" fill="${dark}" stroke="#6B6B70" stroke-width="1"/><path d="${d}" fill="${lit}"/></svg>`;
    },
    moonName(phase) {
      const names = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
      return names[Math.round(phase * 8) % 8];
    },
  };
})();
