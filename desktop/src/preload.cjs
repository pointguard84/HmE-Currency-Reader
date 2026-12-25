'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('exileLensDesktop', {
  getState: () => ipcRenderer.invoke('exilelens:get-state'),
  getScreenSourceId: () => ipcRenderer.invoke('exilelens:get-screen-source'),
  openRoiSelector: () => ipcRenderer.invoke('exilelens:open-roi-selector'),
  saveRoi: (rect) => ipcRenderer.invoke('exilelens:save-roi', rect),
  cancelRoi: () => ipcRenderer.invoke('exilelens:cancel-roi'),
  setHotkey: (accelerator) => ipcRenderer.invoke('exilelens:set-hotkey', accelerator),
  toggleSummary: () => ipcRenderer.invoke('exilelens:toggle-summary'),
  closeSummary: () => ipcRenderer.invoke('exilelens:close-summary'),
  selectTab: (tabId) => ipcRenderer.invoke('exilelens:select-tab', tabId),
  toggleAutoScan: (enabled) => ipcRenderer.invoke('exilelens:toggle-autoscan', enabled),
  refreshPrices: () => ipcRenderer.invoke('exilelens:refresh-prices'),
  triggerScan: () => ipcRenderer.invoke('exilelens:trigger-scan'),
  scanRoiImage: (base64Png) => ipcRenderer.invoke('exilelens:scan-roi-image', base64Png),
  clearTab: (tabId) => ipcRenderer.invoke('exilelens:clear-tab', tabId),
  onState: (cb) => ipcRenderer.on('exilelens:state', (_evt, state) => cb(state)),
  onTriggerScan: (cb) => ipcRenderer.on('exilelens:trigger-scan', () => cb()),
});
