import '@fontsource-variable/inter';
import './globals.css';

import type { ReactNode } from 'react';

export const metadata = { title: '团队项目管理' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
