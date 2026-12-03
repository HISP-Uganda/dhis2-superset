/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * ``applyChartEnhancementsGlobally`` iterates every registered chart
 * plugin and rewrites its ``controlPanel`` with the shared advanced
 * section plus — for every statistically supported chart — a prominent
 * "Data Variables" section exposing the Selected-variables toggle.
 *
 * Call this once after plugin registration (e.g. at the end of
 * MainPreset's constructor). The control-panel registry allows
 * overwrite, so the enhanced config seamlessly replaces the original —
 * and the HOFs are idempotent, so calling the installer more than once
 * never duplicates a section.
 */

import { getChartControlPanelRegistry } from '@superset-ui/core';
import { withEnhancedControls } from './withEnhancedControls';
import { getOptionsByType } from './optionsComposer';
import {
  buildCategoryAxisSection,
  CATEGORY_AXIS_SECTION_MARKER_KEY,
} from './sections/categoryAxisSection';

/**
 * Charts whose transformProps already call preprocessForVariableAxis.
 * Each entry is a registered viz_type key; keep in sync with the files
 * that import preprocessForVariableAxis from src/dhis2/chartCapability.
 */
const DATA_VARIABLES_ELIGIBLE_VIZ_TYPES: ReadonlySet<string> = new Set([
  // Cartesian + distribution
  'echarts_timeseries',
  'echarts_timeseries_bar',
  'echarts_timeseries_line',
  'echarts_timeseries_smooth',
  'echarts_timeseries_step',
  'echarts_timeseries_scatter',
  'echarts_area',
  'mixed_timeseries',
  'waterfall',
  'heatmap_v2',
  'histogram_v2',
  'box_plot',
  // Composition / hierarchy
  'pie',
  'funnel',
  'treemap_v2',
  'sunburst_v2',
  // Tables / KPI / specialised — bridge wired via DHIS2 Charts
  'summary',
  'marquee_kpi',
  'slideshow',
  'cohort_cascade',
]);

export { DATA_VARIABLES_ELIGIBLE_VIZ_TYPES };

/**
 * Section labels we remove outright. "Series breakdown" (ex "Compare
 * regions") duplicated what Dimensions + Filters already provide:
 *   - Dimensions: group series by column value (all values)
 *   - Filters: restrict to specific values
 * The custom control also conflicted with Data Variables auto-trigger,
 * showing __dhis2_value as every series name when both were active.
 * Saved charts keep their stored dhis2_region_series payload — the
 * buildQuery helpers still honour it — but new charts no longer have
 * the UI to set it.
 */
const SECTIONS_TO_REMOVE: ReadonlySet<string> = new Set([
  'Series breakdown',
  'Compare regions',
]);

/**
 * Strip the ``adhoc_filters`` row from every section of a control
 * panel. DHIS2's "Filters" section (dhis2DataFiltersSection) now
 * owns the adhoc_filters row so the Data tab shows exactly one
 * Filters section; this helper removes the duplicate that plugin
 * Query sections would otherwise render.
 */
function dropRemovedSections(config: any): any {
  if (!config?.controlPanelSections) return config;
  const sections = (config.controlPanelSections as any[]).filter(section => {
    const label = typeof section?.label === 'string' ? section.label : '';
    return !SECTIONS_TO_REMOVE.has(label);
  });
  return { ...config, controlPanelSections: sections };
}

/**
 * Strip custom DHIS2 column-filter rows and duplicate adhoc_filters
 * rows from every section OTHER than the central "Filters" section.
 *
 * Filters section owns the single authoritative adhoc_filters row —
 * everywhere else we remove:
 *   - dhis2_column_filters  (legacy DHIS2 custom picker)
 *   - duplicate adhoc_filters (some plugins also list it inside Query)
 */
const NAMES_TO_DEDUPE: ReadonlySet<string> = new Set([
  'dhis2_column_filters',
  'adhoc_filters',
]);
function stripAdhocFiltersFromSections(config: any): any {
  if (!config?.controlPanelSections) return config;
  const nameOf = (entry: unknown): string | undefined => {
    if (typeof entry === 'string') return entry;
    if (entry && typeof entry === 'object')
      return (entry as any).name as string | undefined;
    return undefined;
  };
  const containsStrippable = (row: unknown): boolean =>
    Array.isArray(row) &&
    row.some(entry => {
      const n = nameOf(entry);
      return typeof n === 'string' && NAMES_TO_DEDUPE.has(n);
    });
  const filterRow = (row: unknown): unknown => {
    if (!Array.isArray(row)) return row;
    return row.filter(entry => {
      const n = nameOf(entry);
      return !(typeof n === 'string' && NAMES_TO_DEDUPE.has(n));
    });
  };
  const newSections = (config.controlPanelSections as any[])
    .map(section => {
      if (!section?.controlSetRows) return section;
      // Leave the central Filters section alone — it owns adhoc_filters.
      const label = typeof section.label === 'string' ? section.label : '';
      if (label === 'Filters') return section;
      const rows = (section.controlSetRows as unknown[])
        .map(row => filterRow(row))
        .filter((row: any) => !Array.isArray(row) || row.length > 0);
      if (!rows.length) return null;
      const changed = (section.controlSetRows as unknown[]).some(
        containsStrippable,
      );
      return changed ? { ...section, controlSetRows: rows } : section;
    })
    .filter(Boolean);
  return { ...config, controlPanelSections: newSections };
}

/**
 * Phase 2 Fix #1 — move the shared ``x_axis`` control out of the
 * plugin's Query section into a dedicated "Category Axis" section
 * on the Data tab. This separates "pick the fields" (metrics +
 * filters) from "assign a field to the category role" and sets up
 * Phase 2 Fix #5's full axis-reassignment UI.
 *
 * Idempotent: if the section is already present (marker set), the
 * config is returned unchanged. If no section ever referenced
 * ``x_axis``, the plugin doesn't use that control and nothing is
 * injected.
 */
function moveXAxisToCategoryAxis(config: any): any {
  if (!config?.controlPanelSections) return config;
  const sections = config.controlPanelSections as any[];
  if (
    sections.some(
      s => s && (s as any)[CATEGORY_AXIS_SECTION_MARKER_KEY] === true,
    )
  ) {
    return config;
  }
  const nameOf = (entry: unknown): string | undefined => {
    if (typeof entry === 'string') return entry;
    if (entry && typeof entry === 'object')
      return (entry as any).name as string | undefined;
    return undefined;
  };
  const containsXAxis = sections.some(section =>
    (section?.controlSetRows ?? []).some(
      (row: unknown) =>
        Array.isArray(row) && row.some(entry => nameOf(entry) === 'x_axis'),
    ),
  );
  if (!containsXAxis) return config;

  const strippedSections = sections
    .map(section => {
      if (!section?.controlSetRows) return section;
      const rows = (section.controlSetRows as unknown[])
        .map(row => {
          if (!Array.isArray(row)) return row;
          return row.filter(entry => nameOf(entry) !== 'x_axis');
        })
        .filter((row: any) => !Array.isArray(row) || row.length > 0);
      if (!rows.length) return null;
      return { ...section, controlSetRows: rows };
    })
    .filter(Boolean);

  return {
    ...config,
    controlPanelSections: [buildCategoryAxisSection(), ...strippedSections],
  };
}

export function applyChartEnhancementsGlobally(): void {
  const registry = getChartControlPanelRegistry();
  const keys: string[] = ((registry as any).keys?.() ?? []) as string[];
  for (const key of keys) {
    const current = registry.get(key);
    if (!current) continue;
    // Pipeline:
    //   (1) withEnhancedControls — Advanced-options baseline
    //   (2) getOptionsByType     — DHIS2-aligned tab tree
    //   (3) stripAdhocFilters    — merge filter UIs into one section
    //   (4) dropRemovedSections  — drop "Series breakdown" which
    //       duplicated Dimensions + Filters and conflicted with
    //       Data Variables auto-trigger (showed __dhis2_value as
    //       every series name when both were set).
    //   (5) moveXAxisToCategoryAxis — Phase 2 Fix #1. Pull x_axis
    //       out of Query and surface it as the "Category Axis"
    //       section at the top of the Data tab.
    const withAdvanced: any = withEnhancedControls(current as any);
    const composed: any = getOptionsByType(key, withAdvanced);
    const deduped: any = stripAdhocFiltersFromSections(composed);
    const trimmed: any = dropRemovedSections(deduped);
    const categorised: any = moveXAxisToCategoryAxis(trimmed);
    registry.registerValue(key, categorised as any);
  }
}

