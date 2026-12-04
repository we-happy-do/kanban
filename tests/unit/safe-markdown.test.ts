import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { isSafeMarkdownHref, SafeMarkdown } from '../../src/ui/item-detail/safe-markdown';

test('renders_headings_lists_code_blockquote_and_inline_emphasis', () => {
  const source = [
    '# 一级',
    '## 二级',
    '### 三级',
    '**粗体**、*斜体*、~~删除线~~、`<tag>`',
    '',
    '```ts',
    'const value = "<tag>";',
    '```',
    '- 第一项',
    '- 第二项',
    '1. 第一步',
    '2. 第二步',
    '> 引用',
    '[示例](https://example.com)',
  ].join('\n');
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source, className: 'preview' }));

  expect(html).toContain('<div class="preview">');
  expect(html).toContain('<h1>一级</h1><h2>二级</h2><h3>三级</h3>');
  expect(html).toContain('<strong>粗体</strong>、<em>斜体</em>、<del>删除线</del>、<code>&lt;tag&gt;</code>');
  expect(html).toContain('<pre><code>const value = &quot;&lt;tag&gt;&quot;;</code></pre>');
  expect(html).toContain('<ul><li>第一项</li><li>第二项</li></ul>');
  expect(html).toContain('<ol><li>第一步</li><li>第二步</li></ol>');
  expect(html).toContain('<blockquote>引用</blockquote>');
  expect(html).toMatch(
    /<a\b(?=[^>]*href="https:\/\/example\.com")(?=[^>]*target="_blank")(?=[^>]*rel="noopener noreferrer")[^>]*>示例<\/a>/,
  );
});

test('neutralizes_raw_html_and_dangerous_link_protocols', () => {
  const source = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<span title="**保留标记**">原文</span>',
    '[click](javascript:alert(1))',
    '[x](data:text/html,<script>)',
    '```',
    '**保持原文**',
    '<img src=x onerror=alert(2)>',
  ].join('\n');
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(html).toContain('&lt;span title=&quot;**保留标记**&quot;&gt;原文&lt;/span&gt;');
  expect(html).toContain('[click](javascript:alert(1))');
  expect(html).toContain('[x](data:text/html,&lt;script&gt;)');
  expect(html).toContain('```\n**保持原文**\n&lt;img src=x onerror=alert(2)&gt;');
  expect(html).not.toMatch(/<(?:script|img|a|pre|strong)\b/i);
  expect(html).not.toMatch(/<[^>]*\s(?:onerror\s*=|href\s*=\s*["'](?:javascript|data):)/i);
});

test.each(['http://example.com', 'https://example.com/docs', 'HTTPS://example.com'])('allows %s as a link', (href) => {
  expect(isSafeMarkdownHref(href)).toBe(true);
});

test.each([
  'javascript:alert(1)',
  'data:text/html,<script>',
  'vbscript:foo',
  '//evil.com',
  'https:',
  'https:example.com',
  'https:///example.com',
  'https://',
  'https://exa mple.com',
  'https://example.com\n',
  'ftp://example.com',
  'bad url',
])('rejects %s as a link', (href) => {
  expect(isSafeMarkdownHref(href)).toBe(false);
});
