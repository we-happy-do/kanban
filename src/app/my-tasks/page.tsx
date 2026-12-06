import Link from 'next/link';
import { Suspense } from 'react';
import '@/ui/workspace/workspace.css';
import '@/ui/shell/app-shell.css';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { DomainError } from '@/server/contracts';
import { loadItemDetailPayload } from '@/server/work-items/detail';
import { listMyWorkItems, type MyTasksCategory, type MyTasksOrder } from '@/server/work-items/my-tasks';
import { MyTasksWorkbench } from '@/ui/my-tasks/my-tasks';
import { AppTopBar } from '@/ui/shell/app-topbar';
import { signOut } from '../auth-actions';
import { requirePageActor } from '../login/session';
import {
  changeMyTaskArchiveAction,
  getMyTaskDetailAction,
  saveMyTaskDetailAction,
  updateMyTaskStatusAction,
} from './actions';

type Query = {
  project?: string;
  category?: string;
  overdue?: string;
  q?: string;
  order?: string;
  drawerProject?: string;
  item?: string;
};

type Props = {
  searchParams: Promise<Query>;
};

function parseCategory(raw?: string): MyTasksCategory {
  if (raw === 'unstarted' || raw === 'started' || raw === 'completed') return raw;
  return 'open';
}

function parseOrder(raw?: string): MyTasksOrder {
  return raw === 'dueDate' ? 'dueDate' : 'project';
}

export default async function MyTasksPage({ searchParams }: Props) {
  const actor = await requirePageActor();
  const params = await searchParams;

  const requestedProjectId = typeof params.project === 'string' && params.project.trim() ? params.project.trim() : '';
  const category = parseCategory(params.category);
  const overdueOnly = params.overdue === '1';
  const search = typeof params.q === 'string' ? params.q.slice(0, 240) : '';
  const order = parseOrder(params.order);
  const requestedDrawerProject =
    typeof params.drawerProject === 'string' && params.drawerProject.trim() ? params.drawerProject.trim() : null;
  const requestedItemId = typeof params.item === 'string' && params.item.trim() ? params.item.trim() : null;

  const [{ result, effectiveProjectId }, admin, drawerDetail] = await Promise.all([
    listMyWorkItems(actor, {
      projectId: requestedProjectId || undefined,
      category,
      overdueOnly,
      search,
      order,
    })
      .then((data) => ({ result: data, effectiveProjectId: requestedProjectId }))
      .catch(async (error) => {
        if (requestedProjectId && error instanceof DomainError && error.code === 'not_found') {
          const fallback = await listMyWorkItems(actor, { category, overdueOnly, search, order });
          return { result: fallback, effectiveProjectId: '' };
        }
        throw error;
      }),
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
  ]);

  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const dueSoonLimit = new Date(now.getTime() + 3 * 86_400_000).toISOString().slice(0, 10);

  return (
    <div className="ws-page">
      <AppTopBar
        title="团队项目管理"
        actions={
          <>
            <Link href="/my-tasks" className="ws-btn ws-btn-primary" aria-current="page">
              我的工作台
            </Link>
            <Link href="/projects" className="ws-btn">
              我的项目
            </Link>
            <Link href="/workload" className="ws-btn">
              团队人力
            </Link>
            {admin && (
              <Link href="/admin" className="ws-btn">
                工作区管理
              </Link>
            )}
            <form action={signOut}>
              <button type="submit" className="ws-btn">
                退出登录
              </button>
            </form>
          </>
        }
      />
      <main className="app-container">
        <Suspense fallback={null}>
          <MyTasksWorkbench
            key={`${effectiveProjectId}|${category}|${overdueOnly}|${search}|${order}`}
            result={result}
            filters={{
              projectId: effectiveProjectId,
              category,
              overdueOnly,
              search,
              order,
            }}
            today={today}
            dueSoonLimit={dueSoonLimit}
            initialDrawerProjectId={requestedDrawerProject}
            initialItemId={requestedItemId}
            initialDetail={drawerDetail}
            updateStatusAction={updateMyTaskStatusAction}
            loadDetailAction={getMyTaskDetailAction}
            saveDetailAction={saveMyTaskDetailAction}
            archiveDetailAction={changeMyTaskArchiveAction}
          />
        </Suspense>
      </main>
    </div>
  );
}
