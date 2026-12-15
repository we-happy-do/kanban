import { cache } from 'react';
import { cookies } from 'next/headers';
import { LOCALE_COOKIE_NAME, resolveLocale, type Locale } from '@/shared/i18n';

export const getRequestLocale = cache(async (): Promise<Locale> => {
  const cookieStore = await cookies();
  return resolveLocale(cookieStore.get(LOCALE_COOKIE_NAME)?.value, process.env.APP_DEFAULT_LOCALE);
});
