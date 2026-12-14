import type { MessageKey } from '@/shared/i18n';
import type { StatusColor } from '@/shared/contracts';
import type { BuiltinRequiredFieldKey, CustomFieldType } from '@/shared/work-item-types';

export const fieldTypeLabelKeys: Record<CustomFieldType, MessageKey> = {
  single_select: 'set.fieldType.single_select',
  multi_select: 'set.fieldType.multi_select',
  number: 'set.fieldType.number',
};

export const builtinFieldLabelKeys: Record<BuiltinRequiredFieldKey, MessageKey> = {
  assignee: 'set.builtin.assignee',
  startDate: 'set.builtin.startDate',
  dueDate: 'set.builtin.dueDate',
  estimateDays: 'set.builtin.estimateDays',
  description: 'set.builtin.description',
};

export const colorLabelKeys: Record<StatusColor, MessageKey> = {
  slate: 'set.color.slate',
  blue: 'set.color.blue',
  indigo: 'set.color.indigo',
  violet: 'set.color.violet',
  emerald: 'set.color.emerald',
  amber: 'set.color.amber',
  orange: 'set.color.orange',
  rose: 'set.color.rose',
};
