'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { saveProjectItemTemplateAction } from '@/actions/project-lifecycle';
import { itemTypeSchema, type Id, type ItemType } from '@/shared/contracts';
import { recommendedItemTemplates, type ProjectItemTemplatesMap } from '@/shared/item-templates';
import { typeLabels } from '@/ui/table/config';
import { notifySuccess } from '@/ui/workspace/toast';

type Props = {
  projectId: Id;
  initialTemplates: ProjectItemTemplatesMap;
  disabled?: boolean;
};

const MAX_LENGTH = 10000;

export function ItemTemplatesPanel({ projectId, initialTemplates, disabled = false }: Props) {
  const router = useRouter();
  const [activeType, setActiveType] = useState<ItemType>('task');
  const [drafts, setDrafts] = useState<ProjectItemTemplatesMap>(() => ({ ...initialTemplates }));
  const [saved, setSaved] = useState<ProjectItemTemplatesMap>(() => ({ ...initialTemplates }));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const currentValue = drafts[activeType];
  const isDirty = currentValue !== saved[activeType];
  const currentLabel = typeLabels[activeType];

  function handleSave() {
    if (disabled || pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const res = await saveProjectItemTemplateAction(projectId, activeType, currentValue);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setSaved(res.templates);
        setDrafts((prev) => ({ ...prev, [activeType]: res.templates[activeType] }));
        notifySuccess(
          res.templates[activeType] ? `已保存「${currentLabel}」默认描述模板` : `已清空「${currentLabel}」默认描述模板`,
        );
        router.refresh();
      } catch {
        setError('保存失败，请稍后重试。');
      }
    });
  }

  return (
    <section className="app-card" aria-labelledby="project-item-templates">
      <div className="app-card-header">
        <h2 className="app-card-title" id="project-item-templates">
          工作项描述模板
        </h2>
        <span className="app-card-meta">按类型预设 Markdown 描述正文，新建工作项时自动预填</span>
      </div>
      <div className="app-card-body flex flex-col gap-3">
        {error && (
          <p role="alert" className="ws-alert m-0">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="按类型配置描述模板">
          {itemTypeSchema.options.map((type) => {
            const active = type === activeType;
            const hasSaved = saved[type].length > 0;
            return (
              <button
                key={type}
                type="button"
                role="tab"
                aria-selected={active}
                className={active ? 'ws-btn ws-btn-primary' : 'ws-btn'}
                onClick={() => setActiveType(type)}
              >
                {typeLabels[type]}
                {hasSaved && (
                  <span className={active ? 'ml-1 text-[11px]' : 'ml-1 text-[11px] text-[var(--ws-text-secondary)]'}>
                    · 已配置
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <label className="app-field">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="app-label">{currentLabel}默认描述模板（Markdown）</span>
            <span className="text-xs text-[var(--ws-text-secondary)]">
              {currentValue.length} / {MAX_LENGTH}
            </span>
          </div>
          <textarea
            className="min-h-[168px] w-full rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-3 py-2 font-mono text-sm leading-relaxed text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60"
            value={currentValue}
            maxLength={MAX_LENGTH}
            disabled={disabled || pending}
            placeholder={`在此编写「${currentLabel}」的默认 Markdown 模板，或点击下方「填入推荐模板」快速开始…`}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setDrafts((prev) => ({ ...prev, [activeType]: value }));
            }}
          />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="ws-btn"
              disabled={disabled || pending}
              onClick={() => setDrafts((prev) => ({ ...prev, [activeType]: recommendedItemTemplates[activeType] }))}
            >
              填入推荐模板
            </button>
            <button
              type="button"
              className="ws-btn"
              disabled={disabled || pending || currentValue.length === 0}
              onClick={() => setDrafts((prev) => ({ ...prev, [activeType]: '' }))}
            >
              清空
            </button>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            disabled={disabled || pending || !isDirty}
            onClick={handleSave}
          >
            {pending ? '保存中...' : '保存模板'}
          </button>
        </div>
      </div>
    </section>
  );
}
