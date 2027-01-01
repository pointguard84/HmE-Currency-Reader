'use strict';

const POE_NINJA_USER_AGENT = 'ExileLens-PoE2-Desktop/2.25.1 (+https://poe.ninja/poe2)';
const POE2_SCOUT_API_BASE = 'https://api.poe2scout.com/poe2';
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
  'Forgemarks',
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
  'Vaal',
  'VaultKeys',
  'Sanctum',
  'Mirage',
  'Omens',
  'DistilledEmotions',
  'Logbooks',
  'Flasks',
  'Charms',
];

/** Active poe.ninja PoE2 Stash Item overview categories (Flasks, Charms, Jewels, Tablets, Relics & ALL Uniques) */
const STASH_ITEM_CATEGORIES = [
  { type: 'UniqueFlasks', tabId: 'flask', subTab: 'Unique Flasks', aspect: 'auto', fallbackAspect: 'tall' },
  { type: 'UniqueCharms', tabId: 'flask', subTab: 'Charms', aspect: 'auto', fallbackAspect: 'square' },
  { type: 'UniqueJewels', tabId: 'stash', subTab: 'Unique Jewels', aspect: 'auto', fallbackAspect: 'square' },
  { type: 'UniqueTablets', tabId: 'fragments', subTab: 'Tablets', aspect: 'auto', fallbackAspect: 'square' },
  { type: 'PrecursorTablets', tabId: 'fragments', subTab: 'Tablets', aspect: 'auto', fallbackAspect: 'square' },
  { type: 'UniqueSanctumRelics', tabId: 'stash', subTab: 'Unique Relics', aspect: 'auto', fallbackAspect: 'square' },
  { type: 'UniqueAccessories', tabId: 'stash', subTab: 'Unique Accessories', aspect: 'auto', fallbackAspect: 'square' },
  { type: 'UniqueArmours', tabId: 'stash', subTab: 'Unique Armours', aspect: 'auto', fallbackAspect: 'square' },
  { type: 'UniqueWeapons', tabId: 'stash', subTab: 'Unique Weapons', aspect: 'auto', fallbackAspect: 'square' },
];

/**
 * Decodes PoE2 inventory grid dimensions { w, h } embedded in web.poecdn.com/gen/image/<b64>/...
 * URLs so 2x1 Belts (Headhunter, Mageblood), 2x3 Body Armours, 2x4 2H Weapons, 1x3/1x4 Wands/Spears,
 * 2x2 Helmets/Gloves/Boots, 3x1/4x1 Relics, and 1x1 Rings/Amulets map into exact template buckets.
 */
function parsePoecdnGridDims(iconUrl, fallbackAspect = 'square') {
  const defaultAspect = fallbackAspect && fallbackAspect !== 'auto' ? fallbackAspect : 'square';
  if (!iconUrl || typeof iconUrl !== 'string') {
    return { gridW: 1, gridH: defaultAspect === 'tall' ? 2 : 1, aspect: defaultAspect };
  }
  const m = iconUrl.match(/\/gen\/image\/([^/]{8,})\//);
  if (m) {
    try {
      const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
      const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
      const raw = Buffer.from(b64 + pad, 'base64').toString('utf8');
      const parsed = JSON.parse(raw);
      const meta = Array.isArray(parsed) && parsed.length >= 3 && typeof parsed[2] === 'object' ? parsed[2] : null;
      const w = Number(meta?.w);
      const h = Number(meta?.h);
      if (Number.isInteger(w) && Number.isInteger(h) && w >= 1 && w <= 4 && h >= 1 && h <= 4) {
        let aspect = 'square';
        if (w >= 2 && h === 1) aspect = 'wide';
        else if (w === 1 && h === 2) aspect = 'tall';
        else if (w === 1 && h === 3) aspect = 'tallNarrow';
        else if (w === 1 && h >= 4) aspect = 'tall1x4';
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
    if (u.hostname === 'web.poecdn.com' && u.pathname.includes('//')) {
      u.pathname = u.pathname.replace(/\/{2,}/g, '/');
    }
    return u.toString();
  } catch {
    return undefined;
  }
}

function mapCategoryToTabId(category, itemName = '') {
  const c = String(category || '').toLowerCase();
  const n = String(itemName || '').toLowerCase();

  if (c === 'currency') return { tabId: 'currency', subTab: 'Standard' };
  if (c === 'forgemarks' || c === 'forgemark') return { tabId: 'currency', subTab: 'Forgemarks' };
  if (c === 'vaal') return { tabId: 'currency', subTab: 'Vaal Infusers' };
  if (c === 'incursion') return { tabId: 'currency', subTab: 'Incursion' };
  if (c === 'uniquetablets' || c === 'tablets' || c === 'precursortablets' || c === 'map' || c === 'maps') {
    return { tabId: 'fragments', subTab: 'Tablets' };
  }
  if (c === 'vaultkeys' || c === 'reliquarykeys' || n.includes('reliquary key')) {
    return { tabId: 'fragments', subTab: 'Reliquary Keys' };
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
  if (c === 'soulcores' || (c === 'ultimatum' && n.includes('soul core'))) {
    return { tabId: 'augments', subTab: 'Soul Cores' };
  }
  if (c === 'ultimatum') return { tabId: 'fragments', subTab: 'Ultimatum' };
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
  if (c === 'uniquejewels' || c === 'jewels' || c === 'jewel') return { tabId: 'stash', subTab: 'Unique Jewels' };
  if (c === 'uniquesanctumrelics' || c === 'sanctum' || c === 'relics' || c === 'relic') {
    return { tabId: 'stash', subTab: 'Unique Relics' };
  }
  if (c === 'uniqueaccessories' || c === 'accessory') return { tabId: 'stash', subTab: 'Unique Accessories' };
  if (c === 'uniquearmours' || c === 'armour') return { tabId: 'stash', subTab: 'Unique Armours' };
  if (c === 'uniqueweapons' || c === 'weapon') return { tabId: 'stash', subTab: 'Unique Weapons' };

  // Fallback heuristics for dynamically discovered future-league items
  if (n.includes('flask')) return { tabId: 'flask', subTab: 'Unique Flasks' };
  if (n.includes('charm')) return { tabId: 'flask', subTab: 'Charms' };
  if (n.includes('tablet')) return { tabId: 'fragments', subTab: 'Tablets' };
  if (n.includes('essence')) return { tabId: 'essence', subTab: 'Essences' };
  if (n.includes('catalyst') || n.includes('breach')) return { tabId: 'breach', subTab: 'Catalysts & Splinters' };
  if (n.includes('omen')) return { tabId: 'ritual', subTab: 'Omens & Audience' };
  if (n.includes('rune') || n.includes('soul core') || n.includes('idol') || n.includes('talisman')) {
    return { tabId: 'augments', subTab: 'Runes' };
  }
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
    const n = String(l.name || l.id || l.Name || '').toLowerCase();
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
  const chosen = scChallenge || leagues[0];
  return chosen.id || chosen.name || chosen.Name || 'Standard';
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
      source: 'poe.ninja',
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
    const fallbackAsp = descriptor.fallbackAspect || (descriptor.aspect !== 'auto' ? descriptor.aspect : 'square');
    const dims =
      descriptor.aspect === 'auto'
        ? parsePoecdnGridDims(iconUrl, fallbackAsp)
        : {
            gridW: 1,
            gridH: fallbackAsp === 'tall' ? 2 : 1,
            aspect: fallbackAsp || 'square',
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
      source: 'poe.ninja',
    });
  }

  return { entries, divineToChaos };
}

const POE2_SCOUT_PLACEHOLDER_RE = /^(incomplete|currency|\[unused\]|test\b|placeholder\b)/i;

function toPascalCategory(rawCat) {
  const s = String(rawCat || '').trim();
  if (!s) return '';
  return s
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

function mapPoe2ScoutCategory(rawCat, itemName = '') {
  const c = String(rawCat || '').toLowerCase().trim();
  const n = String(itemName || '').toLowerCase();
  if (c === 'currency') return 'Currency';
  if (c === 'forgemarks' || c === 'forgemark') return 'Forgemarks';
  if (c === 'vaal') return 'Vaal';
  if (c === 'incursion') return 'Incursion';
  if (c === 'vaultkeys' || c === 'reliquarykeys' || n.includes('reliquary key')) return 'VaultKeys';
  if (c === 'fragments' || c === 'fragment') return 'Fragments';
  if (c === 'runes' || c === 'rune') return 'Runes';
  if (c === 'soulcores' || c === 'soulcore' || (c === 'ultimatum' && n.includes('soul core'))) return 'SoulCores';
  if (c === 'idols' || c === 'idol') return 'Idols';
  if (c === 'talismans' || c === 'talisman') return 'Talismans';
  if (c === 'uncutgems' || c === 'gems') return 'UncutGems';
  if (c === 'lineagesupportgems') return 'LineageSupportGems';
  if (c === 'breach' || c === 'catalysts') return 'Breach';
  if (c === 'ritual' || c === 'omens' || n.startsWith('omen of ')) return 'Ritual';
  if (c === 'abyss') return 'Abyss';
  if (c === 'delirium' || c === 'emotions') return 'Delirium';
  if (c === 'essences' || c === 'essence') return 'Essences';
  if (c === 'expedition') return 'Expedition';
  if (c === 'verisium') return 'Verisium';
  if (c === 'weapon' || c === 'weapons' || c === 'uniqueweapon' || c === 'uniqueweapons') return 'UniqueWeapons';
  if (c === 'armour' || c === 'armours' || c === 'armor' || c === 'uniquearmour' || c === 'uniquearmours') return 'UniqueArmours';
  if (c === 'accessory' || c === 'accessories' || c === 'uniqueaccessory' || c === 'uniqueaccessories' || c === 'uniquebelt' || c === 'uniquering' || c === 'uniqueamulet') return 'UniqueAccessories';
  if (c === 'flask' || c === 'flasks' || c === 'uniqueflask' || c === 'uniqueflasks') return 'UniqueFlasks';
  if (c === 'charm' || c === 'charms' || c === 'uniquecharm' || c === 'uniquecharms') return 'UniqueCharms';
  if (c === 'jewel' || c === 'jewels' || c === 'uniquejewel' || c === 'uniquejewels') return 'UniqueJewels';
  if (c === 'sanctum' || c === 'relic' || c === 'relics' || c === 'uniquerelic' || c === 'uniquesanctumrelics') return 'UniqueSanctumRelics';
  if (c === 'tablet' || c === 'tablets' || c === 'uniquetablet' || c === 'uniquetablets' || c === 'map' || c === 'maps') {
    return 'UniqueTablets';
  }
  if (c === 'waystone' || c === 'waystones') return 'Waystones';
  if (c === 'ultimatum') return 'Fragments';
  // Preserve dynamically discovered future-league categories cleanly as PascalCase!
  const pascal = toPascalCategory(rawCat);
  return pascal || 'Currency';
}

/**
 * Derives candidate poe.ninja overview category names from live poe2scout `CategoryApiId` slugs
 * so brand-new future PoE2 league mechanics (like `forgemarks` -> `Forgemarks`) are discovered
 * and indexed automatically without hardcoding!
 */
function derivePoeNinjaProbeCandidatesFromScout(scoutCategories, alreadyProbedSet = new Set()) {
  const probedLower = new Set(Array.from(alreadyProbedSet).map((s) => String(s || '').toLowerCase()));
  const candidates = [];
  const seen = new Set();
  const skipKnownNonNinja = new Set(['accessory', 'armour', 'weapon', 'flask', 'jewel', 'sanctum', 'map']);

  for (const raw of Array.isArray(scoutCategories) ? scoutCategories : []) {
    const slug = String(raw || '').trim();
    if (!slug) continue;
    const lower = slug.toLowerCase();
    if (skipKnownNonNinja.has(lower)) continue;

    const mapped = mapPoe2ScoutCategory(slug, '');
    const pascal = toPascalCategory(slug);
    for (const cand of [mapped, pascal]) {
      if (!cand || !ALLOWED_CATEGORY_RE.test(cand)) continue;
      const cl = cand.toLowerCase();
      if (probedLower.has(cl) || seen.has(cl)) continue;
      seen.add(cl);
      candidates.push(cand);
    }
  }
  return candidates;
}

/**
 * Parses `https://api.poe2scout.com/poe2/Leagues/{league}/Items` + ReferenceCurrencies
 * into ExileLens's canonical price/icon catalog format.
 * Strictly filters out unpriced (<= 0) and placeholder/legacy items to avoid false matches.
 */
function parsePoe2ScoutItems(itemsPayload, refCurrenciesPayload, fallbackDivineToChaos = 1) {
  const refs = Array.isArray(refCurrenciesPayload) ? refCurrenciesPayload : [];
  let exPerDivine = 0;
  let exPerChaos = 0;
  for (const r of refs) {
    const label = String(r?.Text || r?.Name || r?.ApiId || '').toLowerCase();
    const rel = Number(r?.RelativePrice ?? r?.CurrentPrice);
    if (!Number.isFinite(rel) || rel <= 0) continue;
    if (label === 'divine orb' || label === 'divine') exPerDivine = rel;
    if (label === 'chaos orb' || label === 'chaos') exPerChaos = rel;
  }

  const rawItems = Array.isArray(itemsPayload) ? itemsPayload : Array.isArray(itemsPayload?.items) ? itemsPayload.items : [];
  if (exPerDivine <= 0 || exPerChaos <= 0) {
    for (const it of rawItems) {
      const label = String(it?.Name || it?.Text || '').toLowerCase();
      const price = Number(it?.CurrentPrice);
      if (!Number.isFinite(price) || price <= 0) continue;
      if (exPerDivine <= 0 && label === 'divine orb') exPerDivine = price;
      if (exPerChaos <= 0 && label === 'chaos orb') exPerChaos = price;
    }
  }

  let divineToChaos = fallbackDivineToChaos > 1 ? fallbackDivineToChaos : 1;
  if (exPerDivine > 0 && exPerChaos > 0) {
    divineToChaos = Number(Math.max(1, exPerDivine / exPerChaos).toFixed(2));
  }
  const effectiveExPerChaos =
    exPerChaos > 0 ? exPerChaos : exPerDivine > 0 ? exPerDivine / Math.max(1, divineToChaos) : 1;

  const entries = [];
  for (const it of rawItems) {
    const name = String(it?.Name || it?.Text || '').trim();
    if (!name || POE2_SCOUT_PLACEHOLDER_RE.test(name)) continue;
    const rawEx = Number(it?.CurrentPrice);
    if (!Number.isFinite(rawEx) || rawEx <= 0) continue;

    const iconUrl = sanitizeIconUrl(it?.IconUrl || it?.Icon);
    if (!iconUrl) continue;

    const category = mapPoe2ScoutCategory(it?.CategoryApiId || it?.Category, name);
    const mapped = mapCategoryToTabId(category, name);
    const fallbackAsp = category === 'UniqueFlasks' ? 'tall' : 'square';
    const dims = parsePoecdnGridDims(iconUrl, fallbackAsp);
    const chaosValue = Number((rawEx / Math.max(0.0001, effectiveExPerChaos)).toFixed(4));
    const divineValue =
      exPerDivine > 0
        ? Number((rawEx / exPerDivine).toFixed(4))
        : Number((chaosValue / Math.max(1, divineToChaos)).toFixed(4));

    entries.push({
      id: String(it?.ApiId || it?.Id || normalizeKey(name)),
      name,
      category,
      tabId: mapped.tabId,
      subTab: mapped.subTab,
      aspect: dims.aspect,
      gridW: dims.gridW,
      gridH: dims.gridH,
      baseType: typeof it?.Type === 'string' ? it.Type : '',
      listingCount: Number(it?.Volume) || Number(it?.Quantity) || 1,
      chaosValue,
      divineValue,
      iconUrl,
      change7d: 0,
      corrupted: false,
      source: 'poe2scout',
    });
  }

  return { entries, divineToChaos };
}

async function fetchPoe2ScoutSnapshot(leagueOverride = null, fallbackDivineToChaos = 1) {
  let league = leagueOverride && ALLOWED_LEAGUE_RE.test(leagueOverride) ? leagueOverride : null;
  let leagues = [];
  let leagueDivineToChaos = fallbackDivineToChaos;
  try {
    const rawLeagues = await fetchJson(`${POE2_SCOUT_API_BASE}/Leagues`, 6500);
    if (Array.isArray(rawLeagues)) {
      leagues = rawLeagues
        .map((l) => {
          const name = String(l?.Value || l?.Name || l?.name || l?.id || '').trim();
          return {
            id: name,
            name,
            isCurrent: Boolean(l?.IsCurrent),
            divinePrice: Number(l?.DivinePrice) || 0,
            chaosDivinePrice: Number(l?.ChaosDivinePrice) || 0,
          };
        })
        .filter((l) => l.name);
      if (league) {
        const match = leagues.find((l) => l.name.toLowerCase() === league.toLowerCase());
        if (match) {
          league = match.name;
          if (match.chaosDivinePrice > 1) leagueDivineToChaos = match.chaosDivinePrice;
        }
      } else {
        const currentSc = leagues.find((l) => {
          const nl = l.name.toLowerCase();
          return l.isCurrent && !nl.startsWith('hc ') && !nl.includes('hardcore') && !nl.includes('ssf');
        });
        if (currentSc) {
          league = currentSc.name;
          if (currentSc.chaosDivinePrice > 1) leagueDivineToChaos = currentSc.chaosDivinePrice;
        } else {
          league = selectActiveLeague(leagues);
        }
      }
    }
  } catch {
    if (!league) league = 'Standard';
  }

  const encodedLeague = encodeURIComponent(league || 'Standard');
  const [refsRes, itemsRes] = await Promise.allSettled([
    fetchJson(`${POE2_SCOUT_API_BASE}/Leagues/${encodedLeague}/ReferenceCurrencies`, 6500),
    fetchJson(`${POE2_SCOUT_API_BASE}/Leagues/${encodedLeague}/Items`, 7500),
  ]);

  if (itemsRes.status !== 'fulfilled' || !Array.isArray(itemsRes.value)) {
    throw new Error('poe2scout Items endpoint unavailable');
  }

  const discoveredCategories = Array.from(
    new Set(
      itemsRes.value
        .map((it) => String(it?.CategoryApiId || it?.Category || '').trim())
        .filter(Boolean)
    )
  );

  const refs = refsRes.status === 'fulfilled' ? refsRes.value : [];
  const parsed = parsePoe2ScoutItems(itemsRes.value, refs, leagueDivineToChaos);
  const prices = {};
  for (const e of parsed.entries) {
    const key = normalizeKey(e.name);
    if (prices[key] && !shouldReplaceStashEntry(prices[key], e)) continue;
    prices[key] = e;
  }

  return {
    league: league || 'Standard',
    leagues: leagues.map(({ id, name }) => ({ id, name })),
    divineToChaos: parsed.divineToChaos,
    entries: parsed.entries,
    prices,
    discoveredCategories,
  };
}

async function fetchPoeNinjaSnapshot(leagueOverride = null, options = {}) {
  let leagues = [];
  let league = leagueOverride && ALLOWED_LEAGUE_RE.test(leagueOverride) ? leagueOverride : null;
  let poeNinjaReachable = true;

  try {
    const leaguesRaw = await fetchJson('https://poe.ninja/poe2/api/economy/leagues');
    leagues = Array.isArray(leaguesRaw) ? leaguesRaw : [];
    if (!league) league = selectActiveLeague(leagues);
  } catch (err) {
    poeNinjaReachable = false;
    if (options.includePoe2Scout === false) throw err;
  }

  // Kick off poe2scout secondary catalog enrichment in parallel (zero extra wall-clock latency!)
  const scoutPromise =
    options.includePoe2Scout === false
      ? Promise.resolve(null)
      : fetchPoe2ScoutSnapshot(league, 1).catch(() => null);

  const prices = {};
  const activeCategories = [];
  const discoveredCategories = [];
  const probedCategories = new Set(['Currency', ...STASH_ITEM_CATEGORIES.map((d) => d.type)]);
  const sources = [];
  let divineToChaos = 1;

  if (poeNinjaReachable) {
    try {
      // 1. Fetch Currency first for exact Divine -> Chaos rate
      const curUrl = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(
        league
      )}&type=Currency`;
      const curPayload = await fetchJson(curUrl);
      const curParsed = parseOverview(curPayload, 'Currency', 1);
      if (curParsed.divineToChaos > 0) divineToChaos = curParsed.divineToChaos;
      if (curParsed.entries.length > 0) activeCategories.push('Currency');
      for (const e of curParsed.entries) prices[normalizeKey(e.name)] = e;
      sources.push('poe.ninja');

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
      for (const c of allExchange) probedCategories.add(c);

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
          if (!CORE_EXCHANGE_CATEGORIES.includes(r.value.cat)) {
            discoveredCategories.push(r.value.cat);
          }
          for (const e of r.value.parsed.entries) {
            prices[normalizeKey(e.name)] = e;
          }
        }
      }

      // 3. Fetch Stash Item Overviews (Flasks, Charms, Jewels, Tablets, Sanctum Relics & ALL Uniques)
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
    } catch (err) {
      poeNinjaReachable = false;
      if (options.includePoe2Scout === false) throw err;
    }
  }

  // 4. Cross-source live league discovery & merge via poe2scout:
  //    a) Discover brand-new league categories seen on poe2scout and auto-probe poe.ninja for them!
  //    b) Merge any missing priced PoE2 league items/Uniques/Relics/Runes/Infusers/Keys
  //       AND serve as automatic live fallback if poe.ninja is temporarily unreachable!
  const scoutSnap = await scoutPromise;
  if (scoutSnap) {
    if (
      poeNinjaReachable &&
      options.probeFutureCategories !== false &&
      Array.isArray(scoutSnap.discoveredCategories) &&
      scoutSnap.discoveredCategories.length > 0
    ) {
      const dynamicCandidates = derivePoeNinjaProbeCandidatesFromScout(
        scoutSnap.discoveredCategories,
        probedCategories
      );
      if (dynamicCandidates.length > 0) {
        const dynResults = await Promise.allSettled(
          dynamicCandidates.flatMap((cat) => [
            (async () => {
              const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(
                league
              )}&type=${encodeURIComponent(cat)}`;
              const payload = await fetchJson(url, 6500);
              return { kind: 'exchange', cat, parsed: parseOverview(payload, cat, divineToChaos) };
            })(),
            (async () => {
              const mapped = mapCategoryToTabId(cat, '');
              const url = `https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=${encodeURIComponent(
                league
              )}&type=${encodeURIComponent(cat)}`;
              const payload = await fetchJson(url, 6500);
              return {
                kind: 'stash',
                cat,
                parsed: parseStashItemOverview(
                  payload,
                  { type: cat, tabId: mapped.tabId, subTab: mapped.subTab, aspect: 'auto', fallbackAspect: 'square' },
                  divineToChaos
                ),
              };
            })(),
          ])
        );
        for (const r of dynResults) {
          if (r.status === 'fulfilled' && r.value.parsed.entries.length > 0) {
            if (!activeCategories.includes(r.value.cat)) activeCategories.push(r.value.cat);
            if (!discoveredCategories.includes(r.value.cat)) discoveredCategories.push(r.value.cat);
            for (const e of r.value.parsed.entries) {
              const key = normalizeKey(e.name);
              if (r.value.kind === 'stash' && prices[key] && !shouldReplaceStashEntry(prices[key], e)) continue;
              prices[key] = e;
            }
          }
        }
      }
    }

    if (scoutSnap.prices && Object.keys(scoutSnap.prices).length > 0) {
      if (!league && scoutSnap.league) league = scoutSnap.league;
      if (leagues.length === 0 && Array.isArray(scoutSnap.leagues)) leagues = scoutSnap.leagues;
      if (divineToChaos <= 1 && scoutSnap.divineToChaos > 1) divineToChaos = scoutSnap.divineToChaos;

      let scoutAdded = 0;
      let scoutBackfilled = 0;
      for (const [key, entry] of Object.entries(scoutSnap.prices)) {
        if (!prices[key]) {
          // Re-align divineValue against the snapshot's primary divineToChaos if needed
          const aligned =
            divineToChaos > 1 && entry.chaosValue > 0 && poeNinjaReachable
              ? { ...entry, divineValue: Number((entry.chaosValue / divineToChaos).toFixed(4)) }
              : entry;
          prices[key] = aligned;
          scoutAdded++;
        } else if (!prices[key].iconUrl && entry.iconUrl) {
          prices[key] = {
            ...prices[key],
            iconUrl: entry.iconUrl,
            aspect: prices[key].aspect || entry.aspect,
            gridW: prices[key].gridW || entry.gridW,
            gridH: prices[key].gridH || entry.gridH,
          };
          scoutBackfilled++;
        }
      }
      if (scoutAdded > 0 || scoutBackfilled > 0 || !poeNinjaReachable) {
        sources.push('poe2scout');
        if (!activeCategories.includes('poe2scout')) activeCategories.push('poe2scout');
      }
    }
  }

  if (Object.keys(prices).length === 0) {
    throw new Error('Keine Live-Preise von poe.ninja oder poe2scout abrufbar.');
  }

  if (divineToChaos <= 1 && prices['divine orb']?.chaosValue > 1) {
    divineToChaos = Number(prices['divine orb'].chaosValue.toFixed(2));
  }

  if (prices['chaos orb']) {
    prices['chaos orb'].chaosValue = 1;
    prices['chaos orb'].divineValue = Number((1 / Math.max(1, divineToChaos)).toFixed(6));
  }

  const snapshot = {
    league: league || 'Standard',
    leagues,
    divineToChaos,
    activeCategories,
    discoveredCategories,
    sources,
    prices,
    fetchedAt: new Date().toISOString(),
    offlineFallback: false,
  };
  snapshot.catalogFingerprint = computeCatalogFingerprint(snapshot);
  return snapshot;
}

/**
 * Computes a deterministic structural fingerprint of all league items + icon URLs + categories
 * (independent of volatile prices) so adding even 1 new league item or icon automatically
 * invalidates and refreshes the local PoE2 template cache!
 */
function computeCatalogFingerprint(snap) {
  if (!snap || typeof snap !== 'object') return '';
  const prices = snap.prices && typeof snap.prices === 'object' ? snap.prices : {};
  const keys = Object.keys(prices).sort();
  const parts = [String(snap.league || '')];
  for (const k of keys) {
    const e = prices[k];
    parts.push(`${k}|${e?.iconUrl || ''}|${e?.category || ''}|${e?.aspect || ''}`);
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const str = parts.join('\n');
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}:${keys.length}`;
}

/**
 * Pure league catalog reconciliation (v2.25.0): compares previous cached snapshot against
 * freshly fetched live league data to detect league rollovers, newly added league items,
 * and newly discovered categories for fully automated indexing!
 */
function reconcileLeagueCatalog(prevSnap, nextSnap) {
  const prevPrices = prevSnap && typeof prevSnap.prices === 'object' ? prevSnap.prices : {};
  const nextPrices = nextSnap && typeof nextSnap.prices === 'object' ? nextSnap.prices : {};
  const prevLeague = String(prevSnap?.league || '').trim();
  const nextLeague = String(nextSnap?.league || '').trim();
  const hadPreviousItems = Object.keys(prevPrices).length > 0 && prevLeague && prevLeague !== 'Lädt...';
  const leagueChanged = Boolean(hadPreviousItems && nextLeague && prevLeague.toLowerCase() !== nextLeague.toLowerCase());

  const addedItems = [];
  for (const [key, entry] of Object.entries(nextPrices)) {
    if (!prevPrices[key]) {
      addedItems.push(String(entry?.name || key));
    }
  }

  const prevCats = new Set((Array.isArray(prevSnap?.activeCategories) ? prevSnap.activeCategories : []).map((c) => String(c).toLowerCase()));
  const nextCats = Array.isArray(nextSnap?.activeCategories) ? nextSnap.activeCategories : [];
  const addedCategories = nextCats.filter((c) => !prevCats.has(String(c).toLowerCase()));

  const prevFp = prevSnap?.catalogFingerprint || computeCatalogFingerprint(prevSnap);
  const nextFp = nextSnap?.catalogFingerprint || computeCatalogFingerprint(nextSnap);

  return {
    leagueChanged,
    prevLeague,
    nextLeague,
    addedItems,
    addedCount: addedItems.length,
    addedCategories,
    totalItems: Object.keys(nextPrices).length,
    catalogFingerprint: nextFp,
    catalogChanged: leagueChanged || addedItems.length > 0 || prevFp !== nextFp,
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
  mapPoe2ScoutCategory,
  derivePoeNinjaProbeCandidatesFromScout,
  selectActiveLeague,
  parseOverview,
  parseStashItemOverview,
  parsePoe2ScoutItems,
  fetchPoe2ScoutSnapshot,
  fetchPoeNinjaSnapshot,
  computeCatalogFingerprint,
  reconcileLeagueCatalog,
  computePriceSnapshotHash,
};
