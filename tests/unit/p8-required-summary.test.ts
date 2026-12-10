import { describe, expect, it } from 'vitest';
import { bulkCustomFieldOperationSchema, computeNextCustomFieldValue } from '@/shared/custom-field-bulk';
import {
  builtinRequiredFieldKeys,
  getMissingBuiltinRequiredFields,
  isCustomFieldValueEmpty,
  isParentOnlyEditPatch,
  type CustomFieldDef,
} from '@/shared/work-item-types';
import {
  CUSTOM_FIELD_EMPTY_FILTER,
  defaultView,
  filtersSchema,
  resolveEffectiveViewConfig,
} from '@/shared/view-config';

describe('P8 required field & empty filter helpers', () => {
  it('treats 0 as non-empty for number fields and empty array/null as empty', () => {
    expect(isCustomFieldValueEmpty('number', 0)).toBe(false);
    expect(isCustomFieldValueEmpty('number', null)).toBe(true);
    expect(isCustomFieldValueEmpty('single_select', null)).toBe(true);
    expect(isCustomFieldValueEmpty('single_select', '11111111-1111-4111-8111-111111111111')).toBe(false);
    expect(isCustomFieldValueEmpty('multi_select', [])).toBe(true);
    expect(isCustomFieldValueEmpty('multi_select', ['11111111-1111-4111-8111-111111111111'])).toBe(false);
  });

  it('detects missing built-in required fields while accepting estimateDays = 0', () => {
    expect(builtinRequiredFieldKeys).toEqual(['assignee', 'startDate', 'dueDate', 'estimateDays', 'description']);
    expect(
      getMissingBuiltinRequiredFields(['assignee', 'estimateDays', 'description'], {
        assigneeId: null,
        startDate: null,
        dueDate: null,
        estimateDays: 0,
        description: '   ',
      }),
    ).toEqual(['assignee', 'description']);
  });

  it('accepts and preserves CUSTOM_FIELD_EMPTY_FILTER in filtersSchema and resolveEffectiveViewConfig', () => {
    const fieldId = '11111111-1111-4111-8111-111111111111';
    const optId = '22222222-2222-4222-8222-222222222222';
    const parsed = filtersSchema.parse({ customFields: { [fieldId]: [CUSTOM_FIELD_EMPTY_FILTER, optId] } });
    expect(parsed.customFields?.[fieldId]).toEqual(['__empty__', optId]);
    const effective = resolveEffectiveViewConfig(
      { ...defaultView, filters: parsed },
      [
        {
          id: fieldId,
          projectId: '33333333-3333-4333-8333-333333333333',
          name: '标签',
          fieldType: 'single_select',
          options: [{ id: optId, label: '缺陷', color: 'rose', enabled: true }],
          position: 1,
          showInTable: true,
          showInBoard: true,
          enabled: true,
          required: false,
        },
      ],
      false,
    );
    expect(effective.filters.customFields?.[fieldId]).toEqual(['__empty__', optId]);
  });

  it('isParentOnlyEditPatch returns true only for non-null non-array objects whose defined keys are solely parentId', () => {
    expect(isParentOnlyEditPatch({ parentId: '11111111-1111-4111-8111-111111111111' })).toBe(true);
    expect(isParentOnlyEditPatch({ parentId: null })).toBe(true);
    expect(isParentOnlyEditPatch({ parentId: null, title: undefined })).toBe(true);

    expect(isParentOnlyEditPatch({})).toBe(false);
    expect(isParentOnlyEditPatch({ parentId: undefined })).toBe(false);
    expect(isParentOnlyEditPatch({ parentId: null, title: '标题' })).toBe(false);
    expect(isParentOnlyEditPatch({ title: '标题' })).toBe(false);
    expect(isParentOnlyEditPatch(null)).toBe(false);
    expect(isParentOnlyEditPatch(undefined)).toBe(false);
    expect(isParentOnlyEditPatch([])).toBe(false);
    expect(isParentOnlyEditPatch(['parentId'])).toBe(false);
    expect(isParentOnlyEditPatch('parentId')).toBe(false);
  });
});

describe('P8 bulk custom-field value computation', () => {
  const projectId = '33333333-3333-4333-8333-333333333333';
  const singleFieldId = '11111111-1111-4111-8111-111111111111';
  const multiFieldId = '22222222-2222-4222-8222-222222222222';
  const numFieldId = '44444444-4444-4444-8444-444444444444';
  const optA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const optB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const optC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const optDisabled = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const optMissing = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

  const makeField = (overrides: Partial<CustomFieldDef>): CustomFieldDef => ({
    id: singleFieldId,
    projectId,
    name: '分类标签',
    fieldType: 'single_select',
    options: [
      { id: optA, label: '前端', color: 'blue', enabled: true },
      { id: optB, label: '后端', color: 'emerald', enabled: true },
      { id: optC, label: '性能', color: 'amber', enabled: true },
      { id: optDisabled, label: '旧标签', color: 'slate', enabled: false },
    ],
    position: 1,
    showInTable: true,
    showInBoard: false,
    enabled: true,
    required: false,
    ...overrides,
  });

  it('parses bulkCustomFieldOperationSchema and deduplicates array values', () => {
    expect(
      bulkCustomFieldOperationSchema.parse({
        kind: 'custom_field',
        fieldId: multiFieldId,
        mode: 'add',
        value: [optA, optB, optA],
      }),
    ).toEqual({
      kind: 'custom_field',
      fieldId: multiFieldId,
      mode: 'add',
      value: [optA, optB],
    });
    expect(
      bulkCustomFieldOperationSchema.safeParse({
        kind: 'custom_field',
        fieldId: multiFieldId,
        mode: 'remove',
      }).success,
    ).toBe(false);
  });

  it('computes single_select set/clear, rejects add, disabled options, and required clear', () => {
    const optionalSingle = makeField({ id: singleFieldId, fieldType: 'single_select', required: false });
    const requiredSingle = makeField({ id: singleFieldId, fieldType: 'single_select', required: true });

    expect(
      computeNextCustomFieldValue(optionalSingle, null, {
        kind: 'custom_field',
        fieldId: singleFieldId,
        mode: 'set',
        value: optA,
      }),
    ).toEqual({ ok: true, next: optA, changed: true });

    expect(
      computeNextCustomFieldValue(optionalSingle, optA, {
        kind: 'custom_field',
        fieldId: singleFieldId,
        mode: 'set',
        value: optA,
      }),
    ).toEqual({ ok: true, next: optA, changed: false });

    expect(
      computeNextCustomFieldValue(optionalSingle, optDisabled, {
        kind: 'custom_field',
        fieldId: singleFieldId,
        mode: 'clear',
      }),
    ).toEqual({ ok: true, next: null, changed: true });

    expect(
      computeNextCustomFieldValue(optionalSingle, null, {
        kind: 'custom_field',
        fieldId: singleFieldId,
        mode: 'clear',
      }),
    ).toEqual({ ok: true, next: null, changed: false });

    expect(
      computeNextCustomFieldValue(optionalSingle, null, {
        kind: 'custom_field',
        fieldId: singleFieldId,
        mode: 'add',
        value: [optA],
      }).ok,
    ).toBe(false);

    expect(
      computeNextCustomFieldValue(optionalSingle, optDisabled, {
        kind: 'custom_field',
        fieldId: singleFieldId,
        mode: 'set',
        value: optDisabled,
      }).ok,
    ).toBe(false);

    expect(
      computeNextCustomFieldValue(optionalSingle, null, {
        kind: 'custom_field',
        fieldId: singleFieldId,
        mode: 'set',
        value: optMissing,
      }).ok,
    ).toBe(false);

    expect(
      computeNextCustomFieldValue(requiredSingle, optA, {
        kind: 'custom_field',
        fieldId: singleFieldId,
        mode: 'clear',
      }),
    ).toEqual({ ok: false, error: '必填字段「分类标签」不可清空' });
  });

  it('computes multi_select set/add/clear while preserving order and existing soft-disabled options', () => {
    const optionalMulti = makeField({ id: multiFieldId, name: '标签', fieldType: 'multi_select', required: false });
    const requiredMulti = makeField({ id: multiFieldId, name: '标签', fieldType: 'multi_select', required: true });

    expect(
      computeNextCustomFieldValue(optionalMulti, [optA], {
        kind: 'custom_field',
        fieldId: multiFieldId,
        mode: 'set',
        value: [optB, optC, optB],
      }),
    ).toEqual({ ok: true, next: [optB, optC], changed: true });

    expect(
      computeNextCustomFieldValue(optionalMulti, [optB, optC], {
        kind: 'custom_field',
        fieldId: multiFieldId,
        mode: 'set',
        value: [optB, optC],
      }),
    ).toEqual({ ok: true, next: [optB, optC], changed: false });

    expect(
      computeNextCustomFieldValue(optionalMulti, [optDisabled, optA], {
        kind: 'custom_field',
        fieldId: multiFieldId,
        mode: 'add',
        value: [optA, optC, optB, optC],
      }),
    ).toEqual({ ok: true, next: [optDisabled, optA, optC, optB], changed: true });

    expect(
      computeNextCustomFieldValue(optionalMulti, [optA, optB], {
        kind: 'custom_field',
        fieldId: multiFieldId,
        mode: 'add',
        value: [optB, optA],
      }),
    ).toEqual({ ok: true, next: [optA, optB], changed: false });

    expect(
      computeNextCustomFieldValue(optionalMulti, [optA], {
        kind: 'custom_field',
        fieldId: multiFieldId,
        mode: 'add',
        value: [optDisabled],
      }).ok,
    ).toBe(false);

    expect(
      computeNextCustomFieldValue(optionalMulti, [optA], {
        kind: 'custom_field',
        fieldId: multiFieldId,
        mode: 'set',
        value: [],
      }).ok,
    ).toBe(false);

    expect(
      computeNextCustomFieldValue(optionalMulti, [optA], {
        kind: 'custom_field',
        fieldId: multiFieldId,
        mode: 'clear',
      }),
    ).toEqual({ ok: true, next: null, changed: true });

    expect(
      computeNextCustomFieldValue(optionalMulti, null, {
        kind: 'custom_field',
        fieldId: multiFieldId,
        mode: 'clear',
      }),
    ).toEqual({ ok: true, next: null, changed: false });

    expect(
      computeNextCustomFieldValue(requiredMulti, [optA], {
        kind: 'custom_field',
        fieldId: multiFieldId,
        mode: 'clear',
      }),
    ).toEqual({ ok: false, error: '必填字段「标签」不可清空' });
  });

  it('rejects number fields and disabled fields', () => {
    const numField = makeField({ id: numFieldId, name: '故事点', fieldType: 'number', options: [] });
    expect(
      computeNextCustomFieldValue(numField, null, {
        kind: 'custom_field',
        fieldId: numFieldId,
        mode: 'set',
        value: 5,
      }),
    ).toEqual({ ok: false, error: '暂不支持批量修改数值类型自定义字段' });

    const disabledField = makeField({ id: singleFieldId, name: '停用字段', enabled: false });
    expect(
      computeNextCustomFieldValue(disabledField, null, {
        kind: 'custom_field',
        fieldId: singleFieldId,
        mode: 'set',
        value: optA,
      }).ok,
    ).toBe(false);
  });
});

describe('P8 Leaf-First table summary computation', () => {
  it('returns zeroed summary for empty list', async () => {
    const { computeRowGroupSummary } = await import('@/shared/table-summary');
    expect(computeRowGroupSummary([])).toEqual({
      totalCount: 0,
      estimateDaysSum: 0,
      estimateDaysCount: 0,
      dedupedParentCount: 0,
    });
  });

  it('sums mixed null, zero, and decimal estimateDays rounded to 2 decimal places', async () => {
    const { computeRowGroupSummary } = await import('@/shared/table-summary');
    expect(
      computeRowGroupSummary([
        { id: '1', parentId: null, estimateDays: 0.1 },
        { id: '2', parentId: null, estimateDays: 0.2 },
        { id: '3', parentId: null, estimateDays: null },
        { id: '4', parentId: null, estimateDays: 0 },
        { id: '5', parentId: null, estimateDays: 1.255 },
      ]),
    ).toEqual({
      totalCount: 5,
      estimateDaysSum: 1.56,
      estimateDaysCount: 4,
      dedupedParentCount: 0,
    });
  });

  it('deduplicates parent estimateDays when at least one child is in the same set', async () => {
    const { computeRowGroupSummary } = await import('@/shared/table-summary');
    expect(
      computeRowGroupSummary([
        { id: 'p1', parentId: null, estimateDays: 10 },
        { id: 'c1', parentId: 'p1', estimateDays: 3.25 },
        { id: 'c2', parentId: 'p1', estimateDays: 1.75 },
        { id: 's1', parentId: null, estimateDays: 2 },
      ]),
    ).toEqual({
      totalCount: 4,
      estimateDaysSum: 7,
      estimateDaysCount: 3,
      dedupedParentCount: 1,
    });

    // Parent with estimateDays=10 and child with estimateDays=null still deduplicates parent
    expect(
      computeRowGroupSummary([
        { id: 'p2', parentId: null, estimateDays: 10 },
        { id: 'c3', parentId: 'p2', estimateDays: null },
      ]),
    ).toEqual({
      totalCount: 2,
      estimateDaysSum: 0,
      estimateDaysCount: 0,
      dedupedParentCount: 1,
    });

    // Parent with estimateDays=null does not increment dedupedParentCount
    expect(
      computeRowGroupSummary([
        { id: 'p3', parentId: null, estimateDays: null },
        { id: 'c4', parentId: 'p3', estimateDays: 3 },
      ]),
    ).toEqual({
      totalCount: 2,
      estimateDaysSum: 3,
      estimateDaysCount: 1,
      dedupedParentCount: 0,
    });
  });

  it('keeps parent estimateDays when its children are outside the current set', async () => {
    const { computeRowGroupSummary } = await import('@/shared/table-summary');
    expect(
      computeRowGroupSummary([
        { id: 'p1', parentId: null, estimateDays: 10 },
        { id: 'c-orphan', parentId: 'p-outside', estimateDays: 2.5 },
      ]),
    ).toEqual({
      totalCount: 2,
      estimateDaysSum: 12.5,
      estimateDaysCount: 2,
      dedupedParentCount: 0,
    });
  });
});
