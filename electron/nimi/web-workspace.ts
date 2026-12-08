import http, { type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  REMOTE_TUNNEL_STREAM_KIND,
  matchTunnelRoute,
  type RemoteTunnelRouteRule,
} from '@nimiplatform/kit/shell/electron/main';
import { requestWorkspaceHttp } from './workspace-http.js';

export type ManifestTunnelRouteEntry = Readonly<{
  path: string;
  methods: readonly string[];
  kind: 'http';
}>;

const PUBLIC_SETTINGS = [
  'IMAGE_PROVIDER',
  'DISABLE_IMAGE_GENERATION',
  'WEB_GROUNDING',
  'WEB_SEARCH_PROVIDER',
  'WEB_SEARCH_MAX_RESULTS',
  'PRESENTATION_GENERATION_MODE',
  'PARALLEL_IMAGE_GENERATION',
] as const;

const REJECTED_BROWSER_HEADERS = new Set(['origin', 'referer', 'cookie', 'authorization']);

/**
 * Canonical pc-app-tunnel route allowlist for Presenton.
 * Must stay 1:1 with `remote_access.routes` in `nimi.app.yaml`.
 * Public tunnel paths use `/api/ppt/*`, `/api/async-tasks/*`, and `/api/auth/*`
 * (never privileged `/api/v1/*`); the loopback forwarder rewrites them to the
 * local FastAPI backend's `/api/v1/*` endpoints after enforcing this allowlist.
 */
export const PRESENTON_MANIFEST_TUNNEL_ROUTES: readonly ManifestTunnelRouteEntry[] = Object.freeze([
  { path: '/api/user-config', methods: ['GET'], kind: 'http' },
  { path: '/api/read-file', methods: ['POST'], kind: 'http' },
  { path: '/api/templates', methods: ['GET'], kind: 'http' },
  { path: '/api/template', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/template/custom', methods: ['GET', 'POST', 'DELETE'], kind: 'http' },
  { path: '/api/upload-image', methods: ['POST'], kind: 'http' },
  { path: '/api/update-svg', methods: ['GET'], kind: 'http' },
  { path: '/api/export-presentation', methods: ['POST'], kind: 'http' },
  { path: '/api/export-presentation/file', methods: ['GET'], kind: 'http' },
  { path: '/api/telemetry-status', methods: ['GET'], kind: 'http' },
  { path: '/api/github-stars', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/presentation/all', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/presentation/create', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/presentation/create/blank', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/presentation/prepare', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/presentation/update', methods: ['PATCH'], kind: 'http' },
  { path: '/api/ppt/presentation/slide_update', methods: ['PATCH'], kind: 'http' },
  { path: '/api/ppt/presentation/generate', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/presentation/generate/async', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/presentation/edit', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/presentation/derive', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/presentation/stream/:id', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/presentation/status/:id', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/presentation/:id', methods: ['GET', 'DELETE'], kind: 'http' },
  { path: '/api/ppt/presentation/:id/duplicate', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/presentation/:id/regenerate', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/presentation/:id/export', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/slide/edit', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/slide/edit-html', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/outlines/:id', methods: ['GET', 'PUT'], kind: 'http' },
  { path: '/api/ppt/outlines/stream/:id', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/generation/defaults', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/generation/stream', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/chat/conversations', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/chat/history', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/chat/conversation', methods: ['DELETE'], kind: 'http' },
  { path: '/api/ppt/chat/message', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/chat/message/stream', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/files/upload', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/files/decompose', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/files/update', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/fonts/upload', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/fonts/list', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/fonts/uploaded', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/fonts/delete/:filename', methods: ['DELETE'], kind: 'http' },
  { path: '/api/ppt/icons/search', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/images/search', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/images/generate', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/images/generated', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/images/upload', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/images/uploaded', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/images/:id', methods: ['DELETE'], kind: 'http' },
  { path: '/api/ppt/template/all', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/template/fonts-upload-and-slides-preview', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/template/init', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/template/async', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/template/async/:taskId/retry', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/template/layouts/generate', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/template/layouts/create', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/template/generate-blocks', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/template/:templateId', methods: ['GET', 'PATCH', 'DELETE'], kind: 'http' },
  { path: '/api/ppt/template/:templateId/layouts', methods: ['PATCH'], kind: 'http' },
  { path: '/api/ppt/template/:templateId/theme', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/template/:templateId/clone', methods: ['POST'], kind: 'http' },
  { path: '/api/ppt/community/presentations', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/community/presentations/:communityId', methods: ['GET'], kind: 'http' },
  { path: '/api/ppt/business-settings', methods: ['GET'], kind: 'http' },
  { path: '/api/v2/ppt/presentation/generate/smart', methods: ['POST'], kind: 'http' },
  { path: '/api/v2/ppt/presentation/generate/smart/async', methods: ['POST'], kind: 'http' },
  { path: '/api/async-tasks', methods: ['GET'], kind: 'http' },
  { path: '/api/async-tasks/status/:id', methods: ['GET'], kind: 'http' },
  { path: '/api/auth/status', methods: ['GET'], kind: 'http' },
  { path: '/api/auth/presenton/status', methods: ['GET'], kind: 'http' },
  { path: '/app_data/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/app_data/:dir/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/app_data/:dir/:sub/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/app_data/:dir/:sub/:sub2/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/static/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/static/:dir/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/static/:dir/:sub/:file', methods: ['GET', 'HEAD'], kind: 'http' },
  { path: '/static/:dir/:sub/:sub2/:file', methods: ['GET', 'HEAD'], kind: 'http' },
]);

export const PRESENTON_TUNNEL_ROUTES: readonly RemoteTunnelRouteRule[] = Object.freeze(
  PRESENTON_MANIFEST_TUNNEL_ROUTES.map((entry) =>
    Object.freeze({
      path: entry.path,
      methods: Object.freeze([...entry.methods]),
      websocket: false,
    }),
  ),
);

/** Map safe tunnel route path back to Presenton's internal local FastAPI/Next route. */
export function mapTunnelPathToUpstream(pathAndQuery: string): string {
  const url = new URL(pathAndQuery, 'http://presenton.invalid');
  let pathname = url.pathname;
  if (/^\/api\/(?:ppt|async-tasks|auth)(?:\/|$)/.test(pathname)) {
    pathname = '/api/v1' + pathname.slice('/api'.length);
  }
  return pathname + url.search;
}

/** Validate an allowed Presenton tunnel path (rejects traversal, scheme injection, and privileged routes). */
export function assertWorkspacePath(raw: string): string {
  if (!raw.startsWith('/') || raw.startsWith('//') || /[\\\r\n#]/.test(raw)) {
    throw new Error('Unsupported presentation address');
  }
  const url = new URL(raw, 'http://presenton.invalid');
  const decoded = decodeURIComponent(url.pathname);
  if (decoded.includes('..') || decoded.includes('\\') || /[\x00-\x1f]/.test(decoded)) {
    throw new Error('Unsupported presentation path');
  }
  if (decoded === '/api/ppt/images/test' || decoded === '/api/v1/ppt/images/test') {
    throw new Error('Unsupported Presenton business route');
  }
  const normalizedPath = url.pathname.startsWith('/api/v1/')
    ? '/api/' + url.pathname.slice('/api/v1/'.length)
    : url.pathname;
  const matched = PRESENTON_TUNNEL_ROUTES.some((rule) =>
    (rule.methods ?? ['GET']).some((method) =>
      matchTunnelRoute([rule], REMOTE_TUNNEL_STREAM_KIND.HTTP, method, normalizedPath),
    ),
  );
  if (!matched) {
    throw new Error('Unsupported Presenton business route');
  }
  return url.pathname + url.search;
}

export type TunnelWorkspaceForwarder = Readonly<{
  baseUrl: string;
  close: () => Promise<void>;
}>;

function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  return remoteAddress === '127.0.0.1' || remoteAddress === '::ffff:127.0.0.1';
}

function hasForbiddenBrowserHeader(headers: IncomingHttpHeaders): boolean {
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (REJECTED_BROWSER_HEADERS.has(lower) || lower.startsWith('sec-fetch-')) {
      return true;
    }
  }
  return false;
}

const MAX_BODY = 128 * 1024 * 1024;

export async function createTunnelWorkspaceForwarder(options: {
  readonly getBackend: () => { ready: boolean; key: string; origin: string };
  readonly routes?: readonly RemoteTunnelRouteRule[];
}): Promise<TunnelWorkspaceForwarder> {
  const routes = options.routes ?? PRESENTON_TUNNEL_ROUTES;
  let boundHost = '';
  let closed = false;

  const server: Server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const pathAndQuery = req.url ?? '';
    if (
      closed ||
      !isLoopbackAddress(req.socket.remoteAddress) ||
      !boundHost ||
      req.headers.host !== boundHost ||
      hasForbiddenBrowserHeader(req.headers) ||
      !matchTunnelRoute(routes, REMOTE_TUNNEL_STREAM_KIND.HTTP, method, pathAndQuery)
    ) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ detail: 'Route forbidden by Nimi tunnel allowlist.' }));
      return;
    }

    let safePath: string;
    try {
      safePath = assertWorkspacePath(pathAndQuery);
    } catch {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ detail: 'Configure business services and credentials in Presenton on your PC.' }));
      return;
    }

    const state = options.getBackend();
    if (!state.ready || !state.origin || !state.key) {
      res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ detail: 'Open the Presenton PC workspace and wait for it to finish starting.' }));
      return;
    }

    const upstreamPath = mapTunnelPathToUpstream(safePath);
    const upstreamPathname = new URL(upstreamPath, state.origin).pathname;
    const isSettings = upstreamPathname === '/api/user-config' || upstreamPathname === '/api/v1/ppt/business-settings';
    if ((isSettings && method !== 'GET') || upstreamPathname === '/api/v1/ppt/images/test') {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ detail: 'Configure business services and credentials in Presenton on your PC.' }));
      return;
    }

    const controller = new AbortController();
    req.on('aborted', () => controller.abort());
    res.on('close', () => {
      if (!res.writableFinished) controller.abort();
    });

    void (async () => {
      let body: Buffer | undefined;
      if (method !== 'GET' && method !== 'HEAD') {
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.byteLength;
          if (total > MAX_BODY) {
            res.writeHead(413, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
            res.end(JSON.stringify({ detail: 'Uploads are limited to 128 MiB.' }));
            return;
          }
          chunks.push(buf);
        }
        body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      }

      const headers: Record<string, string> = { 'X-Presenton-Host': state.key };
      if (typeof req.headers['content-type'] === 'string') headers['Content-Type'] = req.headers['content-type'];
      if (typeof req.headers.range === 'string') headers.Range = req.headers.range;
      if (typeof req.headers.accept === 'string') headers.Accept = req.headers.accept;

      let response = await requestWorkspaceHttp(new URL(upstreamPath, state.origin), {
        method,
        headers,
        body,
        signal: controller.signal,
      });

      if (isSettings && response.ok) {
        const rawSettings = await response.json() as Record<string, unknown>;
        const filtered = Object.fromEntries(
          PUBLIC_SETTINGS.filter((key) => Object.hasOwn(rawSettings, key)).map((key) => [key, rawSettings[key]]),
        );
        response = Response.json(filtered);
      }

      if (closed || res.destroyed) return;
      const outHeaders: Record<string, string> = { 'cache-control': 'no-store' };
      for (const name of ['content-type', 'content-disposition', 'content-range', 'accept-ranges']) {
        const value = response.headers.get(name);
        if (value) outHeaders[name] = value;
      }
      res.writeHead(response.status, outHeaders);
      if (!response.body || method === 'HEAD') {
        res.end();
        return;
      }
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (res.destroyed) {
            await reader.cancel().catch(() => undefined);
            return;
          }
          if (!res.write(value)) {
            await new Promise<void>((resolve) => res.once('drain', resolve));
          }
        }
        res.end();
      } catch {
        await reader.cancel().catch(() => undefined);
        if (!res.destroyed) res.destroy();
      }
    })().catch((cause: unknown) => {
      if (!res.headersSent && !res.destroyed) {
        res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ detail: cause instanceof Error ? cause.message : 'Local Presenton backend unavailable.' }));
      } else if (!res.destroyed) {
        res.destroy();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo | null;
  if (!address || typeof address !== 'object' || !address.port) {
    server.close();
    throw new Error('Presenton tunnel forwarder failed to bind 127.0.0.1');
  }
  boundHost = `127.0.0.1:${address.port}`;
  const baseUrl = `http://${boundHost}`;

  return Object.freeze({
    baseUrl,
    close: async () => {
      if (closed) return;
      closed = true;
      try {
        server.closeAllConnections();
      } catch {
        // ignore if already closed
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  });
}
