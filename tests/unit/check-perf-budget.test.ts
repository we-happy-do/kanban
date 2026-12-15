import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { assertPortAvailable, createServerMonitor, waitForServer } from '../../scripts/check-perf-budget';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn().catch(() => {});
  }
});

function startMockServer(buildId: string): Promise<{ url: string; port: number }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/api/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
        return;
      }
      if (req.url === `/_next/static/${buildId}/_buildManifest.js`) {
        res.writeHead(200, { 'content-type': 'application/javascript' });
        res.end('self.__BUILD_MANIFEST = {};');
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('failed to bind mock server'));
        return;
      }
      cleanups.push(
        () =>
          new Promise<void>((res) => {
            server.close(() => res());
          }),
      );
      resolve({ url: `http://127.0.0.1:${addr.port}`, port: addr.port });
    });
  });
}

function trackChildCleanup(child: ChildProcess) {
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolve();
          return;
        }
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
      }),
  );
}

describe('check-perf-budget server startup verification', () => {
  it('assertPortAvailable rejects when port is already occupied and passes when free', async () => {
    const occupied = await startMockServer('old-build');
    await expect(assertPortAvailable('127.0.0.1', occupied.port)).rejects.toThrow(/已被占用/);

    // Release the mock server and verify the port becomes available again
    const closeOccupied = cleanups.pop()!;
    await closeOccupied();
    await expect(assertPortAvailable('127.0.0.1', occupied.port)).resolves.toBeUndefined();
  });

  it('fails immediately when spawned child exits even if another healthy server responds on BASE_URL', async () => {
    const foreignServer = await startMockServer('current-build');
    const exitingChild = spawn(process.execPath, ['-e', 'console.error("EADDRINUSE"); process.exit(1);'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    trackChildCleanup(exitingChild);
    const monitor = createServerMonitor(exitingChild, /\bReady in\b/i);

    await expect(
      waitForServer(foreignServer.url, monitor, { expectedBuildId: 'current-build', timeoutMs: 5_000 }),
    ).rejects.toThrow(/退出.*EADDRINUSE/s);
  });

  it('fails immediately when spawned child emits a startup error', async () => {
    const foreignServer = await startMockServer('current-build');
    const brokenChild = spawn('/nonexistent-binary-for-perf-test', [], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const monitor = createServerMonitor(brokenChild, /\bReady in\b/i);

    await expect(
      waitForServer(foreignServer.url, monitor, { expectedBuildId: 'current-build', timeoutMs: 5_000 }),
    ).rejects.toThrow(/启动性能测试服务失败/);
  });

  it('rejects a healthy server whose BUILD_ID does not match the current build', async () => {
    const olderBuildServer = await startMockServer('old-build-id');
    const stayingChild = spawn(
      process.execPath,
      ['-e', 'console.log("✓ Ready in 12ms"); setInterval(() => {}, 1000);'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    trackChildCleanup(stayingChild);
    const monitor = createServerMonitor(stayingChild, /\bReady in\b/i);

    await expect(
      waitForServer(olderBuildServer.url, monitor, { expectedBuildId: 'new-build-id', timeoutMs: 800 }),
    ).rejects.toThrow(/BUILD_ID \(new-build-id\) 不匹配/);
  });

  it('succeeds when the spawned child is ready, stays alive, and matches expected BUILD_ID', async () => {
    const currentServer = await startMockServer('expected-build-123');
    const healthyChild = spawn(
      process.execPath,
      ['-e', 'setTimeout(() => console.log("✓ Ready in 15ms"), 50); setInterval(() => {}, 1000);'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    trackChildCleanup(healthyChild);
    const monitor = createServerMonitor(healthyChild, /\bReady in\b/i);

    await expect(
      waitForServer(currentServer.url, monitor, { expectedBuildId: 'expected-build-123', timeoutMs: 5_000 }),
    ).resolves.toBeUndefined();
  });
});
