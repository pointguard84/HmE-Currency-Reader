'use strict';

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const GITHUB_REPO_RE = /^[a-zA-Z0-9._-]{1,64}\/[a-zA-Z0-9._-]{1,100}$/;
const GIT_BRANCH_RE = /^[a-zA-Z0-9._/-]{1,64}$/;
const ALLOWED_UPDATE_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'codeload.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);
const UPDATER_UA = 'ExileLens-PoE2-Desktop/2.9';

/**
 * Strictly validates a GitHub "owner/repo" slug and branch name to prevent
 * command injection, argument injection, and SSRF.
 */
function validateGitConfig(repoRaw, branchRaw = 'main') {
  const repo = String(repoRaw || '')
    .trim()
    .replace(/^git@github\.com:/i, '')
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const branch = String(branchRaw || 'main').trim();

  if (!GITHUB_REPO_RE.test(repo) || repo.includes('..')) {
    return {
      ok: false,
      error: 'Ungültiges GitHub-Repository. Erwartetes Format: benutzername/repository',
    };
  }
  if (!GIT_BRANCH_RE.test(branch) || branch.includes('..') || branch.startsWith('-')) {
    return {
      ok: false,
      error: 'Ungültiger Git-Branchname.',
    };
  }
  return { ok: true, repo, branch };
}

/**
 * Attempts to auto-detect a GitHub "owner/repo" slug from a local .git/config
 * (checks appDir and its immediate parent directory).
 */
function detectGitHubRepoFromLocalGitConfig(appDir) {
  if (!appDir) return '';
  const candidates = [
    path.join(appDir, '.git', 'config'),
    path.join(path.dirname(appDir), '.git', 'config'),
  ];
  for (const cfgPath of candidates) {
    try {
      if (!fs.existsSync(cfgPath)) continue;
      const content = fs.readFileSync(cfgPath, 'utf8');
      const match = content.match(/url\s*=\s*(?:https?:\/\/github\.com\/|git@github\.com:)([^\s]+)/i);
      if (match && match[1]) {
        const valid = validateGitConfig(match[1], 'main');
        if (valid.ok) return valid.repo;
      }
    } catch {
      // ignore unreadable .git/config
    }
  }
  return '';
}

function assertAllowedHttpsUrl(rawUrl) {
  const u = new URL(rawUrl);
  if (u.protocol !== 'https:' || !ALLOWED_UPDATE_HOSTS.has(u.hostname)) {
    throw new Error(`Update-URL nicht auf der erlaubten GitHub-Allowlist: ${u.hostname}`);
  }
  return u.toString();
}

function buildGitHubHeaders(accept = 'application/vnd.github+json') {
  const headers = {
    Accept: accept,
    'User-Agent': UPDATER_UA,
  };
  const token = String(process.env.EXILELENS_GITHUB_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (token && /^[a-zA-Z0-9_-]{12,256}$/.test(token)) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

/**
 * Compares two semantic version strings (e.g. "2.2.0" vs "v2.3.0").
 * Returns >0 if remote > local, 0 if equal, <0 if remote < local.
 */
function compareVersions(localVer, remoteVer) {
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

/**
 * Verifies that a downloaded buffer is a genuine Windows PE executable ("MZ" header).
 */
function isValidWindowsPeBuffer(buf, minBytes = 1024 * 1024) {
  if (!Buffer.isBuffer(buf) || buf.length < minBytes) return false;
  return buf[0] === 0x4d && buf[1] === 0x5a;
}

function runExecFile(cmd, args, cwd, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { cwd, timeout: timeoutMs, windowsHide: true, shell: false },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error((stderr || stdout || err.message || '').trim()));
        } else {
          resolve(String(stdout || '').trim());
        }
      }
    );
  });
}

async function getLocalGitHeadSha(appDir) {
  if (!appDir || !fs.existsSync(path.join(appDir, '.git'))) return null;
  try {
    const sha = await runExecFile('git', ['rev-parse', 'HEAD'], appDir, 5000);
    return /^[a-f0-9]{40}$/i.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

/**
 * Checks GitHub Releases for a newer Portable Windows .exe release (used when running as packaged .exe).
 * Gracefully handles private repositories (HTTP 404/403) so auto-updates activate automatically
 * as soon as the repository is switched to public.
 */
async function checkForPortableExeUpdate({ repo, currentVersion = '2.2.0', fetchImpl = fetch }) {
  const valid = validateGitConfig(repo, 'main');
  if (!valid.ok) {
    return { ok: false, hasUpdate: false, mode: 'portable-exe', error: valid.error };
  }

  const apiUrl = assertAllowedHttpsUrl(
    `https://api.github.com/repos/${valid.repo}/releases/latest`
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetchImpl(apiUrl, {
      headers: buildGitHubHeaders('application/vnd.github+json'),
      signal: controller.signal,
    });
    if (res.status === 404 || res.status === 403) {
      return {
        ok: true,
        hasUpdate: false,
        privateRepo: true,
        mode: 'portable-exe',
        repo: valid.repo,
        currentVersion,
        remoteVersion: currentVersion,
        commitMessage:
          'Repository privat oder noch kein Release — Auto-Updater aktiviert sich automatisch, sobald es auf Public steht.',
        checkedAt: new Date().toISOString(),
      };
    }
    if (!res.ok) {
      throw new Error(`GitHub Releases API HTTP ${res.status} (${valid.repo})`);
    }
    const release = await res.json();
    const remoteTag = String(release?.tag_name || release?.name || '').trim();
    const remoteVersion = remoteTag.replace(/^v/i, '') || currentVersion;
    const assets = Array.isArray(release?.assets) ? release.assets : [];
    const exeAsset = assets.find(
      (a) =>
        typeof a?.name === 'string' &&
        a.name.toLowerCase().endsWith('.exe') &&
        typeof a?.browser_download_url === 'string'
    );

    const isNewer = compareVersions(currentVersion, remoteVersion) > 0;
    const downloadUrl = exeAsset ? assertAllowedHttpsUrl(exeAsset.browser_download_url) : null;

    return {
      ok: true,
      hasUpdate: Boolean(isNewer && downloadUrl),
      privateRepo: false,
      mode: 'portable-exe',
      repo: valid.repo,
      currentVersion,
      remoteVersion,
      remoteSha: remoteTag || remoteVersion,
      shortRemoteSha: remoteTag || `v${remoteVersion}`,
      commitMessage: String(release?.name || remoteTag || 'Neues Release').trim(),
      assetName: exeAsset?.name || null,
      assetDownloadUrl: downloadUrl,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      ok: false,
      hasUpdate: false,
      mode: 'portable-exe',
      repo: valid.repo,
      currentVersion,
      error: err.message,
      checkedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Downloads the newer Portable Windows .exe from GitHub Releases, validates PE ("MZ") header,
 * and schedules an atomic self-cleaning Windows swap & relaunch script.
 */
async function applyPortableExeUpdate({
  downloadUrl,
  targetExePath = process.env.PORTABLE_EXECUTABLE_FILE || '',
  currentPid = process.pid,
}) {
  if (process.platform !== 'win32') {
    throw new Error('Portable .exe Auto-Update wird nur unter Windows unterstützt.');
  }
  if (!targetExePath || !fs.existsSync(targetExePath)) {
    throw new Error('Aktiver Portable-.exe-Pfad (PORTABLE_EXECUTABLE_FILE) nicht gefunden.');
  }

  const safeUrl = assertAllowedHttpsUrl(downloadUrl);
  const res = await fetch(safeUrl, {
    headers: buildGitHubHeaders('application/octet-stream'),
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`Release-.exe-Download fehlgeschlagen (HTTP ${res.status})`);
  }
  assertAllowedHttpsUrl(res.url || safeUrl);

  const exeBuf = Buffer.from(await res.arrayBuffer());
  if (!isValidWindowsPeBuffer(exeBuf)) {
    throw new Error('Heruntergeladene Datei ist keine gültige Windows-PE-Anwendung (.exe).');
  }

  const resolvedTarget = path.resolve(targetExePath);
  const stagingPath = `${resolvedTarget}.update.tmp`;
  fs.writeFileSync(stagingPath, exeBuf);

  const scriptPath = path.join(os.tmpdir(), `exilelens-update-${Date.now()}.cmd`);
  const qTarget = resolvedTarget.replace(/"/g, '');
  const qStage = stagingPath.replace(/"/g, '');
  const safePid = Number.isInteger(currentPid) && currentPid > 0 ? currentPid : 0;

  const cmdLines = [
    '@echo off',
    'setlocal',
    `:waitloop`,
    safePid > 0
      ? `tasklist /FI "PID eq ${safePid}" 2>NUL | find /I "${safePid}" >NUL && (timeout /t 1 /nobreak >NUL & goto waitloop)`
      : 'timeout /t 2 /nobreak >NUL',
    `move /Y "${qStage}" "${qTarget}" >NUL`,
    `if exist "${qTarget}" start "" "${qTarget}"`,
    'del "%~f0" >NUL 2>&1',
    '',
  ].join('\r\n');

  fs.writeFileSync(scriptPath, cmdLines, 'utf8');

  const child = spawn('cmd.exe', ['/d', '/c', scriptPath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    shell: false,
  });
  child.unref();

  return {
    ok: true,
    mode: 'portable-exe',
    stagingPath,
    relaunchHandledByScript: true,
  };
}

/**
 * Checks GitHub for a newer commit on the configured repo/branch (unpacked Git/ZIP mode)
 * or latest GitHub Release .exe (packaged Portable .exe mode).
 */
async function checkForGitUpdate({
  repo,
  branch = 'main',
  currentSha = null,
  currentVersion = '2.10.0',
  appDir = null,
  isPackaged = false,
  fetchImpl = fetch,
}) {
  if (isPackaged) {
    return checkForPortableExeUpdate({ repo, currentVersion, fetchImpl });
  }

  const valid = validateGitConfig(repo, branch);
  if (!valid.ok) {
    return { ok: false, hasUpdate: false, error: valid.error };
  }

  const localGitSha = appDir ? await getLocalGitHeadSha(appDir) : null;
  const effectiveLocalSha = localGitSha || currentSha || null;
  const mode = localGitSha ? 'git' : 'zip';

  const apiUrl = assertAllowedHttpsUrl(
    `https://api.github.com/repos/${valid.repo}/commits/${encodeURIComponent(valid.branch)}`
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetchImpl(apiUrl, {
      headers: buildGitHubHeaders('application/vnd.github+json'),
      signal: controller.signal,
    });
    if (res.status === 404 || res.status === 403) {
      return {
        ok: true,
        hasUpdate: false,
        privateRepo: true,
        mode,
        repo: valid.repo,
        branch: valid.branch,
        currentSha: effectiveLocalSha,
        commitMessage:
          'Repository aktuell noch privat — Auto-Updater aktiviert sich automatisch, sobald es auf Public steht.',
        checkedAt: new Date().toISOString(),
      };
    }
    if (!res.ok) {
      throw new Error(`GitHub API HTTP ${res.status} (${valid.repo}@${valid.branch})`);
    }
    const data = await res.json();
    const remoteSha = String(data?.sha || '').trim();
    if (!/^[a-f0-9]{40}$/i.test(remoteSha)) {
      throw new Error('Unerwartete GitHub-Antwort (fehlende Commit-SHA).');
    }

    const commitMessage = String(data?.commit?.message || '').split('\n')[0].trim();
    const commitDate = data?.commit?.committer?.date || data?.commit?.author?.date || null;
    const author = data?.commit?.author?.name || '';
    const hasUpdate = Boolean(effectiveLocalSha ? effectiveLocalSha !== remoteSha : true);

    return {
      ok: true,
      hasUpdate,
      privateRepo: false,
      mode,
      repo: valid.repo,
      branch: valid.branch,
      currentSha: effectiveLocalSha,
      remoteSha,
      shortRemoteSha: remoteSha.slice(0, 7),
      commitMessage,
      commitDate,
      author,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      ok: false,
      hasUpdate: false,
      mode,
      repo: valid.repo,
      branch: valid.branch,
      currentSha: effectiveLocalSha,
      error: err.message,
      checkedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Minimal zero-dependency ZIP parser (handles STORE method 0 and DEFLATE method 8)
 * with strict Zip-Slip path traversal protection.
 */
function parseZipEntries(buffer) {
  let eocdOffset = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Ungültiges ZIP-Archiv (EOCD fehlt).');

  const cdCount = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  const entries = [];
  let ptr = cdOffset;
  for (let i = 0; i < cdCount; i++) {
    if (ptr + 46 > buffer.length || buffer.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error('Ungültiger ZIP Central Directory Header.');
    }
    const method = buffer.readUInt16LE(ptr + 10);
    const compSize = buffer.readUInt32LE(ptr + 20);
    const nameLen = buffer.readUInt16LE(ptr + 28);
    const extraLen = buffer.readUInt16LE(ptr + 30);
    const commentLen = buffer.readUInt16LE(ptr + 32);
    const localHeaderOffset = buffer.readUInt32LE(ptr + 42);
    const name = buffer.slice(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;

    if (
      localHeaderOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error('Ungültiger lokaler ZIP-Header.');
    }
    const lhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const rawData = buffer.slice(dataStart, dataStart + compSize);

    let content;
    if (method === 0) {
      content = rawData;
    } else if (method === 8) {
      content = zlib.inflateRawSync(rawData);
    } else {
      continue;
    }
    entries.push({ name, content });
  }
  return entries;
}

const UPDATABLE_FILES = new Set([
  'package.json',
  'config.default.json',
  'START_EXILELENS.bat',
  'BUILD_EXE.bat',
  'README.md',
  'assets/icon.ico',
  'assets/icon.png',
  'assets/tray-icon.png',
  'assets/tray-icon@2x.png',
  'src/main.cjs',
  'src/preload.cjs',
  'src/poeNinja.cjs',
  'src/visionCore.cjs',
  'src/poe2Vision.js',
  'src/summary.cjs',
  'src/updater.cjs',
  'src/overlay.html',
  'src/scanner.html',
  'src/roi-selector.html',
  'src/summary.html',
  'src/control.html',
]);

function resolveUpdatableRelativePath(zipEntryName) {
  const norm = String(zipEntryName || '').replace(/\\/g, '/');
  if (norm.includes('..') || norm.startsWith('/')) return null;
  const slash = norm.indexOf('/');
  if (slash < 0) return null;
  let rel = norm.slice(slash + 1);
  if (rel.startsWith('desktop/')) rel = rel.slice('desktop/'.length);
  if (!UPDATABLE_FILES.has(rel)) return null;
  return rel;
}

async function applyGitUpdate({ repo, branch = 'main', remoteSha = null, appDir }) {
  const valid = validateGitConfig(repo, branch);
  if (!valid.ok) throw new Error(valid.error);
  const resolvedBase = path.resolve(appDir);

  if (resolvedBase.includes('.asar')) {
    throw new Error(
      'Diese Installation läuft als gepackte Portable .exe. Bitte veröffentliche ein GitHub Release mit .exe-Asset.'
    );
  }

  const prevPkgRaw = fs.existsSync(path.join(resolvedBase, 'package.json'))
    ? fs.readFileSync(path.join(resolvedBase, 'package.json'), 'utf8')
    : '';

  const localGitSha = await getLocalGitHeadSha(resolvedBase);
  let updatedFilesCount = 0;

  if (localGitSha) {
    await runExecFile('git', ['fetch', 'origin', valid.branch], resolvedBase, 45000);
    await runExecFile('git', ['pull', '--ff-only', 'origin', valid.branch], resolvedBase, 45000);
    updatedFilesCount = 1;
  } else {
    const zipUrl = assertAllowedHttpsUrl(
      `https://codeload.github.com/${valid.repo}/zip/refs/heads/${encodeURIComponent(valid.branch)}`
    );
    const res = await fetch(zipUrl, {
      headers: buildGitHubHeaders('application/zip'),
      redirect: 'follow',
    });
    if (!res.ok) {
      throw new Error(`GitHub ZIP-Download fehlgeschlagen (HTTP ${res.status})`);
    }
    const finalUrl = res.url || zipUrl;
    assertAllowedHttpsUrl(finalUrl);

    const zipBuf = Buffer.from(await res.arrayBuffer());
    const entries = parseZipEntries(zipBuf);

    for (const entry of entries) {
      const rel = resolveUpdatableRelativePath(entry.name);
      if (!rel) continue;
      const targetPath = path.resolve(resolvedBase, rel);
      if (!targetPath.startsWith(resolvedBase + path.sep)) {
        throw new Error(`Unsicherer Update-Pfad blockiert: ${rel}`);
      }
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, entry.content);
      updatedFilesCount++;
    }

    if (updatedFilesCount === 0) {
      throw new Error('Keine passenden ExileLens-Desktop-Dateien im GitHub-Repository gefunden.');
    }
  }

  let depsChanged = false;
  try {
    const nextPkgRaw = fs.readFileSync(path.join(resolvedBase, 'package.json'), 'utf8');
    const prevDeps = JSON.stringify(JSON.parse(prevPkgRaw || '{}').dependencies || {});
    const nextDeps = JSON.stringify(JSON.parse(nextPkgRaw || '{}').dependencies || {});
    depsChanged = prevDeps !== nextDeps;
  } catch {
    depsChanged = false;
  }

  if (depsChanged) {
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    await runExecFile(npmBin, ['install', '--omit=dev'], resolvedBase, 120000);
  }

  const finalSha = (await getLocalGitHeadSha(resolvedBase)) || remoteSha;
  return {
    ok: true,
    updatedFilesCount,
    depsChanged,
    newSha: finalSha,
    relaunchRequired: true,
  };
}

module.exports = {
  UPDATABLE_FILES,
  validateGitConfig,
  detectGitHubRepoFromLocalGitConfig,
  assertAllowedHttpsUrl,
  compareVersions,
  isValidWindowsPeBuffer,
  parseZipEntries,
  resolveUpdatableRelativePath,
  checkForPortableExeUpdate,
  applyPortableExeUpdate,
  checkForGitUpdate,
  applyGitUpdate,
};
