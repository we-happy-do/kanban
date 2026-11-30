import { redirect } from 'next/navigation';
import { ChangePasswordForm } from '../login/forms';
import { currentSession } from '../login/session';
import { signOut } from '../auth-actions';

export default async function ChangePasswordPage() {
  const session = await currentSession();
  if (!session) redirect('/login');
  if (!session.mustChangePassword) redirect('/projects');
  return <main><h1>首次登录：更换密码</h1><p>请先设置新密码，再访问项目。</p>
    <ChangePasswordForm/><form action={signOut}><button>退出登录</button></form>
  </main>;
}
