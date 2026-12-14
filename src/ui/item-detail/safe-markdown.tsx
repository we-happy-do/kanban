'use client';

import { Check, Copy, ImageOff } from 'lucide-react';
import {
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { parseSameProjectAttachmentUrl } from '@/shared/attachments';
import type { Id } from '@/shared/contracts';
import { useLocale } from '@/ui/i18n/locale-context';

const DeletedAttachmentUrlsContext = createContext<ReadonlySet<string> | null>(null);

export function DeletedAttachmentUrlsProvider({
  urls,
  children,
}: {
  urls: ReadonlySet<string>;
  children?: ReactNode;
}): ReactElement {
  return <DeletedAttachmentUrlsContext.Provider value={urls}>{children}</DeletedAttachmentUrlsContext.Provider>;
}

const tagStartPattern = /<\/?[a-zA-Z][a-zA-Z0-9_.:-]*(?=[\s/>])/y;
const fenceOpenPattern = /^((?:[ \t]*>[ \t]?)*) {0,3}(`{3,}|~{3,})/;

function stripBlockquotePrefix(line: string, depth: number): string | null {
  let rest = line;
  for (let i = 0; i < depth; i++) {
    const match = rest.match(/^[ \t]*>[ \t]?/);
    if (!match) return null;
    rest = rest.slice(match[0].length);
  }
  return rest;
}

interface MdastNode {
  type: string;
  value?: string;
  url?: string;
  alt?: string;
  children?: MdastNode[];
}

export function isSafeMarkdownHref(raw: string): boolean {
  if (!/^https?:\/\/[^/\\\s]/i.test(raw) || /[\s\\]/.test(raw)) return false;
  try {
    const { protocol } = new URL(raw);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function rawHtmlEnd(source: string, start: number): number | undefined {
  if (source.startsWith('<!--', start)) {
    const end = source.indexOf('-->', start + 4);
    return end === -1 ? source.length : end + 3;
  }

  tagStartPattern.lastIndex = start;
  if (!tagStartPattern.test(source)) return;

  let quote = '';
  for (let index = tagStartPattern.lastIndex; index < source.length; index++) {
    const character = source[index];
    if (quote) {
      if (character === quote) quote = '';
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '>') {
      return index + 1;
    } else if (character === '<') {
      return undefined;
    }
  }
  return undefined;
}

function chooseSentinel(source: string): string {
  let token = '\uE000RAWHTML';
  while (source.includes(token)) token += 'X';
  return token;
}

function findInlineCodeClose(source: string, start: number, tickLength: number): number {
  let pos = start;
  while (pos < source.length) {
    if (source[pos] === '\n') {
      let probe = pos + 1;
      while (probe < source.length && (source[probe] === ' ' || source[probe] === '\t')) probe++;
      if (probe < source.length && source[probe] === '\n') {
        return -1;
      }
      pos += 1;
      continue;
    }

    if (source[pos] === '`') {
      let runEnd = pos;
      while (runEnd < source.length && source[runEnd] === '`') runEnd++;
      if (runEnd - pos === tickLength) {
        return runEnd;
      }
      pos = runEnd;
      continue;
    }

    pos += 1;
  }
  return -1;
}

/**
 * Replaces raw HTML tags (including underscore tag names like `<data_tag>`) and
 * single/multiline HTML comments outside code fences and inline code spans with
 * opaque placeholders so CommonMark and remark-gfm never parse emphasis or
 * autolinks inside them. Placeholders are restored as literal text nodes in the
 * remark AST.
 */
function maskRawHtmlOutsideCode(source: string): { masked: string; placeholders: Map<string, string> } {
  const normalized = source.replace(/\r\n?/g, '\n');
  const placeholders = new Map<string, string>();
  const sentinel = chooseSentinel(normalized);
  let result = '';
  let index = 0;
  let inFence: { char: string; length: number; quoteDepth: number } | null = null;
  let lineStart = true;

  while (index < normalized.length) {
    if (lineStart) {
      const nl = normalized.indexOf('\n', index);
      const lineEnd = nl === -1 ? normalized.length : nl;
      const line = normalized.slice(index, lineEnd);

      if (inFence) {
        const innerLine = inFence.quoteDepth > 0 ? stripBlockquotePrefix(line, inFence.quoteDepth) : line;
        if (innerLine === null) {
          inFence = null;
        } else {
          const closeMatch = innerLine.match(new RegExp(`^ {0,3}${inFence.char}{${inFence.length},}[ \\t]*$`));
          result += line;
          index = lineEnd;
          if (index < normalized.length) {
            result += '\n';
            index += 1;
          }
          if (closeMatch) inFence = null;
          lineStart = true;
          continue;
        }
      }

      const openMatch = line.match(fenceOpenPattern);
      if (openMatch) {
        const quotePrefix = openMatch[1];
        const fence = openMatch[2];
        const rest = line.slice(openMatch[0].length);
        // Backtick info strings cannot contain backticks in CommonMark.
        if (fence[0] !== '`' || !rest.includes('`')) {
          const quoteDepth = (quotePrefix.match(/>/g) ?? []).length;
          inFence = { char: fence[0], length: fence.length, quoteDepth };
          result += line;
          index = lineEnd;
          if (index < normalized.length) {
            result += '\n';
            index += 1;
          }
          lineStart = true;
          continue;
        }
      }
      lineStart = false;
    }

    const ch = normalized[index];

    if (ch === '\n') {
      result += ch;
      index += 1;
      lineStart = true;
      continue;
    }

    // Skip backslash-escaped backslashes and backticks outside code spans so \` does not open a code span.
    if (
      ch === '\\' &&
      index + 1 < normalized.length &&
      (normalized[index + 1] === '\\' || normalized[index + 1] === '`')
    ) {
      result += normalized.slice(index, index + 2);
      index += 2;
      continue;
    }

    // Preserve inline code spans verbatim (e.g. `<!--`), stopping at blank lines and requiring an exact closing run.
    if (ch === '`') {
      let tickEnd = index;
      while (tickEnd < normalized.length && normalized[tickEnd] === '`') tickEnd++;
      const tickLength = tickEnd - index;
      const spanEnd = findInlineCodeClose(normalized, tickEnd, tickLength);
      if (spanEnd !== -1) {
        const segment = normalized.slice(index, spanEnd);
        result += segment;
        index = spanEnd;
        lineStart = segment.endsWith('\n');
        continue;
      }
      result += normalized.slice(index, tickEnd);
      index = tickEnd;
      continue;
    }

    if (ch === '<') {
      const htmlEnd = rawHtmlEnd(normalized, index);
      if (htmlEnd !== undefined) {
        const key = `${sentinel}_${placeholders.size}\uE001`;
        placeholders.set(key, normalized.slice(index, htmlEnd));
        result += key;
        index = htmlEnd;
        continue;
      }
    }

    result += ch;
    index += 1;
  }

  return { masked: result, placeholders };
}

function extractMdastText(node: MdastNode): string {
  if (typeof node.value === 'string') return node.value;
  if (Array.isArray(node.children)) return node.children.map(extractMdastText).join('');
  return '';
}

function restorePlaceholders(value: string, placeholders: Map<string, string>): string {
  if (placeholders.size === 0) return value;
  let out = value;
  for (const [key, raw] of placeholders) {
    if (out.includes(key)) out = out.split(key).join(raw);
  }
  return out;
}

type PreviewImageHandler = (image: { src: string; alt: string }) => void;

function isSameProjectAttachment(url: unknown, projectId?: Id): url is string {
  return Boolean(projectId && typeof url === 'string' && parseSameProjectAttachmentUrl(url, projectId) !== null);
}

function createRemarkSafeHtmlAndLinks(placeholders: Map<string, string>, attachmentProjectId?: Id) {
  return function remarkSafeHtmlAndLinks() {
    return function transform(tree: MdastNode): void {
      const visit = (node: MdastNode): void => {
        if (!Array.isArray(node.children)) return;
        const nextChildren: MdastNode[] = [];

        for (const child of node.children) {
          if (child.type === 'html') {
            nextChildren.push({ type: 'text', value: restorePlaceholders(child.value ?? '', placeholders) });
            continue;
          }

          if (child.type === 'link') {
            const url = restorePlaceholders(child.url ?? '', placeholders);
            if (!isSafeMarkdownHref(url)) {
              nextChildren.push({ type: 'text', value: restorePlaceholders(extractMdastText(child), placeholders) });
              continue;
            }
            child.url = url;
            visit(child);
            nextChildren.push(child);
            continue;
          }

          if (child.type === 'image') {
            const url = restorePlaceholders(child.url ?? '', placeholders);
            nextChildren.push({
              ...child,
              url: isSameProjectAttachment(url, attachmentProjectId) ? url : '',
              alt: restorePlaceholders(child.alt ?? '', placeholders),
            });
            continue;
          }

          if (child.type === 'imageReference') {
            nextChildren.push({ type: 'text', value: restorePlaceholders(child.alt ?? '', placeholders) });
            continue;
          }

          if (
            (child.type === 'text' || child.type === 'code' || child.type === 'inlineCode') &&
            typeof child.value === 'string'
          ) {
            child.value = restorePlaceholders(child.value, placeholders);
            nextChildren.push(child);
            continue;
          }

          visit(child);
          nextChildren.push(child);
        }

        node.children = nextChildren;
      };

      visit(tree);
    };
  };
}

function extractReactText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractReactText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return extractReactText(node.props.children);
  return '';
}

function CopyCodeButton({ text }: { text: string }): ReactElement {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  }

  return (
    <button
      type="button"
      className="item-md-code-copy"
      aria-label={copied ? t('dtl.md.copiedCode') : t('dtl.md.copyCode')}
      onClick={handleCopy}
    >
      {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      <span>{copied ? t('dtl.md.copied') : t('dtl.md.copy')}</span>
    </button>
  );
}

export function AttachmentInlineImage({
  src,
  alt,
  compact,
  onPreviewImage,
}: {
  src: string;
  alt: string;
  compact?: boolean;
  onPreviewImage?: PreviewImageHandler;
}): ReactElement {
  const { t } = useLocale();
  const deletedUrls = useContext(DeletedAttachmentUrlsContext);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (failedSrc === src || deletedUrls?.has(src.toLowerCase())) {
    return (
      <span className="my-1.5 inline-flex items-center gap-1.5 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] px-2.5 py-1.5 text-xs text-[var(--ws-text-muted)]">
        <ImageOff className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{alt ? t('dtl.md.deletedImageAlt', { alt }) : t('dtl.img.deletedOrFailed')}</span>
      </span>
    );
  }
  const sizeClass = compact ? 'max-h-[200px]' : 'max-h-[360px]';
  const imgElement = (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailedSrc(src)}
      className={`block ${sizeClass} max-w-full rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] object-contain`}
    />
  );
  if (!onPreviewImage) return <span className="my-1.5 inline-block max-w-full align-middle">{imgElement}</span>;
  return (
    <button
      type="button"
      onClick={() => onPreviewImage({ src, alt })}
      aria-label={alt ? t('dtl.md.viewLargeAlt', { alt }) : t('dtl.md.viewLarge')}
      className="my-1.5 inline-block max-w-full cursor-zoom-in rounded-[var(--ws-radius-sm)] border-0 bg-transparent p-0 text-left align-middle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ws-primary)]"
    >
      {imgElement}
    </button>
  );
}

function MarkdownTaskCheckbox({ checked, disabled }: { checked: boolean; disabled: boolean }): ReactElement {
  const { t } = useLocale();
  return (
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      readOnly
      aria-label={checked ? t('dtl.md.taskDone') : t('dtl.md.taskTodo')}
    />
  );
}

function CodeBlockLang({ lang }: { lang?: string }): ReactElement {
  const { t } = useLocale();
  return <>{lang ?? t('dtl.md.code')}</>;
}

const baseMarkdownComponents: Components = {
  a({ href, children }) {
    return href && isSafeMarkdownHref(href) ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    );
  },
  input({ type, checked, disabled }) {
    if (type !== 'checkbox') return null;
    return <MarkdownTaskCheckbox checked={Boolean(checked)} disabled={disabled ?? true} />;
  },
  pre({ children }) {
    const codeProps = isValidElement<{ className?: string; children?: ReactNode }>(children)
      ? children.props
      : undefined;
    const langMatch = codeProps?.className?.match(/language-([^\s]+)/);
    const codeText = extractReactText(codeProps?.children ?? children).replace(/\n$/, '');
    return (
      <div className="item-md-code-wrap">
        <div className="item-md-code-bar">
          <span className="item-md-code-lang">
            <CodeBlockLang lang={langMatch ? langMatch[1] : undefined} />
          </span>
          <CopyCodeButton text={codeText} />
        </div>
        <pre tabIndex={0}>{children}</pre>
      </div>
    );
  },
  table({ children }) {
    return (
      <div className="item-md-table-scroll" tabIndex={0}>
        <table>{children}</table>
      </div>
    );
  },
};

export function SafeMarkdown({
  source,
  className,
  attachmentProjectId,
  onPreviewImage,
}: {
  source: string;
  className?: string;
  attachmentProjectId?: Id;
  onPreviewImage?: PreviewImageHandler;
}): ReactElement {
  const { masked, placeholders } = maskRawHtmlOutsideCode(source);
  const remarkSafe = createRemarkSafeHtmlAndLinks(placeholders, attachmentProjectId);
  const components: Components = {
    ...baseMarkdownComponents,
    img: ({ src, alt }) =>
      isSameProjectAttachment(src, attachmentProjectId) ? (
        <AttachmentInlineImage src={src} alt={alt ?? ''} onPreviewImage={onPreviewImage} />
      ) : (
        <span>{alt ?? ''}</span>
      ),
  };
  const transformUrl = (url: string) =>
    isSafeMarkdownHref(url) || isSameProjectAttachment(url, attachmentProjectId) ? url : '';

  return (
    <div className={className}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkSafe]} urlTransform={transformUrl} components={components}>
        {masked}
      </ReactMarkdown>
    </div>
  );
}
