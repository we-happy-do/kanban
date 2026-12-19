// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { WorkItemComment } from '@/server/work-items/comments';
import { CommentBody } from '@/ui/item-detail/comment-body';
import { DeletedAttachmentUrlsProvider, isSafeMarkdownHref, SafeMarkdown } from '@/ui/item-detail/safe-markdown';
import { UI_IDS, makeMember } from '../support/ui-fixtures';

const renderMd = (source: string, props: Partial<Parameters<typeof SafeMarkdown>[0]> = {}) =>
  render(<SafeMarkdown source={source} {...props} />).container;

const [p1, p2, a1, u1] = [
  UI_IDS.project,
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  UI_IDS.user,
];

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
  const root = renderMd(source, { className: 'preview' });

  expect(root.querySelector('div.preview')).not.toBeNull();
  expect(root.querySelector('h1')).toHaveTextContent('一级');
  expect(root.querySelector('h2')).toHaveTextContent('二级');
  expect(root.querySelector('h3')).toHaveTextContent('三级');
  expect(root.querySelector('strong')).toHaveTextContent('粗体');
  expect(root.querySelector('em')).toHaveTextContent('斜体');
  expect(root.querySelector('del')).toHaveTextContent('删除线');
  expect(root.querySelector('p code')).toHaveTextContent('<tag>');
  expect(root.querySelector('pre[tabindex="0"] code.language-ts')?.textContent?.trim()).toBe('const value = "<tag>";');
  expect(Array.from(root.querySelectorAll('ul li')).map((n) => n.textContent)).toEqual(['第一项', '第二项']);
  expect(Array.from(root.querySelectorAll('ol li')).map((n) => n.textContent)).toEqual(['第一步', '第二步']);
  expect(root.querySelector('blockquote p')).toHaveTextContent('引用');
  const link = root.querySelector('a');
  expect(link).toHaveAttribute('href', 'https://example.com');
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  expect(link).toHaveTextContent('示例');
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
  const root = renderMd(source);
  for (const literal of [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<span title="**保留标记**">原文</span>',
    '<img src=x onerror=alert(2)>',
  ]) {
    expect(root.textContent).toContain(literal);
  }
  expect(root.querySelector('script, img, a, strong')).toBeNull();
  expect(root.innerHTML).not.toMatch(/<[^>]*\s(?:onerror\s*=|href\s*=\s*["'](?:javascript|data):)/i);
});

test.each([
  ['<!-- [注释](https://example.com) -->', /<!-- \[注释\]\(https:\/\/example\.com\) -->/],
  ['<!-- 说明\n# [注释](https://example.com)\n-->', /<!-- 说明\n# \[注释\]\(https:\/\/example\.com\)\n-->/],
  [
    '<span\n title="[属性](https://example.com)"\n>原文</span>',
    /<span\n ?title="\[属性\]\(https:\/\/example\.com\)"\n>原文<\/span>/,
  ],
])('renders HTML comments and multiline tags literally (%s)', (source, expectedPattern) => {
  const root = renderMd(`${source} **后续**`);
  expect(root.textContent).toMatch(expectedPattern);
  expect(root.querySelector('strong')).toHaveTextContent('后续');
  expect(root.querySelector('a')).toBeNull();
});

test('does not close Markdown emphasis on a delimiter inside an HTML comment', () => {
  const root = renderMd('**前缀 <!-- ** [注释](https://example.com) --> [正文](https://example.com/docs)');
  expect(root.textContent).toContain('**前缀 <!-- ** [注释](https://example.com) -->');
  expect(root.querySelector('strong')).toBeNull();
  const links = root.querySelectorAll('a');
  expect(links).toHaveLength(1);
  expect(links[0]).toHaveAttribute('href', 'https://example.com/docs');
  expect(links[0]).toHaveTextContent('正文');
});

test('renders raw tags with underscores in their names literally', () => {
  const root = renderMd('<data_tag title="[属性](https://example.com)">原文</data_tag>');
  expect(root.textContent).toContain('<data_tag title="[属性](https://example.com)">原文</data_tag>');
  expect(root.querySelector('a')).toBeNull();
  expect(root.innerHTML).not.toMatch(/<(?:a|data_tag)\b/i);
});

test('preserves inline code precedence over raw HTML comments', () => {
  const root = renderMd('`<!--` [正文](https://example.com/docs)');
  expect(root.querySelector('code')).toHaveTextContent('<!--');
  const link = root.querySelector('a');
  expect(link).toHaveAttribute('href', 'https://example.com/docs');
  expect(link).toHaveTextContent('正文');
});

test('renders rejected links with nested parentheses as non-clickable text', () => {
  const root = renderMd('[**标签**](javascript:void(encodeURIComponent(alert(1))))');
  expect(root.textContent).toContain('标签');
  expect(root.querySelector('a')).toBeNull();
  expect(root.innerHTML).not.toMatch(/href\s*=\s*["']javascript:/i);
});

test('renders safe URLs with balanced parentheses and leaves nearby Markdown active', () => {
  const root = renderMd('a < b [示例](https://example.com/doc(a(b))) **后续**');
  expect(root.textContent).toContain('a < b');
  const link = root.querySelector('a');
  expect(link).toHaveAttribute('href', 'https://example.com/doc(a(b))');
  expect(link).toHaveTextContent('示例');
  expect(root.querySelector('strong')).toHaveTextContent('后续');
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
  const root = renderMd(source);

  expect(root.querySelector('div.item-md-table-scroll[tabindex="0"] table')).not.toBeNull();
  expect(root.querySelector('th')).toHaveTextContent('字段名');
  expect(root.querySelector('td code')).toHaveTextContent('out_trade_no');
  expect(root.querySelector('input[type="checkbox"][aria-label="已完成任务项"]')).toBeChecked();
  expect(root.querySelector('input[type="checkbox"][aria-label="未完成任务项"]')).toBeDisabled();
  expect(root.querySelector('li ul li')).toHaveTextContent('嵌套子项');
  const autoLink = root.querySelector('a');
  expect(autoLink).toHaveAttribute('href', 'https://example.com/auto');
  expect(autoLink).toHaveAttribute('target', '_blank');
  expect(autoLink).toHaveAttribute('rel', 'noopener noreferrer');
  expect(autoLink).toHaveTextContent('https://example.com/auto');
});

test('blocks_mailto_autolinks_and_urls_inside_escaped_html', () => {
  const root = renderMd(
    [
      '联系 user@example.com 获取支持',
      '<span title="https://evil.com">内联标签</span>',
      '<!-- https://evil.com/comment -->',
      '<data_tag href="https://evil.com/data">自定义标签</data_tag>',
    ].join('\n\n'),
  );
  for (const literal of [
    'user@example.com',
    '<span title="https://evil.com">内联标签</span>',
    '<!-- https://evil.com/comment -->',
    '<data_tag href="https://evil.com/data">自定义标签</data_tag>',
  ]) {
    expect(root.textContent).toContain(literal);
  }
  expect(root.querySelector('a')).toBeNull();
  expect(root.innerHTML).not.toContain('mailto:');
});

test('does_not_skip_html_masking_on_mismatched_cross_paragraph_or_escaped_backticks', () => {
  for (const src of [
    '`unclosed <data_tag href="https://evil.com/mismatch">x</data_tag> ``',
    '`unclosed\n\n<data_tag href="https://evil.com/para">x</data_tag> `',
    '`unclosed\n   \t\n<data_tag href="https://evil.com/blank">x</data_tag> `',
    '\\`<data_tag href="https://evil.com/escaped">x</data_tag>\\`',
  ]) {
    const r = renderMd(src);
    expect(r.querySelector('a'), `source: ${src}`).toBeNull();
    expect(r.textContent, `source: ${src}`).toContain('<data_tag href="https://evil.com/');
  }

  const validCode = renderMd('``<data_tag href="https://example.com">`code`</data_tag>``');
  expect(validCode.querySelector('code')).toHaveTextContent('<data_tag href="https://example.com">`code`</data_tag>');
  expect(validCode.querySelector('a')).toBeNull();
});

test('renders_code_block_copy_button_outside_pre_element', () => {
  const root = renderMd(['```ts', 'const answer = 42;', '```'].join('\n'));
  expect(root.querySelector('.item-md-code-wrap .item-md-code-bar')).toHaveTextContent('ts');
  expect(root.querySelector('.item-md-code-bar button[type="button"]')?.textContent).toContain('复制');
  const pre = root.querySelector('pre');
  expect(pre).not.toBeNull();
  expect(pre?.querySelector('button')).toBeNull();
  expect(pre?.textContent).toContain('const answer = 42;');
});

test('restores_raw_html_inside_indented_and_list_nested_code_blocks', () => {
  const root = renderMd(
    [
      '    <script>alert(1)</script>',
      '    <!-- indented comment -->',
      '',
      '- 列表步骤',
      '',
      '  ```html',
      '  <div title="demo">nested</div>',
      '  ```',
    ].join('\n'),
  );
  expect(root.textContent).toContain('<script>alert(1)</script>');
  expect(root.textContent).toContain('<!-- indented comment -->');
  expect(root.textContent).toContain('<div title="demo">nested</div>');
  expect(root.innerHTML).not.toContain('\uE000');
  expect(root.innerHTML).not.toContain('RAWHTML');
  expect(root.querySelector('script')).toBeNull();
});

test('neutralizes_inline_and_reference_images', () => {
  const root = renderMd(
    [
      '![内联图](https://evil.com/inline.png)',
      '',
      '![引用图][img-ref]',
      '',
      '[img-ref]: https://evil.com/tracker.png',
    ].join('\n'),
  );
  expect(root.textContent).toContain('内联图');
  expect(root.textContent).toContain('引用图');
  expect(root.querySelector('img')).toBeNull();
  expect(root.innerHTML).not.toContain('evil.com');
});

test('blocks_autolinks_inside_colon_namespaced_tags', () => {
  const root = renderMd('<doc:note href="https://example.com/docs">说明</doc:note>');
  expect(root.textContent).toContain('<doc:note href="https://example.com/docs">说明</doc:note>');
  expect(root.querySelector('a')).toBeNull();
});

test('does_not_swallow_following_body_when_quoted_tilde_fence_contains_unclosed_comment', () => {
  const root = renderMd(['> ~~~', '> <!-- unclosed comment', '> ~~~', '', '后续正文'].join('\n'));
  const pre = root.querySelector('pre');
  expect(pre).not.toBeNull();
  expect(pre?.textContent).toContain('<!-- unclosed comment');
  expect(pre?.textContent).not.toContain('后续正文');
  expect(root.querySelector('p')).toHaveTextContent('后续正文');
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

test('degrades_same_project_attachment_image_to_span_without_attachmentProjectId', () => {
  const root = renderMd(`![截图](/projects/${p1}/attachments/${a1})`);
  expect(root.querySelector('span')).toHaveTextContent('截图');
  expect(root.querySelector('img')).toBeNull();
});

test('renders_same_project_attachment_image_when_attachmentProjectId_matches', () => {
  const root = renderMd(`![截图](/projects/${p1}/attachments/${a1})`, {
    attachmentProjectId: p1,
    onPreviewImage: () => {},
  });
  expect(
    root.querySelector(`button[type="button"] img[src="/projects/${p1}/attachments/${a1}"][alt="截图"]`),
  ).not.toBeNull();
});

test('degrades_cross_project_query_external_and_data_images_to_span', () => {
  const root = renderMd(
    [
      `![越权](/projects/${p2}/attachments/${a1})`,
      `![参数](/projects/${p1}/attachments/${a1}?download=1)`,
      '![外链](https://evil.example/x.png)',
      '![内联](data:image/png;base64,AA==)',
    ].join('\n\n'),
    { attachmentProjectId: p1 },
  );
  const spanTexts = Array.from(root.querySelectorAll('span')).map((el) => el.textContent);
  for (const label of ['越权', '参数', '外链', '内联']) {
    expect(spanTexts).toContain(label);
  }
  expect(root.querySelector('img')).toBeNull();
  expect(root.innerHTML).not.toContain('evil.example');
  expect(root.innerHTML).not.toContain('data:image');
});

test('keeps_markdown_links_restricted_to_external_http_urls_even_with_attachmentProjectId', () => {
  const root = renderMd(`[附件链接](/projects/${p1}/attachments/${a1})`, { attachmentProjectId: p1 });
  expect(root.textContent).toContain('附件链接');
  expect(root.querySelector('a')).toBeNull();
});

test('comment_body_highlights_mentions_and_renders_only_same_project_images', () => {
  const comment: WorkItemComment = {
    id: '55555555-5555-4555-8555-555555555555',
    projectId: p1,
    itemId: UI_IDS.item,
    author: { id: u1, displayName: '成员' },
    body: `请 @成员 查看 ![复现](/projects/${p1}/attachments/${a1}) 越权 ![越权](/projects/${p2}/attachments/${a1}) 外链 ![外链](https://evil.example/x.png) <script>alert(1)</script>`,
    mentionedUserIds: [u1],
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
  const root = render(
    <CommentBody
      projectId={p1}
      comment={comment}
      members={[makeMember({ id: u1, displayName: '成员', role: 'member' })]}
      onPreviewImage={() => {}}
    />,
  ).container;
  expect(root.querySelector('span.item-comment-mention')).toHaveTextContent('@成员');
  expect(root.querySelectorAll('img')).toHaveLength(1);
  expect(root.querySelector(`img[src="/projects/${p1}/attachments/${a1}"][alt="复现"]`)).not.toBeNull();
  expect(root.textContent).toContain(`![越权](/projects/${p2}/attachments/${a1})`);
  expect(root.textContent).toContain('![外链](https://evil.example/x.png)');
  expect(root.textContent).toContain('<script>alert(1)</script>');
  expect(root.querySelector('script')).toBeNull();
});

test('renders_deleted_attachment_fallback_immediately_when_marked_deleted_in_context', () => {
  const deletedUrl = `/projects/${p1}/attachments/${a1}`;
  const root = render(
    <DeletedAttachmentUrlsProvider urls={new Set([deletedUrl])}>
      <SafeMarkdown source={`![已删截图](${deletedUrl})`} attachmentProjectId={p1} />
    </DeletedAttachmentUrlsProvider>,
  ).container;
  expect(root.textContent).toContain('图片已删除或无法加载（已删截图）');
  expect(root.querySelector('img')).toBeNull();
});
