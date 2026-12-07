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

export function scanForbiddenComments(filePath: string, content: string): Array<{ line: number; token: string }> {
  const scriptKind = getScriptKind(filePath);
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);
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

  const commentRanges = Array.from(commentRangesByKey.values())
    .filter((range) => !jsxTextSpans.some((span) => range.pos >= span.pos && range.end <= span.end))
    .sort((a, b) => a.pos - b.pos);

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
