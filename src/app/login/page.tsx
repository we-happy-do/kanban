import { redirect } from 'next/navigation';
import '@/ui/workspace/workspace.css';
import '@/ui/shell/app-shell.css';
import { SignInForm } from './forms';
import { currentSession } from './session';

export default async function LoginPage() {
  const session = await currentSession();
  if (session) redirect(session.mustChangePassword ? '/change-password' : '/projects');
  return (
    <div className="ws-page app-auth-shell">
      <main className="app-auth-card">
        <div className="app-auth-header">
          <div className="app-auth-mark" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
              <rect x="4" y="4" width="7" height="7" rx="1.5" />
              <rect x="13" y="4" width="7" height="7" rx="1.5" />
              <rect x="4" y="13" width="7" height="7" rx="1.5" />
              <rect x="13" y="13" width="7" height="7" rx="1.5" />
            </svg>
          </div>
          <h1 className="app-auth-title">登录</h1>
          <p className="app-auth-subtitle">团队项目管理 · 工作区账号登录</p>
        </div>
        <SignInForm />
        <p className="app-auth-note">
          使用临时凭据首次登录后将引导设置个人新密码；如需重置凭据请联系工作区管理员。
        </p>
      </main>
    </div>
  );
}
