import { redirect } from 'next/navigation';
import { SignInForm } from './forms';
import { currentSession } from '@/actions/session';
import { getRequestLocale } from '@/app/locale';
import { translate } from '@/shared/i18n';
import { LocaleSwitcher } from '@/ui/i18n/locale-switcher';

export default async function LoginPage() {
  const [session, locale] = await Promise.all([currentSession(), getRequestLocale()]);
  if (session) redirect(session.mustChangePassword ? '/change-password' : '/my-tasks');
  const demoLogin = process.env.DEMO_AUTO_LOGIN?.trim() || undefined;
  const demoPassword = process.env.DEMO_AUTO_PASSWORD?.trim() || undefined;
  return (
    <div className="ws-page app-auth-shell">
      <div className="fixed top-4 right-4">
        <LocaleSwitcher />
      </div>
      <main className="app-auth-card">
        <div className="app-auth-header">
          <h1 className="app-auth-title">{translate(locale, 'auth.loginTitle')}</h1>
          <p className="app-auth-subtitle">{translate(locale, 'auth.loginSubtitle')}</p>
        </div>
        {demoLogin && demoPassword && (
          <p className="mb-3 rounded-md border border-border bg-muted px-3 py-2 text-center text-xs text-muted-foreground">
            {translate(locale, 'auth.demoBanner')}
          </p>
        )}
        <SignInForm demoLogin={demoLogin} demoPassword={demoPassword} />
        <p className="app-auth-note">
          {translate(locale, 'auth.loginNoteLine1')}
          <br />
          {translate(locale, 'auth.loginNoteLine2')}
        </p>
      </main>
    </div>
  );
}
