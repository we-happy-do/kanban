import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as postTbApi } from '@/app/api/tb/route';
import { addProjectMember, bootstrapAdmin, createAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, login } from '@/server/accounts/auth';
import { issueWorkspaceToken } from '@/server/integrations/workspace-tokens';
import { createProject } from '@/server/projects/access';
import { addUtcDays, resolveTimezone, todayInTimezone } from '@/server/reporting/timezone';
import { createItem } from '@/server/work-items/commands';
import { saveCustomField } from '@/server/work-items/custom-fields';
import { listStatuses, saveIteration } from '@/server/work-items/settings';
import type { TbRunContext } from '@/server/tb/types';
import { runTb } from '../../scripts/tb';
import { withTestDatabase } from '../support/setup-db';

type TbJsonResponse =
  | { ok: true; command: string; dryRun: boolean; data: Record<string, unknown> }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

type StandaloneTbRunner = (argv: readonly string[], ctx?: TbRunContext) => Promise<number>;

async function loadStandaloneRunner(): Promise<StandaloneTbRunner> {
  const standalonePath = path.resolve(process.cwd(), 'skills/traceboard-cli/tb.mjs');
  if (!existsSync(standalonePath)) {
    throw new Error(`找不到独立客户端文件：${standalonePath}`);
  }
  const mod = (await import(pathToFileURL(standalonePath).href)) as {
    runStandaloneTb?: StandaloneTbRunner;
  };
  if (typeof mod.runStandaloneTb !== 'function') {
    throw new Error(`独立客户端缺少 runStandaloneTb 导出：${standalonePath}`);
  }
  return mod.runStandaloneTb;
}

function makeRouteFetch(): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return postTbApi(new Request(url, init));
  };
}

async function execClient(
  runner: StandaloneTbRunner,
  argv: string[],
  ctx: Partial<TbRunContext> = {},
): Promise<{ code: number; payload: TbJsonResponse; stderr: string }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runner([...argv, '--json'], {
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
    stdinText: async () => '',
    fetchImpl: makeRouteFetch(),
    closeDbOnExit: false,
    ...ctx,
  });
  return { code, payload: JSON.parse(stdout.join('\n')) as TbJsonResponse, stderr: stderr.join('\n') };
}

async function withBridgeHttpServer(fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v);
      else if (Array.isArray(v)) headers.set(k, v.join(', '));
    }
    const targetUrl = `http://${req.headers.host ?? '127.0.0.1'}${req.url ?? '/api/tb'}`;
    const apiRes = await postTbApi(
      new Request(targetUrl, {
        method: req.method,
        headers,
        body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
      }),
    );
    res.writeHead(apiRes.status, Object.fromEntries(apiRes.headers.entries()));
    res.end(await apiRes.text());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

describe('tb standalone client vs scripts/tb remote contract parity', () => {
  let clean: (() => Promise<void>) | undefined;
  let tempDir: string;
  let adminId: string;
  let aliceId: string;
  let projA: { id: string; code: string; name: string };
  let projB: { id: string; code: string; name: string };
  let wsRwSecret: string;
  let wsRoSecret: string;
  let today: string;

  afterAll(async () => {
    await clean?.();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await clean?.();
    clean = await withTestDatabase();
    if (!tempDir) {
      tempDir = mkdtempSync(path.join(tmpdir(), 'tb-standalone-remote-'));
    }

    const root = await bootstrapAdmin({
      login: 'admin',
      displayName: '主管理员',
      email: 'admin@example.com',
      password: 'AdminPassword123!',
    });
    adminId = root.userId;
    const adminActor = { kind: 'user' as const, userId: adminId };

    const alice = await createAccount(adminActor, {
      login: 'alice_tm',
      displayName: 'Alice',
      email: 'alice@example.com',
    });
    await changePassword((await login('alice_tm', alice.credential)).secret, 'AlicePass123!');
    aliceId = alice.userId;

    today = todayInTimezone(resolveTimezone());
    projA = await createProject(adminActor, { code: 'CTRA', name: '契约项目A', adminUserId: adminId });
    projB = await createProject(adminActor, { code: 'CTRB', name: '契约项目B', adminUserId: adminId });

    for (const proj of [projA, projB]) {
      await addProjectMember(adminActor, proj.id, 'alice_tm');
      await setProjectMembership(adminActor, proj.id, aliceId, 'member');
      const iter = await saveIteration(adminActor, proj.id, {
        name: 'Sprint-1',
        startsOn: addUtcDays(today, -3),
        endsOn: addUtcDays(today, 11),
      });
      const statuses = await listStatuses(adminActor, proj.id);
      const started = statuses.find((s) => s.category === 'started')!;
      const completed = statuses.find((s) => s.category === 'completed')!;

      await saveCustomField(adminActor, proj.id, {
        name: '模块',
        fieldType: 'single_select',
        required: false,
        options: [{ label: '核心' }, { label: '外围' }],
      });

      await createItem(adminActor, proj.id, {
        scope: { kind: 'iteration', iterationId: iter.id },
        title: `${proj.code} 三天内到期任务`,
        type: 'task',
        statusId: started.id,
        assigneeId: aliceId,
        priority: 'high',
        dueDate: addUtcDays(today, 2),
        estimateDays: 2,
        externalKey: 'SEED-1',
        externalUrl: 'https://pm.lan/SEED-1',
      });
      await createItem(adminActor, proj.id, {
        scope: { kind: 'iteration', iterationId: iter.id },
        title: `${proj.code} 已完成任务`,
        type: 'task',
        statusId: completed.id,
        assigneeId: aliceId,
        dueDate: addUtcDays(today, 1),
      });
      await createItem(adminActor, proj.id, {
        scope: { kind: 'iteration', iterationId: iter.id },
        title: `${proj.code} 五天后到期任务`,
        type: 'task',
        statusId: started.id,
        assigneeId: aliceId,
        dueDate: addUtcDays(today, 5),
      });
    }

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    wsRwSecret = (
      await issueWorkspaceToken(adminActor, {
        name: '契约读写全局令牌',
        expiresAt,
        scope: 'read_write',
        allowComments: true,
      })
    ).secret;
    wsRoSecret = (
      await issueWorkspaceToken(adminActor, {
        name: '契约只读全局令牌',
        expiresAt,
        scope: 'read_only',
        allowComments: false,
      })
    ).secret;
  });

  it('matches_scripts_tb_for_global_query_file_import_input_create_and_csv_export', async () => {
    const runStandaloneTb = await loadStandaloneRunner();
    const cfgPath = path.join(tempDir, 'shared-tb.json');
    const sharedEnv = { TB_CONFIG: cfgPath };

    // 0. Interoperable config set / show: standalone writes config, scripts/tb uses it & vice versa
    const cfgSetStandalone = await execClient(
      runStandaloneTb,
      ['config', 'set', '--profile', 'GLOBAL', '--url', 'https://tb.lan', '--token', wsRwSecret, '--default'],
      { env: sharedEnv },
    );
    const cfgShowInRepo = await execClient(runTb, ['config', 'show'], { env: sharedEnv });
    expect(cfgSetStandalone.code).toBe(0);
    expect(cfgShowInRepo.code).toBe(0);
    if (cfgShowInRepo.payload.ok) {
      expect(cfgShowInRepo.payload.data.defaultProfile).toBe('GLOBAL');
    }

    // 1. Global token `items list --open --due-in-days 3`
    const listArgs = [
      '--url',
      'https://tb.lan',
      '--token',
      wsRwSecret,
      'items',
      'list',
      '--open',
      '--due-in-days',
      '3',
    ];
    const listInRepo = await execClient(runTb, listArgs, { env: sharedEnv });
    const listStandalone = await execClient(runStandaloneTb, listArgs, { env: sharedEnv });
    expect(listStandalone.code).toBe(0);
    expect(listStandalone.code).toBe(listInRepo.code);
    expect(listStandalone.payload).toEqual(listInRepo.payload);
    if (listStandalone.payload.ok) {
      const items = listStandalone.payload.data.items as Array<{
        shortNumber: string;
        assigneeLogin: string | null;
      }>;
      expect(items.map((i) => i.shortNumber)).toEqual(['CTRA-1', 'CTRB-1']);
      expect(items.every((i) => i.assigneeLogin === 'alice_tm')).toBe(true);
    }

    // 2. Local `--file <jsonPath>` bridging `items import` (with `externalKey`)
    const importPayload = [
      {
        externalKey: 'EXT-SYNC-100',
        externalUrl: 'https://pm.lan/EXT-SYNC-100',
        title: '外部需求同步单100',
        type: 'requirement',
        priority: 'high',
        assignee: 'alice_tm',
      },
      {
        externalKey: 'SEED-1',
        title: '三天内到期任务（已增量更新）',
      },
    ];
    const importFile = path.join(tempDir, 'import.json');
    writeFileSync(importFile, JSON.stringify(importPayload), 'utf8');

    // Dry-run parity on exact same project & file
    const dryInRepo = await execClient(
      runTb,
      ['items', 'import', '--project', projA.code, '--file', importFile, '--dry-run'],
      { env: sharedEnv },
    );
    const dryStandalone = await execClient(
      runStandaloneTb,
      ['items', 'import', '--project', projA.code, '--file', importFile, '--dry-run'],
      { env: sharedEnv },
    );
    expect(dryStandalone.code).toBe(0);
    expect(dryStandalone.code).toBe(dryInRepo.code);
    expect(dryStandalone.payload).toEqual(dryInRepo.payload);

    // Real commit parity across identical projects A (scripts/tb) & B (tb.mjs)
    const impInRepo = await execClient(runTb, ['items', 'import', '--project', projA.code, '--file', importFile], {
      env: sharedEnv,
    });
    const impStandalone = await execClient(
      runStandaloneTb,
      ['items', 'import', '--project', projB.code, '--file', importFile],
      { env: sharedEnv },
    );
    expect(impStandalone.code).toBe(0);
    expect(impStandalone.code).toBe(impInRepo.code);
    expect(impStandalone.payload.ok).toBe(true);
    expect(impInRepo.payload.ok).toBe(true);
    if (impStandalone.payload.ok && impInRepo.payload.ok) {
      expect(impStandalone.payload.command).toBe(impInRepo.payload.command);
      expect(impStandalone.payload.dryRun).toBe(impInRepo.payload.dryRun);
      expect(impStandalone.payload.data.created).toBe(1);
      expect(impStandalone.payload.data.updated).toBe(1);
      expect(impStandalone.payload.data.created).toBe(impInRepo.payload.data.created);
      expect(impStandalone.payload.data.updated).toBe(impInRepo.payload.data.updated);
      const resA = impInRepo.payload.data.results as Array<{
        row: number;
        action: string;
        externalKey: string | null;
        item: { title: string; externalUrl: string | null };
      }>;
      const resB = impStandalone.payload.data.results as Array<{
        row: number;
        action: string;
        externalKey: string | null;
        item: { title: string; externalUrl: string | null };
      }>;
      expect(
        resB.map((r) => ({
          row: r.row,
          action: r.action,
          externalKey: r.externalKey,
          title: r.item.title,
          externalUrl: r.item.externalUrl,
        })),
      ).toEqual(
        resA.map((r) => ({
          row: r.row,
          action: r.action,
          externalKey: r.externalKey,
          title: r.item.title,
          externalUrl: r.item.externalUrl,
        })),
      );
      expect(resB[0]?.externalKey).toBe('EXT-SYNC-100');
    }

    // 3. Local `--input <jsonPath>` & `--fields <fieldsPath>` bridging `items create`
    const createInputFile = path.join(tempDir, 'create-input.json');
    writeFileSync(
      createInputFile,
      JSON.stringify({
        title: '通过本地JSON文件创建',
        type: 'task',
        priority: 'urgent',
        assignee: 'alice_tm',
        externalKey: 'EXT-CREATE-200',
        externalUrl: 'https://pm.lan/EXT-CREATE-200',
      }),
      'utf8',
    );
    const fieldsInputFile = path.join(tempDir, 'create-fields.json');
    writeFileSync(fieldsInputFile, JSON.stringify({ 模块: '核心' }), 'utf8');

    const createInRepo = await execClient(
      runTb,
      ['items', 'create', '--project', projA.code, '--input', createInputFile, '--fields', fieldsInputFile],
      { env: sharedEnv },
    );
    const createStandalone = await execClient(
      runStandaloneTb,
      ['items', 'create', '--project', projB.code, '--input', createInputFile, '--fields', fieldsInputFile],
      { env: sharedEnv },
    );
    expect(createStandalone.code).toBe(0);
    expect(createStandalone.code).toBe(createInRepo.code);
    expect(createStandalone.payload.ok).toBe(true);
    expect(createInRepo.payload.ok).toBe(true);
    if (createStandalone.payload.ok && createInRepo.payload.ok) {
      expect(createStandalone.payload.command).toBe(createInRepo.payload.command);
      expect(createStandalone.payload.dryRun).toBe(createInRepo.payload.dryRun);
      const itemA = createInRepo.payload.data.item as Record<string, unknown>;
      const itemB = createStandalone.payload.data.item as Record<string, unknown>;
      expect(itemB.title).toBe(itemA.title);
      expect(itemB.priority).toBe(itemA.priority);
      expect(itemB.externalKey).toBe(itemA.externalKey);
      expect(itemB.externalUrl).toBe(itemA.externalUrl);
      expect(itemB.number).toBe(itemA.number);
    }

    // Also verify non-JSON --fields flag (settings fields set-required-builtins) is NOT treated as a file path
    const reqBuiltinsArgs = [
      'settings',
      'fields',
      'set-required-builtins',
      '--project',
      projA.code,
      '--fields',
      'assignee,dueDate',
    ];
    const reqInRepo = await execClient(runTb, reqBuiltinsArgs, { env: sharedEnv });
    const reqStandalone = await execClient(runStandaloneTb, reqBuiltinsArgs, { env: sharedEnv });
    expect(reqStandalone.code).toBe(0);
    expect(reqStandalone.code).toBe(reqInRepo.code);
    expect(reqStandalone.payload).toEqual(reqInRepo.payload);

    // 4. `items export --format csv --out <outPath>` writes identical CSV file locally
    const outCsvRepo = path.join(tempDir, 'export-repo.csv');
    const outCsvStandalone = path.join(tempDir, 'export-standalone.csv');
    const exportInRepo = await execClient(
      runTb,
      ['items', 'export', '--project', projA.code, '--scope', 'backlog', '--format', 'csv', '--out', outCsvRepo],
      { env: sharedEnv },
    );
    const exportStandalone = await execClient(
      runStandaloneTb,
      ['items', 'export', '--project', projA.code, '--scope', 'backlog', '--format', 'csv', '--out', outCsvStandalone],
      { env: sharedEnv },
    );
    expect(exportStandalone.code).toBe(0);
    expect(exportStandalone.code).toBe(exportInRepo.code);
    expect(readFileSync(outCsvStandalone, 'utf8')).toBe(readFileSync(outCsvRepo, 'utf8'));
    expect(readFileSync(outCsvStandalone, 'utf8')).toContain('外部需求同步单100');
    expect(exportStandalone.payload.ok).toBe(true);
    expect(exportInRepo.payload.ok).toBe(true);
    if (exportStandalone.payload.ok && exportInRepo.payload.ok) {
      expect(exportStandalone.payload.data.outPath).toBe(outCsvStandalone);
      expect(exportInRepo.payload.data.outPath).toBe(outCsvRepo);
      expect({ ...exportStandalone.payload.data, outPath: 'OUT' }).toEqual({
        ...exportInRepo.payload.data,
        outPath: 'OUT',
      });
    }

    const outJsonRepo = path.join(tempDir, 'export-repo.json');
    const outJsonStandalone = path.join(tempDir, 'export-standalone.json');
    const exportJsonInRepo = await execClient(
      runTb,
      ['items', 'export', '--project', projA.code, '--scope', 'backlog', '--format', 'json', '--out', outJsonRepo],
      { env: sharedEnv },
    );
    const exportJsonStandalone = await execClient(
      runStandaloneTb,
      [
        'items',
        'export',
        '--project',
        projA.code,
        '--scope',
        'backlog',
        '--format',
        'json',
        '--out',
        outJsonStandalone,
      ],
      { env: sharedEnv },
    );
    expect(exportJsonStandalone.code).toBe(0);
    expect(exportJsonStandalone.code).toBe(exportJsonInRepo.code);
    expect(readFileSync(outJsonStandalone, 'utf8')).toBe(readFileSync(outJsonRepo, 'utf8'));

    // 5. Error contract parity (FORBIDDEN with read_only token, NOT_FOUND on missing --file)
    const roForbiddenArgs = [
      '--url',
      'https://tb.lan',
      '--token',
      wsRoSecret,
      'items',
      'create',
      '--project',
      projA.code,
      '--title',
      '拦截',
    ];
    const roInRepo = await execClient(runTb, roForbiddenArgs, { env: sharedEnv });
    const roStandalone = await execClient(runStandaloneTb, roForbiddenArgs, { env: sharedEnv });
    expect(roStandalone.code).toBe(1);
    expect(roStandalone.code).toBe(roInRepo.code);
    expect(roStandalone.payload).toEqual(roInRepo.payload);

    const missingFileArgs = [
      'items',
      'import',
      '--project',
      projA.code,
      '--file',
      path.join(tempDir, 'no-such-file.json'),
    ];
    const missInRepo = await execClient(runTb, missingFileArgs, { env: sharedEnv });
    const missStandalone = await execClient(runStandaloneTb, missingFileArgs, { env: sharedEnv });
    expect(missStandalone.code).toBe(1);
    expect(missStandalone.code).toBe(missInRepo.code);
    expect(missStandalone.payload).toEqual(missInRepo.payload);

    // 6. Real HTTP round-trip using global fetch + AbortSignal.timeout against POST /api/tb
    await withBridgeHttpServer(async (baseUrl) => {
      const httpStdout: string[] = [];
      const httpCode = await runStandaloneTb(
        ['--url', baseUrl, '--token', wsRwSecret, 'reports', 'workload', '--json'],
        {
          stdout: (line) => httpStdout.push(line),
          stderr: () => {},
          env: sharedEnv,
        },
      );
      expect(httpCode).toBe(0);
      const httpPayload = JSON.parse(httpStdout.join('\n')) as TbJsonResponse;
      expect(httpPayload.ok).toBe(true);
      if (httpPayload.ok) {
        expect(httpPayload.command).toBe('reports workload');
      }
    });
  });
});
