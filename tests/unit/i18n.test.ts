import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCALE, parseLocale, resolveLocale, translate } from '../../src/shared/i18n';

describe('shared i18n helpers', () => {
  it('parses zh and en locale variants', () => {
    expect(parseLocale('en')).toBe('en');
    expect(parseLocale('en-US')).toBe('en');
    expect(parseLocale('zh')).toBe('zh-CN');
    expect(parseLocale('zh-CN')).toBe('zh-CN');
    expect(parseLocale('fr')).toBeNull();
    expect(parseLocale(undefined)).toBeNull();
  });

  it('resolves cookie over env default and falls back to zh-CN', () => {
    expect(resolveLocale('en', 'zh-CN')).toBe('en');
    expect(resolveLocale(undefined, 'en')).toBe('en');
    expect(resolveLocale(undefined, undefined)).toBe(DEFAULT_LOCALE);
  });

  it('translates keys with parameter interpolation in both locales', () => {
    expect(translate('zh-CN', 'projects.membersCount', { count: 5 })).toBe('5 人');
    expect(translate('en', 'projects.membersCount', { count: 5 })).toBe('5 members');
    expect(translate('en', 'projects.membersCount', { count: 1 })).toBe('1 member');
    expect(translate('en', 'projects.progressRatio', { completed: 3, total: 8 })).toBe('Progress 3/8');
  });
});

import { englishError } from '../../src/shared/i18n/errors';
import { statusLabel } from '../../src/shared/i18n/status';
import { enMessages, zhCNMessages, type MessageKey } from '../../src/shared/i18n/messages';
it('keeps placeholders aligned and English messages free of untranslated Chinese', () => {
  for (const key of Object.keys(enMessages) as MessageKey[]) {
    const fields = (s: string) => s.match(/\{\w+\}/g)?.sort() ?? [];
    expect(fields(enMessages[key]), key).toEqual(fields(zhCNMessages[key]));
    if (!['app.localeSwitchTo', 'app.localeShort'].includes(key))
      expect(enMessages[key], key).not.toMatch(/\p{Script=Han}/u);
  }
});
it('localizes built-in values and keeps custom names intact', () => {
  expect(statusLabel('已完成', (key) => translate('en', key))).toBe('Done');
  expect(statusLabel('客户验收', (key) => translate('en', key))).toBe('客户验收');
  expect(englishError('必填字段「负责人」不能为空')).toBe('“Assignee” is required.');
  expect(englishError('字段「预算」仅支持有效数字')).toBe('Enter a valid number for “预算”.');
  expect(englishError('登录失败，请检查凭据或稍后再试。')).toContain('Sign-in failed');
  expect(englishError('不支持的附件文件类型')).toBe('Unsupported attachment type.');
  expect(englishError('附件扩展名与文件内容不匹配')).toBe('File extension does not match its contents.');
  expect(englishError('单个工作项最多上传 20 个附件')).toBe('An item can have up to 20 attachments.');
});
