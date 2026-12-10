import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { ProjectMember } from '../../src/server/projects/access';
import type { WorkItemComment } from '../../src/server/work-items/comments';
import { CommentBody } from '../../src/ui/item-detail/comment-body';
import {
  DeletedAttachmentUrlsProvider,
  isSafeMarkdownHref,
  SafeMarkdown,
} from '../../src/ui/item-detail/safe-markdown';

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
    '',
    '[示例](https://example.com)',
  ].join('\n');
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source, className: 'preview' }));

  expect(html).toContain('<div class="preview">');
  expect(html).toContain('<h1>一级</h1>');
  expect(html).toContain('<h2>二级</h2>');
  expect(html).toContain('<h3>三级</h3>');
  expect(html).toContain('<strong>粗体</strong>、<em>斜体</em>、<del>删除线</del>、<code>&lt;tag&gt;</code>');
  expect(html).toMatch(
    /<pre tabindex="0"><code[^>]*class="language-ts"[^>]*>const value = &quot;&lt;tag&gt;&quot;;\n?<\/code><\/pre>/,
  );
  expect(html).toMatch(/<ul>\s*<li>第一项<\/li>\s*<li>第二项<\/li>\s*<\/ul>/);
  expect(html).toMatch(/<ol>\s*<li>第一步<\/li>\s*<li>第二步<\/li>\s*<\/ol>/);
  expect(html).toMatch(/<blockquote>\s*<p>引用<\/p>\s*<\/blockquote>/);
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
  expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;');
  expect(html).not.toMatch(/<(?:script|img|a|strong)\b/i);
  expect(html).not.toMatch(/<[^>]*\s(?:onerror\s*=|href\s*=\s*["'](?:javascript|data):)/i);
});

test.each([
  ['<!-- [注释](https://example.com) -->', /&lt;!-- \[注释\]\(https:\/\/example\.com\) --&gt;/],
  ['<!-- 说明\n# [注释](https://example.com)\n-->', /&lt;!-- 说明\n# \[注释\]\(https:\/\/example\.com\)\n--&gt;/],
  [
    '<span\n title="[属性](https://example.com)"\n>原文</span>',
    /&lt;span\n ?title=&quot;\[属性\]\(https:\/\/example\.com\)&quot;\n&gt;原文&lt;\/span&gt;/,
  ],
])('renders HTML comments and multiline tags literally (%s)', (source, escaped) => {
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source: source + ' **后续**' }));

  expect(html).toMatch(escaped);
  expect(html).toContain('<strong>后续</strong>');
  expect(html).not.toMatch(/<a\b/i);
});

test('does not close Markdown emphasis on a delimiter inside an HTML comment', () => {
  const source = '**前缀 <!-- ** [注释](https://example.com) --> [正文](https://example.com/docs)';
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('**前缀 &lt;!-- ** [注释](https://example.com) --&gt; <a href="https://example.com/docs"');
  expect(html).toContain('>正文</a>');
  expect(html).not.toContain('<strong>');
  expect(html.match(/<a\b/g)).toHaveLength(1);
});

test('renders raw tags with underscores in their names literally', () => {
  const source = '<data_tag title="[属性](https://example.com)">原文</data_tag>';
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('&lt;data_tag title=&quot;[属性](https://example.com)&quot;&gt;原文&lt;/data_tag&gt;');
  expect(html).not.toMatch(/<(?:a|data_tag)\b/i);
});

test('preserves inline code precedence over raw HTML comments', () => {
  const source = '`<!--` [正文](https://example.com/docs)';
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('<code>&lt;!--</code> <a href="https://example.com/docs"');
  expect(html).toContain('>正文</a>');
});

test('renders rejected links with nested parentheses as non-clickable text', () => {
  const source = '[**标签**](javascript:void(encodeURIComponent(alert(1))))';
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('标签');
  expect(html).not.toMatch(/<a\b/i);
  expect(html).not.toMatch(/href\s*=\s*["']javascript:/i);
});

test('renders safe URLs with balanced parentheses and leaves nearby Markdown active', () => {
  const source = 'a < b [示例](https://example.com/doc(a(b))) **后续**';
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('a &lt; b <a href="https://example.com/doc(a(b))"');
  expect(html).toContain('>示例</a> <strong>后续</strong>');
});

test('renders_gfm_tables_task_lists_and_nested_lists', () => {
  const source = [
    '| 字段名 | 类型 | 说明 |',
    '| --- | --- | --- |',
    '| `out_trade_no` | string | 商户订单号 |',
    '',
    '- [x] 已完成任务',
    '- [ ] 待处理任务',
    '',
    '- 父级列表',
    '  - 嵌套子项',
    '',
    '访问 https://example.com/auto 获取文档',
  ].join('\n');
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('<div class="item-md-table-scroll" tabindex="0"><table>');
  expect(html).toContain('<th>字段名</th>');
  expect(html).toContain('<td><code>out_trade_no</code></td>');
  expect(html).toMatch(/<input\b[^>]*type="checkbox"[^>]*aria-label="已完成任务项"[^>]*checked=""[^>]*\/>/);
  expect(html).toMatch(/<input\b[^>]*type="checkbox"[^>]*disabled=""[^>]*aria-label="未完成任务项"[^>]*\/>/);
  expect(html).toMatch(
    /<li>\s*(?:<p>)?父级列表(?:<\/p>)?[\s\S]*<ul>[\s\S]*<li>嵌套子项<\/li>[\s\S]*<\/ul>[\s\S]*<\/li>/,
  );
  expect(html).toMatch(
    /<a\b(?=[^>]*href="https:\/\/example\.com\/auto")(?=[^>]*target="_blank")(?=[^>]*rel="noopener noreferrer")[^>]*>https:\/\/example\.com\/auto<\/a>/,
  );
});

test('blocks_mailto_autolinks_and_urls_inside_escaped_html', () => {
  const source = [
    '联系 user@example.com 获取支持',
    '<span title="https://evil.com">内联标签</span>',
    '<!-- https://evil.com/comment -->',
    '<data_tag href="https://evil.com/data">自定义标签</data_tag>',
  ].join('\n\n');
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('user@example.com');
  expect(html).toContain('&lt;span title=&quot;https://evil.com&quot;&gt;内联标签&lt;/span&gt;');
  expect(html).toContain('&lt;!-- https://evil.com/comment --&gt;');
  expect(html).toContain('&lt;data_tag href=&quot;https://evil.com/data&quot;&gt;自定义标签&lt;/data_tag&gt;');
  expect(html).not.toMatch(/<a\b/i);
  expect(html).not.toContain('mailto:');
});

test('does_not_skip_html_masking_on_mismatched_cross_paragraph_or_escaped_backticks', () => {
  const cases = [
    '`unclosed <data_tag href="https://evil.com/mismatch">x</data_tag> ``',
    '`unclosed\n\n<data_tag href="https://evil.com/para">x</data_tag> `',
    '`unclosed\n   \t\n<data_tag href="https://evil.com/blank">x</data_tag> `',
    '\\`<data_tag href="https://evil.com/escaped">x</data_tag>\\`',
  ];

  for (const source of cases) {
    const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));
    expect(html, `source: ${source}`).not.toMatch(/<a\b/i);
    expect(html, `source: ${source}`).toContain('&lt;data_tag href=&quot;https://evil.com/');
  }

  // Valid double-backtick inline code span containing a single backtick must still be preserved as code.
  const validCode = renderToStaticMarkup(
    createElement(SafeMarkdown, { source: '``<data_tag href="https://example.com">`code`</data_tag>``' }),
  );
  expect(validCode).toContain(
    '<code>&lt;data_tag href=&quot;https://example.com&quot;&gt;`code`&lt;/data_tag&gt;</code>',
  );
  expect(validCode).not.toMatch(/<a\b/i);
});

test('renders_code_block_copy_button_outside_pre_element', () => {
  const source = ['```ts', 'const answer = 42;', '```'].join('\n');
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('<div class="item-md-code-wrap">');
  expect(html).toContain('<div class="item-md-code-bar">');
  expect(html).toContain('>ts<');
  expect(html).toMatch(/<button\b[^>]*type="button"[^>]*>[\s\S]*复制[\s\S]*<\/button>/);
  const preMatch = html.match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/);
  expect(preMatch).not.toBeNull();
  expect(preMatch![1]).not.toContain('<button');
  expect(preMatch![1]).toContain('const answer = 42;');
});

test('restores_raw_html_inside_indented_and_list_nested_code_blocks', () => {
  const source = [
    '    <script>alert(1)</script>',
    '    <!-- indented comment -->',
    '',
    '- 列表步骤',
    '',
    '  ```html',
    '  <div title="demo">nested</div>',
    '  ```',
  ].join('\n');
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).toContain('&lt;!-- indented comment --&gt;');
  expect(html).toContain('&lt;div title=&quot;demo&quot;&gt;nested&lt;/div&gt;');
  expect(html).not.toContain('\uE000');
  expect(html).not.toContain('RAWHTML');
  expect(html).not.toMatch(/<script\b/i);
});

test('neutralizes_inline_and_reference_images', () => {
  const source = [
    '![内联图](https://evil.com/inline.png)',
    '',
    '![引用图][img-ref]',
    '',
    '[img-ref]: https://evil.com/tracker.png',
  ].join('\n');
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('内联图');
  expect(html).toContain('引用图');
  expect(html).not.toMatch(/<img\b/i);
  expect(html).not.toContain('evil.com');
});

test('blocks_autolinks_inside_colon_namespaced_tags', () => {
  const source = '<doc:note href="https://example.com/docs">说明</doc:note>';
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  expect(html).toContain('&lt;doc:note href=&quot;https://example.com/docs&quot;&gt;说明&lt;/doc:note&gt;');
  expect(html).not.toMatch(/<a\b/i);
});

test('does_not_swallow_following_body_when_quoted_tilde_fence_contains_unclosed_comment', () => {
  const source = ['> ~~~', '> <!-- unclosed comment', '> ~~~', '', '后续正文'].join('\n');
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source }));

  const preMatch = html.match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/);
  expect(preMatch).not.toBeNull();
  expect(preMatch![1]).toContain('&lt;!-- unclosed comment');
  expect(preMatch![1]).not.toContain('后续正文');
  expect(html).toContain('<p>后续正文</p>');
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
  'mailto:user@example.com',
])('rejects %s as a link', (href) => {
  expect(isSafeMarkdownHref(href)).toBe(false);
});

const p1 = '11111111-1111-4111-8111-111111111111';
const p2 = '22222222-2222-4222-8222-222222222222';
const a1 = '33333333-3333-4333-8333-333333333333';
const u1 = '44444444-4444-4444-8444-444444444444';

test('degrades_same_project_attachment_image_to_span_without_attachmentProjectId', () => {
  const html = renderToStaticMarkup(
    createElement(SafeMarkdown, { source: `![截图](/projects/${p1}/attachments/${a1})` }),
  );

  expect(html).toContain('<span>截图</span>');
  expect(html).not.toMatch(/<img\b/i);
});

test('renders_same_project_attachment_image_when_attachmentProjectId_matches', () => {
  const html = renderToStaticMarkup(
    createElement(SafeMarkdown, {
      source: `![截图](/projects/${p1}/attachments/${a1})`,
      attachmentProjectId: p1,
      onPreviewImage: () => {},
    }),
  );

  expect(html).toMatch(new RegExp(`<img\\b(?=[^>]*src="/projects/${p1}/attachments/${a1}")(?=[^>]*alt="截图")[^>]*>`));
  expect(html).toMatch(/<button\b[^>]*type="button"[^>]*>[\s\S]*<img\b[\s\S]*<\/button>/);
});

test('degrades_cross_project_query_external_and_data_images_to_span', () => {
  const source = [
    `![越权](/projects/${p2}/attachments/${a1})`,
    '',
    `![参数](/projects/${p1}/attachments/${a1}?download=1)`,
    '',
    '![外链](https://evil.example/x.png)',
    '',
    '![内联](data:image/png;base64,AA==)',
  ].join('\n');
  const html = renderToStaticMarkup(createElement(SafeMarkdown, { source, attachmentProjectId: p1 }));

  expect(html).toContain('<span>越权</span>');
  expect(html).toContain('<span>参数</span>');
  expect(html).toContain('<span>外链</span>');
  expect(html).toContain('<span>内联</span>');
  expect(html).not.toMatch(/<img\b/i);
  expect(html).not.toContain('evil.example');
  expect(html).not.toContain('data:image');
});

test('keeps_markdown_links_restricted_to_external_http_urls_even_with_attachmentProjectId', () => {
  const html = renderToStaticMarkup(
    createElement(SafeMarkdown, {
      source: `[附件链接](/projects/${p1}/attachments/${a1})`,
      attachmentProjectId: p1,
    }),
  );

  expect(html).toContain('附件链接');
  expect(html).not.toMatch(/<a\b/i);
});

test('comment_body_highlights_mentions_and_renders_only_same_project_images', () => {
  const members: ProjectMember[] = [{ id: u1, displayName: '成员', role: 'member', active: true, assignable: true }];
  const comment: WorkItemComment = {
    id: '55555555-5555-4555-8555-555555555555',
    projectId: p1,
    itemId: '66666666-6666-4666-8666-666666666666',
    author: { id: u1, displayName: '成员' },
    body: `请 @成员 查看 ![复现](/projects/${p1}/attachments/${a1}) 越权 ![越权](/projects/${p2}/attachments/${a1}) 外链 ![外链](https://evil.example/x.png) <script>alert(1)</script>`,
    mentionedUserIds: [u1],
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
  const html = renderToStaticMarkup(
    createElement(CommentBody, {
      projectId: p1,
      comment,
      members,
      onPreviewImage: () => {},
    }),
  );

  expect(html).toContain('<span class="item-comment-mention">@成员</span>');
  expect(html).toMatch(new RegExp(`<img\\b(?=[^>]*src="/projects/${p1}/attachments/${a1}")(?=[^>]*alt="复现")[^>]*>`));
  expect(html.match(/<img\b/gi)).toHaveLength(1);
  expect(html).toContain(`![越权](/projects/${p2}/attachments/${a1})`);
  expect(html).toContain('![外链](https://evil.example/x.png)');
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).not.toMatch(/<script\b/i);
});

test('renders_deleted_attachment_fallback_immediately_when_marked_deleted_in_context', () => {
  const deletedUrl = `/projects/${p1}/attachments/${a1}`;
  const html = renderToStaticMarkup(
    createElement(
      DeletedAttachmentUrlsProvider,
      { urls: new Set([deletedUrl]) },
      createElement(SafeMarkdown, {
        source: `![已删截图](${deletedUrl})`,
        attachmentProjectId: p1,
      }),
    ),
  );

  expect(html).toContain('图片已删除或无法加载（已删截图）');
  expect(html).not.toMatch(/<img\b/i);
});
