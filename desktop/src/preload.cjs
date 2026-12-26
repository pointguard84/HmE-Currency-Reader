'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('exileLensDesktop', {
  getState: () => ipcRenderer.invoke('exilelens:get-state'),
  openRoiSelector: (displayId) => ipcRenderer.invoke('exilelens:open-roi-selector', displayId),
  setDisplay: (displayId) => ipcRenderer.invoke('exilelens:set-display', displayId),
  saveRoi: (rect) => ipcRenderer.invoke('exilelens:save-roi', rect),
  cancelRoi: () => ipcRenderer.invoke('exilelens:cancel-roi'),
  setHotkey: (accelerator) => ipcRenderer.invoke('exilelens:set-hotkey', accelerator),
  toggleSummary: () => ipcRenderer.invoke('exilelens:toggle-summary'),
  closeSummary: () => ipcRenderer.invoke('exilelens:close-summary'),
  selectTab: (tabId, subTabKey) => ipcRenderer.invoke('exilelens:select-tab', tabId, subTabKey),
  toggleAutoScan: (enabled) => ipcRenderer.invoke('exilelens:toggle-autoscan', enabled),
  refreshPrices: () => ipcRenderer.invoke('exilelens:refresh-prices'),
  triggerScan: () => ipcRenderer.invoke('exilelens:trigger-scan'),
  scanScreenshotFile: () => ipcRenderer.invoke('exilelens:scan-screenshot-file'),
  getScreenSourceId: (displayId) => ipcRenderer.invoke('exilelens:get-screen-source-id', displayId),
  captureRoiNative: (norm, displayId, options) =>
    ipcRenderer.invoke('exilelens:capture-roi-native', norm, displayId, options),
  captureWatchThumb: (norm, displayId) => ipcRenderer.invoke('exilelens:capture-watch-thumb', norm, displayId),
  reportStashVisibility: (isOpen) => ipcRenderer.invoke('exilelens:report-stash-visibility', isOpen),
  setOverlayCaptureMute: (muted) => ipcRenderer.invoke('exilelens:set-overlay-capture-mute', muted),
  instantHideOverlay: () => ipcRenderer.send('exilelens:instant-hide-overlay'),
  fetchIconDataUrl: (url) => ipcRenderer.invoke('exilelens:fetch-icon-dataurl', url),
  ocrDigitsBatch: (crops) => ipcRenderer.invoke('exilelens:ocr-digits-batch', crops),
  commitLocalScan: (result) => ipcRenderer.invoke('exilelens:commit-local-scan', result),
  reportScanStatus: (status) => ipcRenderer.invoke('exilelens:report-scan-status', status),
  clearTab: (tabId, subTabKey) => ipcRenderer.invoke('exilelens:clear-tab', tabId, subTabKey),
  clearAllTabs: () => ipcRenderer.invoke('exilelens:clear-all-tabs'),
  saveUpdaterConfig: (cfg) => ipcRenderer.invoke('exilelens:save-updater-config', cfg),
  checkGitUpdate: () => ipcRenderer.invoke('exilelens:check-git-update'),
  installGitUpdate: () => ipcRenderer.invoke('exilelens:install-git-update'),
  onState: (cb) => ipcRenderer.on('exilelens:state', (_evt, state) => cb(state)),
  onInstantHide: (cb) => ipcRenderer.on('exilelens:instant-hide', () => cb()),
  onRunLocalScan: (cb) => ipcRenderer.on('exilelens:run-local-scan', (_evt, payload) => cb(payload)),
  onResetWatcher: (cb) => ipcRenderer.on('exilelens:reset-watcher', () => cb()),
});
