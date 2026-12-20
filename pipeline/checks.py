"""
Step 6: sanity checks before publishing.

Prints: scene counts, clear-observation coverage, masked share, the Gi*
validation result, the L8-only sensitivity check, web-layer size, and whether
known hot and cool places in Dubai come out the way you would expect.
Also scans the files that will be published for anything that looks like a
credential.

Run:  .venv\\Scripts\\python.exe pipeline\\checks.py
"""
import json
import re

import numpy as np
import rasterio
from pyproj import Transformer

import config as c

# Places whose surface is well known. Coordinates were picked on the imagery
# basemap; "hot"/"cool" is what you would expect on a summer morning.
PLACES = [
    ("Al Quoz Industrial Area (roofs, yards)", 25.1365, 55.2290, "hot"),
    ("Dubai Intl Airport airfield", 25.2510, 55.3620, "hot"),
    ("Dragon Mart roof + car parks", 25.1735, 55.4170, "hot"),
    ("Open sand, south-east of box", 25.0150, 55.4300, "hot"),
    ("Zabeel Park", 25.2340, 55.2960, "cool"),
    ("Safa Park", 25.1880, 55.2440, "cool"),
    ("Emirates Golf Club", 25.0930, 55.1580, "cool"),
    ("Creek Park", 25.2390, 55.3270, "cool"),
]


def main():
    stats = json.load(open(c.PROCESSED_DIR / "stats.json"))
    g = np.load(c.PROCESSED_DIR / "grid90.npz")
    t90 = rasterio.Affine(*g["transform"])
    ok = True

    print("== Data coverage ==")
    for y in c.YEARS:
        y = str(y)
        mn = stats["clear_obs_per_cell_min"][y]
        flag = "OK" if mn >= c.MIN_CLEAR_SCENES else "WARNING: few clear scenes"
        ok &= mn >= c.MIN_CLEAR_SCENES
        print(f"  {y}: {stats['scenes'][y]} scenes ({'+'.join(stats['sensors'][y])}), "
              f"clear obs per 90 m cell: min {mn:.0f}, median {stats['clear_obs_per_cell_median'][y]:.0f}  [{flag}]")
    with rasterio.open(c.RAW_DIR / f"lst_{c.YEARS[0]}.tif") as src:
        a = src.read(1, masked=True)
    print(f"  masked (water) share of the box: {a.mask.mean() * 100:.1f}%")

    print("\n== Plausibility ==")
    for y, k in zip(c.YEARS, ("lst0", "lst1")):
        v = g[k][np.isfinite(g[k])]
        p1, p99 = np.percentile(v, [1, 99])
        good = 35 <= p1 and p99 <= 65
        ok &= good
        print(f"  LST {y} land, 1st-99th percentile: {p1:.1f} to {p99:.1f} C "
              f"[{'OK, typical summer-morning range' if good else 'CHECK'}]")

    print("\n== Statistics ==")
    d = stats["gi_validation_max_abs_diff"]
    ok &= d < 1e-6
    print(f"  Gi* vs esda max |dz|: {d:.1e} [{'OK' if d < 1e-6 else 'MISMATCH'}]")
    s = stats.get("sensitivity_l8_only")
    if s:
        print(f"  2025 L8-only vs L8+L9: {s['cell_agreement_pct']}% cells agree on hot/not-hot, "
              f"Jaccard {s['hotspot_jaccard']}, LST r = {s['lst_corr']}")

    print("\n== Known places (90 m cell, anomaly = LST minus city median) ==")
    to_utm = Transformer.from_crs("EPSG:4326", c.EXPORT_CRS, always_xy=True)
    inv = ~t90
    hits = 0
    for name, lat, lon, expect in PLACES:
        col, row = (int(v) for v in inv * to_utm.transform(lon, lat))
        a0, a1 = g["anom0"][row, col], g["anom1"][row, col]
        z0, z1 = g["z0"][row, col], g["z1"][row, col]
        if not np.isfinite(a0):
            print(f"  {name:40s} no data")
            continue
        sign = "hot" if (a0 + a1) / 2 > 0 else "cool"
        hits += sign == expect
        print(f"  {name:40s} anomaly {a0:+5.1f} / {a1:+5.1f} C, z {z0:+5.1f} / {z1:+5.1f}  "
              f"expected {expect:4s} -> {'as expected' if sign == expect else 'NOT as expected'}")
    print(f"  {hits}/{len(PLACES)} places behave as expected")

    print("\n== Published files ==")
    total = sum(f.stat().st_size for f in c.LAYERS_DIR.iterdir())
    ok &= total < 10 * 1024 ** 2
    print(f"  site/layers total: {total / 1024 ** 2:.2f} MB [{'OK' if total < 10 * 1024 ** 2 else 'TOO BIG'}]")
    pattern = re.compile(r"(refresh_token|client_secret|private_key|ya29\.|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[0-9A-Za-z]{20,})")
    suspicious = []
    for f in list(c.ROOT.glob("*.*")) + list(c.SITE_DIR.rglob("*")) + list((c.ROOT / "pipeline").glob("*.py")):
        if f.name == "checks.py":          # this file contains the patterns themselves
            continue
        if f.is_file() and f.suffix in {".py", ".js", ".html", ".css", ".json", ".md", ".txt", ".geojson", ".yml"}:
            if pattern.search(f.read_text(encoding="utf-8", errors="ignore")):
                suspicious.append(f.name)
    ok &= not suspicious
    print(f"  credential scan: {'none found' if not suspicious else 'CHECK ' + ', '.join(suspicious)}")

    print("\nALL CHECKS PASSED" if ok else "\nSOME CHECKS NEED ATTENTION")


if __name__ == "__main__":
    main()
