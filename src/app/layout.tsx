import '@fontsource-variable/inter';
import './globals.css';

import { NuqsAdapter } from 'nuqs/adapters/next/app';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { translate } from '@/shared/i18n';
import { LocaleProvider } from '@/ui/i18n/locale-context';
import { getRequestLocale } from './locale';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getRequestLocale();
  return { title: translate(locale, 'app.title') };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getRequestLocale();
  return (
    <html lang={locale} suppressHydrationWarning>
      <body>
        <LocaleProvider initialLocale={locale}>
          <NuqsAdapter>
            <TooltipProvider delay={300}>
              {children}
              <Toaster closeLabel={translate(locale, 'cui.closeToast')} />
            </TooltipProvider>
          </NuqsAdapter>
        </LocaleProvider>
      </body>
    </html>
  );
}
