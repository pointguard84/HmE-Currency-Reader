export type SpecialTabId =
  | 'currency'
  | 'abyss'
  | 'jewels'
  | 'delirium'
  | 'essence'
  | 'fragments'
  | 'ritual'
  | 'gems';

export type ExchangeCategory =
  | 'Currency'
  | 'Fragments'
  | 'Abyss'
  | 'Essences'
  | 'Runes'
  | 'SoulCores'
  | 'Delirium'
  | 'Breach'
  | 'Ritual'
  | 'Expedition'
  | 'UncutGems'
  | 'LineageSupportGems'
  | 'Idols';

export interface LeagueInfo {
  id: string;
  name: string;
  isChallenge: boolean;
  isHardcore: boolean;
  isSsf: boolean;
}

export interface PriceEntry {
  id: string;
  name: string;
  category: string;
  tabId: SpecialTabId;
  chaosValue: number;
  divineValue: number;
  change7d: number;
  iconUrl?: string;
  iconKind: ItemIconKind;
  accentColor: string;
  updatedAt: string;
}

export interface PriceSnapshot {
  league: string;
  leagues: LeagueInfo[];
  divineToChaos: number;
  exaltedToChaos: number;
  prices: Record<string, PriceEntry>;
  fetchedAt: string | null;
  source: 'live' | 'server-cache' | 'local-cache' | 'empty';
  offlineFallback: boolean;
  errorMessage?: string;
}

export type ItemIconKind =
  | 'orb-gold'
  | 'orb-chaos'
  | 'orb-divine'
  | 'orb-mirror'
  | 'orb-crimson'
  | 'orb-azure'
  | 'orb-silver'
  | 'abyss-bone'
  | 'abyss-eye'
  | 'jewel-sapphire'
  | 'jewel-ruby'
  | 'jewel-emerald'
  | 'jewel-diamond'
  | 'rune'
  | 'soulcore'
  | 'delirium-vial'
  | 'essence-crystal'
  | 'breach-stone'
  | 'fragment-crest'
  | 'omen-scroll'
  | 'gem-skill'
  | 'gem-support'
  | 'jeweller-orb';

export interface StashSlotItem {
  slotId: string;
  name: string;
  quantity: number;
  xPct: number; // 0..100 within ROI
  yPct: number; // 0..100 within ROI
  wPct: number; // 0..100 within ROI
  hPct: number; // 0..100 within ROI
  confidence: number; // 0..1
  verified: boolean;
  needsReview: boolean;
  unitChaosValue: number;
  totalChaosValue: number;
  category: string;
  iconKind: ItemIconKind;
  accentColor: string;
  iconUrl?: string;
}

export interface SavedStashTab {
  tabId: SpecialTabId;
  label: string;
  items: StashSlotItem[];
  totalChaosValue: number;
  totalDivineValue: number;
  itemCount: number;
  stackCount: number;
  lastScannedAt: string | null;
  scanSource: 'live-capture' | 'screenshot' | 'auto-tab' | 'manual' | 'none';
  autoSaved: boolean;
}

export interface RoiRect {
  x: number; // percentage 0..100
  y: number; // percentage 0..100
  width: number; // percentage 10..100
  height: number; // percentage 10..100
}

export interface HotkeyConfig {
  key: string; // e.g. 'F9', 's', 'o'
  code: string; // e.g. 'F9', 'KeyS'
  altKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

export interface SummaryPosition {
  x: number;
  y: number;
}

export interface AppSettings {
  roi: RoiRect;
  hotkey: HotkeyConfig;
  summaryPosition: SummaryPosition;
  autoRefreshMinutes: number;
  autoUpdateOnTabOpen: boolean;
  strictVerificationThreshold: number; // default 0.95
  minChaosOverlayThreshold: number; // default 0
  selectedLeagueOverride: string | null;
  simulateOfflineMode: boolean;
}

export interface TopItemSummaryRow {
  name: string;
  totalQuantity: number;
  unitChaosValue: number;
  totalChaosValue: number;
  totalDivineValue: number;
  tabs: string[];
  category: string;
  iconKind: ItemIconKind;
  accentColor: string;
  iconUrl?: string;
}

export interface PortfolioSummary {
  totalChaosValue: number;
  totalDivineValue: number;
  divineToChaos: number;
  totalTabsSaved: number;
  totalDistinctItems: number;
  totalStacks: number;
  topItems: TopItemSummaryRow[];
}

export interface RawRecognizedItem {
  slotId?: string;
  name: string;
  quantity: number | string;
  xPct: number;
  yPct: number;
  wPct?: number;
  hPct?: number;
  confidence?: number;
}
