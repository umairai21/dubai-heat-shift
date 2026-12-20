"""
Optional step (run after hotspots.py): give the largest emerging clusters
readable place names, e.g. "Al Quoz Industrial Area 3, Dubai".

Uses OpenStreetMap's Nominatim reverse geocoder (place names (c) OpenStreetMap
contributors, ODbL). Only the cluster coordinates are sent. Results are cached
in pipeline/place_names.json, so each point is looked up once, and the
1-request-per-second usage policy is respected.

Run:  .venv\\Scripts\\python.exe pipeline\\place_names.py
"""
import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

import config as c

CACHE = Path(__file__).with_name("place_names.json")
URL = "https://nominatim.openstreetmap.org/reverse?"


def lookup(lat, lon):
    q = urllib.parse.urlencode({"format": "jsonv2", "zoom": 14, "accept-language": "en",
                                "lat": lat, "lon": lon})
    req = urllib.request.Request(URL + q, headers={"User-Agent": "heat-map-demo/1.0"})
    with urllib.request.urlopen(req, timeout=20) as r:
        d = json.load(r)
    emirate = d.get("address", {}).get("state", "").replace(" Emirate", "")
    return {"name": d.get("name") or d.get("display_name", "").split(",")[0], "emirate": emirate}


def main():
    stats = json.load(open(c.PROCESSED_DIR / "stats.json"))
    cache = json.load(open(CACHE)) if CACHE.exists() else {}
    for cl in stats["top_emerging_clusters"]:
        key = f"{cl['lat']:.4f},{cl['lon']:.4f}"
        if key not in cache:
            cache[key] = lookup(cl["lat"], cl["lon"])
            time.sleep(1.1)
        print(f"  #{cl['rank']}: {cache[key]['name']}, {cache[key]['emirate']}")
    json.dump(cache, open(CACHE, "w"), indent=1, ensure_ascii=False)


if __name__ == "__main__":
    main()
