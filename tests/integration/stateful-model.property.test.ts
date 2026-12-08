import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  DomainError,
  type Actor,
  type ErrorCode,
  type Id,
  type ItemType,
  type Priority,
  type Scope,
  type StatusCategory,
} from '@/shared/contracts';
import { sameScope, type Status, type WorkItemEditPatch } from '@/shared/work-item-types';
import { bootstrapAdmin, createAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, login } from '@/server/accounts/auth';
import { db } from '@/server/db';
import { createProject } from '@/server/projects/access';
import { deleteProject, setProjectArchived } from '@/server/projects/lifecycle';
import { archiveItem, createItem, editItem, restoreItem } from '@/server/work-items/commands';
import { rolloverIteration } from '@/server/work-items/rollover';
import { listStatuses, saveIteration } from '@/server/work-items/settings';
import { assertDatabaseInvariants } from '../support/db-invariants';
import { withTestDatabase } from '../support/setup-db';

const TEST_PASSWORD = 'Stateful model test 2026!';
const PROJECT_CODE = 'FUZZ';

type UserActor = Extract<Actor, { kind: 'user' }>;

type ModelItem = {
  version: number;
  scope: Scope;
  statusId: Id;
  parentId: Id | null;
  archived: boolean;
  type: ItemType;
  assigneeId: Id | null;
  priority: Priority;
  startDate: string | null;
  dueDate: string | null;
};

type Model = {
  archived: boolean;
  members: Map<Id, 'admin' | 'member'>;
  iterations: Id[];
  archivedIterations: Set<Id>;
  statuses: Status[];
  items: Map<Id, ModelItem>;
  itemSeq: number;
  iterationSeq: number;
};

type SandboxAccounts = {
  workspaceAdmin: UserActor;
  actorsById: ReadonlyMap<Id, UserActor>;
  allUserIds: readonly Id[];
  initialMemberId: Id;
};

type Real = {
  projectId: Id;
  workspaceAdmin: UserActor;
  actorsById: ReadonlyMap<Id, UserActor>;
  allUserIds: readonly Id[];
};

function parseFuzzRuns(): number {
  const raw = process.env.FUZZ_RUNS;
  if (!raw) return 12;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`FUZZ_RUNS 必须为正整数，实际收到：${raw}`);
  }
  return parsed;
}

function parseFuzzSeed(): number {
  const raw = process.env.FUZZ_SEED;
  if (!raw) return Date.now() & 0x7fffffff;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) {
    throw new Error(`FUZZ_SEED 必须为整数，实际收到：${raw}`);
  }
  return parsed;
}

function isoDayFromOffset(dayOffset: number): string {
  const ms = Date.UTC(2026, 0, 1 + dayOffset);
  return new Date(ms).toISOString().slice(0, 10);
}

function pickFrom<T>(items: readonly T[], index: number): T {
  if (items.length === 0) {
    throw new Error('内部错误：尝试从空集合中选取元素');
  }
  return items[index % items.length];
}

function pickWriteActor(model: Readonly<Model>, real: Real, seed: number): UserActor {
  const userId = pickFrom([...model.members.keys()], seed);
  const actor = real.actorsById.get(userId);
  if (!actor) throw new Error(`内部错误：未找到成员 ${userId} 的会话身份`);
  return actor;
}

function pickAdminActor(model: Readonly<Model>, real: Real, seed: number): UserActor {
  const adminIds = [...model.members.entries()].filter(([, role]) => role === 'admin').map(([id]) => id);
  const userId = pickFrom(adminIds, seed);
  const actor = real.actorsById.get(userId);
  if (!actor) throw new Error(`内部错误：未找到管理员 ${userId} 的会话身份`);
  return actor;
}

function applicableEnabledStatuses(model: Readonly<Model>, type: ItemType): Status[] {
  return model.statuses.filter((status) => status.enabled && status.applicableTypes.includes(type));
}

function defaultStatusId(model: Readonly<Model>): Id {
  const status = model.statuses.find((entry) => entry.isDefault);
  if (!status) throw new Error('内部错误：模型缺少默认未开始状态');
  return status.id;
}

function statusCategoryOf(model: Readonly<Model>, statusId: Id): StatusCategory {
  const status = model.statuses.find((entry) => entry.id === statusId);
  if (!status) throw new Error(`内部错误：未知状态 ${statusId}`);
  return status.category;
}

function requireModelItem(model: Readonly<Model>, itemId: Id): ModelItem {
  const item = model.items.get(itemId);
  if (!item) throw new Error(`内部错误：模型中不存在工作项 ${itemId}`);
  return item;
}

function activeIterations(model: Readonly<Model>): Id[] {
  return model.iterations.filter((id) => !model.archivedIterations.has(id));
}

async function expectDomainError(run: () => Promise<unknown>, expectedCode: ErrorCode, context: string): Promise<void> {
  try {
    await run();
  } catch (error) {
    expect(error, `${context} 应抛出 DomainError('${expectedCode}')`).toBeInstanceOf(DomainError);
    if (error instanceof DomainError) {
      expect(error.code, `${context} 应返回错误码 ${expectedCode}，实际为 ${error.code}（${error.message}）`).toBe(
        expectedCode,
      );
    }
    return;
  }
  throw new Error(`${context} 预期抛出 DomainError('${expectedCode}')，但实际成功返回`);
}

class CreateItemCmd implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly actorSeed: number,
    readonly itemType: ItemType,
    readonly priority: Priority,
    readonly scopeKind: 'backlog' | 'active_iteration' | 'any_iteration',
    readonly iterationSeed: number,
    readonly statusSeed: number | null,
    readonly assigneeSeed: number | null,
    readonly dateSpec: { startDate: string | null; dueDate: string | null; estimateDays: number | null },
  ) {}

  check(): boolean {
    return true;
  }

  async run(model: Model, real: Real): Promise<void> {
    const actor = pickWriteActor(model, real, this.actorSeed);
    const active = activeIterations(model);
    let scope: Scope;
    if (this.scopeKind === 'backlog' || model.iterations.length === 0) {
      scope = { kind: 'backlog' };
    } else if (this.scopeKind === 'active_iteration') {
      scope =
        active.length > 0
          ? { kind: 'iteration', iterationId: pickFrom(active, this.iterationSeed) }
          : { kind: 'backlog' };
    } else {
      scope = { kind: 'iteration', iterationId: pickFrom(model.iterations, this.iterationSeed) };
    }

    const candidates = applicableEnabledStatuses(model, this.itemType);
    const requestedStatusId = this.statusSeed === null ? undefined : pickFrom(candidates, this.statusSeed).id;
    const expectedStatusId = requestedStatusId ?? defaultStatusId(model);
    const assigneeId = this.assigneeSeed === null ? null : pickFrom([...model.members.keys()], this.assigneeSeed);
    const title = `模糊项-${++model.itemSeq}`;

    const iterationArchived = scope.kind === 'iteration' && model.archivedIterations.has(scope.iterationId);
    if (model.archived || iterationArchived) {
      await expectDomainError(
        () =>
          createItem(actor, real.projectId, {
            title,
            type: this.itemType,
            priority: this.priority,
            scope,
            statusId: requestedStatusId,
            assigneeId,
            startDate: this.dateSpec.startDate,
            dueDate: this.dateSpec.dueDate,
            estimateDays: this.dateSpec.estimateDays,
          }),
        'conflict',
        'CreateItemCmd（归档项目或归档迭代拒写）',
      );
      return;
    }

    const created = await createItem(actor, real.projectId, {
      title,
      type: this.itemType,
      priority: this.priority,
      scope,
      statusId: requestedStatusId,
      assigneeId,
      startDate: this.dateSpec.startDate,
      dueDate: this.dateSpec.dueDate,
      estimateDays: this.dateSpec.estimateDays,
    });

    expect(created.version).toBe(1);
    expect(created.archivedAt).toBeNull();
    expect(created.parentId).toBeNull();
    expect(created.type).toBe(this.itemType);
    expect(created.statusId).toBe(expectedStatusId);
    expect(created.assigneeId).toBe(assigneeId);
    expect(created.priority).toBe(this.priority);
    expect(created.startDate).toBe(this.dateSpec.startDate);
    expect(created.dueDate).toBe(this.dateSpec.dueDate);
    expect(sameScope(created.scope, scope)).toBe(true);

    model.items.set(created.id, {
      version: 1,
      scope: created.scope,
      statusId: created.statusId,
      parentId: null,
      archived: false,
      type: created.type,
      assigneeId: created.assigneeId,
      priority: created.priority,
      startDate: created.startDate,
      dueDate: created.dueDate,
    });
  }

  toString(): string {
    return `CreateItem(type=${this.itemType}, scope=${this.scopeKind})`;
  }
}

class EditItemCmd implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly actorSeed: number,
    readonly itemSeed: number,
    readonly useStaleVersion: boolean,
    readonly statusSeed: number | null,
    readonly priority: Priority | null,
    readonly assigneeMode: 'keep' | 'clear' | 'member',
    readonly assigneeSeed: number,
    readonly dateMode: 'keep' | 'clear' | 'valid' | 'invalid',
    readonly validDates: { startDate: string; dueDate: string },
    readonly invalidDates: { startDate: string; dueDate: string },
  ) {}

  check(model: Readonly<Model>): boolean {
    return model.items.size > 0;
  }

  async run(model: Model, real: Real): Promise<void> {
    const itemId = pickFrom([...model.items.keys()], this.itemSeed);
    const item = requireModelItem(model, itemId);
    const actor = pickWriteActor(model, real, this.actorSeed);

    // 生产层 versionSchema 要求 >= 1；version > 1 时使用 version - 1，version === 1 时使用 version + 1 验证乐观锁冲突
    const passedVersion = this.useStaleVersion
      ? item.version > 1
        ? item.version - 1
        : item.version + 1
      : item.version;

    const patch: WorkItemEditPatch = {};
    let nextStatusId = item.statusId;
    if (this.statusSeed !== null) {
      nextStatusId = pickFrom(applicableEnabledStatuses(model, item.type), this.statusSeed).id;
      patch.statusId = nextStatusId;
    }

    let nextPriority = item.priority;
    if (this.priority !== null) {
      nextPriority = this.priority;
      patch.priority = nextPriority;
    }

    let nextAssigneeId = item.assigneeId;
    if (this.assigneeMode === 'clear') {
      nextAssigneeId = null;
      patch.assigneeId = null;
    } else if (this.assigneeMode === 'member') {
      nextAssigneeId = pickFrom([...model.members.keys()], this.assigneeSeed);
      patch.assigneeId = nextAssigneeId;
    }

    let nextStartDate = item.startDate;
    let nextDueDate = item.dueDate;
    if (this.dateMode === 'clear') {
      nextStartDate = null;
      nextDueDate = null;
      patch.startDate = null;
      patch.dueDate = null;
    } else if (this.dateMode === 'valid') {
      nextStartDate = this.validDates.startDate;
      nextDueDate = this.validDates.dueDate;
      patch.startDate = nextStartDate;
      patch.dueDate = nextDueDate;
    } else if (this.dateMode === 'invalid') {
      nextStartDate = this.invalidDates.startDate;
      nextDueDate = this.invalidDates.dueDate;
      patch.startDate = nextStartDate;
      patch.dueDate = nextDueDate;
    }

    if (model.archived || item.archived || this.useStaleVersion) {
      await expectDomainError(
        () => editItem(actor, real.projectId, itemId, passedVersion, patch),
        'conflict',
        'EditItemCmd（归档或乐观锁版本冲突）',
      );
      return;
    }

    if (nextStartDate !== null && nextDueDate !== null && nextStartDate > nextDueDate) {
      await expectDomainError(
        () => editItem(actor, real.projectId, itemId, passedVersion, patch),
        'invalid',
        'EditItemCmd（开始日期晚于截止日期）',
      );
      return;
    }

    const changed =
      nextStatusId !== item.statusId ||
      nextPriority !== item.priority ||
      nextAssigneeId !== item.assigneeId ||
      nextStartDate !== item.startDate ||
      nextDueDate !== item.dueDate;
    const expectedVersion = changed ? item.version + 1 : item.version;

    const updated = await editItem(actor, real.projectId, itemId, passedVersion, patch);
    expect(updated.version).toBe(expectedVersion);
    expect(updated.statusId).toBe(nextStatusId);
    expect(updated.priority).toBe(nextPriority);
    expect(updated.assigneeId).toBe(nextAssigneeId);
    expect(updated.startDate).toBe(nextStartDate);
    expect(updated.dueDate).toBe(nextDueDate);

    item.version = expectedVersion;
    item.statusId = nextStatusId;
    item.priority = nextPriority;
    item.assigneeId = nextAssigneeId;
    item.startDate = nextStartDate;
    item.dueDate = nextDueDate;
  }

  toString(): string {
    return `EditItem(idx=${this.itemSeed}, stale=${this.useStaleVersion}, dates=${this.dateMode})`;
  }
}

class LinkUnlinkParentCmd implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly actorSeed: number,
    readonly childSeed: number,
    readonly mode: 'link' | 'unlink',
    readonly parentSeed: number,
  ) {}

  check(model: Readonly<Model>): boolean {
    return model.items.size > 0;
  }

  async run(model: Model, real: Real): Promise<void> {
    const keys = [...model.items.keys()];
    const childId = pickFrom(keys, this.childSeed);
    const child = requireModelItem(model, childId);
    const actor = pickWriteActor(model, real, this.actorSeed);
    const targetParentId = this.mode === 'unlink' ? null : pickFrom(keys, this.parentSeed);

    if (model.archived || child.archived) {
      await expectDomainError(
        () => editItem(actor, real.projectId, childId, child.version, { parentId: targetParentId }),
        'conflict',
        'LinkUnlinkParentCmd（归档项目或归档工作项）',
      );
      return;
    }

    if (targetParentId === child.parentId) {
      const updated = await editItem(actor, real.projectId, childId, child.version, { parentId: targetParentId });
      expect(updated.parentId).toBe(child.parentId);
      expect(updated.version).toBe(child.version);
      return;
    }

    if (targetParentId === null) {
      const updated = await editItem(actor, real.projectId, childId, child.version, { parentId: null });
      expect(updated.parentId).toBeNull();
      expect(updated.version).toBe(child.version + 1);
      child.parentId = null;
      child.version += 1;
      return;
    }

    const targetParent = requireModelItem(model, targetParentId);
    const childHasChildren = [...model.items.values()].some((other) => other.parentId === childId);
    const violatesTwoLevelHierarchy =
      targetParentId === childId || targetParent.parentId !== null || targetParent.archived || childHasChildren;

    if (violatesTwoLevelHierarchy) {
      await expectDomainError(
        () => editItem(actor, real.projectId, childId, child.version, { parentId: targetParentId }),
        'conflict',
        'LinkUnlinkParentCmd（自环、三层嵌套或已归档父项拦截）',
      );
      return;
    }

    const updated = await editItem(actor, real.projectId, childId, child.version, { parentId: targetParentId });
    expect(updated.parentId).toBe(targetParentId);
    expect(updated.version).toBe(child.version + 1);
    child.parentId = targetParentId;
    child.version += 1;
  }

  toString(): string {
    return `LinkUnlinkParent(mode=${this.mode}, child=${this.childSeed}, parent=${this.parentSeed})`;
  }
}

class ArchiveRestoreItemCmd implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly actorSeed: number,
    readonly itemSeed: number,
    readonly forceMismatch: boolean,
    readonly replacementStatusSeed: number | null,
  ) {}

  check(model: Readonly<Model>): boolean {
    return model.items.size > 0;
  }

  async run(model: Model, real: Real): Promise<void> {
    const itemId = pickFrom([...model.items.keys()], this.itemSeed);
    const item = requireModelItem(model, itemId);
    const actor = pickWriteActor(model, real, this.actorSeed);
    const action: 'archive' | 'restore' = this.forceMismatch
      ? item.archived
        ? 'archive'
        : 'restore'
      : item.archived
        ? 'restore'
        : 'archive';

    if (action === 'archive') {
      if (model.archived || item.archived) {
        await expectDomainError(
          () => archiveItem(actor, real.projectId, itemId, item.version),
          'conflict',
          'ArchiveRestoreItemCmd（归档工作项冲突）',
        );
        return;
      }

      const archived = await archiveItem(actor, real.projectId, itemId, item.version);
      expect(archived.archivedAt).not.toBeNull();
      expect(archived.version).toBe(item.version + 1);
      item.archived = true;
      item.version += 1;
      return;
    }

    const candidates = applicableEnabledStatuses(model, item.type);
    const replacementStatusId =
      this.replacementStatusSeed === null ? undefined : pickFrom(candidates, this.replacementStatusSeed).id;
    const expectedStatusId = replacementStatusId ?? item.statusId;

    if (model.archived || !item.archived) {
      await expectDomainError(
        () => restoreItem(actor, real.projectId, itemId, item.version, replacementStatusId),
        'conflict',
        'ArchiveRestoreItemCmd（恢复工作项冲突）',
      );
      return;
    }

    const restored = await restoreItem(actor, real.projectId, itemId, item.version, replacementStatusId);
    expect(restored.archivedAt).toBeNull();
    expect(restored.statusId).toBe(expectedStatusId);
    expect(restored.version).toBe(item.version + 1);
    item.archived = false;
    item.statusId = expectedStatusId;
    item.version += 1;
  }

  toString(): string {
    return `ArchiveRestoreItem(idx=${this.itemSeed}, mismatch=${this.forceMismatch})`;
  }
}

class CreateIterationCmd implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly actorSeed: number,
    readonly startsOn: string,
    readonly endsOn: string,
  ) {}

  check(): boolean {
    return true;
  }

  async run(model: Model, real: Real): Promise<void> {
    const actor = pickAdminActor(model, real, this.actorSeed);
    const name = `迭代 M-${++model.iterationSeq}`;

    if (model.archived) {
      await expectDomainError(
        () => saveIteration(actor, real.projectId, { name, startsOn: this.startsOn, endsOn: this.endsOn }),
        'conflict',
        'CreateIterationCmd（归档项目新建迭代）',
      );
      return;
    }

    const created = await saveIteration(actor, real.projectId, {
      name,
      startsOn: this.startsOn,
      endsOn: this.endsOn,
    });
    expect(created.archivedAt).toBeNull();
    expect(created.startsOn).toBe(this.startsOn);
    expect(created.endsOn).toBe(this.endsOn);
    model.iterations.push(created.id);
  }

  toString(): string {
    return `CreateIteration(${this.startsOn}..${this.endsOn})`;
  }
}

class RolloverIterationCmd implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly actorSeed: number,
    readonly sourceSeed: number,
    readonly targetSeed: number,
    readonly archiveSource: boolean,
  ) {}

  check(model: Readonly<Model>): boolean {
    return activeIterations(model).length >= 2;
  }

  async run(model: Model, real: Real): Promise<void> {
    const actor = pickAdminActor(model, real, this.actorSeed);
    const active = activeIterations(model);

    const populatedSources = active.filter((iterId) =>
      [...model.items.values()].some(
        (item) =>
          !item.archived &&
          item.scope.kind === 'iteration' &&
          item.scope.iterationId === iterId &&
          statusCategoryOf(model, item.statusId) !== 'completed',
      ),
    );
    const sourceId = pickFrom(populatedSources.length > 0 ? populatedSources : active, this.sourceSeed);
    const targetId = pickFrom(
      active.filter((id) => id !== sourceId),
      this.targetSeed,
    );

    const selected = [...model.items.entries()]
      .filter(
        ([, item]) =>
          !item.archived &&
          item.scope.kind === 'iteration' &&
          item.scope.iterationId === sourceId &&
          statusCategoryOf(model, item.statusId) !== 'completed',
      )
      .map(([id, item]) => ({ id, version: item.version }));

    const effectiveArchiveSource = selected.length === 0 ? true : this.archiveSource;
    const input = {
      sourceIterationId: sourceId,
      selected,
      target: { kind: 'iteration' as const, iterationId: targetId },
      archiveSource: effectiveArchiveSource,
    };

    if (model.archived) {
      await expectDomainError(
        () => rolloverIteration(actor, real.projectId, input),
        'conflict',
        'RolloverIterationCmd（归档项目执行结转）',
      );
      return;
    }

    const result = await rolloverIteration(actor, real.projectId, input);
    expect(result.moved).toBe(selected.length);
    expect(sameScope(result.targetScope, { kind: 'iteration', iterationId: targetId })).toBe(true);
    expect(result.sourceArchived).toBe(effectiveArchiveSource);

    for (const { id } of selected) {
      const item = requireModelItem(model, id);
      item.scope = { kind: 'iteration', iterationId: targetId };
      item.version += 1;
    }
    if (effectiveArchiveSource) {
      model.archivedIterations.add(sourceId);
    }
  }

  toString(): string {
    return `RolloverIteration(src=${this.sourceSeed}, dst=${this.targetSeed}, archive=${this.archiveSource})`;
  }
}

class ToggleProjectArchiveCmd implements fc.AsyncCommand<Model, Real> {
  check(): boolean {
    return true;
  }

  async run(model: Model, real: Real): Promise<void> {
    const nextArchived = !model.archived;
    const updated = await setProjectArchived(real.workspaceAdmin, real.projectId, nextArchived);
    expect(Boolean(updated.archivedAt)).toBe(nextArchived);
    model.archived = nextArchived;
  }

  toString(): string {
    return 'ToggleProjectArchive()';
  }
}

class UpdateMemberRoleCmd implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly actorSeed: number,
    readonly targetUserSeed: number,
    readonly targetRole: 'admin' | 'member' | null,
  ) {}

  check(): boolean {
    return true;
  }

  async run(model: Model, real: Real): Promise<void> {
    const actor = pickAdminActor(model, real, this.actorSeed);
    const targetUserId = pickFrom(real.allUserIds, this.targetUserSeed);
    const currentRole = model.members.get(targetUserId) ?? null;
    const adminCount = [...model.members.values()].filter((role) => role === 'admin').length;

    if (model.archived) {
      await expectDomainError(
        () => setProjectMembership(actor, real.projectId, targetUserId, this.targetRole),
        'conflict',
        'UpdateMemberRoleCmd（归档项目调整成员）',
      );
      return;
    }

    if (this.targetRole === null && currentRole === null) {
      await expectDomainError(
        () => setProjectMembership(actor, real.projectId, targetUserId, null),
        'not_found',
        'UpdateMemberRoleCmd（移除非项目成员）',
      );
      return;
    }

    if (currentRole === 'admin' && adminCount === 1 && this.targetRole !== 'admin') {
      await expectDomainError(
        () => setProjectMembership(actor, real.projectId, targetUserId, this.targetRole),
        'conflict',
        'UpdateMemberRoleCmd（降级或移除唯一管理员）',
      );
      return;
    }

    await setProjectMembership(actor, real.projectId, targetUserId, this.targetRole);
    if (this.targetRole === null) {
      model.members.delete(targetUserId);
    } else {
      model.members.set(targetUserId, this.targetRole);
    }
  }

  toString(): string {
    return `UpdateMemberRole(user=${this.targetUserSeed}, role=${String(this.targetRole)})`;
  }
}

const itemTypeArb = fc.constantFrom<ItemType>('task', 'requirement', 'defect');
const priorityArb = fc.constantFrom<Priority>('low', 'normal', 'high', 'urgent');
const validDatesArb = fc
  .record({
    startOffset: fc.integer({ min: 0, max: 300 }),
    span: fc.integer({ min: 0, max: 30 }),
  })
  .map(({ startOffset, span }) => ({
    startDate: isoDayFromOffset(startOffset),
    dueDate: isoDayFromOffset(startOffset + span),
  }));
const invalidDatesArb = fc
  .record({
    startOffset: fc.integer({ min: 10, max: 300 }),
    delta: fc.integer({ min: 1, max: 20 }),
  })
  .map(({ startOffset, delta }) => ({
    startDate: isoDayFromOffset(startOffset),
    dueDate: isoDayFromOffset(startOffset - delta),
  }));

const createDateSpecArb = fc.oneof(
  fc.constant({ startDate: null, dueDate: null, estimateDays: null }),
  validDatesArb.map(({ startDate, dueDate }) => ({ startDate, dueDate, estimateDays: 2.5 })),
  fc.integer({ min: 0, max: 300 }).map((offset) => ({
    startDate: isoDayFromOffset(offset),
    dueDate: null,
    estimateDays: 1,
  })),
  fc.integer({ min: 0, max: 300 }).map((offset) => ({
    startDate: null,
    dueDate: isoDayFromOffset(offset),
    estimateDays: 0,
  })),
);

const createItemCmdArb = fc
  .record({
    actorSeed: fc.nat({ max: 100 }),
    itemType: itemTypeArb,
    priority: priorityArb,
    scopeKind: fc.constantFrom<'backlog' | 'active_iteration' | 'any_iteration'>(
      'backlog',
      'active_iteration',
      'active_iteration',
      'any_iteration',
    ),
    iterationSeed: fc.nat({ max: 100 }),
    statusSeed: fc.option(fc.nat({ max: 10 }), { nil: null }),
    assigneeSeed: fc.option(fc.nat({ max: 10 }), { nil: null }),
    dateSpec: createDateSpecArb,
  })
  .map(
    (arg) =>
      new CreateItemCmd(
        arg.actorSeed,
        arg.itemType,
        arg.priority,
        arg.scopeKind,
        arg.iterationSeed,
        arg.statusSeed,
        arg.assigneeSeed,
        arg.dateSpec,
      ),
  );

const editItemCmdArb = fc
  .record({
    actorSeed: fc.nat({ max: 100 }),
    itemSeed: fc.nat({ max: 100 }),
    useStaleVersion: fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
    statusSeed: fc.option(fc.nat({ max: 10 }), { nil: null }),
    priority: fc.option(priorityArb, { nil: null }),
    assigneeMode: fc.constantFrom<'keep' | 'clear' | 'member'>('keep', 'clear', 'member'),
    assigneeSeed: fc.nat({ max: 10 }),
    dateMode: fc.constantFrom<'keep' | 'clear' | 'valid' | 'invalid'>('keep', 'valid', 'clear', 'valid', 'invalid'),
    validDates: validDatesArb,
    invalidDates: invalidDatesArb,
  })
  .map(
    (arg) =>
      new EditItemCmd(
        arg.actorSeed,
        arg.itemSeed,
        arg.useStaleVersion,
        arg.statusSeed,
        arg.priority,
        arg.assigneeMode,
        arg.assigneeSeed,
        arg.dateMode,
        arg.validDates,
        arg.invalidDates,
      ),
  );

const linkUnlinkParentCmdArb = fc
  .record({
    actorSeed: fc.nat({ max: 100 }),
    childSeed: fc.nat({ max: 100 }),
    mode: fc.constantFrom<'link' | 'unlink'>('link', 'link', 'unlink'),
    parentSeed: fc.nat({ max: 100 }),
  })
  .map((arg) => new LinkUnlinkParentCmd(arg.actorSeed, arg.childSeed, arg.mode, arg.parentSeed));

const archiveRestoreItemCmdArb = fc
  .record({
    actorSeed: fc.nat({ max: 100 }),
    itemSeed: fc.nat({ max: 100 }),
    forceMismatch: fc.integer({ min: 0, max: 4 }).map((n) => n === 0),
    replacementStatusSeed: fc.option(fc.nat({ max: 10 }), { nil: null }),
  })
  .map((arg) => new ArchiveRestoreItemCmd(arg.actorSeed, arg.itemSeed, arg.forceMismatch, arg.replacementStatusSeed));

const createIterationCmdArb = fc
  .record({
    actorSeed: fc.nat({ max: 100 }),
    dates: validDatesArb,
  })
  .map((arg) => new CreateIterationCmd(arg.actorSeed, arg.dates.startDate, arg.dates.dueDate));

const rolloverIterationCmdArb = fc
  .record({
    actorSeed: fc.nat({ max: 100 }),
    sourceSeed: fc.nat({ max: 100 }),
    targetSeed: fc.nat({ max: 100 }),
    archiveSource: fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
  })
  .map((arg) => new RolloverIterationCmd(arg.actorSeed, arg.sourceSeed, arg.targetSeed, arg.archiveSource));

const toggleProjectArchiveCmdArb = fc.constant(new ToggleProjectArchiveCmd());

const updateMemberRoleCmdArb = fc
  .record({
    actorSeed: fc.nat({ max: 100 }),
    targetUserSeed: fc.nat({ max: 10 }),
    targetRole: fc.constantFrom<'admin' | 'member' | null>('admin', 'member', null),
  })
  .map((arg) => new UpdateMemberRoleCmd(arg.actorSeed, arg.targetUserSeed, arg.targetRole));

const commandArbs: fc.Arbitrary<fc.AsyncCommand<Model, Real>>[] = [
  createItemCmdArb,
  createItemCmdArb,
  editItemCmdArb,
  editItemCmdArb,
  linkUnlinkParentCmdArb,
  archiveRestoreItemCmdArb,
  createIterationCmdArb,
  rolloverIterationCmdArb,
  toggleProjectArchiveCmdArb,
  updateMemberRoleCmdArb,
];

async function createActivatedAccount(admin: UserActor, loginName: string, displayName: string): Promise<UserActor> {
  const { userId, credential } = await createAccount(admin, {
    login: loginName,
    displayName,
    email: `${loginName}@example.test`,
  });
  const temp = await login(loginName, credential);
  await changePassword(temp.secret, TEST_PASSWORD);
  return { kind: 'user', userId };
}

async function seedSandboxAccounts(): Promise<SandboxAccounts> {
  const { userId: rootId } = await bootstrapAdmin({
    login: 'fuzz-root',
    displayName: '模糊测试管理员',
    password: TEST_PASSWORD,
  });
  const workspaceAdmin: UserActor = { kind: 'user', userId: rootId };
  const alice = await createActivatedAccount(workspaceAdmin, 'fuzz-alice', '测试成员甲');
  const bob = await createActivatedAccount(workspaceAdmin, 'fuzz-bob', '测试成员乙');

  return {
    workspaceAdmin,
    actorsById: new Map<Id, UserActor>([
      [rootId, workspaceAdmin],
      [alice.userId, alice],
      [bob.userId, bob],
    ]),
    allUserIds: [rootId, alice.userId, bob.userId],
    initialMemberId: alice.userId,
  };
}

async function resetProjectState(sandbox: SandboxAccounts): Promise<{ model: Model; real: Real }> {
  const existingProjects = await db.query<{ id: Id; code: string }>('SELECT id, code FROM projects');
  for (const row of existingProjects.rows) {
    await deleteProject(sandbox.workspaceAdmin, row.id, row.code);
  }

  const project = await createProject(sandbox.workspaceAdmin, {
    code: PROJECT_CODE,
    name: '有状态模型检验项目',
    adminUserId: sandbox.workspaceAdmin.userId,
  });
  await setProjectMembership(sandbox.workspaceAdmin, project.id, sandbox.initialMemberId, 'member');
  const statuses = await listStatuses(sandbox.workspaceAdmin, project.id);
  const initialIteration = await saveIteration(sandbox.workspaceAdmin, project.id, {
    name: '初始迭代 S0',
    startsOn: '2026-11-01',
    endsOn: '2026-11-14',
  });

  const model: Model = {
    archived: false,
    members: new Map<Id, 'admin' | 'member'>([
      [sandbox.workspaceAdmin.userId, 'admin'],
      [sandbox.initialMemberId, 'member'],
    ]),
    iterations: [initialIteration.id],
    archivedIterations: new Set<Id>(),
    statuses,
    items: new Map<Id, ModelItem>(),
    itemSeq: 0,
    iterationSeq: 0,
  };

  const real: Real = {
    projectId: project.id,
    workspaceAdmin: sandbox.workspaceAdmin,
    actorsById: sandbox.actorsById,
    allUserIds: sandbox.allUserIds,
  };

  return { model, real };
}

async function assertModelMatchesDatabase(model: Readonly<Model>, real: Real): Promise<void> {
  const {
    rows: [projectRow],
  } = await db.query<{ archived: boolean }>('SELECT archived_at IS NOT NULL AS archived FROM projects WHERE id = $1', [
    real.projectId,
  ]);
  expect(projectRow?.archived).toBe(model.archived);

  const memberRows = await db.query<{ userId: Id; role: 'admin' | 'member' }>(
    `SELECT user_id AS "userId", role
     FROM project_members
     WHERE project_id = $1 AND exited_at IS NULL`,
    [real.projectId],
  );
  const actualMembers = new Map(memberRows.rows.map((row) => [row.userId, row.role]));
  expect(actualMembers).toEqual(model.members);

  const iterationRows = await db.query<{ id: Id; archived: boolean }>(
    'SELECT id, archived_at IS NOT NULL AS archived FROM iterations WHERE project_id = $1',
    [real.projectId],
  );
  expect(new Set(iterationRows.rows.map((row) => row.id))).toEqual(new Set(model.iterations));
  expect(new Set(iterationRows.rows.filter((row) => row.archived).map((row) => row.id))).toEqual(
    model.archivedIterations,
  );

  const itemRows = await db.query<{
    id: Id;
    version: number;
    iterationId: Id | null;
    statusId: Id;
    parentId: Id | null;
    archived: boolean;
    type: ItemType;
    assigneeId: Id | null;
    priority: Priority;
    startDate: string | null;
    dueDate: string | null;
  }>(
    `SELECT id, version, iteration_id AS "iterationId", status_id AS "statusId",
            parent_id AS "parentId", archived_at IS NOT NULL AS archived,
            type, assignee_id AS "assigneeId", priority,
            start_date::text AS "startDate", due_date::text AS "dueDate"
     FROM work_items
     WHERE project_id = $1`,
    [real.projectId],
  );
  expect(itemRows.rows.length).toBe(model.items.size);
  for (const row of itemRows.rows) {
    const expected = model.items.get(row.id);
    expect(expected, `数据库存在模型未记录的工作项 ${row.id}`).toBeDefined();
    if (!expected) continue;
    const actualScope: Scope = row.iterationId
      ? { kind: 'iteration', iterationId: row.iterationId }
      : { kind: 'backlog' };
    expect(row.version).toBe(expected.version);
    expect(sameScope(actualScope, expected.scope)).toBe(true);
    expect(row.statusId).toBe(expected.statusId);
    expect(row.parentId).toBe(expected.parentId);
    expect(row.archived).toBe(expected.archived);
    expect(row.type).toBe(expected.type);
    expect(row.assigneeId).toBe(expected.assigneeId);
    expect(row.priority).toBe(expected.priority);
    expect(row.startDate).toBe(expected.startDate);
    expect(row.dueDate).toBe(expected.dueDate);
  }
}

describe('有状态 fast-check 领域模型检验', () => {
  let cleanup: (() => Promise<void>) | undefined;
  let sandbox: SandboxAccounts;

  beforeEach(async () => {
    cleanup = await withTestDatabase();
    sandbox = await seedSandboxAccounts();
  });

  afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
  });

  const numRuns = parseFuzzRuns();
  const seed = parseFuzzSeed();
  const path = process.env.FUZZ_PATH;
  const timeoutMs = Math.max(30_000, numRuns * 2_000);

  test(
    '随机领域写操作序列保持内存参考模型与全局数据库不变量一致',
    async () => {
      const details = await fc.check(
        fc.asyncProperty(fc.commands(commandArbs, { maxCommands: 20, size: 'medium' }), async (cmds) => {
          let state: { model: Model; real: Real } | undefined;
          await fc.asyncModelRun(async () => {
            state = await resetProjectState(sandbox);
            return state;
          }, cmds);
          await assertDatabaseInvariants();
          if (state) {
            await assertModelMatchesDatabase(state.model, state.real);
          }
        }),
        {
          numRuns,
          seed,
          ...(path ? { path } : {}),
        },
      );
      if (details.failed) {
        const counterexamplePath = details.counterexamplePath?.trim();
        const replayCmd = counterexamplePath
          ? `FUZZ_SEED=${details.seed} FUZZ_PATH="${counterexamplePath}" FUZZ_RUNS=1 npm run test:integration -- tests/integration/stateful-model.property.test.ts`
          : `FUZZ_SEED=${details.seed} FUZZ_RUNS=${numRuns} npm run test:integration -- tests/integration/stateful-model.property.test.ts`;
        const detail = fc.defaultReportMessage(details);
        throw new Error(`有状态模型检验失败。\n复现命令：${replayCmd}\n${detail}`, {
          cause: details.errorInstance,
        });
      }
    },
    timeoutMs,
  );
});
