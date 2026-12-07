#!/usr/bin/env python3
"""Fetch the feeds that browsers can't read directly and write small JSON files to data/.

Runs in a scheduled GitHub Action. Standard library only. Each feed is fetched
independently, so one failing source never blocks the others; a failed feed
keeps its previous file and records the error in data/status.json.
"""
import csv
import datetime as dt
import html
import io
import json
import os
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
UA = "weather-station-dashboard/1.0 (GitHub Actions)"
NOW = dt.datetime.now(dt.timezone.utc)


def get(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def head(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}, method="GET")
    with urllib.request.urlopen(req, timeout=30) as r:
        return dict(r.headers)


def write(name, obj):
    path = os.path.join(DATA, name)
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, path)


def strip_html(s, limit=None):
    s = re.sub(r"<[^>]+>", " ", s or "")
    s = html.unescape(s)
    s = re.sub(r"\s+", " ", s).strip()
    if limit and len(s) > limit:
        cut = s[:limit]
        # end on a sentence if one finishes reasonably late, else on a word
        dot = cut.rfind(". ")
        s = cut[: dot + 1] if dot > limit * 0.5 else cut.rsplit(" ", 1)[0] + "…"
    return s


# ---------------------------------------------------------------- travel advisories
def travel():
    raw = get("https://travel.state.gov/_res/rss/TAsTWs.xml")
    root = ET.fromstring(raw)
    out = []
    for item in root.iter("item"):
        title = (item.findtext("title") or "").strip()
        link = (item.findtext("link") or "").strip()
        level = None
        tag = None
        for c in item.findall("category"):
            dom = c.get("domain")
            if dom == "Threat-Level":
                m = re.search(r"Level\s*(\d)", c.text or "")
                level = int(m.group(1)) if m else None
            elif dom == "Country-Tag":
                tag = (c.text or "").strip()
        if level is None:
            m = re.search(r"Level\s*(\d)", title)
            level = int(m.group(1)) if m else None
        m = re.search(r"destination\.([a-z]{3})\.html", link)
        iso3 = m.group(1).upper() if m else None
        name = re.sub(r"\s*-\s*Level\s*\d.*$", "", title).strip()
        out.append({
            "name": name,
            "level": level,
            "iso3": iso3,
            "fips": tag,
            "link": link,
            "updated": (item.findtext("pubDate") or "").strip(),
        })
    if len(out) < 100:
        raise RuntimeError(f"only {len(out)} advisories parsed")
    # Record whether State's page could be framed (informational).
    frame = None
    try:
        h = head("https://travel.state.gov/en/international-travel/travel-advisories.html")
        frame = {
            "x_frame_options": h.get("X-Frame-Options") or h.get("x-frame-options"),
            "csp": h.get("Content-Security-Policy") or h.get("content-security-policy"),
        }
    except Exception as e:  # noqa: BLE001
        frame = {"error": str(e)[:200]}
    write("travel.json", {"fetched": NOW.isoformat(), "advisories": out, "embed_check": frame})
    return f"{len(out)} advisories"


# ---------------------------------------------------------------- disaster news (GDACS)
GDACS_TYPES = {"EQ": "Earthquake", "TC": "Tropical cyclone", "FL": "Flood", "VO": "Volcano",
               "DR": "Drought", "WF": "Wildfire", "TS": "Tsunami"}


def news():
    raw = get("https://www.gdacs.org/xml/rss.xml")
    root = ET.fromstring(raw)
    ns = {"gdacs": "http://www.gdacs.org", "geo": "http://www.w3.org/2003/01/geo/wgs84_pos#"}
    items = []
    for it in root.iter("item"):
        def g(tag):
            return (it.findtext(tag, namespaces=ns) or "").strip()
        etype = g("gdacs:eventtype")
        level = g("gdacs:alertlevel") or "Green"
        pub = g("pubDate")
        try:
            when = dt.datetime.strptime(pub[:25], "%a, %d %b %Y %H:%M:%S").replace(tzinfo=dt.timezone.utc)
        except ValueError:
            when = NOW
        age_h = (NOW - when).total_seconds() / 3600
        is_current = g("gdacs:iscurrent").lower() != "false"
        # Keep significant events: orange/red within 10 days, green within 7 days
        # (drought is slow-moving and noisy, so only orange/red).
        # Green wildfire/drought notices are routine (mostly seasonal burning), so skip them.
        if level == "Green" and (age_h > 168 or etype in ("DR", "WF")):
            continue
        if age_h > 240 or not is_current and age_h > 72:
            continue
        lat = g("geo:Point/geo:lat") or g("geo:lat")
        lon = g("geo:Point/geo:long") or g("geo:long")
        items.append({
            "title": re.sub(r"\s+\d{1,2}/\d{1,2}/\d{4}.*$", "", strip_html(g("title"))),
            "summary": strip_html(g("description"), 220),
            "type": GDACS_TYPES.get(etype, etype),
            "level": level,
            "country": g("gdacs:country"),
            "time": when.isoformat(),
            "link": g("link"),
            "lat": float(lat) if lat else None,
            "lon": float(lon) if lon else None,
        })
    rank = {"Red": 0, "Orange": 1, "Green": 2}
    items.sort(key=lambda x: (rank.get(x["level"], 3), -dt.datetime.fromisoformat(x["time"]).timestamp()))
    write("news.json", {"fetched": NOW.isoformat(), "items": items[:20]})
    return f"{len(items)} events"


# ---------------------------------------------------------------- fires + smoke (CA, NC)
STATES = {"US-CA": "CA", "US-NC": "NC"}


def load_states():
    with open(os.path.join(DATA, "states.geojson")) as f:
        fc = json.load(f)
    polys = {}
    for feat in fc["features"]:
        g = feat["geometry"]
        rings = [g["coordinates"][0]] if g["type"] == "Polygon" else [p[0] for p in g["coordinates"]]
        polys[STATES[feat["properties"]["code"]]] = rings
    return polys


def in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-12) + xi:
            inside = not inside
        j = i
    return inside


def which_state(lon, lat, polys):
    for st, rings in polys.items():
        if any(in_ring(lon, lat, r) for r in rings):
            return st
    return None


def bbox_of(rings, pad=1.0):
    xs = [p[0] for r in rings for p in r]
    ys = [p[1] for r in rings for p in r]
    return (min(xs) - pad, min(ys) - pad, max(xs) + pad, max(ys) + pad)


def fires():
    polys = load_states()
    result = {"fetched": NOW.isoformat(), "incidents": [], "hotspots": [], "smoke": [], "errors": []}

    # 1) NIFC WFIGS current wildfire incidents
    try:
        q = ("https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/"
             "WFIGS_Incident_Locations_Current/FeatureServer/0/query?"
             "where=" + urllib.request.quote("POOState IN ('US-CA','US-NC') AND IncidentTypeCategory='WF'") +
             "&outFields=IncidentName,POOState,IncidentSize,PercentContained,FireDiscoveryDateTime,ModifiedOnDateTime_dt,POOCounty"
             "&f=geojson")
        fc = json.loads(get(q))
        for feat in fc.get("features", []):
            p = feat["properties"]
            lon, lat = feat["geometry"]["coordinates"][:2]
            def ms(v):
                return dt.datetime.fromtimestamp(v / 1000, dt.timezone.utc).isoformat() if isinstance(v, (int, float)) else v
            disc = p.get("FireDiscoveryDateTime")
            age_d = (NOW.timestamp() - disc / 1000) / 86400 if isinstance(disc, (int, float)) else 999
            size = p.get("IncidentSize") or 0
            cont = p.get("PercentContained")
            # WFIGS "current" keeps many stale records; keep fires that are plausibly still active.
            if cont is not None and cont >= 100:
                continue
            if not (age_d <= 14 or (size >= 1000 and age_d <= 60)):
                continue
            result["incidents"].append({
                "name": (p.get("IncidentName") or "").title(),
                "state": STATES.get(p.get("POOState"), p.get("POOState")),
                "county": p.get("POOCounty"),
                "acres": p.get("IncidentSize"),
                "contained": p.get("PercentContained"),
                "discovered": ms(p.get("FireDiscoveryDateTime")),
                "lat": round(lat, 4), "lon": round(lon, 4),
            })
        result["incidents"].sort(key=lambda x: -(x["acres"] or 0))
    except Exception as e:  # noqa: BLE001
        result["errors"].append(f"NIFC: {e}"[:200])

    # 2) NOAA HMS satellite fire detections and smoke plumes (today, else yesterday)
    for days_back in (0, 1):
        day = NOW - dt.timedelta(days=days_back)
        ymd = day.strftime("%Y%m%d")
        base = "https://satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS"
        try:
            txt = get(f"{base}/Fire_Points/Text/{day:%Y}/{day:%m}/hms_fire{ymd}.txt").decode("utf-8", "replace")
            rdr = csv.reader(io.StringIO(txt))
            header = [h.strip().lower() for h in next(rdr)]
            ilon, ilat = header.index("lon"), header.index("lat")
            ifrp = next((i for i, h in enumerate(header) if "frp" in h or "radiative" in h), None)
            pts = []
            for row in rdr:
                try:
                    lon, lat = float(row[ilon]), float(row[ilat])
                except (ValueError, IndexError):
                    continue
                st = which_state(lon, lat, polys)
                if st:
                    frp = None
                    if ifrp is not None:
                        try:
                            frp = float(row[ifrp])
                        except (ValueError, IndexError):
                            pass
                    pts.append({"lat": round(lat, 3), "lon": round(lon, 3), "state": st, "frp": frp})
            result["hotspots"] = pts
            result["hotspots_date"] = day.strftime("%Y-%m-%d")
            break
        except Exception as e:  # noqa: BLE001
            if days_back == 1:
                result["errors"].append(f"HMS fire: {e}"[:200])

    boxes = {st: bbox_of(r, pad=2.5) for st, r in polys.items()}
    for days_back in (0, 1):
        day = NOW - dt.timedelta(days=days_back)
        ymd = day.strftime("%Y%m%d")
        try:
            kml = get(f"https://satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS/Smoke_Polygons/KML/{day:%Y}/{day:%m}/hms_smoke{ymd}.kml")
            root = ET.fromstring(kml)
            plumes = []
            for pm in root.iter():
                if not pm.tag.endswith("Placemark"):
                    continue
                text = " ".join(t for t in pm.itertext()).lower()
                density = "Heavy" if "heavy" in text else "Medium" if "medium" in text else "Light"
                for coords in (e for e in pm.iter() if e.tag.endswith("coordinates")):
                    ring = []
                    for tok in (coords.text or "").split():
                        parts = tok.split(",")
                        if len(parts) >= 2:
                            ring.append([round(float(parts[0]), 3), round(float(parts[1]), 3)])
                    if len(ring) < 4:
                        continue
                    rb = bbox_of([ring], pad=0)
                    hit = [st for st, b in boxes.items()
                           if not (rb[2] < b[0] or rb[0] > b[2] or rb[3] < b[1] or rb[1] > b[3])]
                    if hit:
                        plumes.append({"density": density, "states": hit, "ring": ring})
            result["smoke"] = plumes
            result["smoke_date"] = day.strftime("%Y-%m-%d")
            break
        except Exception as e:  # noqa: BLE001
            if days_back == 1:
                result["errors"].append(f"HMS smoke: {e}"[:200])

    write("fires.json", result)
    return f"{len(result['incidents'])} incidents, {len(result['hotspots'])} hotspots, {len(result['smoke'])} smoke plumes"


# ---------------------------------------------------------------- tropical (NHC)
def tropics():
    data = json.loads(get("https://www.nhc.noaa.gov/CurrentStorms.json"))
    storms = []
    for s in data.get("activeStorms", []):
        storm = {
            "id": s.get("id"),
            "name": s.get("name"),
            "classification": s.get("classification"),
            "intensity_kt": s.get("intensity"),
            "pressure_mb": s.get("pressure"),
            "lat": s.get("latitudeNumeric"),
            "lon": s.get("longitudeNumeric"),
            "movement": f"{s.get('movementDir', '')}° at {s.get('movementSpeed', '')} mph".strip(),
            "updated": s.get("lastUpdate"),
            "link": (s.get("publicAdvisory") or {}).get("url"),
            "cone": [],
            "track": [],
        }
        # Forecast cone and track points from the KMZ files, best effort.
        for key, field in (("trackCone", "cone"), ("forecastTrack", "track")):
            url = (s.get(key) or {}).get("kmzFile")
            if not url:
                continue
            try:
                z = zipfile.ZipFile(io.BytesIO(get(url)))
                kml = z.read(next(n for n in z.namelist() if n.endswith(".kml")))
                root = ET.fromstring(kml)
                for c in (e for e in root.iter() if e.tag.endswith("coordinates")):
                    pts = []
                    for tok in (c.text or "").split():
                        p = tok.split(",")
                        if len(p) >= 2:
                            pts.append([round(float(p[0]), 2), round(float(p[1]), 2)])
                    if field == "cone" and len(pts) >= 4:
                        storm["cone"].append(pts)
                    elif field == "track" and pts:
                        storm["track"].extend(pts)
            except Exception:  # noqa: BLE001
                pass
        storms.append(storm)
    write("tropics.json", {"fetched": NOW.isoformat(), "storms": storms})
    return f"{len(storms)} active storms"


# ---------------------------------------------------------------- pollen (Google Pollen API)
POLLEN_LOCATIONS = {"mtv": (37.3861, -122.0839), "ws": (36.0999, -80.2442)}
POLLEN_EVERY_H = 6   # 2 locations x 4/day ~= 240 calls/month; Google's free cap is 5,000/month


def pollen():
    key = os.environ.get("GOOGLE_POLLEN_KEY", "").strip()
    if not key:
        return "skipped (no GOOGLE_POLLEN_KEY secret)"
    path = os.path.join(DATA, "pollen.json")
    try:
        with open(path) as f:
            prev = json.load(f)
        age_h = (NOW - dt.datetime.fromisoformat(prev["fetched"])).total_seconds() / 3600
        if age_h < POLLEN_EVERY_H - 0.25:
            return f"fresh ({age_h:.1f} h old)"
    except (OSError, ValueError, KeyError, TypeError):
        pass
    out = {}
    for loc_id, (lat, lon) in POLLEN_LOCATIONS.items():
        url = ("https://pollen.googleapis.com/v1/forecast:lookup"
               f"?key={urllib.request.quote(key)}&location.latitude={lat}&location.longitude={lon}"
               "&days=3&plantsDescription=false&languageCode=en")
        data = json.loads(get(url))
        days = []
        for day in data.get("dailyInfo", []):
            types = []
            for t in day.get("pollenTypeInfo", []):
                idx = t.get("indexInfo") or {}
                types.append({"type": t.get("displayName") or t.get("code", "").title(),
                              "value": idx.get("value", 0), "category": idx.get("category", "None"),
                              "in_season": t.get("inSeason", False)})
            d = day.get("date", {})
            days.append({"date": f"{d.get('year')}-{d.get('month', 0):02d}-{d.get('day', 0):02d}", "types": types})
        today = days[0]["types"] if days else []
        top = max(today, key=lambda t: t["value"], default=None)
        if not top or top["value"] == 0:
            summary = "None"
        else:
            summary = f"{top['category']} \u00b7 {top['type'].lower()}"
        out[loc_id] = {"summary": summary, "value": top["value"] if top else 0, "days": days}
    write("pollen.json", {"fetched": NOW.isoformat(), "locations": out})
    return ", ".join(f"{k}: {v['summary']}" for k, v in out.items())


def main():
    jobs = {"travel": travel, "news": news, "fires": fires, "tropics": tropics, "pollen": pollen}
    only = sys.argv[1:] or list(jobs)
    status_path = os.path.join(DATA, "status.json")
    try:
        with open(status_path) as f:
            status = json.load(f)
    except (OSError, ValueError):
        status = {}
    failed = 0
    for name in only:
        try:
            msg = jobs[name]()
            status[name] = {"ok": True, "time": NOW.isoformat(), "detail": msg}
            print(f"{name}: {msg}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            prev = status.get(name, {})
            status[name] = {"ok": False, "time": NOW.isoformat(), "detail": str(e)[:300],
                            "last_ok": prev.get("time") if prev.get("ok") else prev.get("last_ok")}
            print(f"{name}: FAILED {e}", file=sys.stderr)
    write("status.json", status)
    # Never fail the workflow for a single flaky feed; fail only if everything broke.
    sys.exit(1 if failed and failed >= len([j for j in only if j != "pollen"]) else 0)


if __name__ == "__main__":
    main()
