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

const MAX_CALL_GRAPH_DEPTH = 3;

export interface ServerActionExportAnalysis {
  name: string;
  callsSameOrigin: boolean;
  callsActorGuard: boolean;
}

export function hasUseServerDirective(sourceFile: ts.SourceFile): boolean {
  for (const stmt of sourceFile.statements) {
    if (!ts.isExpressionStatement(stmt) || !ts.isStringLiteral(stmt.expression)) {
      break;
    }
    if (stmt.expression.text === 'use server') {
      return true;
    }
  }
  return false;
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) {
    return false;
  }
  const modifiers = ts.getModifiers(node);
  return modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current)) {
    current = current.expression;
  }
  return current;
}

function isFunctionValue(expr: ts.Expression): boolean {
  const unwrapped = unwrapExpression(expr);
  return ts.isArrowFunction(unwrapped) || ts.isFunctionExpression(unwrapped);
}

function collectDirectCalls(node: ts.Node): Set<string> {
  const calls = new Set<string>();

  function visit(current: ts.Node) {
    if (ts.isCallExpression(current)) {
      const callee = current.expression;
      if (ts.isIdentifier(callee)) {
        calls.add(callee.text);
      } else if (ts.isPropertyAccessExpression(callee)) {
        calls.add(callee.name.text);
      }
    }
    ts.forEachChild(current, visit);
  }

  visit(node);
  return calls;
}

export function analyzeServerActionExports(filePath: string, content: string): ServerActionExportAnalysis[] {
  const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);

  const localFunctions = new Map<string, ts.Node>();
  const exportedEntries: Array<{ exportName: string; localName: string; node: ts.Node }> = [];
  const exportedNames = new Set<string>();

  for (const stmt of sourceFile.statements) {
    if (ts.isFunctionDeclaration(stmt)) {
      if (stmt.name) {
        const name = stmt.name.text;
        localFunctions.set(name, stmt);
        if (hasExportModifier(stmt) && !exportedNames.has(name)) {
          exportedNames.add(name);
          exportedEntries.push({ exportName: name, localName: name, node: stmt });
        }
      } else if (hasExportModifier(stmt) && !exportedNames.has('default')) {
        exportedNames.add('default');
        exportedEntries.push({ exportName: 'default', localName: 'default', node: stmt });
      }
      continue;
    }

    if (ts.isVariableStatement(stmt)) {
      const isExported = hasExportModifier(stmt);
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) {
          continue;
        }
        if (!isFunctionValue(decl.initializer)) {
          continue;
        }
        const name = decl.name.text;
        const fnNode = unwrapExpression(decl.initializer);
        localFunctions.set(name, fnNode);
        if (isExported && !exportedNames.has(name)) {
          exportedNames.add(name);
          exportedEntries.push({ exportName: name, localName: name, node: fnNode });
        }
      }
    }
  }

  for (const stmt of sourceFile.statements) {
    if (
      ts.isExportDeclaration(stmt) &&
      !stmt.moduleSpecifier &&
      stmt.exportClause &&
      ts.isNamedExports(stmt.exportClause)
    ) {
      for (const spec of stmt.exportClause.elements) {
        const localName = spec.propertyName ? spec.propertyName.text : spec.name.text;
        const exportName = spec.name.text;
        const targetNode = localFunctions.get(localName);
        if (targetNode && !exportedNames.has(exportName)) {
          exportedNames.add(exportName);
          exportedEntries.push({ exportName, localName, node: targetNode });
        }
      }
    }
  }

  return exportedEntries.map((entry) => {
    const reachableCalls = new Set<string>();
    const visited = new Set<string>([entry.localName]);
    const queue: Array<{ node: ts.Node; depth: number }> = [{ node: entry.node, depth: 0 }];

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) {
        break;
      }
      const directCalls = collectDirectCalls(current.node);
      for (const callee of directCalls) {
        reachableCalls.add(callee);
        if (current.depth < MAX_CALL_GRAPH_DEPTH && !visited.has(callee)) {
          const targetNode = localFunctions.get(callee);
          if (targetNode) {
            visited.add(callee);
            queue.push({ node: targetNode, depth: current.depth + 1 });
          }
        }
      }
    }

    const callsSameOrigin =
      reachableCalls.has('requireSameOrigin') ||
      reachableCalls.has('withProtectedAction') ||
      reachableCalls.has('withProtectedForm');
    const callsActorGuard =
      reachableCalls.has('requirePageActor') ||
      reachableCalls.has('requireBusinessActor') ||
      reachableCalls.has('withProtectedAction') ||
      reachableCalls.has('withProtectedForm');

    return {
      name: entry.exportName,
      callsSameOrigin,
      callsActorGuard,
    };
  });
}
