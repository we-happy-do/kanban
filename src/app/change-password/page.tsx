import { LocaleSwitcher } from '@/ui/i18n/locale-switcher';
import { redirect } from 'next/navigation';
import { ChangePasswordForm } from '../login/forms';
import { currentSession } from '@/actions/session';
import { signOut } from '@/actions/auth';
import { translate } from '@/shared/i18n';
import { getRequestLocale } from '../locale';

export default async function ChangePasswordPage() {
  const session = await currentSession();
  if (!session) redirect('/login');
  if (!session.mustChangePassword) redirect('/my-tasks');
  const locale = await getRequestLocale();
  return (
    <div className="ws-page app-auth-shell">
      <main className="app-auth-card">
        <div className="app-auth-header">
          <h1 className="app-auth-title">{translate(locale, 'shl.pj.cpTitle')}</h1>
          <p className="app-auth-subtitle">{translate(locale, 'shl.pj.cpSubtitle')}</p>
        </div>
        <LocaleSwitcher />
        <ChangePasswordForm />
        <div className="app-auth-footer">
          <form action={signOut}>
            <button type="submit" className="ws-btn app-btn-full">
              {translate(locale, 'shl.pj.signOut')}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
