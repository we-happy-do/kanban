import { getRequestLocale } from '@/app/locale';
import { WorkspaceFrame } from '@/app/workspace-frame';
import { Suspense } from 'react';
import { loadProjectWorkspaceMeta } from '@/server/projects/workspace-meta';
import { listProjectCards } from '@/server/projects/favorites';
import { translate, type Locale } from '@/shared/i18n';
import { DomainError, type Actor, type Id, type Scope } from '@/shared/contracts';
import { addIsoDays, isIsoDate } from '@/shared/my-task-dates';
import { loadItemDetailPayload } from '@/server/work-items/detail';
import { listMyWorkItems, type MyTasksCategory, type MyTasksOrder } from '@/server/work-items/my-tasks';
import type { HomeCreateState } from '@/ui/my-tasks/home-create';
import { MyTasksWorkbench, type MyTasksDisplayOrder } from '@/ui/my-tasks/my-tasks';
import { AppTopBar } from '@/ui/shell/app-topbar';
import { createItemInline } from '@/actions/project';
import { getPageWorkspaceAdmin, requirePageActor } from '@/actions/session';
import {
  changeMyTaskArchiveAction,
  getMyTaskDetailAction,
  saveMyTaskDetailAction,
  updateMyTaskStatusAction,
} from '@/actions/my-tasks';

type Query = {
  project?: string;
  category?: string;
  overdue?: string;
  due?: string;
  q?: string;
  order?: string;
  drawerProject?: string;
  item?: string;
  createProject?: string;
  createScope?: string;
};

type Props = {
  searchParams: Promise<Query>;
};

function parseCategory(raw?: string): MyTasksCategory {
  if (raw === 'unstarted' || raw === 'started' || raw === 'completed') return raw;
  return 'open';
}

function parseOrder(raw?: string): MyTasksDisplayOrder {
  if (raw === 'project' || raw === 'dueDate') return raw;
  return 'agenda';
}

function parseDueOn(raw?: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return isIsoDate(trimmed) ? trimmed : '';
}

async function loadHomeCreateState(
  actor: Extract<Actor, { kind: 'user' }>,
  createProjectId: Id | null,
  createScopeRaw: string | null,
  locale: Locale,
): Promise<HomeCreateState> {
  if (!createProjectId) return { status: 'closed' };
  try {
    const meta = await loadProjectWorkspaceMeta(actor, createProjectId, { includeItemTemplates: true });
    if (meta.project.archivedAt) {
      return { status: 'error', error: translate(locale, 'mt.page.err.projectArchived') };
    }

    const activeIterations = meta.iterations.filter((iter) => !iter.archivedAt);

    let scope: Scope;
    let scopeKey: string;
    if (!createScopeRaw || createScopeRaw === 'backlog') {
      scope = { kind: 'backlog' };
      scopeKey = 'backlog';
    } else if (activeIterations.some((iter) => iter.id === createScopeRaw)) {
      scope = { kind: 'iteration', iterationId: createScopeRaw };
      scopeKey = createScopeRaw;
    } else {
      return { status: 'error', error: translate(locale, 'mt.page.err.scopeInvalid') };
    }

    return {
      status: 'ready',
      target: {
        project: meta.project,
        scopeKey,
        activeIterations,
        statuses: meta.statuses,
        workflow: meta.workflow,
        members: meta.members,
        customFields: meta.customFields,
        itemTemplates: meta.itemTemplates,
        createAction: createItemInline.bind(null, createProjectId, scope),
      },
    };
  } catch (error) {
    if (
      error instanceof DomainError &&
      (error.code === 'not_found' ||
        error.code === 'forbidden' ||
        error.code === 'invalid' ||
        error.code === 'conflict')
    ) {
      return { status: 'error', error: translate(locale, 'mt.page.err.projectInaccessible') };
    }
    throw error;
  }
}

export default async function MyTasksPage({ searchParams }: Props) {
  const [actor, admin, locale, params] = await Promise.all([
    requirePageActor(),
    getPageWorkspaceAdmin(),
    getRequestLocale(),
    searchParams,
  ]);

  const requestedProjectId = typeof params.project === 'string' && params.project.trim() ? params.project.trim() : '';
  const category = parseCategory(params.category);
  const overdueOnly = params.overdue === '1';
  const dueOn = parseDueOn(params.due);
  const search = typeof params.q === 'string' ? params.q.slice(0, 240) : '';
  const order = parseOrder(params.order);
  const queryOrder: MyTasksOrder = order === 'project' ? 'project' : 'dueDate';
  const requestedDrawerProject =
    typeof params.drawerProject === 'string' && params.drawerProject.trim() ? params.drawerProject.trim() : null;
  const requestedItemId = typeof params.item === 'string' && params.item.trim() ? params.item.trim() : null;
  const requestedCreateProject =
    typeof params.createProject === 'string' && params.createProject.trim() ? params.createProject.trim() : null;
  const requestedCreateScope =
    typeof params.createScope === 'string' && params.createScope.trim() ? params.createScope.trim() : null;

  const [{ result, effectiveProjectId }, projectCards, drawerDetail, createState] = await Promise.all([
    listMyWorkItems(actor, {
      projectId: requestedProjectId || undefined,
      category,
      overdueOnly,
      dueOn: dueOn || undefined,
      search,
      order: queryOrder,
    })
      .then((data) => ({ result: data, effectiveProjectId: requestedProjectId }))
      .catch(async (error) => {
        if (requestedProjectId && error instanceof DomainError && error.code === 'not_found') {
          const fallback = await listMyWorkItems(actor, {
            category,
            overdueOnly,
            dueOn: dueOn || undefined,
            search,
            order: queryOrder,
          });
          return { result: fallback, effectiveProjectId: '' };
        }
        throw error;
      }),
    listProjectCards(actor),
    requestedDrawerProject && requestedItemId
      ? loadItemDetailPayload(actor, requestedDrawerProject, requestedItemId).catch((error) => {
          if (
            error instanceof DomainError &&
            (error.code === 'not_found' || error.code === 'forbidden' || error.code === 'invalid')
          ) {
            return null;
          }
          throw error;
        })
      : Promise.resolve(null),
    loadHomeCreateState(actor, requestedCreateProject, requestedCreateScope, locale),
  ]);

  const today = result.today;
  const dueSoonLimit = addIsoDays(today, 3);

  return (
    <WorkspaceFrame actor={actor} canAdmin={admin} visibleIds={projectCards.map((project) => project.id)}>
      <AppTopBar title={translate(locale, 'mt.pageTitle')} />
      <main className="app-container mt-container">
        <Suspense fallback={null}>
          <MyTasksWorkbench
            key={`${effectiveProjectId}|${category}|${overdueOnly}|${dueOn}|${search}|${order}`}
            result={result}
            projectCards={projectCards}
            filters={{
              projectId: effectiveProjectId,
              category,
              overdueOnly,
              dueOn,
              search,
              order,
            }}
            today={today}
            dueSoonLimit={dueSoonLimit}
            initialDrawerProjectId={requestedDrawerProject}
            initialItemId={requestedItemId}
            initialDetail={drawerDetail}
            createState={createState}
            updateStatusAction={updateMyTaskStatusAction}
            loadDetailAction={getMyTaskDetailAction}
            saveDetailAction={saveMyTaskDetailAction}
            archiveDetailAction={changeMyTaskArchiveAction}
          />
        </Suspense>
      </main>
    </WorkspaceFrame>
  );
}
