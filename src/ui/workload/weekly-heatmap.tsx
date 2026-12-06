'use client';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { MonthWeekBucket } from '@/server/reporting/capacity-math';
import type { WorkloadMemberRow } from '@/server/reporting/workload';
import { formatDaysValue } from '@/ui/charts/chart-options';

type Props = {
  month: string;
  weekColumns: readonly MonthWeekBucket[];
  members: readonly WorkloadMemberRow[];
  selectedMemberKey: string | null;
  selectedWeekIdx: number | null;
  onSelectCell: (memberKey: string, weekIndex: number) => void;
  onSelectMember: (memberKey: string) => void;
};

function formatShortWeekRange(startIso: string, endIso: string): string {
  const fmt = (iso: string) => {
    if (iso.length < 10) return iso;
    return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
  };
  return `${fmt(startIso)}–${fmt(endIso)}`;
}

export function WeeklyHeatmap({
  month,
  weekColumns,
  members,
  selectedMemberKey,
  selectedWeekIdx,
  onSelectCell,
  onSelectMember,
}: Props) {
  if (weekColumns.length === 0) return null;

  const lastWeekIdx = weekColumns[weekColumns.length - 1]?.index ?? weekColumns.length;

  return (
    <section className="app-card wl-heatmap-card" aria-label="月内周撞期热力矩阵">
      <header className="app-card-header wl-heatmap-header">
        <h2 className="app-card-title">
          {month} 月内周撞期热力矩阵（W1–W{lastWeekIdx}）
        </h2>
        <div className="wl-heatmap-legend" aria-label="负载图例">
          <span className="wl-legend-item">
            <span className="wl-legend-swatch wl-heat-available" aria-hidden="true" />
            <span>&lt;80% 充裕</span>
          </span>
          <span className="wl-legend-item">
            <span className="wl-legend-swatch wl-heat-healthy" aria-hidden="true" />
            <span>80%–100% 饱和</span>
          </span>
          <span className="wl-legend-item">
            <span className="wl-legend-swatch wl-heat-overloaded" aria-hidden="true" />
            <span>&gt;100% 单周撞期</span>
          </span>
        </div>
      </header>

      {members.length === 0 ? (
        <div className="wl-empty-block">当前筛选条件下暂无成员数据。</div>
      ) : (
        <div className="ws-scroll-x">
          <table className="wl-heatmap-table">
            <thead>
              <tr>
                <th scope="col" className="wl-hm-member-col">
                  成员
                </th>
                {weekColumns.map((bucket) => (
                  <th key={bucket.index} scope="col" className="wl-hm-week-col">
                    <div className="wl-hm-week-title">{bucket.label}</div>
                    <div className="wl-hm-week-sub">
                      ({formatShortWeekRange(bucket.clippedStart, bucket.clippedEnd)} · {bucket.workdaysInMonth}天)
                    </div>
                  </th>
                ))}
                <th scope="col" className="wl-hm-total-col">
                  本月合计 / 负载率
                </th>
              </tr>
            </thead>
            <tbody>
              {members.map((member) => {
                const memberKey = member.assigneeId ?? 'unassigned';
                const rowSelected = selectedMemberKey === memberKey && selectedWeekIdx === null;
                return (
                  <tr key={memberKey} className={rowSelected ? 'wl-hm-row-active' : undefined}>
                    <th scope="row" className="wl-hm-member-cell">
                      {member.capacityNote ? (
                        <Tooltip>
                          <TooltipTrigger
                            type="button"
                            className="wl-hm-member-btn"
                            onClick={() => onSelectMember(memberKey)}
                          >
                            <span className="wl-hm-member-name">{member.displayName}</span>
                            {member.assigneeId === null ? (
                              <span className="wl-mini-tag wl-mini-tag-muted">待指派</span>
                            ) : !member.active ? (
                              <span className="wl-mini-tag wl-mini-tag-muted">已退出</span>
                            ) : member.hasPersonalOverride ? (
                              <span className="wl-mini-tag wl-mini-tag-info">微调</span>
                            ) : null}
                          </TooltipTrigger>
                          <TooltipContent>个人微调：{member.capacityNote}</TooltipContent>
                        </Tooltip>
                      ) : (
                        <button type="button" className="wl-hm-member-btn" onClick={() => onSelectMember(memberKey)}>
                          <span className="wl-hm-member-name">{member.displayName}</span>
                          {member.assigneeId === null ? (
                            <span className="wl-mini-tag wl-mini-tag-muted">待指派</span>
                          ) : !member.active ? (
                            <span className="wl-mini-tag wl-mini-tag-muted">已退出</span>
                          ) : member.hasPersonalOverride ? (
                            <span className="wl-mini-tag wl-mini-tag-info">微调</span>
                          ) : null}
                        </button>
                      )}
                    </th>

                    {member.weeks.map((cell) => {
                      const isSelected = selectedMemberKey === memberKey && selectedWeekIdx === cell.weekIndex;
                      const toneClass =
                        cell.status === 'overloaded'
                          ? 'wl-heat-overloaded'
                          : cell.status === 'healthy'
                            ? 'wl-heat-healthy'
                            : cell.status === 'available'
                              ? cell.assignedDays === 0
                                ? 'wl-heat-zero'
                                : 'wl-heat-available'
                              : 'wl-heat-neutral';

                      const capText = cell.capacityDays !== null ? `${formatDaysValue(cell.capacityDays)} 天` : '—';
                      const rateText =
                        cell.loadRate !== null
                          ? `${Math.round(cell.loadRate * 100)}%`
                          : cell.status === 'overloaded'
                            ? '超标'
                            : '—';

                      return (
                        <td key={cell.weekIndex} className="wl-hm-cell-td">
                          <Tooltip>
                            <TooltipTrigger
                              type="button"
                              className={`wl-hm-cell ${toneClass}${isSelected ? ' wl-hm-cell-selected' : ''}`}
                              aria-pressed={isSelected}
                              onClick={() => onSelectCell(memberKey, cell.weekIndex)}
                            >
                              <span>{formatDaysValue(cell.assignedDays)}天</span>
                              {cell.status === 'overloaded' && <span className="wl-hm-spike-tag"> · 撞期</span>}
                            </TooltipTrigger>
                            <TooltipContent>
                              {member.displayName} {cell.label}：已排 {formatDaysValue(cell.assignedDays)} 天 / 容量{' '}
                              {capText}（{rateText}）
                            </TooltipContent>
                          </Tooltip>
                        </td>
                      );
                    })}

                    <td
                      className={`wl-hm-total-cell${member.status === 'overloaded' ? ' wl-hm-total-overloaded' : ''}`}
                    >
                      {member.capacityDays !== null ? (
                        <>
                          {formatDaysValue(member.assignedDays)}天 (
                          {member.loadRate !== null ? `${Math.round(member.loadRate * 100)}%` : '超标'})
                        </>
                      ) : (
                        <>{formatDaysValue(member.assignedDays)}天</>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
