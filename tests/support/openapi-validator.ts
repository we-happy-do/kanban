import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020, { type ErrorObject, type ValidateFunction } from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { parse as parseYaml } from 'yaml';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OPENAPI_PATH = path.join(REPO_ROOT, 'docs/api/openapi.yaml');
const OPENAPI_SCHEMA_ID = 'openapi.yaml';
const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']);

interface ValidatorRegistry {
  document: Record<string, unknown>;
  pointers: Map<string, string>;
  ajv: Ajv2020;
  validators: Map<string, ValidateFunction>;
}

let cachedRegistry: ValidatorRegistry | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapeJsonPointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function formatAjvError(error: ErrorObject): string {
  const instancePath = error.instancePath || '/';
  const paramsText = error.params && Object.keys(error.params).length > 0 ? ` ${JSON.stringify(error.params)}` : '';
  return `路径 ${instancePath} [${error.keyword}]：${error.message ?? '不符合 Schema 约束'}${paramsText}`;
}

function collectOperationPointers(document: Record<string, unknown>): Map<string, string> {
  const paths = document.paths;
  if (!isRecord(paths)) {
    throw new Error('docs/api/openapi.yaml 缺少有效的 paths 定义。');
  }

  const pointers = new Map<string, string>();
  for (const [routePath, pathItem] of Object.entries(paths)) {
    if (!isRecord(pathItem)) continue;

    for (const [method, operation] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.has(method.toLowerCase()) || !isRecord(operation)) continue;

      const operationId = operation.operationId;
      if (typeof operationId !== 'string' || operationId.trim() === '') {
        throw new Error(`docs/api/openapi.yaml 中 ${method.toUpperCase()} ${routePath} 缺少有效的 operationId。`);
      }

      if (pointers.has(operationId)) {
        throw new Error(`docs/api/openapi.yaml 存在重复的 operationId "${operationId}"。`);
      }

      const responses = operation.responses;
      const okResponse = isRecord(responses) ? responses['200'] : undefined;
      const content = isRecord(okResponse) ? okResponse.content : undefined;
      const jsonMedia = isRecord(content) ? content['application/json'] : undefined;
      const schema = isRecord(jsonMedia) ? jsonMedia.schema : undefined;
      if (!isRecord(schema)) {
        throw new Error(
          `docs/api/openapi.yaml 中 operationId "${operationId}"（${method.toUpperCase()} ${routePath}）缺少 200 application/json 响应 Schema。`,
        );
      }

      const pointer = `${OPENAPI_SCHEMA_ID}#/paths/${escapeJsonPointer(routePath)}/${escapeJsonPointer(method)}/responses/200/content/application~1json/schema`;
      pointers.set(operationId, pointer);
    }
  }

  return pointers;
}

function getRegistry(): ValidatorRegistry {
  if (cachedRegistry) {
    return cachedRegistry;
  }

  const rawText = readFileSync(OPENAPI_PATH, 'utf8');
  const parsed: unknown = parseYaml(rawText);
  if (!isRecord(parsed)) {
    throw new Error('docs/api/openapi.yaml 解析结果不是有效的对象文档。');
  }

  const pointers = collectOperationPointers(parsed);
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  ajv.addSchema({ $id: OPENAPI_SCHEMA_ID, ...parsed });

  cachedRegistry = {
    document: parsed,
    pointers,
    ajv,
    validators: new Map<string, ValidateFunction>(),
  };
  return cachedRegistry;
}

export function loadOpenApiDocument(): Record<string, unknown> {
  return getRegistry().document;
}

export function listOpenApiOperationIds(): string[] {
  return Array.from(getRegistry().pointers.keys());
}

export function validateOpenApiResponse(operationId: string, payload: unknown): { valid: boolean; errors: string[] } {
  const registry = getRegistry();
  const pointer = registry.pointers.get(operationId);
  if (!pointer) {
    return {
      valid: false,
      errors: [`未在 docs/api/openapi.yaml 中找到 operationId "${operationId}"。`],
    };
  }

  let validate = registry.validators.get(operationId);
  if (!validate) {
    validate = registry.ajv.getSchema(pointer);
    if (!validate) {
      throw new Error(`无法根据 JSON Pointer "${pointer}" 编译 operationId "${operationId}" 的响应 Schema。`);
    }
    registry.validators.set(operationId, validate);
  }

  const valid = validate(payload);
  if (valid) {
    return { valid: true, errors: [] };
  }

  const errors = (validate.errors ?? []).map(formatAjvError);
  return {
    valid: false,
    errors: errors.length > 0 ? errors : [`operationId "${operationId}" 响应未通过 OpenAPI 3.1 Schema 校验。`],
  };
}

export function assertMatchesOpenApi(operationId: string, payload: unknown): void {
  const result = validateOpenApiResponse(operationId, payload);
  if (!result.valid) {
    throw new Error(
      `OpenAPI 响应契约校验失败（operationId: ${operationId}）：\n${result.errors.map((err) => `  - ${err}`).join('\n')}`,
    );
  }
}
