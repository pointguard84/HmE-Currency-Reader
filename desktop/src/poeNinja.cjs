'use strict';

const POE_NINJA_USER_AGENT = 'ExileLens-PoE2-Desktop/1.0 (+https://poe.ninja/poe2)';
const TRUSTED_ICON_HOSTS = new Set(['assets.poe.ninja', 'web.poecdn.com', 'poe.ninja']);
const ALLOWED_LEAGUE_RE = /^[a-zA-Z0-9 _'-]{1,64}$/;

const EXCHANGE_CATEGORIES = [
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

function parseOverview(payload, category, fallbackDivineToChaos = 1) {
  const lines = Array.isArray(payload?.lines) ? payload.lines : [];
  const itemsMeta = Array.isArray(payload?.items) ? payload.items : [];
  const coreItems = Array.isArray(payload?.core?.items) ? payload.core.items : [];

  const metaById = new Map();
  for (const m of [...coreItems, ...itemsMeta]) {
    if (m && m.id) metaById.set(m.id, m);
  }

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

  const entries = [];
  for (const line of lines) {
    const meta = metaById.get(line.id);
    const name = String(meta?.name || line.name || '').trim();
    if (!name || typeof line.primaryValue !== 'number' || !Number.isFinite(line.primaryValue)) {
      continue;
    }
    const chaosValue = Number((line.primaryValue * primaryToChaos).toFixed(4));
    entries.push({
      id: line.id || normalizeKey(name),
      name,
      category,
      chaosValue,
      divineValue: Number((chaosValue / Math.max(1, divineToChaos)).toFixed(4)),
      iconUrl: sanitizeIconUrl(meta?.image),
      change7d: Number((line.sparkline?.totalChange || 0).toFixed(1)),
    });
  }

  return { entries, divineToChaos: Number(divineToChaos.toFixed(2)) };
}

async function fetchPoeNinjaSnapshot(leagueOverride = null) {
  const leaguesRaw = await fetchJson('https://poe.ninja/poe2/api/economy/leagues');
  const leagues = Array.isArray(leaguesRaw) ? leaguesRaw : [];
  const league =
    leagueOverride && ALLOWED_LEAGUE_RE.test(leagueOverride)
      ? leagueOverride
      : selectActiveLeague(leagues);

  const prices = {};
  let divineToChaos = 1;

  // Fetch Currency first for exact Divine -> Chaos rate
  const curUrl = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(
    league
  )}&type=Currency`;
  const curPayload = await fetchJson(curUrl);
  const curParsed = parseOverview(curPayload, 'Currency', 1);
  if (curParsed.divineToChaos > 0) divineToChaos = curParsed.divineToChaos;
  for (const e of curParsed.entries) prices[normalizeKey(e.name)] = e;

  const rest = EXCHANGE_CATEGORIES.filter((c) => c !== 'Currency');
  const results = await Promise.allSettled(
    rest.map(async (cat) => {
      const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(
        league
      )}&type=${encodeURIComponent(cat)}`;
      const payload = await fetchJson(url);
      return parseOverview(payload, cat, divineToChaos);
    })
  );

  for (const r of results) {
    if (r.status === 'fulfilled') {
      for (const e of r.value.entries) {
        prices[normalizeKey(e.name)] = e;
      }
    }
  }

  if (prices['chaos orb']) {
    prices['chaos orb'].chaosValue = 1;
  }

  return {
    league,
    leagues,
    divineToChaos,
    prices,
    fetchedAt: new Date().toISOString(),
    offlineFallback: false,
  };
}

module.exports = {
  EXCHANGE_CATEGORIES,
  normalizeKey,
  sanitizeIconUrl,
  selectActiveLeague,
  parseOverview,
  fetchPoeNinjaSnapshot,
};
