import { BUILTIN_SCHEDULE_LABELS } from '@/shared/work-item-types';

export const columnLabels = {
  number: '编号',
  title: '标题',
  status: '状态',
  assignee: '负责人',
  type: '类型',
  priority: '优先级',
  startDate: BUILTIN_SCHEDULE_LABELS.startDate,
  dueDate: BUILTIN_SCHEDULE_LABELS.dueDate,
  estimateDays: '预估人天',
} as const;

export const typeLabels = {
  task: '任务',
  requirement: '需求',
  defect: '缺陷',
} as const;

export const priorityLabels = {
  low: '低',
  normal: '普通',
  high: '高',
  urgent: '紧急',
} as const;
