'use server';

import { revalidatePath } from 'next/cache';
import { DomainError, type Id } from '@/shared/contracts';
import { deleteView, rememberScope, saveView, urlScope, type SavedView } from '@/server/views/preferences';
import type { ViewConfig } from '@/server/views/queries';
import { resolveScopeRedirect, type WorkspaceTab } from '@/shared/workspace-model';
import type { TimelineGroupBy, TimelineScale } from '@/shared/timeline-model';
import { withProtectedForm } from './session';

type Location = {
  scope: string;
  q?: string;
  qf?: string;
  archived?: boolean;
  view?: string;
  override?: ViewConfig;
  tab?: WorkspaceTab;
  swimlanes?: boolean;
  scale?: TimelineScale;
  group?: TimelineGroupBy;
  type?: string;
  period?: string;
  unit?: string;
  from?: string;
  to?: string;
};
const text = (form: FormData, key: string) => String(form.get(key) ?? '');
function location(projectId: Id, at: Location, error?: string) {
  const tab = at.tab ?? 'table';
  if (tab === 'stats' || tab === 'changes') {
    const base = resolveScopeRedirect(tab, projectId, at.scope, at);
    if (!error) return base;
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}error=${encodeURIComponent(error)}`;
  }
  const query = new URLSearchParams({ scope: at.scope });
  if (at.q) query.set('q', at.q);
  if (at.qf) query.set('qf', at.qf);
  if (at.view) query.set('view', at.view);
  if (at.archived) query.set('archived', '1');
  if (tab === 'board') query.set('tab', 'board');
  if (tab === 'timeline') {
    query.set('tab', 'timeline');
    if (at.scale) query.set('scale', at.scale);
    if (at.group) query.set('group', at.group);
  }
  if (tab !== 'timeline' && at.swimlanes) query.set('lanes', '1');
  if (at.override) query.set('config', JSON.stringify(at.override));
  if (error) query.set('error', error);
  return `/projects/${projectId}?${query}`;
}

export async function setScopeAction(projectId: Id, at: Location, form: FormData) {
  const value = text(form, 'scope');
  await withProtectedForm(
    async (actor) => {
      const scope = urlScope(value);
      if (!scope) throw new DomainError('not_found');
      await rememberScope(actor, projectId, scope);
      revalidatePath(`/projects/${projectId}`, 'layout');
      return resolveScopeRedirect(at.tab ?? 'table', projectId, value, at);
    },
    {
      fallbackPath: location(projectId, at),
      notFoundOnMissing: true,
      errorPath: (code) => location(projectId, at, code),
    },
  );
}

export async function changeSavedView(
  projectId: Id,
  at: Location,
  config: ViewConfig,
  selected: SavedView | undefined,
  operation: 'create' | 'update' | 'delete',
  form: FormData,
) {
  await withProtectedForm(
    async (actor) => {
      let view = selected?.id;
      if (operation === 'delete' && view) await deleteView(actor, projectId, view);
      else if (operation === 'update' && selected)
        view = (
          await saveView(actor, projectId, { id: selected.id, kind: selected.kind, name: text(form, 'name'), config })
        ).id;
      else if (operation === 'create')
        view = (
          await saveView(actor, projectId, {
            kind: text(form, 'kind') as SavedView['kind'],
            name: text(form, 'name'),
            config,
          })
        ).id;
      else throw new DomainError('invalid');
      revalidatePath(`/projects/${projectId}`, 'layout');
      return location(projectId, { ...at, view, override: undefined });
    },
    {
      fallbackPath: location(projectId, at),
      errorPath: (code) => location(projectId, at, code),
    },
  );
}
