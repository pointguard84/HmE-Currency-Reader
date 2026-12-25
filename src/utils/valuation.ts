import type {
  AppSettings,
  HotkeyConfig,
  PortfolioSummary,
  PriceEntry,
  PriceSnapshot,
  RawRecognizedItem,
  RoiRect,
  SavedStashTab,
  SpecialTabId,
  StashSlotItem,
  SummaryPosition,
  TopItemSummaryRow,
} from '../types/poe2';
import { inferIconMeta, normalizeItemKey, SPECIAL_TABS } from '../data/poe2Catalog';

export const STORAGE_KEYS = {
  PRICES: 'exilelens_price_cache_v2',
  TABS: 'exilelens_tabs_cache_v2',
  SETTINGS: 'exilelens_settings_v1',
} as const;

export const DEFAULT_ROI: RoiRect = {
  x: 2,
  y: 2,
  width: 96,
  height: 96,
};

export const DEFAULT_HOTKEY: HotkeyConfig = {
  key: 'F9',
  code: 'F9',
  altKey: false,
  ctrlKey: false,
  shiftKey: false,
  metaKey: false,
};

export const DEFAULT_SETTINGS: AppSettings = {
  roi: DEFAULT_ROI,
  hotkey: DEFAULT_HOTKEY,
  summaryPosition: { x: 860, y: 84 },
  autoRefreshMinutes: 60,
  autoUpdateOnTabOpen: true,
  strictVerificationThreshold: 0.95,
  minChaosOverlayThreshold: 0,
  selectedLeagueOverride: null,
  simulateOfflineMode: false,
};

/**
 * Formats a Chaos value compactly for the small bottom badge on each item icon.
 */
export function formatChaosCompact(chaosValue: number): string {
  if (!Number.isFinite(chaosValue) || chaosValue <= 0) return '0c';
  if (chaosValue < 1) {
    return `${chaosValue.toFixed(1)}c`;
  }
  if (chaosValue < 10) {
    const rounded = Number(chaosValue.toFixed(1));
    return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}c`;
  }
  if (chaosValue < 1000) {
    return `${Math.round(chaosValue)}c`;
  }
  if (chaosValue < 100000) {
    return `${(chaosValue / 1000).toFixed(1)}k c`;
  }
  return `${Math.round(chaosValue / 1000)}k c`;
}

export function formatChaosFull(chaosValue: number): string {
  if (!Number.isFinite(chaosValue) || chaosValue <= 0) return '0 c';
  if (chaosValue < 10) {
    return `${chaosValue.toLocaleString('de-DE', {
      minimumFractionDigits: chaosValue < 1 ? 2 : 1,
      maximumFractionDigits: 2,
    })} c`;
  }
  return `${Math.round(chaosValue).toLocaleString('de-DE')} c`;
}

export function formatDivineValue(chaosValue: number, divineToChaos: number): string {
  const safeRate = divineToChaos > 0 ? divineToChaos : 1;
  const div = chaosValue / safeRate;
  if (!Number.isFinite(div) || div <= 0) return '0,0 div';
  return `${div.toLocaleString('de-DE', {
    minimumFractionDigits: div >= 100 ? 1 : 2,
    maximumFractionDigits: 2,
  })} div`;
}

/**
 * Strictly sanitizes stack quantities from OCR / Vision recognition to prevent count errors.
 * Fixes common OCR digit substitutions (O->0, l/I->1, S->5) and enforces positive integer >= 1.
 */
export function parseStackQuantity(raw: number | string | undefined | null): {
  quantity: number;
  wasCorrected: boolean;
} {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 1) {
      return { quantity: 1, wasCorrected: true };
    }
    const rounded = Math.round(raw);
    return { quantity: Math.min(rounded, 999999), wasCorrected: rounded !== raw };
  }

  if (typeof raw === 'string') {
    const cleaned = raw
      .trim()
      .replace(/[Oo]/g, '0')
      .replace(/[Il|]/g, '1')
      .replace(/[Ss]/g, '5')
      .replace(/[,.\s]/g, '');
    const parsed = Number.parseInt(cleaned, 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      return { quantity: 1, wasCorrected: true };
    }
    return {
      quantity: Math.min(parsed, 999999),
      wasCorrected: cleaned !== raw.trim(),
    };
  }

  return { quantity: 1, wasCorrected: true };
}

/**
 * Simple normalized Levenshtein similarity (0..1) for exact catalog reconciliation.
 */
export function stringSimilarity(a: string, b: string): number {
  const s1 = normalizeItemKey(a);
  const s2 = normalizeItemKey(b);
  if (s1 === s2) return 1;
  if (!s1.length || !s2.length) return 0;

  const matrix: number[][] = Array.from({ length: s1.length + 1 }, () =>
    new Array<number>(s2.length + 1).fill(0)
  );
  for (let i = 0; i <= s1.length; i++) matrix[i][0] = i;
  for (let j = 0; j <= s2.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= s1.length; i++) {
    for (let j = 1; j <= s2.length; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }

  const maxLen = Math.max(s1.length, s2.length);
  return 1 - matrix[s1.length][s2.length] / maxLen;
}

export function matchCatalogPrice(
  itemName: string,
  prices: Record<string, PriceEntry>
): { entry: PriceEntry | null; matchScore: number } {
  const key = normalizeItemKey(itemName);
  if (prices[key]) {
    return { entry: prices[key], matchScore: 1 };
  }

  let bestEntry: PriceEntry | null = null;
  let bestScore = 0;

  for (const entry of Object.values(prices)) {
    const score = stringSimilarity(itemName, entry.name);
    if (score > bestScore) {
      bestScore = score;
      bestEntry = entry;
    }
  }

  if (bestEntry && bestScore >= 0.82) {
    return { entry: bestEntry, matchScore: bestScore };
  }
  return { entry: null, matchScore: bestScore };
}

export function reconcileRecognizedItems(
  rawItems: RawRecognizedItem[],
  prices: Record<string, PriceEntry>,
  strictThreshold = 0.95
): StashSlotItem[] {
  return rawItems.map((raw, index) => {
    const { quantity, wasCorrected } = parseStackQuantity(raw.quantity);
    const { entry, matchScore } = matchCatalogPrice(raw.name, prices);
    const rawConfidence =
      typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)
        ? Math.max(0, Math.min(1, raw.confidence))
        : 0.96;

    const effectiveConfidence = Number(
      (rawConfidence * (entry ? matchScore : 0.72) * (wasCorrected ? 0.92 : 1)).toFixed(3)
    );
    const unitChaos = entry?.chaosValue ?? 0;
    const totalChaos = Number((unitChaos * quantity).toFixed(2));
    const canonicalName = entry?.name ?? raw.name.trim();
    const fallbackMeta = inferIconMeta(canonicalName, entry?.category ?? 'Currency');

    return {
      slotId: raw.slotId ?? `scan-slot-${index}`,
      name: canonicalName,
      quantity,
      xPct: Math.max(0, Math.min(96, Number(raw.xPct) || 0)),
      yPct: Math.max(0, Math.min(96, Number(raw.yPct) || 0)),
      wPct: Math.max(4, Math.min(30, Number(raw.wPct) || 12)),
      hPct: Math.max(4, Math.min(35, Number(raw.hPct) || 18)),
      confidence: effectiveConfidence,
      verified: effectiveConfidence >= strictThreshold && entry !== null,
      needsReview: effectiveConfidence < strictThreshold || entry === null || wasCorrected,
      unitChaosValue: unitChaos,
      totalChaosValue: totalChaos,
      category: entry?.category ?? 'Unbekannt',
      iconKind: entry?.iconKind ?? fallbackMeta.iconKind,
      accentColor: entry?.accentColor ?? fallbackMeta.accentColor,
      iconUrl: entry?.iconUrl,
    };
  });
}

/**
 * Re-prices all saved tabs whenever poe.ninja prices update hourly or manually.
 */
export function recalculateSavedTabs(
  tabs: Record<SpecialTabId, SavedStashTab>,
  priceSnapshot: PriceSnapshot
): Record<SpecialTabId, SavedStashTab> {
  const divineRate = priceSnapshot.divineToChaos > 0 ? priceSnapshot.divineToChaos : 1;
  const updated = { ...tabs };

  for (const tabDef of SPECIAL_TABS) {
    const tab = tabs[tabDef.id];
    if (!tab) continue;

    const nextItems = tab.items.map((item) => {
      const { entry } = matchCatalogPrice(item.name, priceSnapshot.prices);
      const unitChaosValue = entry ? entry.chaosValue : item.unitChaosValue;
      const totalChaosValue = Number((unitChaosValue * item.quantity).toFixed(2));
      return {
        ...item,
        unitChaosValue,
        totalChaosValue,
        iconUrl: entry?.iconUrl ?? item.iconUrl,
        category: entry?.category ?? item.category,
      };
    });

    const totalChaosValue = Number(
      nextItems.reduce((sum, item) => sum + item.totalChaosValue, 0).toFixed(2)
    );

    updated[tabDef.id] = {
      ...tab,
      items: nextItems,
      totalChaosValue,
      totalDivineValue: Number((totalChaosValue / divineRate).toFixed(2)),
      itemCount: nextItems.length,
      stackCount: nextItems.reduce((sum, item) => sum + item.quantity, 0),
    };
  }

  return updated;
}

/**
 * Computes the grand total across all saved Special Tabs and the Top 20 most valuable items.
 */
export function computePortfolioSummary(
  tabs: Record<SpecialTabId, SavedStashTab>,
  divineToChaos: number,
  limit = 20,
  filterTabId: SpecialTabId | 'all' = 'all'
): PortfolioSummary {
  const safeDivineRate = divineToChaos > 0 ? divineToChaos : 1;
  const aggregated = new Map<string, TopItemSummaryRow>();

  const tabList = Object.values(tabs).filter((tab) =>
    filterTabId === 'all' ? true : tab.tabId === filterTabId
  );

  let totalChaosValue = 0;
  let totalStacks = 0;
  let totalTabsSaved = 0;

  for (const tab of tabList) {
    if (tab.items.length > 0) {
      totalTabsSaved += 1;
    }
    for (const item of tab.items) {
      if (item.quantity <= 0) continue;
      const itemTotal = Number((item.unitChaosValue * item.quantity).toFixed(2));
      totalChaosValue += itemTotal;
      totalStacks += item.quantity;

      const key = normalizeItemKey(item.name);
      const existing = aggregated.get(key);
      if (existing) {
        existing.totalQuantity += item.quantity;
        existing.totalChaosValue = Number((existing.totalChaosValue + itemTotal).toFixed(2));
        existing.totalDivineValue = Number((existing.totalChaosValue / safeDivineRate).toFixed(2));
        if (!existing.tabs.includes(tab.label)) {
          existing.tabs.push(tab.label);
        }
      } else {
        aggregated.set(key, {
          name: item.name,
          totalQuantity: item.quantity,
          unitChaosValue: item.unitChaosValue,
          totalChaosValue: itemTotal,
          totalDivineValue: Number((itemTotal / safeDivineRate).toFixed(2)),
          tabs: [tab.label],
          category: item.category,
          iconKind: item.iconKind,
          accentColor: item.accentColor,
          iconUrl: item.iconUrl,
        });
      }
    }
  }

  const sortedTop = Array.from(aggregated.values())
    .sort((a, b) => b.totalChaosValue - a.totalChaosValue || b.totalQuantity - a.totalQuantity)
    .slice(0, limit);

  const roundedGrandTotal = Number(totalChaosValue.toFixed(2));

  return {
    totalChaosValue: roundedGrandTotal,
    totalDivineValue: Number((roundedGrandTotal / safeDivineRate).toFixed(2)),
    divineToChaos: safeDivineRate,
    totalTabsSaved,
    totalDistinctItems: aggregated.size,
    totalStacks,
    topItems: sortedTop,
  };
}

export function formatHotkeyLabel(hotkey: HotkeyConfig): string {
  const parts: string[] = [];
  if (hotkey.ctrlKey) parts.push('Ctrl');
  if (hotkey.altKey) parts.push('Alt');
  if (hotkey.shiftKey) parts.push('Shift');
  if (hotkey.metaKey) parts.push('Meta');

  const keyLabel =
    hotkey.key === ' '
      ? 'Space'
      : hotkey.key.length === 1
        ? hotkey.key.toUpperCase()
        : hotkey.key;

  if (!['Control', 'Alt', 'Shift', 'Meta'].includes(hotkey.key)) {
    parts.push(keyLabel);
  }
  return parts.join(' + ') || 'F9';
}

export interface KeyEventLike {
  key: string;
  code: string;
  altKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  targetTagName?: string;
  isContentEditable?: boolean;
}

export function matchesHotkey(event: KeyEventLike, hotkey: HotkeyConfig): boolean {
  const tag = (event.targetTagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.isContentEditable) {
    return false;
  }
  if (
    event.altKey !== hotkey.altKey ||
    event.ctrlKey !== hotkey.ctrlKey ||
    event.shiftKey !== hotkey.shiftKey ||
    event.metaKey !== hotkey.metaKey
  ) {
    return false;
  }
  return (
    event.code === hotkey.code ||
    event.key.toLowerCase() === hotkey.key.toLowerCase()
  );
}

export function clampSummaryPosition(
  pos: SummaryPosition,
  boxWidth: number,
  boxHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 12
): SummaryPosition {
  const maxX = Math.max(margin, viewportWidth - boxWidth - margin);
  const maxY = Math.max(margin, viewportHeight - boxHeight - margin);
  return {
    x: Math.round(Math.max(margin, Math.min(maxX, pos.x))),
    y: Math.round(Math.max(margin, Math.min(maxY, pos.y))),
  };
}

export function clampRoiRect(rect: RoiRect): RoiRect {
  const width = Math.max(15, Math.min(100, Number(rect.width) || 50));
  const height = Math.max(15, Math.min(100, Number(rect.height) || 50));
  const x = Math.max(0, Math.min(100 - width, Number(rect.x) || 0));
  const y = Math.max(0, Math.min(100 - height, Number(rect.y) || 0));
  return {
    x: Number(x.toFixed(1)),
    y: Number(y.toFixed(1)),
    width: Number(width.toFixed(1)),
    height: Number(height.toFixed(1)),
  };
}
