import type { Id, ItemType } from './contracts';
import {
  columnKeys,
  customFieldColumnKey,
  groupKeys,
  parseCustomFieldKey,
  type BuiltinColumnKey,
  type BuiltinGroupKey,
  type ColumnKey,
  type Filters,
  type GroupKey,
  type ViewConfig,
} from './view-config';

const builtinColumnKeySet = new Set<string>(columnKeys);
const builtinGroupKeySet = new Set<string>(groupKeys);

export type ProjectItemTemplatesMap = Record<ItemType, string>;

export const emptyProjectItemTemplates: ProjectItemTemplatesMap = {
  task: '',
  requirement: '',
  defect: '',
};

export const recommendedItemTemplates: ProjectItemTemplatesMap = {
  requirement: '## 背景与目标\n\n## 功能范围\n\n## 验收标准\n- [ ] ',
  defect: '## 复现步骤\n1. \n\n## 预期结果\n\n## 实际结果\n\n## 环境信息\n',
  task: '## 任务目标\n\n## 执行要点\n- [ ] ',
};

export type ClonedViewIdMaps = {
  statusIds: ReadonlyMap<Id, Id>;
  customFieldIds: ReadonlyMap<Id, Id>;
};

function remapColumnKey(key: string, customFieldIds: ReadonlyMap<Id, Id>): ColumnKey | null {
  const cfId = parseCustomFieldKey(key);
  if (cfId) {
    const mapped = customFieldIds.get(cfId);
    return mapped ? customFieldColumnKey(mapped) : null;
  }
  return builtinColumnKeySet.has(key) ? (key as BuiltinColumnKey) : null;
}

function remapGroupKey(key: string, customFieldIds: ReadonlyMap<Id, Id>): GroupKey | null {
  const cfId = parseCustomFieldKey(key);
  if (cfId) {
    const mapped = customFieldIds.get(cfId);
    return mapped ? customFieldColumnKey(mapped) : null;
  }
  return builtinGroupKeySet.has(key) ? (key as BuiltinGroupKey) : null;
}

export function remapClonedViewConfig(config: ViewConfig, maps: ClonedViewIdMaps): ViewConfig {
  const columns: ColumnKey[] = [];
  const seenCols = new Set<ColumnKey>();
  for (const col of config.columns) {
    const mapped = remapColumnKey(col, maps.customFieldIds);
    if (mapped && !seenCols.has(mapped)) {
      seenCols.add(mapped);
      columns.push(mapped);
    }
  }
  if (!seenCols.has('title')) columns.unshift('title');

  const filters: Filters = {};
  if (config.filters.statusIds?.length) {
    const mappedStatuses = config.filters.statusIds
      .map((id) => maps.statusIds.get(id.toLowerCase()) ?? maps.statusIds.get(id))
      .filter((id): id is Id => Boolean(id));
    if (mappedStatuses.length > 0) filters.statusIds = [...new Set(mappedStatuses)];
  }
  if (config.filters.assignees?.length) {
    const kept = config.filters.assignees.filter((assignee) => assignee === 'unassigned');
    if (kept.length > 0) filters.assignees = [...new Set(kept)];
  }
  if (config.filters.types?.length) {
    filters.types = [...config.filters.types];
  }
  if (config.filters.priorities?.length) {
    filters.priorities = [...config.filters.priorities];
  }
  if (config.filters.customFields) {
    const remappedCustom: Record<Id, Id[]> = {};
    for (const [oldFieldId, optionIds] of Object.entries(config.filters.customFields)) {
      const newFieldId = maps.customFieldIds.get(oldFieldId.toLowerCase()) ?? maps.customFieldIds.get(oldFieldId);
      if (newFieldId && optionIds.length > 0) {
        remappedCustom[newFieldId] = [...optionIds];
      }
    }
    if (Object.keys(remappedCustom).length > 0) {
      filters.customFields = remappedCustom;
    }
  }

  const groupBy: GroupKey[] = [];
  const seenGroup = new Set<GroupKey>();
  for (const key of config.groupBy) {
    const mapped = remapGroupKey(key, maps.customFieldIds);
    if (mapped && !seenGroup.has(mapped)) {
      seenGroup.add(mapped);
      groupBy.push(mapped);
    }
  }

  const sort: ViewConfig['sort'] = [];
  const seenSort = new Set<BuiltinColumnKey>();
  for (const rule of config.sort) {
    if (
      builtinColumnKeySet.has(rule.key) &&
      (rule.direction === 'asc' || rule.direction === 'desc') &&
      !seenSort.has(rule.key)
    ) {
      seenSort.add(rule.key);
      sort.push({ key: rule.key, direction: rule.direction });
    }
  }

  return {
    columns,
    filters,
    groupBy,
    sort,
    titlePinned: config.titlePinned,
  };
}
