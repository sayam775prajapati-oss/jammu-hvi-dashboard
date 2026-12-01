/**
 * export_manager.js
 * Client-side CSV (UTF-8) and JSON exporter for active snapshots and full historical archives.
 * Naming convention: jammu_hvi_{admin_level}_{scope}_{YYYY-MM-DD}.{csv|json}
 */

window.ExportManager = (function () {
  "use strict";

  const EXPORT_COLUMNS = [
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
  ];

  function csvEscape(val) {
    if (val === null || val === undefined) return "";
    const str = String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function rowsToCsv(rows) {
    const header = EXPORT_COLUMNS.join(",");
    const body = rows.map((r) => EXPORT_COLUMNS.map((col) => csvEscape(r[col])).join(","));
    return "\uFEFF" + [header, ...body].join("\r\n");
  }

  function triggerBlobDownload(content, mimeType, filename) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 250);
  }

  function exportData({ adminLevel, scope, format, dateStr, rows }) {
    const safeDate = dateStr || new Date().toISOString().slice(0, 10);
    const filename = `jammu_hvi_${adminLevel}_${scope}_${safeDate}.${format}`;

    if (format === "csv") {
      const csvText = rowsToCsv(rows);
      triggerBlobDownload(csvText, "text/csv;charset=utf-8;", filename);
    } else if (format === "json") {
      const cleanRows = rows.map((r) => {
        const obj = {};
        for (const col of EXPORT_COLUMNS) {
          obj[col] = r[col] !== undefined ? r[col] : null;
        }
        return obj;
      });
      const jsonText = JSON.stringify(
        {
          dataset: "Jammu District Heat Vulnerability & Greening Atlas",
          admin_level: adminLevel,
          scope,
          exported_date: safeDate,
          record_count: cleanRows.length,
          records: cleanRows,
        },
        null,
        2
      );
      triggerBlobDownload(jsonText, "application/json;charset=utf-8;", filename);
    }
    return filename;
  }

  return {
    exportData,
    EXPORT_COLUMNS,
  };
})();
