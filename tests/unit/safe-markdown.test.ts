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

test.each([
  ['<!-- [注释](https://example.com) -->', '&lt;!-- [注释](https://example.com) --&gt;'],
  ['<!-- 说明\n# [注释](https://example.com)\n-->', '&lt;!-- 说明\n# [注释](https://example.com)\n--&gt;'],
  [
    '<span\n title="[属性](https://example.com)"\n>原文</span>',
    '&lt;span\n title=&quot;[属性](https://example.com)&quot;\n&gt;原文&lt;/span&gt;',
  ],
])('renders HTML comments and multiline tags literally (%s)', (source, escaped) => {
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source: source + ' **后续**' }));

  expect(html).toBe('<div><p>' + escaped + ' <strong>后续</strong></p></div>');
});

test('does not close Markdown emphasis on a delimiter inside an HTML comment', () => {
  const source = '**前缀 <!-- ** [注释](https://example.com) --> [正文](https://example.com/docs)';
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('**前缀 &lt;!-- ** [注释](https://example.com) --&gt; <a href="https://example.com/docs"');
  expect(html).toContain('>正文</a>');
  expect(html).not.toContain('<strong>');
});

test('renders raw tags with underscores in their names literally', () => {
  const source = '<data_tag title="[属性](https://example.com)">原文</data_tag>';
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toBe(
    '<div><p>&lt;data_tag title=&quot;[属性](https://example.com)&quot;&gt;原文&lt;/data_tag&gt;</p></div>',
  );
});

test('preserves inline code precedence over raw HTML comments', () => {
  const source = '`<!--` [正文](https://example.com/docs)';
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('<code>&lt;!--</code> <a href="https://example.com/docs"');
  expect(html).toContain('>正文</a>');
});

test('renders rejected links with nested parentheses literally', () => {
  const source = '[**标签**](javascript:void(encodeURIComponent(alert(1))))';
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toBe('<div><p>' + source + '</p></div>');
});

test('renders safe URLs with balanced parentheses and leaves nearby Markdown active', () => {
  const source = 'a < b [示例](https://example.com/doc(a(b))) **后续**';
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('a &lt; b <a href="https://example.com/doc(a(b))"');
  expect(html).toContain('>示例</a> <strong>后续</strong>');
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
