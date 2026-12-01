/**
 * app.js
 * Jammu District Heat Vulnerability & Greening Atlas
 * 100% client-side Leaflet + HVIEngine + ExportManager controller.
 */

(function () {
  "use strict";

  const LEVEL_FILES = {
    block: {
      label: "20 Blocks",
      geo: "data/geo/jammu_blocks_final.geojson",
      baseline: "data/baseline/satellite_blocks_20.csv",
      live: "data/live/latest_blocks_20.csv",
      history: "data/history/history_blocks.csv",
    },
    ulb: {
      label: "8 ULBs",
      geo: "data/geo/jammu_ulbs_8.geojson",
      baseline: "data/baseline/satellite_ulbs_8.csv",
      live: "data/live/latest_ulbs_8.csv",
      history: "data/history/history_ulbs.csv",
    },
    ward: {
      label: "141 Wards",
      geo: "data/geo/jammu_wards_141.geojson",
      baseline: "data/baseline/satellite_wards_141.csv",
      live: "data/live/latest_wards_141.csv",
      history: "data/history/history_wards.csv",
    },
  };

  const ESRI_STREET_URL =
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}";
  const ESRI_SATELLITE_URL =
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

  const state = {
    adminLevel: "block",
    metric: "hvi_score",
    scenario: "live", // 'live' | 'summer_peak' | 'history'
    historyDate: null,
    basemap: "street",
    selectedZoneId: null,
    geoCache: {},
    baselineCache: {},
    liveCache: {},
    historyCache: {},
    summerPeakData: null,
    districtGeo: null,
    activeRecords: [],
    activeRecordMap: {},
    searchIndex: [],
  };

  let map;
  let streetLayer;
  let satelliteLayer;
  let districtBorderLayer;
  let activeGeoLayer;
  const featureLayerById = {};

  // --- Utilities ---
  async function fetchJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
    return res.json();
  }

  async function fetchCsv(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
    const text = await res.text();
    const parsed = Papa.parse(text, { header: true, skipEmptyLines: true });
    return parsed.data || [];
  }

  async function ensureLevelData(level) {
    const cfg = LEVEL_FILES[level];
    if (!state.geoCache[level]) {
      state.geoCache[level] = await fetchJson(cfg.geo);
    }
    if (!state.baselineCache[level]) {
      const rows = await fetchCsv(cfg.baseline);
      const mapObj = {};
      rows.forEach((r) => {
        mapObj[r.zone_id] = r;
      });
      state.baselineCache[level] = mapObj;
    }
    if (!state.liveCache[level]) {
      state.liveCache[level] = await fetchCsv(cfg.live);
    }
    if (!state.historyCache[level]) {
      state.historyCache[level] = await fetchCsv(cfg.history);
    }
  }

  async function ensureSummerPeak() {
    if (!state.summerPeakData) {
      state.summerPeakData = await fetchJson("data/live/summer_peak_2026_06_10.json");
    }
  }

  function getTelemetryRowsForCurrentState() {
    const level = state.adminLevel;
    if (state.scenario === "live") {
      return state.liveCache[level] || [];
    }
    if (state.scenario === "summer_peak") {
      return (state.summerPeakData && state.summerPeakData[level]) || [];
    }
    if (state.scenario === "history") {
      const allHist = state.historyCache[level] || [];
      if (!state.historyDate) return allHist;
      return allHist.filter((r) => r.date === state.historyDate);
    }
    return [];
  }

  // --- Map Initialization ---
  function initMap() {
    map = L.map("map", {
      center: [32.73, 74.82],
      zoom: 10,
      zoomControl: true,
    });

    streetLayer = L.tileLayer(ESRI_STREET_URL, {
      attribution: "Tiles &copy; Esri &mdash; Source: Esri, DeLorme, NAVTEQ",
      maxZoom: 19,
    });

    satelliteLayer = L.tileLayer(ESRI_SATELLITE_URL, {
      attribution: "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics",
      maxZoom: 19,
    });

    streetLayer.addTo(map);
  }

  function renderDistrictBorder() {
    if (!state.districtGeo) return;
    if (districtBorderLayer) {
      map.removeLayer(districtBorderLayer);
    }
    districtBorderLayer = L.geoJSON(state.districtGeo, {
      style: {
        color: "#000000",
        weight: 2.5,
        fillOpacity: 0,
        opacity: 0.95,
      },
      interactive: false,
    });
    const checked = document.getElementById("toggle-district-border").checked;
    if (checked) {
      districtBorderLayer.addTo(map);
    }
  }

  function styleFeature(feature) {
    const zid = feature.properties.zone_id;
    const rec = state.activeRecordMap[zid];
    const fillColor = HVIEngine.getMetricColor(state.metric, rec);
    const isSelected = state.selectedZoneId === zid;
    return {
      fillColor,
      fillOpacity: 0.76,
      color: isSelected ? "#0f172a" : "#334155",
      weight: isSelected ? 2.8 : state.adminLevel === "ward" ? 0.9 : 1.4,
      opacity: 0.9,
    };
  }

  function renderActiveLayer(fitBounds = true) {
    const geo = state.geoCache[state.adminLevel];
    const rawRows = getTelemetryRowsForCurrentState();
    const baseMap = state.baselineCache[state.adminLevel] || {};

    state.activeRecords = HVIEngine.enrichTierRecords(rawRows, baseMap);
    state.activeRecordMap = {};
    state.activeRecords.forEach((r) => {
      state.activeRecordMap[r.zone_id] = r;
    });

    // Update freshness pill
    const dateVal =
      state.activeRecords.length > 0 ? state.activeRecords[0].date : "—";
    const scenTag =
      state.scenario === "summer_peak"
        ? "Peak Demo"
        : state.scenario === "history"
        ? "Archive"
        : "Live";
    document.getElementById("freshness-pill").textContent = `Updated: ${dateVal} (${scenTag})`;

    if (activeGeoLayer) {
      map.removeLayer(activeGeoLayer);
    }
    Object.keys(featureLayerById).forEach((k) => delete featureLayerById[k]);

    activeGeoLayer = L.geoJSON(geo, {
      style: styleFeature,
      onEachFeature: (feature, layer) => {
        const zid = feature.properties.zone_id;
        featureLayerById[zid] = layer;

        layer.on({
          mouseover: (e) => {
            const target = e.target;
            target.setStyle({ weight: 2.8, color: "#0f172a", fillOpacity: 0.88 });
            if (!L.Browser.ie && !L.Browser.opera && !L.Browser.edge) {
              target.bringToFront();
            }
            if (districtBorderLayer && map.hasLayer(districtBorderLayer)) {
              districtBorderLayer.bringToFront();
            }
          },
          mouseout: (e) => {
            activeGeoLayer.resetStyle(e.target);
          },
          click: () => {
            selectZone(zid, false);
          },
        });

        const rec = state.activeRecordMap[zid];
        const parent =
          (rec && rec.parent_name) ||
          feature.properties.ulb_clean ||
          "Jammu District";
        const hviTxt = rec ? `${rec.hvi_score.toFixed(1)} (${rec.hvi_tier})` : "—";
        const feelsTxt = rec ? `${rec.feels_like_c.toFixed(1)} °C` : "—";

        layer.bindTooltip(
          `<div class="jammu-tooltip">
            <strong>${feature.properties.zone_name}</strong><br/>
            <span style="color:#64748b">${parent}</span><br/>
            HVI: <strong>${hviTxt}</strong> &bull; Feels-Like: <strong>${feelsTxt}</strong>
          </div>`,
          { sticky: true, direction: "auto", opacity: 0.96 }
        );
      },
    }).addTo(map);

    if (districtBorderLayer && map.hasLayer(districtBorderLayer)) {
      districtBorderLayer.bringToFront();
    }

    if (fitBounds && activeGeoLayer.getBounds().isValid()) {
      map.fitBounds(activeGeoLayer.getBounds(), { padding: [18, 18] });
    }

    // Update UI components
    updateLegend();
    updateKPIs();
    updateTop10GPI();

    if (state.selectedZoneId && state.activeRecordMap[state.selectedZoneId]) {
      renderInspector(state.selectedZoneId);
    } else if (state.activeRecords.length > 0) {
      // Auto-select top HVI zone if none selected in current layer
      const topZone = [...state.activeRecords].sort((a, b) => b.hvi_score - a.hvi_score)[0];
      selectZone(topZone.zone_id, false);
    }
  }

  function recolorActiveLayer() {
    if (!activeGeoLayer) return;
    activeGeoLayer.setStyle(styleFeature);
    updateLegend();
  }

  function selectZone(zoneId, flyTo = false) {
    state.selectedZoneId = zoneId;
    if (activeGeoLayer) {
      activeGeoLayer.setStyle(styleFeature);
    }
    const layer = featureLayerById[zoneId];
    if (layer) {
      if (flyTo && layer.getBounds) {
        map.flyToBounds(layer.getBounds(), { padding: [40, 40], maxZoom: 14, duration: 0.65 });
      }
      layer.bringToFront();
      if (districtBorderLayer && map.hasLayer(districtBorderLayer)) {
        districtBorderLayer.bringToFront();
      }
    }
    renderInspector(zoneId);
  }

  // --- UI Updaters ---
  function updateLegend() {
    const meta = HVIEngine.METRIC_META[state.metric];
    if (!meta) return;
    document.getElementById("legend-title").textContent = meta.legendTitle;
    const container = document.getElementById("legend-items");
    container.innerHTML = meta.classes
      .map(
        (c) => `
      <div class="legend-row">
        <span class="legend-swatch" style="background:${c.color}"></span>
        <span>${c.label}</span>
      </div>`
      )
      .join("");
  }

  function updateKPIs() {
    const recs = state.activeRecords;
    if (!recs.length) return;

    const meanHvi = recs.reduce((s, r) => s + r.hvi_score, 0) / recs.length;
    const critCount = recs.filter((r) => r.hvi_score >= 75.0).length;
    const meanLst = recs.reduce((s, r) => s + r.lst_c, 0) / recs.length;

    const onTrack = recs.filter((r) => r.benchmark.status === "On Track").length;
    const lagging = recs.filter((r) => r.benchmark.status === "Lagging").length;
    const deficit = recs.filter((r) => r.benchmark.status === "Critical Deficit").length;

    document.getElementById("kpi-mean-hvi").textContent = `${meanHvi.toFixed(1)} / 100`;
    document.getElementById("kpi-critical-count").textContent = `${critCount} / ${recs.length}`;
    document.getElementById("kpi-mean-lst").textContent = `${meanLst.toFixed(1)} °C`;
    document.getElementById("kpi-green-pace").textContent =
      `${onTrack} On Track · ${lagging} Lag · ${deficit} Def`;
  }

  function renderInspector(zoneId) {
    const rec = state.activeRecordMap[zoneId];
    const geoFeat = (state.geoCache[state.adminLevel]?.features || []).find(
      (f) => f.properties.zone_id === zoneId
    );
    if (!rec) return;

    const areaKm2 = geoFeat?.properties?.area_km2
      ? `${Number(geoFeat.properties.area_km2).toFixed(2)} km²`
      : "";

    document.getElementById("insp-name").textContent = rec.zone_name;
    document.getElementById("insp-meta").textContent = `${rec.parent_name} • ${rec.zone_id}${areaKm2 ? " • " + areaKm2 : ""}`;

    const badge = document.getElementById("insp-tier-badge");
    badge.textContent = rec.hvi_tier;
    badge.className = `tier-badge ${HVIEngine.getTierBadgeClass(rec.hvi_tier)}`;
    badge.classList.remove("hidden");

    document.getElementById("insp-body").classList.remove("hidden");

    document.getElementById("insp-hvi-score").textContent = `${rec.hvi_score.toFixed(1)} / 100`;
    document.getElementById("insp-gpi-score").textContent = `${rec.gpi_score.toFixed(1)} / 100`;

    // 3-Pillar Progress Bars
    document.getElementById("insp-exp-val").textContent = `${rec.exposure_idx.toFixed(1)} / 100`;
    document.getElementById("insp-exp-bar").style.width = `${Math.min(100, rec.exposure_idx)}%`;

    document.getElementById("insp-sens-val").textContent = `${rec.sensitivity_idx.toFixed(1)} / 100`;
    document.getElementById("insp-sens-bar").style.width = `${Math.min(100, rec.sensitivity_idx)}%`;

    document.getElementById("insp-cool-val").textContent = `${rec.cooling_deficit_idx.toFixed(1)} / 100`;
    document.getElementById("insp-cool-bar").style.width = `${Math.min(100, rec.cooling_deficit_idx)}%`;

    document.getElementById("insp-diagnostic").textContent = rec.diagnostic;

    // Raw Metrics
    document.getElementById("insp-lst").textContent = `${rec.lst_c.toFixed(1)} °C`;
    document.getElementById("insp-temp").textContent = `${rec.temp_max_c.toFixed(1)} / ${rec.feels_like_c.toFixed(1)} °C`;
    document.getElementById("insp-hum").textContent = `${rec.humidity_pct}%`;
    document.getElementById("insp-ndvi").textContent = rec.ndvi.toFixed(3);
    document.getElementById("insp-ndbi").textContent = (rec.ndbi >= 0 ? "+" : "") + rec.ndbi.toFixed(3);
    document.getElementById("insp-green").textContent = `${rec.green_cover_pct.toFixed(1)}%`;
    document.getElementById("insp-built").textContent = `${rec.builtup_cover_pct.toFixed(1)}%`;
    document.getElementById("insp-pop").textContent =
      rec.pop_density_km2 !== null ? `${rec.pop_density_km2.toFixed(0)} /km²` : "Baseline (N/A)";

    // Epoch Deltas
    document.getElementById("insp-epochs").textContent = `${rec.prev_epoch} → ${rec.curr_epoch}`;
    const fmtDelta = (v, unit = "%") => `${v >= 0 ? "+" : ""}${v.toFixed(1)}${unit}`;
    const deltasHtml = [
      {
        label: `Green Cover ${fmtDelta(rec.delta_green_pct)}`,
        good: rec.delta_green_pct >= 0,
      },
      {
        label: `Built-Up ${fmtDelta(rec.delta_builtup_pct)}`,
        good: rec.delta_builtup_pct <= 0,
      },
      {
        label: `LST ${fmtDelta(rec.delta_lst_c, "°C")} (${fmtDelta(rec.delta_lst_pct)})`,
        good: rec.delta_lst_c <= 0,
      },
      {
        label: `NDVI ${fmtDelta(rec.delta_ndvi_pct)}`,
        good: rec.delta_ndvi_pct >= 0,
      },
    ]
      .map(
        (d) =>
          `<span class="delta-pill ${d.good ? "delta-good" : "delta-bad"}">${d.label}</span>`
      )
      .join("");
    document.getElementById("insp-deltas").innerHTML = deltasHtml;

    // Smart City Benchmark
    const bBadge = document.getElementById("insp-benchmark-badge");
    bBadge.textContent = rec.benchmark.fullLabel;
    bBadge.className = `benchmark-badge ${rec.benchmark.badgeClass}`;
    document.getElementById("insp-benchmark-note").textContent = rec.benchmark.paceNote;

    // Native Tree Plantation Engine
    document.getElementById("insp-morph").textContent = rec.plantation.morphology;
    document.getElementById("insp-intervention").textContent = rec.plantation.intervention;
    document.getElementById("insp-species").innerHTML = rec.plantation.species
      .map((s) => `<span class="species-pill">${s}</span>`)
      .join("");
  }

  function updateTop10GPI() {
    const top10 = [...state.activeRecords]
      .sort((a, b) => b.gpi_score - a.gpi_score)
      .slice(0, 10);

    const tbody = document.getElementById("gpi-tbody");
    tbody.innerHTML = top10
      .map(
        (r, i) => `
      <tr class="gpi-row" data-zone-id="${r.zone_id}">
        <td><strong>${i + 1}</strong></td>
        <td><strong>${r.zone_name}</strong><br/><span style="color:#64748b;font-size:10px">${r.parent_name}</span></td>
        <td><strong>${r.gpi_score.toFixed(1)}</strong></td>
        <td>${r.green_cover_pct.toFixed(1)}%</td>
        <td>${r.plantation.morphology}</td>
      </tr>`
      )
      .join("");

    tbody.querySelectorAll(".gpi-row").forEach((row) => {
      row.addEventListener("click", () => {
        selectZone(row.dataset.zoneId, true);
      });
    });
  }

  // --- Search Index (All 20 Blocks + 8 ULBs + 141 Wards) ---
  async function buildGlobalSearchIndex() {
    await Promise.all(["block", "ulb", "ward"].map((lvl) => ensureLevelData(lvl)));
    const items = [];
    for (const lvl of ["block", "ulb", "ward"]) {
      const geo = state.geoCache[lvl];
      const tag = lvl === "block" ? "Block" : lvl === "ulb" ? "ULB" : "Ward";
      (geo.features || []).forEach((f) => {
        const p = f.properties;
        items.push({
          level: lvl,
          tag,
          zone_id: p.zone_id,
          zone_name: p.zone_name,
          parent: p.ulb_clean || "Jammu District",
          searchText: `${p.zone_name} ${p.ulb_clean || ""} ${p.zone_id}`.toLowerCase(),
        });
      });
    }
    state.searchIndex = items;
    populateHistoryDates();
  }

  function populateHistoryDates() {
    const blockHist = state.historyCache.block || [];
    const dates = [...new Set(blockHist.map((r) => r.date).filter(Boolean))].sort().reverse();
    const select = document.getElementById("history-date-select");
    select.innerHTML = dates.map((d) => `<option value="${d}">${d}</option>`).join("");
    if (dates.length > 0 && !state.historyDate) {
      state.historyDate = dates[0];
    }
  }

  // --- Event Wiring ---
  function wireControls() {
    // Administrative Scale Tabs
    document.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const lvl = btn.dataset.level;
        if (lvl === state.adminLevel) return;
        document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.adminLevel = lvl;
        state.selectedZoneId = null;

        document.getElementById("export-layer-label").textContent = LEVEL_FILES[lvl].label;
        const urbanBtn = document.getElementById("btn-zoom-urban-core");
        if (lvl === "ward") {
          urbanBtn.classList.remove("hidden");
        } else {
          urbanBtn.classList.add("hidden");
        }

        await ensureLevelData(lvl);
        renderActiveLayer(true);
      });
    });

    // Metric Selector
    document.getElementById("metric-select").addEventListener("change", (e) => {
      state.metric = e.target.value;
      recolorActiveLayer();
    });

    // Scenario Switcher
    const scenSelect = document.getElementById("scenario-select");
    const histDateSelect = document.getElementById("history-date-select");

    scenSelect.addEventListener("change", async (e) => {
      state.scenario = e.target.value;
      if (state.scenario === "summer_peak") {
        histDateSelect.classList.add("hidden");
        await ensureSummerPeak();
      } else if (state.scenario === "history") {
        histDateSelect.classList.remove("hidden");
        if (!state.historyDate && histDateSelect.value) {
          state.historyDate = histDateSelect.value;
        }
      } else {
        histDateSelect.classList.add("hidden");
      }
      renderActiveLayer(false);
    });

    histDateSelect.addEventListener("change", (e) => {
      state.historyDate = e.target.value;
      if (state.scenario === "history") {
        renderActiveLayer(false);
      }
    });

    // Basemap Radio
    document.querySelectorAll('input[name="basemap"]').forEach((radio) => {
      radio.addEventListener("change", (e) => {
        state.basemap = e.target.value;
        if (state.basemap === "street") {
          if (map.hasLayer(satelliteLayer)) map.removeLayer(satelliteLayer);
          streetLayer.addTo(map);
        } else {
          if (map.hasLayer(streetLayer)) map.removeLayer(streetLayer);
          satelliteLayer.addTo(map);
        }
      });
    });

    // District Border Toggle
    document.getElementById("toggle-district-border").addEventListener("change", (e) => {
      if (!districtBorderLayer) return;
      if (e.target.checked) {
        districtBorderLayer.addTo(map);
        districtBorderLayer.bringToFront();
      } else {
        map.removeLayer(districtBorderLayer);
      }
    });

    // Zoom to Jammu Urban Core
    document.getElementById("btn-zoom-urban-core").addEventListener("click", () => {
      map.flyTo([32.7266, 74.857], 13, { duration: 0.7 });
    });

    // Collapsible Left Drawer
    const drawer = document.getElementById("left-drawer");
    const drawerToggle = document.getElementById("drawer-toggle");
    drawerToggle.addEventListener("click", () => {
      const collapsed = drawer.classList.toggle("collapsed");
      drawerToggle.textContent = collapsed ? "▶" : "◀";
      setTimeout(() => map.invalidateSize(), 240);
    });

    // Collapsible Top-10 GPI Table
    const gpiBtn = document.getElementById("gpi-collapse-btn");
    const gpiWrap = document.getElementById("gpi-table-wrap");
    const gpiChev = document.getElementById("gpi-chevron");
    gpiBtn.addEventListener("click", () => {
      const hidden = gpiWrap.classList.toggle("hidden");
      gpiBtn.setAttribute("aria-expanded", String(!hidden));
      gpiChev.textContent = hidden ? "▸" : "▾";
    });

    // Autocomplete Search
    const searchInput = document.getElementById("zone-search");
    const searchResults = document.getElementById("search-results");

    searchInput.addEventListener("input", () => {
      const q = searchInput.value.trim().toLowerCase();
      if (!q) {
        searchResults.classList.add("hidden");
        return;
      }
      const matches = state.searchIndex.filter((it) => it.searchText.includes(q)).slice(0, 12);
      if (!matches.length) {
        searchResults.innerHTML = `<div class="search-item"><span>No matching zones</span></div>`;
      } else {
        searchResults.innerHTML = matches
          .map(
            (m) => `
          <div class="search-item" data-level="${m.level}" data-id="${m.zone_id}">
            <div>
              <strong>${m.zone_name}</strong><br/>
              <span style="color:#64748b;font-size:10.5px">${m.parent}</span>
            </div>
            <span class="search-item-sub">${m.tag}</span>
          </div>`
          )
          .join("");
      }
      searchResults.classList.remove("hidden");

      searchResults.querySelectorAll(".search-item[data-id]").forEach((el) => {
        el.addEventListener("click", async () => {
          const targetLvl = el.dataset.level;
          const targetId = el.dataset.id;
          searchResults.classList.add("hidden");
          searchInput.value = el.querySelector("strong").textContent;

          if (targetLvl !== state.adminLevel) {
            document.querySelectorAll(".seg-btn").forEach((b) => {
              b.classList.toggle("active", b.dataset.level === targetLvl);
            });
            state.adminLevel = targetLvl;
            document.getElementById("export-layer-label").textContent = LEVEL_FILES[targetLvl].label;
            const urbanBtn = document.getElementById("btn-zoom-urban-core");
            urbanBtn.classList.toggle("hidden", targetLvl !== "ward");
            await ensureLevelData(targetLvl);
            renderActiveLayer(false);
          }
          selectZone(targetId, true);
        });
      });
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".search-wrap")) {
        searchResults.classList.add("hidden");
      }
      if (!e.target.closest(".export-wrap")) {
        document.getElementById("export-menu").classList.add("hidden");
      }
    });

    // Export Dropdown
    const exportToggle = document.getElementById("btn-download-toggle");
    const exportMenu = document.getElementById("export-menu");
    exportToggle.addEventListener("click", () => {
      exportMenu.classList.toggle("hidden");
    });

    exportMenu.querySelectorAll(".export-item").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const scope = btn.dataset.scope;
        const format = btn.dataset.format;
        exportMenu.classList.add("hidden");

        await ensureLevelData(state.adminLevel);
        const rows =
          scope === "history"
            ? state.historyCache[state.adminLevel] || []
            : state.activeRecords;

        const dateStr =
          state.activeRecords.length > 0
            ? state.activeRecords[0].date
            : new Date().toISOString().slice(0, 10);

        ExportManager.exportData({
          adminLevel: state.adminLevel,
          scope,
          format,
          dateStr,
          rows,
        });
      });
    });
  }

  // --- Bootstrap ---
  async function init() {
    initMap();
    wireControls();

    const [districtGeo] = await Promise.all([
      fetchJson("data/geo/jammu_district.geojson"),
      ensureLevelData("block"),
    ]);
    state.districtGeo = districtGeo;
    renderDistrictBorder();
    renderActiveLayer(true);

    // Preload ULB, Ward, and History data in background for instant search & switching
    buildGlobalSearchIndex().catch((err) => console.error("Search index preload error:", err));
  }

  document.addEventListener("DOMContentLoaded", () => {
    init().catch((err) => console.error("Dashboard initialization error:", err));
  });
})();
