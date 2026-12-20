# Dubai Heat Shift: 2019 vs 2025

**Where summer surface hotspots emerged, persisted and faded.**

Live demo: https://umairai21.github.io/dubai-heat-shift/

![Screenshot: swipe comparison of 2019 and 2025 summer surface temperature over Dubai](docs/screenshot.jpg)

A small public demo built as part of a research application for the **SAM-Heat** project
(Urban Intelligence & GeoSensing Lab, Middlesex University Dubai / NYUAD). It maps
Landsat 8/9 land surface temperature (LST) over urban Dubai for the summers (June to
September) of 2019 and 2025, finds statistically significant hotspots with the
Getis-Ord Gi\* statistic, and shows where hotspots **emerged**, **persisted** or
**dissipated**.

All heavy processing happens offline in Python + Google Earth Engine. The website is
static (HTML, CSS, JavaScript, PNG and JSON files), so it needs no login or server.

## Results (from `site/layers/stats.json`)

| | 2019 | 2025 |
|---|---|---|
| Landsat scenes | 16 (Landsat 8) | 32 (Landsat 8 + 9) |
| Clear observations per 90 m cell (min / median) | 6 / 8 | 8 / 15 |
| Median land LST, ~10:45 am | 53.1 °C | 52.7 °C |
| Share of land that is a hotspot | 40.5% | 37.0% |

Hotspot change, 2019 to 2025, as a share of the 902 km² of land in the study box (90 m cells):
**5.1% emerging, 32.0% persistent, 8.6% dissipating.**

Largest emerging (new) hotspot clusters, warming relative to the city median:

| # | Place | Area | Relative warming |
|---|---|---|---|
| 1 | Al Quoz Industrial Area 3, Dubai | 9.3 km² | +2.0 °C |
| 2 | Industrial Area, **Sharjah** (the box's north-east corner) | 6.5 km² | +1.6 °C |
| 3 | Dubai International Airport | 2.9 km² | +1.8 °C |
| 4 | Umm Ramool, Dubai | 2.2 km² | +1.8 °C |
| 5 | Ras Al Khor Industrial Area, Dubai | 1.9 km² | +1.8 °C |

## Method in plain words

1. **Data.** Landsat Collection 2 Level 2 surface temperature (`ST_B10`) and reflectance
   (`SR_B4`, `SR_B5`), Tier 1. Landsat 8 only for 2019 (Landsat 9 was not yet operating);
   Landsat 8 + 9 for 2025.
2. **Cleaning.** In every scene, pixels flagged in `QA_PIXEL` as fill, dilated cloud,
   cirrus, cloud or cloud shadow (bits 0 to 4) are removed, as are pixels whose
   temperature uncertainty (`ST_QA`) is above 3 K.
3. **Units.** `LST = ST_B10 × 0.00341802 + 149.0 − 273.15` (°C);
   reflectance `= DN × 0.0000275 − 0.2`; `NDVI = (NIR − Red) / (NIR + Red)`.
4. **Composite.** For each summer, the per-pixel **median** of all clear observations.
   The median ignores the odd hazy or unusual day.
5. **Water.** Pixels that are water more than 50% of the time in JRC Global Surface Water
   are masked, so the sea does not dominate the colour scale.
6. **90 m cells.** The 30 m LST is averaged in 3 × 3 blocks. Landsat's thermal sensor
   really sees about 100 m, so 90 m is closer to the true detail.
7. **Anomalies.** Each year's LST minus that year's study-area median, so a hotter or
   cooler summer overall does not, by itself, look like change.
8. **Gi\* hotspots.** For each cell, Gi\* compares the sum of LST in its 5 × 5-cell (450 m)
   neighbourhood, including the cell itself, with what you would expect if values were
   randomly placed across the study area. z > 1.96 means a hotspot and z < −1.96 a cool
   spot (95%). It is implemented with `scipy.ndimage` convolutions and **validated against
   `esda.G_Local(star=True)`**: the maximum difference is 1.8 × 10⁻¹⁵.
9. **Change classes.** Emerging = not hot in 2019, hot in 2025. Persistent = hot in both.
   Dissipating = hot in 2019, not in 2025. The same is done for cool spots.
10. **Sensitivity.** Because 2025 has twice as many scenes, the 2025 composite was rebuilt
    from Landsat 8 alone: 93.6% of cells get the same hot/not-hot answer (LST r = 0.975).

## What the map covers, and what it does not

| ✅ Covers | ❌ Does not cover |
|---|---|
| Urban Dubai from the Jebel Ali edge to Deira (~36 × 34 km box), plus some desert edge; the north-east corner crosses into Sharjah | The rest of the emirate |
| Summer (1 June to 30 September) of 2019 and of 2025 | Other seasons or years (no trend between them) |
| **Ground surface** temperature at about **10:45 am** | Afternoon peaks, night-time heat, **air** temperature |
| Hot **areas** at ~100 m detail (90 m cells, 450 m neighbourhoods) | Which exact roof, road or car park is causing the heat (the SAM-Heat question) |

## Limitations

- Landsat thermal data is acquired at about 100 m and delivered at 30 m; hotspots are at 90 m.
- The overpass is around 10:45 am local time: these are **morning** surface hotspots, not
  afternoon peaks, and not night-time heat.
- **Surface temperature is not air temperature.**
- USGS caveat: the emissivity in the ST product is based on ASTER GED (around 2000–2008), so it
  can be wrong where land has since become vegetated (new parks, golf courses). This can
  affect "dissipating" areas.
- Hotspots are relative to this ~36 × 34 km box, which includes open desert in the south-east
  (hot by morning, so a persistent hotspot). They are not relative to the whole emirate.
- The 95% threshold is applied cell by cell with no correction for multiple testing, and
  neighbouring windows overlap, so single cells are indicative; clusters carry the signal.
- One test site did not behave as expected: Dragon Mart's large white roofs read near the
  city median, not hot. Reflective roofs can stay cool; this is the kind of
  surface-level question SAM-Heat is designed to answer.
- Not in this demo: night-time heat (ECOSTRESS, ~70 m) and object-level attribution (SAM-Heat).

## Re-running the pipeline

You need a Google Earth Engine account registered for non-commercial use and a Cloud
project ID. Python 3.12 was used (3.11+ should work).

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\earthengine.exe authenticate     # sign in once, in your browser
$env:EE_PROJECT = "your-cloud-project-id"         # or edit pipeline/config.py

cd pipeline
..\.venv\Scripts\python.exe fetch.py        # Earth Engine -> data/raw/*.tif
..\.venv\Scripts\python.exe hotspots.py     # 90 m grid, Gi*, change classes -> data/processed/
..\.venv\Scripts\python.exe place_names.py  # optional: names for the top clusters (cached)
..\.venv\Scripts\python.exe export_web.py   # PNG overlays, legend, read-out grid -> site/layers/
..\.venv\Scripts\python.exe checks.py       # sanity checks

cd ..\site
..\.venv\Scripts\python.exe -m http.server 8000   # open http://localhost:8000
```

After changing the site, bump the `?v=` number in `site/index.html` (and `DATA_VERSION` in
`site/app.js` if `site/layers/` changed) so visitors' browsers fetch the new files.

All settings (area, dates, masks, cell size, window, threshold) are in
[`pipeline/config.py`](pipeline/config.py).

| File | What it does |
|---|---|
| `pipeline/fetch.py` | Earth Engine: masking, LST/NDVI, median composites, clear-scene counts, water mask, download |
| `pipeline/hotspots.py` | 90 m aggregation, anomalies, Gi\* + esda validation, change classes, clusters, stats |
| `pipeline/place_names.py` | Names the largest clusters via OpenStreetMap Nominatim; cached in `pipeline/place_names.json` |
| `pipeline/export_web.py` | Web Mercator PNG overlays, legends, 90 m click read-out grid, cluster GeoJSON |
| `pipeline/checks.py` | Coverage, plausibility, known hot/cool places, file size, credential scan |
| `site/` | The static website (Leaflet); deployed by `.github/workflows/pages.yml` |

The site supports shareable links (the "Copy link" button in each pop-up makes one), e.g.
`#view=hotspot&outlines=1&at=25.129,55.232&z=14`. Views: `swipe`, `lst0`, `lst1`, `dlst`,
`hotspot`, `dndvi`; basemap: `bm=imagery|light|none`.

## Data sources and licences

- **Landsat 8/9 Collection 2 Level 2**: courtesy of the U.S. Geological Survey / NASA. USGS
  data are in the public domain. Accessed and processed with Google Earth Engine
  (non-commercial use).
- **JRC Global Surface Water** v1.4: Pekel, J.-F., Cottam, A., Gorelick, N., Belward, A. S.
  (2016), *Nature* 540, 418–422. EC JRC / Google; free to use with attribution.
- **Place names**: © OpenStreetMap contributors (ODbL), via the Nominatim reverse geocoder.
- **Basemaps**: World Imagery © Esri, Maxar, Earthstar Geographics and the GIS User
  Community; Light Gray Canvas © Esri, HERE, Garmin, © OpenStreetMap contributors and the
  GIS User Community. Used as tiles with attribution, under Esri's terms.
- Libraries: Leaflet, proj4js, earthengine-api, rasterio, numpy, scipy, esda/libpysal,
  shapely, pyproj, matplotlib, Pillow.

Built by [Umair Raizan](https://umairai21.github.io/).
