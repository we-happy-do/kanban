import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const FORBIDDEN_COMMENT_PATTERN =
  /(?:\beslint-disable(?:-next-line|-line)?\b|@(?:ts-ignore|ts-expect-error|ts-nocheck)\b)/g;

export function listFiles(dir: string, predicate: (relPath: string) => boolean): string[] {
  const rootDir = path.isAbsolute(dir) ? dir : path.join(REPO_ROOT, dir);
  if (!existsSync(rootDir)) {
    return [];
  }

  const results: string[] = [];

  function walk(currentDir: string) {
    for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
      const absPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(absPath);
      } else if (entry.isFile()) {
        const relPath = path.relative(REPO_ROOT, absPath).split(path.sep).join('/');
        if (predicate(relPath)) {
          results.push(relPath);
        }
      }
    }
  }

  walk(rootDir);
  results.sort();
  return results;
}

export function countFileLines(content: string): number {
  if (content.length === 0) {
    return 0;
  }
  const normalized = content.replace(/\r\n/g, '\n');
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  return trimmed.split('\n').length;
}

export function sha256File(absPath: string): string {
  return createHash('sha256').update(readFileSync(absPath)).digest('hex');
}

function getLineNumberAtOffset(content: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i += 1) {
    if (content.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

export function scanForbiddenComments(filePath: string, content: string): Array<{ line: number; token: string }> {
  const languageVariant =
    filePath.endsWith('.tsx') || filePath.endsWith('.jsx') ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard;
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, languageVariant, content);
  const hits: Array<{ line: number; token: string }> = [];

  let token = scanner.scan();
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) {
      const commentStart = scanner.getTokenPos();
      const commentText = scanner.getTokenText();
      for (const match of commentText.matchAll(FORBIDDEN_COMMENT_PATTERN)) {
        const matchOffset = commentStart + (match.index ?? 0);
        hits.push({
          line: getLineNumberAtOffset(content, matchOffset),
          token: match[0],
        });
      }
    }
    token = scanner.scan();
  }

  return hits;
}

function isCssPropertiesEntityName(name: ts.EntityName): boolean {
  if (ts.isIdentifier(name)) {
    return name.text === 'CSSProperties';
  }
  return ts.isIdentifier(name.right) && name.right.text === 'CSSProperties';
}

function typeNodeReferencesCssProperties(typeNode: ts.TypeNode): boolean {
  let found = false;

  function visit(node: ts.Node) {
    if (found) return;
    if (ts.isTypeReferenceNode(node) && isCssPropertiesEntityName(node.typeName)) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  }

  visit(typeNode);
  return found;
}

function initializerReferencesCssProperties(initializer: ts.Expression): boolean {
  let found = false;

  function visit(node: ts.Node) {
    if (found) return;
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) {
      return;
    }
    if ((ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) && typeNodeReferencesCssProperties(node.type)) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  }

  visit(initializer);
  return found;
}

export function countCssPropertiesDeclarations(filePath: string, content: string): number {
  const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);
  let count = 0;

  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node)) {
      const hasTypeRef = node.type !== undefined && typeNodeReferencesCssProperties(node.type);
      const hasInitRef = node.initializer !== undefined && initializerReferencesCssProperties(node.initializer);
      if (hasTypeRef || hasInitRef) {
        count += 1;
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return count;
}
