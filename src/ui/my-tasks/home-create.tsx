'use client';

import Link from 'next/link';
import { useId, type MouseEvent } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { ProjectCardSummary } from '@/server/projects/favorites';
import type { Id } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { CustomFieldDef, Iteration, Status } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { CreateItemDialog, type CreatedItemSummary } from '@/ui/workspace/create-item-dialog';

export type HomeCreateTarget = {
  project: ProjectRef;
  scopeKey: string;
  activeIterations: Iteration[];
  statuses: Status[];
  workflow: ProjectWorkflowConfig;
  members: ProjectMember[];
  customFields: CustomFieldDef[];
  itemTemplates: ProjectItemTemplatesMap;
  createAction: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
};

export type HomeCreateState =
  { status: 'closed' } | { status: 'error'; error: string } | { status: 'ready'; target: HomeCreateTarget };

export type HomeCreatedItem = CreatedItemSummary & {
  projectId: Id;
  projectCode: string;
};

type Props = {
  writableProjects: readonly ProjectCardSummary[];
  createState: HomeCreateState;
  lastCreated: HomeCreatedItem | null;
  isSwitching: boolean;
  onSelectTarget: (projectId: Id, scopeKey: string) => void;
  onClose: () => void;
  onCreatedItem: (item: HomeCreatedItem) => void;
  onDismissCreated: () => void;
  onGuardedNavigate: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
};

const fieldClass = 'flex min-w-0 flex-col gap-1.5 text-[13px] font-medium text-foreground';

/** Cross-project work-item creation host for /my-tasks driven by createProject and createScope query params. */
export function HomeCreate({
  writableProjects,
  createState,
  lastCreated,
  isSwitching,
  onSelectTarget,
  onClose,
  onCreatedItem,
  onDismissCreated,
  onGuardedNavigate,
}: Props) {
  const baseId = useId();

  return (
    <>
      {createState.status === 'error' && (
        <div role="alert" className="mt-alert">
          <span>{createState.error}</span>
          <button type="button" className="mt-alert-dismiss" aria-label="关闭创建提示" onClick={onClose}>
            ×
          </button>
        </div>
      )}

      {lastCreated && (
        <div
          role="status"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--ws-radius-md)] border border-[var(--ws-emerald-border)] bg-[var(--ws-emerald-bg)] px-3.5 py-2.5 text-[13px] text-[var(--ws-emerald-fg)]"
        >
          <span className="min-w-0 truncate font-medium">
            已创建 {lastCreated.projectCode}-{lastCreated.number} · {lastCreated.title}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href={`/projects/${lastCreated.projectId}/items/${lastCreated.id}`}
              data-detail-guarded="true"
              onClick={(event) =>
                onGuardedNavigate(event, `/projects/${lastCreated.projectId}/items/${lastCreated.id}`)
              }
              className="font-semibold text-primary no-underline hover:underline"
            >
              查看 {lastCreated.projectCode}-{lastCreated.number}
            </Link>
            <button type="button" className="mt-alert-dismiss" aria-label="关闭创建结果提示" onClick={onDismissCreated}>
              ×
            </button>
          </div>
        </div>
      )}

      {createState.status === 'ready' && (
        <CreateItemDialog
          key={createState.target.project.id}
          project={createState.target.project}
          statuses={createState.target.statuses}
          workflow={createState.target.workflow}
          members={createState.target.members}
          customFields={createState.target.customFields}
          itemTemplates={createState.target.itemTemplates}
          createAction={createState.target.createAction}
          externalOpen={true}
          hideTrigger={true}
          skipDefaultRefresh={true}
          onExternalOpenChange={(open) => {
            if (!open) onClose();
          }}
          onCreated={(item) =>
            onCreatedItem({
              ...item,
              projectId: createState.target.project.id,
              projectCode: createState.target.project.code,
            })
          }
          topContent={
            <div className="grid grid-cols-2 gap-3 rounded-[var(--ws-radius-md)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] p-3">
              <div className={fieldClass}>
                <label htmlFor={`${baseId}-project`}>目标项目</label>
                <Select
                  value={createState.target.project.id}
                  disabled={isSwitching}
                  onValueChange={(nextProjectId) => {
                    if (!nextProjectId || nextProjectId === createState.target.project.id) return;
                    onSelectTarget(nextProjectId, 'backlog');
                  }}
                >
                  <SelectTrigger id={`${baseId}-project`} aria-label="目标项目" className="h-9 w-full bg-card">
                    <span className="truncate">
                      {createState.target.project.code} · {createState.target.project.name}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {writableProjects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.code} · {project.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className={fieldClass}>
                <label htmlFor={`${baseId}-scope`}>目标范围</label>
                <Select
                  value={createState.target.scopeKey}
                  disabled={isSwitching}
                  onValueChange={(nextScope) => {
                    if (!nextScope || nextScope === createState.target.scopeKey) return;
                    onSelectTarget(createState.target.project.id, nextScope);
                  }}
                >
                  <SelectTrigger id={`${baseId}-scope`} aria-label="目标范围" className="h-9 w-full bg-card">
                    <span className="truncate">
                      {createState.target.scopeKey === 'backlog'
                        ? '待办池'
                        : (createState.target.activeIterations.find((iter) => iter.id === createState.target.scopeKey)
                            ?.name ?? '待办池')}
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="backlog">待办池</SelectItem>
                    {createState.target.activeIterations.map((iter) => (
                      <SelectItem key={iter.id} value={iter.id}>
                        {iter.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          }
        />
      )}
    </>
  );
}
