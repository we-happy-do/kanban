import type { TypeFilter } from '@/server/contracts';
import type { ChangeCategory } from '@/server/reporting/types';
import type { EventKind } from '@/server/work-items/events';
export const typeLabels: Record<TypeFilter, string> = {
  task: '任务',
  requirement: '需求',
  defect: '缺陷',
  all: '全部类型',
};
export const categoryLabels: Record<ChangeCategory, string> = {
  completed: '流转完成',
  reopened: '重开',
  moved_in: '迁入',
  moved_out: '迁出',
  created: '新建',
  created_completed: '新建即完成',
};
export const eventLabels: Record<EventKind, string> = {
  created: '新建',
  status: '状态变更',
  assignee: '负责人变更',
  type: '类型变更',
  moved: '迁移',
  archived: '归档',
  restored: '恢复',
};
