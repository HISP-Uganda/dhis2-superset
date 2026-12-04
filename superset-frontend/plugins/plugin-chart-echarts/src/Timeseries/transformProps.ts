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
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
/* eslint-disable camelcase */
import { invert } from 'lodash';
import {
  AnnotationLayer,
  AxisType,
  buildCustomFormatters,
  CategoricalColorNamespace,
  CurrencyFormatter,
  ensureIsArray,
  tooltipHtml,
  getCustomFormatter,
  getMetricLabel,
  getNumberFormatter,
  getTimeFormatter,
  getXAxisLabel,
  getColumnLabel,
  isDefined,
  isEventAnnotationLayer,
  isFormulaAnnotationLayer,
  isIntervalAnnotationLayer,
  isPhysicalColumn,
  isTimeseriesAnnotationLayer,
  t,
  TimeseriesChartDataResponseResult,
  NumberFormats,
  formatDHIS2Period,
  getDHIS2PeriodColumnNames,
} from '@superset-ui/core';
import { GenericDataType } from '@apache-superset/core/api/core';
import {
  extractExtraMetrics,
  getOriginalSeries,
  isDerivedSeries,
} from '@superset-ui/chart-controls';
import type { EChartsCoreOption } from 'echarts/core';
import type {
  LineStyleOption,
  CallbackDataParams,
} from 'echarts/types/src/util/types';
import type { SeriesOption } from 'echarts';
import {
  EchartsTimeseriesChartProps,
  EchartsTimeseriesFormData,
  OrientationType,
  TimeseriesChartTransformedProps,
} from './types';
import { DEFAULT_FORM_DATA } from './constants';
import { ForecastSeriesEnum, ForecastValue, Refs } from '../types';
import { parseAxisBound } from '../utils/controls';
import {
  calculateLowerLogTick,
  dedupSeries,
  extractDataTotalValues,
  extractGroupbyLabel,
  extractSeries,
  extractShowValueIndexes,
  extractTooltipKeys,
  getAxisType,
  getColtypesMapping,
  getLegendProps,
  getMinAndMaxFromBounds,
} from '../utils/series';
import {
  extractAnnotationLabels,
  getAnnotationData,
} from '../utils/annotation';
import { dhis2RegionSeriesGroupby } from '../../../../src/explore/components/controls/DHIS2ColumnFilterControl/shared';
import {
  extractForecastSeriesContext,
  extractForecastSeriesContexts,
  extractForecastValuesFromTooltipParams,
  formatForecastTooltipSeries,
  rebaseForecastDatum,
  reorderForecastSeries,
} from '../utils/forecast';
import { convertInteger } from '../utils/convertInteger';
import { defaultGrid, defaultYAxis } from '../defaults';
import {
  getBaselineSeriesForStream,
  getPadding,
  transformEventAnnotation,
  transformFormulaAnnotation,
  transformIntervalAnnotation,
  transformSeries,
  transformTimeseriesAnnotation,
} from './transformers';
import {
  OpacityEnum,
  StackControlsValue,
  TIMEGRAIN_TO_TIMESTAMP,
  TIMESERIES_CONSTANTS,
} from '../constants';
import { getDefaultTooltip } from '../utils/tooltip';
import {
  applyMetricColors,
  applyColorBreakpoints,
} from '../utils/colorApplyUtils';
import {
  getPercentFormatter,
  getTooltipTimeFormatter,
  getXAxisFormatter,
  getYAxisFormatter,
} from '../utils/formatters';
import { getChartTitleOption } from '../utils/chartTitle';
import { preprocessForVariableAxis } from 'src/dhis2/chartCapability';
import { applyEnhancementsToECharts } from 'src/dhis2/chartEnhancements';

export default function transformProps(
  rawChartProps: EchartsTimeseriesChartProps,
): TimeseriesChartTransformedProps {
  // Selected variables bridge — when the author opts in, rewrite the
  // query result into one point per metric so the existing cartesian
  // renderer treats the metric names as its X-axis categories.
  const chartProps = preprocessForVariableAxis(rawChartProps, 'category_x');
  const {
    width,
    height,
    filterState,
    legendState,
    formData,
    hooks,
    queriesData,
    datasource,
    theme,
    inContextMenu,
    emitCrossFilters,
    legendIndex,
  } = chartProps;

  let focusedSeries: string | null = null;

  const {
    verboseMap = {},
    columnFormats = {},
    currencyFormats = {},
    columns = [],
  } = datasource;
  const [queryData] = queriesData;
  const { data = [], label_map = {} } =
    queryData as TimeseriesChartDataResponseResult;

  const dataTypes = getColtypesMapping(queryData);
  const annotationData = getAnnotationData(chartProps);

  const {
    area,
    annotationLayers,
    colorScheme,
    contributionMode,
    forecastEnabled,
    groupby,
    legendOrientation,
    legendType,
    legendMargin,
    legendSort,
    logAxis,
    markerEnabled,
    markerSize,
    metrics,
    minorSplitLine,
    minorTicks,
    onlyTotal,
    opacity,
    orientation,
    percentageThreshold,
    richTooltip,
    seriesType,
    showLegend,
    showValue,
    sliceId,
    sortSeriesType,
    sortSeriesAscending,
    timeGrainSqla,
    forceMaxInterval,
    timeCompare,
    timeShiftColor,
    stack,
    tooltipTimeFormat,
    tooltipSortByMetric,
    showTooltipTotal,
    showTooltipPercentage,
    truncateXAxis,
    truncateYAxis,
    xAxis: xAxisOrig,
    xAxisBounds,
    xAxisForceCategorical,
    xAxisLabelRotation,
    xAxisLabelInterval,
    xAxisSort,
    xAxisSortAsc,
    xAxisTimeFormat,
    xAxisTitle,
    xAxisTitleMargin,
    yAxisBounds,
    yAxisFormat,
    currencyFormat,
    yAxisTitle,
    yAxisTitleMargin,
    yAxisTitlePosition,
    zoomable,
    stackDimension,
  }: EchartsTimeseriesFormData = { ...DEFAULT_FORM_DATA, ...formData };
  const refs: Refs = {};
  // Series breakdown UI retired — groupby is whatever the user put in
  // Dimensions, no implicit region injection from legacy
  // dhis2_region_series payloads.
  void dhis2RegionSeriesGroupby;
  const groupBy = ensureIsArray(groupby);
  const labelMap: { [key: string]: string[] } = Object.entries(
    label_map,
  ).reduce((acc, entry) => {
    if (
      entry[1].length > groupBy.length &&
      Array.isArray(timeCompare) &&
      timeCompare.includes(entry[1][0])
    ) {
      entry[1].shift();
    }
    return { ...acc, [entry[0]]: entry[1] };
  }, {});
  const colorScale = CategoricalColorNamespace.getScale(colorScheme as string);
  const rebasedData = rebaseForecastDatum(data, verboseMap);
  const dhis2PeriodColumns = getDHIS2PeriodColumnNames(columns as any[]);
  let xAxisLabel = getXAxisLabel(chartProps.rawFormData) as string;
  if (
    isPhysicalColumn(chartProps.rawFormData?.x_axis) &&
    isDefined(verboseMap[xAxisLabel])
  ) {
    // ``rebaseForecastDatum`` (called just above) renames row keys
    // via ``verboseMap``.  If the raw column has a verbose mapping
    // (period → Period) the rebased rows are keyed by the VERBOSE
    // name, so xAxisLabel has to follow — otherwise extractSeries
    // looks up row['period'] and gets undefined, producing
    // ``[null, metric_value]`` tuples and a chart with no X-axis
    // (S01 regression).
    //
    // The previous guard tried to avoid "phantom series" on DHIS2
    // staged datasets where colnames keep the raw name; but the
    // real decider is what the REBASED rows carry, not what the
    // query response's colnames array says.  Check rebasedData
    // directly — if its first row has the verbose key, use it.
    const verbose = verboseMap[xAxisLabel];
    const sampleRow = rebasedData[0];
    if (sampleRow && verbose in sampleRow && !(xAxisLabel in sampleRow)) {
      xAxisLabel = verbose;
    } else {
      // Fall back to the historical check for completeness —
      // keeps the previous behaviour on non-DHIS2 datasets.
      const resultColnames = Array.isArray(queryData.colnames)
        ? queryData.colnames
        : [];
      if (
        resultColnames.includes(verbose) &&
        !resultColnames.includes(xAxisLabel)
      ) {
        xAxisLabel = verbose;
      }
    }
  }
  const isHorizontal = orientation === OrientationType.Horizontal;
  const displayLabelMap: { [key: string]: string[] } = { ...labelMap };
  const displaySeriesNames = new Map<string, string>();
  const formatGroupbySeriesName = (rawSeriesName: string): string => {
    if (!groupBy.length) {
      return rawSeriesName;
    }

    const labelValues = labelMap[rawSeriesName];
    const dimensionValues = labelValues?.slice(-groupBy.length);
    const stringGroupBy = groupBy.map(getColumnLabel);

    if (!dimensionValues?.length) {
      return groupBy.length === 1 && dhis2PeriodColumns.has(stringGroupBy[0])
        ? formatDHIS2Period(rawSeriesName)
        : rawSeriesName;
    }

    const labelDatum = stringGroupBy.reduce<Record<string, string>>(
      (accumulator, column, index) => ({
        ...accumulator,
        [column]: dimensionValues[index],
      }),
      {},
    );

    const base = extractGroupbyLabel({
      datum: labelDatum,
      groupby: stringGroupBy,
      coltypeMapping: dataTypes,
      timeFormatter: getTimeFormatter(xAxisTimeFormat),
      dhis2PeriodColumns,
    });

    // When 2+ metrics are selected AND the labelMap carries a metric
    // prefix (slice(-groupby.length) leaves the leading metric name
    // behind), include it so the legend stays unambiguous. Without
    // this the series "Metric1, Acholi" and "Metric2, Acholi" both
    // format to just "Acholi" and ECharts dedupes them — halving the
    // visible series count on x_axis + groupby + multi-metric charts
    // (slice 165's shape).
    const prefixLen = (labelValues?.length ?? 0) - groupBy.length;
    if ((metrics?.length ?? 0) > 1 && prefixLen > 0 && labelValues) {
      const metricPrefix = labelValues.slice(0, prefixLen).join(', ');
      if (metricPrefix) return `${metricPrefix}, ${base}`;
    }
    return base;
  };
  const { totalStackedValues, thresholdValues } = extractDataTotalValues(
    rebasedData,
    {
      stack,
      percentageThreshold,
      xAxisCol: xAxisLabel,
      legendState,
    },
  );
  const extraMetricLabels = extractExtraMetrics(chartProps.rawFormData).map(
    getMetricLabel,
  );

  const isMultiSeries = groupBy.length || metrics?.length > 1;
  const xAxisDataType = dataTypes?.[xAxisLabel] ?? dataTypes?.[xAxisOrig];
  const xAxisType = getAxisType(stack, xAxisForceCategorical, xAxisDataType);

  const [rawSeriesUnfiltered, sortedTotalValues, minPositiveValue] =
    extractSeries(rebasedData, {
      fillNeighborValue: stack && !forecastEnabled ? 0 : undefined,
      xAxis: xAxisLabel,
      extraMetricLabels,
      stack,
      totalStackedValues,
      isHorizontal,
      sortSeriesType,
      sortSeriesAscending,
      xAxisSortSeries: isMultiSeries ? xAxisSort : undefined,
      xAxisSortSeriesAscending: isMultiSeries ? xAxisSortAsc : undefined,
      xAxisType,
      colnames: queryData.colnames,
    });
  // Drop DHIS2 period columns that leaked in as phantom series. The
  // x-axis column survives extractSeries' own filter when it was
  // substituted to its verbose_name while the query result rows are
  // still keyed by the raw column_name (common for DHIS2 staged
  // datasets where `period` has verbose_name `Period`). The x-axis
  // label is emitted as an extra series alongside the real metric,
  // showing a phantom entry in the legend (e.g. cyan "period" chip)
  // and misassigning the metric's colour slot.
  const rawSeries = rawSeriesUnfiltered.filter(entry => {
    const name = String(entry.name ?? '');
    if (!name) return true;
    if (name === xAxisLabel || name === xAxisOrig) return false;
    if (dhis2PeriodColumns.has(name)) return false;
    return true;
  });
  const showValueIndexes = extractShowValueIndexes(rawSeries, {
    stack,
    onlyTotal,
    isHorizontal,
    legendState,
  });
  const seriesContexts = extractForecastSeriesContexts(
    rawSeries.map(series => series.name as string),
  );
  const isAreaExpand = stack === StackControlsValue.Expand;
  const series: SeriesOption[] = [];

  const forcePercentFormatter = Boolean(contributionMode || isAreaExpand);
  const percentFormatter = forcePercentFormatter
    ? getPercentFormatter(yAxisFormat)
    : getPercentFormatter(NumberFormats.PERCENT_2_POINT);
  const defaultFormatter = currencyFormat?.symbol
    ? new CurrencyFormatter({ d3Format: yAxisFormat, currency: currencyFormat })
    : getNumberFormatter(yAxisFormat);
  const customFormatters = buildCustomFormatters(
    metrics,
    currencyFormats,
    columnFormats,
    yAxisFormat,
    currencyFormat,
  );

  const array = ensureIsArray(chartProps.rawFormData?.time_compare);
  const inverted = invert(verboseMap);

  let patternIncrement = 0;

  rawSeries.forEach(entry => {
    const derivedSeries = isDerivedSeries(entry, chartProps.rawFormData);
    const lineStyle: LineStyleOption = {};
    if (derivedSeries) {
      patternIncrement += 1;
      // use a combination of dash and dot for the line style
      lineStyle.type = [(patternIncrement % 5) + 1, (patternIncrement % 3) + 1];
      lineStyle.opacity = OpacityEnum.DerivedSeries;
    }

    const entryName = String(entry.name || '');
    const seriesName = inverted[entryName] || entryName;
    const displaySeriesName = formatGroupbySeriesName(seriesName);
    displaySeriesNames.set(seriesName, displaySeriesName);
    if (labelMap[seriesName]) {
      displayLabelMap[displaySeriesName] = labelMap[seriesName];
    }
    const colorScaleKey = getOriginalSeries(seriesName, array);

    const transformedSeries = transformSeries(
      displaySeriesName === entryName
        ? entry
        : {
            ...entry,
            id: displaySeriesName,
            name: displaySeriesName,
          },
      colorScale,
      colorScaleKey,
      {
        area,
        connectNulls: derivedSeries,
        filterState,
        seriesContexts,
        markerEnabled,
        markerSize,
        areaOpacity: opacity,
        seriesType,
        legendState,
        stack,
        formatter: forcePercentFormatter
          ? percentFormatter
          : (getCustomFormatter(
              customFormatters,
              metrics,
              labelMap?.[seriesName]?.[0],
            ) ?? defaultFormatter),
        showValue,
        onlyTotal,
        totalStackedValues: sortedTotalValues,
        showValueIndexes,
        thresholdValues,
        richTooltip,
        sliceId,
        isHorizontal,
        lineStyle,
        timeCompare: array,
        timeShiftColor,
        theme,
      },
    );
    if (transformedSeries) {
      if (stack === StackControlsValue.Stream) {
        // bug in Echarts - `stackStrategy: 'all'` doesn't work with nulls, so we cast them to 0
        series.push({
          ...transformedSeries,
          data: (transformedSeries.data as any).map(
            (row: [string | number, number]) => [row[0], row[1] ?? 0],
          ),
        });
      } else {
        series.push(transformedSeries);
      }
    }
  });

  if (stack === StackControlsValue.Stream) {
    const baselineSeries = getBaselineSeriesForStream(
      series.map(entry => entry.data) as [string | number, number][][],
      seriesType,
    );

    series.unshift(baselineSeries);
  }
  const selectedValues = (filterState.selectedValues || []).reduce(
    (acc: Record<string, number>, selectedValue: string) => {
      const normalizedSelectedValue =
        displaySeriesNames.get(selectedValue) ?? selectedValue;
      const index = series.findIndex(
        ({ name }) => name === normalizedSelectedValue,
      );
      if (index < 0) {
        return acc;
      }
      return {
        ...acc,
        [index]: normalizedSelectedValue,
      };
    },
    {},
  );

  annotationLayers
    .filter((layer: AnnotationLayer) => layer.show)
    .forEach((layer: AnnotationLayer) => {
      if (isFormulaAnnotationLayer(layer))
        series.push(
          transformFormulaAnnotation(
            layer,
            data,
            xAxisLabel,
            xAxisType,
            colorScale,
            sliceId,
            orientation,
          ),
        );
      else if (isIntervalAnnotationLayer(layer)) {
        series.push(
          ...transformIntervalAnnotation(
            layer,
            data,
            annotationData,
            colorScale,
            theme,
            sliceId,
            orientation,
          ),
        );
      } else if (isEventAnnotationLayer(layer)) {
        series.push(
          ...transformEventAnnotation(
            layer,
            data,
            annotationData,
            colorScale,
            theme,
            sliceId,
            orientation,
          ),
        );
      } else if (isTimeseriesAnnotationLayer(layer)) {
        series.push(
          ...transformTimeseriesAnnotation(
            layer,
            markerSize,
            data,
            annotationData,
            colorScale,
            sliceId,
            orientation,
          ),
        );
      }
    });

  if (
    stack === StackControlsValue.Stack &&
    stackDimension &&
    chartProps.rawFormData.groupby
  ) {
    const idxSelectedDimension =
      formData.metrics.length > 1
        ? 1
        : 0 + chartProps.rawFormData.groupby.indexOf(stackDimension);
    for (const s of series) {
      if (s.id) {
        const columnsArr = displayLabelMap[s.id] ?? labelMap[s.id];
        (s as any).stack = columnsArr[idxSelectedDimension];
      }
    }
  }

  // axis bounds need to be parsed to replace incompatible values with undefined
  const [xAxisMin, xAxisMax] = (xAxisBounds || []).map(parseAxisBound);
  let [yAxisMin, yAxisMax] = (yAxisBounds || []).map(parseAxisBound);

  // default to 0-100% range when doing row-level contribution chart
  if ((contributionMode === 'row' || isAreaExpand) && stack) {
    if (yAxisMin === undefined) yAxisMin = 0;
    if (yAxisMax === undefined) yAxisMax = 1;
  } else if (
    logAxis &&
    yAxisMin === undefined &&
    minPositiveValue !== undefined
  ) {
    yAxisMin = calculateLowerLogTick(minPositiveValue);
  }

  // Check if xAxis contains DHIS2 period codes by metadata OR by sampling data
  const isPeriodColumn =
    dhis2PeriodColumns.has(xAxisOrig) || dhis2PeriodColumns.has(xAxisLabel);

  // Sample first few x-axis values to auto-detect DHIS2 periods
  let hasDetectedPeriods = false;
  if (!isPeriodColumn && rebasedData.length > 0) {
    const sampleSize = Math.min(3, rebasedData.length);
    const sampleValues = rebasedData
      .slice(0, sampleSize)
      .map(row => row[xAxisLabel])
      .filter(val => typeof val === 'string');

    if (sampleValues.length > 0) {
      hasDetectedPeriods = sampleValues.every(val => {
        const formatted = formatDHIS2Period(val as string);
        return formatted !== val; // isDHIS2Period logic
      });
    }
  }

  const shouldUsePeriodFormatter = isPeriodColumn || hasDetectedPeriods;

  const tooltipFormatter =
    xAxisDataType === GenericDataType.Temporal
      ? getTooltipTimeFormatter(tooltipTimeFormat)
      : shouldUsePeriodFormatter
        ? (formatDHIS2Period as any)
        : String;
  const xAxisFormatter =
    xAxisDataType === GenericDataType.Temporal
      ? getXAxisFormatter(xAxisTimeFormat)
      : shouldUsePeriodFormatter
        ? (formatDHIS2Period as any)
        : String;

  const {
    setDataMask = () => {},
    setControlValue = () => {},
    onContextMenu,
    onLegendStateChanged,
    onLegendScroll,
  } = hooks;

  const addYAxisLabelOffset = !!yAxisTitle;
  const addXAxisLabelOffset = !!xAxisTitle;
  const padding = getPadding(
    showLegend,
    legendOrientation,
    addYAxisLabelOffset,
    zoomable,
    legendMargin,
    addXAxisLabelOffset,
    yAxisTitlePosition,
    convertInteger(yAxisTitleMargin),
    convertInteger(xAxisTitleMargin),
    isHorizontal,
  );

  const legendData = rawSeries
    .filter(
      entry =>
        extractForecastSeriesContext(entry.name || '').type ===
        ForecastSeriesEnum.Observation,
    )
    .map(
      entry =>
        displaySeriesNames.get(String(entry.name || '')) || entry.name || '',
    )
    .concat(extractAnnotationLabels(annotationLayers));

  let xAxis: any = {
    type: xAxisType,
    name: xAxisTitle,
    nameGap: convertInteger(xAxisTitleMargin),
    nameLocation: 'middle',
    axisLabel: {
      // Guarantee the end-cap labels always render. With a single
      // x-axis value (e.g. one period), ECharts' default hideOverlap
      // path drops the lone tick; forcing min / max keeps the author
      // informed about which category their bars sit under.
      showMinLabel: true,
      showMaxLabel: true,
      hideOverlap: true,
      formatter: xAxisFormatter,
      rotate: xAxisLabelRotation,
      interval: xAxisLabelInterval,
    },
    minorTick: { show: minorTicks },
    minInterval:
      xAxisType === AxisType.Time && timeGrainSqla && !forceMaxInterval
        ? TIMEGRAIN_TO_TIMESTAMP[
            timeGrainSqla as keyof typeof TIMEGRAIN_TO_TIMESTAMP
          ]
        : 0,
    maxInterval:
      xAxisType === AxisType.Time && timeGrainSqla && forceMaxInterval
        ? TIMEGRAIN_TO_TIMESTAMP[
            timeGrainSqla as keyof typeof TIMEGRAIN_TO_TIMESTAMP
          ]
        : undefined,
    ...getMinAndMaxFromBounds(
      xAxisType,
      truncateXAxis,
      xAxisMin,
      xAxisMax,
      seriesType,
    ),
  };

  let yAxis: any = {
    ...defaultYAxis,
    type: logAxis ? AxisType.Log : AxisType.Value,
    min: yAxisMin,
    max: yAxisMax,
    minorTick: { show: minorTicks },
    minorSplitLine: { show: minorSplitLine },
    axisLabel: {
      formatter: getYAxisFormatter(
        metrics,
        forcePercentFormatter,
        customFormatters,
        defaultFormatter,
        yAxisFormat,
      ),
    },
    scale: truncateYAxis,
    name: yAxisTitle,
    nameGap: convertInteger(yAxisTitleMargin),
    nameLocation: yAxisTitlePosition === 'Left' ? 'middle' : 'end',
  };

  if (isHorizontal) {
    [xAxis, yAxis] = [yAxis, xAxis];
    [padding.bottom, padding.left] = [padding.left, padding.bottom];
  }

  // ── Colour mode application ─────────────────────────────────────────────────
  //
  // `colorMode` (camelCased from `color_mode`) explicitly selects which
  // colouring strategy is active:
  //   'metric'      — per-series fixed colours from MetricColorControl only
  //   'breakpoints' — value-range colours from ColorBreakpointsControl only
  //   'default'     — neither; use the chart's default colour scheme
  //   undefined     — legacy: both may apply, breakpoints win per-data-point
  //
  // formData keys are camelCased by ChartProps.convertKeysToCamelCase.
  const {
    colorMode,
    metricColors: metricColorsMap,
    colorBreakpoints: breakpointsRaw,
    defaultBreakpointColor,
  } = formData as any;

  // Apply per-metric colours (priority 2).
  // MetricColorControl also writes to CategoricalColorNamespace in explore,
  // but on dashboards the control is never mounted so we apply directly here.
  if (colorMode !== 'breakpoints' && colorMode !== 'default') {
    if (metricColorsMap && typeof metricColorsMap === 'object') {
      applyMetricColors(series as any[], metricColorsMap);
    }
  }

  // Apply color_breakpoints per data-point (priority 1 — highest in ECharts).
  // Setting itemStyle.color on individual data items overrides any series-level
  // itemStyle.color, ensuring breakpoint colours always take precedence.
  if (colorMode !== 'metric' && colorMode !== 'default') {
    if (Array.isArray(breakpointsRaw) && breakpointsRaw.length > 0) {
      applyColorBreakpoints(
        series as any[],
        breakpointsRaw,
        defaultBreakpointColor,
        isHorizontal,
      );
    }
  }

  // On-chart title / subtitle — the user's own wording rendered above the plot.
  // Shared across all ECharts charts via getChartTitleOption.
  const { title: chartTitleOption, topOffset: chartTitleTopOffset } =
    getChartTitleOption(
      formData,
      theme,
      (chartProps.datasource as any)?.columns,
    );

  const echartOptions: EChartsCoreOption = {
    useUTC: true,
    ...(chartTitleOption && { title: chartTitleOption }),
    grid: {
      ...defaultGrid,
      ...padding,
      top: padding.top + chartTitleTopOffset,
    },
    xAxis,
    yAxis,
    tooltip: {
      ...getDefaultTooltip(refs),
      show: !inContextMenu,
      trigger: richTooltip ? 'axis' : 'item',
      formatter: (params: any) => {
        const [xIndex, yIndex] = isHorizontal ? [1, 0] : [0, 1];
        const xValue: number = richTooltip
          ? params[0].value[xIndex]
          : params.value[xIndex];
        const forecastValue: CallbackDataParams[] = richTooltip
          ? params
          : [params];
        const sortedKeys = extractTooltipKeys(
          forecastValue,
          yIndex,
          richTooltip,
          tooltipSortByMetric,
        );
        const filteredForecastValue = forecastValue.filter(
          (item: CallbackDataParams) =>
            !annotationLayers.some(
              (annotation: AnnotationLayer) =>
                item.seriesName === annotation.name,
            ),
        );
        const forecastValues: Record<string, ForecastValue> =
          extractForecastValuesFromTooltipParams(forecastValue, isHorizontal);

        const filteredForecastValues: Record<string, ForecastValue> =
          extractForecastValuesFromTooltipParams(
            filteredForecastValue,
            isHorizontal,
          );

        const isForecast = Object.values(forecastValues).some(
          value =>
            value.forecastTrend || value.forecastLower || value.forecastUpper,
        );

        const formatter = forcePercentFormatter
          ? percentFormatter
          : (getCustomFormatter(customFormatters, metrics) ?? defaultFormatter);

        const rows: string[][] = [];
        const total = Object.values(filteredForecastValues).reduce(
          (acc, value) =>
            value.observation !== undefined ? acc + value.observation : acc,
          0,
        );
        const allowTotal = Boolean(isMultiSeries) && richTooltip && !isForecast;
        const showPercentage =
          allowTotal && !forcePercentFormatter && showTooltipPercentage;
        const keys = Object.keys(forecastValues);
        let focusedRow;
        sortedKeys
          .filter(key => keys.includes(key))
          .forEach(key => {
            const value = forecastValues[key];
            if (value.observation === 0 && stack) {
              return;
            }
            const row = formatForecastTooltipSeries({
              ...value,
              seriesName: key,
              formatter,
            });

            const annotationRow = annotationLayers.some(
              item => item.name === key,
            );

            if (
              showPercentage &&
              value.observation !== undefined &&
              !annotationRow
            ) {
              row.push(
                percentFormatter.format(value.observation / (total || 1)),
              );
            }
            rows.push(row);
            if (key === focusedSeries) {
              focusedRow = rows.length - 1;
            }
          });
        if (stack) {
          rows.reverse();
          if (focusedRow !== undefined) {
            focusedRow = rows.length - focusedRow - 1;
          }
        }
        if (allowTotal && showTooltipTotal) {
          const totalRow = ['Total', formatter.format(total)];
          if (showPercentage) {
            totalRow.push(percentFormatter.format(1));
          }
          rows.push(totalRow);
        }
        return tooltipHtml(rows, (tooltipFormatter as any)(xValue), focusedRow);
      },
    },
    legend: {
      ...getLegendProps(
        legendType,
        legendOrientation,
        showLegend,
        theme,
        zoomable,
        legendState,
        padding,
      ),
      scrollDataIndex: legendIndex || 0,
      data: legendData.sort((a: string, b: string) => {
        if (!legendSort) return 0;
        return legendSort === 'asc' ? a.localeCompare(b) : b.localeCompare(a);
      }) as string[],
    },
    series: dedupSeries(reorderForecastSeries(series) as SeriesOption[]),
    toolbox: {
      show: zoomable,
      top: TIMESERIES_CONSTANTS.toolboxTop,
      right: TIMESERIES_CONSTANTS.toolboxRight,
      feature: {
        dataZoom: {
          ...(stack ? { yAxisIndex: false } : {}), // disable y-axis zoom for stacked charts
          title: {
            zoom: t('zoom area'),
            back: t('restore zoom'),
          },
        },
      },
    },
    dataZoom: zoomable
      ? [
          {
            type: 'slider',
            start: TIMESERIES_CONSTANTS.dataZoomStart,
            end: TIMESERIES_CONSTANTS.dataZoomEnd,
            bottom: TIMESERIES_CONSTANTS.zoomBottom,
            yAxisIndex: isHorizontal ? 0 : undefined,
          },
          {
            type: 'inside',
            yAxisIndex: 0,
            zoomOnMouseWheel: false,
            moveOnMouseWheel: true,
          },
          {
            type: 'inside',
            xAxisIndex: 0,
            zoomOnMouseWheel: false,
            moveOnMouseWheel: true,
          },
        ]
      : [],
  };

  const onFocusedSeries = (seriesName: string | null) => {
    focusedSeries = seriesName;
  };
  return {
    echartOptions: applyEnhancementsToECharts(echartOptions as any, formData),
    emitCrossFilters,
    formData,
    groupby: groupBy,
    height,
    labelMap: displayLabelMap,
    selectedValues,
    setDataMask,
    setControlValue,
    width,
    legendData,
    onContextMenu,
    onLegendStateChanged,
    onFocusedSeries,
    xValueFormatter: tooltipFormatter as any,
    xAxis: {
      label: xAxisLabel,
      type: xAxisType,
    },
    refs,
    coltypeMapping: dataTypes,
    onLegendScroll,
  };
}
