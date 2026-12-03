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
 * Phase 2 Fix #1 — "Category Axis" section.
 *
 * Plugins that use the shared ``x_axis`` control historically placed
 * it inside their Query section, mixing an explicit field→role
 * assignment (which column drives the category axis) with the
 * metric / filter picker. Excel-style authoring keeps those
 * separate: metrics + dimensions on the Data tab, role assignment
 * in its own block.
 *
 * This section surfaces ``x_axis`` as "Category Axis" on the Data
 * tab. ``moveXAxisToCategoryAxis`` (in applyGlobally.ts) handles
 * the companion strip so the control is not duplicated.
 */

import { t } from '@superset-ui/core';

const CATEGORY_AXIS_SECTION_MARKER = '__dhis2_category_axis_section__';

export function buildCategoryAxisSection(): any {
  return {
    label: t('Category Axis'),
    // Pin to the Data tab — field→role assignment is a data-
    // selection decision. ControlPanelsContainer would otherwise
    // route this to Customize because the control is dnd-based.
    tabOverride: 'data',
    expanded: true,
    description: t(
      'Which column drives the category axis. Moved from the Query section — originally the shared Superset x-axis control.',
    ),
    controlSetRows: [
      [
        {
          name: 'x_axis',
          // Override the shared control's label only. Validators,
          // options list, dnd behaviour all come from the registered
          // sharedControls.x_axis (dndXAxisControl).
          override: {
            label: t('Category Axis'),
            description: t(
              'The column whose values become the chart\'s category axis. In a time-series bar chart this is usually the period dimension.',
            ),
          },
        },
      ],
    ],
    [CATEGORY_AXIS_SECTION_MARKER]: true,
  };
}

export const CATEGORY_AXIS_SECTION_MARKER_KEY = CATEGORY_AXIS_SECTION_MARKER;
