import { readdir, readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { parse as parseYaml } from 'yaml';
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite';
import { readMobileAccess } from './scripts/mobile-config.mjs';

const repoRoot = import.meta.dirname;
const nextRoot = path.join(repoRoot, 'servers', 'nextjs');
const webRoot = path.join(repoRoot, 'web');

function copyPresentonPublicAssets(publicDir, vendorTargetPrefix) {
  return {
    name: 'presenton-public-assets',
    enforce: 'pre',
    async generateBundle() {
      const ctx = this;
      async function walk(relativeDir) {
        const entries = await readdir(path.join(publicDir, relativeDir), { withFileTypes: true });
        for (const entry of entries) {
          const relPath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            await walk(relPath);
            continue;
          }
          if (!entry.isFile()) continue;
          const source = await readFile(path.join(publicDir, relPath));
          if (/\.(?:[cm]?js|css|wasm)$/iu.test(relPath)) {
            const outName = vendorTargetPrefix ? `${vendorTargetPrefix}/${relPath}` : relPath;
            ctx.emitFile({ type: 'asset', fileName: outName, source });
          } else {
            ctx.emitFile({ type: 'asset', fileName: relPath, source });
          }
        }
      }
      await walk('');
    },
  };
}

export function createEditorShellPlugin(options, sharedAndroidDev) {
  const nimi = nimiAppVitePlugin(options);
  if (sharedAndroidDev) {
    // Capacitor shares this HTTPS origin. Only browser pages need the injected Web shell.
    const injectWebShell = nimi.transformIndexHtml;
    nimi.transformIndexHtml = (html, context) => {
      const url = new URL(context.originalUrl, 'https://localhost');
      return url.searchParams.get('presentonMobile') === '1' ? html : injectWebShell(html, context);
    };
  }
  return nimi;
}

export default defineConfig(({ command, mode }) => {
  const release = mode === 'release' || mode === 'web-release' || process.env.NIMI_WEB_RELEASE === '1';
  const serve = command === 'serve';
  const localWeb = process.env.NIMI_WEB_LOCAL_DEV === '1';
  if (!release && !localWeb) {
    try {
      process.loadEnvFile(path.join(repoRoot, '.env.web.local'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const manifest = parseYaml(readFileSync(path.join(repoRoot, 'nimi.app.yaml'), 'utf8'));
  const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  if (!release && !localWeb && !process.env.NIMI_DEV_REALM && !manifest.local_development?.web?.origin) {
    process.env.NIMI_DEV_REALM = 'local';
  }
  const env = process.env;
  const sharedAndroidDev = serve && !localWeb && env.NIMI_DEV_REALM === 'local';
  const mobile = mode === 'mobile';
  const nimi = createEditorShellPlugin({ root: repoRoot, env, credentialMode: 'same-origin-cookie', release }, sharedAndroidDev);
  const webVersion = env.NIMI_WEB_VERSION ?? pkg.version;
  const vendorPrefix = release ? `/_releases/${webVersion}` : '';
  const vendorTargetPrefix = release ? `_releases/${webVersion}` : '';

  return {
    root: webRoot,
    // Next writes its desktop cache while the same workspace is open in the browser.
    server: { watch: { ignored: [/(?:^|[\\/])\.next-build(?:[\\/]|$)/] } },
    publicDir: serve ? path.join(nextRoot, 'public') : false,
    css: {
      postcss: path.join(nextRoot, 'postcss.config.mjs'),
    },
    resolve: {
      alias: [
        { find: /^next\/navigation$/, replacement: path.join(webRoot, 'src/shims/next-navigation.tsx') },
        { find: /^next\/link$/, replacement: path.join(webRoot, 'src/shims/next-link.tsx') },
        { find: /^next\/image$/, replacement: path.join(webRoot, 'src/shims/next-image.tsx') },
        { find: /^next\/script$/, replacement: path.join(webRoot, 'src/shims/next-script.tsx') },
        {
          find: /^@\/components\/NimiSessionBoundary$/,
          replacement: path.join(nextRoot, 'components', mobile ? 'MobileNimiSessionBoundary.tsx'
            : sharedAndroidDev ? 'RemoteNimiSessionBoundary.tsx' : 'WebNimiSessionBoundary.tsx'),
        },
        { find: /^@\//, replacement: `${nextRoot}/` },
      ],
    },
    define: {
      'process.env.NEXT_PUBLIC_NIMI_WEB_CONFIG': JSON.stringify('pc-app-tunnel'),
      'process.env.NEXT_PUBLIC_NIMI_MOBILE_CONFIG': JSON.stringify(
        (sharedAndroidDev || mobile) ? JSON.stringify(readMobileAccess()) : '',
      ),
      'process.env.NEXT_PUBLIC_PRESENTON_VENDOR_PREFIX': JSON.stringify(vendorPrefix),
      'process.env.NEXT_PUBLIC_PRESENTON_ELECTRON_PLATFORM': JSON.stringify(''),
      'process.env.PRESENTATION_GENERATION_MODE': JSON.stringify(env.PRESENTATION_GENERATION_MODE || 'both'),
      'process.env.PRESENTON_COMMUNITY_ENABLED': JSON.stringify(env.PRESENTON_COMMUNITY_ENABLED || 'true'),
      'process.env.NODE_ENV': JSON.stringify(serve ? 'development' : 'production'),
      'process.env': '{}',
    },
    build: {
      outDir: path.join(repoRoot, 'dist-web'),
      emptyOutDir: true,
      assetsDir: `_releases/${webVersion}/assets`,
      sourcemap: false,
    },
    plugins: [
      nimi,
      react(),
      ...(!serve ? [copyPresentonPublicAssets(path.join(nextRoot, 'public'), vendorTargetPrefix)] : []),
    ],
  };
});
