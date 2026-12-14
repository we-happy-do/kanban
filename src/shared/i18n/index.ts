import { dictionaries, type Locale, type MessageKey } from './messages';

export type { Locale, MessageKey } from './messages';

export const LOCALE_COOKIE_NAME = 'kanban_locale';
export const DEFAULT_LOCALE: Locale = 'zh-CN';

export function parseLocale(value: string | null | undefined): Locale | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'en' || normalized.startsWith('en-')) return 'en';
  if (normalized === 'zh' || normalized === 'zh-cn' || normalized.startsWith('zh-')) return 'zh-CN';
  return null;
}

export function resolveLocale(cookieValue?: string | null, envDefault?: string | null): Locale {
  return parseLocale(cookieValue) ?? parseLocale(envDefault) ?? DEFAULT_LOCALE;
}

export function translate(locale: Locale, key: MessageKey, params?: Record<string, string | number>): string {
  const template = dictionaries[locale][key] ?? dictionaries[DEFAULT_LOCALE][key];
  if (!params) return template;
  const text =
    locale === 'en'
      ? template.replace(
          /\{(\w+)\} (members|items|records|rows|subtasks|workdays|days|person-days|attachments|iterations|projects|statuses|fields)\b/g,
          (match, token, noun) =>
            String(params[token]) === '1'
              ? '{' + token + '} ' + (noun === 'statuses' ? 'status' : noun.slice(0, -1))
              : match,
        )
      : template;
  return text.replace(/\{(\w+)\}/g, (_, token: string) => {
    const val = params[token];
    return val === undefined ? `{${token}}` : String(val);
  });
}
