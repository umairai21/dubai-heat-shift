"""
All settings for the Dubai Heat Shift pipeline live here.

Change a value in this file and re-run the pipeline; no other file needs editing.
"""
import os
from pathlib import Path

# --- Earth Engine ---------------------------------------------------------
# Your Google Cloud project ID that is registered for Earth Engine
# (non-commercial / research use). It is not a secret, but we read it from an
# environment variable first so it never has to be hard-coded.
EE_PROJECT = os.environ.get("EE_PROJECT", "mineral-aegis-518317-t6")

# --- Study area -----------------------------------------------------------
# Bounding box in longitude/latitude (WGS84): west, south, east, north.
# ~35 x 33 km: Jebel Ali edge (west) to Deira (east), with some desert inland.
AOI_BBOX = (55.10, 25.00, 55.45, 25.30)

# --- Time ---------------------------------------------------------------
YEARS = (2019, 2025)                     # (baseline year, comparison year)
SEASON_START = "06-01"                   # 1 June
SEASON_END = "09-30"                     # 30 September (inclusive)

# Which Landsat Collection 2 Level 2 collections to use for each year.
# Landsat 9 only started routine data in early 2022, so 2019 is Landsat 8 only.
COLLECTIONS = {
    2019: ["LANDSAT/LC08/C02/T1_L2"],
    2025: ["LANDSAT/LC08/C02/T1_L2", "LANDSAT/LC09/C02/T1_L2"],
}
# Sensitivity check: 2025 has twice as many scenes (two satellites). fetch.py
# also downloads a 2025 LST composite from Landsat 8 only, and hotspots.py
# reports how well its hotspots agree with the L8+L9 version.
SENSITIVITY_L8_ONLY = True

# --- Masking --------------------------------------------------------------
# QA_PIXEL bits to reject: 0 fill, 1 dilated cloud, 2 cirrus, 3 cloud, 4 cloud shadow.
QA_PIXEL_REJECT_BITS = (0, 1, 2, 3, 4)
# Drop pixels whose surface-temperature uncertainty (ST_QA, in kelvin) is above
# this value. Set to None to switch the filter off.
ST_QA_MAX_K = 3.0
# JRC Global Surface Water: pixels that are water more than this % of the time
# are treated as water and removed.
WATER_OCCURRENCE_PCT = 50

# --- Export grid ----------------------------------------------------------
EXPORT_CRS = "EPSG:32640"                # UTM zone 40N (metres)
EXPORT_SCALE_M = 30                      # Landsat delivery resolution

# --- Hotspot statistics ---------------------------------------------------
AGG_FACTOR = 3                           # 3 x 3 of 30 m -> 90 m cells
GI_WINDOW = 5                            # 5 x 5 cells of 90 m = 450 m neighbourhood
Z_THRESHOLD = 1.96                       # 95% two-sided
MIN_CLEAR_SCENES = 3                     # warn where fewer clear scenes than this
GI_VALIDATION_SIZE = 60                  # side of the random block checked against esda
MIN_VALID_SUBPIXELS = 5                  # a 90 m cell needs >= 5 of its 9 30 m pixels on land
MIN_CLUSTER_CELLS = 4                    # emerging clusters smaller than this are not outlined
RANDOM_SEED = 42                         # makes the validation block reproducible

# --- Web layers -----------------------------------------------------------
READOUT_FACTOR = 3                       # 90 m -> 270 m grid for click popups
PERCENTILES = (2, 98)                    # colour-scale range for LST maps
TOP_CLUSTERS = 5                         # "Jump to" buttons

# --- Paths ----------------------------------------------------------------
ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
PROCESSED_DIR = ROOT / "data" / "processed"
SITE_DIR = ROOT / "site"
LAYERS_DIR = SITE_DIR / "layers"
