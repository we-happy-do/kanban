export function AppTopBar({ title }: { title: string }) {
  return (
    <header className="app-topbar sticky top-0 z-40">
      <div className="app-topbar-inner">
        <span className="app-topbar-title">{title}</span>
      </div>
    </header>
  );
}
