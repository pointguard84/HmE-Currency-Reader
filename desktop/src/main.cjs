'use strict';

const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  Tray,
} = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  SPECIAL_TABS,
  fetchPoeNinjaSnapshot,
  normalizeKey,
  computePriceSnapshotHash,
} = require('./poeNinja.cjs');
const { buildOverOneDivineSummary } = require('./summary.cjs');
const {
  checkForGitUpdate,
  applyGitUpdate,
  applyPortableExeUpdate,
  validateGitConfig,
  detectGitHubRepoFromLocalGitConfig,
} = require('./updater.cjs');

const APP_DIR = path.resolve(__dirname, '..');
const PKG_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version || '2.3.0';
  } catch {
    return '2.3.0';
  }
})();

const OCR_IDLE_TIMEOUT_MS = 60_000; // Free ~150 MB RAM when idle in background

function getDataPaths() {
  const dir = path.join(app.getPath('userData'), 'ExileLensCache');
  const iconsDir = path.join(dir, 'icons');
  const tessDir = path.join(dir, 'tessdata');
  fs.mkdirSync(iconsDir, { recursive: true });
  fs.mkdirSync(tessDir, { recursive: true });
  return {
    config: path.join(dir, 'config.json'),
    prices: path.join(dir, 'price-cache.json'),
    tabs: path.join(dir, 'tabs-cache.json'),
    iconsDir,
    tessDir,
  };
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error('[ExileLens] Cache write error:', err.message);
  }
}

function createEmptyTabs() {
  const out = {};
  for (const t of SPECIAL_TABS) {
    out[t.id] = {
      tabId: t.id,
      label: t.label,
      shortLabel: t.shortLabel,
      activeSubTab: 'Standard',
      subTabs: {},
      items: [],
      totalChaosValue: 0,
      totalDivineValue: 0,
      itemCount: 0,
      stackCount: 0,
      lastScannedAt: null,
    };
  }
  return out;
}

function rollUpTabTotals(tab, divineRateRaw = 1) {
  const divRate = Math.max(1, Number(divineRateRaw) || 1);
  const subEntries = Object.values(tab.subTabs || {}).filter(Boolean);
  if (subEntries.length === 0) {
    const items = Array.isArray(tab.items) ? tab.items : [];
    const totalChaos = Number(items.reduce((s, i) => s + (i.totalChaosValue || 0), 0).toFixed(2));
    tab.totalChaosValue = totalChaos;
    tab.totalDivineValue = Number((totalChaos / divRate).toFixed(2));
    tab.itemCount = items.length;
    tab.stackCount = items.reduce((s, i) => s + (i.quantity || 1), 0);
    return tab;
  }

  let totalChaos = 0;
  let itemCount = 0;
  let stackCount = 0;
  for (const sub of subEntries) {
    const items = Array.isArray(sub.items) ? sub.items : [];
    sub.totalChaosValue = Number(items.reduce((s, i) => s + (i.totalChaosValue || 0), 0).toFixed(2));
    sub.totalDivineValue = Number((sub.totalChaosValue / divRate).toFixed(2));
    sub.itemCount = items.length;
    sub.stackCount = items.reduce((s, i) => s + (i.quantity || 1), 0);
    totalChaos += sub.totalChaosValue;
    itemCount += sub.itemCount;
    stackCount += sub.stackCount;
  }
  tab.totalChaosValue = Number(totalChaos.toFixed(2));
  tab.totalDivineValue = Number((totalChaos / divRate).toFixed(2));
  tab.itemCount = itemCount;
  tab.stackCount = stackCount;

  const activeSub = tab.subTabs[tab.activeSubTab] || subEntries[0];
  tab.items = activeSub ? activeSub.items : [];
  return tab;
}

function resolveTargetDisplay(displayId) {
  const all = screen.getAllDisplays();
  if (displayId !== undefined && displayId !== null) {
    const found = all.find((d) => String(d.id) === String(displayId));
    if (found) return found;
  }
  return screen.getPrimaryDisplay();
}

let paths;
let config;
let priceCache;
let lastPriceHash = '';
let tabsCache;
let liveOverlayItems = [];
let activeTabId = 'currency';
let overlayEnabled = true;
let stashOpen = false;
let overlayCaptureMuted = false;
let isScanning = false;
let scanWatchdogTimer = null;
let isUpdating = false;
let lastScanStatus = 'Standby — Overlay erscheint automatisch, sobald dein PoE2 Stash geöffnet ist.';
let lastError = null;

// Lazy OCR worker with automatic idle memory release
let ocrWorker = null;
let ocrWorkerPromise = null;
let ocrIdleTimer = null;

let updateState = {
  version: PKG_VERSION,
  mode: app.isPackaged ? 'portable-exe' : 'git',
  status: 'idle',
  message: 'Auto-Updater bereit — prüft beim Start automatisch auf neue Versionen.',
  hasUpdate: false,
  remoteSha: null,
  assetDownloadUrl: null,
  commitMessage: null,
  checkedAt: null,
};

let overlayWin = null;
let scannerWin = null;
let summaryWin = null;
let roiWin = null;
let roiTargetDisplayId = null;
let controlWin = null;
let tray = null;

function buildStatePayload() {
  const divineRate = priceCache?.divineToChaos || 1;
  const targetDisplay = resolveTargetDisplay(config?.roi?.displayId);
  return {
    appVersion: PKG_VERSION,
    config,
    displayBounds: {
      id: targetDisplay.id,
      ...targetDisplay.bounds,
      scaleFactor: targetDisplay.scaleFactor || 1,
    },
    priceCache,
    tabsCache,
    liveOverlayItems,
    summary: buildOverOneDivineSummary(tabsCache, divineRate),
    activeTabId,
    overlayVisible: overlayEnabled,
    overlayCaptureMuted,
    roiSelectorOpen: Boolean(roiWin && !roiWin.isDestroyed()),
    stashOpen,
    isScanning,
    lastScanStatus,
    lastError,
    updateState,
    specialTabs: SPECIAL_TABS,
  };
}

function broadcastState({ includeOverlay = true, includeScanner = true } = {}) {
  const payload = buildStatePayload();
  const targets = [summaryWin, controlWin];
  if (includeOverlay) targets.push(overlayWin);
  if (includeScanner) targets.push(scannerWin);
  for (const win of targets) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('exilelens:state', payload);
    }
  }
}

function syncOverlayWindowBounds() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const disp = resolveTargetDisplay(config?.roi?.displayId);
  // Explicit setBounds after creation fixes Windows DPI/taskbar offset drift on transparent frameless windows
  overlayWin.setBounds(disp.bounds, false);
}

function syncOverlayWindowVisibility() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const shouldShow = Boolean(overlayEnabled && stashOpen && !roiWin);
  if (shouldShow) {
    if (!overlayWin.isVisible()) {
      syncOverlayWindowBounds();
      overlayWin.showInactive();
    }
  } else if (overlayWin.isVisible()) {
    overlayWin.hide();
  }
}

function remapItemWithPrices(item, prices, divRate) {
  const entry = prices[normalizeKey(item.name)];
  const unitChaos = entry ? entry.chaosValue : item.unitChaosValue || 0;
  const totalChaos = Number((unitChaos * (item.quantity || 1)).toFixed(2));
  const unitDivine = Number((unitChaos / divRate).toFixed(4));
  const totalDivine = Number((totalChaos / divRate).toFixed(4));
  return {
    ...item,
    unitChaosValue: unitChaos,
    totalChaosValue: totalChaos,
    unitDivineValue: unitDivine,
    totalDivineValue: totalDivine,
    iconUrl: entry?.iconUrl || item.iconUrl,
  };
}

function recalculateTabsFromPrices() {
  const prices = priceCache?.prices || {};
  const divRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
  for (const tab of Object.values(tabsCache)) {
    if (tab.subTabs && Object.keys(tab.subTabs).length > 0) {
      for (const sub of Object.values(tab.subTabs)) {
        if (!sub) continue;
        sub.items = (sub.items || []).map((i) => remapItemWithPrices(i, prices, divRate));
      }
    } else if (Array.isArray(tab.items)) {
      tab.items = tab.items.map((i) => remapItemWithPrices(i, prices, divRate));
    }
    rollUpTabTotals(tab, divRate);
  }
  liveOverlayItems = liveOverlayItems.map((i) => remapItemWithPrices(i, prices, divRate));
  writeJsonSafe(paths.tabs, tabsCache);
}

async function refreshPricesFromPoeNinja() {
  try {
    const snap = await fetchPoeNinjaSnapshot(config.leagueOverride || null, {
      extraCategories: config.extraCategories || [],
    });
    const nextHash = computePriceSnapshotHash(snap);
    const pricesChanged = nextHash !== lastPriceHash;
    priceCache = snap;
    lastError = null;

    if (pricesChanged) {
      lastPriceHash = nextHash;
      writeJsonSafe(paths.prices, priceCache);
      recalculateTabsFromPrices();
      broadcastState({ includeOverlay: true, includeScanner: true });
    } else {
      broadcastState({ includeOverlay: false, includeScanner: true });
    }
  } catch (err) {
    console.warn('[ExileLens] poe.ninja offline fallback:', err.message);
    priceCache = {
      ...priceCache,
      offlineFallback: true,
      errorMessage: 'Offline-Cache aktiv: poe.ninja aktuell nicht erreichbar.',
    };
    broadcastState({ includeOverlay: false, includeScanner: false });
  }
}

async function runGitUpdateCheck({ autoInstallIfEnabled = false } = {}) {
  if (isUpdating) return updateState;
  const repo = config?.updater?.repo || '';
  const branch = config?.updater?.branch || 'main';
  if (!repo) {
    updateState = {
      ...updateState,
      status: 'idle',
      hasUpdate: false,
      message: 'Noch kein GitHub-Repository hinterlegt (Format: benutzername/repo).',
    };
    broadcastState({ includeOverlay: false, includeScanner: false });
    return updateState;
  }

  updateState = {
    ...updateState,
    status: 'checking',
    message: app.isPackaged
      ? `Prüfe GitHub Releases (${repo}) auf neue Portable-Version...`
      : `Prüfe GitHub (${repo}@${branch}) auf neue Versionen...`,
  };
  broadcastState({ includeOverlay: false, includeScanner: false });

  const res = await checkForGitUpdate({
    repo,
    branch,
    currentSha: config.updater.installedSha || null,
    currentVersion: PKG_VERSION,
    appDir: APP_DIR,
    isPackaged: app.isPackaged,
  });

  if (!res.ok) {
    updateState = {
      ...updateState,
      status: 'error',
      hasUpdate: false,
      message: `Update-Prüfung fehlgeschlagen: ${res.error}`,
      checkedAt: res.checkedAt,
    };
    broadcastState({ includeOverlay: false, includeScanner: false });
    return updateState;
  }

  if (res.privateRepo) {
    updateState = {
      ...updateState,
      mode: res.mode || updateState.mode,
      status: 'private-wait',
      hasUpdate: false,
      assetDownloadUrl: null,
      checkedAt: res.checkedAt,
      message: `${repo} noch privat — Auto-Updater startet automatisch, sobald das Repo auf Public steht.`,
    };
    broadcastState({ includeOverlay: false, includeScanner: false });
    return updateState;
  }

  if (!res.hasUpdate) {
    updateState = {
      ...updateState,
      mode: res.mode || updateState.mode,
      status: 'up-to-date',
      hasUpdate: false,
      remoteSha: res.remoteSha || null,
      assetDownloadUrl: null,
      commitMessage: res.commitMessage || null,
      checkedAt: res.checkedAt,
      message: `Aktuell (${res.shortRemoteSha || 'v' + PKG_VERSION}) · ${res.commitMessage || 'Keine neuere Version'}`,
    };
    broadcastState({ includeOverlay: false, includeScanner: false });
    return updateState;
  }

  updateState = {
    ...updateState,
    mode: res.mode || updateState.mode,
    status: 'available',
    hasUpdate: true,
    remoteSha: res.remoteSha || null,
    assetDownloadUrl: res.assetDownloadUrl || null,
    commitMessage: res.commitMessage || null,
    checkedAt: res.checkedAt,
    message: `Neues Update verfügbar (${res.shortRemoteSha}): ${res.commitMessage || 'Neue Version'}`,
  };
  broadcastState({ includeOverlay: false, includeScanner: false });

  if (autoInstallIfEnabled && config.updater.autoUpdateOnPush !== false) {
    return runGitUpdateInstall();
  }
  return updateState;
}

async function runGitUpdateInstall() {
  if (isUpdating) return updateState;
  const repo = config?.updater?.repo || '';
  const branch = config?.updater?.branch || 'main';
  if (!repo) return updateState;

  isUpdating = true;
  updateState = {
    ...updateState,
    status: 'updating',
    message:
      app.isPackaged && updateState.assetDownloadUrl
        ? `Lade neue Portable .exe von ${repo} herunter & installiere...`
        : `Lade & installiere Update von ${repo}@${branch}...`,
  };
  broadcastState({ includeOverlay: false, includeScanner: false });

  try {
    if (app.isPackaged) {
      if (!updateState.assetDownloadUrl) {
        throw new Error('Kein .exe-Release-Asset in GitHub Releases gefunden.');
      }
      await applyPortableExeUpdate({
        downloadUrl: updateState.assetDownloadUrl,
        targetExePath: process.env.PORTABLE_EXECUTABLE_FILE || '',
        currentPid: process.pid,
      });

      updateState = {
        ...updateState,
        status: 'up-to-date',
        hasUpdate: false,
        message: 'Neue Portable .exe geladen — aktualisiere & starte ExileLens neu...',
      };
      broadcastState({ includeOverlay: false, includeScanner: false });

      setTimeout(() => {
        app.isQuitting = true;
        app.exit(0);
      }, 800);
      return updateState;
    }

    const applied = await applyGitUpdate({
      repo,
      branch,
      remoteSha: updateState.remoteSha,
      appDir: APP_DIR,
    });

    config.updater.installedSha = applied.newSha || updateState.remoteSha;
    writeJsonSafe(paths.config, config);

    updateState = {
      ...updateState,
      status: 'up-to-date',
      hasUpdate: false,
      message: `Update (${String(applied.newSha || '').slice(0, 7)}) installiert — starte ExileLens neu...`,
    };
    broadcastState({ includeOverlay: false, includeScanner: false });

    setTimeout(() => {
      app.relaunch();
      app.isQuitting = true;
      app.exit(0);
    }, 900);
    return updateState;
  } catch (err) {
    updateState = {
      ...updateState,
      status: 'error',
      message: `Update fehlgeschlagen: ${err.message}`,
    };
    broadcastState({ includeOverlay: false, includeScanner: false });
    return updateState;
  } finally {
    isUpdating = false;
  }
}

function registerSummaryHotkey(accelerator) {
  globalShortcut.unregisterAll();
  const target = accelerator || 'F9';
  try {
    const ok = globalShortcut.register(target, () => {
      toggleSummaryWindow();
    });
    if (ok) {
      config.hotkey = target;
      writeJsonSafe(paths.config, config);
    }
    return ok;
  } catch {
    return false;
  }
}

function scheduleOcrIdleCleanup() {
  if (ocrIdleTimer) clearTimeout(ocrIdleTimer);
  ocrIdleTimer = setTimeout(async () => {
    ocrIdleTimer = null;
    if (isScanning || !ocrWorker) return;
    const workerToClose = ocrWorker;
    ocrWorker = null;
    ocrWorkerPromise = null;
    try {
      await workerToClose.terminate();
    } catch {
      // ignore
    }
  }, OCR_IDLE_TIMEOUT_MS);
}

async function ensureOcrWorker() {
  scheduleOcrIdleCleanup();
  if (ocrWorker) return ocrWorker;
  if (ocrWorkerPromise) return ocrWorkerPromise;
  ocrWorkerPromise = (async () => {
    try {
      const { createWorker } = require('tesseract.js');
      const worker = await createWorker('eng', 1, {
        cachePath: paths.tessDir,
        logger: () => {},
      });
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789',
        tessedit_pageseg_mode: '7',
      });
      ocrWorker = worker;
      scheduleOcrIdleCleanup();
      return worker;
    } catch (err) {
      ocrWorkerPromise = null;
      throw err;
    }
  })();
  return ocrWorkerPromise;
}

function beginScanWatchdog() {
  if (scanWatchdogTimer) clearTimeout(scanWatchdogTimer);
  scanWatchdogTimer = setTimeout(() => {
    if (isScanning) {
      isScanning = false;
      overlayCaptureMuted = false;
      lastError = 'Scan-Zeitüberschreitung (45 s) — bitte erneut versuchen.';
      lastScanStatus = lastError;
      broadcastState({ includeOverlay: true, includeScanner: false });
    }
  }, 45000);
}

function clearScanWatchdog() {
  if (scanWatchdogTimer) {
    clearTimeout(scanWatchdogTimer);
    scanWatchdogTimer = null;
  }
}

function triggerManualLiveScan({ forceShowOverlay = true } = {}) {
  if (isScanning || !scannerWin || scannerWin.isDestroyed()) return false;
  if (forceShowOverlay) {
    stashOpen = true;
    syncOverlayWindowVisibility();
  }
  isScanning = true;
  beginScanWatchdog();
  lastError = null;
  lastScanStatus = 'Erfasse PoE2-Bereich & erkenne Items lokal...';
  broadcastState({ includeOverlay: false, includeScanner: false });

  scannerWin.webContents.send('exilelens:run-local-scan', {
    fromLiveStream: true,
    forceShowOverlay,
    roi: config.roi,
  });
  return true;
}

function createOverlayWindow() {
  const disp = resolveTargetDisplay(config?.roi?.displayId);
  const { x, y, width, height } = disp.bounds;

  overlayWin = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // CRITICAL: Pure WS_EX_TRANSPARENT click-through (NO { forward: true }!)
  // Passing { forward: true } forces Windows to forward every mouse move through Electron -> causes mouse lag!
  overlayWin.setIgnoreMouseEvents(true);
  // CRITICAL: Do NOT call setContentProtection(true) so Windows Snipping Tool & screenshots always capture the overlay cleanly!
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.setBounds(disp.bounds, false);
  overlayWin.loadFile(path.join(__dirname, 'overlay.html'));
  overlayWin.webContents.on('did-finish-load', () => {
    syncOverlayWindowBounds();
    broadcastState({ includeOverlay: true, includeScanner: false });
  });
}

function createScannerWindow() {
  scannerWin = new BrowserWindow({
    width: 320,
    height: 240,
    show: false,
    frame: false,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  scannerWin.loadFile(path.join(__dirname, 'scanner.html'));
  scannerWin.webContents.on('did-finish-load', () => {
    broadcastState({ includeOverlay: false, includeScanner: true });
  });
}

function createSummaryWindow() {
  const pos = config.summaryPosition || { x: 960, y: 120 };
  summaryWin = new BrowserWindow({
    x: pos.x,
    y: pos.y,
    width: 470,
    height: 620,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  summaryWin.setAlwaysOnTop(true, 'screen-saver');
  summaryWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  summaryWin.loadFile(path.join(__dirname, 'summary.html'));

  summaryWin.on('moved', () => {
    if (!summaryWin || summaryWin.isDestroyed()) return;
    const [sx, sy] = summaryWin.getPosition();
    config.summaryPosition = { x: sx, y: sy };
    writeJsonSafe(paths.config, config);
  });

  summaryWin.webContents.on('did-finish-load', () =>
    broadcastState({ includeOverlay: false, includeScanner: false })
  );
}

function toggleSummaryWindow() {
  if (!summaryWin || summaryWin.isDestroyed()) createSummaryWindow();
  if (summaryWin.isVisible()) {
    summaryWin.hide();
  } else {
    summaryWin.show();
    summaryWin.focus();
    broadcastState({ includeOverlay: false, includeScanner: false });
  }
}

function openRoiSelectorWindow() {
  if (roiWin && !roiWin.isDestroyed()) {
    roiWin.focus();
    return;
  }
  const disp = resolveTargetDisplay(config?.roi?.displayId);
  roiTargetDisplayId = disp.id;
  const { x, y, width, height } = disp.bounds;

  // Hide overlay while drawing new ROI so user sees the clean PoE2 stash frame
  if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) {
    overlayWin.hide();
  }

  roiWin = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  roiWin.setAlwaysOnTop(true, 'screen-saver');
  roiWin.setBounds(disp.bounds, false);
  roiWin.loadFile(path.join(__dirname, 'roi-selector.html'));
  broadcastState({ includeOverlay: false, includeScanner: true });

  roiWin.on('closed', () => {
    roiWin = null;
    syncOverlayWindowVisibility();
    broadcastState({ includeOverlay: true, includeScanner: true });
  });
}

function createControlWindow() {
  if (controlWin && !controlWin.isDestroyed()) {
    controlWin.show();
    controlWin.focus();
    return;
  }
  controlWin = new BrowserWindow({
    width: 1160,
    height: 840,
    minWidth: 940,
    minHeight: 660,
    title: 'ExileLens — PoE2 Desktop Overlay',
    backgroundColor: '#090A0D',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  controlWin.setMenuBarVisibility(false);
  controlWin.loadFile(path.join(__dirname, 'control.html'));
  controlWin.webContents.on('did-finish-load', () =>
    broadcastState({ includeOverlay: false, includeScanner: false })
  );
  controlWin.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      controlWin.hide();
    }
  });
}

function createSystemTray() {
  const svgIcon =
    'data:image/svg+xml;base64,' +
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#0D0F14"/><polygon points="16,4 28,16 16,28 4,16" fill="none" stroke="#C89B3C" stroke-width="2.2"/><circle cx="16" cy="16" r="3.5" fill="#E5C07B"/></svg>'
    ).toString('base64');
  tray = new Tray(nativeImage.createFromDataURL(svgIcon));
  tray.setToolTip('ExileLens — PoE2 Desktop Overlay');

  const buildMenu = () =>
    Menu.buildFromTemplate([
      { label: 'Steuerung öffnen', click: () => createControlWindow() },
      { label: `Summary ≥ 1 div (${config.hotkey})`, click: () => toggleSummaryWindow() },
      { label: 'Erfassungsbereich (ROI) wählen', click: () => openRoiSelectorWindow() },
      { label: 'Bereich jetzt scannen', click: () => triggerManualLiveScan({ forceShowOverlay: true }) },
      { type: 'separator' },
      {
        label: overlayEnabled ? 'Overlay pausieren' : 'Overlay aktivieren',
        click: () => {
          overlayEnabled = !overlayEnabled;
          syncOverlayWindowVisibility();
          broadcastState({ includeOverlay: true, includeScanner: true });
          tray.setContextMenu(buildMenu());
        },
      },
      { label: 'poe.ninja Preise jetzt aktualisieren', click: () => refreshPricesFromPoeNinja() },
      { label: 'Git-Updates prüfen', click: () => runGitUpdateCheck({ autoInstallIfEnabled: true }) },
      { type: 'separator' },
      {
        label: 'Beenden',
        click: () => {
          app.isQuitting = true;
          app.quit();
        },
      },
    ]);

  tray.setContextMenu(buildMenu());
  tray.on('double-click', () => createControlWindow());
}

app.whenReady().then(async () => {
  paths = getDataPaths();
  const primary = screen.getPrimaryDisplay();
  const display = primary.bounds;

  const defaultUpdater = readJsonSafe(path.join(APP_DIR, 'config.default.json'), {});
  const savedConfig = readJsonSafe(paths.config, {});
  const autoDetectedRepo = detectGitHubRepoFromLocalGitConfig(APP_DIR);
  const resolvedDefaultRepo = defaultUpdater?.updater?.repo || autoDetectedRepo || '';

  const defaultRoi = {
    x: Math.round(display.width * 0.02),
    y: Math.round(display.height * 0.12),
    width: Math.round(display.width * 0.34),
    height: Math.round(display.height * 0.68),
    nx: 0.02,
    ny: 0.12,
    nw: 0.34,
    nh: 0.68,
    displayId: primary.id,
    displayWidth: display.width,
    displayHeight: display.height,
  };

  config = {
    roi: defaultRoi,
    hotkey: 'F9',
    summaryPosition: { x: Math.max(40, display.width - 510), y: 90 },
    autoScanOnChange: true,
    leagueOverride: null,
    extraCategories: [],
    ...savedConfig,
    roi: {
      ...defaultRoi,
      ...(savedConfig?.roi || {}),
    },
    updater: {
      repo: savedConfig?.updater?.repo || resolvedDefaultRepo,
      branch: savedConfig?.updater?.branch || defaultUpdater?.updater?.branch || 'main',
      autoUpdateOnPush:
        savedConfig?.updater?.autoUpdateOnPush !== undefined
          ? Boolean(savedConfig.updater.autoUpdateOnPush)
          : defaultUpdater?.updater?.autoUpdateOnPush !== false,
      installedSha: savedConfig?.updater?.installedSha || null,
    },
  };

  // Backfill normalized fractions for older saved configs
  if (
    !Number.isFinite(config.roi.nx) ||
    !Number.isFinite(config.roi.nw) ||
    config.roi.nw <= 0.02
  ) {
    const disp = resolveTargetDisplay(config.roi.displayId);
    config.roi.nx = config.roi.x / Math.max(1, disp.bounds.width);
    config.roi.ny = config.roi.y / Math.max(1, disp.bounds.height);
    config.roi.nw = config.roi.width / Math.max(1, disp.bounds.width);
    config.roi.nh = config.roi.height / Math.max(1, disp.bounds.height);
    config.roi.displayId = disp.id;
    config.roi.displayWidth = disp.bounds.width;
    config.roi.displayHeight = disp.bounds.height;
  }

  priceCache = readJsonSafe(paths.prices, {
    league: 'Lädt...',
    leagues: [],
    divineToChaos: 1,
    activeCategories: [],
    prices: {},
    fetchedAt: null,
    offlineFallback: false,
  });
  lastPriceHash = computePriceSnapshotHash(priceCache);

  const savedTabs = readJsonSafe(paths.tabs, {});
  const empty = createEmptyTabs();
  const initialDivRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
  tabsCache = {};
  for (const t of SPECIAL_TABS) {
    tabsCache[t.id] = rollUpTabTotals({ ...empty[t.id], ...(savedTabs[t.id] || {}) }, initialDivRate);
  }

  createOverlayWindow();
  createScannerWindow();
  createSummaryWindow();
  createControlWindow();
  createSystemTray();
  registerSummaryHotkey(config.hotkey);

  screen.on('display-metrics-changed', () => {
    syncOverlayWindowBounds();
    broadcastState({ includeOverlay: true, includeScanner: true });
  });

  // Automatic update check & installation IMMEDIATELY on startup
  runGitUpdateCheck({ autoInstallIfEnabled: true }).catch(() => {});
  setInterval(() => runGitUpdateCheck({ autoInstallIfEnabled: true }), 30 * 60 * 1000);

  await refreshPricesFromPoeNinja();
  setInterval(refreshPricesFromPoeNinja, 60 * 60 * 1000);
});

app.on('will-quit', async () => {
  globalShortcut.unregisterAll();
  if (ocrIdleTimer) clearTimeout(ocrIdleTimer);
  if (ocrWorker) {
    try {
      await ocrWorker.terminate();
    } catch {
      // ignore
    }
  }
});

// IPC Handlers
ipcMain.handle('exilelens:get-state', () => buildStatePayload());

ipcMain.handle('exilelens:get-screen-source-id', async (_evt, displayId) => {
  try {
    // Called ONCE when scanner initializes or display changes (NEVER polled on a timer!)
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1, height: 1 },
    });
    if (!sources || sources.length === 0) return null;
    if (displayId !== undefined && displayId !== null) {
      const matched = sources.find((s) => String(s.display_id) === String(displayId));
      if (matched) return matched.id;
    }
    return sources[0].id;
  } catch {
    return null;
  }
});

ipcMain.handle('exilelens:report-stash-visibility', (_evt, isOpen) => {
  const next = Boolean(isOpen);
  if (stashOpen !== next) {
    stashOpen = next;
    if (!next) {
      overlayCaptureMuted = false;
    }
    syncOverlayWindowVisibility();
    broadcastState({ includeOverlay: true, includeScanner: false });
  }
  return stashOpen;
});

ipcMain.handle('exilelens:set-overlay-capture-mute', (_evt, muted) => {
  const next = Boolean(muted);
  if (overlayCaptureMuted !== next) {
    overlayCaptureMuted = next;
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.webContents.send('exilelens:state', buildStatePayload());
    }
  }
  return overlayCaptureMuted;
});

ipcMain.handle('exilelens:open-roi-selector', () => {
  openRoiSelectorWindow();
  return true;
});

ipcMain.handle('exilelens:save-roi', (_evt, rect) => {
  if (rect && rect.width >= 60 && rect.height >= 60) {
    const disp = resolveTargetDisplay(roiTargetDisplayId ?? config?.roi?.displayId);
    const vw = Math.max(1, Number(rect.viewportWidth) || disp.bounds.width);
    const vh = Math.max(1, Number(rect.viewportHeight) || disp.bounds.height);
    const nx = Number.isFinite(rect.nx) ? rect.nx : rect.x / vw;
    const ny = Number.isFinite(rect.ny) ? rect.ny : rect.y / vh;
    const nw = Number.isFinite(rect.nw) ? rect.nw : rect.width / vw;
    const nh = Number.isFinite(rect.nh) ? rect.nh : rect.height / vh;

    config.roi = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      nx: Math.max(0, Math.min(0.98, nx)),
      ny: Math.max(0, Math.min(0.98, ny)),
      nw: Math.max(0.02, Math.min(1, nw)),
      nh: Math.max(0.02, Math.min(1, nh)),
      displayId: disp.id,
      displayWidth: disp.bounds.width,
      displayHeight: disp.bounds.height,
    };
    liveOverlayItems = [];
    writeJsonSafe(paths.config, config);
    syncOverlayWindowBounds();
    if (scannerWin && !scannerWin.isDestroyed()) {
      scannerWin.webContents.send('exilelens:reset-watcher');
    }
    broadcastState({ includeOverlay: true, includeScanner: true });
  }
  if (roiWin && !roiWin.isDestroyed()) roiWin.close();
  return config.roi;
});

ipcMain.handle('exilelens:cancel-roi', () => {
  if (roiWin && !roiWin.isDestroyed()) roiWin.close();
  return true;
});

ipcMain.handle('exilelens:set-hotkey', (_evt, accelerator) => {
  const ok = registerSummaryHotkey(accelerator);
  broadcastState({ includeOverlay: false, includeScanner: false });
  return { ok, hotkey: config.hotkey };
});

ipcMain.handle('exilelens:toggle-summary', () => {
  toggleSummaryWindow();
  return true;
});

ipcMain.handle('exilelens:close-summary', () => {
  if (summaryWin && !summaryWin.isDestroyed()) summaryWin.hide();
  return true;
});

ipcMain.handle('exilelens:select-tab', (_evt, tabId, subTabKey) => {
  if (tabsCache[tabId]) {
    activeTabId = tabId;
    if (subTabKey && tabsCache[tabId].subTabs && tabsCache[tabId].subTabs[subTabKey]) {
      tabsCache[tabId].activeSubTab = subTabKey;
      rollUpTabTotals(tabsCache[tabId], priceCache?.divineToChaos || 1);
    }
    // Selecting a tab in the Control Panel inspects saved values without overwriting live game overlay
    broadcastState({ includeOverlay: false, includeScanner: false });
  }
  return activeTabId;
});

ipcMain.handle('exilelens:toggle-autoscan', (_evt, enabled) => {
  config.autoScanOnChange = Boolean(enabled);
  writeJsonSafe(paths.config, config);
  broadcastState({ includeOverlay: false, includeScanner: true });
  return config.autoScanOnChange;
});

ipcMain.handle('exilelens:refresh-prices', async () => {
  await refreshPricesFromPoeNinja();
  return true;
});

ipcMain.handle('exilelens:trigger-scan', () => triggerManualLiveScan({ forceShowOverlay: true }));

ipcMain.handle('exilelens:scan-screenshot-file', async () => {
  if (isScanning || !scannerWin || scannerWin.isDestroyed()) return false;
  const pick = await dialog.showOpenDialog(controlWin || undefined, {
    title: 'PoE2 Stash-Screenshot zum Scannen wählen',
    properties: ['openFile'],
    filters: [{ name: 'Bilder', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  });
  if (pick.canceled || !pick.filePaths[0]) return false;

  const filePath = pick.filePaths[0];
  const ext = path.extname(filePath).toLowerCase();
  const mime =
    ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
  const buf = fs.readFileSync(filePath);
  const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;

  isScanning = true;
  beginScanWatchdog();
  lastError = null;
  lastScanStatus = `Scanne Screenshot lokal (${path.basename(filePath)})...`;
  broadcastState({ includeOverlay: false, includeScanner: false });

  scannerWin.webContents.send('exilelens:run-local-scan', {
    fromLiveStream: false,
    forceShowOverlay: false,
    dataUrl,
    roi: config.roi,
  });
  return true;
});

/**
 * Resilient disk-cached official PoE2 icon fetcher with timeout + 2x retry.
 * Strictly allowlisted to assets.poe.ninja/poe2/items/ and web.poecdn.com/gen/image/.
 */
ipcMain.handle('exilelens:fetch-icon-dataurl', async (_evt, rawUrl) => {
  try {
    const parsed = new URL(String(rawUrl || ''));
    const isPoeNinja =
      parsed.protocol === 'https:' &&
      parsed.hostname === 'assets.poe.ninja' &&
      parsed.pathname.startsWith('/poe2/items/');
    const isPoeCdn =
      parsed.protocol === 'https:' &&
      parsed.hostname === 'web.poecdn.com' &&
      parsed.pathname.startsWith('/gen/image/');

    if (!isPoeNinja && !isPoeCdn) return null;

    const safeUrl = parsed.toString();
    const ext = isPoeCdn ? 'png' : 'webp';
    const mime = isPoeCdn ? 'image/png' : 'image/webp';
    const hash = crypto.createHash('sha1').update(safeUrl).digest('hex');
    const localFile = path.join(paths.iconsDir, `${hash}.${ext}`);

    if (fs.existsSync(localFile)) {
      const cached = fs.readFileSync(localFile);
      if (cached.length > 64) {
        return `data:${mime};base64,${cached.toString('base64')}`;
      }
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        const res = await fetch(safeUrl, {
          headers: { 'User-Agent': 'ExileLens-PoE2-Desktop/2.3 (+https://poe.ninja/poe2)' },
          signal: controller.signal,
        });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 64) {
            fs.writeFileSync(localFile, buf);
            return `data:${mime};base64,${buf.toString('base64')}`;
          }
        }
        if (res.status === 404) return null;
      } catch {
        // Retry with short backoff
      } finally {
        clearTimeout(timer);
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
    }
    return null;
  } catch {
    return null;
  }
});

ipcMain.handle('exilelens:ocr-digits-batch', async (_evt, crops) => {
  if (!Array.isArray(crops) || crops.length === 0) return [];
  try {
    const worker = await ensureOcrWorker();
    const out = [];
    for (const crop of crops.slice(0, 576)) {
      if (!crop || typeof crop.dataUrl !== 'string') continue;
      try {
        const res = await worker.recognize(crop.dataUrl);
        const digits = String(res?.data?.text || '').replace(/[^0-9]/g, '');
        const parsed = Number.parseInt(digits, 10);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 999999) {
          out.push({ index: crop.index, quantity: parsed });
        }
      } catch {
        // default quantity stays 1
      }
    }
    scheduleOcrIdleCleanup();
    return out;
  } catch (err) {
    console.warn('[ExileLens] Local Tesseract OCR unavailable:', err.message);
    return [];
  }
});

ipcMain.handle('exilelens:commit-local-scan', (_evt, result) => {
  isScanning = false;
  overlayCaptureMuted = false;
  clearScanWatchdog();

  if (!result || !result.ok) {
    lastError = result?.error || 'Lokale Erkennung fehlgeschlagen.';
    lastScanStatus = lastError;
    broadcastState({ includeOverlay: true, includeScanner: false });
    return false;
  }

  const items = Array.isArray(result.items) ? result.items : [];
  if (items.length === 0) {
    // Clear live overlay so stale tags from the previous tab never float over an empty tab,
    // while keeping ALL saved tab totals in tabsCache intact!
    liveOverlayItems = [];
    lastError = null;
    lastScanStatus =
      result.message ||
      'Aktueller Tab ist leer — Overlay bereinigt, gespeicherte Tab-Werte bleiben erhalten.';
    broadcastState({ includeOverlay: true, includeScanner: false });
    return true;
  }

  const tabId =
    result.detectedTabId && tabsCache[result.detectedTabId] ? result.detectedTabId : activeTabId;
  const subTabKey = String(result.detectedSubTab || 'Standard').slice(0, 48);
  const nowIso = new Date().toISOString();
  const divRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);

  const tab = tabsCache[tabId];
  if (!tab.subTabs || typeof tab.subTabs !== 'object') tab.subTabs = {};
  tab.subTabs[subTabKey] = {
    subTabKey,
    items,
    lastScannedAt: nowIso,
    isQuadTab: Boolean(result.isQuadTab),
  };
  tab.activeSubTab = subTabKey;
  tab.lastScannedAt = nowIso;
  rollUpTabTotals(tab, divRate);

  activeTabId = tabId;
  liveOverlayItems = items;
  if (result.forceShowOverlay) {
    stashOpen = true;
    syncOverlayWindowVisibility();
  }
  writeJsonSafe(paths.tabs, tabsCache);

  const sec = ((result.durationMs || 0) / 1000).toFixed(1).replace('.', ',');
  const subDivTotal = (tab.subTabs[subTabKey].totalChaosValue || 0) / divRate;
  const subSuffix = subTabKey !== 'Standard' ? ` · ${subTabKey}` : '';
  lastError = null;
  lastScanStatus = `${tab.label}${subSuffix}: ${items.length} Items (${subDivTotal.toFixed(2).replace('.', ',')} div) in ${sec} s · gespeichert`;
  broadcastState({ includeOverlay: true, includeScanner: false });
  return true;
});

ipcMain.handle('exilelens:report-scan-status', (_evt, status) => {
  if (typeof status === 'string') {
    lastScanStatus = status;
    broadcastState({ includeOverlay: false, includeScanner: false });
  }
  return true;
});

ipcMain.handle('exilelens:clear-tab', (_evt, tabId, subTabKey) => {
  if (!tabsCache[tabId]) return false;
  const divRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
  if (subTabKey && tabsCache[tabId].subTabs && tabsCache[tabId].subTabs[subTabKey]) {
    delete tabsCache[tabId].subTabs[subTabKey];
    const remainingKeys = Object.keys(tabsCache[tabId].subTabs);
    tabsCache[tabId].activeSubTab = remainingKeys[0] || 'Standard';
    rollUpTabTotals(tabsCache[tabId], divRate);
  } else {
    tabsCache[tabId].subTabs = {};
    tabsCache[tabId].items = [];
    tabsCache[tabId].activeSubTab = 'Standard';
    tabsCache[tabId].lastScannedAt = null;
    rollUpTabTotals(tabsCache[tabId], divRate);
  }
  if (activeTabId === tabId) liveOverlayItems = [];
  writeJsonSafe(paths.tabs, tabsCache);
  broadcastState({ includeOverlay: true, includeScanner: false });
  return true;
});

// Git Auto-Updater IPC Handlers
ipcMain.handle('exilelens:save-updater-config', async (_evt, payload) => {
  const repoRaw = String(payload?.repo || '').trim();
  const branchRaw = String(payload?.branch || 'main').trim() || 'main';
  const autoUpdateOnPush = Boolean(payload?.autoUpdateOnPush);

  if (!repoRaw) {
    config.updater = {
      ...config.updater,
      repo: '',
      branch: 'main',
      autoUpdateOnPush,
    };
    writeJsonSafe(paths.config, config);
    broadcastState({ includeOverlay: false, includeScanner: false });
    return { ok: true };
  }

  const valid = validateGitConfig(repoRaw, branchRaw);
  if (!valid.ok) {
    updateState = { ...updateState, status: 'error', message: valid.error };
    broadcastState({ includeOverlay: false, includeScanner: false });
    return { ok: false, error: valid.error };
  }

  config.updater = {
    ...config.updater,
    repo: valid.repo,
    branch: valid.branch,
    autoUpdateOnPush,
  };
  writeJsonSafe(paths.config, config);
  broadcastState({ includeOverlay: false, includeScanner: false });
  await runGitUpdateCheck({ autoInstallIfEnabled: autoUpdateOnPush });
  return { ok: true };
});

ipcMain.handle('exilelens:check-git-update', () =>
  runGitUpdateCheck({ autoInstallIfEnabled: Boolean(config?.updater?.autoUpdateOnPush) })
);
ipcMain.handle('exilelens:install-git-update', () => runGitUpdateInstall());
