import React, { type ReactElement, type ReactNode } from 'react';

const inlinePattern =
  /(?<rawTag><\/?[a-zA-Z](?:[^<>"'\n]|"[^"\n]*"|'[^'\n]*')*>)|(?<link>!?\[(?<label>[^\[\]\n]+)\]\((?<href>(?:[^()\n]|\([^()\n]*\))*)\))|`(?<code>[^`\n]+)`|\*\*(?<bold>[^*\n]+)\*\*|\*(?<italic>[^*\n]+)\*|~~(?<strike>[^~\n]+)~~/g;
const headingPattern = /^ {0,3}(#{1,3})\s+(.+)$/;
const listPattern = /^ {0,3}(?:([-+*])|(\d{1,9})\.)[ \t]+(.+)$/;
const quotePattern = /^ {0,3}>[ \t]?(.*)$/;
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

function renderInline(source: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;

  for (const match of source.matchAll(inlinePattern)) {
    const { rawTag, link, label, href, code, bold, italic, strike } = match.groups!;
    const key = match.index;

    if (key > cursor) nodes.push(source.slice(cursor, key));

    if (rawTag) {
      nodes.push(rawTag);
    } else if (link) {
      nodes.push(
        !link.startsWith('!') && isSafeMarkdownHref(href) ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {label}
          </a>
        ) : (
          link
        ),
      );
    } else if (code) {
      nodes.push(<code key={key}>{code}</code>);
    } else if (bold) {
      nodes.push(<strong key={key}>{bold}</strong>);
    } else if (italic) {
      nodes.push(<em key={key}>{italic}</em>);
    } else {
      nodes.push(<del key={key}>{strike}</del>);
    }

    cursor = key + match[0].length;
  }

  if (cursor < source.length) nodes.push(source.slice(cursor));
  return nodes;
}

export function SafeMarkdown({ source, className }: { source: string; className?: string }): ReactElement {
  const blocks: ReactNode[] = [];
  const lines = source.split(/\r\n?|\n/);

  for (let index = 0; index < lines.length;) {
    const key = index;
    const line = lines[index++];

    if (!line.trim()) continue;

    const fence = line.match(fencePattern);
    if (fence) {
      let end = index;
      while (end < lines.length && (lines[end].match(closingFencePattern)?.[1].length ?? 0) < fence[1].length) end++;
      if (end === lines.length) {
        blocks.push(<p key={key}>{lines.slice(key).join('\n')}</p>);
        break;
      }
      blocks.push(
        <pre key={key}>
          <code>{lines.slice(index, end).join('\n')}</code>
        </pre>,
      );
      index = end + 1;
      continue;
    }

    const heading = line.match(headingPattern);
    if (heading) {
      blocks.push(React.createElement(`h${heading[1].length}`, { key }, renderInline(heading[2])));
      continue;
    }

    const list = line.match(listPattern);
    if (list) {
      const ordered = list[2] !== undefined;
      const entries = [<li key={key}>{renderInline(list[3])}</li>];
      for (; index < lines.length; index++) {
        const entry = lines[index].match(listPattern);
        if (!entry || (entry[2] !== undefined) !== ordered) break;
        entries.push(<li key={index}>{renderInline(entry[3])}</li>);
      }
      const start = Number(list[2]);
      blocks.push(
        ordered ? (
          <ol key={key} start={start === 1 ? undefined : start}>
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
      const content = [quote[1]];
      for (; index < lines.length; index++) {
        const next = lines[index].match(quotePattern);
        if (!next) break;
        content.push(next[1]);
      }
      blocks.push(<blockquote key={key}>{renderInline(content.join('\n'))}</blockquote>);
      continue;
    }

    blocks.push(<p key={key}>{renderInline(line)}</p>);
  }

  return <div className={className}>{blocks}</div>;
}
