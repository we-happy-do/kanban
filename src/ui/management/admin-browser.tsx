'use client';

import { ChevronRight, Plus, Search, ShieldCheck, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { Id } from '@/shared/contracts';
import {
  AdminCreateCloseContext,
  AdminCreatePendingContext,
  AdminCreateProtectBackdropContext,
} from './admin-create-project-form';
import { useLocale } from '@/ui/i18n/locale-context';

export type AdminSection = 'accounts' | 'projects' | 'tokens';
const ADMIN_SECTIONS: readonly AdminSection[] = ['accounts', 'projects', 'tokens'];

export type AdminBrowserRow = {
  id: Id;
  label: string;
  search: string;
  state: string;
  summary: ReactNode;
  actions: ReactNode;
};

export type AdminBrowserSectionConfig = {
  section: AdminSection;
  tabLabel: string;
  rows: AdminBrowserRow[];
  columnHeaders: readonly [string, string, string, string];
  searchLabel: string;
  searchPlaceholder: string;
  stateFilterLabel: string;
  stateOptions: ReadonlyArray<{ value: string; label: string }>;
  createLabel?: string;
  createTitle?: string;
  createDescription?: string;
  createSlot?: ReactNode;
  drawerSubtitle: string;
  footerSummaryUnit: string;
  footerNote: string;
  emptyText: string;
  emptyFilterText: string;
};

export type AdminBrowserProps = {
  initialSection?: AdminSection;
  sections: Record<AdminSection, AdminBrowserSectionConfig>;
};

function escapeSelectorValue(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(value) : value;
}

function parseSectionFromSearch(search: string): AdminSection {
  const raw = new URLSearchParams(search).get('section');
  if (raw === 'projects' || raw === 'tokens') return raw;
  return 'accounts';
}

export function AdminBrowser({ initialSection = 'accounts', sections }: AdminBrowserProps) {
  const { t } = useLocale();
  const [section, setSection] = useState<AdminSection>(initialSection);
  const [prevInitialSection, setPrevInitialSection] = useState<AdminSection>(initialSection);
  const [queryBySection, setQueryBySection] = useState<Record<AdminSection, string>>({
    accounts: '',
    projects: '',
    tokens: '',
  });
  const [stateBySection, setStateBySection] = useState<Record<AdminSection, string>>({
    accounts: 'all',
    projects: 'all',
    tokens: 'all',
  });
  const [selectedId, setSelectedId] = useState<Id | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createPending, setCreatePending] = useState(false);
  const [createProtectBackdrop, setCreateProtectBackdrop] = useState(false);

  function handleCreateOpenChange(nextOpen: boolean) {
    if (!nextOpen && createPending) return;
    setCreateOpen(nextOpen);
    if (!nextOpen) setCreateProtectBackdrop(false);
  }

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const tabRefs = useRef<Record<AdminSection, HTMLButtonElement | null>>({
    accounts: null,
    projects: null,
    tokens: null,
  });
  const prevOpenIdRef = useRef<Id | null>(null);
  const lastSectionBeforeCloseRef = useRef<AdminSection>(initialSection);

  const current = sections[section];
  const query = queryBySection[section];
  const stateFilter = stateBySection[section];

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return current.rows.filter((row) => {
      if (stateFilter !== 'all' && row.state !== stateFilter) return false;
      if (!q) return true;
      return (
        row.search.toLowerCase().includes(q) ||
        row.label.toLowerCase().includes(q) ||
        row.state.toLowerCase().includes(q)
      );
    });
  }, [current.rows, query, stateFilter]);

  const selectedRow = useMemo(
    () => (selectedId ? (current.rows.find((row) => row.id === selectedId) ?? null) : null),
    [current.rows, selectedId],
  );
  const activeId = selectedRow?.id ?? null;

  useEffect(() => {
    const prevId = prevOpenIdRef.current;
    prevOpenIdRef.current = activeId;
    if (activeId) {
      lastSectionBeforeCloseRef.current = section;
      return;
    }
    if (!prevId || lastSectionBeforeCloseRef.current !== section) return;

    const frame = requestAnimationFrame(() => {
      const target =
        document.querySelector<HTMLElement>(`[data-admin-trigger="${escapeSelectorValue(prevId)}"]`) ??
        document.querySelector<HTMLElement>('[data-admin-trigger]') ??
        searchInputRef.current;
      if (target && document.activeElement !== target) {
        target.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [activeId, section]);

  if (prevInitialSection !== initialSection) {
    setPrevInitialSection(initialSection);
    if (initialSection !== section) {
      setSection(initialSection);
      setSelectedId(null);
      setCreateOpen(false);
      setCreateProtectBackdrop(false);
    }
  }

  useEffect(() => {
    function handlePopState() {
      if (createPending) return;
      const next = parseSectionFromSearch(window.location.search);
      setSelectedId(null);
      setCreateOpen(false);
      setCreateProtectBackdrop(false);
      setSection(next);
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [createPending]);

  function switchSection(nextSection: AdminSection) {
    if (nextSection === section || createPending) return;
    setSelectedId(null);
    setCreateOpen(false);
    setCreateProtectBackdrop(false);
    setSection(nextSection);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (nextSection === 'accounts') {
        url.searchParams.delete('section');
      } else {
        url.searchParams.set('section', nextSection);
      }
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== currentUrl) {
        window.history.pushState(null, '', nextUrl);
      }
    }
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentTab: AdminSection) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const index = ADMIN_SECTIONS.indexOf(currentTab);
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const nextTab = ADMIN_SECTIONS[(index + delta + ADMIN_SECTIONS.length) % ADMIN_SECTIONS.length]!;
    switchSection(nextTab);
    tabRefs.current[nextTab]?.focus();
  }

  function updateQuery(nextQuery: string) {
    setQueryBySection((prev) => ({ ...prev, [section]: nextQuery }));
  }

  function updateStateFilter(nextState: string) {
    setStateBySection((prev) => ({ ...prev, [section]: nextState }));
  }

  function resetFilters() {
    setQueryBySection((prev) => ({ ...prev, [section]: '' }));
    setStateBySection((prev) => ({ ...prev, [section]: 'all' }));
  }

  const isFiltered = query.trim().length > 0 || stateFilter !== 'all';

  return (
    <div className="mgmt-browser flex flex-col gap-4">
      <div className="mgmt-section-head mb-0 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="mgmt-page-title">{t('adm.browser.title')}</h1>
          <p className="mt-1 mb-0 text-[13px] text-[var(--ws-text-secondary)]">{t('adm.browser.subtitle')}</p>
        </div>
        {current.createSlot && current.createLabel && (
          <button type="button" className="ws-btn ws-btn-primary" onClick={() => setCreateOpen(true)}>
            <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>{current.createLabel}</span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label={t('adm.browser.tablistAria')} className="report-segment">
          {ADMIN_SECTIONS.map((key) => {
            const cfg = sections[key];
            const selected = section === key;
            return (
              <button
                key={key}
                ref={(node) => {
                  tabRefs.current[key] = node;
                }}
                type="button"
                role="tab"
                id={`admin-tab-${key}`}
                aria-selected={selected}
                aria-controls="admin-panel"
                data-active={selected ? 'true' : undefined}
                className="report-segment-btn"
                onClick={() => switchSection(key)}
                onKeyDown={(e) => handleTabKeyDown(e, key)}
              >
                <span>{cfg.tabLabel}</span>
                <span className="ml-1.5 text-xs tabular-nums text-muted-foreground">{cfg.rows.length}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search
              size={14}
              strokeWidth={1.75}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ws-text-secondary)]"
            />
            <input
              ref={searchInputRef}
              type="search"
              className="app-input w-full pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
              aria-label={current.searchLabel}
              placeholder={current.searchPlaceholder}
              value={query}
              onChange={(e) => updateQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label={t('adm.browser.clearSearchAria')}
                onClick={() => updateQuery('')}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-[var(--ws-text-secondary)] hover:bg-[var(--ws-bg)] hover:text-[var(--ws-text)]"
              >
                <X size={13} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>

          <select
            className="app-select w-36 shrink-0"
            aria-label={current.stateFilterLabel}
            value={stateFilter}
            onChange={(e) => updateStateFilter(e.target.value)}
          >
            <option value="all">{t('adm.browser.allStates')}</option>
            {current.stateOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <section
        id="admin-panel"
        role="tabpanel"
        aria-labelledby={`admin-tab-${section}`}
        className="overflow-hidden rounded-[var(--ws-radius-md)] border border-border bg-card"
      >
        <div className="mgmt-browser-grid border-b border-border bg-[var(--ws-surface-subtle)] px-4 py-2.5 text-xs font-medium text-[var(--ws-text-muted)]">
          <div className="mgmt-browser-summary">
            {current.columnHeaders.map((header) => (
              <span key={header}>{header}</span>
            ))}
          </div>
          <span className="text-right">{t('adm.browser.colActions')}</span>
        </div>

        {filteredRows.length === 0 ? (
          <div className="mgmt-empty-row flex flex-col items-center gap-2.5 py-10">
            <p className="m-0 text-sm text-[var(--ws-text-secondary)]">
              {isFiltered ? current.emptyFilterText : current.emptyText}
            </p>
            {isFiltered && (
              <button type="button" className="ws-btn" onClick={resetFilters}>
                {t('adm.browser.clearFilters')}
              </button>
            )}
          </div>
        ) : (
          <ul className="m-0 list-none divide-y divide-border p-0">
            {filteredRows.map((row) => (
              <li
                key={row.id}
                className="mgmt-browser-grid px-4 py-3 transition-colors hover:bg-[var(--ws-surface-subtle)]"
              >
                <div className="mgmt-browser-summary min-w-0">{row.summary}</div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    data-admin-trigger={row.id}
                    aria-label={t('adm.browser.manageAria', { label: row.label })}
                    onClick={() => setSelectedId(row.id)}
                    className="inline-flex items-center gap-1 rounded-[var(--ws-radius-sm)] px-2 py-1 text-[13px] font-medium text-primary transition-colors hover:bg-accent"
                  >
                    <span>{t('adm.browser.manage')}</span>
                    <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ws-text-muted)]">
        <span className="tabular-nums">
          {isFiltered
            ? t('adm.browser.footerFiltered', {
                shown: filteredRows.length,
                total: current.rows.length,
                unit: current.footerSummaryUnit,
              })
            : t('adm.browser.footerTotal', { total: current.rows.length, unit: current.footerSummaryUnit })}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>{current.footerNote}</span>
        </span>
      </div>

      <Sheet
        open={Boolean(selectedRow)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setSelectedId(null);
        }}
      >
        <SheetContent side="right" className="w-[min(600px,92vw)] overflow-hidden p-0">
          {selectedRow && (
            <>
              <SheetHeader className="shrink-0">
                <div className="min-w-0 flex-1">
                  <SheetTitle className="truncate">{selectedRow.label}</SheetTitle>
                  <SheetDescription className="mt-0.5">{current.drawerSubtitle}</SheetDescription>
                </div>
                <button
                  type="button"
                  className="ws-btn px-2"
                  aria-label={t('adm.browser.closeDrawerAria')}
                  onClick={() => setSelectedId(null)}
                >
                  <X size={15} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </SheetHeader>
              <div key={selectedRow.id} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                {selectedRow.actions}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {current.createSlot && (
        <Dialog
          open={createOpen}
          preventClose={createPending}
          disablePointerDismissal={createPending || createProtectBackdrop}
          onOpenChange={handleCreateOpenChange}
        >
          <DialogContent
            className={
              section === 'projects'
                ? 'w-[min(42rem,calc(100vw-2rem))]'
                : section === 'tokens'
                  ? 'w-[min(36rem,calc(100vw-2rem))]'
                  : 'w-[min(32rem,calc(100vw-2rem))]'
            }
          >
            {createOpen && (
              <AdminCreatePendingContext.Provider value={setCreatePending}>
                <AdminCreateProtectBackdropContext.Provider value={setCreateProtectBackdrop}>
                  <AdminCreateCloseContext.Provider value={() => handleCreateOpenChange(false)}>
                    <DialogHeader>
                      <div>
                        <DialogTitle>{current.createTitle ?? current.createLabel}</DialogTitle>
                        {current.createDescription && (
                          <DialogDescription className="mt-0.5">{current.createDescription}</DialogDescription>
                        )}
                      </div>
                      <button
                        type="button"
                        className="ws-btn px-2"
                        aria-label={t('adm.browser.closeDialogAria')}
                        disabled={createPending}
                        onClick={() => handleCreateOpenChange(false)}
                      >
                        <X size={15} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </DialogHeader>
                    <div className="max-h-[calc(100vh-8rem)] overflow-y-auto px-5 py-4">{current.createSlot}</div>
                  </AdminCreateCloseContext.Provider>
                </AdminCreateProtectBackdropContext.Provider>
              </AdminCreatePendingContext.Provider>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
