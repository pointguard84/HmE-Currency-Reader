'use strict';

/**
 * ExileLens Portable Hot-Patch Bootstrap (v2.11.0).
 * Allows the packaged Windows Portable .exe to self-update directly from GitHub `main` commits
 * into `%APPDATA%/exilelens-poe2-overlay/hotpatch/` in < 2 seconds — even when no GitHub Release
 * .exe asset has been published (e.g. due to GitHub's 25 MB web upload limit).
 *
 * Safety guarantees:
 * - If a user downloads a newer Portable .exe whose bundled version > hotpatch version,
 *   the older hotpatch is automatically cleared so the newer .exe always wins.
 * - If loading the hotpatch ever throws synchronously, it is automatically removed and
 *   the bundled app inside app.asar boots cleanly (zero brick risk).
 */

const fs = require('fs');
const Module = require('module');
const path = require('path');

function compareSemver(localVer, remoteVer) {
  const parse = (v) =>
    String(v || '0.0.0')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(localVer);
  const b = parse(remoteVer);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (b[i] || 0) - (a[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function readPkgVersion(dir) {
  try {
    const raw = fs.readFileSync(path.join(dir, 'package.json'), 'utf8');
    return String(JSON.parse(raw).version || '0.0.0').trim();
  } catch {
    return null;
  }
}

/**
 * Pure decision helper (unit-tested in Node): decides whether to boot from hotpatchDir
 * or bundledDir, and whether an obsolete hotpatch should be cleaned up.
 */
function resolveBootTarget({ bundledDir, hotpatchDir }) {
  const bundledMain = path.join(bundledDir, 'src', 'main.cjs');
  const bundledVersion = readPkgVersion(bundledDir) || '0.0.0';

  if (!hotpatchDir) {
    return { useHotpatch: false, cleanupStaleHotpatch: false, mainPath: bundledMain, bundledVersion };
  }

  const hotMain = path.join(hotpatchDir, 'src', 'main.cjs');
  const hotVersion = readPkgVersion(hotpatchDir);

  if (!hotVersion || !fs.existsSync(hotMain)) {
    return {
      useHotpatch: false,
      cleanupStaleHotpatch: fs.existsSync(hotpatchDir),
      mainPath: bundledMain,
      bundledVersion,
    };
  }

  // Only boot hotpatch when hotpatchVersion >= bundledVersion
  if (compareSemver(bundledVersion, hotVersion) < 0) {
    return {
      useHotpatch: false,
      cleanupStaleHotpatch: true,
      mainPath: bundledMain,
      bundledVersion,
      hotpatchVersion: hotVersion,
    };
  }

  return {
    useHotpatch: true,
    cleanupStaleHotpatch: false,
    mainPath: hotMain,
    bundledVersion,
    hotpatchVersion: hotVersion,
  };
}

function addBundledNodeModulesToSearchPath(bundledDir) {
  const dirs = [path.join(bundledDir, 'node_modules')];
  if (bundledDir.includes('app.asar')) {
    dirs.push(
      path.join(
        bundledDir.replace(/app\.asar(?:[\\/]|$)/, `app.asar.unpacked${path.sep}`),
        'node_modules'
      )
    );
  }
  const existing = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    if (!existing.includes(d)) existing.push(d);
  }
  process.env.NODE_PATH = existing.join(path.delimiter);
  if (typeof Module._initPaths === 'function') {
    Module._initPaths();
  }
}

function launchElectronApp() {
  const { app } = require('electron');
  const bundledDir = path.resolve(__dirname, '..');
  const hotpatchDir = path.join(app.getPath('userData'), 'hotpatch');
  const target = resolveBootTarget({ bundledDir, hotpatchDir });

  if (target.cleanupStaleHotpatch) {
    try {
      fs.rmSync(hotpatchDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failure
    }
  }

  if (target.useHotpatch) {
    try {
      addBundledNodeModulesToSearchPath(bundledDir);
      process.env.EXILELENS_HOTPATCH_ACTIVE = '1';
      process.env.EXILELENS_HOTPATCH_DIR = hotpatchDir;
      process.env.EXILELENS_BUNDLED_DIR = bundledDir;
      require(target.mainPath);
      return;
    } catch (err) {
      console.error('[ExileLens] Hotpatch boot failed, falling back to bundled app:', err);
      delete process.env.EXILELENS_HOTPATCH_ACTIVE;
      try {
        fs.rmSync(hotpatchDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  require(path.join(bundledDir, 'src', 'main.cjs'));
}

if (process.versions && process.versions.electron && !process.env.EXILELENS_BOOT_TEST) {
  launchElectronApp();
}

module.exports = {
  compareSemver,
  resolveBootTarget,
  addBundledNodeModulesToSearchPath,
};
