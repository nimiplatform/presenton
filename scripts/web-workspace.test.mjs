import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  PRESENTON_MANIFEST_TUNNEL_ROUTES,
  assertWorkspacePath,
  createTunnelWorkspaceForwarder,
  mapTunnelPathToUpstream,
} from '../electron/nimi/web-workspace.ts';
import { readMobileBootstrap } from './mobile-config.mjs';
import {
  installTunnelPathBridge,
  isBusinessWorkspacePath,
  mapUpstreamPathToTunnel,
  parseSseFrames,
  resolveWorkspaceRoute,
} from '../servers/nextjs/lib/web-workspace.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');

test('manifest remote_access.routes matches PRESENTON_MANIFEST_TUNNEL_ROUTES and mobile tunnel routes 1:1', () => {
  const manifest = parseYaml(readFileSync(path.join(repoRoot, 'nimi.app.yaml'), 'utf8'));
  assert.equal(manifest.remote_access?.mode, 'pc-app-tunnel');
  assert.deepEqual(manifest.remote_access?.routes, PRESENTON_MANIFEST_TUNNEL_ROUTES);
  const bootstrap = readMobileBootstrap();
  assert.equal(bootstrap.appId, manifest.app_id);
  assert.equal(bootstrap.carrier, 'mobile');
  assert.deepEqual(bootstrap.aiSlots.map(slot => slot.slotId), ['main', 'image', 'embed']);
  assert.equal(bootstrap.remoteAccess.mode, 'pc-app-tunnel');
  assert.deepEqual(bootstrap.remoteAccess.routes, PRESENTON_MANIFEST_TUNNEL_ROUTES);
});

test('Web workspace admits business routes and rejects arbitrary network, Runtime and provider access', () => {
  for (const value of [
    '/api/ppt/presentation/all',
    '/api/ppt/presentation/create/blank',
    '/api/ppt/generation/stream?id=one',
    '/api/ppt/fonts/upload',
    '/api/update-svg?url=%2Fstatic%2Ficons%2Fdemo.svg',
    '/api/export-presentation/file?name=deck.pptx',
    '/app_data/images/example.png',
  ]) {
    assert.equal(assertWorkspacePath(value), value);
  }
  for (const value of [
    'http://localhost/api/ppt/presentation/all',
    '//localhost/api/ppt/presentation/all',
    '/api/runtime-access/session',
    '/api/ppt/openai/models',
    '/api/ppt/images/test',
    '/api/v1/admin/api-keys',
    '/app_data/%2e%2e%2fsecret',
    '/api/ppt/\\secret',
  ]) {
    assert.throws(() => assertWorkspacePath(value));
  }
  assert.equal(mapTunnelPathToUpstream('/api/ppt/presentation/all?limit=5'), '/api/v1/ppt/presentation/all?limit=5');
  assert.equal(mapUpstreamPathToTunnel('/api/v1/ppt/presentation/all?limit=5'), '/api/ppt/presentation/all?limit=5');
});

test('PC tunnel forwarder enforces allowlist, injects host key, filters settings, and blocks browser CSRF headers', async () => {
  const source = Buffer.alloc(256 * 1024 + 123);
  for (let i = 0; i < source.length; i++) source[i] = i % 251;
  let requests = 0;
  let lastUrl = '';
  let received = Buffer.alloc(0);

  const backend = createServer(async (req, res) => {
    requests++;
    lastUrl = req.url ?? '';
    assert.equal(req.headers['x-presenton-host'], 'private-pc-key');
    const pieces = [];
    for await (const piece of req) pieces.push(piece);
    received = Buffer.concat(pieces);
    if (req.url === '/api/user-config') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        IMAGE_PROVIDER: 'nimi',
        PEXELS_API_KEY: 'test-private-key',
        SEARXNG_BASE_URL: 'https://private.example/?token=test-secret',
        FUTURE_SECRET: 'test-secret',
      }));
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Set-Cookie', 'never-copy=this');
    res.end(source);
  });
  await new Promise((resolve) => backend.listen(0, '127.0.0.1', resolve));

  const forwarder = await createTunnelWorkspaceForwarder({
    getBackend: () => ({ ready: true, key: 'private-pc-key', origin: `http://127.0.0.1:${backend.address().port}` }),
  });

  const sendLoopback = (pathname, { method = 'GET', headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const req = httpRequest(new URL(pathname, forwarder.baseUrl), { method, headers }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.once('error', reject);
      if (body) req.write(body);
      req.end();
    });

  try {
    const uploadRes = await sendLoopback('/api/ppt/files/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: source,
    });
    assert.equal(uploadRes.status, 200);
    assert.equal(lastUrl, '/api/v1/ppt/files/upload');
    assert.equal(uploadRes.headers['set-cookie'], undefined);
    assert.deepEqual(uploadRes.body, source);
    assert.deepEqual(received, source);
    assert.equal(requests, 1);

    const settingsRes = await sendLoopback('/api/user-config');
    assert.equal(settingsRes.status, 200);
    assert.deepEqual(JSON.parse(settingsRes.body.toString('utf8')), { IMAGE_PROVIDER: 'nimi' });
    assert.equal(requests, 2);

    const blockedWrite = await sendLoopback('/api/user-config', { method: 'POST', body: '{}' });
    assert.equal(blockedWrite.status, 403);
    assert.equal(requests, 2);

    const updateSvgPostBlocked = await sendLoopback('/api/update-svg', { method: 'POST', body: '{}' });
    assert.equal(updateSvgPostBlocked.status, 403);
    assert.equal(requests, 2);

    const updateSvgGet = await sendLoopback('/api/update-svg?url=%2Fstatic%2Ficons%2Fdemo.svg');
    assert.equal(updateSvgGet.status, 200);
    assert.equal(lastUrl, '/api/update-svg?url=%2Fstatic%2Ficons%2Fdemo.svg');
    assert.equal(requests, 3);

    const createBlankRes = await sendLoopback('/api/ppt/presentation/create/blank', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(createBlankRes.status, 200);
    assert.equal(lastUrl, '/api/v1/ppt/presentation/create/blank');
    assert.equal(requests, 4);

    const blockedImageTest = await sendLoopback('/api/ppt/images/test', { method: 'POST' });
    assert.equal(blockedImageTest.status, 403);
    assert.equal(requests, 4);

    const blockedCsrf = await sendLoopback('/api/user-config', {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(blockedCsrf.status, 403);
    assert.equal(requests, 4);

    const blockedSecFetch = await sendLoopback('/api/user-config', {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(blockedSecFetch.status, 403);
    assert.equal(requests, 4);
  } finally {
    await forwarder.close();
    backend.closeAllConnections();
    await new Promise((resolve) => backend.close(resolve));
  }
});

test('in-page tunnel path bridge rewrites /api/v1 business routes without intercepting coordination or static bundle assets', async () => {
  assert.equal(isBusinessWorkspacePath('/api/v1/ppt/presentation/all'), true);
  assert.equal(isBusinessWorkspacePath('/app_data/images/slide.png'), true);
  assert.equal(isBusinessWorkspacePath('/static/icons/bold/star-bold.svg'), true);
  assert.equal(isBusinessWorkspacePath('/api/runtime-access/session'), false);
  assert.equal(isBusinessWorkspacePath('/api/auth/runtime-clients/callback'), false);
  assert.equal(isBusinessWorkspacePath('/_releases/0.9.12/assets/index.js'), false);

  assert.equal(resolveWorkspaceRoute('/api/v1/ppt/presentation/all?limit=10', 'https://presenton.nimi.xyz'), '/api/ppt/presentation/all?limit=10');
  assert.equal(resolveWorkspaceRoute('http://127.0.0.1:41234/app_data/images/slide.png', 'https://presenton.nimi.xyz'), '/app_data/images/slide.png');
  assert.equal(resolveWorkspaceRoute('/api/runtime-access/session', 'https://presenton.nimi.xyz'), null);
  assert.equal(resolveWorkspaceRoute('https://evil.example/app_data/images/slide.png', 'https://presenton.nimi.xyz'), null);

  const sseStream = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder();
      controller.enqueue(enc.encode('event: response\ndata: {"type":"status","status":"Generating"}\n\n'));
      controller.enqueue(enc.encode('event: response\ndata: {"type":"complete"}\n\n'));
      controller.close();
    },
  });
  const frames = [];
  for await (const frame of parseSseFrames(sseStream)) frames.push(frame);
  assert.deepEqual(frames, [
    { event: 'response', data: '{"type":"status","status":"Generating"}', id: '' },
    { event: 'response', data: '{"type":"complete"}', id: '' },
  ]);

  const seen = [];
  const originalFetch = globalThis.fetch;
  let passthroughCalls = 0;
  globalThis.fetch = async (url) => {
    passthroughCalls++;
    return new Response(JSON.stringify({ passthrough: String(url) }), { status: 200 });
  };
  const abort = new AbortController();
  const uninstall = installTunnelPathBridge(abort.signal, 'https://presenton.nimi.xyz', async (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    seen.push({ href, method: init?.method ?? 'GET' });
    return new Response(JSON.stringify({ tunneled: href }), { status: 200 });
  });
  try {
    const coord = await fetch('https://presenton.nimi.xyz/api/runtime-access/session');
    assert.equal(passthroughCalls, 1);
    assert.deepEqual(await coord.json(), { passthrough: 'https://presenton.nimi.xyz/api/runtime-access/session' });

    const biz = await fetch('https://presenton.nimi.xyz/api/v1/ppt/presentation/update', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: '{"title":"Updated"}',
    });
    assert.equal(passthroughCalls, 1);
    assert.deepEqual(await biz.json(), { tunneled: 'https://presenton.nimi.xyz/api/ppt/presentation/update' });
    assert.deepEqual(seen, [{ href: 'https://presenton.nimi.xyz/api/ppt/presentation/update', method: 'PATCH' }]);
  } finally {
    abort.abort();
    uninstall();
    globalThis.fetch = originalFetch;
  }
});
