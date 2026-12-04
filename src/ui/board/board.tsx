'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  DndContext,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { useId, useOptimistic, useState, useTransition, type ReactNode } from 'react';
import type { Id } from '@/server/contracts';
import type { ProjectRef } from '@/server/projects/access';
import { priorityLabels } from '../table/config';
import { canDrop, optimisticMove, type BoardCard, type BoardColumn, type BoardResult, type Cell } from './model';
import './board.css';

type ChangeStatus = (itemId: Id, version: number, statusId: Id) => Promise<{ ok: true } | { ok: false; error: string }>;
type Props = {
  board: BoardResult;
  project: ProjectRef;
  swimlanes: boolean;
  ignoredFilter: boolean;
  toggleHref: string;
  changeStatus: ChangeStatus;
  createButton?: ReactNode;
  firstHref?: string;
  nextHref?: string;
};
export function Board({
  board,
  project,
  swimlanes,
  ignoredFilter,
  toggleHref,
  changeStatus,
  createButton,
  firstHref,
  nextHref,
}: Props) {
  const router = useRouter();
  const id = useId();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [shown, optimistic] = useOptimistic(board, (base, { item, target }: { item: BoardCard; target: Cell }) =>
    optimisticMove(base, item, target),
  );
  const [pending, start] = useTransition();
  const [notice, setNotice] = useState<{ text: string; ok: boolean }>();
  function move(item: BoardCard, source: Cell, target: Cell) {
    if (pending || !canDrop(source, target)) return;
    start(async () => {
      optimistic({ item, target });
      try {
        const result = await changeStatus(item.id, item.version, target.statusId);
        if (!result.ok) {
          setNotice({ text: result.error, ok: false });
          return;
        }
        router.refresh();
        setNotice({ text: '状态已更新', ok: true });
      } catch {
        setNotice({ text: '状态未更新，已撤回移动。请刷新后再试。', ok: false });
      }
    });
  }
  function drop({ active, over }: DragEndEvent) {
    const card = active.data.current as { item: BoardCard; source: Cell } | undefined;
    const target = over?.data.current as Cell | undefined;
    if (card && target) move(card.item, card.source, target);
  }
  return (
    <section aria-label="工作项看板">
      <div className="board-toolbar" role="toolbar" aria-label="看板工具栏">
        <div className="board-toolbar-left">
          <Link href={toggleHref} className="ws-btn">
            {swimlanes ? '关闭负责人泳道' : '按负责人分泳道'}
          </Link>
          {firstHref && (
            <Link href={firstHref} className="ws-btn">
              返回首页
            </Link>
          )}
          {nextHref && (
            <Link href={nextHref} className="ws-btn" prefetch={false}>
              下一页
            </Link>
          )}
          {(firstHref || nextHref) && <span className="board-toolbar-note">列计数仅含当前页</span>}
          {ignoredFilter && <span className="board-toolbar-note">表格的状态筛选不作用于看板</span>}
        </div>
        {createButton && <div className="board-toolbar-right">{createButton}</div>}
      </div>
      {notice && <p role={notice.ok ? 'status' : 'alert'}>{notice.text}</p>}
      <DndContext id={id} sensors={sensors} collisionDetection={pointerWithin} onDragEnd={drop}>
        {shown.lanes.map((lane) => {
          const options = lane.columns.map((column) => column.status);
          return (
            <section key={lane.id} aria-label={lane.label} className="board-lane">
              {swimlanes && <h3>{lane.label}</h3>}
              <div className="board-columns">
                {lane.columns.map((column) => (
                  <Column key={column.status.id} laneId={lane.id} column={column}>
                    {column.items.map((item) => (
                      <Card
                        key={`${item.id}:${item.version}`}
                        item={item}
                        project={project}
                        source={{ statusId: column.status.id, laneId: lane.id }}
                        options={options}
                        busy={pending}
                        move={move}
                      />
                    ))}
                  </Column>
                ))}
              </div>
            </section>
          );
        })}
      </DndContext>
    </section>
  );
}

function Column({ laneId, column, children }: { laneId: string; column: BoardColumn; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `${laneId}:${column.status.id}`,
    data: { laneId, statusId: column.status.id },
  });
  return (
    <section aria-label={column.status.name} className="board-column" data-over={isOver} ref={setNodeRef}>
      <h4>
        {column.status.name}（{column.items.length}）
      </h4>
      {children}
    </section>
  );
}
function Card({
  item,
  project,
  source,
  options,
  busy,
  move,
}: {
  item: BoardCard;
  project: ProjectRef;
  source: Cell;
  options: BoardColumn['status'][];
  busy: boolean;
  move: (item: BoardCard, source: Cell, target: Cell) => void;
}) {
  const { attributes, listeners, setNodeRef, transform } = useDraggable({
    id: item.id,
    data: { item, source },
    disabled: busy,
  });
  const short = `${project.code}-${item.number}`;
  return (
    <article
      className="board-card"
      ref={setNodeRef}
      style={
        transform
          ? { transform: `translate3d(${transform.x}px,${transform.y}px,0)`, position: 'relative', zIndex: 3 }
          : undefined
      }
    >
      <button
        type="button"
        className="board-drag"
        data-testid={`drag-${item.id}`}
        {...attributes}
        {...listeners}
        aria-label={`拖动 ${short}`}
        disabled={busy}
      >
        ⠿
      </button>{' '}
      <Link href={`/projects/${project.id}/items/${item.id}`}>
        {short} · {item.title}
      </Link>
      <p>
        {item.assigneeName ?? '未分配'} · {priorityLabels[item.priority]}
        {item.dueDate && ` · ${item.dueDate}`}
      </p>
      <label>
        流转状态{' '}
        <select
          aria-label={`流转状态 ${short}`}
          value={source.statusId}
          disabled={busy}
          onChange={(e) => move(item, source, { ...source, statusId: e.target.value })}
        >
          {options.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    </article>
  );
}
