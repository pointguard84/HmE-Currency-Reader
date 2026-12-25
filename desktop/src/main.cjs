'use strict';

const {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  Tray,
} = require('electron');
const fs = require('fs');
const path = require('path');
const { fetchPoeNinjaSnapshot, normalizeKey } = require('./poeNinja.cjs');

const SPECIAL_TABS = [
  { id: 'currency', label: 'Currency Tab', shortLabel: 'Currency' },
  { id: 'abyss', label: 'Abyss Tab', shortLabel: 'Abyss' },
  { id: 'jewels', label: 'Jewels & Socketables', shortLabel: 'Jewels' },
  { id: 'delirium', label: 'Delirium Tab', shortLabel: 'Delirium' },
  { id: 'essence', label: 'Essence Tab', shortLabel: 'Essences' },
  { id: 'fragments', label: 'Breach & Fragments', shortLabel: 'Fragments' },
  { id: 'ritual', label: 'Ritual & Expedition', shortLabel: 'Ritual' },
  { id: 'gems', label: 'Uncut Gems & Lineage', shortLabel: 'Gems' },
];

function loadDefaultServerUrl() {
  try {
    const p = path.join(__dirname, '..', 'config.default.json');
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (parsed && typeof parsed.recognitionServerUrl === 'string' && parsed.recognitionServerUrl.startsWith('http')) {
        return parsed.recognitionServerUrl.replace(/\/+$/, '');
      }
    }
  } catch {
    // ignore
  }
  return 'http://localhost:3000';
}

function getDataPaths() {
  const dir = path.join(app.getPath('userData'), 'ExileLensCache');
  fs.mkdirSync(dir, { recursive: true });
  return {
    config: path.join(dir, 'config.json'),
    prices: path.join(dir, 'price-cache.json'),
    tabs: path.join(dir, 'tabs-cache.json'),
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
      items: [],
      totalChaosValue: 0,
      itemCount: 0,
      stackCount: 0,
      lastScannedAt: null,
    };
  }
  return out;
}

let paths;
let config;
let priceCache;
let tabsCache;
let activeTabId = 'currency';
let overlayVisible = true;
let isScanning = false;

let overlayWin = null;
let summaryWin = null;
let roiWin = null;
let controlWin = null;
let tray = null;

function broadcastState() {
  const payload = {
    config,
    priceCache,
    tabsCache,
    activeTabId,
    overlayVisible,
    isScanning,
    specialTabs: SPECIAL_TABS,
  };
  for (const win of [overlayWin, summaryWin, controlWin]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('exilelens:state', payload);
    }
  }
}

function recalculateTabsFromPrices() {
  const prices = priceCache?.prices || {};
  for (const tab of Object.values(tabsCache)) {
    let tabTotal = 0;
    let stackSum = 0;
    tab.items = (tab.items || []).map((item) => {
      const entry = prices[normalizeKey(item.name)];
      const unitChaos = entry ? entry.chaosValue : item.unitChaosValue || 0;
      const totalChaos = Number((unitChaos * item.quantity).toFixed(2));
      tabTotal += totalChaos;
      stackSum += item.quantity;
      return {
        ...item,
        unitChaosValue: unitChaos,
        totalChaosValue: totalChaos,
        iconUrl: entry?.iconUrl || item.iconUrl,
      };
    });
    tab.totalChaosValue = Number(tabTotal.toFixed(2));
    tab.itemCount = tab.items.length;
    tab.stackCount = stackSum;
  }
  writeJsonSafe(paths.tabs, tabsCache);
}

async function refreshPricesFromPoeNinja() {
  try {
    const snap = await fetchPoeNinjaSnapshot(config.leagueOverride || null);
    priceCache = snap;
    writeJsonSafe(paths.prices, priceCache);
    recalculateTabsFromPrices();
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
  overlayWin.webContents.on('did-finish-load', () => {
    broadcastState();
  });
}

function createSummaryWindow() {
  const pos = config.summaryPosition || { x: 960, y: 120 };
  summaryWin = new BrowserWindow({
    x: pos.x,
    y: pos.y,
    width: 440,
    height: 580,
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

  summaryWin.webContents.on('did-finish-load', () => {
    broadcastState();
  });
}

function toggleSummaryWindow() {
  if (!summaryWin || summaryWin.isDestroyed()) {
    createSummaryWindow();
  }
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
    width: 980,
    height: 680,
    minWidth: 780,
    minHeight: 540,
    title: 'ExileLens — PoE2 Desktop Overlay',
    backgroundColor: '#0C0D10',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  controlWin.setMenuBarVisibility(false);
  controlWin.loadFile(path.join(__dirname, 'control.html'));
  controlWin.webContents.on('did-finish-load', () => {
    broadcastState();
  });
  controlWin.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      controlWin.hide();
    }
  });
}

function createSystemTray() {
  // Simple gold icon generated inline via SVG data URL
  const svgIcon =
    'data:image/svg+xml;base64,' +
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#13151C"/><circle cx="16" cy="16" r="10" fill="none" stroke="#C89B3C" stroke-width="2.5"/><circle cx="16" cy="16" r="3.5" fill="#E5C07B"/></svg>'
    ).toString('base64');
  tray = new Tray(nativeImage.createFromDataURL(svgIcon));
  tray.setToolTip('ExileLens — PoE2 Overlay');

  const buildMenu = () =>
    Menu.buildFromTemplate([
      { label: 'Steuerung öffnen', click: () => createControlWindow() },
      { label: `Top-20 Summary (${config.hotkey})`, click: () => toggleSummaryWindow() },
      { label: 'Erfassungsbereich (ROI) wählen', click: () => openRoiSelectorWindow() },
      { label: 'Bereich jetzt scannen', click: () => triggerOverlayScan() },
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

function triggerOverlayScan() {
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send('exilelens:trigger-scan');
  }
}

async function recognizeCroppedRoi(base64Png) {
  if (isScanning) return { skipped: true };
  isScanning = true;
  broadcastState();

  try {
    const serverUrl = config.recognitionServerUrl || loadDefaultServerUrl();
    const res = await fetch(`${serverUrl}/api/recognize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: base64Png,
        mimeType: 'image/png',
        hintTabId: activeTabId,
        league: priceCache?.league || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }

    const tabId = data.detectedTabId && tabsCache[data.detectedTabId] ? data.detectedTabId : activeTabId;
    const roi = config.roi;
    const prices = priceCache?.prices || {};

    const items = (Array.isArray(data.items) ? data.items : []).map((item, idx) => {
      const entry = prices[normalizeKey(item.name)];
      const unitChaos = entry ? entry.chaosValue : item.unitChaosValue || 0;
      const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
      const totalChaos = Number((unitChaos * qty).toFixed(2));
      return {
        slotId: item.slotId || `slot-${idx}`,
        name: entry?.name || item.name,
        quantity: qty,
        unitChaosValue: unitChaos,
        totalChaosValue: totalChaos,
        confidence: item.confidence || 0.96,
        iconUrl: entry?.iconUrl || item.iconUrl,
        // Convert ROI-relative % into absolute screen px for pixel-perfect game overlay placement
        screenX: Math.round(roi.x + (item.xPct / 100) * roi.width),
        screenY: Math.round(roi.y + (item.yPct / 100) * roi.height),
        screenW: Math.max(24, Math.round((item.wPct / 100) * roi.width)),
        screenH: Math.max(24, Math.round((item.hPct / 100) * roi.height)),
      };
    });

    const totalChaosValue = Number(items.reduce((s, i) => s + i.totalChaosValue, 0).toFixed(2));
    tabsCache[tabId] = {
      ...tabsCache[tabId],
      items,
      totalChaosValue,
      itemCount: items.length,
      stackCount: items.reduce((s, i) => s + i.quantity, 0),
      lastScannedAt: new Date().toISOString(),
    };
    activeTabId = tabId;
    writeJsonSafe(paths.tabs, tabsCache);
    return { ok: true, tabId, count: items.length };
  } catch (err) {
    console.error('[ExileLens] Recognition error:', err.message);
    return { ok: false, error: err.message };
  } finally {
    isScanning = false;
    broadcastState();
  }
}

app.whenReady().then(async () => {
  paths = getDataPaths();
  const display = screen.getPrimaryDisplay().bounds;

  config = readJsonSafe(paths.config, {
    roi: {
      x: Math.round(display.width * 0.02),
      y: Math.round(display.height * 0.12),
      width: Math.round(display.width * 0.34),
      height: Math.round(display.height * 0.68),
    },
    hotkey: 'F9',
    summaryPosition: { x: Math.max(40, display.width - 480), y: 90 },
    autoScanOnChange: true,
    leagueOverride: null,
    recognitionServerUrl: loadDefaultServerUrl(),
  });

  priceCache = readJsonSafe(paths.prices, {
    league: 'Lädt...',
    leagues: [],
    divineToChaos: 1,
    prices: {},
    fetchedAt: null,
    offlineFallback: false,
  });

  tabsCache = { ...createEmptyTabs(), ...readJsonSafe(paths.tabs, {}) };

  createOverlayWindow();
  createSummaryWindow();
  createControlWindow();
  createSystemTray();
  registerSummaryHotkey(config.hotkey);

  await refreshPricesFromPoeNinja();
  setInterval(refreshPricesFromPoeNinja, 60 * 60 * 1000); // Hourly auto-update
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

// IPC Handlers
ipcMain.handle('exilelens:get-state', () => ({
  config,
  priceCache,
  tabsCache,
  activeTabId,
  overlayVisible,
  isScanning,
  specialTabs: SPECIAL_TABS,
}));

ipcMain.handle('exilelens:get-screen-source', async () => {
  const sources = await desktopCapturer.getSources({ types: ['screen'] });
  return sources[0] ? sources[0].id : null;
});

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
    writeJsonSafe(paths.config, config);
    broadcastState();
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

ipcMain.handle('exilelens:select-tab', (_evt, tabId) => {
  if (tabsCache[tabId]) {
    activeTabId = tabId;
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

ipcMain.handle('exilelens:trigger-scan', () => {
  triggerOverlayScan();
  return true;
});

ipcMain.handle('exilelens:scan-roi-image', async (_evt, base64Png) => {
  return recognizeCroppedRoi(base64Png);
});

ipcMain.handle('exilelens:clear-tab', (_evt, tabId) => {
  if (tabsCache[tabId]) {
    tabsCache[tabId] = {
      ...tabsCache[tabId],
      items: [],
      totalChaosValue: 0,
      itemCount: 0,
      stackCount: 0,
      lastScannedAt: null,
    };
    writeJsonSafe(paths.tabs, tabsCache);
    broadcastState();
  }
  return true;
});
