import { ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { WorkspaceFrame } from '@/app/workspace-frame';
import { getRequestLocale } from '@/app/locale';
import { requirePageActor } from '@/actions/session';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { listProjectCards } from '@/server/projects/favorites';
import { translate } from '@/shared/i18n';
import { ProjectsHome } from '@/ui/projects/projects-home';
import { AppTopBar } from '@/ui/shell/app-topbar';

export default async function ProjectsPage() {
  const actor = await requirePageActor();
  const [projects, admin, locale] = await Promise.all([
    listProjectCards(actor),
    canAdministerWorkspace(actor),
    getRequestLocale(),
  ]);
  const title = translate(locale, 'projects.pageTitle');
  return (
    <WorkspaceFrame actor={actor} canAdmin={admin} visibleIds={projects.map((project) => project.id)}>
      <AppTopBar title={title} />
      <main className="app-container">
        <div className="projects-header">
          <div>
            <h1 className="projects-title">{title}</h1>
            <p className="mt-1 mb-0 text-[13px] text-muted-foreground">{translate(locale, 'projects.pageSubtitle')}</p>
          </div>
          {admin && (
            <Link href="/admin" className="ws-btn inline-flex items-center gap-1.5 text-[13px]">
              <ShieldCheck size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>{translate(locale, 'projects.manageProjects')}</span>
            </Link>
          )}
        </div>

        {projects.length > 0 ? (
          <ProjectsHome projects={projects} />
        ) : (
          <div className="projects-empty">
            <p className="projects-empty-text">{translate(locale, 'projects.noProjectsAdmin')}</p>
          </div>
        )}
      </main>
    </WorkspaceFrame>
  );
}
