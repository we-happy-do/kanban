import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const FORBIDDEN_COMMENT_PATTERN =
  /(?:\beslint-disable(?:-next-line|-line)?\b|(?<!\w)@(?:ts-ignore|ts-expect-error|ts-nocheck)\b)/g;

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

function getScriptKind(filePath: string): ts.ScriptKind {
  if (filePath.endsWith('.tsx')) {
    return ts.ScriptKind.TSX;
  }
  if (filePath.endsWith('.jsx')) {
    return ts.ScriptKind.JSX;
  }
  if (filePath.endsWith('.js') || filePath.endsWith('.mjs') || filePath.endsWith('.cjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

function collectSourceComments(sourceFile: ts.SourceFile, content: string): ts.CommentRange[] {
  const commentRangesByKey = new Map<string, ts.CommentRange>();
  const jsxTextSpans: Array<{ pos: number; end: number }> = [];

  function recordRanges(ranges: ts.CommentRange[] | undefined) {
    if (!ranges) {
      return;
    }
    for (const range of ranges) {
      const key = `${range.pos}:${range.end}`;
      if (!commentRangesByKey.has(key)) {
        commentRangesByKey.set(key, range);
      }
    }
  }

  function visit(node: ts.Node) {
    if (node.kind === ts.SyntaxKind.JsxText) {
      jsxTextSpans.push({ pos: node.pos, end: node.end });
    } else {
      recordRanges(ts.getLeadingCommentRanges(content, node.pos));
      recordRanges(ts.getTrailingCommentRanges(content, node.end));
    }
    for (const child of node.getChildren(sourceFile)) {
      visit(child);
    }
  }

  visit(sourceFile);

  return Array.from(commentRangesByKey.values())
    .filter((range) => !jsxTextSpans.some((span) => range.pos >= span.pos && range.end <= span.end))
    .sort((a, b) => a.pos - b.pos);
}

export function scanForbiddenComments(filePath: string, content: string): Array<{ line: number; token: string }> {
  const scriptKind = getScriptKind(filePath);
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);
  const commentRanges = collectSourceComments(sourceFile, content);

  const hits: Array<{ line: number; token: string }> = [];
  for (const range of commentRanges) {
    const commentText = content.slice(range.pos, range.end);
    for (const match of commentText.matchAll(FORBIDDEN_COMMENT_PATTERN)) {
      const matchOffset = range.pos + (match.index ?? 0);
      hits.push({
        line: sourceFile.getLineAndCharacterOfPosition(matchOffset).line + 1,
        token: match[0],
      });
    }
  }

  return hits;
}

function isCssPropertiesEntityName(name: ts.EntityName, localAliases: ReadonlySet<string>): boolean {
  if (ts.isIdentifier(name)) {
    return localAliases.has(name.text);
  }
  return ts.isIdentifier(name.right) && name.right.text === 'CSSProperties';
}

function collectCssPropertiesAliases(sourceFile: ts.SourceFile): Set<string> {
  const aliases = new Set<string>(['CSSProperties']);
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) {
      continue;
    }
    if (stmt.moduleSpecifier.text !== 'react') {
      continue;
    }
    const named = stmt.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) {
      continue;
    }
    for (const el of named.elements) {
      const importedName = el.propertyName ? el.propertyName.text : el.name.text;
      if (importedName === 'CSSProperties') {
        aliases.add(el.name.text);
      }
    }
  }
  return aliases;
}

function typeNodeReferencesCssProperties(typeNode: ts.TypeNode, localAliases: ReadonlySet<string>): boolean {
  let found = false;

  function visit(node: ts.Node) {
    if (found) return;
    if (ts.isTypeReferenceNode(node) && isCssPropertiesEntityName(node.typeName, localAliases)) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  }

  visit(typeNode);
  return found;
}

function initializerReferencesCssProperties(initializer: ts.Expression, localAliases: ReadonlySet<string>): boolean {
  let found = false;

  function visit(node: ts.Node) {
    if (found) return;
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) {
      return;
    }
    if (
      (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node)) &&
      typeNodeReferencesCssProperties(node.type, localAliases)
    ) {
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
  const localAliases = collectCssPropertiesAliases(sourceFile);
  let count = 0;

  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node)) {
      const hasTypeRef = node.type !== undefined && typeNodeReferencesCssProperties(node.type, localAliases);
      const hasInitRef =
        node.initializer !== undefined && initializerReferencesCssProperties(node.initializer, localAliases);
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

export function findInlineUseServerDirectives(sourceFile: ts.SourceFile): number[] {
  const lines: number[] = [];

  function visit(node: ts.Node) {
    if (ts.isFunctionLike(node) && 'body' in node && node.body && ts.isBlock(node.body)) {
      for (const stmt of node.body.statements) {
        if (!ts.isExpressionStatement(stmt) || !ts.isStringLiteral(stmt.expression)) {
          break;
        }
        if (stmt.expression.text === 'use server') {
          lines.push(sourceFile.getLineAndCharacterOfPosition(stmt.getStart(sourceFile)).line + 1);
          break;
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return lines;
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

function unwrapFunctionExpression(expr: ts.Expression): ts.ArrowFunction | ts.FunctionExpression | null {
  const unwrapped = unwrapExpression(expr);
  if (ts.isArrowFunction(unwrapped) || ts.isFunctionExpression(unwrapped)) {
    return unwrapped;
  }
  return null;
}

function collectDirectCalls(node: ts.Node): Set<string> {
  const calls = new Set<string>();

  function visit(current: ts.Node) {
    if (current !== node && (ts.isFunctionLike(current) || ts.isClassLike(current))) {
      return;
    }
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
      if (!stmt.body) {
        continue;
      }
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

    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      const fnNode = unwrapFunctionExpression(stmt.expression);
      if (fnNode && !exportedNames.has('default')) {
        exportedNames.add('default');
        exportedEntries.push({ exportName: 'default', localName: 'default', node: fnNode });
      }
      continue;
    }

    if (ts.isVariableStatement(stmt)) {
      const isExported = hasExportModifier(stmt);
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) {
          continue;
        }
        const fnNode = unwrapFunctionExpression(decl.initializer);
        if (!fnNode) {
          continue;
        }
        const name = decl.name.text;
        localFunctions.set(name, fnNode);
        if (isExported && !exportedNames.has(name)) {
          exportedNames.add(name);
          exportedEntries.push({ exportName: name, localName: name, node: fnNode });
        }
      }
    }
  }

  for (const stmt of sourceFile.statements) {
    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      const unwrapped = unwrapExpression(stmt.expression);
      if (ts.isIdentifier(unwrapped) && !exportedNames.has('default')) {
        const targetNode = localFunctions.get(unwrapped.text);
        if (targetNode) {
          exportedNames.add('default');
          exportedEntries.push({ exportName: 'default', localName: unwrapped.text, node: targetNode });
        }
      }
      continue;
    }

    if (ts.isVariableStatement(stmt) && hasExportModifier(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) {
          continue;
        }
        const exportName = decl.name.text;
        if (exportedNames.has(exportName)) {
          continue;
        }
        const unwrapped = unwrapExpression(decl.initializer);
        if (ts.isIdentifier(unwrapped)) {
          const targetNode = localFunctions.get(unwrapped.text);
          if (targetNode) {
            exportedNames.add(exportName);
            exportedEntries.push({ exportName, localName: unwrapped.text, node: targetNode });
          }
        }
      }
      continue;
    }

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

export type Layer = 'lib' | 'shared' | 'components' | 'server' | 'actions' | 'ui' | 'app';

export type ResolvedEdge = {
  from: string;
  to: string;
  fromLayer: Layer;
  toLayer: Layer;
  specifier: string;
  isTypeOnly: boolean;
  line: number;
};

const LAYER_PREFIXES: ReadonlyArray<{ prefix: string; layer: Layer }> = [
  { prefix: 'src/lib/', layer: 'lib' },
  { prefix: 'src/shared/', layer: 'shared' },
  { prefix: 'src/components/', layer: 'components' },
  { prefix: 'src/server/', layer: 'server' },
  { prefix: 'src/actions/', layer: 'actions' },
  { prefix: 'src/ui/', layer: 'ui' },
  { prefix: 'src/app/', layer: 'app' },
];

function getLayerForRelPath(relPath: string): Layer | null {
  const normalized = relPath.split(path.sep).join('/');
  for (const entry of LAYER_PREFIXES) {
    if (normalized.startsWith(entry.prefix)) {
      return entry.layer;
    }
  }
  return null;
}

export function classifyImportKind(node: ts.ImportDeclaration | ts.ExportDeclaration): 'type' | 'value' {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (!clause) {
      return 'value';
    }
    if (clause.isTypeOnly) {
      return 'type';
    }
    if (clause.name) {
      return 'value';
    }
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      const elements = clause.namedBindings.elements;
      if (elements.length > 0 && elements.every((el) => el.isTypeOnly)) {
        return 'type';
      }
    }
    return 'value';
  }

  if (node.isTypeOnly) {
    return 'type';
  }
  if (node.exportClause && ts.isNamedExports(node.exportClause)) {
    const elements = node.exportClause.elements;
    if (elements.length > 0 && elements.every((el) => el.isTypeOnly)) {
      return 'type';
    }
  }
  return 'value';
}

function listFilesUnderRoot(repoRoot: string, subDir: string, predicate: (relPath: string) => boolean): string[] {
  const rootDir = path.join(repoRoot, subDir);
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
        const relPath = path.relative(repoRoot, absPath).split(path.sep).join('/');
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

function collectDynamicImportSpecifiers(sourceFile: ts.SourceFile): Array<{ specifier: string; line: number }> {
  const results: Array<{ specifier: string; line: number }> = [];

  function visit(node: ts.Node) {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0
    ) {
      const firstArg = node.arguments[0];
      if (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        results.push({ specifier: firstArg.text, line });
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return results;
}

export function collectInternalDependencyEdges(repoRoot: string): ResolvedEdge[] {
  const tsconfigPath = path.join(repoRoot, 'tsconfig.json');
  const configFile = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (configFile.error) {
    throw new Error(`无法读取 ${tsconfigPath}: ${ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n')}`);
  }
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, repoRoot);
  const compilerOptions = parsed.options;
  const resolutionCache = ts.createModuleResolutionCache(repoRoot, (fileName) => fileName, compilerOptions);

  const tsFiles = listFilesUnderRoot(repoRoot, 'src', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'));
  const edges: ResolvedEdge[] = [];

  for (const relPath of tsFiles) {
    const fromLayer = getLayerForRelPath(relPath);
    if (!fromLayer) {
      continue;
    }

    const absPath = path.join(repoRoot, relPath);
    const content = readFileSync(absPath, 'utf8');
    const sourceFile = ts.createSourceFile(absPath, content, ts.ScriptTarget.Latest, true, getScriptKind(relPath));

    const candidates: Array<{ specifier: string; isTypeOnly: boolean; line: number }> = [];
    for (const stmt of sourceFile.statements) {
      let specifierNode: ts.StringLiteral | null = null;
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
        specifierNode = stmt.moduleSpecifier;
      } else if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
        specifierNode = stmt.moduleSpecifier;
      }
      if (!specifierNode) {
        continue;
      }
      candidates.push({
        specifier: specifierNode.text,
        isTypeOnly: classifyImportKind(stmt as ts.ImportDeclaration | ts.ExportDeclaration) === 'type',
        line: sourceFile.getLineAndCharacterOfPosition(stmt.getStart(sourceFile)).line + 1,
      });
    }

    for (const dyn of collectDynamicImportSpecifiers(sourceFile)) {
      candidates.push({ specifier: dyn.specifier, isTypeOnly: false, line: dyn.line });
    }

    for (const candidate of candidates) {
      const resolved = ts.resolveModuleName(candidate.specifier, absPath, compilerOptions, ts.sys, resolutionCache);
      const resolvedModule = resolved.resolvedModule;
      if (!resolvedModule || resolvedModule.isExternalLibraryImport) {
        continue;
      }

      const targetAbs = path.resolve(resolvedModule.resolvedFileName);
      const targetRel = path.relative(repoRoot, targetAbs).split(path.sep).join('/');
      const toLayer = getLayerForRelPath(targetRel);
      if (!toLayer) {
        continue;
      }

      edges.push({
        from: relPath,
        to: targetRel,
        fromLayer,
        toLayer,
        specifier: candidate.specifier,
        isTypeOnly: candidate.isTypeOnly,
        line: candidate.line,
      });
    }
  }

  return edges;
}

export function collectExternalImports(
  filePath: string,
  content: string,
): Array<{ specifier: string; isTypeOnly: boolean; line: number }> {
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, getScriptKind(filePath));
  const imports: Array<{ specifier: string; isTypeOnly: boolean; line: number }> = [];

  for (const stmt of sourceFile.statements) {
    let specifierNode: ts.StringLiteral | null = null;
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      specifierNode = stmt.moduleSpecifier;
    } else if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
      specifierNode = stmt.moduleSpecifier;
    }

    if (!specifierNode) {
      continue;
    }

    const specifier = specifierNode.text;
    if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('@/')) {
      continue;
    }

    const line = sourceFile.getLineAndCharacterOfPosition(stmt.getStart(sourceFile)).line + 1;
    imports.push({
      specifier,
      isTypeOnly: classifyImportKind(stmt as ts.ImportDeclaration | ts.ExportDeclaration) === 'type',
      line,
    });
  }

  for (const dyn of collectDynamicImportSpecifiers(sourceFile)) {
    if (dyn.specifier.startsWith('.') || dyn.specifier.startsWith('/') || dyn.specifier.startsWith('@/')) {
      continue;
    }
    imports.push({
      specifier: dyn.specifier,
      isTypeOnly: false,
      line: dyn.line,
    });
  }

  return imports;
}

export function findCrossLayerCycles(edges: readonly ResolvedEdge[]): Layer[][] {
  const adjacency = new Map<Layer, Set<Layer>>();

  for (const edge of edges) {
    if (edge.fromLayer === edge.toLayer) {
      continue;
    }
    let neighbors = adjacency.get(edge.fromLayer);
    if (!neighbors) {
      neighbors = new Set<Layer>();
      adjacency.set(edge.fromLayer, neighbors);
    }
    neighbors.add(edge.toLayer);
  }

  const nodes = Array.from(adjacency.keys()).sort();
  const cycles: Layer[][] = [];

  for (const start of nodes) {
    const pathStack: Layer[] = [start];
    const inPath = new Set<Layer>([start]);

    function dfs(current: Layer) {
      const neighbors = Array.from(adjacency.get(current) ?? []).sort();
      for (const next of neighbors) {
        if (next === start) {
          cycles.push([...pathStack, start]);
          continue;
        }
        if (next < start || inPath.has(next)) {
          continue;
        }
        inPath.add(next);
        pathStack.push(next);
        dfs(next);
        pathStack.pop();
        inPath.delete(next);
      }
    }

    dfs(start);
  }

  return cycles;
}

function findStronglyConnectedComponentContaining(
  start: string,
  adjacency: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  let targetComponent = new Set<string>([start]);

  function strongConnect(node: string) {
    const currentIndex = nextIndex;
    nextIndex += 1;
    indices.set(node, currentIndex);
    lowLink.set(node, currentIndex);
    stack.push(node);
    onStack.add(node);

    for (const next of adjacency.get(node) ?? []) {
      if (next < start) {
        continue;
      }
      if (!indices.has(next)) {
        strongConnect(next);
        const nodeLow = lowLink.get(node) ?? currentIndex;
        const nextLow = lowLink.get(next) ?? currentIndex;
        lowLink.set(node, Math.min(nodeLow, nextLow));
      } else if (onStack.has(next)) {
        const nodeLow = lowLink.get(node) ?? currentIndex;
        const nextIndexVal = indices.get(next) ?? currentIndex;
        lowLink.set(node, Math.min(nodeLow, nextIndexVal));
      }
    }

    if (lowLink.get(node) === currentIndex) {
      const component = new Set<string>();
      while (stack.length > 0) {
        const member = stack.pop();
        if (member === undefined) {
          break;
        }
        onStack.delete(member);
        component.add(member);
        if (member === node) {
          break;
        }
      }
      if (node === start) {
        targetComponent = component;
      }
    }
  }

  strongConnect(start);
  return targetComponent;
}

/** 检出文件级运行时依赖图中的所有基础环路（忽略纯类型导入）。 */
export function findFileRuntimeCycles(edges: readonly ResolvedEdge[]): string[][] {
  const adjacency = new Map<string, Set<string>>();

  for (const edge of edges) {
    if (edge.isTypeOnly) {
      continue;
    }
    let neighbors = adjacency.get(edge.from);
    if (!neighbors) {
      neighbors = new Set<string>();
      adjacency.set(edge.from, neighbors);
    }
    neighbors.add(edge.to);
  }

  const nodes = Array.from(adjacency.keys()).sort();
  const cycles: string[][] = [];

  for (const start of nodes) {
    const scc = findStronglyConnectedComponentContaining(start, adjacency);
    const hasSelfLoop = adjacency.get(start)?.has(start) ?? false;
    if (scc.size < 2 && !hasSelfLoop) {
      continue;
    }

    const blocked = new Set<string>();
    const unblockMap = new Map<string, Set<string>>();
    const pathStack: string[] = [];

    function unblock(node: string) {
      blocked.delete(node);
      const dependents = unblockMap.get(node);
      if (!dependents) {
        return;
      }
      unblockMap.delete(node);
      for (const dependent of dependents) {
        if (blocked.has(dependent)) {
          unblock(dependent);
        }
      }
    }

    function circuit(node: string): boolean {
      let foundCycle = false;
      pathStack.push(node);
      blocked.add(node);

      const neighbors = Array.from(adjacency.get(node) ?? [])
        .filter((next) => scc.has(next))
        .sort();

      for (const next of neighbors) {
        if (next === start) {
          cycles.push([...pathStack, start]);
          foundCycle = true;
        } else if (!blocked.has(next)) {
          if (circuit(next)) {
            foundCycle = true;
          }
        }
      }

      if (foundCycle) {
        unblock(node);
      } else {
        for (const next of neighbors) {
          let dependents = unblockMap.get(next);
          if (!dependents) {
            dependents = new Set<string>();
            unblockMap.set(next, dependents);
          }
          dependents.add(node);
        }
      }

      pathStack.pop();
      return foundCycle;
    }

    circuit(start);
  }

  return cycles;
}

export type TestHygieneViolation = {
  line: number;
  kind: 'only' | 'unexplained_skip' | 'no_assertions';
  detail: string;
};

const TEST_FRAMEWORK_ROOTS = new Set(['it', 'test', 'describe', 'suite']);
const TEST_CASE_ROOTS = new Set(['it', 'test']);
const NON_CASE_TEST_MODIFIERS = new Set([
  'describe',
  'beforeEach',
  'afterEach',
  'beforeAll',
  'afterAll',
  'step',
  'use',
  'setTimeout',
  'slow',
  'extend',
  'info',
  'skip',
  'todo',
  'fixme',
]);

interface ClassifiedTestCall {
  root: string;
  modifiers: string[];
  isEachOrForGenerator: boolean;
}

function unwrapCalleeChain(expr: ts.Expression): { root: string | null; modifiers: string[] } {
  const modifiers: string[] = [];
  let current: ts.Expression = expr;

  while (ts.isPropertyAccessExpression(current)) {
    modifiers.unshift(current.name.text);
    current = current.expression;
  }

  if (ts.isIdentifier(current)) {
    return { root: current.text, modifiers };
  }

  return { root: null, modifiers };
}

function classifyTestCall(node: ts.CallExpression): ClassifiedTestCall | null {
  const direct = unwrapCalleeChain(node.expression);
  if (direct.root && TEST_FRAMEWORK_ROOTS.has(direct.root)) {
    const isEachOrForGenerator = direct.modifiers.includes('each') || direct.modifiers.includes('for');
    return { root: direct.root, modifiers: direct.modifiers, isEachOrForGenerator };
  }

  if (ts.isCallExpression(node.expression)) {
    const inner = unwrapCalleeChain(node.expression.expression);
    if (
      inner.root &&
      TEST_FRAMEWORK_ROOTS.has(inner.root) &&
      (inner.modifiers.includes('each') || inner.modifiers.includes('for'))
    ) {
      return { root: inner.root, modifiers: inner.modifiers, isEachOrForGenerator: false };
    }
  }

  if (ts.isPropertyAccessExpression(node.expression) && ts.isCallExpression(node.expression.expression)) {
    const inner = unwrapCalleeChain(node.expression.expression.expression);
    if (
      inner.root &&
      TEST_FRAMEWORK_ROOTS.has(inner.root) &&
      (inner.modifiers.includes('each') || inner.modifiers.includes('for'))
    ) {
      return {
        root: inner.root,
        modifiers: [...inner.modifiers, node.expression.name.text],
        isEachOrForGenerator: false,
      };
    }
  }

  return null;
}

function hasNonEmptyCommentText(commentRaw: string): boolean {
  if (commentRaw.startsWith('//')) {
    return commentRaw.slice(2).trim().length > 0;
  }
  if (commentRaw.startsWith('/*') && commentRaw.endsWith('*/')) {
    return (
      commentRaw
        .slice(2, -2)
        .replace(/^\s*\*/gm, '')
        .trim().length > 0
    );
  }
  return commentRaw.trim().length > 0;
}

function hasReasonCommentForSkip(
  sourceFile: ts.SourceFile,
  content: string,
  callNode: ts.CallExpression,
  callLine: number,
  reasonComments: ReadonlyArray<{ startLine: number; endLine: number }>,
): boolean {
  if (reasonComments.some((c) => c.startLine <= callLine && c.endLine >= callLine)) {
    return true;
  }

  let current: ts.Node | undefined = callNode;
  while (current && !ts.isSourceFile(current)) {
    const currentStartLine = sourceFile.getLineAndCharacterOfPosition(current.getStart(sourceFile)).line + 1;
    if (currentStartLine !== callLine) {
      break;
    }
    const leading = ts.getLeadingCommentRanges(content, current.pos) ?? [];
    for (const range of leading) {
      if (!hasNonEmptyCommentText(content.slice(range.pos, range.end))) {
        continue;
      }
      const endLine = sourceFile.getLineAndCharacterOfPosition(Math.max(range.pos, range.end - 1)).line + 1;
      if (endLine === callLine - 1 || endLine === callLine) {
        return true;
      }
    }
    current = current.parent;
  }

  return false;
}

function isAssertionCallee(expr: ts.Expression): boolean {
  if (ts.isIdentifier(expr)) {
    return expr.text === 'expect' || expr.text === 'assert' || /^assert[A-Z_]/.test(expr.text);
  }
  if (ts.isPropertyAccessExpression(expr)) {
    if (ts.isIdentifier(expr.expression)) {
      if (expr.expression.text === 'expect' || expr.expression.text === 'assert') {
        return true;
      }
      if (expr.expression.text === 'fc' && expr.name.text === 'assert') {
        return true;
      }
    }
    if (/^assert[A-Z_]/.test(expr.name.text)) {
      return true;
    }
  }
  return false;
}

function collectLocalTestHelpers(sourceFile: ts.SourceFile): Map<string, ts.Node> {
  const helpers = new Map<string, ts.Node>();

  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      helpers.set(node.name.text, node.body);
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const fn = unwrapFunctionExpression(node.initializer);
      if (fn) {
        helpers.set(node.name.text, fn.body);
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return helpers;
}

function nodeContainsAssertion(rootNode: ts.Node, localHelpers: ReadonlyMap<string, ts.Node>): boolean {
  const visitedHelpers = new Set<string>();
  const queue: Array<{ node: ts.Node; depth: number }> = [{ node: rootNode, depth: 0 }];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      break;
    }
    let found = false;
    const calledHelpers: string[] = [];

    function visit(node: ts.Node) {
      if (found) {
        return;
      }
      if (ts.isCallExpression(node)) {
        if (isAssertionCallee(node.expression)) {
          found = true;
          return;
        }
        if (ts.isIdentifier(node.expression)) {
          calledHelpers.push(node.expression.text);
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(current.node);
    if (found) {
      return true;
    }

    if (current.depth < MAX_CALL_GRAPH_DEPTH) {
      for (const name of calledHelpers) {
        if (visitedHelpers.has(name)) {
          continue;
        }
        const helperBody = localHelpers.get(name);
        if (helperBody) {
          visitedHelpers.add(name);
          queue.push({ node: helperBody, depth: current.depth + 1 });
        }
      }
    }
  }

  return false;
}

export function scanTestHygiene(filePath: string, content: string): TestHygieneViolation[] {
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, getScriptKind(filePath));
  const reasonComments = collectSourceComments(sourceFile, content)
    .filter((range) => hasNonEmptyCommentText(content.slice(range.pos, range.end)))
    .map((range) => ({
      startLine: sourceFile.getLineAndCharacterOfPosition(range.pos).line + 1,
      endLine: sourceFile.getLineAndCharacterOfPosition(Math.max(range.pos, range.end - 1)).line + 1,
    }));

  const localHelpers = collectLocalTestHelpers(sourceFile);
  const violations: TestHygieneViolation[] = [];
  let activeTestCaseCount = 0;
  let skippedOrTodoCaseCount = 0;

  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const classified = classifyTestCall(node);
      if (classified && !classified.isEachOrForGenerator) {
        const callLine = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        const calleeText = node.expression.getText(sourceFile);

        if (classified.modifiers.includes('only')) {
          violations.push({ line: callLine, kind: 'only', detail: calleeText });
        }

        if (classified.modifiers.includes('skip')) {
          skippedOrTodoCaseCount += 1;
          if (!hasReasonCommentForSkip(sourceFile, content, node, callLine, reasonComments)) {
            violations.push({ line: callLine, kind: 'unexplained_skip', detail: calleeText });
          }
        } else if (classified.modifiers.includes('todo') || classified.modifiers.includes('fixme')) {
          skippedOrTodoCaseCount += 1;
        } else if (
          TEST_CASE_ROOTS.has(classified.root) &&
          !classified.modifiers.some((mod) => NON_CASE_TEST_MODIFIERS.has(mod))
        ) {
          activeTestCaseCount += 1;
          const fnArg = node.arguments.find((arg) => ts.isArrowFunction(arg) || ts.isFunctionExpression(arg));
          const targetBody =
            fnArg ??
            (node.arguments[1] && ts.isIdentifier(node.arguments[1])
              ? localHelpers.get(node.arguments[1].text)
              : undefined);
          if (!targetBody || !nodeContainsAssertion(targetBody, localHelpers)) {
            const firstArg = node.arguments[0];
            const caseLabel =
              firstArg && (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg))
                ? `${calleeText}('${firstArg.text}')`
                : calleeText;
            violations.push({ line: callLine, kind: 'no_assertions', detail: caseLabel });
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);

  const isTestOrSpecFile = /\.(?:test|spec)\.[tj]sx?$/i.test(filePath);
  if (
    isTestOrSpecFile &&
    activeTestCaseCount === 0 &&
    skippedOrTodoCaseCount === 0 &&
    !nodeContainsAssertion(sourceFile, localHelpers)
  ) {
    violations.push({ line: 1, kind: 'no_assertions', detail: filePath });
  }

  return violations;
}

export type SensitiveLeakViolation = { line: number; kind: 'forbidden_key' | 'forbidden_sql_column'; token: string };

const FORBIDDEN_READ_MODEL_KEYS = new Set([
  'email',
  'login',
  'passwordHash',
  'password_hash',
  'tokenHash',
  'token_hash',
  'secret',
  'description',
]);

const FORBIDDEN_SQL_COLUMN_PATTERN = /\b(password_hash|token_hash)\b/gi;

function extractObjectPropertyKeyName(node: ts.ObjectLiteralElementLike): string | null {
  if (ts.isShorthandPropertyAssignment(node)) {
    return node.name.text;
  }
  if (ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node)) {
    if (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) || ts.isNoSubstitutionTemplateLiteral(node.name)) {
      return node.name.text;
    }
    if (
      ts.isComputedPropertyName(node.name) &&
      (ts.isStringLiteral(node.name.expression) || ts.isNoSubstitutionTemplateLiteral(node.name.expression))
    ) {
      return node.name.expression.text;
    }
  }
  return null;
}

function isWhitelistedRegisterToolDescription(node: ts.ObjectLiteralElementLike, keyName: string): boolean {
  if (keyName !== 'description' || !ts.isObjectLiteralExpression(node.parent)) {
    return false;
  }
  const objParent = node.parent.parent;
  if (!ts.isCallExpression(objParent) || objParent.arguments[1] !== node.parent) {
    return false;
  }
  return ts.isPropertyAccessExpression(objParent.expression) && objParent.expression.name.text === 'registerTool';
}

function isIgnoredLiteralForSqlScan(node: ts.Node): boolean {
  const parent = node.parent;
  if (!parent) {
    return false;
  }
  if ((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node) {
    return true;
  }
  if (
    (ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isGetAccessorDeclaration(parent)) &&
    parent.name === node
  ) {
    return true;
  }
  if (ts.isComputedPropertyName(parent) && parent.parent && ts.isPropertyAssignment(parent.parent)) {
    return true;
  }
  return false;
}

export function scanReadModelSensitiveLeaks(filePath: string, content: string): SensitiveLeakViolation[] {
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, getScriptKind(filePath));
  const violations: SensitiveLeakViolation[] = [];

  function visit(node: ts.Node) {
    if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        const keyName = extractObjectPropertyKeyName(prop);
        if (keyName && FORBIDDEN_READ_MODEL_KEYS.has(keyName) && !isWhitelistedRegisterToolDescription(prop, keyName)) {
          const line = sourceFile.getLineAndCharacterOfPosition(prop.getStart(sourceFile)).line + 1;
          violations.push({ line, kind: 'forbidden_key', token: keyName });
        }
      }
    } else if (
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)) &&
      !isIgnoredLiteralForSqlScan(node)
    ) {
      const baseLine = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      for (const match of node.text.matchAll(FORBIDDEN_SQL_COLUMN_PATTERN)) {
        const offset = match.index ?? 0;
        const line = baseLine + node.text.slice(0, offset).split('\n').length - 1;
        violations.push({ line, kind: 'forbidden_sql_column', token: match[1].toLowerCase() });
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

export type RawTransactionUsage = {
  line: number;
  detail: string;
};

function isServerDbModuleSpecifier(specifier: string): boolean {
  const clean = specifier.replace(/\.(?:[cm]?[tj]sx?)$/, '');
  return clean === '@/server/db' || clean === './db' || clean === '../db' || clean.endsWith('/db');
}

function unwrapAwaitDynamicDbImport(expr: ts.Expression): boolean {
  const unwrapped = unwrapExpression(expr);
  const inner = ts.isAwaitExpression(unwrapped) ? unwrapExpression(unwrapped.expression) : unwrapped;
  if (
    ts.isCallExpression(inner) &&
    inner.expression.kind === ts.SyntaxKind.ImportKeyword &&
    inner.arguments.length > 0
  ) {
    const arg = inner.arguments[0];
    if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
      return isServerDbModuleSpecifier(arg.text);
    }
  }
  return false;
}

export function scanRawTransactionUsage(filePath: string, content: string): Array<{ line: number; detail: string }> {
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, getScriptKind(filePath));
  const violations: RawTransactionUsage[] = [];
  const localTxAliases = new Set<string>();
  const dbNamespaceAliases = new Set<string>();

  for (const stmt of sourceFile.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      if (!isServerDbModuleSpecifier(stmt.moduleSpecifier.text)) {
        continue;
      }
      const clause = stmt.importClause;
      if (!clause || clause.isTypeOnly) {
        continue;
      }
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) {
          if (el.isTypeOnly) {
            continue;
          }
          const importedName = el.propertyName ? el.propertyName.text : el.name.text;
          if (importedName === 'transaction') {
            localTxAliases.add(el.name.text);
            const line = sourceFile.getLineAndCharacterOfPosition(el.getStart(sourceFile)).line + 1;
            violations.push({
              line,
              detail: el.propertyName
                ? `import { transaction as ${el.name.text} } from '${stmt.moduleSpecifier.text}'`
                : `import { transaction } from '${stmt.moduleSpecifier.text}'`,
            });
          }
        }
      } else if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
        dbNamespaceAliases.add(clause.namedBindings.name.text);
      }
    } else if (
      ts.isExportDeclaration(stmt) &&
      !stmt.isTypeOnly &&
      stmt.moduleSpecifier &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      isServerDbModuleSpecifier(stmt.moduleSpecifier.text)
    ) {
      if (!stmt.exportClause) {
        const line = sourceFile.getLineAndCharacterOfPosition(stmt.getStart(sourceFile)).line + 1;
        violations.push({
          line,
          detail: `export * from '${stmt.moduleSpecifier.text}'`,
        });
      } else if (ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          if (el.isTypeOnly) {
            continue;
          }
          const exportedOrig = el.propertyName ? el.propertyName.text : el.name.text;
          if (exportedOrig === 'transaction') {
            const line = sourceFile.getLineAndCharacterOfPosition(el.getStart(sourceFile)).line + 1;
            violations.push({
              line,
              detail: el.propertyName
                ? `export { transaction as ${el.name.text} } from '${stmt.moduleSpecifier.text}'`
                : `export { transaction } from '${stmt.moduleSpecifier.text}'`,
            });
          }
        }
      }
    }
  }

  function visit(node: ts.Node) {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isObjectBindingPattern(node.name) &&
      unwrapAwaitDynamicDbImport(node.initializer)
    ) {
      for (const el of node.name.elements) {
        if (!ts.isBindingElement(el) || !ts.isIdentifier(el.name)) {
          continue;
        }
        const propName = el.propertyName
          ? ts.isIdentifier(el.propertyName)
            ? el.propertyName.text
            : ts.isStringLiteral(el.propertyName)
              ? el.propertyName.text
              : null
          : el.name.text;
        if (propName === 'transaction') {
          localTxAliases.add(el.name.text);
          const line = sourceFile.getLineAndCharacterOfPosition(el.getStart(sourceFile)).line + 1;
          violations.push({ line, detail: `dynamic import transaction as ${el.name.text}` });
        }
      }
    }

    if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (ts.isIdentifier(callee) && localTxAliases.has(callee.text)) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        violations.push({ line, detail: `${callee.text}()` });
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === 'transaction' &&
        ((ts.isIdentifier(callee.expression) && dbNamespaceAliases.has(callee.expression.text)) ||
          unwrapAwaitDynamicDbImport(callee.expression))
      ) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        violations.push({ line, detail: `${callee.getText(sourceFile)}()` });
      }
    } else if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'transaction' &&
      !(ts.isCallExpression(node.parent) && unwrapExpression(node.parent.expression) === node) &&
      ((ts.isIdentifier(node.expression) && dbNamespaceAliases.has(node.expression.text)) ||
        unwrapAwaitDynamicDbImport(node.expression))
    ) {
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      violations.push({ line, detail: node.getText(sourceFile) });
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations.sort((a, b) => a.line - b.line);
}
