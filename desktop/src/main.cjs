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
const { SPECIAL_TABS, fetchPoeNinjaSnapshot, normalizeKey } = require('./poeNinja.cjs');
const { buildOverOneDivineSummary } = require('./summary.cjs');
const {
  checkForGitUpdate,
  applyGitUpdate,
  applyPortableExeUpdate,
  validateGitConfig,
} = require('./updater.cjs');

const APP_DIR = path.resolve(__dirname, '..');
const PKG_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version || '2.1.0';
  } catch {
    return '2.1.0';
  }
})();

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

/**
 * Computes rolled-up totals across all Sub-Tabs inside a Special/Stash Tab.
 */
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

  // Keep active sub-tab's items on tab.items so the transparent overlay renders the currently opened sub-tab
  const activeSub = tab.subTabs[tab.activeSubTab] || subEntries[0];
  tab.items = activeSub ? activeSub.items : [];
  return tab;
}

let paths;
let config;
let priceCache;
let tabsCache;
let activeTabId = 'currency';
let overlayVisible = true;
let isScanning = false;
let scanWatchdogTimer = null;
let isUpdating = false;
let lastScanStatus = 'Bereit — wähle deinen PoE2 Stash-Bereich (ROI) oder starte einen Scan.';
let lastError = null;
let prevRoiSignature = null;
let ocrWorker = null;
let ocrWorkerPromise = null;
let updateState = {
  version: PKG_VERSION,
  mode: app.isPackaged ? 'portable-exe' : 'git',
  status: 'idle', // idle | checking | available | up-to-date | updating | error
  message: 'Auto-Updater bereit — prüft beim Start automatisch auf neue Versionen.',
  hasUpdate: false,
  remoteSha: null,
  assetDownloadUrl: null,
  commitMessage: null,
  checkedAt: null,
};

let overlayWin = null;
let summaryWin = null;
let roiWin = null;
let controlWin = null;
let tray = null;

function buildStatePayload() {
  const divineRate = priceCache?.divineToChaos || 1;
  return {
    appVersion: PKG_VERSION,
    config,
    priceCache,
    tabsCache,
    summary: buildOverOneDivineSummary(tabsCache, divineRate),
    activeTabId,
    overlayVisible,
    isScanning,
    lastScanStatus,
    lastError,
    updateState,
    specialTabs: SPECIAL_TABS,
  };
}

function broadcastState() {
  const payload = buildStatePayload();
  for (const win of [overlayWin, summaryWin, controlWin]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('exilelens:state', payload);
    }
  }
}

function recalculateTabsFromPrices() {
  const prices = priceCache?.prices || {};
  const divRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
  for (const tab of Object.values(tabsCache)) {
    const mapItem = (item) => {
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
    };

    if (tab.subTabs && Object.keys(tab.subTabs).length > 0) {
      for (const sub of Object.values(tab.subTabs)) {
        if (!sub) continue;
        sub.items = (sub.items || []).map(mapItem);
      }
    } else if (Array.isArray(tab.items)) {
      tab.items = tab.items.map(mapItem);
    }
    rollUpTabTotals(tab, divRate);
  }
  writeJsonSafe(paths.tabs, tabsCache);
}

async function refreshPricesFromPoeNinja() {
  try {
    const snap = await fetchPoeNinjaSnapshot(config.leagueOverride || null, {
      extraCategories: config.extraCategories || [],
    });
    priceCache = snap;
    writeJsonSafe(paths.prices, priceCache);
    recalculateTabsFromPrices();
    lastError = null;
  } catch (err) {
    console.warn('[ExileLens] poe.ninja offline fallback:', err.message);
    priceCache = {
      ...priceCache,
      offlineFallback: true,
      errorMessage: 'Offline-Cache aktiv: poe.ninja aktuell nicht erreichbar.',
    };
  }
  broadcastState();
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
    broadcastState();
    return updateState;
  }

  updateState = {
    ...updateState,
    status: 'checking',
    message: app.isPackaged
      ? `Prüfe GitHub Releases (${repo}) auf neue Portable-Version...`
      : `Prüfe GitHub (${repo}@${branch}) auf neue Versionen...`,
  };
  broadcastState();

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
    broadcastState();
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
    broadcastState();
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
  broadcastState();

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
  broadcastState();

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
      broadcastState();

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
    broadcastState();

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
    broadcastState();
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

async function ensureOcrWorker() {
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
      lastError = 'Scan-Zeitüberschreitung (45 s) — bitte erneut versuchen.';
      lastScanStatus = lastError;
      broadcastState();
    }
  }, 45000);
}

function clearScanWatchdog() {
  if (scanWatchdogTimer) {
    clearTimeout(scanWatchdogTimer);
    scanWatchdogTimer = null;
  }
}

async function captureRoiNativeImage() {
  const display = screen.getPrimaryDisplay();
  const sf = display.scaleFactor || 1;
  const fullW = Math.round(display.bounds.width * sf);
  const fullH = Math.round(display.bounds.height * sf);

  const hadOverlay = overlayWin && !overlayWin.isDestroyed() && overlayVisible;
  if (hadOverlay) {
    overlayWin.setOpacity(0);
    await new Promise((r) => setTimeout(r, 30));
  }

  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: fullW, height: fullH },
    });
    if (!sources || sources.length === 0) {
      throw new Error('Kein Bildschirm für die Erfassung gefunden.');
    }
    const thumb = sources[0].thumbnail;
    const sz = thumb.getSize();
    if (!sz.width || !sz.height) {
      throw new Error('Bildschirmaufnahme lieferte ein leeres Bild.');
    }

    const scaleX = sz.width / display.bounds.width;
    const scaleY = sz.height / display.bounds.height;
    const roi = config.roi;
    const cx = Math.max(0, Math.min(sz.width - 16, Math.round(roi.x * scaleX)));
    const cy = Math.max(0, Math.min(sz.height - 16, Math.round(roi.y * scaleY)));
    const cw = Math.max(16, Math.min(sz.width - cx, Math.round(roi.width * scaleX)));
    const ch = Math.max(16, Math.min(sz.height - cy, Math.round(roi.height * scaleY)));

    return thumb.crop({ x: cx, y: cy, width: cw, height: ch });
  } finally {
    if (hadOverlay && overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.setOpacity(1);
    }
  }
}

function computeImageSignature(img) {
  const small = img.resize({ width: 24, height: 24 });
  const buf = small.toBitmap();
  const sig = new Uint8Array(24 * 24);
  for (let i = 0, j = 0; i < buf.length && j < sig.length; i += 4, j++) {
    sig[j] = Math.round((buf[i] + buf[i + 1] + buf[i + 2]) / 3);
  }
  return sig;
}

async function triggerLocalDesktopScan() {
  if (isScanning || !overlayWin || overlayWin.isDestroyed()) return false;
  isScanning = true;
  beginScanWatchdog();
  lastError = null;
  lastScanStatus = 'Erfasse PoE2-Bereich & erkenne Items lokal...';
  broadcastState();

  try {
    const cropped = await captureRoiNativeImage();
    prevRoiSignature = computeImageSignature(cropped);
    const dataUrl = 'data:image/png;base64,' + cropped.toPNG().toString('base64');
    overlayWin.webContents.send('exilelens:run-local-scan', {
      dataUrl,
      roi: config.roi,
    });
    return true;
  } catch (err) {
    isScanning = false;
    clearScanWatchdog();
    lastError = `Erfassung fehlgeschlagen: ${err.message}`;
    lastScanStatus = lastError;
    broadcastState();
    return false;
  }
}

async function checkAutoScanOnChange() {
  if (isScanning || !config?.autoScanOnChange || !overlayVisible) return;
  if (!overlayWin || overlayWin.isDestroyed()) return;
  if (!priceCache?.prices || Object.keys(priceCache.prices).length === 0) return;

  try {
    const cropped = await captureRoiNativeImage();
    const sig = computeImageSignature(cropped);
    if (!prevRoiSignature) {
      prevRoiSignature = sig;
      return;
    }
    let diff = 0;
    for (let i = 0; i < sig.length; i++) {
      diff += Math.abs(sig[i] - prevRoiSignature[i]);
    }
    if (diff / sig.length > 14) {
      prevRoiSignature = sig;
      isScanning = true;
      beginScanWatchdog();
      lastError = null;
      lastScanStatus = 'Tab- oder Sub-Tab-Wechsel erkannt — scanne lokal...';
      broadcastState();
      const dataUrl = 'data:image/png;base64,' + cropped.toPNG().toString('base64');
      overlayWin.webContents.send('exilelens:run-local-scan', {
        dataUrl,
        roi: config.roi,
      });
    }
  } catch {
    // Ignore transient capture errors
  }
}

function createOverlayWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;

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
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.setIgnoreMouseEvents(true, { forward: true });
  overlayWin.loadFile(path.join(__dirname, 'overlay.html'));
  overlayWin.webContents.on('did-finish-load', () => broadcastState());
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
    broadcastState();
  });

  summaryWin.webContents.on('did-finish-load', () => broadcastState());
}

function toggleSummaryWindow() {
  if (!summaryWin || summaryWin.isDestroyed()) createSummaryWindow();
  if (summaryWin.isVisible()) {
    summaryWin.hide();
  } else {
    summaryWin.show();
    summaryWin.focus();
    broadcastState();
  }
}

function openRoiSelectorWindow() {
  if (roiWin && !roiWin.isDestroyed()) {
    roiWin.focus();
    return;
  }
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;

  roiWin = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  roiWin.setAlwaysOnTop(true, 'screen-saver');
  roiWin.loadFile(path.join(__dirname, 'roi-selector.html'));
  roiWin.on('closed', () => {
    roiWin = null;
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
  controlWin.webContents.on('did-finish-load', () => broadcastState());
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
      { label: 'Bereich jetzt scannen', click: () => triggerLocalDesktopScan() },
      { type: 'separator' },
      {
        label: overlayVisible ? 'Overlay ausblenden' : 'Overlay einblenden',
        click: () => {
          overlayVisible = !overlayVisible;
          if (overlayWin && !overlayWin.isDestroyed()) {
            if (overlayVisible) overlayWin.showInactive();
            else overlayWin.hide();
          }
          broadcastState();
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
  const display = screen.getPrimaryDisplay().bounds;

  const defaultUpdater = readJsonSafe(path.join(APP_DIR, 'config.default.json'), {});

  config = {
    roi: {
      x: Math.round(display.width * 0.02),
      y: Math.round(display.height * 0.12),
      width: Math.round(display.width * 0.34),
      height: Math.round(display.height * 0.68),
    },
    hotkey: 'F9',
    summaryPosition: { x: Math.max(40, display.width - 510), y: 90 },
    autoScanOnChange: true,
    leagueOverride: null,
    extraCategories: [],
    updater: {
      repo: defaultUpdater?.updater?.repo || '',
      branch: defaultUpdater?.updater?.branch || 'main',
      autoUpdateOnPush: true,
      installedSha: null,
    },
    ...readJsonSafe(paths.config, {}),
  };
  if (!config.updater) {
    config.updater = { repo: '', branch: 'main', autoUpdateOnPush: true, installedSha: null };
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

  const savedTabs = readJsonSafe(paths.tabs, {});
  const empty = createEmptyTabs();
  const initialDivRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
  tabsCache = {};
  for (const t of SPECIAL_TABS) {
    tabsCache[t.id] = rollUpTabTotals({ ...empty[t.id], ...(savedTabs[t.id] || {}) }, initialDivRate);
  }

  createOverlayWindow();
  createSummaryWindow();
  createControlWindow();
  createSystemTray();
  registerSummaryHotkey(config.hotkey);

  // Automatic update check & installation IMMEDIATELY on startup (in parallel with poe.ninja sync)
  runGitUpdateCheck({ autoInstallIfEnabled: true }).catch(() => {});
  setInterval(() => runGitUpdateCheck({ autoInstallIfEnabled: true }), 30 * 60 * 1000);

  await refreshPricesFromPoeNinja();
  setInterval(refreshPricesFromPoeNinja, 60 * 60 * 1000); // Hourly poe.ninja refresh
  setInterval(checkAutoScanOnChange, 2200); // Automatic Tab & Sub-Tab detection
});

app.on('will-quit', async () => {
  globalShortcut.unregisterAll();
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

ipcMain.handle('exilelens:open-roi-selector', () => {
  openRoiSelectorWindow();
  return true;
});

ipcMain.handle('exilelens:save-roi', (_evt, rect) => {
  if (rect && rect.width >= 60 && rect.height >= 60) {
    config.roi = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
    prevRoiSignature = null;
    writeJsonSafe(paths.config, config);
    broadcastState();
  }
  if (roiWin && !roiWin.isDestroyed()) roiWin.close();
  setTimeout(() => triggerLocalDesktopScan(), 200);
  return config.roi;
});

ipcMain.handle('exilelens:cancel-roi', () => {
  if (roiWin && !roiWin.isDestroyed()) roiWin.close();
  return true;
});

ipcMain.handle('exilelens:set-hotkey', (_evt, accelerator) => {
  const ok = registerSummaryHotkey(accelerator);
  broadcastState();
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
      rollUpTabTotals(tabsCache[tabId]);
    }
    broadcastState();
  }
  return activeTabId;
});

ipcMain.handle('exilelens:toggle-autoscan', (_evt, enabled) => {
  config.autoScanOnChange = Boolean(enabled);
  writeJsonSafe(paths.config, config);
  broadcastState();
  return config.autoScanOnChange;
});

ipcMain.handle('exilelens:refresh-prices', async () => {
  await refreshPricesFromPoeNinja();
  return true;
});

ipcMain.handle('exilelens:trigger-scan', () => triggerLocalDesktopScan());

ipcMain.handle('exilelens:scan-screenshot-file', async () => {
  if (isScanning || !overlayWin || overlayWin.isDestroyed()) return false;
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
  broadcastState();

  overlayWin.webContents.send('exilelens:run-local-scan', {
    dataUrl,
    roi: config.roi,
  });
  return true;
});

/**
 * Disk-cached official PoE2 icon fetcher strictly allowlisted to:
 * - https://assets.poe.ninja/poe2/items/...
 * - https://web.poecdn.com/gen/image/...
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
      return `data:${mime};base64,${cached.toString('base64')}`;
    }

    const res = await fetch(safeUrl, {
      headers: { 'User-Agent': 'ExileLens-PoE2-Desktop/2.0 (+https://poe.ninja/poe2)' },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(localFile, buf);
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
});

ipcMain.handle('exilelens:ocr-digits-batch', async (_evt, crops) => {
  if (!Array.isArray(crops) || crops.length === 0) return [];
  try {
    const worker = await ensureOcrWorker();
    const out = [];
    // Support up to 576 stack crops in a single pass (covers a completely full 24x24 Quad Stash Tab)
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
    return out;
  } catch (err) {
    console.warn('[ExileLens] Local Tesseract OCR unavailable:', err.message);
    return [];
  }
});

ipcMain.handle('exilelens:commit-local-scan', (_evt, result) => {
  isScanning = false;
  clearScanWatchdog();
  if (!result || !result.ok) {
    lastError = result?.error || 'Lokale Erkennung fehlgeschlagen.';
    lastScanStatus = lastError;
    broadcastState();
    return false;
  }

  const items = Array.isArray(result.items) ? result.items : [];
  if (items.length === 0) {
    lastError = null;
    lastScanStatus =
      result.message ||
      'Keine belegten PoE2-Stash-Slots im ROI erkannt. Prüfe Fenstermodus (Vollbild) & ROI-Position.';
    broadcastState();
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
  writeJsonSafe(paths.tabs, tabsCache);

  const sec = ((result.durationMs || 0) / 1000).toFixed(1).replace('.', ',');
  const subDivTotal = (tab.subTabs[subTabKey].totalChaosValue || 0) / divRate;
  const subSuffix = subTabKey !== 'Standard' ? ` · ${subTabKey}` : '';
  lastError = null;
  lastScanStatus = `${tab.label}${subSuffix}: ${items.length} Items (${subDivTotal.toFixed(2).replace('.', ',')} div) in ${sec} s · automatisch gespeichert`;
  broadcastState();
  return true;
});

ipcMain.handle('exilelens:report-scan-status', (_evt, status) => {
  if (typeof status === 'string') {
    lastScanStatus = status;
    broadcastState();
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
  writeJsonSafe(paths.tabs, tabsCache);
  broadcastState();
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
    broadcastState();
    return { ok: true };
  }

  const valid = validateGitConfig(repoRaw, branchRaw);
  if (!valid.ok) {
    updateState = { ...updateState, status: 'error', message: valid.error };
    broadcastState();
    return { ok: false, error: valid.error };
  }

  config.updater = {
    ...config.updater,
    repo: valid.repo,
    branch: valid.branch,
    autoUpdateOnPush,
  };
  writeJsonSafe(paths.config, config);
  broadcastState();
  await runGitUpdateCheck({ autoInstallIfEnabled: autoUpdateOnPush });
  return { ok: true };
});

ipcMain.handle('exilelens:check-git-update', () =>
  runGitUpdateCheck({ autoInstallIfEnabled: Boolean(config?.updater?.autoUpdateOnPush) })
);
ipcMain.handle('exilelens:install-git-update', () => runGitUpdateInstall());
