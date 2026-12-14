import { getRequestLocale } from '@/app/locale';
import { WorkspaceFrame } from '@/app/workspace-frame';
import { Suspense } from 'react';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { getProject, listProjectMembers, requireProject, withProjectAccessScope } from '@/server/projects/access';
import { listProjectCards } from '@/server/projects/favorites';
import { listProjectItemTemplates } from '@/server/projects/item-templates';
import { translate, type Locale } from '@/shared/i18n';
import { DomainError, type Actor, type Id, type Scope } from '@/shared/contracts';
import { addIsoDays, isIsoDate } from '@/shared/my-task-dates';
import { listCustomFields } from '@/server/work-items/custom-fields';
import { loadItemDetailPayload } from '@/server/work-items/detail';
import { listMyWorkItems, type MyTasksCategory, type MyTasksOrder } from '@/server/work-items/my-tasks';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import { getProjectWorkflowConfig } from '@/server/work-items/workflows';
import type { HomeCreateState } from '@/ui/my-tasks/home-create';
import { MyTasksWorkbench, type MyTasksDisplayOrder } from '@/ui/my-tasks/my-tasks';
import { AppTopBar } from '@/ui/shell/app-topbar';
import { createItemInline } from '@/actions/project';
import { requirePageActor } from '@/actions/session';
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
  actor: Actor,
  createProjectId: Id | null,
  createScopeRaw: string | null,
  locale: Locale,
): Promise<HomeCreateState> {
  if (!createProjectId) return { status: 'closed' };
  try {
    return await withProjectAccessScope(async () => {
      await requireProject(actor, createProjectId, 'write');
      const project = await getProject(actor, createProjectId);
      if (project.archivedAt) {
        return { status: 'error', error: translate(locale, 'mt.page.err.projectArchived') };
      }

      const iterations = await listIterations(actor, createProjectId);
      const activeIterations = iterations.filter((iter) => !iter.archivedAt);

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

      const [statuses, members, customFields, workflow, itemTemplates] = await Promise.all([
        listStatuses(actor, createProjectId),
        listProjectMembers(actor, createProjectId),
        listCustomFields(actor, createProjectId),
        getProjectWorkflowConfig(actor, createProjectId),
        listProjectItemTemplates(actor, createProjectId),
      ]);

      return {
        status: 'ready',
        target: {
          project,
          scopeKey,
          activeIterations,
          statuses,
          workflow,
          members,
          customFields,
          itemTemplates,
          createAction: createItemInline.bind(null, createProjectId, scope),
        },
      };
    });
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
  const actor = await requirePageActor();
  const locale = await getRequestLocale();
  const params = await searchParams;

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

  const [{ result, effectiveProjectId }, projectCards, admin, drawerDetail, createState] = await Promise.all([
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
    canAdministerWorkspace(actor),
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
