'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useId, useOptimistic, useState, useTransition } from 'react';
import type { Id } from '@/shared/contracts';
import type { WorkItemChecklistItem } from '@/server/work-items/comments';
import { useLocale } from '@/ui/i18n/locale-context';
import { SortableList, SortableRow } from '@/ui/workspace/sortable-list';
import { invalidateItemDetailCache } from './detail-prefetch';
import {
  addChecklistAction,
  deleteChecklistAction,
  reorderChecklistsAction,
  updateChecklistAction,
  type CollaborationResult,
} from '@/actions/collaboration';

type Props = {
  projectId: Id;
  itemId: Id;
  checklists: WorkItemChecklistItem[];
  readOnly: boolean;
};

export function ChecklistSection({ projectId, itemId, checklists, readOnly }: Props) {
  const { t } = useLocale();
  const headingId = useId();
  const [updated, setUpdated] = useState<{ previous: WorkItemChecklistItem[]; items: WorkItemChecklistItem[] }>();
  const [title, setTitle] = useState('');
  const [renaming, setRenaming] = useState<{ id: Id; title: string } | null>(null);
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();
  const savedItems = updated?.previous === checklists ? updated.items : checklists;
  const [items, setCompleted] = useOptimistic(
    savedItems,
    (current, { id, completed }: { id: Id; completed: boolean }) =>
      current.map((entry) => (entry.id === id ? { ...entry, completed } : entry)),
  );
  const completed = items.filter((entry) => entry.completed).length;

  function mutate(
    run: () => Promise<CollaborationResult<WorkItemChecklistItem[]>>,
    afterSave?: () => void,
    optimisticChange?: { id: Id; completed: boolean },
  ) {
    setError('');
    startTransition(async () => {
      if (optimisticChange) setCompleted(optimisticChange);
      try {
        const result = await run();
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setUpdated({ previous: checklists, items: result.data });
        invalidateItemDetailCache(projectId, itemId);
        afterSave?.();
      } catch {
        setError(t('dtl.checklist.updateFailed'));
      }
    });
  }

  return (
    <section
      className={
        items.length || readOnly
          ? 'app-card item-collaboration-card'
          : 'app-card item-collaboration-card flex flex-row items-center gap-2 [&>.app-card-body]:min-w-0 [&>.app-card-body]:flex-1 [&>.app-card-body]:p-0 [&>.app-card-header]:border-0 [&>.app-card-header]:p-0'
      }
      aria-labelledby={headingId}
    >
      <div className="app-card-header">
        <h2 id={headingId} className="app-card-title">
          {t('dtl.checklist.title', { done: completed, total: items.length })}
        </h2>
      </div>
      <div className="app-card-body item-collaboration-body">
        {items.length > 0 && (
          <progress
            className="item-checklist-progress"
            aria-label={t('dtl.checklist.progressAria')}
            aria-valuetext={t('dtl.checklist.progressText', { done: completed, total: items.length })}
            value={completed}
            max={items.length}
          />
        )}
        {error && (
          <p role="alert" className="ws-alert">
            {error}
          </p>
        )}
        {items.length > 0 &&
          (readOnly ? (
            <ul className="item-checklist-rows">
              {items.map((entry) => (
                <li key={entry.id} className="item-checklist-row" data-completed={entry.completed}>
                  <input type="checkbox" aria-label={entry.title} checked={entry.completed} disabled />
                  <span className="item-checklist-title">{entry.title}</span>
                </li>
              ))}
            </ul>
          ) : (
            <SortableList
              as="ul"
              className="item-checklist-rows"
              items={items}
              getId={(entry) => entry.id}
              disabled={pending}
              onReorder={(orderedIds) => mutate(() => reorderChecklistsAction(projectId, itemId, orderedIds))}
            >
              {(orderedItems) =>
                orderedItems.map((entry) => (
                  <SortableRow
                    key={entry.id}
                    id={entry.id}
                    handleLabel={t('dtl.checklist.dragHandle', { title: entry.title })}
                    disabled={pending || renaming?.id === entry.id}
                    className="item-checklist-row"
                    data-completed={entry.completed}
                  >
                    <input
                      type="checkbox"
                      aria-label={entry.title}
                      checked={entry.completed}
                      disabled={pending}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        mutate(
                          () => updateChecklistAction(projectId, itemId, entry.id, { completed: checked }),
                          undefined,
                          {
                            id: entry.id,
                            completed: checked,
                          },
                        );
                      }}
                    />
                    {renaming?.id === entry.id ? (
                      <form
                        className="item-collaboration-controls item-checklist-rename"
                        onSubmit={(event) => {
                          event.preventDefault();
                          mutate(
                            () => updateChecklistAction(projectId, itemId, entry.id, { title: renaming.title }),
                            () => setRenaming(null),
                          );
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== 'Escape') return;
                          event.preventDefault();
                          event.stopPropagation();
                          event.nativeEvent.stopImmediatePropagation();
                          setRenaming(null);
                        }}
                      >
                        <input
                          className="app-input"
                          aria-label={t('dtl.checklist.nameAria')}
                          autoFocus
                          required
                          maxLength={240}
                          value={renaming.title}
                          disabled={pending}
                          onChange={(event) => setRenaming({ id: entry.id, title: event.currentTarget.value })}
                        />
                        <button className="ws-btn" type="submit" disabled={pending || !renaming.title.trim()}>
                          {t('dtl.save')}
                        </button>
                        <button className="ws-btn" type="button" disabled={pending} onClick={() => setRenaming(null)}>
                          {t('dtl.cancel')}
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          className="item-checklist-title item-checklist-rename-button"
                          type="button"
                          disabled={pending}
                          title={t('dtl.checklist.rename')}
                          onClick={() => setRenaming({ id: entry.id, title: entry.title })}
                        >
                          {entry.title}
                        </button>
                        <div className="item-collaboration-controls">
                          <button
                            className="ws-btn"
                            type="button"
                            disabled={pending}
                            title={t('dtl.delete')}
                            onClick={() => mutate(() => deleteChecklistAction(projectId, itemId, entry.id))}
                          >
                            <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                            <span className="item-delete-label">{t('dtl.delete')}</span>
                          </button>
                        </div>
                      </>
                    )}
                  </SortableRow>
                ))
              }
            </SortableList>
          ))}
        {readOnly ? (
          items.length === 0 && <p className="item-collaboration-empty">{t('dtl.checklist.empty')}</p>
        ) : (
          <form
            className="item-collaboration-controls item-checklist-add"
            onSubmit={(event) => {
              event.preventDefault();
              mutate(
                () => addChecklistAction(projectId, itemId, title),
                () => setTitle(''),
              );
            }}
          >
            <input
              className="app-input"
              aria-label={t('dtl.checklist.newAria')}
              placeholder={t('dtl.checklist.placeholder')}
              required
              maxLength={240}
              value={title}
              disabled={pending}
              onChange={(event) => setTitle(event.currentTarget.value)}
            />
            <button
              className="ws-btn"
              type="submit"
              aria-label={t('dtl.checklist.addAria')}
              disabled={pending || !title.trim()}
            >
              <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
              {t('dtl.checklist.add')}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
