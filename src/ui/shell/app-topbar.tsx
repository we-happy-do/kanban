import type { ReactNode } from 'react';

export type AppTopBarProps = {
  title: string;
  actions: ReactNode;
};

export function AppTopBar({ title, actions }: AppTopBarProps) {
  return (
    <header className="app-topbar sticky top-0 z-40">
      <div className="app-topbar-inner">
        <div className="app-topbar-brand">
          <span className="app-topbar-mark" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <rect x="4" y="4" width="7" height="7" rx="1.5" />
              <rect x="13" y="4" width="7" height="7" rx="1.5" />
              <rect x="4" y="13" width="7" height="7" rx="1.5" />
              <rect x="13" y="13" width="7" height="7" rx="1.5" />
            </svg>
          </span>
          <span className="app-topbar-title">{title}</span>
        </div>
        <div className="app-topbar-actions">{actions}</div>
      </div>
    </header>
  );
}
