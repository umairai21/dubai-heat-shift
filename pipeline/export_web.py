"""
Step 4: turn the analysis into files a static website can show.

  * Colourised PNG overlays, reprojected to Web Mercator (EPSG:3857), the
    projection Leaflet draws in. An image warped to that grid lines up exactly
    when stretched between its lat/lon corner bounds (bounds.json).
  * legend.json: the exact colour stops + ranges used, so legends match.
  * readout.bin + readout.json: a compact 90 m value grid (int16) so clicking
    the map can show the numbers for that cell.
  * clusters.geojson: outlines of the emerging-hotspot clusters.
  * stats.json: summary numbers for the side panel.

Run:  .venv\\Scripts\\python.exe pipeline\\export_web.py
"""
import json

import numpy as np
import rasterio
from matplotlib.colors import LinearSegmentedColormap, to_hex
from PIL import Image
from pyproj import Transformer
from rasterio.features import shapes
from rasterio.warp import Resampling, calculate_default_transform, reproject
import shapely
from shapely.geometry import mapping, shape
from shapely.ops import unary_union

import config as c

Y0, Y1 = c.YEARS
OUT = c.LAYERS_DIR

# Colour ramps -------------------------------------------------------------
LST_STOPS = ["#313695", "#4575b4", "#74add1", "#abd9e9", "#e0f3f8", "#ffffbf",
             "#fee090", "#fdae61", "#f46d43", "#d73027", "#a50026"]      # blue -> yellow -> red
DIV_STOPS = ["#2166ac", "#67a9cf", "#d1e5f0", "#f7f7f7", "#fddbc7", "#ef8a62", "#b2182b"]
NDVI_STOPS = ["#8c510a", "#d8b365", "#f6e8c3", "#f5f5f5", "#c7eae5", "#5ab4ac", "#01665e"]
CLASS_COLORS = {1: "#e31a1c", 2: "#f08c00", 3: "#2166ac"}   # emerging, persistent, dissipating


# ---------------------------------------------------------------------------
def read30(name):
    with rasterio.open(c.RAW_DIR / f"{name}.tif") as src:
        return src.read(1, masked=True).filled(np.nan).astype("float32"), src.transform


def mercator_grid(shape30, t30):
    """Target Web Mercator grid with roughly the same pixel count as the 30 m data."""
    h, w = shape30
    left, top = t30 * (0, 0)
    right, bottom = t30 * (w, h)
    dst_t, dst_w, dst_h = calculate_default_transform(
        c.EXPORT_CRS, "EPSG:3857", w, h, left, bottom, right, top)
    return dst_t, dst_w, dst_h


def to_mercator(arr, src_t, grid):
    """Warp a UTM array onto the Mercator grid. Nearest neighbour keeps the
    original values (no smoothing) and keeps class codes intact."""
    dst_t, dst_w, dst_h = grid
    out = np.full((dst_h, dst_w), np.nan, dtype="float32")
    reproject(arr.astype("float32"), out, src_transform=src_t, src_crs=c.EXPORT_CRS,
              dst_transform=dst_t, dst_crs="EPSG:3857",
              src_nodata=np.nan, dst_nodata=np.nan, resampling=Resampling.nearest)
    return out


def save_ramp_png(arr, lo, hi, stops, path):
    """
    Save as an 8-bit *indexed* PNG: index 0 = transparent (no data), indices
    1..255 = the colour ramp from lo to hi. Indexed PNGs are ~4x smaller than
    full-colour ones, which keeps the site fast.
    """
    cmap = LinearSegmentedColormap.from_list("r", stops, N=255)
    idx = np.zeros(arr.shape, dtype="uint8")
    ok = np.isfinite(arr)
    idx[ok] = 1 + np.clip(np.round((arr[ok] - lo) / (hi - lo) * 254), 0, 254).astype("uint8")
    palette = [0, 0, 0] + [int(v * 255) for i in range(255) for v in cmap(i)[:3]]
    img = Image.fromarray(idx, mode="P")
    img.putpalette(palette)
    img.save(path, transparency=0, optimize=True)


def save_class_png(cls, path):
    idx = np.where(np.isin(cls, list(CLASS_COLORS)), cls, 0).astype("uint8")
    palette = [0, 0, 0]
    for k in range(1, 256):
        hx = CLASS_COLORS.get(k, "#000000")
        palette += [int(hx[i:i + 2], 16) for i in (1, 3, 5)]
    img = Image.fromarray(idx, mode="P")
    img.putpalette(palette)
    img.save(path, transparency=0, optimize=True)


def sym_range(a, p=98, step=0.5):
    """Symmetric range around 0 that covers the p-th percentile of |a|."""
    v = np.nanpercentile(np.abs(a), p)
    return round(float(np.ceil(v / step) * step), 3)


# ---------------------------------------------------------------------------
def main():
    OUT.mkdir(parents=True, exist_ok=True)
    g = np.load(c.PROCESSED_DIR / "grid90.npz")
    t90 = rasterio.Affine(*g["transform"])
    lst30 = {y: read30(f"lst_{y}") for y in c.YEARS}
    ndvi30 = {y: read30(f"ndvi_{y}")[0] for y in c.YEARS}
    t30 = lst30[Y0][1]

    # Keep only pixels that are valid in both years (same as the 90 m analysis).
    both30 = np.isfinite(lst30[Y0][0]) & np.isfinite(lst30[Y1][0])
    grid = mercator_grid(both30.shape, t30)
    dst_t, dst_w, dst_h = grid
    print(f"Mercator grid: {dst_w} x {dst_h} px, {dst_t.a:.1f} m (Mercator units)")

    legend = {}

    # LST 2019 / 2025 on ONE shared scale -----------------------------------
    vals = np.concatenate([lst30[y][0][both30] for y in c.YEARS])
    lo, hi = (round(float(np.percentile(vals, p)), 1) for p in c.PERCENTILES)
    for y in c.YEARS:
        a = np.where(both30, lst30[y][0], np.nan)
        save_ramp_png(to_mercator(a, t30, grid), lo, hi, LST_STOPS, OUT / f"lst_{y}.png")
    legend["lst"] = {"min": lo, "max": hi, "stops": LST_STOPS, "units": "°C",
                     "title": "Land surface temperature (summer median, ~10:45 am)"}

    # Relative change in LST (90 m, anomaly 2025 - anomaly 2019) -----------
    r = sym_range(g["d_rel"])
    save_ramp_png(to_mercator(g["d_rel"], t90, grid), -r, r, DIV_STOPS, OUT / "dlst.png")
    legend["dlst"] = {"min": -r, "max": r, "stops": DIV_STOPS, "units": "°C",
                      "title": "Change in LST relative to the city median, 2019 → 2025"}

    # NDVI change (30 m) -----------------------------------------------------
    dn = np.where(both30, ndvi30[Y1] - ndvi30[Y0], np.nan)
    rn = sym_range(dn, step=0.05)
    save_ramp_png(to_mercator(dn, t30, grid), -rn, rn, NDVI_STOPS, OUT / "dndvi.png")
    legend["dndvi"] = {"min": -rn, "max": rn, "stops": NDVI_STOPS, "units": "",
                       "title": "Change in vegetation (NDVI), 2019 → 2025"}

    # Hotspot change classes (90 m) -----------------------------------------
    # One PNG per class, so the website can show/hide each class (filters).
    cls_merc = to_mercator(g["hot_change"].astype("float32"), t90, grid)
    for code, name in ((1, "emerging"), (2, "persistent"), (3, "dissipating")):
        save_class_png(np.where(cls_merc == code, code, 0), OUT / f"hotspot_{name}.png")
    (OUT / "hotspot_change.png").unlink(missing_ok=True)       # old combined file
    legend["hotspot"] = {"classes": [
        {"code": 1, "color": CLASS_COLORS[1], "label": "Emerging hotspot"},
        {"code": 2, "color": CLASS_COLORS[2], "label": "Persistent hotspot"},
        {"code": 3, "color": CLASS_COLORS[3], "label": "Dissipating hotspot"}],
        "title": f"Hotspot change {Y0} → {Y1} (Gi*, 95%)"}
    json.dump(legend, open(OUT / "legend.json", "w"), indent=1)

    # Bounds for Leaflet: [[south, west], [north, east]] --------------------
    to_ll = Transformer.from_crs("EPSG:3857", "EPSG:4326", always_xy=True)
    west, north = to_ll.transform(*(dst_t * (0, 0)))
    east, south = to_ll.transform(*(dst_t * (dst_w, dst_h)))
    json.dump({"bounds": [[south, west], [north, east]]}, open(OUT / "bounds.json", "w"))

    # Click read-out grid (90 m, UTM) ---------------------------------------
    # Stored as int16 with a scale, e.g. 53.17 C -> 5317. -32768 = no data.
    fields = [("lst0", g["lst0"], 100), ("lst1", g["lst1"], 100),
              ("drel", g["d_rel"], 100), ("dndvi", g["d_ndvi"], 1000),
              ("z0", g["z0"], 100), ("z1", g["z1"], 100),
              ("cnt0", g["cnt0"], 1), ("cnt1", g["cnt1"], 1),
              ("clus", np.where(g["cluster_labels"] > 0, g["cluster_labels"], np.nan), 1)]
    h, w = g["lst0"].shape
    packed = []
    for _, arr, scale in fields:
        q = np.full(arr.shape, -32768, dtype="<i2")
        ok = np.isfinite(arr)
        q[ok] = np.clip(np.round(arr[ok] * scale), -32767, 32767)
        packed.append(q)
    cls = (g["hot_change"].astype("<i2") + 10 * g["cold_change"].astype("<i2"))
    cls[g["hot_change"] == 9] = -32768
    packed.append(cls.astype("<i2"))
    np.stack(packed).tofile(OUT / "readout.bin")
    json.dump({
        "width": w, "height": h,
        "transform": [t90.a, t90.b, t90.c, t90.d, t90.e, t90.f],
        "proj4": "+proj=utm +zone=40 +datum=WGS84 +units=m +no_defs",
        "fields": [f[0] for f in fields] + ["cls"],
        "scales": [f[2] for f in fields] + [1],
        "nodata": -32768,
    }, open(OUT / "readout.json", "w"), indent=1)

    # Emerging cluster outlines ----------------------------------------------
    stats = json.load(open(c.PROCESSED_DIR / "stats.json"))
    top = {cl["label"]: cl for cl in stats["top_emerging_clusters"]}
    labels = g["cluster_labels"].astype("int32")
    sizes = np.bincount(labels.ravel())
    keep = (labels > 0) & (sizes[labels] >= c.MIN_CLUSTER_CELLS)
    tr = Transformer.from_crs(c.EXPORT_CRS, "EPSG:4326", always_xy=True)

    def utm_to_ll(xy):
        lon, lat = tr.transform(xy[:, 0], xy[:, 1])
        return np.round(np.column_stack([lon, lat]), 5)

    polys = {}
    for geom, lab in shapes(labels, mask=keep, transform=t90, connectivity=8):
        polys.setdefault(int(lab), []).append(shape(geom))
    feats = []
    for lab, parts in polys.items():
        m = labels == lab
        geom = unary_union(parts).simplify(15, preserve_topology=True)
        geom = shapely.transform(geom, utm_to_ll)        # UTM metres -> lon/lat, rounded
        props = {"id": lab, "area_km2": round(float(m.sum()) * (c.EXPORT_SCALE_M * c.AGG_FACTOR / 1000) ** 2, 3),
                 "rel_change_c": round(float(np.nanmean(g["d_rel"][m])), 2),
                 "ndvi_change": round(float(np.nanmean(g["d_ndvi"][m])), 3),
                 "rank": top[lab]["rank"] if lab in top else None}
        feats.append({"type": "Feature", "properties": props, "geometry": mapping(geom)})
    json.dump({"type": "FeatureCollection", "features": feats},
              open(OUT / "clusters.geojson", "w"), separators=(",", ":"))

    # Stats for the side panel, with place names added if place_names.py was run.
    names_file = c.ROOT / "pipeline" / "place_names.json"
    names = json.load(open(names_file, encoding="utf-8")) if names_file.exists() else {}
    for cl in stats["top_emerging_clusters"]:
        cl.update(names.get(f"{cl['lat']:.4f},{cl['lon']:.4f}", {}))
    json.dump(stats, open(OUT / "stats.json", "w", encoding="utf-8"), indent=1, ensure_ascii=False)

    total = 0
    for f in sorted(OUT.iterdir()):
        total += f.stat().st_size
        print(f"  {f.name:24s} {f.stat().st_size / 1024:8.1f} KB")
    print(f"  {'TOTAL':24s} {total / 1024 / 1024:8.2f} MB (target < 10 MB)")


if __name__ == "__main__":
    main()
