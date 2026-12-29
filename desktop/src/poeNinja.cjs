'use strict';

const POE_NINJA_USER_AGENT = 'ExileLens-PoE2-Desktop/2.18.0 (+https://poe.ninja/poe2)';
const TRUSTED_ICON_HOSTS = new Set(['assets.poe.ninja', 'web.poecdn.com', 'poe.ninja']);
const ALLOWED_LEAGUE_RE = /^[a-zA-Z0-9 _'-]{1,64}$/;
const ALLOWED_CATEGORY_RE = /^[a-zA-Z0-9_-]{2,48}$/;

/**
 * Complete Special Tab & Stash Tab taxonomy for Path of Exile 2.
 * Each Special Tab supports multiple automatic Sub-Tabs (e.g. Runes / Soul Cores / Idols,
 * Uncut Gems / Lineage Support Gems, Unique Flasks / Charms, Normal 12x12 & Quad 24x24).
 */
const SPECIAL_TABS = [
  { id: 'currency', label: 'Currency Tab', shortLabel: 'Currency', subTabs: ['Standard'] },
  { id: 'fragments', label: 'Fragments Tab', shortLabel: 'Fragments', subTabs: ['Fragments', 'Tablets', 'Pinnacle'] },
  { id: 'augments', label: 'Augments Tab', shortLabel: 'Augments', subTabs: ['Runes', 'Soul Cores', 'Idols'] },
  { id: 'gems', label: 'Gems Tab', shortLabel: 'Gems', subTabs: ['Uncut Gems', 'Lineage Gems'] },
  { id: 'breach', label: 'Breach Tab', shortLabel: 'Breach', subTabs: ['Catalysts & Splinters'] },
  { id: 'ritual', label: 'Ritual Tab', shortLabel: 'Ritual', subTabs: ['Omens & Audience'] },
  { id: 'abyss', label: 'Abyss Tab', shortLabel: 'Abyss', subTabs: ['Bones & Currencies'] },
  { id: 'delirium', label: 'Delirium Tab', shortLabel: 'Delirium', subTabs: ['Emotions & Simulacrum'] },
  { id: 'essence', label: 'Essence Tab', shortLabel: 'Essence', subTabs: ['Essences'] },
  { id: 'expedition', label: 'Expedition Tab', shortLabel: 'Expedition', subTabs: ['Verisium & Logbooks'] },
  { id: 'flask', label: 'Flask & Charm Tab', shortLabel: 'Flask', subTabs: ['Unique Flasks', 'Charms'] },
  { id: 'stash', label: 'Normal / Quad Stash', shortLabel: 'Stash / Quad', subTabs: ['Normal 12×12', 'Quad 24×24'] },
];

/** Active poe.ninja PoE2 Exchange overview categories */
const CORE_EXCHANGE_CATEGORIES = [
  'Currency',
  'Fragments',
  'Runes',
  'SoulCores',
  'Idols',
  'UncutGems',
  'LineageSupportGems',
  'Breach',
  'Ritual',
  'Abyss',
  'Delirium',
  'Essences',
  'Expedition',
  'Verisium',
];

/**
 * Forward-compatible future-league discovery probes.
 * Whenever a new PoE2 league adds new exchange tabs on poe.ninja, ExileLens
 * automatically detects non-empty responses and indexes their icons & prices.
 */
const FUTURE_LEAGUE_EXCHANGE_PROBES = [
  'Talismans',
  'Catalysts',
  'Augments',
  'Socketables',
  'Tablets',
  'PrecursorTablets',
  'Waystones',
  'Ultimatum',
  'Incursion',
  'Sanctum',
  'Mirage',
  'Omens',
  'DistilledEmotions',
  'Logbooks',
  'Flasks',
  'Charms',
];

/** Active poe.ninja PoE2 Stash Item overview categories (Flasks, Charms, Jewels, Tablets & ALL Uniques) */
const STASH_ITEM_CATEGORIES = [
  { type: 'UniqueFlasks', tabId: 'flask', subTab: 'Unique Flasks', aspect: 'tall' },
  { type: 'UniqueCharms', tabId: 'flask', subTab: 'Charms', aspect: 'square' },
  { type: 'UniqueJewels', tabId: 'stash', subTab: 'Unique Jewels', aspect: 'square' },
  { type: 'UniqueTablets', tabId: 'fragments', subTab: 'Tablets', aspect: 'square' },
  { type: 'PrecursorTablets', tabId: 'fragments', subTab: 'Tablets', aspect: 'square' },
  { type: 'UniqueAccessories', tabId: 'stash', subTab: 'Unique Accessories', aspect: 'auto' },
  { type: 'UniqueArmours', tabId: 'stash', subTab: 'Unique Armours', aspect: 'auto' },
  { type: 'UniqueWeapons', tabId: 'stash', subTab: 'Unique Weapons', aspect: 'auto' },
];

/**
 * Decodes PoE2 inventory grid dimensions { w, h } embedded in web.poecdn.com/gen/image/<b64>/...
 * URLs so 2x1 Belts (Headhunter, Mageblood), 2x3 Body Armours, 2x4 2H Weapons, 1x3/1x4 Wands,
 * 2x2 Helmets/Gloves/Boots, and 1x1 Rings/Amulets map into exact aspect-matched template buckets.
 */
function parsePoecdnGridDims(iconUrl, fallbackAspect = 'square') {
  const defaultAspect = fallbackAspect && fallbackAspect !== 'auto' ? fallbackAspect : 'square';
  if (!iconUrl || typeof iconUrl !== 'string') {
    return { gridW: 1, gridH: defaultAspect === 'tall' ? 2 : 1, aspect: defaultAspect };
  }
  const m = iconUrl.match(/\/gen\/image\/([A-Za-z0-9+/=_-]{8,})\//);
  if (m) {
    try {
      const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
      const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
      const raw = Buffer.from(b64 + pad, 'base64').toString('utf8');
      const parsed = JSON.parse(raw);
      const meta = Array.isArray(parsed) && parsed.length >= 3 && typeof parsed[2] === 'object' ? parsed[2] : null;
      const w = Number(meta?.w);
      const h = Number(meta?.h);
      if (Number.isInteger(w) && Number.isInteger(h) && w >= 1 && w <= 2 && h >= 1 && h <= 4) {
        let aspect = 'square';
        if (w === 2 && h === 1) aspect = 'wide';
        else if (w === 1 && h === 2) aspect = 'tall';
        else if (w === 1 && h >= 3) aspect = 'tallNarrow';
        else if (w === 2 && h === 3) aspect = 'tall2x3';
        else if (w === 2 && h >= 4) aspect = 'tall2x4';
        else aspect = 'square'; // 1x1 or 2x2
        return { gridW: w, gridH: h, aspect };
      }
    } catch {
      // Fall through to default aspect
    }
  }
  return { gridW: 1, gridH: defaultAspect === 'tall' ? 2 : 1, aspect: defaultAspect };
}

const SPECIAL_BASE_PREFIX_RE = /\b(runemastered|runeforged|desecrated|foulborn)\b/i;

/**
 * Decides whether a candidate poe.ninja stash overview entry should replace an existing entry
 * sharing the same normalized item name (e.g. standard "Tabula Rasa Garment" vs rare
 * "Tabula Rasa Runeforged Garment" outlier listings).
 */
function shouldReplaceStashEntry(existing, candidate) {
  if (!existing) return true;
  if (!candidate) return false;
  const exCorrupted = Boolean(existing.corrupted);
  const caCorrupted = Boolean(candidate.corrupted);
  if (exCorrupted !== caCorrupted) return !caCorrupted;

  const exSpecial = SPECIAL_BASE_PREFIX_RE.test(String(existing.baseType || ''));
  const caSpecial = SPECIAL_BASE_PREFIX_RE.test(String(candidate.baseType || ''));
  if (exSpecial !== caSpecial) return !caSpecial;

  const exCount = Number(existing.listingCount) || 0;
  const caCount = Number(candidate.listingCount) || 0;
  if (caCount !== exCount) return caCount > exCount;

  return false;
}

function normalizeKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function sanitizeIconUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('/poe2/items/')) return `https://assets.poe.ninja${trimmed}`;
  if (trimmed.startsWith('/')) return `https://poe.ninja${trimmed}`;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:') return undefined;
    if (!TRUSTED_ICON_HOSTS.has(u.hostname)) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

function mapCategoryToTabId(category, itemName = '') {
  const c = String(category || '').toLowerCase();
  const n = String(itemName || '').toLowerCase();

  if (c === 'currency') return { tabId: 'currency', subTab: 'Standard' };
  if (c === 'uniquetablets' || c === 'tablets' || c === 'precursortablets') {
    return { tabId: 'fragments', subTab: 'Tablets' };
  }
  if (
    c === 'expedition' ||
    c === 'logbooks' ||
    c === 'verisium' ||
    n.endsWith("'s saga") ||
    n.includes('expedition') ||
    n.includes('logbook') ||
    n.includes('verisium')
  ) {
    return { tabId: 'expedition', subTab: 'Verisium & Logbooks' };
  }
  if (c === 'fragments' || c === 'waystones') {
    return { tabId: 'fragments', subTab: c === 'fragments' ? 'Fragments' : category };
  }
  if (c === 'runes') {
    if (n.includes('warding rune') || n.includes('aldur') || n.includes('rune of ')) {
      return { tabId: 'augments', subTab: 'Warding & Special Runes' };
    }
    return { tabId: 'augments', subTab: 'Runes' };
  }
  if (c === 'soulcores') return { tabId: 'augments', subTab: 'Soul Cores' };
  if (c === 'idols' || c === 'talismans' || c === 'augments' || c === 'socketables') {
    return { tabId: 'augments', subTab: c === 'idols' ? 'Idols' : category };
  }
  if (c === 'uncutgems') return { tabId: 'gems', subTab: 'Uncut Gems' };
  if (c === 'lineagesupportgems') return { tabId: 'gems', subTab: 'Lineage Gems' };
  if (c === 'breach' || c === 'catalysts') return { tabId: 'breach', subTab: 'Catalysts & Splinters' };
  if (c === 'ritual' || c === 'omens') return { tabId: 'ritual', subTab: 'Omens & Audience' };
  if (c === 'abyss') return { tabId: 'abyss', subTab: 'Bones & Currencies' };
  if (c === 'delirium' || c === 'distilledemotions') return { tabId: 'delirium', subTab: 'Emotions & Simulacrum' };
  if (c === 'essences') return { tabId: 'essence', subTab: 'Essences' };
  if (c === 'uniqueflasks' || c === 'flasks') return { tabId: 'flask', subTab: 'Unique Flasks' };
  if (c === 'uniquecharms' || c === 'charms') return { tabId: 'flask', subTab: 'Charms' };
  if (c === 'uniquejewels' || c === 'jewels') return { tabId: 'stash', subTab: 'Unique Jewels' };
  if (c === 'uniqueaccessories') return { tabId: 'stash', subTab: 'Unique Accessories' };
  if (c === 'uniquearmours') return { tabId: 'stash', subTab: 'Unique Armours' };
  if (c === 'uniqueweapons') return { tabId: 'stash', subTab: 'Unique Weapons' };

  // Fallback heuristics for dynamically discovered future-league items
  if (n.includes('flask')) return { tabId: 'flask', subTab: 'Unique Flasks' };
  if (n.includes('charm')) return { tabId: 'flask', subTab: 'Charms' };
  if (n.includes('tablet')) return { tabId: 'fragments', subTab: 'Tablets' };
  if (n.includes('essence')) return { tabId: 'essence', subTab: 'Essences' };
  if (n.includes('catalyst') || n.includes('breach')) return { tabId: 'breach', subTab: 'Catalysts & Splinters' };
  if (n.includes('omen')) return { tabId: 'ritual', subTab: 'Omens & Audience' };
  if (n.includes('rune') || n.includes('soul core') || n.includes('idol')) return { tabId: 'augments', subTab: 'Runes' };
  if (n.includes('gem')) return { tabId: 'gems', subTab: 'Uncut Gems' };
  return { tabId: 'stash', subTab: category || 'Sonstige' };
}

async function fetchJson(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': POE_NINJA_USER_AGENT,
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function selectActiveLeague(leagues) {
  if (!Array.isArray(leagues) || leagues.length === 0) return 'Standard';
  const scChallenge = leagues.find((l) => {
    const n = String(l.name || l.id || '').toLowerCase();
    return (
      n !== 'standard' &&
      n !== 'hardcore' &&
      n !== 'early access' &&
      !n.includes('hardcore') &&
      !n.startsWith('hc ') &&
      !n.includes('ssf') &&
      !n.includes('solo')
    );
  });
  return (scChallenge || leagues[0]).id || (scChallenge || leagues[0]).name || 'Standard';
}

function resolvePrimaryToChaos(payload, fallbackDivineToChaos = 1) {
  const lines = Array.isArray(payload?.lines) ? payload.lines : [];
  const primary = String(payload?.core?.primary || 'divine').toLowerCase();
  const rates = payload?.core?.rates || {};
  let primaryToChaos = null;

  if (primary === 'chaos') {
    primaryToChaos = 1;
  } else if (typeof rates.chaos === 'number' && rates.chaos > 0) {
    primaryToChaos = rates.chaos;
  } else {
    const chaosLine = lines.find((l) => String(l.id || '').toLowerCase() === 'chaos');
    if (chaosLine && chaosLine.primaryValue > 0) {
      primaryToChaos = 1 / chaosLine.primaryValue;
    }
  }

  if (!primaryToChaos || !Number.isFinite(primaryToChaos)) {
    primaryToChaos = primary === 'divine' ? fallbackDivineToChaos : 1;
  }

  const divineToChaos =
    primary === 'divine'
      ? primaryToChaos
      : rates.divine > 0
        ? primaryToChaos / rates.divine
        : fallbackDivineToChaos;

  return {
    primaryToChaos,
    divineToChaos: Number(Math.max(1, divineToChaos).toFixed(2)),
  };
}

function parseOverview(payload, category, fallbackDivineToChaos = 1) {
  const lines = Array.isArray(payload?.lines) ? payload.lines : [];
  const itemsMeta = Array.isArray(payload?.items) ? payload.items : [];
  const coreItems = Array.isArray(payload?.core?.items) ? payload.core.items : [];

  const metaById = new Map();
  for (const m of [...coreItems, ...itemsMeta]) {
    if (m && m.id) metaById.set(m.id, m);
  }

  const { primaryToChaos, divineToChaos } = resolvePrimaryToChaos(payload, fallbackDivineToChaos);

  const entries = [];
  for (const line of lines) {
    const meta = metaById.get(line.id);
    const name = String(meta?.name || line.name || '').trim();
    if (!name || typeof line.primaryValue !== 'number' || !Number.isFinite(line.primaryValue)) {
      continue;
    }
    const chaosValue = Number((line.primaryValue * primaryToChaos).toFixed(4));
    const mapped = mapCategoryToTabId(category, name);
    entries.push({
      id: line.id || normalizeKey(name),
      name,
      category,
      tabId: mapped.tabId,
      subTab: mapped.subTab,
      aspect: 'square',
      chaosValue,
      divineValue: Number((chaosValue / Math.max(1, divineToChaos)).toFixed(4)),
      iconUrl: sanitizeIconUrl(meta?.image),
      change7d: Number((line.sparkline?.totalChange || 0).toFixed(1)),
    });
  }

  return { entries, divineToChaos };
}

function parseStashItemOverview(payload, descriptor, fallbackDivineToChaos = 1) {
  const lines = Array.isArray(payload?.lines) ? payload.lines : [];
  const { primaryToChaos, divineToChaos } = resolvePrimaryToChaos(payload, fallbackDivineToChaos);

  const entries = [];
  for (const line of lines) {
    const name = String(line?.name || '').trim();
    const rawVal =
      typeof line?.primaryValue === 'number' && Number.isFinite(line.primaryValue)
        ? line.primaryValue
        : null;
    if (!name || rawVal === null) continue;
    const iconUrl = sanitizeIconUrl(line.icon);
    const dims =
      descriptor.aspect === 'auto'
        ? parsePoecdnGridDims(iconUrl, 'square')
        : {
            gridW: 1,
            gridH: descriptor.aspect === 'tall' ? 2 : 1,
            aspect: descriptor.aspect || 'square',
          };
    const chaosValue = Number((rawVal * primaryToChaos).toFixed(4));
    entries.push({
      id: String(line.detailsId || line.itemId || normalizeKey(name)),
      name,
      category: descriptor.type,
      tabId: descriptor.tabId,
      subTab: descriptor.subTab,
      aspect: dims.aspect,
      gridW: dims.gridW,
      gridH: dims.gridH,
      baseType: typeof line.baseType === 'string' ? line.baseType : '',
      listingCount: Number(line.count) || Number(line.listingCount) || 0,
      chaosValue,
      divineValue: Number((chaosValue / Math.max(1, divineToChaos)).toFixed(4)),
      iconUrl,
      change7d: Number((line.sparkLine?.totalChange || 0).toFixed(1)),
      corrupted: Boolean(line.corrupted),
    });
  }

  return { entries, divineToChaos };
}

async function fetchPoeNinjaSnapshot(leagueOverride = null, options = {}) {
  const leaguesRaw = await fetchJson('https://poe.ninja/poe2/api/economy/leagues');
  const leagues = Array.isArray(leaguesRaw) ? leaguesRaw : [];
  const league =
    leagueOverride && ALLOWED_LEAGUE_RE.test(leagueOverride)
      ? leagueOverride
      : selectActiveLeague(leagues);

  const prices = {};
  const activeCategories = [];
  let divineToChaos = 1;

  // 1. Fetch Currency first for exact Divine -> Chaos rate
  const curUrl = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(
    league
  )}&type=Currency`;
  const curPayload = await fetchJson(curUrl);
  const curParsed = parseOverview(curPayload, 'Currency', 1);
  if (curParsed.divineToChaos > 0) divineToChaos = curParsed.divineToChaos;
  if (curParsed.entries.length > 0) activeCategories.push('Currency');
  for (const e of curParsed.entries) prices[normalizeKey(e.name)] = e;

  // 2. Fetch all core exchange categories + dynamic future-league probes in parallel
  const extraCustom = Array.isArray(options.extraCategories)
    ? options.extraCategories.filter((c) => typeof c === 'string' && ALLOWED_CATEGORY_RE.test(c))
    : [];
  const allExchange = Array.from(
    new Set([
      ...CORE_EXCHANGE_CATEGORIES.filter((c) => c !== 'Currency'),
      ...(options.probeFutureCategories === false ? [] : FUTURE_LEAGUE_EXCHANGE_PROBES),
      ...extraCustom,
    ])
  );

  const exchangeResults = await Promise.allSettled(
    allExchange.map(async (cat) => {
      const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(
        league
      )}&type=${encodeURIComponent(cat)}`;
      const payload = await fetchJson(url, 8000);
      return { cat, parsed: parseOverview(payload, cat, divineToChaos) };
    })
  );

  for (const r of exchangeResults) {
    if (r.status === 'fulfilled' && r.value.parsed.entries.length > 0) {
      activeCategories.push(r.value.cat);
      for (const e of r.value.parsed.entries) {
        prices[normalizeKey(e.name)] = e;
      }
    }
  }

  // 3. Fetch Stash Item Overviews (UniqueFlasks, UniqueCharms, UniqueJewels, Tablets & ALL Uniques)
  const stashResults = await Promise.allSettled(
    STASH_ITEM_CATEGORIES.map(async (desc) => {
      const url = `https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=${encodeURIComponent(
        league
      )}&type=${encodeURIComponent(desc.type)}`;
      const payload = await fetchJson(url, 8000);
      return { desc, parsed: parseStashItemOverview(payload, desc, divineToChaos) };
    })
  );

  for (const r of stashResults) {
    if (r.status === 'fulfilled' && r.value.parsed.entries.length > 0) {
      activeCategories.push(r.value.desc.type);
      for (const e of r.value.parsed.entries) {
        const key = normalizeKey(e.name);
        if (prices[key] && !shouldReplaceStashEntry(prices[key], e)) continue;
        prices[key] = e;
      }
    }
  }

  if (divineToChaos <= 1 && prices['divine orb']?.chaosValue > 1) {
    divineToChaos = Number(prices['divine orb'].chaosValue.toFixed(2));
  }

  if (prices['chaos orb']) {
    prices['chaos orb'].chaosValue = 1;
    prices['chaos orb'].divineValue = Number((1 / Math.max(1, divineToChaos)).toFixed(6));
  }

  return {
    league,
    leagues,
    divineToChaos,
    activeCategories,
    prices,
    fetchedAt: new Date().toISOString(),
    offlineFallback: false,
  };
}

function computePriceSnapshotHash(snap) {
  if (!snap || typeof snap !== 'object') return '';
  const prices = snap.prices && typeof snap.prices === 'object' ? snap.prices : {};
  const keys = Object.keys(prices).sort();
  const parts = [String(snap.league || ''), String(snap.divineToChaos || 1)];
  for (const k of keys) {
    const e = prices[k];
    parts.push(`${k}:${e?.chaosValue ?? 0}:${e?.divineValue ?? 0}`);
  }
  // Fast FNV-1a 64-bit-like dual 32-bit digest (zero crypto dependency, works everywhere)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const str = parts.join('|');
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}:${keys.length}`;
}

module.exports = {
  SPECIAL_TABS,
  CORE_EXCHANGE_CATEGORIES,
  FUTURE_LEAGUE_EXCHANGE_PROBES,
  STASH_ITEM_CATEGORIES,
  normalizeKey,
  sanitizeIconUrl,
  parsePoecdnGridDims,
  shouldReplaceStashEntry,
  mapCategoryToTabId,
  selectActiveLeague,
  parseOverview,
  parseStashItemOverview,
  fetchPoeNinjaSnapshot,
  computePriceSnapshotHash,
};
