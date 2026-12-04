import Link from 'next/link';
import { notFound } from 'next/navigation';
import '@/ui/workspace/workspace.css';
import '@/ui/shell/app-shell.css';
import '@/ui/item-detail/item-detail.css';
import { DomainError } from '@/server/contracts';
import { getProject, listProjectMembers } from '@/server/projects/access';
import { getItem } from '@/server/work-items/commands';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import { ItemDetailEditor } from '@/ui/item-detail/item-detail-editor';
import { requirePageActor } from '../../../../login/session';
import { changeArchiveInlineAction, saveItemInlineAction } from '../../actions';

export default async function ItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string; itemId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const actor = await requirePageActor();
  const { projectId, itemId } = await params;
  const { error } = await searchParams;
  const [item, project, statuses, members, iterations] = await Promise.all([
    getItem(actor, projectId, itemId),
    getProject(actor, projectId),
    listStatuses(actor, projectId),
    listProjectMembers(actor, projectId),
    listIterations(actor, projectId),
  ]).catch((problem) => {
    if (problem instanceof DomainError && problem.code === 'not_found') notFound();
    throw problem;
  });

  const scopeValue = item.scope.kind === 'iteration' ? item.scope.iterationId : 'backlog';
  const currentIteration = scopeValue === 'backlog' ? undefined : iterations.find((i) => i.id === scopeValue);
  const scopeLabel = scopeValue === 'backlog' ? '待办池' : (currentIteration?.name ?? '迭代');
  const initialError = error
    ? error === 'conflict'
      ? '工作项已更改，请检查当前版本后重试。'
      : '无法保存，请检查字段或选择有效状态与负责人。'
    : null;

  return (
    <div className="ws-page">
      <header className="app-subbar">
        <div className="app-subbar-inner">
          <div className="app-subbar-left">
            <Link href={`/projects/${projectId}?scope=${scopeValue}`} className="app-subbar-back">
              ← 返回{scopeLabel}
            </Link>
            <span className="app-subbar-sep" aria-hidden="true">
              /
            </span>
            <span className="ws-project-code">{project.code}</span>
            <span className="item-subbar-project">{project.name}</span>
            <span className="app-subbar-sep" aria-hidden="true">
              /
            </span>
            <span className="item-subbar-key">
              {project.code}-{item.number}
            </span>
          </div>
          <div className="app-subbar-right">
            <span className="app-chip">版本 v{item.version}</span>
          </div>
        </div>
      </header>

      <main className="app-container-wide">
        <ItemDetailEditor
          key={item.id}
          mode="page"
          initialDetail={{ item, project, statuses, members, iterations }}
          initialError={initialError}
          saveAction={saveItemInlineAction.bind(null, projectId)}
          archiveAction={changeArchiveInlineAction.bind(null, projectId)}
        />
      </main>
    </div>
  );
}
