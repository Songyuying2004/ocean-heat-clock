"""Derive area-weighted SST anomaly summaries and equal-length decade change from NOAA samples.

Run after build_data.py has populated source-cache/, or pass --cache to an existing cache.
"""
from argparse import ArgumentParser
from pathlib import Path
import json
import warnings

import numpy as np
from PIL import Image


ROOT = Path(__file__).resolve().parent
REGIONS = {
    "north_atlantic": {"label": "北大西洋", "lat": [20, 60], "lon": [-80, 0], "center": [40, -38], "zoom": 2},
    "mediterranean": {"label": "地中海", "lat": [30, 46], "lon": [-6, 36], "center": [38, 15], "zoom": 3},
    "equatorial_pacific": {"label": "赤道中东太平洋", "lat": [-10, 10], "lon": [-160, -90], "center": [0, -125], "zoom": 3},
}


def weighted_mean(grid, weights, spatial_mask=None):
    valid = np.isfinite(grid)
    if spatial_mask is not None:
        valid &= spatial_mask
    weight = np.where(valid, weights, 0)
    return float(np.nansum(np.where(valid, grid, 0) * weight) / weight.sum())


def mean_ignore_empty(values, axis):
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="Mean of empty slice", category=RuntimeWarning)
        return np.nanmean(values, axis=axis)


def main():
    parser = ArgumentParser()
    parser.add_argument("--cache", type=Path, default=ROOT / "source-cache")
    args = parser.parse_args()
    cache = args.cache
    arrays = [np.load(cache / f"oisst-monthly-{year}-sampled.npy") for year in range(1991, 2026)]
    sst = np.stack(arrays)
    baseline = mean_ignore_empty(sst[:30], axis=0)
    anomaly = sst[9:] - baseline[None, :, :, :]
    lats = -89.875 + np.arange(180)
    lons = ((0.125 + np.arange(360) + 180) % 360) - 180
    weights = np.cos(np.deg2rad(lats))[:, None] * np.ones((1, 360))

    global_monthly = [weighted_mean(anomaly[year, month], weights)
                      for year in range(26) for month in range(12)]
    global_annual = [float(np.mean(global_monthly[year * 12:(year + 1) * 12]))
                     for year in range(26)]

    # Compare the same calendar months, requiring at least eight valid years
    # in each decade. This avoids changing seasonal coverage at icy margins.
    early = anomaly[:10]
    late = anomaly[16:]
    early_n = np.sum(np.isfinite(early), axis=0)
    late_n = np.sum(np.isfinite(late), axis=0)
    early_mean = mean_ignore_empty(early, axis=0)
    late_mean = mean_ignore_empty(late, axis=0)
    comparable = (early_n >= 8) & (late_n >= 8)
    monthly_difference = np.where(comparable, late_mean - early_mean, np.nan)
    month_count = comparable.sum(axis=0)
    difference = mean_ignore_empty(monthly_difference, axis=0)
    difference[month_count < 10] = np.nan
    comparable_area = np.isfinite(difference)
    warming_share = 100 * weights[comparable_area & (difference > 0)].sum() / weights[comparable_area].sum()

    # Convert source longitude 0..360, south-up to image -180..180, north-up.
    image = np.roll(difference, 180, axis=-1)[::-1, :]
    stops = [(-2, (70, 119, 161)),
             (-1, (118, 168, 184)), (-.2, (185, 203, 195)),
             (0, (217, 215, 193)), (.5, (235, 185, 119)),
             (1, (234, 139, 84)), (2, (208, 84, 69))]
    values = np.array([p[0] for p in stops])
    colors = np.array([p[1] for p in stops])
    rgba = np.empty((*image.shape, 4), dtype=np.uint8)
    for channel in range(3):
        rgba[:, :, channel] = np.interp(
            np.nan_to_num(image, nan=0), values, colors[:, channel]).astype(np.uint8)
    rgba[:, :, 3] = np.where(np.isfinite(image), 240, 0).astype(np.uint8)
    Image.fromarray(rgba, "RGBA").save(ROOT / "data" / "decade-difference.png", optimize=True)

    region_data = {}
    for key, region in REGIONS.items():
        lat_mask = (lats >= region["lat"][0]) & (lats <= region["lat"][1])
        west, east = region["lon"]
        lon_mask = ((lons >= west) & (lons <= east)) if west < east else ((lons >= west) | (lons <= east))
        mask = lat_mask[:, None] & lon_mask[None, :]
        annual = []
        for year in range(26):
            monthly = [weighted_mean(anomaly[year, month], weights, mask) for month in range(12)]
            annual.append(float(np.mean(monthly)))
        region_data[key] = {
            **region,
            "annual": [round(value, 3) for value in annual],
            "early": round(float(np.mean(annual[:10])), 3),
            "late": round(float(np.mean(annual[16:])), 3),
            "change": round(float(np.mean(annual[16:]) - np.mean(annual[:10])), 3),
        }

    analysis = {
        "years": list(range(2000, 2026)),
        "globalMonthly": [round(value, 3) for value in global_monthly],
        "globalAnnual": [round(value, 3) for value in global_annual],
        "early": round(float(np.mean(global_annual[:10])), 3),
        "late": round(float(np.mean(global_annual[16:])), 3),
        "change": round(float(np.mean(global_annual[16:]) - np.mean(global_annual[:10])), 3),
        "warmingShare": round(float(warming_share), 1),
        "regions": region_data,
        "comparison": "2016-2025 minus 2000-2009",
        "differenceCoverage": "Each included calendar month has at least 8 valid years in both periods; at least 10 comparable calendar months per cell.",
        "weighting": "Cosine latitude weighting of available sampled ocean cells, monthly values averaged equally within each year.",
    }
    (ROOT / "data" / "analysis.js").write_text(
        "window.OCEAN_ANALYSIS=" + json.dumps(analysis, ensure_ascii=False, separators=(",", ":")) + ";",
        encoding="utf-8")
    print(json.dumps({
        "global": {k: analysis[k] for k in ("early", "late", "change", "warmingShare")},
        "regions": {k: v["change"] for k, v in region_data.items()},
        "difference_valid_cells": int(np.isfinite(difference).sum()),
        "difference_range": [float(np.nanmin(difference)), float(np.nanmax(difference))],
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
