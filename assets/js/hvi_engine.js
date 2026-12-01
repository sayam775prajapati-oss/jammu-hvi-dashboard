/**
 * hvi_engine.js
 * Exact IPCC Three-Pillar HVI, Satellite Choropleth Scales, Epoch Delta %,
 * Smart City JMP-2032 / CRCAP Benchmark, GPI, and Native Tree-Plantation Engine.
 */

window.HVIEngine = (function () {
  "use strict";

  const METRIC_META = {
    hvi_score: {
      key: "hvi_score",
      label: "Heat Vulnerability Index (HVI)",
      shortLabel: "HVI",
      unit: "/ 100",
      legendTitle: "Heat Vulnerability Index (0–100)",
      classes: [
        { label: "Critical (75.0 – 100.0)", color: "#d7191c", min: 75.0 },
        { label: "High (55.0 – 74.9)", color: "#fdae61", min: 55.0 },
        { label: "Moderate (35.0 – 54.9)", color: "#ffffbf", min: 35.0 },
        { label: "Low (0.0 – 34.9)", color: "#2b83ba", min: -Infinity },
      ],
    },
    lst_c: {
      key: "lst_c",
      label: "Land Surface Temp (LST)",
      shortLabel: "LST",
      unit: "°C",
      legendTitle: "Land Surface Temp (LST, °C)",
      classes: [
        { label: "≥ 46.0 °C (Extreme)", color: "#d7191c", min: 46.0 },
        { label: "42.0 – 45.9 °C (Very Hot)", color: "#fdae61", min: 42.0 },
        { label: "38.0 – 41.9 °C (Warm)", color: "#ffffbf", min: 38.0 },
        { label: "34.0 – 37.9 °C (Moderate)", color: "#abdda4", min: 34.0 },
        { label: "< 34.0 °C (Cooler)", color: "#2b83ba", min: -Infinity },
      ],
    },
    ndbi: {
      key: "ndbi",
      label: "Built-Up Index (NDBI)",
      shortLabel: "NDBI",
      unit: "",
      legendTitle: "Built-Up Index (NDBI, -1 to +1)",
      classes: [
        { label: "> +0.15 (Dense Concrete)", color: "#d73027", min: 0.150001 },
        { label: "+0.05 to +0.15 (Urban)", color: "#fc8d59", min: 0.05 },
        { label: "-0.05 to +0.05 (Mixed)", color: "#fee08b", min: -0.05 },
        { label: "-0.15 to -0.05 (Semi-Green)", color: "#91cf60", min: -0.15 },
        { label: "< -0.15 (Natural / Vegetated)", color: "#1a9850", min: -Infinity },
      ],
    },
    ndvi: {
      key: "ndvi",
      label: "Vegetation Index (NDVI)",
      shortLabel: "NDVI",
      unit: "",
      legendTitle: "Vegetation Index (NDVI, -1 to +1)",
      classes: [
        { label: "> 0.50 (Dense Canopy)", color: "#1a9850", min: 0.500001 },
        { label: "0.35 – 0.50 (Healthy Green)", color: "#91cf60", min: 0.35 },
        { label: "0.25 – 0.35 (Moderate)", color: "#fee08b", min: 0.25 },
        { label: "0.15 – 0.25 (Sparse)", color: "#fc8d59", min: 0.15 },
        { label: "< 0.15 (Barren / Built-Up)", color: "#d73027", min: -Infinity },
      ],
    },
    feels_like_c: {
      key: "feels_like_c",
      label: "Air Max / Feels-Like Temp",
      shortLabel: "Air Temp",
      unit: "°C",
      legendTitle: "Air Max / Feels-Like Temp (°C)",
      classes: [
        { label: "≥ 42.0 °C (Critical)", color: "#d7191c", min: 42.0 },
        { label: "38.0 – 41.9 °C / +0.5°C > Mean", color: "#fdae61", min: 38.0 },
        { label: "34.0 – 37.9 °C (Moderate)", color: "#ffffbf", min: 34.0 },
        { label: "< 34.0 °C (Low)", color: "#2b83ba", min: -Infinity },
      ],
    },
    gpi_score: {
      key: "gpi_score",
      label: "Greening Priority (GPI)",
      shortLabel: "GPI",
      unit: "/ 100",
      legendTitle: "Green Priority Index (GPI, 0–100)",
      classes: [
        { label: "75.0 – 100.0 (Urgent Priority)", color: "#d7191c", min: 75.0 },
        { label: "55.0 – 74.9 (High Priority)", color: "#fdae61", min: 55.0 },
        { label: "35.0 – 54.9 (Moderate Priority)", color: "#ffffbf", min: 35.0 },
        { label: "0.0 – 34.9 (Lower Priority)", color: "#2b83ba", min: -Infinity },
      ],
    },
  };

  function safeNum(v, fallback = 0) {
    if (v === null || v === undefined || v === "") return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function clamp(v, lo = 0, hi = 1) {
    return Math.max(lo, Math.min(hi, v));
  }

  function minMaxNorm(arr) {
    if (!arr.length) return [];
    const mn = Math.min(...arr);
    const mx = Math.max(...arr);
    const span = mx - mn;
    if (span <= 1e-12) return arr.map(() => 0.5);
    return arr.map((v) => clamp((v - mn) / span, 0, 1));
  }

  function classifyHVITier(score) {
    if (score >= 75.0) return "Critical";
    if (score >= 55.0) return "High";
    if (score >= 35.0) return "Moderate";
    return "Low";
  }

  /**
   * Merge baseline satellite row + live/scenario telemetry row and ensure
   * all HVI, GPI, Epoch Delta %, Smart City Benchmark, and Tree recommendations exist.
   */
  function enrichTierRecords(telemetryRows, baselineMap) {
    const lstVals = telemetryRows.map((r) => safeNum(r.lst_c));
    const ndbiVals = telemetryRows.map((r) => safeNum(r.ndbi));
    const ndviVals = telemetryRows.map((r) => safeNum(r.ndvi));
    const popVals = telemetryRows.map((r) => safeNum(r.pop_density_km2, 0));
    const feelsVals = telemetryRows.map((r) => safeNum(r.feels_like_c));

    const nLst = minMaxNorm(lstVals);
    const nNdbi = minMaxNorm(ndbiVals);
    const nNdvi = minMaxNorm(ndviVals);
    const nPop = minMaxNorm(popVals);
    const nFeels = minMaxNorm(feelsVals);

    const districtMeanFeels =
      feelsVals.length > 0 ? feelsVals.reduce((a, b) => a + b, 0) / feelsVals.length : 0;

    return telemetryRows.map((row, idx) => {
      const base = baselineMap[row.zone_id] || {};
      const lst_c = safeNum(row.lst_c, safeNum(base.lst_c));
      const prev_lst_c = safeNum(base.prev_lst_c, lst_c);
      const ndvi = safeNum(row.ndvi, safeNum(base.ndvi));
      const prev_ndvi = safeNum(base.prev_ndvi, ndvi);
      const ndbi = safeNum(row.ndbi, safeNum(base.ndbi));
      const prev_ndbi = safeNum(base.prev_ndbi, ndbi);
      const green_cover_pct = safeNum(row.green_cover_pct, safeNum(base.green_cover_pct));
      const prev_green_cover_pct = safeNum(base.prev_green_cover_pct, green_cover_pct);
      const builtup_cover_pct = safeNum(row.builtup_cover_pct, safeNum(base.builtup_cover_pct));
      const prev_builtup_cover_pct = safeNum(base.prev_builtup_cover_pct, builtup_cover_pct);
      const temp_max_c = safeNum(row.temp_max_c);
      const feels_like_c = safeNum(row.feels_like_c);
      const humidity_pct = safeNum(row.humidity_pct);
      const pop_density_km2 =
        row.pop_density_km2 !== "" && row.pop_density_km2 !== undefined
          ? safeNum(row.pop_density_km2)
          : null;

      // Exact IPCC 3-Pillar HVI
      const expRaw = 0.4 * nLst[idx] + 0.3 * nNdbi[idx] + 0.3 * nFeels[idx];
      const sensRaw = nPop[idx];
      const coolRaw = 1.0 - nNdvi[idx];

      const exposure_idx =
        row.exposure_idx !== undefined && row.exposure_idx !== ""
          ? safeNum(row.exposure_idx) <= 1.0
            ? Math.round(safeNum(row.exposure_idx) * 1000) / 10
            : safeNum(row.exposure_idx)
          : Math.round(expRaw * 1000) / 10;

      const sensitivity_idx =
        row.sensitivity_idx !== undefined && row.sensitivity_idx !== ""
          ? safeNum(row.sensitivity_idx) <= 1.0
            ? Math.round(safeNum(row.sensitivity_idx) * 1000) / 10
            : safeNum(row.sensitivity_idx)
          : Math.round(sensRaw * 1000) / 10;

      const cooling_deficit_idx =
        row.cooling_deficit_idx !== undefined && row.cooling_deficit_idx !== ""
          ? safeNum(row.cooling_deficit_idx) <= 1.0
            ? Math.round(safeNum(row.cooling_deficit_idx) * 1000) / 10
            : safeNum(row.cooling_deficit_idx)
          : Math.round(coolRaw * 1000) / 10;

      const hvi_score =
        row.hvi_score !== undefined && row.hvi_score !== ""
          ? safeNum(row.hvi_score)
          : Math.round(100.0 * (0.4 * expRaw + 0.3 * sensRaw + 0.3 * coolRaw) * 10) / 10;

      const gpi_score =
        row.gpi_score !== undefined && row.gpi_score !== ""
          ? safeNum(row.gpi_score)
          : Math.round(100.0 * (0.4 * nLst[idx] + 0.3 * nPop[idx] + 0.3 * (1.0 - nNdvi[idx])) * 10) / 10;

      const hvi_tier = row.hvi_tier || classifyHVITier(hvi_score);

      // Epoch-over-Epoch Delta %
      const delta_green_pct =
        prev_green_cover_pct > 0
          ? ((green_cover_pct - prev_green_cover_pct) / prev_green_cover_pct) * 100
          : 0;
      const delta_builtup_pct =
        prev_builtup_cover_pct > 0
          ? ((builtup_cover_pct - prev_builtup_cover_pct) / prev_builtup_cover_pct) * 100
          : 0;
      const delta_lst_c = lst_c - prev_lst_c;
      const delta_lst_pct = prev_lst_c !== 0 ? (delta_lst_c / prev_lst_c) * 100 : 0;
      const delta_ndvi_pct =
        Math.abs(prev_ndvi) > 1e-6 ? ((ndvi - prev_ndvi) / Math.abs(prev_ndvi)) * 100 : 0;
      const delta_ndbi = ndbi - prev_ndbi;

      // Smart City Benchmark (JMP-2032 & CRCAP)
      const benchmark = evaluateSmartCityBenchmark({
        green_cover_pct,
        ndvi,
        ndbi,
        delta_green_pct,
        delta_builtup_pct,
      });

      // Native Tree Recommendations
      const plantation = recommendPlantation({
        zone_name: row.zone_name,
        parent_name: row.parent_name,
        admin_level: row.admin_level,
        ndbi,
        ndvi,
        lst_c,
      });

      const diagnostic = buildDiagnosticSentence({
        zone_name: row.zone_name,
        hvi_score,
        hvi_tier,
        exposure_idx,
        sensitivity_idx,
        cooling_deficit_idx,
        lst_c,
        ndvi,
        ndbi,
        feels_like_c,
      });

      return {
        ...row,
        lst_c,
        prev_lst_c,
        ndvi,
        prev_ndvi,
        ndbi,
        prev_ndbi,
        green_cover_pct,
        prev_green_cover_pct,
        builtup_cover_pct,
        prev_builtup_cover_pct,
        curr_epoch: base.curr_epoch || "2025-06",
        prev_epoch: base.prev_epoch || "2023-06",
        temp_max_c,
        feels_like_c,
        humidity_pct,
        pop_density_km2,
        exposure_idx,
        sensitivity_idx,
        cooling_deficit_idx,
        hvi_score,
        hvi_tier,
        gpi_score,
        delta_green_pct,
        delta_builtup_pct,
        delta_lst_c,
        delta_lst_pct,
        delta_ndvi_pct,
        delta_ndbi,
        benchmark,
        plantation,
        diagnostic,
        districtMeanFeels,
      };
    });
  }

  function evaluateSmartCityBenchmark({
    green_cover_pct,
    ndvi,
    ndbi,
    delta_green_pct,
    delta_builtup_pct,
  }) {
    let status = "Lagging";
    let fullLabel = "Lagging (Urbanization Outpacing Greening)";
    let badgeClass = "badge-amber";

    if ((green_cover_pct < 18.4 || ndvi < 0.21) && ndbi > 0.10) {
      status = "Critical Deficit";
      fullLabel = "Critical Deficit (Heat-Stressed Core)";
      badgeClass = "badge-red";
    } else if (delta_builtup_pct > delta_green_pct) {
      status = "Lagging";
      fullLabel = "Lagging (Urbanization Outpacing Greening)";
      badgeClass = "badge-amber";
    } else if (green_cover_pct >= 18.4 && delta_green_pct >= delta_builtup_pct) {
      status = "On Track";
      fullLabel = "On Track (Balanced Smart Growth)";
      badgeClass = "badge-green";
    }

    let paceNote = "";
    if (delta_builtup_pct > 0 && delta_green_pct > 0) {
      const ratio = delta_green_pct / delta_builtup_pct;
      if (ratio < 1) {
        const factor = (delta_builtup_pct / delta_green_pct).toFixed(1);
        paceNote = `Green-to-Urbanization Pace Ratio: ${ratio.toFixed(2)} — impervious construction is expanding ${factor}x faster than tree canopy.`;
      } else {
        paceNote = `Green-to-Urbanization Pace Ratio: ${ratio.toFixed(2)} — vegetation growth is keeping pace with built-up expansion.`;
      }
    } else if (delta_builtup_pct > delta_green_pct) {
      paceNote = `Built-up area shifted ${delta_builtup_pct >= 0 ? "+" : ""}${delta_builtup_pct.toFixed(1)}% vs. Green Cover ${delta_green_pct >= 0 ? "+" : ""}${delta_green_pct.toFixed(1)}%.`;
    } else {
      paceNote = `Green Cover (${green_cover_pct.toFixed(1)}%) vs. JMP-2032 18.4% floor; Mean NDVI ${ndvi.toFixed(2)} (cooling onset ≥ 0.21).`;
    }

    return { status, fullLabel, badgeClass, paceNote };
  }

  function recommendPlantation({ zone_name, parent_name, admin_level, ndbi, ndvi }) {
    const text = `${zone_name || ""} ${parent_name || ""}`.toLowerCase();
    const riparianKeywords = [
      "tawi",
      "canal",
      "sidhra",
      "gujjar",
      "bhagwati",
      "akhnoor",
      "jourian",
      "mandal",
      "phallain",
      "pargwal",
      "nallah",
      "river",
    ];
    const urbanKeywords = [
      "narwal",
      "gandhi nagar",
      "bus stand",
      "trikuta",
      "channi",
      "bahu",
      "jammu",
      "pacca danga",
      "rehari",
      "janipur",
      "talab tillo",
      "nanak nagar",
      "shastri nagar",
      "satwari",
      "digiana",
      "gangyal",
    ];

    const isRiparian = riparianKeywords.some((kw) => text.includes(kw));
    const isDenseUrban =
      (ndbi > 0.15 && ndvi < 0.20) ||
      (ndbi > 0.05 && ndvi < 0.22) ||
      (admin_level === "ward" && urbanKeywords.some((kw) => text.includes(kw)) && ndvi < 0.24);

    if (isDenseUrban) {
      return {
        morphology: "Dense Urban Core",
        intervention:
          "Arterial road avenue shade corridors, median strips, school/institutional compounds, under-flyover & Miyawaki pocket forests.",
        species: [
          "Neem (Azadirachta indica)",
          "Amaltas (Cassia fistula)",
          "Jamun (Syzygium cumini)",
          "Peepal (Ficus religiosa)",
        ],
      };
    }

    if (isRiparian) {
      return {
        morphology: "Blue-Green Riparian & Canal Zone",
        intervention:
          "Riparian bank stabilization, cooling greenways & blue-green buffer corridors aligned with Tawi Riverfront & Green Jammu initiatives.",
        species: [
          "Shisham (Dalbergia sissoo)",
          "Arjun (Terminalia arjuna)",
          "Jamun (Syzygium cumini)",
        ],
      };
    }

    return {
      morphology: "Peri-Urban & Southern Plains",
      intervention:
        "Canal-bund shelterbelts, village pond (talaab) periphery groves, and agricultural boundary windbreaks.",
      species: [
        "Shisham (Dalbergia sissoo)",
        "Neem (Azadirachta indica)",
        "Bael (Aegle marmelos)",
        "Peepal (Ficus religiosa)",
      ],
    };
  }

  function buildDiagnosticSentence(d) {
    const drivers = [
      { name: "Heat Exposure (LST/NDBI/Feels-Like)", val: d.exposure_idx },
      { name: "Human Sensitivity (Pop. Density)", val: d.sensitivity_idx },
      { name: "Cooling Deficit (Low NDVI)", val: d.cooling_deficit_idx },
    ].sort((a, b) => b.val - a.val);

    const primary = drivers[0];
    return `${d.zone_name} is in the ${d.hvi_tier} tier (HVI ${d.hvi_score.toFixed(1)}/100), driven primarily by ${primary.name} (${primary.val.toFixed(1)}/100) with LST at ${d.lst_c.toFixed(1)}°C, NDVI ${d.ndvi.toFixed(2)}, and Feels-Like ${d.feels_like_c.toFixed(1)}°C.`;
  }

  function getMetricColor(metricKey, record) {
    if (!record) return "#cbd5e1";
    const val = safeNum(record[metricKey]);
    if (metricKey === "feels_like_c") {
      if (val >= 42.0) return "#d7191c";
      if (val >= 38.0 || val >= (record.districtMeanFeels || 0) + 0.5) return "#fdae61";
      if (val >= 34.0) return "#ffffbf";
      return "#2b83ba";
    }
    const meta = METRIC_META[metricKey];
    if (!meta) return "#cbd5e1";
    for (const cls of meta.classes) {
      if (val >= cls.min) return cls.color;
    }
    return meta.classes[meta.classes.length - 1].color;
  }

  function getTierBadgeClass(tier) {
    if (tier === "Critical") return "tier-critical";
    if (tier === "High") return "tier-high";
    if (tier === "Moderate") return "tier-moderate";
    return "tier-low";
  }

  return {
    METRIC_META,
    enrichTierRecords,
    getMetricColor,
    getTierBadgeClass,
    classifyHVITier,
  };
})();
