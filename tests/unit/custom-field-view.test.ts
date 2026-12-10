import { expect, test } from 'vitest';
import type { ViewConfig } from '../../src/server/views/queries';
import type { CustomFieldDef } from '../../src/server/work-items/types';

const projectId = '11111111-1111-4111-8111-111111111111';
const fSingle = '22222222-2222-4222-8222-222222222221';
const fMulti = '22222222-2222-4222-8222-222222222222';
const fNumber = '22222222-2222-4222-8222-222222222223';
const fDisabled = '22222222-2222-4222-8222-222222222224';
const fMissing = '22222222-2222-4222-8222-222222222225';

const opt1 = '33333333-3333-4333-8333-333333333331';
const opt2 = '33333333-3333-4333-8333-333333333332';
const optDisabled = '33333333-3333-4333-8333-333333333333';

const defs: CustomFieldDef[] = [
  {
    id: fMulti,
    projectId,
    name: '标签',
    fieldType: 'multi_select',
    options: [
      { id: opt1, label: '前端', color: 'blue', enabled: true },
      { id: opt2, label: '后端', color: 'emerald', enabled: true },
      { id: optDisabled, label: '历史标签', color: 'slate', enabled: false },
    ],
    position: 2,
    showInTable: true,
    showInBoard: false,
    enabled: true,
    required: false,
  },
  {
    id: fSingle,
    projectId,
    name: '所属模块',
    fieldType: 'single_select',
    options: [
      { id: opt1, label: '核心', color: 'indigo', enabled: true },
      { id: optDisabled, label: '旧模块', color: 'slate', enabled: false },
    ],
    position: 1,
    showInTable: true,
    showInBoard: true,
    enabled: true,
    required: false,
  },
  {
    id: fNumber,
    projectId,
    name: '故事点',
    fieldType: 'number',
    options: [],
    position: 3,
    showInTable: false,
    showInBoard: true,
    enabled: true,
    required: false,
  },
  {
    id: fDisabled,
    projectId,
    name: '停用字段',
    fieldType: 'single_select',
    options: [{ id: opt1, label: 'A', color: null, enabled: true }],
    position: 0,
    showInTable: true,
    showInBoard: true,
    enabled: false,
    required: false,
  },
];

const baseConfig: ViewConfig = {
  filters: {},
  columns: ['number', 'title', 'status'],
  groupBy: [],
  sort: [{ key: 'number', direction: 'asc' }],
  titlePinned: false,
};

test('parseCustomFieldKey parses valid cf:<uuid> keys and rejects others', async () => {
  const { parseCustomFieldKey } = await import('@/shared/view-config');
  expect(parseCustomFieldKey(`cf:${fSingle}`)).toBe(fSingle);
  expect(parseCustomFieldKey(`cf:${fSingle.toUpperCase()}`)).toBe(fSingle);
  expect(parseCustomFieldKey('title')).toBeNull();
  expect(parseCustomFieldKey('cf:not-a-uuid')).toBeNull();
  expect(parseCustomFieldKey('')).toBeNull();
});

test('resolveEffectiveViewConfig appends enabled showInTable fields on defaultView and preserves saved view columns', async () => {
  const { resolveEffectiveViewConfig } = await import('@/shared/view-config');

  const resolvedDefault = resolveEffectiveViewConfig(baseConfig, defs, true);
  expect(resolvedDefault.columns).toEqual(['number', 'title', 'status', `cf:${fSingle}`, `cf:${fMulti}`]);

  const savedConfig: ViewConfig = {
    ...baseConfig,
    columns: ['title', `cf:${fNumber}`],
  };
  const resolvedSaved = resolveEffectiveViewConfig(savedConfig, defs, false);
  expect(resolvedSaved.columns).toEqual(['title', `cf:${fNumber}`]);
});

test('resolveEffectiveViewConfig strips disabled, missing, and incompatible custom field references', async () => {
  const { resolveEffectiveViewConfig } = await import('@/shared/view-config');

  const dirty: ViewConfig = {
    filters: {
      types: ['task'],
      customFields: {
        [fSingle]: [opt1],
        [fMulti]: [opt1, opt2],
        [fNumber]: [opt1],
        [fDisabled]: [opt1],
        [fMissing]: [opt1],
      },
    },
    columns: ['title', `cf:${fSingle}`, `cf:${fDisabled}`, `cf:${fMissing}`],
    groupBy: [`cf:${fSingle}`, `cf:${fMulti}`, `cf:${fNumber}`, `cf:${fDisabled}`, `cf:${fMissing}`],
    sort: [{ key: 'number', direction: 'asc' }],
    titlePinned: false,
  };

  const resolved = resolveEffectiveViewConfig(dirty, defs, false);
  expect(resolved.columns).toEqual(['title', `cf:${fSingle}`]);
  expect(resolved.groupBy).toEqual([`cf:${fSingle}`]);
  expect(resolved.filters).toEqual({
    types: ['task'],
    customFields: {
      [fSingle]: [opt1],
      [fMulti]: [opt1, opt2],
    },
  });

  // When all custom field filters are stripped, customFields is omitted
  const allStripped = resolveEffectiveViewConfig(
    { ...baseConfig, filters: { customFields: { [fNumber]: [opt1], [fDisabled]: [opt1] } } },
    defs,
    false,
  );
  expect(allStripped.filters).toEqual({});
  expect('customFields' in allStripped.filters).toBe(false);
});

test('formatCustomFieldDisplay resolves soft-disabled option labels and joins multi-select with顿号', async () => {
  const { formatCustomFieldDisplay } = await import('@/shared/view-config');
  const singleDef = defs.find((d) => d.id === fSingle)!;
  const multiDef = defs.find((d) => d.id === fMulti)!;
  const numberDef = defs.find((d) => d.id === fNumber)!;

  expect(formatCustomFieldDisplay(singleDef, undefined)).toBe('');
  expect(formatCustomFieldDisplay(singleDef, opt1)).toBe('核心');
  expect(formatCustomFieldDisplay(singleDef, optDisabled)).toBe('旧模块');
  expect(formatCustomFieldDisplay(multiDef, [opt1, optDisabled, opt2])).toBe('前端、历史标签、后端');
  expect(formatCustomFieldDisplay(numberDef, 0)).toBe('0');
  expect(formatCustomFieldDisplay(numberDef, 12.5)).toBe('12.5');
});

test('serializeViewConfigKey and serializeFiltersKey stay stable across fresh object references with equal content', async () => {
  const { serializeFiltersKey, serializeViewConfigKey } = await import('@/shared/view-config');

  const configA: ViewConfig = {
    ...baseConfig,
    filters: {
      statusIds: [],
      customFields: { [fSingle]: [opt1], [fMulti]: [opt2] },
    },
  };
  const configB: ViewConfig = {
    ...baseConfig,
    columns: [...baseConfig.columns],
    groupBy: [...baseConfig.groupBy],
    sort: baseConfig.sort.map((s) => ({ ...s })),
    filters: {
      customFields: { [fMulti]: [opt2], [fSingle]: [opt1] },
    },
  };

  expect(configA).not.toBe(configB);
  expect(serializeFiltersKey(configA.filters)).toBe(serializeFiltersKey(configB.filters));
  expect(serializeViewConfigKey(configA)).toBe(serializeViewConfigKey(configB));

  const configChanged: ViewConfig = {
    ...configB,
    filters: {
      customFields: { [fSingle]: [opt2] },
    },
  };
  expect(serializeFiltersKey(configA.filters)).not.toBe(serializeFiltersKey(configChanged.filters));
  expect(serializeViewConfigKey(configA)).not.toBe(serializeViewConfigKey(configChanged));
});
