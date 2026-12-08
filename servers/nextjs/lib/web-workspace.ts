const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export function isBusinessWorkspacePath(pathname: string): boolean {
  return /^\/(?:api\/(?!runtime-access\/|auth\/runtime-clients\/)|app_data\/|static\/)/.test(pathname);
}

/**
 * Rewrite Presenton's internal `/api/v1/{ppt,async-tasks,auth}/*` calls to the
 * manifest-declared non-privileged tunnel routes `/api/{ppt,async-tasks,auth}/*`
 * so `@nimiplatform/app-shell`'s `shell-preload.js` routes them over DC2.
 */
export function mapUpstreamPathToTunnel(pathAndQuery: string): string {
  const url = new URL(pathAndQuery, 'http://presenton.invalid');
  let pathname = url.pathname;
  if (/^\/api\/v1\/(?:ppt|async-tasks|auth)(?:\/|$)/.test(pathname)) {
    pathname = '/api' + pathname.slice('/api/v1'.length);
  }
  return pathname + url.search;
}

export function resolveWorkspaceRoute(rawUrl: string, pageOrigin: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl, pageOrigin);
  } catch {
    return null;
  }
  if (url.origin === pageOrigin && isBusinessWorkspacePath(url.pathname)) {
    return mapUpstreamPathToTunnel(url.pathname + url.search);
  }
  if ((url.hostname === '127.0.0.1' || url.hostname === 'localhost') && /^\/(?:app_data|static)\//.test(url.pathname)) {
    return url.pathname + url.search;
  }
  return null;
}

export async function* parseSseFrames(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: string; id: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventType = 'message';
  let dataLines: string[] = [];
  let lastId = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += value ? decoder.decode(value, { stream: !done }) : decoder.decode();
      let newlineIndex: number;
      while ((newlineIndex = buffer.search(/\r\n|\r|\n/)) !== -1) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + (buffer.startsWith('\r\n', newlineIndex) ? 2 : 1));
        if (line === '') {
          if (dataLines.length > 0) {
            yield { event: eventType || 'message', data: dataLines.join('\n'), id: lastId };
          }
          eventType = 'message';
          dataLines = [];
          continue;
        }
        if (line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        let fieldValue = colon === -1 ? '' : line.slice(colon + 1);
        if (fieldValue.startsWith(' ')) fieldValue = fieldValue.slice(1);
        if (field === 'event') eventType = fieldValue;
        else if (field === 'data') dataLines.push(fieldValue);
        else if (field === 'id' && !fieldValue.includes('\0')) lastId = fieldValue;
      }
      if (done) {
        if (dataLines.length > 0) {
          yield { event: eventType || 'message', data: dataLines.join('\n'), id: lastId };
        }
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Installs a lightweight path-normalization and `<img>` blob-hydration wrapper
 * above `@nimiplatform/app-shell`'s `shell-preload.js` DC2 tunnel (`window.fetch`
 * and `window.EventSource`). Rewrites `/api/v1/{ppt,async-tasks,auth}/*` to the
 * manifest-declared `/api/{ppt,async-tasks,auth}/*` routes and hydrates
 * `/app_data/*` + `/static/*` image tags over the tunnel fetch.
 */
export function installTunnelPathBridge(
  signal: AbortSignal,
  pageOrigin: string = location.origin,
  baseFetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis),
): () => void {
  const originalFetch = globalThis.fetch.bind(globalThis);
  const OriginalEventSource = globalThis.EventSource;
  const blobCache = new Map<string, Promise<string>>();
  const createdBlobUrls = new Set<string>();
  let disposed = false;

  const rewrittenFetch: typeof globalThis.fetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const route = resolveWorkspaceRoute(rawUrl, pageOrigin);
    if (!route) return originalFetch(input, init);
    const targetHref = new URL(route, pageOrigin).href;
    if (typeof input === 'string' || input instanceof URL) {
      return baseFetch(targetHref, init);
    }
    return baseFetch(new Request(targetHref, input), init);
  };

  const RewrittenEventSource = OriginalEventSource
    ? new Proxy(OriginalEventSource, {
        construct(Target, args: [string | URL, EventSourceInit?]) {
          const [raw, initDict] = args;
          const rawUrl = typeof raw === 'string' ? raw : raw.href;
          const route = resolveWorkspaceRoute(rawUrl, pageOrigin);
          const nextUrl = route ? new URL(route, pageOrigin).href : raw;
          return new Target(nextUrl, initDict);
        },
      })
    : OriginalEventSource;

  function loadAssetBlobUrl(route: string): Promise<string> {
    const cached = blobCache.get(route);
    if (cached) return cached;
    const pending = (async () => {
      const res = await baseFetch(new URL(route, pageOrigin).href, { signal });
      if (!res.ok) throw new Error(`Asset load failed (${res.status}): ${route}`);
      const blob = await res.blob();
      signal.throwIfAborted();
      const blobUrl = URL.createObjectURL(blob);
      if (disposed) {
        URL.revokeObjectURL(blobUrl);
        throw new Error('Workspace closed');
      }
      createdBlobUrls.add(blobUrl);
      return blobUrl;
    })().catch((err) => {
      blobCache.delete(route);
      throw err;
    });
    blobCache.set(route, pending);
    return pending;
  }

  const restoreDomHooks: Array<() => void> = [];
  if (typeof HTMLImageElement !== 'undefined' && typeof document !== 'undefined') {
    const imgSrcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    const origSetAttribute = Element.prototype.setAttribute;
    const requestedRoutes = new WeakMap<HTMLImageElement, string>();

    const hydrateImage = (img: HTMLImageElement, rawValue: string) => {
      if (!rawValue || rawValue.startsWith('blob:') || rawValue.startsWith('data:')) return false;
      const route = resolveWorkspaceRoute(rawValue, pageOrigin);
      if (!route || !/^\/(?:app_data|static)\//.test(route)) return false;
      if (requestedRoutes.get(img) === route && img.currentSrc.startsWith('blob:')) return true;
      requestedRoutes.set(img, route);
      imgSrcDesc?.set?.call(img, TRANSPARENT_PIXEL);
      void loadAssetBlobUrl(route).then((blobUrl) => {
        if (disposed || requestedRoutes.get(img) !== route) return;
        imgSrcDesc?.set?.call(img, blobUrl);
      }).catch(() => {
        if (disposed || requestedRoutes.get(img) !== route) return;
        img.dispatchEvent(new Event('error'));
      });
      return true;
    };

    if (imgSrcDesc?.set && imgSrcDesc?.get) {
      Object.defineProperty(HTMLImageElement.prototype, 'src', {
        configurable: true,
        enumerable: imgSrcDesc.enumerable,
        get() {
          return imgSrcDesc.get!.call(this);
        },
        set(value: string) {
          if (!hydrateImage(this, String(value ?? ''))) {
            requestedRoutes.delete(this);
            imgSrcDesc.set!.call(this, value);
          }
        },
      });
      restoreDomHooks.push(() => Object.defineProperty(HTMLImageElement.prototype, 'src', imgSrcDesc));
    }

    Element.prototype.setAttribute = function patchedSetAttribute(name: string, value: string) {
      if (this instanceof HTMLImageElement && name.toLowerCase() === 'src') {
        if (hydrateImage(this, String(value ?? ''))) return;
        requestedRoutes.delete(this);
      }
      return origSetAttribute.call(this, name, value);
    };
    restoreDomHooks.push(() => { Element.prototype.setAttribute = origSetAttribute; });

    if (typeof MutationObserver !== 'undefined' && document.documentElement) {
      const scanTree = (node: Node) => {
        if (node instanceof HTMLImageElement) {
          const attr = node.getAttribute('src');
          if (attr) hydrateImage(node, attr);
        } else if (node instanceof Element || node instanceof DocumentFragment) {
          node.querySelectorAll('img[src]').forEach((el) => {
            const attr = el.getAttribute('src');
            if (attr) hydrateImage(el as HTMLImageElement, attr);
          });
        }
      };
      scanTree(document.documentElement);
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === 'attributes' && record.target instanceof HTMLImageElement) {
            const attr = record.target.getAttribute('src');
            if (attr) hydrateImage(record.target, attr);
          } else {
            record.addedNodes.forEach(scanTree);
          }
        }
      });
      observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
      restoreDomHooks.push(() => observer.disconnect());
    }
  }

  globalThis.fetch = rewrittenFetch;
  if (RewrittenEventSource) {
    globalThis.EventSource = RewrittenEventSource;
  }

  return () => {
    if (disposed) return;
    disposed = true;
    globalThis.fetch = originalFetch;
    globalThis.EventSource = OriginalEventSource;
    for (const restore of restoreDomHooks.reverse()) restore();
    for (const blobUrl of createdBlobUrls) URL.revokeObjectURL(blobUrl);
    createdBlobUrls.clear();
    blobCache.clear();
  };
}

export function readWorkspaceExport(
  fetchImpl: typeof globalThis.fetch,
  path: string,
  pageOrigin: string = location.origin,
): Promise<Response> {
  const url = new URL(path, pageOrigin);
  if (url.origin !== pageOrigin || url.pathname !== '/api/export-presentation/file') {
    return Promise.reject(new Error('Only Presenton exports can be saved.'));
  }
  return fetchImpl(url.href);
}
