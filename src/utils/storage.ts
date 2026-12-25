import type { AppSettings, PriceSnapshot, SavedStashTab, SpecialTabId } from '../types/poe2';
import { buildEmptyPriceSnapshot, buildEmptySavedTabs } from '../data/poe2Catalog';
import { clampRoiRect, DEFAULT_SETTINGS, STORAGE_KEYS } from './valuation';

function safeReadJson<T>(key: string): T | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadCachedPrices(): PriceSnapshot {
  const cached = safeReadJson<PriceSnapshot>(STORAGE_KEYS.PRICES);
  if (cached && cached.prices && Object.keys(cached.prices).length > 0) {
    return {
      ...cached,
      source: 'local-cache',
    };
  }
  return buildEmptyPriceSnapshot();
}

export function saveCachedPrices(snapshot: PriceSnapshot): void {
  if (Object.keys(snapshot.prices).length === 0) return;
  safeWriteJson(STORAGE_KEYS.PRICES, snapshot);
}

export function loadSavedTabs(): Record<SpecialTabId, SavedStashTab> {
  const cached = safeReadJson<Record<SpecialTabId, SavedStashTab>>(STORAGE_KEYS.TABS);
  const empty = buildEmptySavedTabs();
  if (!cached || typeof cached !== 'object') {
    return empty;
  }
  return {
    ...empty,
    ...cached,
  };
}

export function saveCachedTabs(tabs: Record<SpecialTabId, SavedStashTab>): void {
  safeWriteJson(STORAGE_KEYS.TABS, tabs);
}

export function loadSettings(): AppSettings {
  const cached = safeReadJson<Partial<AppSettings>>(STORAGE_KEYS.SETTINGS);
  if (!cached) return DEFAULT_SETTINGS;

  return {
    ...DEFAULT_SETTINGS,
    ...cached,
    roi: cached.roi ? clampRoiRect(cached.roi) : DEFAULT_SETTINGS.roi,
    hotkey: cached.hotkey ? { ...DEFAULT_SETTINGS.hotkey, ...cached.hotkey } : DEFAULT_SETTINGS.hotkey,
    summaryPosition: cached.summaryPosition
      ? {
          x: Number(cached.summaryPosition.x) || DEFAULT_SETTINGS.summaryPosition.x,
          y: Number(cached.summaryPosition.y) || DEFAULT_SETTINGS.summaryPosition.y,
        }
      : DEFAULT_SETTINGS.summaryPosition,
  };
}

export function saveSettings(settings: AppSettings): void {
  safeWriteJson(STORAGE_KEYS.SETTINGS, settings);
}
