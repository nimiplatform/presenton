import { spawn } from 'node:child_process';
import { verifyNextStandalone } from './verify-next-standalone.mjs';
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { build } from 'esbuild';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

const APP_EXECUTABLE_NAME = "presenton-shell";
const APP_PRODUCT_NAME = "Presenton";
// Source maps are optional debugging material, not executable dependencies.
// Keep the Windows distribution below the release host's per-asset limit.
const productionResource = source =>
  !/\.(?:[cm]?js|css|ts)\.map$/u.test(source) &&
  !/(?:^|[\\/])__pycache__(?:$|[\\/])/u.test(source) &&
  !/\.pyc$/iu.test(source);
function resolveWindowsResourceVersion(appVersion) {
  const semverPattern = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?(?:\+[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/u;
  if (typeof appVersion !== 'string' || !semverPattern.test(appVersion)) {
    throw new Error(`Windows production packaging requires an exact semantic App version: ${String(appVersion)}`);
  }
  const coreComponents = appVersion.split(/[+-]/u, 1)[0].split('.');
  if (coreComponents.some((component) => BigInt(component) > 65535n)) {
    throw new Error(`Windows production packaging requires App version core components in the 0..65535 range: ${appVersion}`);
  }
  return `${coreComponents.join('.')}.0`;
}
function rebaseLocalPackagePaths(value, sourceDir, targetDir) {
  // Parsed pnpm documents retain complete locators in overrides, specifiers
  // and resolutions. Reuse those exact strings in package/peer keys instead
  // of guessing whether a parenthesis belongs to a path or a peer suffix.
  const replacements = new Map();
  const collect = (item) => {
    if (typeof item === 'string' && /^file:[^\r\n]+\.(?:tgz|tar\.gz)$/u.test(item)) {
      replacements.set(item, 'file:' + path.relative(targetDir, path.resolve(sourceDir, item.slice(5))).split(path.sep).join('/'));
    } else if (Array.isArray(item)) item.forEach(collect);
    else if (item && typeof item === 'object') Object.values(item).forEach(collect);
  };
  collect(value);
  if (replacements.size === 0) return value;
  const pattern = new RegExp([...replacements.keys()].sort((a, b) => b.length - a.length)
    .map((locator) => locator.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|'), 'gu');
  const rebase = (text) => text.replace(pattern, (locator) => replacements.get(locator));
  const rewrite = (item) => {
    if (typeof item === 'string') return rebase(item);
    if (Array.isArray(item)) return item.map(rewrite);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item)
      .map(([key, child]) => [rebase(key), rewrite(child)]));
    return item;
  };
  return rewrite(value);
}
const MACOS_BUILD = process.platform === 'darwin' && process.arch === 'arm64';
const NATIVE_PLATFORM = MACOS_BUILD ? 'darwin' : 'win32';
const NATIVE_ARCH = MACOS_BUILD ? 'arm64' : 'x64';
const NATIVE_BINDING_PACKAGE = MACOS_BUILD ? '@nimiplatform/kit-protected-local-darwin-arm64' : '@nimiplatform/kit-protected-local-win32-x64';
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputRoot = path.join(appRoot, 'dist-electron-package');
const requireFromApp = createRequire(path.join(appRoot, 'package.json'));

if (!MACOS_BUILD && (process.platform !== 'win32' || process.arch !== 'x64')) {
  throw new Error('Electron production packaging requires a windows-x86_64 or macos-aarch64 build host.');
}

const appPackage = JSON.parse(await readFile(path.join(appRoot, 'package.json'), 'utf8'));
const APP_VERSION = appPackage.version;
const RESOURCE_VERSION = MACOS_BUILD ? APP_VERSION : resolveWindowsResourceVersion(APP_VERSION);
for (const sectionName of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
  if (Object.hasOwn(appPackage[sectionName] || {}, NATIVE_BINDING_PACKAGE)) {
    throw new Error('The protected native binding must arrive through the Kit optional dependency.');
  }
}
const electronPackage = JSON.parse(await readFile(requireFromApp.resolve('electron/package.json'), 'utf8'));
const kitEntry = requireFromApp.resolve('@nimiplatform/kit/shell/electron/main');
const kitRoot = await findPackageRoot(kitEntry, '@nimiplatform/kit');
const kitPackage = JSON.parse(await readFile(path.join(kitRoot, 'package.json'), 'utf8'));
if (!Object.hasOwn(kitPackage.optionalDependencies || {}, NATIVE_BINDING_PACKAGE)) {
  throw new Error('Kit does not declare the current-platform protected native binding as optional.');
}
const requireFromKit = createRequire(path.join(kitRoot, 'package.json'));
const nativeEntry = requireFromKit.resolve(NATIVE_BINDING_PACKAGE);
const nativePackageRoot = await findPackageRoot(nativeEntry, NATIVE_BINDING_PACKAGE);

await rm(outputRoot, { recursive: true, force: true });
// Use the physical staging root: pnpm canonicalizes cwd before resolving relative tarballs.
// Staging is this project's ignored work area, not OS temp; finally removes it.
const stagingParent = path.join(appRoot, '.nimi', 'local', 'build');
await mkdir(stagingParent, { recursive: true });
const stagingRoot = await realpath(await mkdtemp(path.join(stagingParent, 'electron-')));
const productionSourceRoot = path.join(stagingRoot, 'app');
const packagerTempRoot = path.join(stagingRoot, 'packager');
let packageCompleted = false;

try {
  const developmentTrace = path.join(appRoot, 'servers/nextjs/.next-production/standalone/.nimi');
  if (await access(developmentTrace).then(() => true, error => {
    if (error.code !== 'ENOENT') throw error;
    return false;
  })) throw new Error('The standalone renderer contains private development state. Repair Next output file tracing before packaging.');


  await realpath(path.join(appRoot, 'servers/nextjs/.next-production/standalone/servers/nextjs/server.js'));
  await realpath(path.join(appRoot, 'dist-electron', 'preload.cjs'));

  await mkdir(path.join(productionSourceRoot, 'dist-electron'), { recursive: true });
  await copyFile(path.join(appRoot, 'package.json'), path.join(productionSourceRoot, 'package.json'));
  const dependencyLock = parseYaml(await readFile(path.join(appRoot, 'pnpm-lock.yaml'), 'utf8'));
  dependencyLock.importers = { '.': dependencyLock.importers['.'] };
  await writeFile(path.join(productionSourceRoot, 'pnpm-lock.yaml'), stringifyYaml(rebaseLocalPackagePaths(dependencyLock, appRoot, productionSourceRoot)));
  try {
    const workspace = parseYaml(await readFile(path.join(appRoot, 'pnpm-workspace.yaml'), 'utf8'));
    await writeFile(path.join(productionSourceRoot, 'pnpm-workspace.yaml'), stringifyYaml({ ...rebaseLocalPackagePaths(workspace, appRoot, productionSourceRoot), packages: ['.'] }));
  } catch (cause) {
    if (cause.code !== 'ENOENT') throw cause;
    // Staging sits inside the project: keep pnpm from adopting an enclosing workspace.
    await writeFile(path.join(productionSourceRoot, 'pnpm-workspace.yaml'), stringifyYaml({ packages: ['.'] }));
  }

  await cp(path.join(appRoot, 'dist-electron'), path.join(productionSourceRoot, 'dist-electron'), { recursive: true });
  await cp(path.join(appRoot, 'patches'), path.join(productionSourceRoot, 'patches'), { recursive: true });
  await installProductionDependencies(productionSourceRoot);
  const businessRoot = path.join(stagingRoot, 'presenton');
  await mkdir(path.join(businessRoot, 'servers/nextjs/.next-production'), { recursive: true });
  for (const directory of ['assets', 'static', 'alembic', 'templates/assets']) await cp(path.join(appRoot, 'servers/fastapi', directory), path.join(businessRoot, 'servers/fastapi', directory), { recursive: true, dereference: true, filter: productionResource });
  for (const directory of ['templates', 'presentation-export']) await cp(path.join(appRoot, directory), path.join(businessRoot, directory), { recursive: true, dereference: true, filter: productionResource });
  await cp(path.join(productionSourceRoot, 'node_modules'), path.join(businessRoot, 'node_modules'), { recursive: true, dereference: true, filter: productionResource });
  await cp(path.join(appRoot, 'servers/fastapi/scripts'), path.join(businessRoot, 'servers/fastapi/scripts'), { recursive: true, dereference: true, filter: productionResource });
  await copyFile(path.join(appRoot, 'LICENSE'), path.join(productionSourceRoot, 'LICENSE'));
  await copyFile(path.join(appRoot, 'NOTICE'), path.join(productionSourceRoot, 'NOTICE'));


  const productionManifestPath = path.join(productionSourceRoot, 'package.json');
  const productionManifest = JSON.parse(await readFile(productionManifestPath, 'utf8'));
  delete productionManifest.devDependencies;
  await writeFile(productionManifestPath, `${JSON.stringify(productionManifest, null, 2)}\n`);
  await rm(path.join(productionSourceRoot, 'pnpm-lock.yaml'));
  await rm(path.join(productionSourceRoot, 'patches'), { recursive: true });
  await rm(path.join(productionSourceRoot, 'pnpm-workspace.yaml'), { force: true });

  const installedNativePackage = path.join(productionSourceRoot, 'node_modules', ...NATIVE_BINDING_PACKAGE.split('/'));
  const nativeDestination = MACOS_BUILD
    ? path.join(stagingRoot, 'nimi-native', 'protected-local')
    : installedNativePackage;
  await rm(installedNativePackage, { recursive: true, force: true });
  await mkdir(path.dirname(nativeDestination), { recursive: true });
  await cp(nativePackageRoot, nativeDestination, { recursive: true, dereference: true, force: false });
  await mkdir(packagerTempRoot, { recursive: true });

  await cp(path.join(appRoot, 'assets', 'native'), path.join(productionSourceRoot, 'assets', 'native'), { recursive: true });
  const packagePaths = await packager({
    dir: productionSourceRoot,
    platform: NATIVE_PLATFORM,
    arch: NATIVE_ARCH,
    appBundleId: "ai.nimi.apps.io.github.nimiplatform.presenton",
    name: APP_EXECUTABLE_NAME,
    icon: path.join(appRoot, 'assets', 'native', MACOS_BUILD ? 'macos.icns' : 'windows.ico'),
    executableName: APP_EXECUTABLE_NAME,
    appVersion: RESOURCE_VERSION,
    buildVersion: RESOURCE_VERSION,
    electronVersion: electronPackage.version,
    out: outputRoot,
    tmpdir: packagerTempRoot,
    overwrite: false,
    // Native add-ons and their shared libraries must remain accessible to the OS loader.
    // asar matches absolute paths with matchBase; a slash-free pattern matches file names,
    // because '**' does not cross the dot directories of this staging or the App's path.
    asar: { unpack: '*.{node,dylib,dll}' },
    extraResource: [path.join(stagingRoot, 'presenton'), ...(MACOS_BUILD ? [path.join(stagingRoot, 'nimi-native')] : [])],
    afterCopyExtraResources: [async ({ buildPath }) => {
      const resourcesRoot = MACOS_BUILD
        ? path.join(buildPath, `${APP_EXECUTABLE_NAME}.app`, 'Contents', 'Resources')
        : path.join(buildPath, 'resources');
      const destinationRoot = path.join(resourcesRoot, 'presenton');
      // Native frameworks and pnpm's standalone module graph need their aliases.
      // Copy directly into the final staging bundle: packager's extra-resource
      // copy otherwise resolves aliases back to its temporary source directory.
      for (const directory of ['resources/presenton-worker', 'electron/resources/chromium', 'servers/nextjs/.next-production/standalone']) {
        const destination = path.join(destinationRoot, directory);
        await mkdir(path.dirname(destination), { recursive: true });
        await rm(destination, { recursive: true, force: true });
        await cp(path.join(appRoot, directory), destination, { recursive: true, dereference: !MACOS_BUILD, verbatimSymlinks: MACOS_BUILD, filter: productionResource });
      }
      const rendererRoot = path.join(destinationRoot, 'servers/nextjs/.next-production/standalone/servers/nextjs');
      await cp(path.join(appRoot, 'servers/nextjs/public'), path.join(rendererRoot, 'public'), { recursive: true, dereference: true });
      await cp(path.join(appRoot, 'servers/nextjs/.next-production/static'), path.join(rendererRoot, '.next-production/static'), { recursive: true });
      await verifyNextStandalone(path.dirname(path.dirname(rendererRoot)));
    }],
    prune: false,
    quiet: true,
    derefSymlinks: true,
    // Publisher-side ad-hoc sealing supplies no Developer ID or notarization.
    // Runtime preserves these bytes; Nimi never signs installed third-party code.
    ...(MACOS_BUILD ? { osxSign: {
      identity: '-', identityValidation: false, preAutoEntitlements: false,
      preEmbedProvisioningProfile: false, strictVerify: true, continueOnError: false,
      optionsForFile: () => ({ entitlements: [], hardenedRuntime: false, timestamp: 'none' }),
    } } : {}),
    beforeAsar: [async ({ buildPath }) => {
      const packagedManifestPath = path.join(buildPath, 'package.json');
      const packagedManifest = JSON.parse(await readFile(packagedManifestPath, 'utf8'));
      packagedManifest.version = APP_VERSION;
      await writeFile(packagedManifestPath, `${JSON.stringify(packagedManifest, null, 2)}\n`);
    }],
    win32metadata: {
      ProductName: APP_PRODUCT_NAME,
      FileDescription: APP_PRODUCT_NAME,
      InternalName: APP_EXECUTABLE_NAME,
      OriginalFilename: `${APP_EXECUTABLE_NAME}.exe`,
      'requested-execution-level': 'asInvoker',
    },
  });
  if (!Array.isArray(packagePaths) || packagePaths.length !== 1) throw new Error('Electron packager returned an ambiguous production package.');
  const expectedPackageRoot = path.join(outputRoot, `${APP_EXECUTABLE_NAME}-${NATIVE_PLATFORM}-${NATIVE_ARCH}`);
  if (path.resolve(packagePaths[0]).toLowerCase() !== path.resolve(expectedPackageRoot).toLowerCase()) {
    throw new Error('Electron packager returned an unexpected production package path.');
  }
  await realpath(MACOS_BUILD
    ? path.join(expectedPackageRoot, `${APP_EXECUTABLE_NAME}.app`, 'Contents', 'MacOS', APP_EXECUTABLE_NAME)
    : path.join(expectedPackageRoot, `${APP_EXECUTABLE_NAME}.exe`));
  packageCompleted = true;
  process.stdout.write(`[nimi-app] Electron production package: ${expectedPackageRoot}\n`);
} finally {
  const cleanupTasks = [rm(stagingRoot, { recursive: true, force: true })];
  if (!packageCompleted) cleanupTasks.push(rm(outputRoot, { recursive: true, force: true }));
  await Promise.all(cleanupTasks);
}

async function installProductionDependencies(projectRoot) {
  const command = 'pnpm install --prod --frozen-lockfile --ignore-scripts --node-linker=hoisted';
  const commandShell = MACOS_BUILD ? 'pnpm' : process.env.ComSpec || 'cmd.exe';
  const commandArguments = MACOS_BUILD ? ['install', '--prod', '--frozen-lockfile', '--ignore-scripts', '--node-linker=hoisted'] : ['/d', '/s', '/c', command];
  await new Promise((resolve, reject) => {
    const child = spawn(commandShell, commandArguments, {
      cwd: projectRoot,
      stdio: 'inherit',
      windowsHide: true,
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`pnpm production dependency staging failed (${signal || `exit ${String(code)}`}).`));
    });
  });
}

async function findPackageRoot(entry, expectedName) {
  let current = path.dirname(await realpath(entry));
  for (;;) {
    const manifestPath = path.join(current, 'package.json');
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      if (manifest.name === expectedName) return current;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    const parent = path.dirname(current);
    if (parent === current) throw new Error(`Unable to locate installed package ${expectedName}.`);
    current = parent;
  }
}
