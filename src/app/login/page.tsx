import { redirect } from 'next/navigation';
import { SignInForm } from './forms';
import { currentSession } from './session';

export default async function LoginPage() {
  const session = await currentSession();
  if (session) redirect(session.mustChangePassword ? '/change-password' : '/projects');
  return <main><h1>登录</h1><SignInForm/></main>;
}
