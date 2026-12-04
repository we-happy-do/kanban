import React, { type ReactElement, type ReactNode } from 'react';

const inlinePattern =
  /(?<linkPrefix>!?\[(?<label>[^\[\]\n]+)\]\()|`(?<code>[^`\n]+)`|\*\*(?<bold>[^*\n]+)\*\*|\*(?<italic>[^*\n]+)\*|~~(?<strike>[^~\n]+)~~/y;
const tagStartPattern = /<\/?[a-zA-Z][a-zA-Z0-9_:-]*(?=[\s/>])/y;
const headingPattern = /^ {0,3}(#{1,3})[ \t]+(?=.)/;
const listPattern = /^ {0,3}(?:([-+*])|(\d{1,9})\.)[ \t]+(?=.)/;
const quotePattern = /^ {0,3}>[ \t]?/;
const fencePattern = /^ {0,3}(`{3,})[^`]*$/;
const closingFencePattern = /^ {0,3}(`{3,})[ \t]*$/;

export function isSafeMarkdownHref(raw: string): boolean {
  if (!/^https?:\/\/[^/\\\s]/i.test(raw) || /[\s\\]/.test(raw)) return false;
  try {
    const { protocol } = new URL(raw);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function lineEnd(source: string, start: number): number {
  const newline = source.indexOf('\n', start);
  return newline === -1 ? source.length : newline;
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
      return;
    }
  }
}

function containsRawHtml(source: string, start: number, token: string): boolean {
  for (let offset = token.indexOf('<'); offset !== -1; offset = token.indexOf('<', offset + 1)) {
    if (rawHtmlEnd(source, start + offset) !== undefined) return true;
  }
  return false;
}

// 配对整行的括号，避免逐个扫描多个未闭合链接的剩余文本。
function closingParentheses(source: string, start: number, end: number): Map<number, number> {
  const pairs = new Map<number, number>();
  const openings: number[] = [];
  for (let index = start; index < end; index++) {
    if (source[index] === '(') openings.push(index);
    if (source[index] === ')' && openings.length) pairs.set(openings.pop()!, index);
  }
  return pairs;
}

function renderInline(source: string, start: number, end: number): { nodes: ReactNode[]; nextLine: number } {
  const nodes: ReactNode[] = [];
  let textStart = start;
  let parentheses: Map<number, number> | undefined;

  for (let index = start; index < end;) {
    const htmlEnd = source[index] === '<' ? rawHtmlEnd(source, index) : undefined;
    if (htmlEnd !== undefined) {
      index = htmlEnd;
      if (index > end) {
        end = lineEnd(source, index);
        parentheses = undefined;
      }
      continue;
    }

    inlinePattern.lastIndex = index;
    const match = inlinePattern.exec(source);
    if (!match) {
      index++;
      continue;
    }

    const tokenEnd = inlinePattern.lastIndex;
    const { linkPrefix, label, code, bold, italic, strike } = match.groups!;
    if (!code && containsRawHtml(source, index, match[0])) {
      index++;
      continue;
    }

    let node: ReactNode;
    let nextIndex = tokenEnd;

    if (linkPrefix) {
      parentheses ??= closingParentheses(source, tokenEnd - 1, end);
      const close = parentheses.get(tokenEnd - 1);
      if (close !== undefined) {
        nextIndex = close + 1;
        const href = source.slice(tokenEnd, close);
        if (!linkPrefix.startsWith('!') && isSafeMarkdownHref(href)) {
          node = (
            <a key={index} href={href} target="_blank" rel="noopener noreferrer">
              {label}
            </a>
          );
        }
      }
    } else if (code) {
      node = <code key={index}>{code}</code>;
    } else if (bold) {
      node = <strong key={index}>{bold}</strong>;
    } else if (italic) {
      node = <em key={index}>{italic}</em>;
    } else {
      node = <del key={index}>{strike}</del>;
    }

    if (node !== undefined) {
      if (index > textStart) nodes.push(source.slice(textStart, index));
      nodes.push(node);
      textStart = nextIndex;
    }
    index = nextIndex;
  }

  if (textStart < end) nodes.push(source.slice(textStart, end));
  return { nodes, nextLine: end + 1 };
}

export function SafeMarkdown({ source, className }: { source: string; className?: string }): ReactElement {
  const blocks: ReactNode[] = [];
  const text = source.replace(/\r\n?/g, '\n');

  for (let start = 0; start < text.length;) {
    const key = start;
    const end = lineEnd(text, start);
    const line = text.slice(start, end);

    if (!line.trim()) {
      start = end + 1;
      continue;
    }

    const fence = line.match(fencePattern);
    if (fence) {
      const contentStart = end + 1;
      let nextStart = contentStart;
      let nextEnd = lineEnd(text, nextStart);
      while (
        nextStart < text.length &&
        (text.slice(nextStart, nextEnd).match(closingFencePattern)?.[1].length ?? 0) < fence[1].length
      ) {
        nextStart = nextEnd + 1;
        nextEnd = lineEnd(text, nextStart);
      }
      if (nextStart >= text.length) {
        blocks.push(<p key={key}>{text.slice(start)}</p>);
        break;
      }
      blocks.push(
        <pre key={key}>
          <code>{text.slice(contentStart, Math.max(contentStart, nextStart - 1))}</code>
        </pre>,
      );
      start = nextEnd + 1;
      continue;
    }

    const heading = line.match(headingPattern);
    if (heading) {
      const { nodes, nextLine } = renderInline(text, start + heading[0].length, end);
      blocks.push(React.createElement('h' + heading[1].length, { key }, nodes));
      start = nextLine;
      continue;
    }

    const list = line.match(listPattern);
    if (list) {
      const ordered = list[2] !== undefined;
      const entries: ReactElement[] = [];
      let prefix = list;
      let currentEnd = end;
      for (;;) {
        const { nodes, nextLine } = renderInline(text, start + prefix[0].length, currentEnd);
        entries.push(<li key={start}>{nodes}</li>);
        start = nextLine;
        currentEnd = lineEnd(text, start);
        const entry = text.slice(start, currentEnd).match(listPattern);
        if (!entry || (entry[2] !== undefined) !== ordered) break;
        prefix = entry;
      }
      const firstNumber = Number(list[2]);
      blocks.push(
        ordered ? (
          <ol key={key} start={firstNumber === 1 ? undefined : firstNumber}>
            {entries}
          </ol>
        ) : (
          <ul key={key}>{entries}</ul>
        ),
      );
      continue;
    }

    const quote = line.match(quotePattern);
    if (quote) {
      const content: ReactNode[] = [];
      let prefix = quote;
      let currentEnd = end;
      for (;;) {
        const { nodes, nextLine } = renderInline(text, start + prefix[0].length, currentEnd);
        content.push(...nodes);
        start = nextLine;
        currentEnd = lineEnd(text, start);
        const next = text.slice(start, currentEnd).match(quotePattern);
        if (!next) break;
        content.push('\n');
        prefix = next;
      }
      blocks.push(<blockquote key={key}>{content}</blockquote>);
      continue;
    }

    const { nodes, nextLine } = renderInline(text, start, end);
    blocks.push(<p key={key}>{nodes}</p>);
    start = nextLine;
  }

  return <div className={className}>{blocks}</div>;
}
