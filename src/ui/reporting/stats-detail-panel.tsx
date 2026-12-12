'use client';

import Link from 'next/link';
import type { MouseEvent, RefObject } from 'react';
import type { Id, Page } from '@/shared/contracts';
import type {
  AnalyticsDrilldownItem,
  AnalyticsMemberRow,
  AnalyticsPeriod,
  DrilldownFilter,
} from '@/server/reporting/analytics';
import type { Status } from '@/shared/work-item-types';
import { formatDaysValue } from '@/ui/charts/chart-options';
import { formatItemDateRange } from '@/ui/date/date-utils';
import { resolveStatusColor } from '@/ui/workspace/status-colors';

type StatsDetailPanelProps = {
  detailCardRef: RefObject<HTMLElement | null>;
  projectCode: string;
  projectArchived?: boolean;
  period: AnalyticsPeriod;
  detailTitle: string;
  selectedMember: AnalyticsMemberRow | null;
  activeFilter: DrilldownFilter;
  drilldownActive: boolean;
  cursor?: string;
  details: Page<AnalyticsDrilldownItem> | null;
  statusById: ReadonlyMap<Id, Status>;
  statsHref: (patch: {
    a?: string | null;
    filter?: DrilldownFilter | null;
    cursor?: string | null;
    item?: Id | null;
  }) => string;
  onItemLinkClick: (event: MouseEvent<HTMLAnchorElement>, itemId: Id) => void;
};

export function StatsDetailPanel({
  detailCardRef,
  projectCode,
  projectArchived = false,
  period,
  detailTitle,
  selectedMember,
  activeFilter,
  drilldownActive,
  cursor,
  details,
  statusById,
  statsHref,
  onItemLinkClick,
}: StatsDetailPanelProps) {
  return (
    <section ref={detailCardRef} className="app-card report-detail-card scroll-mt-24 md:scroll-mt-16">
      {drilldownActive && details ? (
        <>
          <div className="app-card-header report-detail-header">
            <h2 className="app-card-title">{detailTitle}</h2>
            <div className="report-detail-header-actions">
              {selectedMember ? (
                <div className="report-segment">
                  <Link
                    href={statsHref({
                      a: selectedMember.assigneeId ?? 'unassigned',
                      filter: 'all',
                    })}
                    className="report-segment-link"
                    aria-current={activeFilter === 'all' ? 'page' : undefined}
                  >
                    全部
                  </Link>
                  <Link
                    href={statsHref({
                      a: selectedMember.assigneeId ?? 'unassigned',
                      filter: 'completed',
                    })}
                    className="report-segment-link"
                    aria-current={activeFilter === 'completed' ? 'page' : undefined}
                  >
                    已完成
                  </Link>
                  <Link
                    href={statsHref({
                      a: selectedMember.assigneeId ?? 'unassigned',
                      filter: 'open',
                    })}
                    className="report-segment-link"
                    aria-current={activeFilter === 'open' ? 'page' : undefined}
                  >
                    未完成
                  </Link>
                </div>
              ) : (
                <Link href={statsHref({ a: null, filter: null })} className="report-clear-filter">
                  清除筛选
                </Link>
              )}
            </div>
          </div>
          <div className="app-card-body">
            {details.items.length ? (
              <ul className="report-detail-list">
                {details.items.map((item) => {
                  const stage = statusById.get(item.statusId);
                  const dateText = formatItemDateRange(item.startDate, item.dueDate);
                  return (
                    <li key={item.id} className="report-detail-item">
                      <div className="report-detail-item-main">
                        <Link
                          href={statsHref({ item: item.id })}
                          scroll={false}
                          className="report-detail-link"
                          onClick={(e) => onItemLinkClick(e, item.id)}
                        >
                          {projectCode}-{item.number} · {item.title}
                        </Link>
                        <div className="report-detail-meta">
                          {dateText && (
                            <span className="report-detail-date" data-overdue={item.isOverdue ? 'true' : undefined}>
                              {dateText}
                            </span>
                          )}
                          {item.estimateDays !== null && (
                            <span className="report-detail-estimate">
                              {formatDaysValue(item.estimateDays)} 天
                              {period !== 'iteration' &&
                              !item.suppressedByChildren &&
                              item.allocatedDays !== item.estimateDays
                                ? `（当期 ${formatDaysValue(item.allocatedDays)} 天）`
                                : ''}
                            </span>
                          )}
                          {item.suppressedByChildren && (
                            <span className="report-detail-suppressed">
                              已拆分 {item.childCount} 个子任务，按子任务统计人天（不重复累加）
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="report-detail-pills">
                        {stage && (
                          <span
                            className="ws-status-pill"
                            data-category={stage.category}
                            data-status-color={resolveStatusColor(stage.color, stage.category)}
                          >
                            {stage.name}
                          </span>
                        )}
                        {item.isOverdue && <span className="report-overdue-pill">已逾期</span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="report-empty-text">没有匹配的工作项。</p>
            )}
          </div>
          {(cursor || details.nextCursor) && (
            <div className="app-card-footer report-card-footer-end gap-4">
              {cursor && (
                <Link href={statsHref({ cursor: null })} className="report-next-link">
                  返回首页
                </Link>
              )}
              {details.nextCursor && (
                <Link href={statsHref({ cursor: details.nextCursor })} className="report-next-link">
                  下一页明细
                </Link>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="app-card-header">
            <h2 className="app-card-title">成员明细</h2>
          </div>
          <div className="app-card-body">
            <p className="report-empty-text">
              {projectArchived
                ? '点击左侧表格中的「已完成」「未完成」或「总数」数字，或点击上方图表与提醒条，查看对应工作项明细。'
                : '点击左侧表格中的「已完成」「未完成」或「总数」数字，或点击上方图表与提醒条，查看对应工作项明细并就地编辑。'}
            </p>
          </div>
        </>
      )}
    </section>
  );
}
