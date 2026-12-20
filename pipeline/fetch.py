"""
Step 2: build summer composites in Google Earth Engine and download them.

For each year in config.YEARS this script:
  1. takes every Landsat Collection 2 Level 2 scene over the study area
     between 1 June and 30 September,
  2. removes cloudy, shadowed and uncertain pixels from each scene,
  3. converts the raw numbers to land surface temperature (deg C) and NDVI,
  4. takes the per-pixel MEDIAN of all clear observations (one composite),
  5. counts how many clear observations each pixel had,
  6. removes permanent water (sea, creek, lakes),
and downloads the result as 30 m GeoTIFFs in UTM zone 40N (EPSG:32640).

Run:  .venv\\Scripts\\python.exe pipeline\\fetch.py
"""
import json
import math

import ee
import numpy as np
import rasterio
from pyproj import Transformer

import config as c

NODATA = -9999.0


# ---------------------------------------------------------------------------
# Per-scene processing (runs on Google's servers)
# ---------------------------------------------------------------------------
def prepare_scene(img):
    """Mask one Landsat scene and turn it into LST (deg C) and NDVI bands."""
    qa = img.select("QA_PIXEL")
    # A pixel is "clear" only if all the reject bits (fill, dilated cloud,
    # cirrus, cloud, cloud shadow) are 0. We build a bit mask, e.g. bits 0-4
    # -> 0b11111 = 31, and require (QA_PIXEL AND 31) == 0.
    reject = sum(1 << b for b in c.QA_PIXEL_REJECT_BITS)
    clear = qa.bitwiseAnd(reject).eq(0)

    # ST_QA is the uncertainty of the temperature in units of 0.01 K.
    if c.ST_QA_MAX_K is not None:
        clear = clear.And(img.select("ST_QA").multiply(0.01).lte(c.ST_QA_MAX_K))

    # Collection 2 scale factors (from the USGS product guide).
    lst = (img.select("ST_B10").multiply(0.00341802).add(149.0)  # kelvin
           .subtract(273.15).rename("LST"))                        # deg C
    red = img.select("SR_B4").multiply(0.0000275).add(-0.2)
    nir = img.select("SR_B5").multiply(0.0000275).add(-0.2)
    ndvi = nir.subtract(red).divide(nir.add(red)).rename("NDVI")

    return lst.addBands(ndvi).updateMask(clear)


def summer_collection(year, aoi):
    """All scenes for one summer, from the collections listed in config."""
    start = f"{year}-{c.SEASON_START}"
    end = ee.Date(f"{year}-{c.SEASON_END}").advance(1, "day")  # make end inclusive
    merged = None
    for name in c.COLLECTIONS[year]:
        ic = ee.ImageCollection(name).filterBounds(aoi).filterDate(start, end)
        merged = ic if merged is None else merged.merge(ic)
    return merged


def water_mask():
    """1 = land we keep, 0 = water (JRC occurrence above the threshold)."""
    occ = ee.Image("JRC/GSW1_4/GlobalSurfaceWater").select("occurrence")
    # 'occurrence' is masked where water was never seen, so fill those with 0.
    return occ.unmask(0).lte(c.WATER_OCCURRENCE_PCT)


# ---------------------------------------------------------------------------
# Download grid (runs locally)
# ---------------------------------------------------------------------------
def export_grid():
    """
    Work out the pixel grid we ask Earth Engine for.

    Landsat's own 30 m pixels in UTM 40N have edges at coordinates that end in
    15 m (e.g. 239985). We snap our grid to that, so Earth Engine hands us the
    original pixels without resampling. We also make the width/height a
    multiple of 9 so the grid divides cleanly into 90 m and 270 m cells later.
    """
    to_utm = Transformer.from_crs("EPSG:4326", c.EXPORT_CRS, always_xy=True)
    w, s, e, n = c.AOI_BBOX
    xs, ys = zip(*[to_utm.transform(x, y) for x in (w, e) for y in (s, n)])
    step = c.EXPORT_SCALE_M * c.AGG_FACTOR * c.READOUT_FACTOR   # 270 m
    off = c.EXPORT_SCALE_M / 2                                  # 15 m
    x0 = math.floor((min(xs) - off) / step) * step + off
    y1 = math.ceil((max(ys) - off) / step) * step + off
    x1 = math.ceil((max(xs) - off) / step) * step + off
    y0 = math.floor((min(ys) - off) / step) * step + off
    width = int(round((x1 - x0) / c.EXPORT_SCALE_M))
    height = int(round((y1 - y0) / c.EXPORT_SCALE_M))
    return x0, y1, width, height


def download(image, band, path, grid, dtype="float32"):
    """Download one band on our grid with ee.data.computePixels -> GeoTIFF."""
    x0, y1, width, height = grid
    request = {
        "expression": image.select(band).unmask(NODATA).toFloat(),
        "fileFormat": "NUMPY_NDARRAY",
        "grid": {
            "dimensions": {"width": width, "height": height},
            "affineTransform": {
                "scaleX": c.EXPORT_SCALE_M, "shearX": 0, "translateX": x0,
                "shearY": 0, "scaleY": -c.EXPORT_SCALE_M, "translateY": y1,
            },
            "crsCode": c.EXPORT_CRS,
        },
    }
    arr = ee.data.computePixels(request)[band].astype(dtype)
    profile = {
        "driver": "GTiff", "width": width, "height": height, "count": 1,
        "dtype": dtype, "crs": c.EXPORT_CRS, "nodata": NODATA,
        "transform": rasterio.transform.from_origin(
            x0, y1, c.EXPORT_SCALE_M, c.EXPORT_SCALE_M),
        "compress": "deflate",
    }
    with rasterio.open(path, "w", **profile) as dst:
        dst.write(arr, 1)
    return arr


# ---------------------------------------------------------------------------
def main():
    ee.Initialize(project=c.EE_PROJECT)
    c.RAW_DIR.mkdir(parents=True, exist_ok=True)

    aoi = ee.Geometry.Rectangle(list(c.AOI_BBOX))
    land = water_mask()
    grid = export_grid()
    print(f"Grid: {grid[2]} x {grid[3]} pixels of {c.EXPORT_SCALE_M} m "
          f"({grid[2] * c.EXPORT_SCALE_M / 1000:.1f} x "
          f"{grid[3] * c.EXPORT_SCALE_M / 1000:.1f} km), {c.EXPORT_CRS}")

    meta = {"grid": grid, "years": {}}
    for year in c.YEARS:
        raw = summer_collection(year, aoi)
        info = raw.aggregate_array("LANDSAT_PRODUCT_ID").getInfo()
        scenes = raw.map(prepare_scene)

        # Median of all clear observations, and how many there were.
        composite = scenes.median().updateMask(land)
        count = scenes.select("LST").count().rename("COUNT").updateMask(land)

        lst = download(composite, "LST", c.RAW_DIR / f"lst_{year}.tif", grid)
        ndvi = download(composite, "NDVI", c.RAW_DIR / f"ndvi_{year}.tif", grid)
        cnt = download(count, "COUNT", c.RAW_DIR / f"count_{year}.tif", grid)

        valid = lst != NODATA
        land_px = cnt != NODATA
        v = lst[valid]
        meta["years"][year] = {
            "collections": c.COLLECTIONS[year],
            "n_scenes": len(info),
            "scene_ids": sorted(info),
        }
        print(f"\n{year}: {len(info)} scenes from {', '.join(s.split('/')[1] for s in c.COLLECTIONS[year])}")
        print(f"  water/masked pixels: {100 * (1 - valid.mean()):.1f}% of the box")
        print(f"  clear obs per land pixel: min {cnt[land_px].min():.0f}, "
              f"median {np.median(cnt[land_px]):.0f}, max {cnt[land_px].max():.0f}")
        few = (cnt[land_px] < c.MIN_CLEAR_SCENES).mean() * 100
        flag = "  <-- WARNING" if few > 0 else ""
        print(f"  land pixels with < {c.MIN_CLEAR_SCENES} clear scenes: {few:.2f}%{flag}")
        print(f"  LST deg C: p2 {np.percentile(v, 2):.1f}, median {np.median(v):.1f}, "
              f"p98 {np.percentile(v, 98):.1f}")
        nv = ndvi[ndvi != NODATA]
        print(f"  NDVI: median {np.median(nv):.2f}, p98 {np.percentile(nv, 98):.2f}")

    if c.SENSITIVITY_L8_ONLY:
        year = c.YEARS[1]
        l8 = (ee.ImageCollection("LANDSAT/LC08/C02/T1_L2").filterBounds(aoi)
              .filterDate(f"{year}-{c.SEASON_START}",
                          ee.Date(f"{year}-{c.SEASON_END}").advance(1, "day")))
        n = l8.size().getInfo()
        comp = l8.map(prepare_scene).median().updateMask(land)
        download(comp, "LST", c.RAW_DIR / f"lst_{year}_l8only.tif", grid)
        meta["sensitivity_l8_only_scenes"] = n
        print(f"\nSensitivity: {year} Landsat-8-only LST composite from {n} scenes saved.")

    with open(c.RAW_DIR / "fetch_meta.json", "w") as f:
        json.dump(meta, f, indent=1)
    print(f"\nSaved GeoTIFFs and fetch_meta.json to {c.RAW_DIR}")


if __name__ == "__main__":
    main()
