import { redirect } from 'next/navigation';
import { SignInForm } from './forms';
import { currentSession } from '@/actions/session';

export default async function LoginPage() {
  const session = await currentSession();
  if (session) redirect(session.mustChangePassword ? '/change-password' : '/my-tasks');
  return (
    <div className="ws-page app-auth-shell">
      <main className="app-auth-card">
        <div className="app-auth-header">
          <h1 className="app-auth-title">登录</h1>
          <p className="app-auth-subtitle">团队项目管理</p>
        </div>
        <SignInForm />
        <p className="app-auth-note">
          首次使用临时凭据登录后，请设置新密码。
          <br />
          如需重置凭据，请联系工作区管理员。
        </p>
      </main>
    </div>
  );
}
