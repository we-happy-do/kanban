import { redirect } from 'next/navigation';
import '@/ui/workspace/workspace.css';
import '@/ui/shell/app-shell.css';
import { ChangePasswordForm } from '../login/forms';
import { currentSession } from '../login/session';
import { signOut } from '../auth-actions';

export default async function ChangePasswordPage() {
  const session = await currentSession();
  if (!session) redirect('/login');
  if (!session.mustChangePassword) redirect('/projects');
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
          <h1 className="app-auth-title">首次登录：更换密码</h1>
          <p className="app-auth-subtitle">请先设置新密码，再访问项目。</p>
        </div>
        <ChangePasswordForm />
        <div className="app-auth-footer">
          <form action={signOut}>
            <button type="submit" className="ws-btn app-btn-full">
              退出登录
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
