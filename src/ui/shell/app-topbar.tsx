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
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="currentColor"
            className="text-primary"
            aria-hidden="true"
          >
            <rect x="1" y="3" width="6" height="18" rx="1.5" />
            <rect x="9" y="3" width="6" height="11" rx="1.5" />
            <rect x="17" y="3" width="6" height="15" rx="1.5" />
          </svg>
          <span className="app-topbar-title">{title}</span>
        </div>
        <div className="app-topbar-actions [&_.ws-btn]:border-transparent [&_.ws-btn]:bg-transparent [&_.ws-btn]:text-muted-foreground [&_.ws-btn:hover]:bg-muted [&_.ws-btn:hover]:text-foreground [&_a[aria-current]]:font-semibold [&_a[aria-current]]:text-primary [&_a[aria-current]]:underline [&_a[aria-current]]:decoration-2 [&_a[aria-current]]:underline-offset-8 [&_form]:border-l [&_form]:border-border [&_form]:pl-2">
          {actions}
        </div>
      </div>
    </header>
  );
}
