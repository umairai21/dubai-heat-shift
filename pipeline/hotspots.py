"""
Step 3: hotspot statistics.

  1. Average the 30 m composites into 90 m cells (3 x 3 mean).
  2. Turn each year's LST into an ANOMALY: LST minus that year's study-area
     median. This removes the "one summer was simply hotter" effect.
  3. Getis-Ord Gi* per year: is a cell and its 450 m neighbourhood hotter
     (or cooler) than the study-area average, more than chance would explain?
  4. Validate our fast Gi* against the reference implementation in esda.
  5. Classify change 2019 -> 2025: emerging / persistent / dissipating.
  6. Find the largest emerging-hotspot clusters and write summary stats.

Run:  .venv\\Scripts\\python.exe pipeline\\hotspots.py
"""
import json

import numpy as np
import rasterio
from pyproj import Transformer
from scipy import ndimage

import config as c

Y0, Y1 = c.YEARS
CELL_M = c.EXPORT_SCALE_M * c.AGG_FACTOR          # 90 m
CELL_KM2 = (CELL_M / 1000) ** 2                   # 0.0081 km2

# Change-class codes (used everywhere: here, PNGs, website)
NONE, EMERGING, PERSISTENT, DISSIPATING, NODATA_CLS = 0, 1, 2, 3, 9
CLASS_NAMES = {EMERGING: "emerging", PERSISTENT: "persistent",
               DISSIPATING: "dissipating", NONE: "no_change_or_never"}


# ---------------------------------------------------------------------------
def read(name):
    with rasterio.open(c.RAW_DIR / f"{name}.tif") as src:
        a = src.read(1, masked=True).filled(np.nan).astype("float64")
        return a, src.transform


def block_mean(a, f=c.AGG_FACTOR, min_valid=c.MIN_VALID_SUBPIXELS):
    """
    Average f x f blocks of pixels, ignoring NaN (water/cloud).
    A block is kept only if at least `min_valid` of its pixels are valid,
    so coastal cells that are mostly sea do not get a misleading value.
    """
    h, w = a.shape
    blocks = a.reshape(h // f, f, w // f, f)
    valid = np.isfinite(blocks).sum(axis=(1, 3))
    total = np.nansum(blocks, axis=(1, 3))
    with np.errstate(invalid="ignore", divide="ignore"):
        out = total / valid
    out[valid < min_valid] = np.nan
    return out


def gi_star(x, window=c.GI_WINDOW):
    """
    Getis-Ord Gi* z-score for every cell, using a square window of binary
    weights (1 inside the window, including the cell itself = the "star").

        z_i = (sum_j w_ij x_j  -  xbar * W_i) /
              (S * sqrt((n * W_i - W_i^2) / (n - 1)))

    where n = number of valid cells, xbar and S = mean and standard deviation
    of all valid cells, W_i = number of valid cells in the window (for binary
    weights sum w_ij = sum w_ij^2 = W_i).

    The window sums are done with a convolution: sliding a 5 x 5 block of ones
    over the grid adds up each neighbourhood in one fast operation.
    NaN cells contribute nothing and are not counted in W_i.
    """
    valid = np.isfinite(x)
    n = valid.sum()
    xv = np.where(valid, x, 0.0)
    xbar = xv[valid].mean()
    s = np.sqrt((xv[valid] ** 2).mean() - xbar ** 2)

    kernel = np.ones((window, window))
    sum_wx = ndimage.convolve(xv, kernel, mode="constant", cval=0.0)
    w_i = ndimage.convolve(valid.astype("float64"), kernel, mode="constant", cval=0.0)

    num = sum_wx - xbar * w_i
    den = s * np.sqrt((n * w_i - w_i ** 2) / (n - 1))
    with np.errstate(invalid="ignore", divide="ignore"):
        z = num / den
    z[~valid] = np.nan
    return z


def validate_against_esda(x, size=c.GI_VALIDATION_SIZE, window=c.GI_WINDOW):
    """
    Pick a random size x size block with no gaps, compute Gi* there with our
    convolution AND with esda.G_Local(star=True) using the same binary
    window weights, and return the largest absolute difference in z.
    """
    from esda.getisord import G_Local
    from libpysal.weights import W

    rng = np.random.default_rng(c.RANDOM_SEED)
    h, w = x.shape
    for _ in range(5000):
        r, col = rng.integers(0, h - size), rng.integers(0, w - size)
        block = x[r:r + size, col:col + size]
        if np.isfinite(block).all():
            break
    else:
        raise RuntimeError("No gap-free block found for validation")

    ours = gi_star(block, window).ravel()

    half = window // 2
    neighbors = {}
    for i in range(size):
        for j in range(size):
            k = i * size + j
            neighbors[k] = [ii * size + jj
                            for ii in range(max(0, i - half), min(size, i + half + 1))
                            for jj in range(max(0, j - half), min(size, j + half + 1))
                            if (ii, jj) != (i, j)]           # esda adds the self-weight
    wts = W(neighbors, silence_warnings=True)
    ref = G_Local(block.ravel(), wts, transform="B", permutations=0, star=True)
    diff = np.abs(ours - np.asarray(ref.Zs)).max()
    return float(diff), (int(r), int(col))


def change_classes(a, b):
    """a, b: boolean maps for 2019 / 2025, valid: both years have data."""
    out = np.full(a.shape, NONE, dtype="uint8")
    out[~a & b] = EMERGING
    out[a & b] = PERSISTENT
    out[a & ~b] = DISSIPATING
    return out


# ---------------------------------------------------------------------------
def main():
    c.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    meta = json.load(open(c.RAW_DIR / "fetch_meta.json"))

    lst30 = {y: read(f"lst_{y}")[0] for y in c.YEARS}
    ndvi30 = {y: read(f"ndvi_{y}")[0] for y in c.YEARS}
    cnt30 = {y: read(f"count_{y}")[0] for y in c.YEARS}
    t30 = read(f"lst_{Y0}")[1]
    t90 = t30 * rasterio.Affine.scale(c.AGG_FACTOR)

    # 1. 90 m cells -------------------------------------------------------
    lst = {y: block_mean(lst30[y]) for y in c.YEARS}
    ndvi = {y: block_mean(ndvi30[y]) for y in c.YEARS}
    cnt = {y: block_mean(cnt30[y]) for y in c.YEARS}
    both = np.isfinite(lst[Y0]) & np.isfinite(lst[Y1])
    for y in c.YEARS:                      # compare like with like: same cells
        lst[y][~both] = np.nan
        ndvi[y][~both] = np.nan
    print(f"90 m grid: {both.shape[1]} x {both.shape[0]} cells, "
          f"{both.sum()} land cells valid in both years ({both.mean() * 100:.1f}%)")

    # 2. Anomalies ---------------------------------------------------------
    med = {y: float(np.nanmedian(lst[y])) for y in c.YEARS}
    anom = {y: lst[y] - med[y] for y in c.YEARS}
    for y in c.YEARS:
        print(f"  {y}: study-area median LST {med[y]:.2f} C")

    # 3. Gi* ---------------------------------------------------------------
    z = {y: gi_star(anom[y]) for y in c.YEARS}
    # Gi* standardises by the mean and SD, so computing it on anomalies or raw
    # LST gives identical z-scores. We check that rather than assume it:
    same = np.nanmax(np.abs(gi_star(lst[Y0]) - z[Y0]))
    print(f"  Gi* on raw vs anomaly LST, max |dz| = {same:.2e} (should be ~0)")

    # 4. Validation --------------------------------------------------------
    diff, where = validate_against_esda(anom[Y0])
    print(f"  Gi* validation vs esda.G_Local(star=True) on a "
          f"{c.GI_VALIDATION_SIZE}x{c.GI_VALIDATION_SIZE} block at row/col {where}: "
          f"max |dz| = {diff:.2e}")

    # 5. Classes -----------------------------------------------------------
    T = c.Z_THRESHOLD
    hot = {y: z[y] > T for y in c.YEARS}
    cold = {y: z[y] < -T for y in c.YEARS}
    hot_change = change_classes(hot[Y0], hot[Y1])
    cold_change = change_classes(cold[Y0], cold[Y1])
    hot_change[~both] = NODATA_CLS
    cold_change[~both] = NODATA_CLS

    d_lst = lst[Y1] - lst[Y0]                   # raw change (includes weather)
    d_rel = anom[Y1] - anom[Y0]                 # change relative to the city
    d_ndvi = ndvi[Y1] - ndvi[Y0]

    n = both.sum()
    pct = lambda m: round(float(m.sum() / n * 100), 2)
    hot_pct = {CLASS_NAMES[k]: pct(hot_change == k) for k in (EMERGING, PERSISTENT, DISSIPATING)}
    cold_pct = {CLASS_NAMES[k]: pct(cold_change == k) for k in (EMERGING, PERSISTENT, DISSIPATING)}
    print(f"  hotspot change (% of land cells): {hot_pct}")
    print(f"  cold-spot change (% of land cells): {cold_pct}")

    # 6. Emerging clusters -------------------------------------------------
    labels, nlab = ndimage.label(hot_change == EMERGING, structure=np.ones((3, 3)))
    to_ll = Transformer.from_crs(c.EXPORT_CRS, "EPSG:4326", always_xy=True)
    clusters = []
    for lab in range(1, nlab + 1):
        m = labels == lab
        cells = int(m.sum())
        if cells < c.MIN_CLUSTER_CELLS:
            continue
        rows, cols = np.nonzero(m)
        # Use the cluster cell nearest the centroid, so the point is always
        # inside the cluster (a ring-shaped cluster's centroid may not be).
        i = np.argmin((rows - rows.mean()) ** 2 + (cols - cols.mean()) ** 2)
        x, y = t90 * (cols[i] + 0.5, rows[i] + 0.5)
        lon, lat = to_ll.transform(x, y)
        clusters.append({
            "label": lab, "cells": cells,
            "area_km2": round(cells * CELL_KM2, 3),
            "lat": round(lat, 5), "lon": round(lon, 5),
            "mean_rel_change_c": round(float(np.nanmean(d_rel[m])), 2),
            "mean_ndvi_change": round(float(np.nanmean(d_ndvi[m])), 3),
            "mean_lst_2025_c": round(float(np.nanmean(lst[Y1][m])), 1),
        })
    clusters.sort(key=lambda k: -k["cells"])
    for rank, cl in enumerate(clusters, 1):
        cl["rank"] = rank
    print(f"  {nlab} emerging patches, {len(clusters)} with >= {c.MIN_CLUSTER_CELLS} cells")

    # Sensitivity: does using Landsat 8 only for 2025 change the hotspots? ---
    sens = None
    l8_path = c.RAW_DIR / f"lst_{Y1}_l8only.tif"
    if l8_path.exists():
        l8 = block_mean(read(f"lst_{Y1}_l8only")[0])
        l8[~both] = np.nan
        ok = both & np.isfinite(l8)
        z_l8 = gi_star(l8 - np.nanmedian(l8))
        hot_l8 = z_l8 > T
        agree = float((hot_l8[ok] == hot[Y1][ok]).mean() * 100)
        inter = (hot_l8 & hot[Y1] & ok).sum()
        union = ((hot_l8 | hot[Y1]) & ok).sum()
        sens = {"scenes_l8_only": meta.get("sensitivity_l8_only_scenes"),
                "cell_agreement_pct": round(agree, 2),
                "hotspot_jaccard": round(float(inter / union), 3),
                "lst_corr": round(float(np.corrcoef(l8[ok], lst[Y1][ok])[0, 1]), 4)}
        print(f"  sensitivity, {Y1} L8-only vs L8+L9 hotspots: {sens}")

    # Save ------------------------------------------------------------------
    np.savez_compressed(
        c.PROCESSED_DIR / "grid90.npz",
        lst0=lst[Y0], lst1=lst[Y1], ndvi0=ndvi[Y0], ndvi1=ndvi[Y1],
        anom0=anom[Y0], anom1=anom[Y1], z0=z[Y0], z1=z[Y1],
        d_lst=d_lst, d_rel=d_rel, d_ndvi=d_ndvi,
        cnt0=cnt[Y0], cnt1=cnt[Y1],
        hot_change=hot_change, cold_change=cold_change, cluster_labels=labels,
        transform=np.array(t90)[:6],
    )

    stats = {
        "years": list(c.YEARS),
        "scenes": {str(y): meta["years"][str(y)]["n_scenes"] for y in c.YEARS},
        "sensors": {str(y): [s.split("/")[1] for s in c.COLLECTIONS[y]] for y in c.YEARS},
        "clear_obs_per_cell_median": {str(y): float(np.nanmedian(cnt[y][both])) for y in c.YEARS},
        "clear_obs_per_cell_min": {str(y): float(np.nanmin(cnt[y][both])) for y in c.YEARS},
        "lst_mean_c": {str(y): round(float(np.nanmean(lst[y])), 2) for y in c.YEARS},
        "lst_median_c": {str(y): round(med[y], 2) for y in c.YEARS},
        "raw_change_median_c": round(float(np.nanmedian(d_lst)), 2),
        "land_cells": int(n), "land_area_km2": round(float(n * CELL_KM2), 1),
        "cell_m": CELL_M, "window_cells": c.GI_WINDOW, "z_threshold": T,
        "hot_pct": hot_pct, "cold_pct": cold_pct,
        "hot_pct_by_year": {str(y): pct(hot[y] & both) for y in c.YEARS},
        "gi_validation_max_abs_diff": diff,
        "sensitivity_l8_only": sens,
        "top_emerging_clusters": clusters[:c.TOP_CLUSTERS],
        "n_emerging_clusters": len(clusters),
    }
    with open(c.PROCESSED_DIR / "stats.json", "w") as f:
        json.dump(stats, f, indent=1)
    print(f"\nSaved grid90.npz and stats.json to {c.PROCESSED_DIR}")
    print("Top emerging clusters:")
    for cl in clusters[:c.TOP_CLUSTERS]:
        print(f"  #{cl['rank']}: {cl['area_km2']} km2 at {cl['lat']}, {cl['lon']}  "
              f"rel change {cl['mean_rel_change_c']:+.1f} C, dNDVI {cl['mean_ndvi_change']:+.3f}")


if __name__ == "__main__":
    main()
