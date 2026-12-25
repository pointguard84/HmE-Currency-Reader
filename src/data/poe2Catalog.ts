import type {
  ExchangeCategory,
  ItemIconKind,
  PriceSnapshot,
  SavedStashTab,
  SpecialTabId,
} from '../types/poe2';

export interface SpecialTabDefinition {
  id: SpecialTabId;
  label: string;
  shortLabel: string;
  description: string;
  poeNinjaTypes: ExchangeCategory[];
  gridCols: number;
  gridRows: number;
}

export const SPECIAL_TABS: SpecialTabDefinition[] = [
  {
    id: 'currency',
    label: 'Currency Tab',
    shortLabel: 'Currency',
    description: 'Divine, Chaos, Exalted, Mirror & Crafting-Orbs',
    poeNinjaTypes: ['Currency'],
    gridCols: 6,
    gridRows: 3,
  },
  {
    id: 'abyss',
    label: 'Abyss Tab',
    shortLabel: 'Abyss',
    description: 'Preserved Bones, Ancient Bones & Abyssal Omens',
    poeNinjaTypes: ['Abyss'],
    gridCols: 5,
    gridRows: 2,
  },
  {
    id: 'jewels',
    label: 'Jewels & Socketables',
    shortLabel: 'Jewels',
    description: 'Soul Cores, Runes & Idols',
    poeNinjaTypes: ['SoulCores', 'Runes', 'Idols'],
    gridCols: 5,
    gridRows: 2,
  },
  {
    id: 'delirium',
    label: 'Delirium Tab',
    shortLabel: 'Delirium',
    description: 'Distilled Emotions & Simulacrum Splinters',
    poeNinjaTypes: ['Delirium'],
    gridCols: 5,
    gridRows: 2,
  },
  {
    id: 'essence',
    label: 'Essence Tab',
    shortLabel: 'Essences',
    description: 'Greater, Perfect & Corrupted Essences',
    poeNinjaTypes: ['Essences'],
    gridCols: 5,
    gridRows: 2,
  },
  {
    id: 'fragments',
    label: 'Breach & Fragments',
    shortLabel: 'Fragments',
    description: 'Breachstones, Crisis Fragments, Reliquary Keys & Tablets',
    poeNinjaTypes: ['Fragments', 'Breach'],
    gridCols: 4,
    gridRows: 2,
  },
  {
    id: 'ritual',
    label: 'Ritual & Expedition',
    shortLabel: 'Ritual',
    description: 'Crafting Omens, Exotic Coinage & Artifacts',
    poeNinjaTypes: ['Ritual', 'Expedition'],
    gridCols: 4,
    gridRows: 2,
  },
  {
    id: 'gems',
    label: 'Uncut Gems & Lineage',
    shortLabel: 'Gems',
    description: 'Uncut Skill/Spirit Gems & Lineage Support Gems',
    poeNinjaTypes: ['UncutGems', 'LineageSupportGems'],
    gridCols: 4,
    gridRows: 2,
  },
];

export const POE2_EXCHANGE_CATEGORIES: ExchangeCategory[] = [
  'Currency',
  'Fragments',
  'Abyss',
  'Essences',
  'Runes',
  'SoulCores',
  'Delirium',
  'Breach',
  'Ritual',
  'Expedition',
  'UncutGems',
  'LineageSupportGems',
  'Idols',
];

export function normalizeItemKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function inferIconMeta(
  name: string,
  category: string
): { tabId: SpecialTabId; iconKind: ItemIconKind; accentColor: string } {
  const lower = name.toLowerCase();
  const cat = category.toLowerCase();

  if (lower.includes('mirror')) return { tabId: 'currency', iconKind: 'orb-mirror', accentColor: '#F4E4BC' };
  if (lower.includes('divine')) return { tabId: 'currency', iconKind: 'orb-divine', accentColor: '#E5C07B' };
  if (lower.includes('chaos')) return { tabId: 'currency', iconKind: 'orb-chaos', accentColor: '#C89B3C' };
  if (lower.includes('vaal')) return { tabId: 'currency', iconKind: 'orb-crimson', accentColor: '#D9534F' };
  if (lower.includes('jeweller')) return { tabId: 'gems', iconKind: 'jeweller-orb', accentColor: '#E8C56E' };
  if (cat.includes('abyss') || lower.includes('jawbone') || lower.includes('collarbone') || lower.includes('cranium') || lower.includes('rib') || lower.includes('abyss')) {
    return { tabId: 'abyss', iconKind: lower.includes('eye') || lower.includes('cranium') ? 'abyss-eye' : 'abyss-bone', accentColor: '#57C98A' };
  }
  if (cat.includes('delirium') || lower.includes('distilled') || lower.includes('simulacrum')) {
    return { tabId: 'delirium', iconKind: 'delirium-vial', accentColor: '#C7966B' };
  }
  if (cat.includes('essence') || lower.includes('essence')) {
    return { tabId: 'essence', iconKind: 'essence-crystal', accentColor: '#6B9CE8' };
  }
  if (cat.includes('soulcore') || lower.includes('soul core')) {
    return { tabId: 'jewels', iconKind: 'soulcore', accentColor: '#D6A44B' };
  }
  if (cat.includes('rune') || lower.includes('rune')) {
    return { tabId: 'jewels', iconKind: 'rune', accentColor: '#A6B5C9' };
  }
  if (lower.includes('diamond') || lower.includes('prism of belief')) {
    return { tabId: 'jewels', iconKind: 'jewel-diamond', accentColor: '#E6D6A8' };
  }
  if (lower.includes('sapphire')) return { tabId: 'jewels', iconKind: 'jewel-sapphire', accentColor: '#5B9BE6' };
  if (lower.includes('ruby')) return { tabId: 'jewels', iconKind: 'jewel-ruby', accentColor: '#E05A5A' };
  if (lower.includes('emerald')) return { tabId: 'jewels', iconKind: 'jewel-emerald', accentColor: '#4CC983' };
  if (cat.includes('idol') || lower.includes('jewel') || lower.includes('idol')) {
    return { tabId: 'jewels', iconKind: 'jewel-diamond', accentColor: '#D6B978' };
  }
  if (cat.includes('breach') || lower.includes('breach')) {
    return { tabId: 'fragments', iconKind: 'breach-stone', accentColor: '#B872C9' };
  }
  if (cat.includes('fragment') || lower.includes('fragment') || lower.includes('audience') || lower.includes('tablet') || lower.includes('waystone') || lower.includes('key')) {
    return { tabId: 'fragments', iconKind: 'fragment-crest', accentColor: '#C9A26B' };
  }
  if (cat.includes('ritual') || cat.includes('expedition') || lower.includes('omen') || lower.includes('logbook') || lower.includes('coinage') || lower.includes('artifact')) {
    return { tabId: 'ritual', iconKind: 'omen-scroll', accentColor: '#E5B85C' };
  }
  if (cat.includes('gem') || lower.includes('uncut') || lower.includes('gem')) {
    return { tabId: 'gems', iconKind: lower.includes('support') ? 'gem-support' : 'gem-skill', accentColor: '#5EB8E5' };
  }
  return { tabId: 'currency', iconKind: 'orb-gold', accentColor: '#D6B16A' };
}

export function buildEmptyPriceSnapshot(): PriceSnapshot {
  return {
    league: 'Lädt aktuelle Liga...',
    leagues: [],
    divineToChaos: 1,
    exaltedToChaos: 1,
    prices: {},
    fetchedAt: null,
    source: 'empty',
    offlineFallback: false,
  };
}

export function createEmptyStashTab(tabId: SpecialTabId): SavedStashTab {
  const def = SPECIAL_TABS.find((t) => t.id === tabId) ?? SPECIAL_TABS[0];
  return {
    tabId,
    label: def.label,
    items: [],
    totalChaosValue: 0,
    totalDivineValue: 0,
    itemCount: 0,
    stackCount: 0,
    lastScannedAt: null,
    scanSource: 'none',
    autoSaved: false,
  };
}

export function buildEmptySavedTabs(): Record<SpecialTabId, SavedStashTab> {
  return {
    currency: createEmptyStashTab('currency'),
    abyss: createEmptyStashTab('abyss'),
    jewels: createEmptyStashTab('jewels'),
    delirium: createEmptyStashTab('delirium'),
    essence: createEmptyStashTab('essence'),
    fragments: createEmptyStashTab('fragments'),
    ritual: createEmptyStashTab('ritual'),
    gems: createEmptyStashTab('gems'),
  };
}
