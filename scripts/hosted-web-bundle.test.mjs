import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { parse as parseYaml } from 'yaml';
import { createEditorShellPlugin } from '../vite.web.config.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..');

test('the shared development origin injects one Web shell and no Web runtime into Android', async () => {
  const plugin = createEditorShellPlugin({ root: repoRoot, env: { NIMI_APP_CARRIER: 'web' } }, true);
  await plugin.config({}, { command: 'serve', mode: 'development' });
  const html = '<html><head></head><body></body></html>';
  for (const originalUrl of ['/', '/presentation?id=example']) {
    const web = plugin.transformIndexHtml(html, { originalUrl });
    assert.equal(web.match(/\/__nimi\/shell\/dev\/shell\.js/g)?.length, 1);
    assert.equal(web.match(/\/__nimi\/shell\/dev\/shell-preload\.js/g)?.length, 1);
    assert.equal(web.match(/id="nimi-shell-bootstrap"/g)?.length, 1);
  }
  assert.equal(plugin.transformIndexHtml(html, { originalUrl: '/?presentonMobile=1' }), html);
});

function hasLocalNimiOverrides() {
  const workspaceYaml = path.join(repoRoot, 'pnpm-workspace.yaml');
  if (!fs.existsSync(workspaceYaml)) return false;
  const parsed = parseYaml(fs.readFileSync(workspaceYaml, 'utf8'));
  const overrides = parsed?.overrides ?? {};
  return Object.entries(overrides).some(
    ([name, spec]) => name.startsWith('@nimiplatform/') && typeof spec === 'string' && spec.startsWith('file:'),
  );
}

test('hosted Web bundle satisfies static asset layout, CSP, zero /runtime leaks, and deep-link routing without a dev proxy', async () => {
  const archiveDir = path.join(repoRoot, '.nimi', 'local');
  fs.mkdirSync(archiveDir, { recursive: true });
  const archivePath = path.join(archiveDir, 'test-nimi-web-0.9.12.zip');
  fs.rmSync(archivePath, { force: true });

  const viteCli = path.join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  const localOverrides = hasLocalNimiOverrides();

  if (localOverrides) {
    // R1 app-tools must fail closed on release builds when local .tgz overrides exist.
    const releaseAttempt = spawnSync(
      process.execPath,
      [viteCli, 'build', '--config', 'vite.web.config.mjs', '--mode', 'release'],
      {
        cwd: repoRoot,
        env: { ...process.env, NIMI_WEB_VERSION: '0.9.12', NIMI_WEB_ARCHIVE: archivePath },
        encoding: 'utf8',
      },
    );
    assert.notEqual(releaseAttempt.status, 0, 'Expected release build to reject local .tgz Nimi overrides');
    assert.match(
      `${releaseAttempt.stdout}\n${releaseAttempt.stderr}`,
      /Production release preflight requires published Nimi dependencies/,
    );

    execFileSync(process.execPath, [viteCli, 'build', '--config', 'vite.web.config.mjs'], {
      cwd: repoRoot,
      env: { ...process.env, NIMI_WEB_VERSION: '0.9.12' },
      stdio: 'pipe',
    });
  } else {
    execFileSync(process.execPath, [viteCli, 'build', '--config', 'vite.web.config.mjs', '--mode', 'release'], {
      cwd: repoRoot,
      env: { ...process.env, NIMI_WEB_VERSION: '0.9.12', NIMI_WEB_ARCHIVE: archivePath },
      stdio: 'pipe',
    });
  }

  try {
    const distDir = path.join(repoRoot, 'dist-web');
    const manifest = parseYaml(fs.readFileSync(path.join(repoRoot, 'nimi.app.yaml'), 'utf8'));
    if (!localOverrides) {
      assert.ok(fs.existsSync(archivePath), 'Expected hosted Web release ZIP to be created');
      const bundleMeta = JSON.parse(fs.readFileSync(path.join(distDir, 'nimi-web-bundle.json'), 'utf8'));
      assert.equal(bundleMeta.format, 'nimi.web-bundle/v1');
      assert.equal(bundleMeta.app_id, manifest.app_id);
      assert.equal(bundleMeta.slug, manifest.public_slug);
      assert.equal(bundleMeta.version, '0.9.12');
      assert.equal(bundleMeta.client_id, 'io.github.nimiplatform.presenton.web');
      assert.equal(bundleMeta.origin, 'https://presenton.nimi.xyz');
      assert.equal(bundleMeta.redirect_uri, 'https://presenton.nimi.xyz/');
      assert.equal(bundleMeta.official_web_url, 'https://nimi.ai');
      assert.equal(bundleMeta.realm_environment_id, 'production');
      assert.equal(bundleMeta.entry, 'index.html');
      assert.deepEqual(bundleMeta.carriers, manifest.carriers);
      assert.deepEqual(bundleMeta.app_access, manifest.app_access);
      assert.equal(bundleMeta.shell_bootstrap?.appId, manifest.app_id);
      assert.equal(bundleMeta.shell_bootstrap?.remoteAccess?.mode, 'pc-app-tunnel');
      assert.ok(Array.isArray(bundleMeta.shell_bootstrap?.aiSlots) && bundleMeta.shell_bootstrap.aiSlots.length === 3);
    }

    const walkFiles = (dir, rel = '') => {
      const out = [];
      for (const item of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
        const entryPath = rel ? `${rel}/${item.name}` : item.name;
        if (item.isDirectory()) out.push(...walkFiles(dir, entryPath));
        else out.push(entryPath);
      }
      return out;
    };
    for (const relPath of walkFiles(distDir)) {
      assert.doesNotMatch(relPath, /^(?:api|\.well-known)(?:\/|$)/i);
      if (!localOverrides && (relPath.startsWith('_releases/') || /\.(?:[cm]?js|css|wasm)$/iu.test(relPath))) {
        assert.ok(relPath.startsWith('_releases/0.9.12/'), `Executable asset outside versioned release dir: ${relPath}`);
      }
      if (/\.(?:[cm]?js)$/iu.test(relPath)) {
        const content = fs.readFileSync(path.join(distDir, relPath), 'utf8');
        assert.doesNotMatch(content, /\bNimiShellCustomElement\b/u, `Leaked NimiShellCustomElement in ${relPath}`);
        assert.doesNotMatch(content, /\bcustomElements\.define\s*\(\s*['"`]nimi-shell['"`]/u, `Leaked nimi-shell registration in ${relPath}`);
        assert.doesNotMatch(content, /@nimiplatform\/app-shell\/runtime(?:-loaded)?\b/u, `Leaked app-shell/runtime in ${relPath}`);
      }
    }

    const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/giu)) {
      assert.match(m[1], /\bsrc=/i, 'Inline script tags violate Hosted Web CSP');
      assert.equal(m[2].trim(), '');
    }

    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (/^\/(?:api|app_data|static)(?:\/|$)/.test(url.pathname)) {
        res.writeHead(404);
        res.end();
        return;
      }
      let file = path.resolve(distDir, url.pathname.replace(/^\/+/, '') || 'index.html');
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        if (!path.extname(url.pathname)) file = path.join(distDir, 'index.html');
        else {
          res.writeHead(404);
          res.end();
          return;
        }
      }
      res.writeHead(200);
      res.end(fs.readFileSync(file));
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const rootRes = await fetch(`${base}/`);
      assert.equal(rootRes.status, 200);
      const servedHtml = await rootRes.text();
      const scriptSrc = servedHtml.match(/<script[^>]+src="([^"]+)"/)[1];
      const cssHref = servedHtml.match(/<link[^>]+href="([^"]+)"/)[1];
      const assetPrefixPattern = localOverrides ? /^\.?\/_releases\/0\.9\.12\/assets\// : /^\/_releases\/0\.9\.12\/assets\//;
      assert.match(scriptSrc, assetPrefixPattern);
      assert.match(cssHref, assetPrefixPattern);
      assert.equal((await fetch(new URL(scriptSrc, base))).status, 200);
      assert.equal((await fetch(new URL(cssHref, base))).status, 200);
      const chartPath = localOverrides ? '/vendor/chart-4.5.1.umd.min.js' : '/_releases/0.9.12/vendor/chart-4.5.1.umd.min.js';
      assert.equal((await fetch(`${base}${chartPath}`)).status, 200);
      assert.equal((await fetch(`${base}/vendor/fonts/sans_serif/manrope/Manrope[wght].ttf`)).status, 200);
      for (const deep of ['/dashboard', '/templates', '/presentation?id=demo-id', '/outline']) {
        const deepRes = await fetch(base + deep, { headers: { Accept: 'text/html' } });
        assert.equal(deepRes.status, 200);
        assert.equal(await deepRes.text(), servedHtml);
      }
      assert.equal((await fetch(`${base}/api/user-config`)).status, 404);
    } finally {
      await new Promise((r) => server.close(r));
    }
  } finally {
    fs.rmSync(archivePath, { force: true });
  }
});
