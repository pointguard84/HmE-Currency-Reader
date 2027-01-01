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
  session,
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
  computeCatalogFingerprint,
  reconcileLeagueCatalog,
} = require('./poeNinja.cjs');
const {
  buildOverOneDivineSummary,
  pruneDuplicateTabSnapshots,
  computeSessionDelta,
} = require('./summary.cjs');
const {
  checkForGitUpdate,
  applyGitUpdate,
  applyPortableExeUpdate,
  applyHotPatchUpdate,
  schedulePortableRelaunch,
  validateGitConfig,
  detectGitHubRepoFromLocalGitConfig,
} = require('./updater.cjs');

const APP_DIR = path.resolve(__dirname, '..');
const PKG_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version || '2.25.1';
  } catch {
    return '2.25.1';
  }
})();

const TABS_CACHE_SCHEMA_VERSION = 6;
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

const MAX_ICON_BYTES = 2 * 1024 * 1024;
const MAX_SCREENSHOT_BYTES = 25 * 1024 * 1024;
const MAX_OCR_DATAURL_CHARS = 512 * 1024;

// Single-instance lock prevents duplicate tray icons, F9 conflicts, and stacked overlays
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (controlWin && !controlWin.isDestroyed()) {
      if (controlWin.isMinimized()) controlWin.restore();
      controlWin.show();
      controlWin.focus();
    } else if (app.isReady()) {
      createControlWindow();
    }
  });
}

function writeJsonSafe(filePath, data) {
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
    console.error('[ExileLens] Cache write error:', err.message);
  }
}

function hardenLocalWindow(win) {
  if (!win || win.isDestroyed()) return;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, navUrl) => {
    if (!String(navUrl || '').startsWith('file://')) {
      event.preventDefault();
    }
  });
}

function persistTabsCache() {
  if (!paths?.tabs || !tabsCache) return;
  writeJsonSafe(paths.tabs, {
    _meta: { schemaVersion: TABS_CACHE_SCHEMA_VERSION, updatedAt: new Date().toISOString() },
    ...tabsCache,
  });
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
let lastVerifiedLiveItems = [];
let overlayEpoch = 0;
let liveRitualItems = [];
let lastVerifiedRitualItems = [];
let ritualOverlayEpoch = 0;
let activeTabId = 'currency';
let overlayEnabled = true;
let stashOpen = false;
let ritualOpen = false;
let overlayCaptureMuted = false;
let ritualCaptureMuted = false;
let summaryDismissedForSession = false;
let summaryManualOverride = false;
let summaryProgrammaticMove = false;
let isScanning = false;
let scanWatchdogTimer = null;
let isUpdating = false;
let lastScanStatus = 'Standby — Overlay erscheint automatisch beim Öffnen des Stash (Summary per Button oder F9).';
let lastScanDiagnostics = null;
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

let priceRetryTimer = null;
let priceRetryAttempt = 0;
const pendingIconFetches = new Map();

let overlayWin = null;
let scannerWin = null;
let summaryWin = null;
let roiWin = null;
let roiTargetDisplayId = null;
let roiSelectorTarget = 'stash';
let controlWin = null;
let tray = null;
let rebuildTrayMenu = null;

function buildSlimPriceCache(cache) {
  if (!cache || typeof cache !== 'object') {
    return {
      league: 'Lädt...',
      divineToChaos: 1,
      activeCategories: [],
      itemCount: 0,
      fetchedAt: null,
      offlineFallback: false,
    };
  }
  const itemCount =
    typeof cache.itemCount === 'number'
      ? cache.itemCount
      : Object.keys(cache.prices || {}).length;
  return {
    league: cache.league,
    leagues: cache.leagues,
    divineToChaos: cache.divineToChaos,
    activeCategories: cache.activeCategories,
    discoveredCategories: Array.isArray(cache.discoveredCategories) ? cache.discoveredCategories : [],
    catalogFingerprint: cache.catalogFingerprint || computeCatalogFingerprint(cache),
    newlyAddedCount: Number(cache.newlyAddedCount) || 0,
    itemCount,
    fetchedAt: cache.fetchedAt,
    offlineFallback: Boolean(cache.offlineFallback),
    errorMessage: cache.errorMessage || null,
  };
}

function buildStatePayload({ includeFullPrices = false } = {}) {
  const divineRate = priceCache?.divineToChaos || 1;
  const allDisplays = screen.getAllDisplays();
  const primaryId = screen.getPrimaryDisplay().id;
  const targetDisplay = resolveTargetDisplay(config?.roi?.displayId);
  const itemCount = Object.keys(priceCache?.prices || {}).length;
  const summary = buildOverOneDivineSummary(tabsCache, divineRate);
  const sessionDelta = computeSessionDelta(summary, config?.sessionBaseline || null);
  const safeConfig = config
    ? {
        ...config,
        updater: {
          autoUpdateOnPush: config?.updater?.autoUpdateOnPush !== false,
        },
      }
    : config;
  return {
    appVersion: PKG_VERSION,
    config: safeConfig,
    displays: allDisplays.map((d, idx) => ({
      id: d.id,
      index: idx + 1,
      isPrimary: d.id === primaryId,
      width: d.bounds.width,
      height: d.bounds.height,
      scaleFactor: d.scaleFactor || 1,
      label: `Monitor ${idx + 1}${d.id === primaryId ? ' (Haupt)' : ''} · ${d.bounds.width}×${d.bounds.height}`,
    })),
    displayBounds: {
      id: targetDisplay.id,
      ...targetDisplay.bounds,
      scaleFactor: targetDisplay.scaleFactor || 1,
    },
    // Send lightweight price metadata (~4 KB) to UI windows; send full price catalog ONLY to scannerWin!
    priceCache: includeFullPrices
      ? { ...priceCache, itemCount }
      : buildSlimPriceCache({ ...priceCache, itemCount }),
    tabsCache,
    liveOverlayItems,
    overlayEpoch,
    liveRitualItems,
    ritualOverlayEpoch,
    summary,
    sessionDelta,
    summaryVisible: Boolean(summaryWin && !summaryWin.isDestroyed() && summaryWin.isVisible()),
    activeTabId,
    overlayVisible: overlayEnabled,
    overlayCaptureMuted,
    ritualCaptureMuted,
    roiSelectorOpen: Boolean(roiWin && !roiWin.isDestroyed()),
    stashOpen,
    ritualOpen,
    isScanning,
    lastScanStatus,
    lastScanDiagnostics,
    lastError,
    updateState,
    specialTabs: SPECIAL_TABS,
  };
}

function broadcastState({ includeOverlay = true, includeScanner = true } = {}) {
  const uiPayload = buildStatePayload({ includeFullPrices: false });
  const uiTargets = [summaryWin, controlWin];
  if (includeOverlay) uiTargets.push(overlayWin);
  for (const win of uiTargets) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('exilelens:state', uiPayload);
    }
  }
  if (includeScanner && scannerWin && !scannerWin.isDestroyed()) {
    const scannerPayload = {
      ...uiPayload,
      priceCache: { ...priceCache, itemCount: uiPayload.priceCache.itemCount },
    };
    scannerWin.webContents.send('exilelens:state', scannerPayload);
  }
}

function syncOverlayWindowBounds() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const disp = resolveTargetDisplay(config?.roi?.displayId);
  // Explicit setBounds after creation fixes Windows DPI/taskbar offset drift on transparent frameless windows
  overlayWin.setBounds(disp.bounds, false);
}

function getSummaryWindowSize(disp) {
  const workH = disp?.workAreaSize?.height || disp?.bounds?.height || 1080;
  return {
    width: 470,
    height: Math.min(710, Math.max(540, workH - 40)),
  };
}

function resolveSummaryBounds() {
  const disp = resolveTargetDisplay(config?.roi?.displayId);
  const { width, height } = getSummaryWindowSize(disp);
  const centerX = disp.bounds.x + Math.round((disp.bounds.width - width) / 2);
  const centerY = disp.bounds.y + Math.round((disp.bounds.height - height) / 2);

  if (
    config?.summaryPositionCustomized === true &&
    config?.summaryPosition &&
    Number.isFinite(config.summaryPosition.x) &&
    Number.isFinite(config.summaryPosition.y)
  ) {
    const savedX = Math.round(config.summaryPosition.x);
    const savedY = Math.round(config.summaryPosition.y);
    const allDisplays = screen.getAllDisplays();
    const visibleOnSomeDisplay = allDisplays.some(
      (d) =>
        savedX + width > d.bounds.x + 40 &&
        savedX < d.bounds.x + d.bounds.width - 40 &&
        savedY + 40 > d.bounds.y &&
        savedY < d.bounds.y + d.bounds.height - 40
    );
    if (visibleOnSomeDisplay) {
      return { x: savedX, y: savedY, width, height };
    }
  }

  return { x: centerX, y: centerY, width, height };
}

function syncSummaryWindowBounds() {
  if (!summaryWin || summaryWin.isDestroyed()) return;
  const bounds = resolveSummaryBounds();
  summaryProgrammaticMove = true;
  try {
    summaryWin.setBounds(bounds, false);
  } finally {
    setTimeout(() => {
      summaryProgrammaticMove = false;
    }, 80);
  }
  if (
    !config.summaryPosition ||
    config.summaryPosition.x !== bounds.x ||
    config.summaryPosition.y !== bounds.y
  ) {
    config.summaryPosition = { x: bounds.x, y: bounds.y };
  }
}

function syncSummaryWindowVisibility() {
  if (!summaryWin || summaryWin.isDestroyed()) return;
  const shouldShow = Boolean(
    !roiWin &&
      (summaryManualOverride ||
        (Boolean(config?.summaryAutoShow) && overlayEnabled && stashOpen && !summaryDismissedForSession))
  );
  if (shouldShow) {
    if (!summaryWin.isVisible()) {
      syncSummaryWindowBounds();
      summaryWin.showInactive();
      broadcastState({ includeOverlay: false, includeScanner: false });
    }
  } else if (summaryWin.isVisible()) {
    summaryWin.hide();
    broadcastState({ includeOverlay: false, includeScanner: false });
  }
}

function syncOverlayWindowVisibility() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const shouldShow = Boolean(overlayEnabled && (stashOpen || ritualOpen) && !roiWin);
  if (shouldShow) {
    if (!overlayWin.isVisible()) {
      syncOverlayWindowBounds();
      overlayWin.showInactive();
    }
  } else if (overlayWin.isVisible()) {
    overlayWin.hide();
  }
  syncSummaryWindowVisibility();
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
  lastVerifiedLiveItems = lastVerifiedLiveItems.map((i) => remapItemWithPrices(i, prices, divRate));
  liveRitualItems = liveRitualItems.map((i) => remapItemWithPrices(i, prices, divRate));
  lastVerifiedRitualItems = lastVerifiedRitualItems.map((i) => remapItemWithPrices(i, prices, divRate));
  persistTabsCache();
}

function clearPriceRetryTimer() {
  if (priceRetryTimer) {
    clearTimeout(priceRetryTimer);
    priceRetryTimer = null;
  }
}

async function refreshPricesFromPoeNinja() {
  clearPriceRetryTimer();
  try {
    const prevCache = priceCache;
    const combinedExtraCategories = Array.from(
      new Set([
        ...(Array.isArray(config.extraCategories) ? config.extraCategories : []),
        ...(Array.isArray(config.discoveredCategories) ? config.discoveredCategories : []),
      ])
    );
    const snap = await fetchPoeNinjaSnapshot(config.leagueOverride || null, {
      extraCategories: combinedExtraCategories,
      probeFutureCategories: true,
      includePoe2Scout: true,
    });
    priceRetryAttempt = 0;

    // Automatically reconcile newly added league items, discovered categories & league rollovers!
    const reconciliation = reconcileLeagueCatalog(prevCache, snap);
    if (Array.isArray(snap.discoveredCategories) && snap.discoveredCategories.length > 0) {
      const mergedDiscovered = Array.from(
        new Set([
          ...(Array.isArray(config.discoveredCategories) ? config.discoveredCategories : []),
          ...snap.discoveredCategories,
        ])
      ).slice(0, 48);
      if (
        !Array.isArray(config.discoveredCategories) ||
        mergedDiscovered.length !== config.discoveredCategories.length
      ) {
        config.discoveredCategories = mergedDiscovered;
        writeJsonSafe(paths.config, config);
      }
    }

    const nextHash = computePriceSnapshotHash(snap);
    const pricesChanged = nextHash !== lastPriceHash || reconciliation.catalogChanged;
    priceCache = {
      ...snap,
      catalogFingerprint: reconciliation.catalogFingerprint,
      newlyAddedCount: reconciliation.addedCount,
      newlyAddedSample: reconciliation.addedItems.slice(0, 6),
      lastCatalogSyncAt: snap.fetchedAt,
    };
    lastError = null;

    if (reconciliation.leagueChanged) {
      lastScanStatus = `Neue Liga erkannt: „${reconciliation.nextLeague}“ (${reconciliation.totalItems} Items automatisch geladen).`;
    } else if (reconciliation.addedCount > 0 && prevCache && Object.keys(prevCache.prices || {}).length > 0) {
      lastScanStatus = `Liga-Abgleich: +${reconciliation.addedCount} neue Liga-Items automatisch hinzugefügt (${reconciliation.totalItems} gesamt).`;
    }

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

    // Auto-retry quickly after transient boot/Wi-Fi disconnects (20s -> 60s -> 180s)
    const retryDelaysMs = [20_000, 60_000, 180_000];
    if (priceRetryAttempt < retryDelaysMs.length) {
      const delayMs = retryDelaysMs[priceRetryAttempt++];
      priceRetryTimer = setTimeout(() => {
        priceRetryTimer = null;
        refreshPricesFromPoeNinja().catch(() => {});
      }, delayMs);
    }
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
      message: 'Auto-Updater ist aktuell nicht konfiguriert.',
    };
    broadcastState({ includeOverlay: false, includeScanner: false });
    return updateState;
  }

  updateState = {
    ...updateState,
    status: 'checking',
    message: 'Prüfe auf neue Version...',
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
      message: 'Update-Quelle aktuell nicht erreichbar — Auto-Updater prüft automatisch erneut.',
    };
    broadcastState({ includeOverlay: false, includeScanner: false });
    return updateState;
  }

  if (!res.hasUpdate) {
    if (res.syncBaselineSha && !config.updater.installedSha) {
      config.updater.installedSha = res.syncBaselineSha;
      writeJsonSafe(paths.config, config);
    }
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
        ? 'Lade neue Portable .exe herunter & installiere...'
        : 'Lade & installiere Update...',
  };
  broadcastState({ includeOverlay: false, includeScanner: false });

  try {
    if (app.isPackaged) {
      if (updateState.mode === 'portable-exe' && updateState.assetDownloadUrl) {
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
          try { app.releaseSingleInstanceLock(); } catch {}
          try { globalShortcut.unregisterAll(); } catch {}
          try { if (tray) { tray.destroy(); tray = null; } } catch {}
          app.isQuitting = true;
          app.exit(0);
        }, 250);
        return updateState;
      }

      // Direct `main`-branch Hot-Patch inside %APPDATA%/.../hotpatch/ (works without GitHub Releases!)
      const hotpatchDir = path.join(app.getPath('userData'), 'hotpatch');
      const applied = await applyHotPatchUpdate({
        repo,
        branch,
        remoteSha: updateState.remoteSha,
        hotpatchDir,
      });

      config.updater.installedSha = applied.newSha || updateState.remoteSha;
      writeJsonSafe(paths.config, config);

      const verTag = applied.newVersion ? `v${applied.newVersion}` : String(applied.newSha || '').slice(0, 7);
      updateState = {
        ...updateState,
        status: 'up-to-date',
        hasUpdate: false,
        message: `Update (${verTag}) installiert — starte ExileLens neu...`,
      };
      broadcastState({ includeOverlay: false, includeScanner: false });

      // Cleanly release single-instance lock, hotkey & tray FIRST so the newly spawned Portable .exe starts cleanly
      try { app.releaseSingleInstanceLock(); } catch {}
      try { globalShortcut.unregisterAll(); } catch {}
      try { if (tray) { tray.destroy(); tray = null; } } catch {}

      const relaunchedExternally = schedulePortableRelaunch({
        targetExePath: process.env.PORTABLE_EXECUTABLE_FILE || '',
      });
      setTimeout(() => {
        if (!relaunchedExternally) {
          app.relaunch();
        }
        app.isQuitting = true;
        app.exit(0);
      }, 150);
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
      try { app.releaseSingleInstanceLock(); } catch {}
      try { globalShortcut.unregisterAll(); } catch {}
      try { if (tray) { tray.destroy(); tray = null; } } catch {}
      app.relaunch();
      app.isQuitting = true;
      app.exit(0);
    }, 250);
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
      if (typeof rebuildTrayMenu === 'function') rebuildTrayMenu();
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
        tessedit_pageseg_mode: '8',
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
      ritualCaptureMuted = false;
      lastError = 'Scan-Zeitüberschreitung (90 s) — bitte erneut versuchen.';
      lastScanStatus = lastError;
      broadcastState({ includeOverlay: true, includeScanner: false });
    }
  }, 90000);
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
    zone: 'stash',
    fromLiveStream: true,
    forceShowOverlay,
    hideControlWin: true,
    roi: config.roi,
  });
  return true;
}

function triggerManualRitualScan({ forceShowOverlay = true } = {}) {
  if (isScanning || !scannerWin || scannerWin.isDestroyed() || !config?.ritualRoi) return false;
  if (forceShowOverlay) {
    ritualOpen = true;
    syncOverlayWindowVisibility();
  }
  isScanning = true;
  beginScanWatchdog();
  lastError = null;
  lastScanStatus = 'Erfasse Ritual-Fenster (2. Bereich) & erkenne Items lokal...';
  broadcastState({ includeOverlay: false, includeScanner: false });

  scannerWin.webContents.send('exilelens:run-local-scan', {
    zone: 'ritual',
    fromLiveStream: true,
    forceShowOverlay,
    hideControlWin: true,
    roi: config.ritualRoi,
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
  hardenLocalWindow(overlayWin);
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
  hardenLocalWindow(scannerWin);
  scannerWin.loadFile(path.join(__dirname, 'scanner.html'));
  scannerWin.webContents.on('did-finish-load', () => {
    broadcastState({ includeOverlay: false, includeScanner: true });
  });
}

function createSummaryWindow() {
  const bounds = resolveSummaryBounds();
  summaryWin = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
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
  summaryWin.setBounds(bounds, false);
  hardenLocalWindow(summaryWin);
  summaryWin.loadFile(path.join(__dirname, 'summary.html'));

  summaryWin.on('moved', () => {
    if (!summaryWin || summaryWin.isDestroyed() || summaryProgrammaticMove) return;
    const [sx, sy] = summaryWin.getPosition();
    config.summaryPosition = { x: sx, y: sy };
    config.summaryPositionCustomized = true;
    writeJsonSafe(paths.config, config);
    broadcastState({ includeOverlay: false, includeScanner: false });
  });

  summaryWin.webContents.on('did-finish-load', () =>
    broadcastState({ includeOverlay: false, includeScanner: false })
  );
}

function toggleSummaryWindow() {
  if (!summaryWin || summaryWin.isDestroyed()) createSummaryWindow();
  if (summaryWin.isVisible()) {
    summaryManualOverride = false;
    if (stashOpen) summaryDismissedForSession = true;
    summaryWin.hide();
    broadcastState({ includeOverlay: false, includeScanner: false });
  } else {
    summaryDismissedForSession = false;
    summaryManualOverride = true;
    syncSummaryWindowBounds();
    summaryWin.showInactive();
    broadcastState({ includeOverlay: false, includeScanner: false });
  }
}

function openRoiSelectorWindow(requestedDisplayId, target = 'stash') {
  const nextTarget = target === 'ritual' ? 'ritual' : 'stash';
  if (roiWin && !roiWin.isDestroyed()) {
    if (roiSelectorTarget === nextTarget) {
      roiWin.focus();
      return;
    }
    roiWin.close();
  }
  roiSelectorTarget = nextTarget;
  const disp = resolveTargetDisplay(requestedDisplayId ?? config?.roi?.displayId);
  roiTargetDisplayId = disp.id;
  const { x, y, width, height } = disp.bounds;

  // Hide overlay & summary while drawing new ROI so user sees the clean PoE2 frame
  if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) {
    overlayWin.hide();
  }
  if (summaryWin && !summaryWin.isDestroyed() && summaryWin.isVisible()) {
    summaryWin.hide();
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
  hardenLocalWindow(roiWin);
  roiWin.loadFile(path.join(__dirname, 'roi-selector.html'), {
    query: { target: roiSelectorTarget },
  });
  broadcastState({ includeOverlay: false, includeScanner: true });

  roiWin.on('closed', () => {
    roiWin = null;
    syncOverlayWindowVisibility();
    broadcastState({ includeOverlay: true, includeScanner: true });
  });
}

function loadAppIcon({ forTray = false } = {}) {
  const unpackedDir = APP_DIR.includes('app.asar')
    ? APP_DIR.replace(/app\.asar(?:[\\/]|$)/, 'app.asar.unpacked' + path.sep)
    : APP_DIR;

  // On Windows, prefer the unpacked multi-resolution .ico (16/24/32/48/64/256 px) for pixel-sharp tray DPI
  if (process.platform === 'win32') {
    const icoPath = path.join(unpackedDir, 'assets', 'icon.ico');
    try {
      if (fs.existsSync(icoPath)) {
        const icoImg = nativeImage.createFromPath(icoPath);
        if (icoImg && !icoImg.isEmpty()) return icoImg;
      }
    } catch {
      // fall through to in-memory PNG buffer
    }
  }

  // In-memory PNG fallback works inside app.asar and unpacked folders on every OS/DPI
  if (forTray) {
    try {
      const tray1x = path.join(APP_DIR, 'assets', 'tray-icon.png');
      const tray2x = path.join(APP_DIR, 'assets', 'tray-icon@2x.png');
      if (fs.existsSync(tray1x)) {
        const img = nativeImage.createEmpty();
        img.addRepresentation({ scaleFactor: 1.0, width: 32, height: 32, buffer: fs.readFileSync(tray1x) });
        if (fs.existsSync(tray2x)) {
          img.addRepresentation({ scaleFactor: 2.0, width: 64, height: 64, buffer: fs.readFileSync(tray2x) });
        }
        if (!img.isEmpty()) return img;
      }
    } catch {
      // fall through to 256px icon.png
    }
  }

  try {
    const pngPath = path.join(APP_DIR, 'assets', 'icon.png');
    if (fs.existsSync(pngPath)) {
      const pngImg = nativeImage.createFromBuffer(fs.readFileSync(pngPath));
      if (pngImg && !pngImg.isEmpty()) {
        return forTray ? pngImg.resize({ width: 32, height: 32 }) : pngImg;
      }
    }
  } catch {
    // ignore
  }
  return nativeImage.createEmpty();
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
    icon: loadAppIcon({ forTray: false }),
    backgroundColor: '#090A0D',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  controlWin.setMenuBarVisibility(false);
  hardenLocalWindow(controlWin);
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
  tray = new Tray(loadAppIcon({ forTray: true }));
  tray.setToolTip(`ExileLens v${PKG_VERSION} — PoE2 Desktop Overlay`);

  const buildMenu = () =>
    Menu.buildFromTemplate([
      { label: 'Steuerung öffnen', click: () => createControlWindow() },
      { label: `Top 15 Summary ein-/ausblenden (${config.hotkey})`, click: () => toggleSummaryWindow() },
      { label: 'Truhenfenster wählen', click: () => openRoiSelectorWindow(undefined, 'stash') },
      { label: 'Ritualfenster wählen', click: () => openRoiSelectorWindow(undefined, 'ritual') },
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
      { label: 'Nach Updates prüfen', click: () => runGitUpdateCheck({ autoInstallIfEnabled: true }) },
      { type: 'separator' },
      {
        label: 'Beenden',
        click: () => {
          app.isQuitting = true;
          app.quit();
        },
      },
    ]);

  rebuildTrayMenu = () => {
    if (tray && !tray.isDestroyed()) {
      tray.setContextMenu(buildMenu());
    }
  };
  rebuildTrayMenu();
  tray.on('click', () => createControlWindow());
  tray.on('double-click', () => createControlWindow());
}

app.whenReady().then(async () => {
  // Allow desktop media capture inside our local Electron windows without permission prompts
  try {
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
      return permission === 'media' || permission === 'display-capture';
    });
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === 'media' || permission === 'display-capture');
    });
  } catch {
    // ignore if unavailable
  }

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

  const savedRoi = savedConfig?.roi && typeof savedConfig.roi === 'object' ? savedConfig.roi : null;
  const mergedRoi = savedRoi
    ? {
        ...defaultRoi,
        ...savedRoi,
        nx: Number.isFinite(savedRoi.nx) ? savedRoi.nx : NaN,
        ny: Number.isFinite(savedRoi.ny) ? savedRoi.ny : NaN,
        nw: Number.isFinite(savedRoi.nw) ? savedRoi.nw : NaN,
        nh: Number.isFinite(savedRoi.nh) ? savedRoi.nh : NaN,
      }
    : { ...defaultRoi };

  const initSummarySz = getSummaryWindowSize(primary);
  const centeredSummaryPos = {
    x: display.x + Math.round((display.width - initSummarySz.width) / 2),
    y: display.y + Math.round((display.height - initSummarySz.height) / 2),
  };

  const savedRitualRoi =
    savedConfig?.ritualRoi && typeof savedConfig.ritualRoi === 'object' ? savedConfig.ritualRoi : null;

  const savedMinDisplayDiv = Number(savedConfig?.minDisplayDivine);
  const clampedMinDisplayDiv =
    Number.isFinite(savedMinDisplayDiv) && savedMinDisplayDiv > 0
      ? Math.min(1000, Number(savedMinDisplayDiv.toFixed(3)))
      : 0;

  config = {
    roi: defaultRoi,
    ritualRoi: null,
    ritualEnabled: true,
    minDisplayDivine: 0,
    hotkey: 'F9',
    summaryPosition: centeredSummaryPos,
    summaryPositionCustomized: false,
    summaryAutoShow: false,
    autoScanOnChange: true,
    leagueOverride: null,
    sessionBaseline: null,
    extraCategories: [],
    discoveredCategories: [],
    ...savedConfig,
    roi: mergedRoi,
    ritualRoi: savedRitualRoi ? { ...savedRitualRoi } : null,
    ritualEnabled:
      savedConfig?.ritualEnabled !== undefined ? Boolean(savedConfig.ritualEnabled) : true,
    minDisplayDivine: clampedMinDisplayDiv,
    summaryAutoShow: Boolean(savedConfig?.summaryAutoShow),
    summaryPositionCustomized: Boolean(savedConfig?.summaryPositionCustomized),
    summaryPosition:
      savedConfig?.summaryPositionCustomized && savedConfig?.summaryPosition
        ? savedConfig.summaryPosition
        : centeredSummaryPos,
    sessionBaseline:
      savedConfig?.sessionBaseline &&
      typeof savedConfig.sessionBaseline === 'object' &&
      savedConfig.sessionBaseline.startedAt
        ? savedConfig.sessionBaseline
        : null,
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

  function ensureNormalizedRoiBox(box) {
    if (!box) return;
    if (
      !Number.isFinite(box.nx) ||
      !Number.isFinite(box.ny) ||
      !Number.isFinite(box.nw) ||
      !Number.isFinite(box.nh) ||
      box.nw <= 0.02 ||
      box.nh <= 0.02
    ) {
      const disp = resolveTargetDisplay(box.displayId ?? config.roi.displayId);
      const dw = Math.max(1, box.displayWidth || disp.bounds.width);
      const dh = Math.max(1, box.displayHeight || disp.bounds.height);
      box.nx = Math.max(0, Math.min(0.98, (Number(box.x) || 0) / dw));
      box.ny = Math.max(0, Math.min(0.98, (Number(box.y) || 0) / dh));
      box.nw = Math.max(0.02, Math.min(1, (Number(box.width) || 400) / dw));
      box.nh = Math.max(0.02, Math.min(1, (Number(box.height) || 400) / dh));
      box.displayId = disp.id;
      box.displayWidth = disp.bounds.width;
      box.displayHeight = disp.bounds.height;
    }
  }
  ensureNormalizedRoiBox(config.roi);
  if (config.ritualRoi) ensureNormalizedRoiBox(config.ritualRoi);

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

  const savedTabsRaw = readJsonSafe(paths.tabs, {});
  const isCurrentSchema = savedTabsRaw?._meta?.schemaVersion === TABS_CACHE_SCHEMA_VERSION;
  const savedTabs = isCurrentSchema ? savedTabsRaw : {};
  const empty = createEmptyTabs();
  const initialDivRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
  tabsCache = {};
  for (const t of SPECIAL_TABS) {
    tabsCache[t.id] = rollUpTabTotals({ ...empty[t.id], ...(savedTabs[t.id] || {}) }, initialDivRate);
  }
  if (!isCurrentSchema) {
    persistTabsCache();
  }

  createOverlayWindow();
  createScannerWindow();
  createSummaryWindow();
  createControlWindow();
  createSystemTray();
  registerSummaryHotkey(config.hotkey);

  screen.on('display-metrics-changed', () => {
    syncOverlayWindowBounds();
    syncSummaryWindowBounds();
    broadcastState({ includeOverlay: true, includeScanner: true });
  });

  // Automatic update check & installation IMMEDIATELY on startup
  runGitUpdateCheck({ autoInstallIfEnabled: true }).catch(() => {});
  setInterval(() => runGitUpdateCheck({ autoInstallIfEnabled: true }), 30 * 60 * 1000);

  await refreshPricesFromPoeNinja();
  // Auto-sync live league catalog & newly added league items every 30 minutes
  setInterval(refreshPricesFromPoeNinja, 30 * 60 * 1000);
});

app.on('will-quit', async () => {
  globalShortcut.unregisterAll();
  clearPriceRetryTimer();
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
ipcMain.handle('exilelens:get-state', (evt) => {
  const isScanner = Boolean(scannerWin && !scannerWin.isDestroyed() && evt?.sender === scannerWin.webContents);
  return buildStatePayload({ includeFullPrices: isScanner });
});

function matchScreenSourceForDisplay(sources, disp) {
  if (!sources || sources.length === 0) return null;
  if (disp) {
    const byId = sources.find((s) => s.display_id && String(s.display_id) === String(disp.id));
    if (byId) return byId;
    const allDisplays = screen.getAllDisplays();
    const dispIdx = allDisplays.findIndex((d) => String(d.id) === String(disp.id));
    if (dispIdx >= 0 && dispIdx < sources.length) {
      return sources[dispIdx];
    }
  }
  return sources[0];
}

function rectsOverlap(a, b) {
  if (!a || !b) return false;
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

ipcMain.handle('exilelens:get-screen-source-id', async (_evt, displayId) => {
  try {
    const disp = resolveTargetDisplay(displayId ?? config?.roi?.displayId);
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1, height: 1 },
    });
    const matched = matchScreenSourceForDisplay(sources, disp);
    return matched ? matched.id : null;
  } catch {
    return null;
  }
});

ipcMain.handle('exilelens:capture-roi-native', async (_evt, norm, displayId, options) => {
  const disp = resolveTargetDisplay(displayId ?? config?.roi?.displayId);
  const nx = Math.max(0, Math.min(0.98, Number(norm?.nx ?? config?.roi?.nx ?? 0.02)));
  const ny = Math.max(0, Math.min(0.98, Number(norm?.ny ?? config?.roi?.ny ?? 0.12)));
  const nw = Math.max(0.02, Math.min(1, Number(norm?.nw ?? config?.roi?.nw ?? 0.34)));
  const nh = Math.max(0.02, Math.min(1, Number(norm?.nh ?? config?.roi?.nh ?? 0.68)));

  const roiScreenRect = {
    x: disp.bounds.x + Math.round(nx * disp.bounds.width),
    y: disp.bounds.y + Math.round(ny * disp.bounds.height),
    width: Math.round(nw * disp.bounds.width),
    height: Math.round(nh * disp.bounds.height),
  };

  let hidControl = false;
  let hidSummary = false;

  try {
    if (options?.hideControlWin) {
      if (
        controlWin &&
        !controlWin.isDestroyed() &&
        controlWin.isVisible() &&
        rectsOverlap(controlWin.getBounds(), roiScreenRect)
      ) {
        controlWin.hide();
        hidControl = true;
      }
    }
    // Always step Summary aside briefly if (and only if) the user dragged it over the Stash ROI
    if (
      summaryWin &&
      !summaryWin.isDestroyed() &&
      summaryWin.isVisible() &&
      rectsOverlap(summaryWin.getBounds(), roiScreenRect)
    ) {
      summaryWin.hide();
      hidSummary = true;
    }
    if (hidControl || hidSummary) {
      await new Promise((r) => setTimeout(r, 75));
    }

    const captureEpoch = overlayEpoch;
    const ritualCaptureEpoch = ritualOverlayEpoch;
    const sf = Math.max(1, Number(disp.scaleFactor) || 1);
    let reqW = Math.max(320, Math.round(disp.bounds.width * sf));
    let reqH = Math.max(240, Math.round(disp.bounds.height * sf));
    if (reqW > 3840 || reqH > 2160) {
      const capScale = Math.min(3840 / reqW, 2160 / reqH);
      reqW = Math.max(320, Math.round(reqW * capScale));
      reqH = Math.max(240, Math.round(reqH * capScale));
    }

    let sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: reqW, height: reqH },
    });
    if (!sources || sources.length === 0) {
      return { ok: false, error: 'Kein Bildschirm für die Erfassung gefunden.' };
    }
    let matched = matchScreenSourceForDisplay(sources, disp);
    let thumb = matched?.thumbnail;

    if (!thumb || thumb.isEmpty()) {
      sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: {
          width: Math.max(320, disp.bounds.width),
          height: Math.max(240, disp.bounds.height),
        },
      });
      matched = matchScreenSourceForDisplay(sources, disp);
      thumb = matched?.thumbnail;
    }

    if (!thumb || thumb.isEmpty()) {
      return { ok: false, error: 'Bildschirm-Capture lieferte ein leeres Bild.' };
    }

    const sz = thumb.getSize();
    const cx = Math.max(0, Math.min(sz.width - 16, Math.round(nx * sz.width)));
    const cy = Math.max(0, Math.min(sz.height - 16, Math.round(ny * sz.height)));
    const cw = Math.max(16, Math.min(sz.width - cx, Math.round(nw * sz.width)));
    const ch = Math.max(16, Math.min(sz.height - cy, Math.round(nh * sz.height)));

    // Zero-PNG raw BGRA bitmap transfer (~1 ms vs ~180 ms PNG encode + decode!), with exact byte-size guard
    const cropped = thumb.crop({ x: cx, y: cy, width: cw, height: ch });
    const cSz = cropped.getSize();
    const bw = cSz.width || cw;
    const bh = cSz.height || ch;
    const bgra = cropped.toBitmap();
    if (bgra && bgra.length === bw * bh * 4) {
      return {
        ok: true,
        bgra,
        width: bw,
        height: bh,
        format: 'bgra',
        captureEpoch,
        ritualCaptureEpoch,
        displayId: disp.id,
        hidControl,
      };
    }
    return {
      ok: true,
      dataUrl: cropped.toDataURL(),
      width: bw,
      height: bh,
      captureEpoch,
      ritualCaptureEpoch,
      displayId: disp.id,
      hidControl,
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Native Bildschirm-Erfassung fehlgeschlagen.' };
  } finally {
    if (hidControl && controlWin && !controlWin.isDestroyed()) {
      controlWin.showInactive();
    }
    if (hidSummary && summaryWin && !summaryWin.isDestroyed()) {
      summaryWin.showInactive();
    }
  }
});

ipcMain.handle('exilelens:capture-watch-thumb', async (_evt, norm, displayId) => {
  try {
    const disp = resolveTargetDisplay(displayId ?? config?.roi?.displayId);
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 320, height: 180 },
    });
    if (!sources || sources.length === 0) return { ok: false };
    const matched = matchScreenSourceForDisplay(sources, disp);
    const thumb = matched?.thumbnail;
    if (!thumb || thumb.isEmpty()) return { ok: false };

    const sz = thumb.getSize();
    const nx = Math.max(0, Math.min(0.98, Number(norm?.nx ?? config?.roi?.nx ?? 0.02)));
    const ny = Math.max(0, Math.min(0.98, Number(norm?.ny ?? config?.roi?.ny ?? 0.12)));
    const nw = Math.max(0.02, Math.min(1, Number(norm?.nw ?? config?.roi?.nw ?? 0.34)));
    const nh = Math.max(0.02, Math.min(1, Number(norm?.nh ?? config?.roi?.nh ?? 0.68)));

    const cx = Math.max(0, Math.min(sz.width - 4, Math.round(nx * sz.width)));
    const cy = Math.max(0, Math.min(sz.height - 4, Math.round(ny * sz.height)));
    const cw = Math.max(4, Math.min(sz.width - cx, Math.round(nw * sz.width)));
    const ch = Math.max(4, Math.min(sz.height - cy, Math.round(nh * sz.height)));

    const cropped = thumb.crop({ x: cx, y: cy, width: cw, height: ch });
    const cSz = cropped.getSize();
    return {
      ok: true,
      width: cSz.width,
      height: cSz.height,
      format: 'bgra',
      bitmapBase64: cropped.toBitmap().toString('base64'),
    };
  } catch {
    return { ok: false };
  }
});

ipcMain.handle('exilelens:report-stash-visibility', (_evt, isOpen, opts) => {
  const next = Boolean(isOpen);
  const restoreCachedTab = Boolean(opts && opts.restoreCachedTab);
  if (stashOpen !== next) {
    stashOpen = next;
    if (!next) {
      overlayEpoch++;
      liveOverlayItems = [];
      overlayCaptureMuted = false;
      summaryDismissedForSession = false;
      if (config?.summaryAutoShow) {
        summaryManualOverride = false;
      }
      if (overlayWin && !overlayWin.isDestroyed()) {
        overlayWin.webContents.send('exilelens:instant-hide', 'stash');
      }
    } else {
      overlayCaptureMuted = false;
      // Never flash ghost numbers from a previous tab when opening a different tab!
      liveOverlayItems =
        restoreCachedTab && Array.isArray(lastVerifiedLiveItems) && lastVerifiedLiveItems.length > 0
          ? lastVerifiedLiveItems
          : [];
      if (liveOverlayItems.length === 0 && overlayWin && !overlayWin.isDestroyed()) {
        overlayWin.webContents.send('exilelens:instant-hide', 'stash');
      }
    }
    syncOverlayWindowVisibility();
    broadcastState({ includeOverlay: true, includeScanner: true });
  } else if (
    next &&
    restoreCachedTab &&
    (overlayCaptureMuted || liveOverlayItems.length === 0) &&
    Array.isArray(lastVerifiedLiveItems) &&
    lastVerifiedLiveItems.length > 0
  ) {
    // CRITICAL Hover-Hide Recovery: restore overlay immediately when a transient item-hover tooltip
    // triggered instant-hide while stashOpen stayed true!
    overlayCaptureMuted = false;
    liveOverlayItems = lastVerifiedLiveItems;
    syncOverlayWindowVisibility();
    broadcastState({ includeOverlay: true, includeScanner: true });
  } else if (!next && liveOverlayItems.length > 0) {
    overlayEpoch++;
    liveOverlayItems = [];
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.webContents.send('exilelens:instant-hide', 'stash');
    }
    broadcastState({ includeOverlay: true, includeScanner: true });
  }
  return { stashOpen, overlayEpoch };
});

ipcMain.handle('exilelens:report-ritual-visibility', (_evt, isOpen, opts) => {
  const next = Boolean(isOpen);
  const restoreCached = Boolean(opts && opts.restoreCached);
  if (ritualOpen !== next) {
    ritualOpen = next;
    if (!next) {
      ritualOverlayEpoch++;
      liveRitualItems = [];
      ritualCaptureMuted = false;
      if (overlayWin && !overlayWin.isDestroyed()) {
        overlayWin.webContents.send('exilelens:instant-hide', 'ritual');
      }
    } else {
      ritualCaptureMuted = false;
      liveRitualItems =
        restoreCached && Array.isArray(lastVerifiedRitualItems) && lastVerifiedRitualItems.length > 0
          ? lastVerifiedRitualItems
          : [];
      if (liveRitualItems.length === 0 && overlayWin && !overlayWin.isDestroyed()) {
        overlayWin.webContents.send('exilelens:instant-hide', 'ritual');
      }
    }
    syncOverlayWindowVisibility();
    broadcastState({ includeOverlay: true, includeScanner: true });
  } else if (
    next &&
    restoreCached &&
    (ritualCaptureMuted || liveRitualItems.length === 0) &&
    Array.isArray(lastVerifiedRitualItems) &&
    lastVerifiedRitualItems.length > 0
  ) {
    ritualCaptureMuted = false;
    liveRitualItems = lastVerifiedRitualItems;
    syncOverlayWindowVisibility();
    broadcastState({ includeOverlay: true, includeScanner: true });
  } else if (!next && liveRitualItems.length > 0) {
    ritualOverlayEpoch++;
    liveRitualItems = [];
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.webContents.send('exilelens:instant-hide', 'ritual');
    }
    broadcastState({ includeOverlay: true, includeScanner: true });
  }
  return { ritualOpen, ritualOverlayEpoch };
});

ipcMain.on('exilelens:instant-hide-overlay', (_evt, zone) => {
  const target = zone === 'ritual' ? 'ritual' : zone === 'all' ? 'all' : 'stash';
  if (target === 'ritual' || target === 'all') {
    ritualOverlayEpoch++;
    ritualCaptureMuted = true;
    liveRitualItems = [];
  }
  if (target === 'stash' || target === 'all') {
    overlayEpoch++;
    overlayCaptureMuted = true;
    liveOverlayItems = [];
  }
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send('exilelens:instant-hide', target);
  }
});

ipcMain.handle('exilelens:set-overlay-capture-mute', (_evt, muted, zone) => {
  const next = Boolean(muted);
  const target = zone === 'ritual' ? 'ritual' : 'stash';
  if (target === 'ritual') {
    if (ritualCaptureMuted !== next) {
      ritualCaptureMuted = next;
      if (overlayWin && !overlayWin.isDestroyed()) {
        if (next) {
          overlayWin.webContents.send('exilelens:instant-hide', 'ritual');
        } else {
          overlayWin.webContents.send('exilelens:state', buildStatePayload({ includeFullPrices: false }));
        }
      }
    }
    return ritualCaptureMuted;
  }
  if (overlayCaptureMuted !== next) {
    overlayCaptureMuted = next;
    if (overlayWin && !overlayWin.isDestroyed()) {
      if (next) {
        overlayWin.webContents.send('exilelens:instant-hide', 'stash');
      } else {
        overlayWin.webContents.send('exilelens:state', buildStatePayload({ includeFullPrices: false }));
      }
    }
  }
  return overlayCaptureMuted;
});

ipcMain.handle('exilelens:open-roi-selector', (_evt, displayId, target) => {
  openRoiSelectorWindow(displayId, target);
  return true;
});

ipcMain.handle('exilelens:set-display', (_evt, displayId) => {
  const disp = resolveTargetDisplay(displayId);
  const nx = Number.isFinite(config.roi.nx) ? config.roi.nx : 0.02;
  const ny = Number.isFinite(config.roi.ny) ? config.roi.ny : 0.12;
  const nw = Number.isFinite(config.roi.nw) ? config.roi.nw : 0.34;
  const nh = Number.isFinite(config.roi.nh) ? config.roi.nh : 0.68;
  config.roi = {
    ...config.roi,
    displayId: disp.id,
    displayWidth: disp.bounds.width,
    displayHeight: disp.bounds.height,
    x: Math.round(nx * disp.bounds.width),
    y: Math.round(ny * disp.bounds.height),
    width: Math.round(nw * disp.bounds.width),
    height: Math.round(nh * disp.bounds.height),
  };
  if (config.ritualRoi) {
    const rnx = Number.isFinite(config.ritualRoi.nx) ? config.ritualRoi.nx : 0.05;
    const rny = Number.isFinite(config.ritualRoi.ny) ? config.ritualRoi.ny : 0.15;
    const rnw = Number.isFinite(config.ritualRoi.nw) ? config.ritualRoi.nw : 0.25;
    const rnh = Number.isFinite(config.ritualRoi.nh) ? config.ritualRoi.nh : 0.55;
    config.ritualRoi = {
      ...config.ritualRoi,
      displayId: disp.id,
      displayWidth: disp.bounds.width,
      displayHeight: disp.bounds.height,
      x: Math.round(rnx * disp.bounds.width),
      y: Math.round(rny * disp.bounds.height),
      width: Math.round(rnw * disp.bounds.width),
      height: Math.round(rnh * disp.bounds.height),
    };
  }
  overlayEpoch++;
  ritualOverlayEpoch++;
  liveOverlayItems = [];
  lastVerifiedLiveItems = [];
  liveRitualItems = [];
  lastVerifiedRitualItems = [];
  writeJsonSafe(paths.config, config);
  syncOverlayWindowBounds();
  syncSummaryWindowBounds();
  if (scannerWin && !scannerWin.isDestroyed()) {
    scannerWin.webContents.send('exilelens:reset-watcher', 'all');
  }
  broadcastState({ includeOverlay: true, includeScanner: true });
  return config.roi;
});

ipcMain.handle('exilelens:save-roi', (_evt, rect) => {
  const target = (rect?.target || roiSelectorTarget) === 'ritual' ? 'ritual' : 'stash';
  if (rect && rect.width >= 60 && rect.height >= 60) {
    const disp = resolveTargetDisplay(roiTargetDisplayId ?? config?.roi?.displayId);
    const vw = Math.max(1, Number(rect.viewportWidth) || disp.bounds.width);
    const vh = Math.max(1, Number(rect.viewportHeight) || disp.bounds.height);
    const nx = Number.isFinite(rect.nx) ? rect.nx : rect.x / vw;
    const ny = Number.isFinite(rect.ny) ? rect.ny : rect.y / vh;
    const nw = Number.isFinite(rect.nw) ? rect.nw : rect.width / vw;
    const nh = Number.isFinite(rect.nh) ? rect.nh : rect.height / vh;

    const normalizedBox = {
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

    if (target === 'ritual') {
      config.ritualRoi = normalizedBox;
      config.ritualEnabled = true;
      ritualOverlayEpoch++;
      ritualOpen = false;
      liveRitualItems = [];
      lastVerifiedRitualItems = [];
      lastScanStatus = `Ritualfenster gespeichert: ${normalizedBox.width} × ${normalizedBox.height} px.`;
      writeJsonSafe(paths.config, config);
      syncOverlayWindowBounds();
      if (scannerWin && !scannerWin.isDestroyed()) {
        scannerWin.webContents.send('exilelens:reset-watcher', 'ritual');
      }
      broadcastState({ includeOverlay: true, includeScanner: true });
    } else {
      config.roi = normalizedBox;
      overlayEpoch++;
      liveOverlayItems = [];
      lastVerifiedLiveItems = [];
      writeJsonSafe(paths.config, config);
      syncOverlayWindowBounds();
      if (scannerWin && !scannerWin.isDestroyed()) {
        scannerWin.webContents.send('exilelens:reset-watcher', 'stash');
      }
      broadcastState({ includeOverlay: true, includeScanner: true });
    }
  }
  if (roiWin && !roiWin.isDestroyed()) roiWin.close();
  return target === 'ritual' ? config.ritualRoi : config.roi;
});

ipcMain.handle('exilelens:clear-ritual-roi', () => {
  config.ritualRoi = null;
  ritualOverlayEpoch++;
  ritualOpen = false;
  ritualCaptureMuted = false;
  liveRitualItems = [];
  lastVerifiedRitualItems = [];
  lastScanStatus = 'Ritualfenster entfernt.';
  writeJsonSafe(paths.config, config);
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send('exilelens:instant-hide', 'ritual');
  }
  if (scannerWin && !scannerWin.isDestroyed()) {
    scannerWin.webContents.send('exilelens:reset-watcher', 'ritual');
  }
  syncOverlayWindowVisibility();
  broadcastState({ includeOverlay: true, includeScanner: true });
  return true;
});

ipcMain.handle('exilelens:toggle-ritual-enabled', (_evt, enabled) => {
  config.ritualEnabled = Boolean(enabled);
  if (!config.ritualEnabled) {
    ritualOverlayEpoch++;
    ritualOpen = false;
    ritualCaptureMuted = false;
    liveRitualItems = [];
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.webContents.send('exilelens:instant-hide', 'ritual');
    }
  }
  writeJsonSafe(paths.config, config);
  syncOverlayWindowVisibility();
  broadcastState({ includeOverlay: true, includeScanner: true });
  return config.ritualEnabled;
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
  summaryManualOverride = false;
  if (stashOpen) summaryDismissedForSession = true;
  if (summaryWin && !summaryWin.isDestroyed()) summaryWin.hide();
  broadcastState({ includeOverlay: false, includeScanner: false });
  return true;
});

ipcMain.handle('exilelens:toggle-summary-autoshow', (_evt, enabled) => {
  config.summaryAutoShow = Boolean(enabled);
  writeJsonSafe(paths.config, config);
  syncSummaryWindowVisibility();
  broadcastState({ includeOverlay: false, includeScanner: false });
  return config.summaryAutoShow;
});

ipcMain.handle('exilelens:reset-summary-position', () => {
  config.summaryPositionCustomized = false;
  syncSummaryWindowBounds();
  writeJsonSafe(paths.config, config);
  broadcastState({ includeOverlay: false, includeScanner: false });
  return config.summaryPosition;
});

ipcMain.handle('exilelens:toggle-overlay-enabled', (_evt, enabled) => {
  overlayEnabled = enabled === undefined ? !overlayEnabled : Boolean(enabled);
  syncOverlayWindowVisibility();
  if (typeof rebuildTrayMenu === 'function') rebuildTrayMenu();
  broadcastState({ includeOverlay: true, includeScanner: true });
  return overlayEnabled;
});

ipcMain.handle('exilelens:set-min-display-divine', (_evt, rawVal) => {
  const parsed = Number(rawVal);
  config.minDisplayDivine =
    Number.isFinite(parsed) && parsed > 0 ? Math.min(1000, Number(parsed.toFixed(3))) : 0;
  writeJsonSafe(paths.config, config);
  broadcastState({ includeOverlay: true, includeScanner: false });
  return config.minDisplayDivine;
});

ipcMain.handle('exilelens:set-league', async (_evt, rawLeague) => {
  const cleaned = String(rawLeague || '').trim();
  if (!cleaned || cleaned === '__auto__') {
    config.leagueOverride = null;
  } else if (/^[a-zA-Z0-9 _'-]{1,64}$/.test(cleaned)) {
    config.leagueOverride = cleaned;
  } else {
    return { ok: false, error: 'Ungültiger Liganame.' };
  }
  writeJsonSafe(paths.config, config);
  lastScanStatus = config.leagueOverride
    ? `Wechsle poe.ninja Liga auf „${config.leagueOverride}“...`
    : 'Wechsle auf automatische aktive PoE2-Liga...';
  broadcastState({ includeOverlay: false, includeScanner: false });
  await refreshPricesFromPoeNinja();
  return { ok: true, league: priceCache?.league || config.leagueOverride || null };
});

ipcMain.handle('exilelens:start-session', () => {
  const divRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
  const summary = buildOverOneDivineSummary(tabsCache, divRate);
  config.sessionBaseline = {
    startedAt: new Date().toISOString(),
    baselineDivine: Number(summary.grandTotalDivine || 0),
    league: priceCache?.league || null,
  };
  writeJsonSafe(paths.config, config);
  lastScanStatus = `Farming-Session gestartet (Startwert: ${summary.grandTotalDivine.toFixed(2).replace('.', ',')} div).`;
  broadcastState({ includeOverlay: false, includeScanner: false });
  return config.sessionBaseline;
});

ipcMain.handle('exilelens:reset-session', () => {
  config.sessionBaseline = null;
  writeJsonSafe(paths.config, config);
  lastScanStatus = 'Farming-Session beendet.';
  broadcastState({ includeOverlay: false, includeScanner: false });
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
ipcMain.handle('exilelens:trigger-ritual-scan', () =>
  triggerManualRitualScan({ forceShowOverlay: true })
);

ipcMain.handle('exilelens:scan-screenshot-file', async () => {
  if (isScanning || !scannerWin || scannerWin.isDestroyed()) return false;
  const pick = await dialog.showOpenDialog(controlWin || undefined, {
    title: 'PoE2 Stash-Screenshot zum Scannen wählen',
    properties: ['openFile'],
    filters: [{ name: 'Bilder', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  });
  if (pick.canceled || !pick.filePaths[0]) return false;

  const filePath = pick.filePaths[0];
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_SCREENSHOT_BYTES) {
      lastError = 'Screenshot-Datei ist zu groß (max. 25 MB erlaubt).';
      lastScanStatus = lastError;
      broadcastState({ includeOverlay: false, includeScanner: false });
      return false;
    }
  } catch {
    return false;
  }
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

function isAllowedIconUrl(urlStr) {
  try {
    const parsed = new URL(String(urlStr || ''));
    if (parsed.hostname === 'web.poecdn.com' && parsed.pathname.includes('//')) {
      parsed.pathname = parsed.pathname.replace(/\/{2,}/g, '/');
    }
    const isPoeNinja =
      parsed.protocol === 'https:' &&
      parsed.hostname === 'assets.poe.ninja' &&
      parsed.pathname.startsWith('/poe2/items/');
    const isPoeCdn =
      parsed.protocol === 'https:' &&
      parsed.hostname === 'web.poecdn.com' &&
      parsed.pathname.startsWith('/gen/image/');
    return { ok: isPoeNinja || isPoeCdn, isPoeCdn, safeUrl: parsed.toString() };
  } catch {
    return { ok: false, isPoeCdn: false, safeUrl: '' };
  }
}

const iconHostSemaphores = new Map();
function runWithIconHostSlot(hostKey, maxConcurrent, fn) {
  let state = iconHostSemaphores.get(hostKey);
  if (!state) {
    state = { active: 0, queue: [] };
    iconHostSemaphores.set(hostKey, state);
  }
  return new Promise((resolve, reject) => {
    const start = () => {
      state.active++;
      Promise.resolve()
        .then(fn)
        .then(resolve, reject)
        .finally(() => {
          state.active = Math.max(0, state.active - 1);
          const next = state.queue.shift();
          if (next) next();
        });
    };
    if (state.active < maxConcurrent) start();
    else state.queue.push(start);
  });
}

/**
 * Resilient disk-cached official PoE2 icon fetcher with in-flight deduplication,
 * per-host concurrency limiting (prevents web.poecdn.com 429 rate limits when loading
 * 500+ Unique icons), atomic disk writes, redirect host verification, 2 MB cap, and 429 backoff.
 */
ipcMain.handle('exilelens:fetch-icon-dataurl', async (_evt, rawUrl) => {
  try {
    const check = isAllowedIconUrl(rawUrl);
    if (!check.ok) return null;

    const { safeUrl, isPoeCdn } = check;
    const ext = isPoeCdn ? 'png' : 'webp';
    const mime = isPoeCdn ? 'image/png' : 'image/webp';
    const hash = crypto.createHash('sha1').update(safeUrl).digest('hex');
    const localFile = path.join(paths.iconsDir, `${hash}.${ext}`);

    if (fs.existsSync(localFile)) {
      const cached = fs.readFileSync(localFile);
      if (cached.length > 64 && cached.length <= MAX_ICON_BYTES) {
        return `data:${mime};base64,${cached.toString('base64')}`;
      }
    }

    if (pendingIconFetches.has(safeUrl)) {
      return pendingIconFetches.get(safeUrl);
    }

    const hostKey = isPoeCdn ? 'web.poecdn.com' : 'assets.poe.ninja';
    const maxConcurrent = isPoeCdn ? 4 : 16;

    const fetchPromise = runWithIconHostSlot(hostKey, maxConcurrent, async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        let retryDelayMs = 260 * (attempt + 1);
        try {
          const res = await fetch(safeUrl, {
            headers: { 'User-Agent': `ExileLens-PoE2-Desktop/${PKG_VERSION} (+https://poe.ninja/poe2)` },
            signal: controller.signal,
          });
          if (res.ok) {
            if (res.url && !isAllowedIconUrl(res.url).ok) {
              return null;
            }
            const contentLen = Number.parseInt(res.headers.get('content-length') || '0', 10);
            if (Number.isFinite(contentLen) && contentLen > MAX_ICON_BYTES) {
              return null;
            }
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > 64 && buf.length <= MAX_ICON_BYTES) {
              const tmpIcon = `${localFile}.tmp.${process.pid}.${Date.now()}`;
              try {
                fs.writeFileSync(tmpIcon, buf);
                fs.renameSync(tmpIcon, localFile);
              } catch {
                try {
                  if (fs.existsSync(tmpIcon)) fs.unlinkSync(tmpIcon);
                } catch {}
              }
              return `data:${mime};base64,${buf.toString('base64')}`;
            }
          }
          if (res.status === 404) return null;
          if (res.status === 429 || res.status === 503) {
            const ra = Number.parseInt(res.headers.get('retry-after') || '0', 10);
            retryDelayMs = Number.isFinite(ra) && ra > 0 && ra <= 5 ? ra * 1000 : 550 * (attempt + 1);
          }
        } catch {
          // Retry with backoff
        } finally {
          clearTimeout(timer);
        }
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, retryDelayMs));
        }
      }
      return null;
    });

    pendingIconFetches.set(safeUrl, fetchPromise);
    try {
      return await fetchPromise;
    } finally {
      pendingIconFetches.delete(safeUrl);
    }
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
      if (
        !crop ||
        typeof crop.dataUrl !== 'string' ||
        !crop.dataUrl.startsWith('data:image/') ||
        crop.dataUrl.length > MAX_OCR_DATAURL_CHARS
      ) {
        continue;
      }
      try {
        const res = await worker.recognize(crop.dataUrl);
        let digits = String(res?.data?.text || '').replace(/[^0-9]/g, '');
        if (!digits) {
          // Single-line fallback if PSM 8 returned empty
          await worker.setParameters({ tessedit_pageseg_mode: '7' });
          const res7 = await worker.recognize(crop.dataUrl);
          digits = String(res7?.data?.text || '').replace(/[^0-9]/g, '');
          await worker.setParameters({ tessedit_pageseg_mode: '8' });
        }
        if (crop.maxDigits && digits.length > crop.maxDigits) {
          digits = digits.slice(0, crop.maxDigits);
        }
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

  // Discard stale in-flight scans if the user switched tabs or closed the stash mid-scan!
  const isStaleEpoch =
    Number.isInteger(result?.scanEpoch) && result.scanEpoch !== overlayEpoch;
  const isClosedAbort =
    !result?.forceShowOverlay && !stashOpen && result?.watchMode !== 'file-test';
  if (isStaleEpoch || isClosedAbort) {
    liveOverlayItems = [];
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.webContents.send('exilelens:instant-hide', 'stash');
    }
    broadcastState({ includeOverlay: true, includeScanner: false });
    return false;
  }

  if (result && typeof result === 'object') {
    const resolvedDiagTabId =
      result.detectedTabId && tabsCache[result.detectedTabId] ? result.detectedTabId : activeTabId;
    const resolvedDiagTabLabel = tabsCache[resolvedDiagTabId]?.label || resolvedDiagTabId || 'Stash';
    const resolvedDiagSubTab = String(result.detectedSubTab || 'Standard').slice(0, 48);
    const previewUrl =
      typeof result.capturePreviewDataUrl === 'string' &&
      result.capturePreviewDataUrl.startsWith('data:image/')
        ? result.capturePreviewDataUrl
        : lastScanDiagnostics?.capturePreviewDataUrl || null;
    lastScanDiagnostics = {
      capturePreviewDataUrl: previewUrl,
      captureWidth: Number(result.captureWidth) || 0,
      captureHeight: Number(result.captureHeight) || 0,
      detectedSlotsCount: Number(result.detectedSlotsCount) || 0,
      matchedItemsCount: Array.isArray(result.items) ? result.items.length : 0,
      detectionPass: String(result.detectionPass || 'none'),
      templatesLoadedCount: Number(result.templatesLoadedCount) || 0,
      watchMode: String(result.watchMode || lastScanDiagnostics?.watchMode || 'native'),
      tabId: resolvedDiagTabId,
      tabLabel: resolvedDiagTabLabel,
      subTabKey: resolvedDiagSubTab,
      durationMs: Number(result.durationMs) || 0,
      scannedAt: new Date().toLocaleTimeString('de-DE'),
    };
  }

  if (!result || !result.ok) {
    lastError = result?.error || 'Lokale Erkennung fehlgeschlagen.';
    lastScanStatus = lastError;
    broadcastState({ includeOverlay: true, includeScanner: false });
    return false;
  }

  const items = Array.isArray(result.items) ? result.items : [];
  if (items.length === 0) {
    // Always clear live overlay so stale ghost tags never float over an empty tab
    liveOverlayItems = [];
    lastVerifiedLiveItems = [];
    lastError = null;
    const divRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
    let clearedGridLabel = null;

    // When an empty Quad (24x24) or Normal (12x12) Stash Tab is scanned, purge stale
    // ghost items from tabsCache.stash so Summary & Quad Stash accurately reflect 0 items!
    const stashTab = tabsCache?.stash;
    if (stashTab && stashTab.subTabs && typeof stashTab.subTabs === 'object') {
      const targetSubKey =
        result.emptyGridKind === 'quad'
          ? 'Quad 24×24'
          : result.emptyGridKind === 'normal'
            ? 'Normal 12×12'
            : activeTabId === 'stash' && Number(result.detectedSlotsCount) === 0
              ? stashTab.activeSubTab || 'Quad 24×24'
              : null;

      if (targetSubKey && stashTab.subTabs[targetSubKey]) {
        delete stashTab.subTabs[targetSubKey];
        const remainingKeys = Object.keys(stashTab.subTabs);
        stashTab.activeSubTab = remainingKeys[0] || 'Standard';
        if (remainingKeys.length === 0) {
          stashTab.items = [];
          stashTab.lastScannedAt = null;
        }
        rollUpTabTotals(stashTab, divRate);
        persistTabsCache();
        clearedGridLabel = targetSubKey;
      }
    }

    lastScanStatus = clearedGridLabel
      ? `Leerer ${clearedGridLabel}-Tab erkannt — gespeicherte Einträge & Summary bereinigt.`
      : result.message ||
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

  // Prevent double-counting (e.g., 24 -> 48 orbs) if this exact tab was previously saved
  // under a different tabId or subTabKey
  const prunedIds = pruneDuplicateTabSnapshots(tabsCache, tabId, subTabKey, items);
  for (const pid of prunedIds) {
    if (tabsCache[pid]) {
      rollUpTabTotals(tabsCache[pid], divRate);
    }
  }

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
  if (result.watchMode !== 'file-test') {
    liveOverlayItems = items;
    lastVerifiedLiveItems = items;
  }
  if (result.forceShowOverlay) {
    stashOpen = true;
    syncOverlayWindowVisibility();
  }
  persistTabsCache();

  const sec = ((result.durationMs || 0) / 1000).toFixed(1).replace('.', ',');
  const subDivTotal = (tab.subTabs[subTabKey].totalChaosValue || 0) / divRate;
  const subSuffix = subTabKey !== 'Standard' ? ` · ${subTabKey}` : '';
  lastError = null;
  lastScanStatus = `${tab.label}${subSuffix}: ${items.length} Items (${subDivTotal.toFixed(2).replace('.', ',')} div) in ${sec} s · gespeichert`;
  broadcastState({ includeOverlay: true, includeScanner: false });
  return true;
});

// Commit 2nd ROI (PoE2 Ritual Altar) scan strictly to the live Ritual overlay layer —
// NEVER mutates tabsCache, activeTabId, or Top 15 Stash Summary!
ipcMain.handle('exilelens:commit-ritual-scan', (_evt, result) => {
  isScanning = false;
  ritualCaptureMuted = false;
  clearScanWatchdog();

  const isStaleEpoch =
    Number.isInteger(result?.ritualScanEpoch) && result.ritualScanEpoch !== ritualOverlayEpoch;
  const isClosedAbort = !result?.forceShowOverlay && !ritualOpen;
  if (isStaleEpoch || isClosedAbort) {
    liveRitualItems = [];
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.webContents.send('exilelens:instant-hide', 'ritual');
    }
    broadcastState({ includeOverlay: true, includeScanner: false });
    return false;
  }

  if (result && typeof result === 'object') {
    const previewUrl =
      typeof result.capturePreviewDataUrl === 'string' &&
      result.capturePreviewDataUrl.startsWith('data:image/')
        ? result.capturePreviewDataUrl
        : lastScanDiagnostics?.capturePreviewDataUrl || null;
    lastScanDiagnostics = {
      capturePreviewDataUrl: previewUrl,
      captureWidth: Number(result.captureWidth) || 0,
      captureHeight: Number(result.captureHeight) || 0,
      detectedSlotsCount: Number(result.detectedSlotsCount) || 0,
      matchedItemsCount: Array.isArray(result.items) ? result.items.length : 0,
      detectionPass: String(result.detectionPass || 'none'),
      templatesLoadedCount: Number(result.templatesLoadedCount) || 0,
      watchMode: String(result.watchMode || 'ritual'),
      tabId: 'ritual-window',
      tabLabel: 'Ritual-Fenster',
      subTabKey: 'Ritual-Angebote',
      durationMs: Number(result.durationMs) || 0,
      scannedAt: new Date().toLocaleTimeString('de-DE'),
    };
  }

  if (!result || !result.ok) {
    lastError = result?.error || 'Ritual-Erkennung fehlgeschlagen.';
    lastScanStatus = lastError;
    broadcastState({ includeOverlay: true, includeScanner: false });
    return false;
  }

  const items = Array.isArray(result.items) ? result.items : [];
  liveRitualItems = items;
  if (items.length > 0) {
    lastVerifiedRitualItems = items;
  }
  if (result.forceShowOverlay) {
    ritualOpen = items.length > 0;
    syncOverlayWindowVisibility();
  }

  const divRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
  const totalDiv =
    items.reduce((sum, it) => sum + (Number(it.totalChaosValue) || 0), 0) / divRate;
  const sec = ((result.durationMs || 0) / 1000).toFixed(1).replace('.', ',');
  lastError = null;
  lastScanStatus =
    items.length > 0
      ? `Ritual-Fenster: ${items.length} Items (${totalDiv.toFixed(2).replace('.', ',')} div) in ${sec} s`
      : 'Ritual-Fenster: Keine bewerteten Items im 2. Bereich erkannt.';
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
  if (activeTabId === tabId) {
    overlayEpoch++;
    liveOverlayItems = [];
    lastVerifiedLiveItems = [];
  }
  persistTabsCache();
  broadcastState({ includeOverlay: true, includeScanner: false });
  return true;
});

ipcMain.handle('exilelens:clear-all-tabs', () => {
  tabsCache = createEmptyTabs();
  overlayEpoch++;
  liveOverlayItems = [];
  lastVerifiedLiveItems = [];
  lastError = null;
  lastScanStatus = 'Alle gespeicherten Tabs & Summary zurückgesetzt.';
  persistTabsCache();
  if (scannerWin && !scannerWin.isDestroyed()) {
    scannerWin.webContents.send('exilelens:reset-watcher');
  }
  broadcastState({ includeOverlay: true, includeScanner: false });
  return true;
});

// Auto-Updater IPC Handlers
ipcMain.handle('exilelens:save-updater-config', async (_evt, payload) => {
  const autoUpdateOnPush = Boolean(payload?.autoUpdateOnPush);
  const hasExplicitRepo = Object.prototype.hasOwnProperty.call(payload || {}, 'repo');
  const hasExplicitBranch = Object.prototype.hasOwnProperty.call(payload || {}, 'branch');

  if (!hasExplicitRepo && !hasExplicitBranch) {
    config.updater = {
      ...config.updater,
      autoUpdateOnPush,
    };
    writeJsonSafe(paths.config, config);
    broadcastState({ includeOverlay: false, includeScanner: false });
    if (autoUpdateOnPush) {
      await runGitUpdateCheck({ autoInstallIfEnabled: true });
    }
    return { ok: true };
  }

  const repoRaw = String(hasExplicitRepo ? payload?.repo || '' : config?.updater?.repo || '').trim();
  const branchRaw = String(
    hasExplicitBranch ? payload?.branch || 'main' : config?.updater?.branch || 'main'
  ).trim() || 'main';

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
