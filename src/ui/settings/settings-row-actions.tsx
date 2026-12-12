import { ConfirmActionButton } from '@/ui/settings/confirm-action-button';
import { PendingSubmitButton } from '@/ui/settings/pending-submit-button';
import { IterationRolloverButton } from '@/ui/workspace/iteration-rollover-dialog';

type ServerFormAction = (formData: FormData) => Promise<void>;

export function IterationRowActions({
  projectId,
  projectCode,
  iterationId,
  iterationName,
  archived,
  projectArchived,
  archiveAction,
  unarchiveAction,
}: {
  projectId: string;
  projectCode: string;
  iterationId: string;
  iterationName: string;
  archived: boolean;
  projectArchived: boolean;
  archiveAction: ServerFormAction;
  unarchiveAction: ServerFormAction;
}) {
  return (
    <div className="mgmt-actions">
      {!archived && (
        <IterationRolloverButton
          projectId={projectId}
          projectCode={projectCode}
          iterationId={iterationId}
          iterationName={iterationName}
        />
      )}
      {archived ? (
        <form action={unarchiveAction}>
          <PendingSubmitButton className="ws-btn" pendingLabel="恢复中...">
            取消归档迭代
          </PendingSubmitButton>
        </form>
      ) : (
        <ConfirmActionButton
          triggerLabel="归档迭代"
          disabled={projectArchived}
          title="确认归档迭代"
          description={`归档迭代「${iterationName}」后，成员将无法在该迭代中新建或编辑工作项；随时可取消归档。`}
          confirmLabel="确认归档"
          pendingLabel="归档中..."
          action={archiveAction}
        />
      )}
    </div>
  );
}

export function StatusRowActions({
  statusName,
  enabled,
  isFirst,
  isLast,
  isTypeFiltered,
  isTypeDefault,
  canSetDefault,
  projectArchived,
  upAction,
  downAction,
  disableAction,
  enableAction,
  defaultAction,
}: {
  statusName: string;
  enabled: boolean;
  isFirst: boolean;
  isLast: boolean;
  isTypeFiltered: boolean;
  isTypeDefault: boolean;
  canSetDefault: boolean;
  projectArchived: boolean;
  upAction: ServerFormAction;
  downAction: ServerFormAction;
  disableAction: ServerFormAction;
  enableAction: ServerFormAction;
  defaultAction: ServerFormAction;
}) {
  return (
    <div className="mgmt-actions">
      <form action={upAction}>
        <PendingSubmitButton
          className="ws-btn"
          pendingLabel="上移中..."
          disabled={isTypeFiltered || isFirst}
          title={isTypeFiltered ? '切换至全部状态以调整列顺序' : undefined}
        >
          上移
        </PendingSubmitButton>
      </form>
      <form action={downAction}>
        <PendingSubmitButton
          className="ws-btn"
          pendingLabel="下移中..."
          disabled={isTypeFiltered || isLast}
          title={isTypeFiltered ? '切换至全部状态以调整列顺序' : undefined}
        >
          下移
        </PendingSubmitButton>
      </form>
      {enabled ? (
        <ConfirmActionButton
          triggerLabel="停用状态"
          disabled={projectArchived || isTypeDefault}
          title="确认停用状态"
          description={`停用状态「${statusName}」后，工作项将无法再流转至该状态；如存在活跃工作项占用该状态，操作会被拦截。`}
          confirmLabel="确认停用"
          pendingLabel="停用中..."
          confirmVariant="danger"
          action={disableAction}
        />
      ) : (
        <form action={enableAction}>
          <PendingSubmitButton className="ws-btn" pendingLabel="启用中..." disabled={isTypeDefault}>
            启用状态
          </PendingSubmitButton>
        </form>
      )}
      {canSetDefault && (
        <form action={defaultAction}>
          <PendingSubmitButton className="ws-btn" pendingLabel="设置中...">
            设为默认
          </PendingSubmitButton>
        </form>
      )}
    </div>
  );
}

export function MemberRowActions({
  displayName,
  isAdmin,
  projectArchived,
  toggleRoleAction,
  removeAction,
}: {
  displayName: string;
  isAdmin: boolean;
  projectArchived: boolean;
  toggleRoleAction: ServerFormAction;
  removeAction: ServerFormAction;
}) {
  return (
    <div className="mgmt-actions">
      <form action={toggleRoleAction}>
        <PendingSubmitButton className="ws-btn" pendingLabel="更新中...">
          {isAdmin ? '改为普通成员' : '设为项目管理员'}
        </PendingSubmitButton>
      </form>
      <ConfirmActionButton
        triggerLabel="移出项目"
        triggerClassName="ws-btn app-btn-danger"
        disabled={projectArchived}
        title="确认移出项目"
        description={`将「${displayName}」移出该项目后，该成员将无法访问项目数据与工作项。`}
        confirmLabel="确认移出"
        pendingLabel="移出中..."
        confirmVariant="danger"
        action={removeAction}
      />
    </div>
  );
}
