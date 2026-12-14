import { enUS } from 'date-fns/locale/en-US';
import { zhCN } from 'date-fns/locale/zh-CN';
import { useLocale } from '@/ui/i18n/locale-context';

/** 供 Calendar 展开的本地化 props（date-fns locale、月份标题格式与翻页文案）。 */
export function useCalendarI18n() {
  const { locale, t } = useLocale();
  return {
    locale: locale === 'en' ? enUS : zhCN,
    captionFormat: t('cui.calendarCaptionFormat'),
    previousLabel: t('cui.prevMonth'),
    nextLabel: t('cui.nextMonth'),
  };
}
