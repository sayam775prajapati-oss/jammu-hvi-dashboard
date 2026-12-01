#!/usr/bin/env python3
"""
Automated Daily Weather & HVI/GPI Pipeline for Jammu District HVI Dashboard.
Queries Open-Meteo API for each zone's centroid, merges with GEE satellite
baseline tables, recomputes IPCC HVI & GPI scores, overwrites data/live/latest_*.csv,
and idempotently appends today's snapshot to data/history/history_*.csv.
"""

import csv
import json
import os
import urllib.parse
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
GEO_DIR = ROOT_DIR / "data" / "geo"
BASELINE_DIR = ROOT_DIR / "data" / "baseline"
LIVE_DIR = ROOT_DIR / "data" / "live"
HISTORY_DIR = ROOT_DIR / "data" / "history"

IST = timezone(timedelta(hours=5, minutes=30))

LOG_COLUMNS = [
    "date",
    "scenario_type",
    "admin_level",
    "zone_id",
    "zone_name",
    "parent_name",
    "temp_max_c",
    "feels_like_c",
    "humidity_pct",
    "lst_c",
    "ndvi",
    "ndbi",
    "green_cover_pct",
    "builtup_cover_pct",
    "pop_density_km2",
    "exposure_idx",
    "sensitivity_idx",
    "cooling_deficit_idx",
    "hvi_score",
    "hvi_tier",
    "green_balance_status",
    "gpi_score",
]

LEVEL_CONFIG = [
    {
        "admin_level": "block",
        "geo_file": "jammu_blocks_final.geojson",
        "baseline_file": "satellite_blocks_20.csv",
        "live_file": "latest_blocks_20.csv",
        "history_file": "history_blocks.csv",
        "default_parent": "Jammu District",
    },
    {
        "admin_level": "ulb",
        "geo_file": "jammu_ulbs_8.geojson",
        "baseline_file": "satellite_ulbs_8.csv",
        "live_file": "latest_ulbs_8.csv",
        "history_file": "history_ulbs.csv",
        "default_parent": "Jammu District",
    },
    {
        "admin_level": "ward",
        "geo_file": "jammu_wards_141.geojson",
        "baseline_file": "satellite_wards_141.csv",
        "live_file": "latest_wards_141.csv",
        "history_file": "history_wards.csv",
        "default_parent": "Jammu Municipal Corporation",
    },
]


def safe_float(val, default: float = 0.0) -> float:
    if val is None or str(val).strip() == "":
        return default
    return float(val)


def clamp(val: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, val))


def min_max_norm(values: list[float]) -> list[float]:
    if not values:
        return []
    mn = min(values)
    mx = max(values)
    span = mx - mn
    if span <= 1e-12:
        return [0.5 for _ in values]
    return [clamp((v - mn) / span, 0.0, 1.0) for v in values]


def classify_hvi_tier(score: float) -> str:
    if score >= 75.0:
        return "Critical"
    if score >= 55.0:
        return "High"
    if score >= 35.0:
        return "Moderate"
    return "Low"


def classify_green_balance(row: dict) -> str:
    green_pct = float(row["green_cover_pct"])
    prev_green = float(row["prev_green_cover_pct"])
    built_pct = float(row["builtup_cover_pct"])
    prev_built = float(row["prev_builtup_cover_pct"])
    ndvi = float(row["ndvi"])
    ndbi = float(row["ndbi"])

    delta_green = ((green_pct - prev_green) / prev_green * 100.0) if prev_green > 0 else 0.0
    delta_built = ((built_pct - prev_built) / prev_built * 100.0) if prev_built > 0 else 0.0

    if (green_pct < 18.4 or ndvi < 0.21) and ndbi > 0.10:
        return "Critical Deficit"
    if delta_built > delta_green:
        return "Lagging"
    if green_pct >= 18.4 and delta_green >= delta_built:
        return "On Track"
    return "Lagging"


def fetch_open_meteo_batch(coords: list[tuple[float, float]]) -> list[dict]:
    """Fetch daily max temp, apparent max temp, and mean humidity from Open-Meteo."""
    results = []
    batch_size = 50
    for i in range(0, len(coords), batch_size):
        chunk = coords[i : i + batch_size]
        lats = ",".join(f"{lat:.5f}" for lat, _ in chunk)
        lons = ",".join(f"{lon:.5f}" for _, lon in chunk)
        params = urllib.parse.urlencode(
            {
                "latitude": lats,
                "longitude": lons,
                "daily": "temperature_2m_max,apparent_temperature_max,relative_humidity_2m_mean",
                "timezone": "Asia/Kolkata",
                "forecast_days": 1,
            }
        )
        url = f"https://api.open-meteo.com/v1/forecast?{params}"
        req = urllib.request.Request(url, headers={"User-Agent": "Jammu-HVI-Dashboard/1.0"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        if isinstance(payload, dict):
            payload = [payload]
        for item in payload:
            daily = item.get("daily", {})
            results.append(
                {
                    "temp_max_c": round(float(daily["temperature_2m_max"][0]), 1),
                    "feels_like_c": round(float(daily["apparent_temperature_max"][0]), 1),
                    "humidity_pct": int(round(float(daily["relative_humidity_2m_mean"][0]))),
                }
            )
    return results


def compute_tier_rows(
    admin_level: str,
    date_str: str,
    scenario_type: str,
    geo_props: dict[str, dict],
    baseline_rows: list[dict],
    weather_by_zone: dict[str, dict],
    default_parent: str,
) -> list[dict]:
    lst_vals = [safe_float(r["lst_c"]) for r in baseline_rows]
    ndbi_vals = [safe_float(r["ndbi"]) for r in baseline_rows]
    ndvi_vals = [safe_float(r["ndvi"]) for r in baseline_rows]
    pop_vals = [safe_float(r.get("pop_density_km2"), 0.0) for r in baseline_rows]
    feels_vals = [safe_float(weather_by_zone[r["zone_id"]]["feels_like_c"]) for r in baseline_rows]

    n_lst = min_max_norm(lst_vals)
    n_ndbi = min_max_norm(ndbi_vals)
    n_ndvi = min_max_norm(ndvi_vals)
    n_pop = min_max_norm(pop_vals)
    n_feels = min_max_norm(feels_vals)

    output_rows = []
    for idx, base in enumerate(baseline_rows):
        zid = base["zone_id"]
        props = geo_props.get(zid, {})
        wx = weather_by_zone[zid]

        exposure = 0.40 * n_lst[idx] + 0.30 * n_ndbi[idx] + 0.30 * n_feels[idx]
        sensitivity = n_pop[idx]
        cooling_deficit = 1.0 - n_ndvi[idx]

        hvi_score = round(100.0 * (0.40 * exposure + 0.30 * sensitivity + 0.30 * cooling_deficit), 1)
        gpi_score = round(100.0 * (0.40 * n_lst[idx] + 0.30 * n_pop[idx] + 0.30 * (1.0 - n_ndvi[idx])), 1)

        parent_name = props.get("ulb_clean") or default_parent
        pop_raw = base.get("pop_density_km2", "")
        pop_str = f"{float(pop_raw):.1f}" if str(pop_raw).strip() != "" else ""

        output_rows.append(
            {
                "date": date_str,
                "scenario_type": scenario_type,
                "admin_level": admin_level,
                "zone_id": zid,
                "zone_name": base["zone_name"],
                "parent_name": parent_name,
                "temp_max_c": f"{wx['temp_max_c']:.1f}",
                "feels_like_c": f"{wx['feels_like_c']:.1f}",
                "humidity_pct": str(wx["humidity_pct"]),
                "lst_c": f"{safe_float(base['lst_c']):.2f}",
                "ndvi": f"{safe_float(base['ndvi']):.4f}",
                "ndbi": f"{safe_float(base['ndbi']):.4f}",
                "green_cover_pct": f"{safe_float(base['green_cover_pct']):.2f}",
                "builtup_cover_pct": f"{safe_float(base['builtup_cover_pct']):.2f}",
                "pop_density_km2": pop_str,
                "exposure_idx": f"{exposure * 100.0:.1f}",
                "sensitivity_idx": f"{sensitivity * 100.0:.1f}",
                "cooling_deficit_idx": f"{cooling_deficit * 100.0:.1f}",
                "hvi_score": f"{hvi_score:.1f}",
                "hvi_tier": classify_hvi_tier(hvi_score),
                "green_balance_status": classify_green_balance(base),
                "gpi_score": f"{gpi_score:.1f}",
            }
        )
    return output_rows


def write_csv(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=LOG_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)


def append_history_csv(path: Path, date_str: str, new_rows: list[dict]) -> None:
    existing = []
    if path.exists():
        with open(path, "r", newline="", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            existing = [r for r in reader if r.get("date") != date_str]
    combined = existing + new_rows
    write_csv(path, combined)


def main() -> None:
    today_str = datetime.now(IST).strftime("%Y-%m-%d")
    print(f"Updating Jammu HVI live telemetry for {today_str} (IST)...")

    for cfg in LEVEL_CONFIG:
        with open(GEO_DIR / cfg["geo_file"], "r", encoding="utf-8") as f:
            geo = json.load(f)
        geo_props = {feat["properties"]["zone_id"]: feat["properties"] for feat in geo["features"]}

        with open(BASELINE_DIR / cfg["baseline_file"], "r", encoding="utf-8") as f:
            baseline_rows = list(csv.DictReader(f))

        coords = []
        for r in baseline_rows:
            p = geo_props[r["zone_id"]]
            coords.append((float(p["centroid_lat"]), float(p["centroid_lon"])))

        wx_list = fetch_open_meteo_batch(coords)
        weather_by_zone = {r["zone_id"]: wx for r, wx in zip(baseline_rows, wx_list)}

        rows = compute_tier_rows(
            admin_level=cfg["admin_level"],
            date_str=today_str,
            scenario_type="live",
            geo_props=geo_props,
            baseline_rows=baseline_rows,
            weather_by_zone=weather_by_zone,
            default_parent=cfg["default_parent"],
        )

        write_csv(LIVE_DIR / cfg["live_file"], rows)
        append_history_csv(HISTORY_DIR / cfg["history_file"], today_str, rows)
        print(f"  [{cfg['admin_level']}] wrote {len(rows)} rows to live & history.")


if __name__ == "__main__":
    main()
