import { expect, test } from 'vitest';
import type { Status } from '../../src/server/work-items/types';
import {
  allowedStatusOptions,
  pickQuickCreateType,
  pickRemappedStatus,
  type ProjectWorkflowConfig,
} from '../../src/ui/workspace/workflow-helpers';

const status = (
  id: string,
  category: Status['category'],
  applicableTypes: Status['applicableTypes'],
  enabled = true,
): Status => ({
  id,
  name: id,
  category,
  applicableTypes,
  enabled,
  color: null,
  isDefault: false,
  position: 1,
});
const statuses = [
  status('open', 'unstarted', ['requirement', 'task']),
  status('waiting', 'unstarted', ['requirement']),
  status('off', 'started', ['requirement'], false),
  status('task', 'started', ['task']),
  status('doing', 'started', ['requirement']),
  status('done', 'completed', ['requirement']),
];
test('quick creation prefers task, then the single applicable filter, then first applicable type', () => {
  expect(pickQuickCreateType(statuses[0], ['requirement'])).toBe('task');
  const restricted = { applicableTypes: ['requirement', 'defect'] as Status['applicableTypes'] };
  expect(pickQuickCreateType(restricted, ['defect'])).toBe('defect');
  expect(pickQuickCreateType(restricted, ['task', 'defect'])).toBe('requirement');
});
test('remapping chooses matching category, type default, then first applicable unstarted', () => {
  expect(pickRemappedStatus(statuses, 'requirement', 'started', 'waiting')).toBe('doing');
  expect(pickRemappedStatus(statuses.slice(0, 5), 'requirement', 'completed', 'waiting')).toBe('waiting');
  expect(pickRemappedStatus(statuses.slice(0, 5), 'requirement', 'completed')).toBe('open');
  expect(pickRemappedStatus(statuses, 'defect', 'started')).toBeNull();
});
test('status options respect enabled applicability and same-type edges only when editing', () => {
  const config: ProjectWorkflowConfig = {
    typeDefaults: { task: 'open', requirement: 'open', defect: 'open' },
    rules: { task: false, requirement: true, defect: false },
    transitions: [
      { itemType: 'requirement', fromStatusId: 'open', toStatusId: 'doing' },
      { itemType: 'task', fromStatusId: 'open', toStatusId: 'done' },
    ],
  };
  expect(allowedStatusOptions(statuses, config, 'requirement', 'open').map((s) => s.id)).toEqual(['open', 'doing']);
  expect(allowedStatusOptions(statuses, config, 'requirement').map((s) => s.id)).toEqual([
    'open',
    'waiting',
    'doing',
    'done',
  ]);
  expect(allowedStatusOptions(statuses, undefined, 'task', 'open').map((s) => s.id)).toEqual(['open', 'task']);
});
