import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mockCookieGet = vi.fn();
const mockHeaderGet = vi.fn();
const mockRevalidatePath = vi.fn();
const mockRedirect = vi.fn((url: string): never => {
  const err = new Error(`NEXT_REDIRECT:${url}`);
  (err as Error & { digest: string }).digest = `NEXT_REDIRECT;replace;${url};307;`;
  throw err;
});

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: mockCookieGet })),
  headers: vi.fn(async () => ({ get: mockHeaderGet })),
}));

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
  notFound: vi.fn(() => {
    const err = new Error('NEXT_HTTP_ERROR_FALLBACK;404');
    (err as Error & { digest: string }).digest = 'NEXT_HTTP_ERROR_FALLBACK;404';
    throw err;
  }),
}));

import { deleteAttachmentAction } from '@/actions/attachments';
import { GET } from '@/app/projects/[projectId]/attachments/[attachmentId]/route';
import { POST } from '@/app/projects/[projectId]/items/[itemId]/attachments/route';
import { bootstrapAdmin, createAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, configuredAppUrl, login, requireBusinessActor, SESSION_COOKIE } from '@/server/accounts/auth';
import { createProject } from '@/server/projects/access';
import { archiveItem, createItem } from '@/server/work-items/commands';
import { ATTACHMENT_MAX_BYTES, type WorkItemAttachment } from '@/shared/attachments';
import type { Actor, Id } from '@/shared/contracts';
import { withTestDatabase } from '../support/setup-db';

const PASSWORD = 'Routes-integration-password-2026!';
const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_BYTES = Buffer.concat([PNG_HEADER, Buffer.from('route-test-png-payload', 'utf8')]);
const TXT_BYTES = Buffer.from('第一行日志\nsecond line error\n', 'utf8');

let release: (() => Promise<void>) | undefined;
let currentCookie = '';
let currentOrigin = '';

function setSessionCookie(secret: string) {
  currentCookie = secret;
}

function setRequestOrigin(origin: string) {
  currentOrigin = origin;
}

async function seedWorkspaceAdmin(): Promise<Actor> {
  const { userId } = await bootstrapAdmin({ login: 'route_ws_admin', displayName: '路由管理员', password: PASSWORD });
  return { kind: 'user', userId };
}

async function seedReadyUser(admin: Actor, loginName: string, displayName: string) {
  const { userId, credential } = await createAccount(admin, { login: loginName, displayName });
  const temp = await login(loginName, credential);
  const ready = await changePassword(temp.secret, PASSWORD);
  const actor = await requireBusinessActor(ready.secret);
  return { userId, actor, cookie: ready.secret, tempCookie: temp.secret };
}

function makeUploadRequest(
  projectId: Id,
  itemId: Id,
  options: {
    origin?: string | null;
    file?: File | null;
    rawHeaders?: Record<string, string>;
  } = {},
): Request {
  const formData = new FormData();
  if (options.file !== null) {
    const file = options.file ?? new File([PNG_BYTES], 'screenshot.png', { type: 'image/png' });
    formData.append('file', file);
  }
  const headers = new Headers(options.rawHeaders);
  if (options.origin !== null) {
    headers.set('origin', options.origin ?? configuredAppUrl().origin);
  }
  return new Request(`${configuredAppUrl().origin}/projects/${projectId}/items/${itemId}/attachments`, {
    method: 'POST',
    headers,
    body: formData,
  });
}

function makeDownloadRequest(
  projectId: Id,
  attachmentId: Id,
  options: {
    download?: boolean;
    ifNoneMatch?: string;
  } = {},
): Request {
  const suffix = options.download ? '?download=1' : '';
  const headers = new Headers();
  if (options.ifNoneMatch !== undefined) {
    headers.set('if-none-match', options.ifNoneMatch);
  }
  return new Request(`${configuredAppUrl().origin}/projects/${projectId}/attachments/${attachmentId}${suffix}`, {
    method: 'GET',
    headers,
  });
}

beforeEach(async () => {
  release = await withTestDatabase();
  currentCookie = '';
  currentOrigin = configuredAppUrl().origin;
  mockCookieGet.mockImplementation((name: string) =>
    name === SESSION_COOKIE && currentCookie ? { value: currentCookie } : undefined,
  );
  mockHeaderGet.mockImplementation((name: string) => (name.toLowerCase() === 'origin' ? currentOrigin : null));
  mockRevalidatePath.mockClear();
  mockRedirect.mockClear();
});

afterEach(async () => {
  await release?.();
  release = undefined;
});

describe('P7A attachment HTTP routes and delete action', () => {
  test('POST enforces session auth, origin CSRF, file validation, size limits, and archive conflicts', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const projAdmin = await seedReadyUser(wsAdmin, 'rt_admin', '项目管理员');
    const member = await seedReadyUser(wsAdmin, 'rt_member', '研发成员');
    const outsider = await seedReadyUser(wsAdmin, 'rt_outsider', '外部用户');
    const pendingUserAccount = await createAccount(wsAdmin, { login: 'rt_pending', displayName: '待改密用户' });
    const pendingSession = await login('rt_pending', pendingUserAccount.credential);

    const project = await createProject(wsAdmin, {
      code: 'RTPOST',
      name: '上传路由测试项目',
      adminUserId: projAdmin.userId,
    });
    await setProjectMembership(projAdmin.actor, project.id, member.userId, 'member');
    const item = await createItem(member.actor, project.id, {
      title: '上传测试缺陷',
      type: 'defect',
      scope: { kind: 'backlog' },
    });

    // 1. Unauthenticated -> 401
    setSessionCookie('');
    const unauthRes = await POST(makeUploadRequest(project.id, item.id), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(unauthRes.status).toBe(401);
    expect(await unauthRes.json()).toEqual({ ok: false, error: expect.any(String) });

    // 2. mustChangePassword session -> 403
    setSessionCookie(pendingSession.secret);
    const pendingRes = await POST(makeUploadRequest(project.id, item.id), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(pendingRes.status).toBe(403);
    expect(await pendingRes.json()).toEqual({ ok: false, error: expect.any(String) });

    // 3. Wrong or missing Origin -> 403
    setSessionCookie(member.cookie);
    const badOriginRes = await POST(makeUploadRequest(project.id, item.id, { origin: 'https://evil.example' }), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(badOriginRes.status).toBe(403);
    expect(await badOriginRes.json()).toEqual({ ok: false, error: expect.any(String) });

    const missingOriginRes = await POST(makeUploadRequest(project.id, item.id, { origin: null }), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(missingOriginRes.status).toBe(403);
    expect(await missingOriginRes.json()).toEqual({ ok: false, error: expect.any(String) });

    // 4. Valid Origin + PNG FormData -> 201
    const okRes = await POST(makeUploadRequest(project.id, item.id), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(okRes.status).toBe(201);
    expect(okRes.headers.get('cache-control')).toBe('private, no-store');
    const okJson = (await okRes.json()) as { ok: true; attachment: WorkItemAttachment };
    expect(okJson.ok).toBe(true);
    expect(okJson.attachment).toMatchObject({
      projectId: project.id,
      itemId: item.id,
      uploadedBy: { id: member.userId, displayName: '研发成员' },
      filename: 'screenshot.png',
      mimeType: 'image/png',
      sizeBytes: PNG_BYTES.length,
      sha256: createHash('sha256').update(PNG_BYTES).digest('hex'),
      url: `/projects/${project.id}/attachments/${okJson.attachment.id}`,
      isImage: true,
    });

    // 5. > 10MB file -> 413
    const oversizedPayload = Buffer.alloc(ATTACHMENT_MAX_BYTES + 1, 0x41);
    PNG_HEADER.copy(oversizedPayload, 0);
    const hugeFile = new File([oversizedPayload], 'huge.png', { type: 'image/png' });
    const hugeRes = await POST(makeUploadRequest(project.id, item.id, { file: hugeFile }), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(hugeRes.status).toBe(413);
    expect(await hugeRes.json()).toEqual({ ok: false, error: expect.any(String) });

    // 5b. Explicit oversized Content-Length pre-check -> 413
    const precheckReq = new Request(
      `${configuredAppUrl().origin}/projects/${project.id}/items/${item.id}/attachments`,
      {
        method: 'POST',
        headers: {
          origin: configuredAppUrl().origin,
          'content-length': String(ATTACHMENT_MAX_BYTES + 1024 * 1024 + 1),
        },
        body: 'ignored',
      },
    );
    const precheckRes = await POST(precheckReq, {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(precheckRes.status).toBe(413);
    expect(await precheckRes.json()).toEqual({ ok: false, error: expect.any(String) });

    // 6. Empty 0-byte file or missing file -> 400
    const emptyFile = new File([], 'empty.png', { type: 'image/png' });
    const emptyRes = await POST(makeUploadRequest(project.id, item.id, { file: emptyFile }), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(emptyRes.status).toBe(400);
    expect(await emptyRes.json()).toEqual({ ok: false, error: expect.any(String) });

    const missingFileRes = await POST(makeUploadRequest(project.id, item.id, { file: null }), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(missingFileRes.status).toBe(400);
    expect(await missingFileRes.json()).toEqual({ ok: false, error: expect.any(String) });

    // 7. Disallowed .svg -> 400
    const svgFile = new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], 'xss.svg', {
      type: 'image/svg+xml',
    });
    const svgRes = await POST(makeUploadRequest(project.id, item.id, { file: svgFile }), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(svgRes.status).toBe(400);
    expect(await svgRes.json()).toEqual({ ok: false, error: expect.any(String) });

    // 8. Non-member -> 404
    setSessionCookie(outsider.cookie);
    const outsiderRes = await POST(makeUploadRequest(project.id, item.id), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(outsiderRes.status).toBe(404);
    expect(await outsiderRes.json()).toEqual({ ok: false, error: expect.any(String) });

    // 9. Archived item -> 409
    await archiveItem(projAdmin.actor, project.id, item.id, item.version);
    setSessionCookie(member.cookie);
    const archivedRes = await POST(makeUploadRequest(project.id, item.id), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    expect(archivedRes.status).toBe(409);
    expect(await archivedRes.json()).toEqual({ ok: false, error: expect.any(String) });
  });

  test('GET serves inline PNG, forced attachment download, UTF-8 text, ETag 304, and revokes on removal', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const projAdmin = await seedReadyUser(wsAdmin, 'rt_get_admin', '下载管理员');
    const member = await seedReadyUser(wsAdmin, 'rt_get_member', '下载成员');

    const project = await createProject(wsAdmin, {
      code: 'RTGET',
      name: '下载路由测试项目',
      adminUserId: projAdmin.userId,
    });
    const otherProject = await createProject(wsAdmin, {
      code: 'RTOTH',
      name: '隔离对照项目',
      adminUserId: projAdmin.userId,
    });
    await setProjectMembership(projAdmin.actor, project.id, member.userId, 'member');
    const item = await createItem(member.actor, project.id, {
      title: '下载验证项',
      scope: { kind: 'backlog' },
    });

    setSessionCookie(member.cookie);

    const pngUploadRes = await POST(
      makeUploadRequest(project.id, item.id, {
        file: new File([PNG_BYTES], '截图 (1).png', { type: 'image/png' }),
      }),
      { params: Promise.resolve({ projectId: project.id, itemId: item.id }) },
    );
    expect(pngUploadRes.status).toBe(201);
    const { attachment: pngAtt } = (await pngUploadRes.json()) as { ok: true; attachment: WorkItemAttachment };

    const txtUploadRes = await POST(
      makeUploadRequest(project.id, item.id, {
        file: new File([TXT_BYTES], '复现日志.txt', { type: 'text/plain' }),
      }),
      { params: Promise.resolve({ projectId: project.id, itemId: item.id }) },
    );
    expect(txtUploadRes.status).toBe(201);
    const { attachment: txtAtt } = (await txtUploadRes.json()) as { ok: true; attachment: WorkItemAttachment };

    // 1. Unauthenticated GET -> 401
    setSessionCookie('');
    const unauthGet = await GET(makeDownloadRequest(project.id, pngAtt.id), {
      params: Promise.resolve({ projectId: project.id, attachmentId: pngAtt.id }),
    });
    expect(unauthGet.status).toBe(401);

    // 2. GET PNG -> 200 inline with security & cache headers
    setSessionCookie(member.cookie);
    const pngRes = await GET(makeDownloadRequest(project.id, pngAtt.id), {
      params: Promise.resolve({ projectId: project.id, attachmentId: pngAtt.id }),
    });
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get('content-type')).toBe('image/png');
    expect(pngRes.headers.get('content-length')).toBe(String(PNG_BYTES.length));
    expect(pngRes.headers.get('content-disposition')).toMatch(/^inline; /);
    expect(pngRes.headers.get('content-disposition')).toContain("filename*=UTF-8''");
    expect(pngRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(pngRes.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(pngRes.headers.get('cache-control')).toBe('private, no-cache');
    const expectedEtag = `"sha256-${pngAtt.sha256}"`;
    expect(pngRes.headers.get('etag')).toBe(expectedEtag);
    expect(Buffer.from(await pngRes.arrayBuffer()).equals(PNG_BYTES)).toBe(true);

    // 3. GET PNG with ?download=1 -> attachment disposition
    const pngDownloadRes = await GET(makeDownloadRequest(project.id, pngAtt.id, { download: true }), {
      params: Promise.resolve({ projectId: project.id, attachmentId: pngAtt.id }),
    });
    expect(pngDownloadRes.status).toBe(200);
    expect(pngDownloadRes.headers.get('content-disposition')).toMatch(/^attachment; /);
    expect(pngDownloadRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(pngDownloadRes.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");

    // 4. GET .txt without ?download=1 -> text/plain; charset=utf-8 & attachment
    const txtRes = await GET(makeDownloadRequest(project.id, txtAtt.id), {
      params: Promise.resolve({ projectId: project.id, attachmentId: txtAtt.id }),
    });
    expect(txtRes.status).toBe(200);
    expect(txtRes.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(txtRes.headers.get('content-disposition')).toMatch(/^attachment; /);
    expect(txtRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(txtRes.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(Buffer.from(await txtRes.arrayBuffer()).equals(TXT_BYTES)).toBe(true);

    // 5. Cross-project GET -> 404
    const crossProjRes = await GET(makeDownloadRequest(otherProject.id, pngAtt.id), {
      params: Promise.resolve({ projectId: otherProject.id, attachmentId: pngAtt.id }),
    });
    expect(crossProjRes.status).toBe(404);

    // 6. Matching If-None-Match (strong, weak, and list) -> 304 empty body; non-matching -> 200
    for (const inm of [expectedEtag, `W/${expectedEtag}`, `"other-etag", W/${expectedEtag}`]) {
      const notModified = await GET(makeDownloadRequest(project.id, pngAtt.id, { ifNoneMatch: inm }), {
        params: Promise.resolve({ projectId: project.id, attachmentId: pngAtt.id }),
      });
      expect(notModified.status).toBe(304);
      expect((await notModified.arrayBuffer()).byteLength).toBe(0);
      expect(notModified.headers.get('etag')).toBe(expectedEtag);
      expect(notModified.headers.get('cache-control')).toBe('private, no-cache');
      expect(notModified.headers.get('x-content-type-options')).toBe('nosniff');
      expect(notModified.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    }

    const mismatchRes = await GET(makeDownloadRequest(project.id, pngAtt.id, { ifNoneMatch: '"sha256-mismatch"' }), {
      params: Promise.resolve({ projectId: project.id, attachmentId: pngAtt.id }),
    });
    expect(mismatchRes.status).toBe(200);
    expect(Buffer.from(await mismatchRes.arrayBuffer()).equals(PNG_BYTES)).toBe(true);

    // 7. After removing member from project, repeating GET with cached If-None-Match MUST return 404 (never 304)
    await setProjectMembership(projAdmin.actor, project.id, member.userId, null);
    const revokedStrong = await GET(makeDownloadRequest(project.id, pngAtt.id, { ifNoneMatch: expectedEtag }), {
      params: Promise.resolve({ projectId: project.id, attachmentId: pngAtt.id }),
    });
    expect(revokedStrong.status).toBe(404);

    const revokedWeak = await GET(makeDownloadRequest(project.id, pngAtt.id, { ifNoneMatch: `W/${expectedEtag}` }), {
      params: Promise.resolve({ projectId: project.id, attachmentId: pngAtt.id }),
    });
    expect(revokedWeak.status).toBe(404);
  });

  test('deleteAttachmentAction enforces origin, uploader/admin auth, archive rejection, and revalidates paths', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const projAdmin = await seedReadyUser(wsAdmin, 'act_admin', '动作管理员');
    const uploader = await seedReadyUser(wsAdmin, 'act_uploader', '上传者');
    const otherMember = await seedReadyUser(wsAdmin, 'act_other', '其他成员');

    const project = await createProject(wsAdmin, {
      code: 'RTACT',
      name: '删除动作测试项目',
      adminUserId: projAdmin.userId,
    });
    await setProjectMembership(projAdmin.actor, project.id, uploader.userId, 'member');
    await setProjectMembership(projAdmin.actor, project.id, otherMember.userId, 'member');

    const item = await createItem(uploader.actor, project.id, {
      title: '删除测试项',
      scope: { kind: 'backlog' },
    });

    setSessionCookie(uploader.cookie);
    const up1 = await POST(makeUploadRequest(project.id, item.id), {
      params: Promise.resolve({ projectId: project.id, itemId: item.id }),
    });
    const { attachment: att1 } = (await up1.json()) as { ok: true; attachment: WorkItemAttachment };

    const up2 = await POST(
      makeUploadRequest(project.id, item.id, {
        file: new File([TXT_BYTES], 'keep.txt', { type: 'text/plain' }),
      }),
      { params: Promise.resolve({ projectId: project.id, itemId: item.id }) },
    );
    const { attachment: att2 } = (await up2.json()) as { ok: true; attachment: WorkItemAttachment };

    // Wrong origin -> { ok: false, error }
    setRequestOrigin('https://evil.example');
    expect(await deleteAttachmentAction(project.id, item.id, att1.id)).toEqual({
      ok: false,
      error: expect.any(String),
    });

    // Other member (not uploader, not admin) -> { ok: false, error }
    setRequestOrigin(configuredAppUrl().origin);
    setSessionCookie(otherMember.cookie);
    expect(await deleteAttachmentAction(project.id, item.id, att1.id)).toEqual({
      ok: false,
      error: expect.any(String),
    });

    // Uploader deletes att1 -> { ok: true } + revalidatePath + GET returns 404
    setSessionCookie(uploader.cookie);
    expect(await deleteAttachmentAction(project.id, item.id, att1.id)).toEqual({ ok: true });
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/projects/${project.id}`);
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/projects/${project.id}/items/${item.id}`);

    const afterDeleteGet = await GET(makeDownloadRequest(project.id, att1.id), {
      params: Promise.resolve({ projectId: project.id, attachmentId: att1.id }),
    });
    expect(afterDeleteGet.status).toBe(404);

    // Archived item rejects delete with Chinese conflict message
    await archiveItem(projAdmin.actor, project.id, item.id, item.version);
    setSessionCookie(projAdmin.cookie);
    const archivedDelete = await deleteAttachmentAction(project.id, item.id, att2.id);
    expect(archivedDelete).toEqual({
      ok: false,
      error: expect.stringContaining('归档'),
    });

    // Missing attachment -> { ok: false, error }
    expect(await deleteAttachmentAction(project.id, item.id, randomUUID())).toEqual({
      ok: false,
      error: expect.any(String),
    });
  });
});
