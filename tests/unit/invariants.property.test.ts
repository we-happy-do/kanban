import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  classifyLoadStatus,
  computeIterationCapacityDays,
  computeMonthWeeks,
  computeWeekCellCapacity,
  type MonthCapacityLookup,
} from '@/server/reporting/capacity-math';
import { countWeekdays, interpolateEstimateDays, round2 } from '@/server/reporting/interpolation';
import { addUtcDays, monthBounds } from '@/server/reporting/timezone';
import { arrangeLeafHierarchy } from '@/shared/table-hierarchy';
import {
  columnKeys,
  defaultView,
  groupKeys,
  MAX_ENABLED_CUSTOM_FIELDS,
  parseCustomFieldKey,
  resolveEffectiveViewConfig,
  type ColumnKey,
  type CustomFieldColumnKey,
  type GroupKey,
  type TableRow,
  type ViewConfig,
} from '@/shared/view-config';
import type { CustomFieldDef, CustomFieldType } from '@/shared/work-item-types';
import { formatQuickFilters, normalizeQuickFilters, parseQuickFilters, quickFilterKeys } from '@/shared/quick-filters';
import {
  myTasksQueryParsers,
  statsQueryParsers,
  workloadQueryParsers,
  workspaceQueryParsers,
} from '@/ui/workspace/query-parsers';

const NUM_RUNS = 100;
const EPS = 1e-9;

function makeTableRow(id: string, number: number, parentId: string | null = null): TableRow {
  return {
    id,
    projectId: 'proj-1',
    number,
    title: `Item ${number}`,
    description: '',
    type: 'task',
    statusId: 'status-1',
    statusName: '进行中',
    statusColor: null,
    statusCategory: 'started',
    statusPosition: 1,
    assigneeId: null,
    assigneeName: null,
    assigneeActive: null,
    priority: 'normal',
    startDate: null,
    dueDate: null,
    estimateDays: null,
    scope: { kind: 'backlog' },
    parentId,
    externalKey: null,
    externalUrl: null,
    parentNumber: null,
    parentArchived: false,
    childProgress: null,
    blockedByCount: 0,
    estimateRolledUp: false,
    customFields: {},
    depth: 0,
    version: 1,
    archivedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeIsoMonth(year: number, month: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

const orderedThreeDatesInTwoYearWindowArb = fc
  .record({
    baseYear: fc.integer({ min: 2000, max: 2097 }),
    o1: fc.integer({ min: 0, max: 365 }),
    delta1: fc.integer({ min: 0, max: 180 }),
    delta2: fc.integer({ min: 0, max: 180 }),
  })
  .map(({ baseYear, o1, delta1, delta2 }) => {
    const anchor = `${String(baseYear).padStart(4, '0')}-01-01`;
    const d1 = addUtcDays(anchor, o1);
    const d2 = addUtcDays(anchor, o1 + delta1);
    const d3 = addUtcDays(anchor, o1 + delta1 + delta2);
    return { baseYear, d1, d2, d3 };
  });

const strictSplitThreeDatesArb = fc
  .record({
    baseYear: fc.integer({ min: 2000, max: 2097 }),
    o1: fc.integer({ min: 0, max: 365 }),
    delta1: fc.integer({ min: 0, max: 180 }),
    delta2: fc.integer({ min: 1, max: 180 }),
  })
  .map(({ baseYear, o1, delta1, delta2 }) => {
    const anchor = `${String(baseYear).padStart(4, '0')}-01-01`;
    const startDate = addUtcDays(anchor, o1);
    const mid = addUtcDays(anchor, o1 + delta1);
    const dueDate = addUtcDays(anchor, o1 + delta1 + delta2);
    return { startDate, mid, dueDate };
  });

describe('Group 1: capacity-math invariants', () => {
  test('computeMonthWeeks partitions calendar month contiguously and conserves workdays & capacity', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2000, max: 2099 }),
        fc.integer({ min: 1, max: 12 }),
        fc.double({ min: 0, max: 31, noNaN: true, noDefaultInfinity: true }),
        (year, month, monthCap) => {
          const ym = makeIsoMonth(year, month);
          const { monthStart, monthEnd } = monthBounds(ym);
          const buckets = computeMonthWeeks(ym);

          expect(buckets.length).toBeGreaterThan(0);
          expect(buckets[0].clippedStart).toBe(monthStart);
          expect(buckets[buckets.length - 1].clippedEnd).toBe(monthEnd);

          for (let i = 1; i < buckets.length; i += 1) {
            expect(addUtcDays(buckets[i - 1].clippedEnd, 1)).toBe(buckets[i].clippedStart);
          }

          const totalWorkdays = countWeekdays(monthStart, monthEnd);
          const bucketWorkdaySum = buckets.reduce((acc, b) => acc + b.workdaysInMonth, 0);
          expect(bucketWorkdaySum).toBe(totalWorkdays);

          const cellCapSum = buckets.reduce(
            (acc, b) => acc + computeWeekCellCapacity(monthCap, totalWorkdays, b.workdaysInMonth),
            0,
          );
          expect(Math.abs(cellCapSum - monthCap)).toBeLessThan(EPS);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  test('computeIterationCapacityDays satisfies inverted-range zero, monotonicity, and split additivity', () => {
    const monthCapsArb = fc.array(
      fc.record({
        effectiveDays: fc.double({ min: 0, max: 31, noNaN: true, noDefaultInfinity: true }),
        hasOverride: fc.boolean(),
      }),
      { minLength: 36, maxLength: 36 },
    );

    fc.assert(
      fc.property(orderedThreeDatesInTwoYearWindowArb, monthCapsArb, ({ baseYear, d1, d2, d3 }, monthCaps) => {
        const lookup: MonthCapacityLookup = (ym) => {
          const [yStr, mStr] = ym.split('-');
          const idx = (Number(yStr) - baseYear) * 12 + (Number(mStr) - 1);
          const entry = monthCaps[idx];
          return entry ?? { effectiveDays: 20, hasOverride: false };
        };

        expect(computeIterationCapacityDays(addUtcDays(d3, 1), d1, lookup)).toBe(0);
        if (d1 < d3) {
          expect(computeIterationCapacityDays(d3, d1, lookup)).toBe(0);
        }

        const cap12 = computeIterationCapacityDays(d1, d2, lookup);
        const cap23 = computeIterationCapacityDays(d2, d3, lookup);
        const cap13 = computeIterationCapacityDays(d1, d3, lookup);

        expect(cap12).toBeLessThanOrEqual(cap13 + EPS);
        expect(cap23).toBeLessThanOrEqual(cap13 + EPS);

        if (d2 < d3) {
          const capAfterD2 = computeIterationCapacityDays(addUtcDays(d2, 1), d3, lookup);
          expect(Math.abs(cap12 + capAfterD2 - cap13)).toBeLessThan(EPS);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  test('classifyLoadStatus strictly obeys threshold and invalid-input boundaries', () => {
    const numberOrSpecialArb = fc.oneof(
      fc.double({ min: -100, max: 500, noNaN: true, noDefaultInfinity: true }),
      fc.constant(0),
      fc.constant(-0),
      fc.constant(Number.NaN),
      fc.constant(Number.POSITIVE_INFINITY),
      fc.constant(Number.NEGATIVE_INFINITY),
    );
    const capacityArb = fc.oneof(numberOrSpecialArb, fc.constant(null));

    fc.assert(
      fc.property(numberOrSpecialArb, capacityArb, (assigned, capacity) => {
        const result = classifyLoadStatus(assigned, capacity);

        if (capacity === null || !Number.isFinite(capacity)) {
          expect(result).toEqual({ loadRate: null, status: null });
          return;
        }

        const effectiveAssigned = Number.isFinite(assigned) && assigned > 0 ? assigned : 0;

        if (capacity <= 0) {
          if (effectiveAssigned > 0) {
            expect(result).toEqual({ loadRate: null, status: 'overloaded' });
          } else {
            expect(result).toEqual({ loadRate: 0, status: 'available' });
          }
          return;
        }

        const expectedRate = effectiveAssigned / capacity;
        expect(result.loadRate).toBe(expectedRate);
        if (expectedRate > 1) {
          expect(result.status).toBe('overloaded');
        } else if (expectedRate >= 0.8) {
          expect(result.status).toBe('healthy');
        } else {
          expect(result.status).toBe('available');
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('Group 2: interpolation invariants', () => {
  test('countWeekdays returns non-negative integers and is additive across adjacent spans', () => {
    fc.assert(
      fc.property(orderedThreeDatesInTwoYearWindowArb, ({ d1, d2, d3 }) => {
        const w12 = countWeekdays(d1, d2);
        expect(Number.isInteger(w12)).toBe(true);
        expect(w12).toBeGreaterThanOrEqual(0);

        if (d2 < d3) {
          const wAfter = countWeekdays(addUtcDays(d2, 1), d3);
          const w13 = countWeekdays(d1, d3);
          expect(Number.isInteger(wAfter)).toBe(true);
          expect(wAfter).toBeGreaterThanOrEqual(0);
          expect(w12 + wAfter).toBe(w13);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  test('interpolateEstimateDays conserves estimateDays across split windows and round2 never returns -0 or NaN', () => {
    fc.assert(
      fc.property(
        strictSplitThreeDatesArb,
        fc.double({ min: 0, max: 500, noNaN: true, noDefaultInfinity: true }),
        ({ startDate, mid, dueDate }, estimateDays) => {
          const item = { startDate, dueDate, estimateDays };
          const left = interpolateEstimateDays(item, startDate, mid);
          const right = interpolateEstimateDays(item, addUtcDays(mid, 1), dueDate);

          expect(left.days).toBeGreaterThanOrEqual(0);
          expect(left.days).toBeLessThanOrEqual(estimateDays + EPS);
          expect(right.days).toBeGreaterThanOrEqual(0);
          expect(right.days).toBeLessThanOrEqual(estimateDays + EPS);
          expect(Math.abs(left.days + right.days - estimateDays)).toBeLessThan(EPS);

          const roundedLeft = round2(left.days);
          const roundedRight = round2(right.days);
          expect(Object.is(roundedLeft, -0)).toBe(false);
          expect(Object.is(roundedRight, -0)).toBe(false);
          expect(Number.isNaN(roundedLeft)).toBe(false);
          expect(Number.isNaN(roundedRight)).toBe(false);
        },
      ),
      { numRuns: NUM_RUNS },
    );

    const anyNumberArb = fc.oneof(
      fc.double({ noNaN: false }),
      fc.constant(-0),
      fc.constant(-0.001),
      fc.constant(-0.0049),
      fc.constant(Number.NaN),
      fc.constant(Number.POSITIVE_INFINITY),
      fc.constant(Number.NEGATIVE_INFINITY),
    );

    fc.assert(
      fc.property(anyNumberArb, (value) => {
        const rounded = round2(value);
        expect(Object.is(rounded, -0)).toBe(false);
        expect(Number.isNaN(rounded)).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('Group 3: arrangeLeafHierarchy invariants', () => {
  test('preserves multiset, nesting structure, and relative order for valid two-level DAGs with orphans', () => {
    const validDagArb = fc
      .record({
        parentCount: fc.integer({ min: 0, max: 8 }),
        orphanCount: fc.integer({ min: 0, max: 6 }),
        childCount: fc.integer({ min: 0, max: 14 }),
      })
      .chain(({ parentCount, orphanCount, childCount }) => {
        const actualChildCount = parentCount === 0 ? 0 : childCount;
        const parentIndicesArb =
          actualChildCount === 0
            ? fc.constant([] as number[])
            : fc.array(fc.integer({ min: 0, max: parentCount - 1 }), {
                minLength: actualChildCount,
                maxLength: actualChildCount,
              });

        return parentIndicesArb.chain((parentIndices) => {
          const rows: TableRow[] = [];
          let seq = 1;
          for (let i = 0; i < parentCount; i += 1) {
            rows.push(makeTableRow(`p-${i}`, seq++, null));
          }
          for (let i = 0; i < parentIndices.length; i += 1) {
            rows.push(makeTableRow(`c-${i}`, seq++, `p-${parentIndices[i]}`));
          }
          for (let i = 0; i < orphanCount; i += 1) {
            rows.push(makeTableRow(`o-${i}`, seq++, `missing-parent-${i}`));
          }
          return fc.shuffledSubarray(rows, { minLength: rows.length, maxLength: rows.length });
        });
      });

    fc.assert(
      fc.property(validDagArb, (input) => {
        const result = arrangeLeafHierarchy(input);
        const inputIds = new Set(input.map((row) => row.id));

        expect(result.length).toBe(input.length);
        expect(result.map((row) => row.id).sort()).toEqual(input.map((row) => row.id).sort());

        let currentTopId: string | null = null;
        for (const row of result) {
          if (row.depth === 0) {
            currentTopId = row.id;
            expect(row.parentId === null || !inputIds.has(row.parentId)).toBe(true);
          } else {
            expect(row.depth).toBe(1);
            expect(row.parentId).not.toBeNull();
            expect(inputIds.has(row.parentId!)).toBe(true);
            expect(row.parentId).toBe(currentTopId);
          }
        }

        const expectedTopOrder = input
          .filter((row) => row.parentId === null || !inputIds.has(row.parentId))
          .map((row) => row.id);
        const actualTopOrder = result.filter((row) => row.depth === 0).map((row) => row.id);
        expect(actualTopOrder).toEqual(expectedTopOrder);

        for (const topId of expectedTopOrder) {
          const expectedChildren = input.filter((row) => row.parentId === topId).map((row) => row.id);
          const actualChildren = result.filter((row) => row.depth === 1 && row.parentId === topId).map((row) => row.id);
          expect(actualChildren).toEqual(expectedChildren);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  test('terminates safely without throwing on malformed graphs (self-loops, mutual cycles, 3-level chains)', () => {
    const randomMalformedArb = fc.integer({ min: 0, max: 15 }).chain((count) => {
      if (count === 0) return fc.constant([] as TableRow[]);
      const ids = Array.from({ length: count }, (_, idx) => `n-${idx}`);
      const parentChoiceArb = fc.oneof(
        fc.constant(null),
        fc.constantFrom(...ids),
        fc.integer({ min: 0, max: 3 }).map((idx) => `absent-${idx}`),
      );
      return fc
        .array(parentChoiceArb, { minLength: count, maxLength: count })
        .map((parents) => ids.map((id, idx) => makeTableRow(id, idx + 1, parents[idx])));
    });

    const structuredMalformedArb = fc.oneof(
      fc.constant([makeTableRow('a', 1, 'a')]),
      fc.constant([makeTableRow('a', 1, 'b'), makeTableRow('b', 2, 'a')]),
      fc.constant([makeTableRow('a', 1, null), makeTableRow('b', 2, 'a'), makeTableRow('c', 3, 'b')]),
      randomMalformedArb,
    );

    fc.assert(
      fc.property(structuredMalformedArb, (input) => {
        const result = arrangeLeafHierarchy(input);
        const inputIds = new Set(input.map((row) => row.id));

        expect(result.length).toBeLessThanOrEqual(input.length);
        for (const row of result) {
          expect(inputIds.has(row.id)).toBe(true);
          expect(row.depth === 0 || row.depth === 1).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('Group 4: view-config & quick-filters invariants', () => {
  test('quick-filters format/parse round-trip equals normalizeQuickFilters', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...quickFilterKeys), { maxLength: 20 }), (keys) => {
        const formatted = formatQuickFilters(keys);
        expect(parseQuickFilters(formatted ?? undefined)).toEqual(normalizeQuickFilters(keys));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  test('resolveEffectiveViewConfig strips disabled/unknown custom fields and caps custom columns', () => {
    const fieldTypeArb = fc.constantFrom<CustomFieldType>('single_select', 'multi_select', 'number');

    const scenarioArb = fc
      .record({
        enabledCount: fc.integer({ min: 0, max: MAX_ENABLED_CUSTOM_FIELDS }),
        disabledCount: fc.integer({ min: 0, max: 8 }),
        unknownCount: fc.integer({ min: 0, max: 5 }),
      })
      .chain(({ enabledCount, disabledCount, unknownCount }) => {
        const totalUuids = enabledCount + disabledCount + unknownCount;
        return fc
          .uniqueArray(
            fc.uuid().map((u) => u.toLowerCase()),
            {
              minLength: totalUuids,
              maxLength: totalUuids,
            },
          )
          .chain((uuids) => {
            const enabledUuids = uuids.slice(0, enabledCount);
            const disabledUuids = uuids.slice(enabledCount, enabledCount + disabledCount);
            const unknownUuids = uuids.slice(enabledCount + disabledCount);
            const defUuids = [...enabledUuids, ...disabledUuids];

            const defsArb =
              defUuids.length === 0
                ? fc.constant([] as CustomFieldDef[])
                : fc
                    .array(
                      fc.record({
                        fieldType: fieldTypeArb,
                        showInTable: fc.boolean(),
                        position: fc.integer({ min: 0, max: 50 }),
                      }),
                      { minLength: defUuids.length, maxLength: defUuids.length },
                    )
                    .map((meta) =>
                      defUuids.map((id, idx): CustomFieldDef => ({
                        id,
                        projectId: 'proj-1',
                        name: `Field ${idx}`,
                        fieldType: meta[idx].fieldType,
                        options: [],
                        position: meta[idx].position,
                        showInTable: meta[idx].showInTable,
                        showInBoard: false,
                        enabled: idx < enabledCount,
                        required: false,
                      })),
                    );

            const allCfKeys: CustomFieldColumnKey[] = [...enabledUuids, ...disabledUuids, ...unknownUuids].flatMap(
              (id): CustomFieldColumnKey[] => [`cf:${id}`, `cf:${id.toUpperCase()}`],
            );
            const columnCandidates: ColumnKey[] = [...columnKeys, ...allCfKeys];
            const groupCandidates: GroupKey[] = [...groupKeys, ...allCfKeys];

            const customFilterRecordArb =
              uuids.length === 0
                ? fc.constant({} as Record<string, string[]>)
                : fc.dictionary(
                    fc.constantFrom(...uuids),
                    fc.array(
                      fc.uuid().map((u) => u.toLowerCase()),
                      { maxLength: 3 },
                    ),
                    { maxKeys: 6 },
                  );

            return fc.record({
              defs: defsArb,
              columns: fc.array(fc.constantFrom(...columnCandidates), { maxLength: 30 }),
              groupBy: fc.array(fc.constantFrom(...groupCandidates), { maxLength: 6 }),
              customFilters: customFilterRecordArb,
              isDefaultView: fc.boolean(),
            });
          });
      });

    fc.assert(
      fc.property(scenarioArb, ({ defs, columns, groupBy, customFilters, isDefaultView }) => {
        const config: ViewConfig = {
          ...defaultView,
          columns,
          groupBy,
          filters: { customFields: customFilters },
        };

        const resolved = resolveEffectiveViewConfig(config, defs, isDefaultView);
        const enabledById = new Map(defs.filter((def) => def.enabled).map((def) => [def.id.toLowerCase(), def]));

        let customColumnCount = 0;
        for (const col of resolved.columns) {
          if (col.startsWith('cf:')) {
            customColumnCount += 1;
            const parsedId = parseCustomFieldKey(col);
            expect(parsedId).not.toBeNull();
            expect(parsedId).toBe(parsedId!.toLowerCase());
            expect(enabledById.has(parsedId!)).toBe(true);
          }
        }
        expect(customColumnCount).toBeLessThanOrEqual(MAX_ENABLED_CUSTOM_FIELDS);
        expect(resolved.columns).toContain('title');
        expect(new Set(resolved.columns).size).toBe(resolved.columns.length);

        for (const key of resolved.groupBy) {
          if (key.startsWith('cf:')) {
            const parsedId = parseCustomFieldKey(key);
            expect(parsedId).not.toBeNull();
            expect(parsedId).toBe(parsedId!.toLowerCase());
            const def = enabledById.get(parsedId!);
            expect(def).toBeDefined();
            expect(def!.fieldType).toBe('single_select');
          }
        }

        for (const fieldId of Object.keys(resolved.filters.customFields ?? {})) {
          const def = enabledById.get(fieldId.toLowerCase());
          expect(def).toBeDefined();
          expect(def!.fieldType === 'single_select' || def!.fieldType === 'multi_select').toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('Group 5: query-parsers resilience invariants', () => {
  test('all URL query parsers never throw on arbitrary strings and enum parsers only yield null or valid members', () => {
    const parserSuites = [
      {
        name: 'workspaceQueryParsers',
        parsers: workspaceQueryParsers,
        enums: {} as Record<string, readonly string[]>,
      },
      {
        name: 'statsQueryParsers',
        parsers: statsQueryParsers,
        enums: {
          type: ['all', 'task', 'requirement', 'defect'],
          period: ['iteration', 'month', 'week'],
          unit: ['days', 'count'],
          filter: ['all', 'completed', 'open', 'overdue', 'unscheduled', 'unestimated'],
        },
      },
      {
        name: 'workloadQueryParsers',
        parsers: workloadQueryParsers,
        enums: {
          period: ['month', 'week'],
          type: ['all', 'task', 'requirement', 'defect'],
          status: ['active', 'open'],
          alert: ['unscheduled', 'unestimated'],
        },
      },
      {
        name: 'myTasksQueryParsers',
        parsers: myTasksQueryParsers,
        enums: {
          category: ['open', 'unstarted', 'started', 'completed'],
          order: ['project', 'dueDate'],
        },
      },
    ] as const;

    fc.assert(
      fc.property(fc.string({ unit: 'grapheme', maxLength: 100 }), (raw) => {
        for (const suite of parserSuites) {
          for (const [key, parser] of Object.entries(suite.parsers)) {
            let parsed: unknown;
            expect(() => {
              parsed = parser.parse(raw);
            }).not.toThrow();

            const allowedValues = suite.enums[key as keyof typeof suite.enums] as readonly string[] | undefined;
            if (allowedValues) {
              expect(parsed === null || (typeof parsed === 'string' && allowedValues.includes(parsed))).toBe(true);
            }
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );

    const oversizedValidJson = JSON.stringify({
      ...defaultView,
      filters: {
        ...defaultView.filters,
        assignees: Array.from({ length: 600 }, () => '00000000-0000-4000-8000-000000000000'),
      },
    });
    expect(oversizedValidJson.length).toBeGreaterThan(16_384);
    expect(workspaceQueryParsers.config.parse(oversizedValidJson)).toBeNull();
  });
});
