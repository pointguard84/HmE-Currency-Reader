import type { LeagueInfo, PriceEntry } from '../types/poe2';
import { inferIconMeta, normalizeItemKey } from '../data/poe2Catalog';

export interface PoeNinjaExchangeCore {
  primary?: string;
  rates?: Record<string, number>;
  items?: Array<{ id?: string; name?: string; image?: string }>;
}

export interface PoeNinjaExchangeLine {
  id?: string;
  name?: string;
  primaryValue?: number;
  volumePrimaryValue?: number;
  sparkline?: {
    totalChange?: number;
    data?: Array<number | null>;
  };
}

export interface PoeNinjaExchangeItemMeta {
  id?: string;
  name?: string;
  image?: string;
  category?: string;
  detailsId?: string;
}

export interface PoeNinjaExchangeResponse {
  core?: PoeNinjaExchangeCore;
  lines?: PoeNinjaExchangeLine[];
  items?: PoeNinjaExchangeItemMeta[];
}

export interface ParsedExchangeResult {
  entries: PriceEntry[];
  divineToChaos: number | null;
  exaltedToChaos: number | null;
}

const TRUSTED_ICON_HOSTS = new Set(['assets.poe.ninja', 'web.poecdn.com', 'poe.ninja']);

export function sanitizeIconUrl(rawUrl?: string): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('/poe2/items/')) {
    return `https://assets.poe.ninja${trimmed}`;
  }
  if (trimmed.startsWith('/')) {
    return `https://poe.ninja${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    if (!TRUSTED_ICON_HOSTS.has(parsed.hostname)) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function parseLeaguesResponse(raw: unknown): LeagueInfo[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { leagues?: unknown[] }).leagues)
      ? (raw as { leagues: unknown[] }).leagues
      : [];

  const parsed: LeagueInfo[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' ? obj.id.trim() : typeof obj.name === 'string' ? obj.name.trim() : '';
    const rawName = typeof obj.name === 'string' ? obj.name.trim() : rawId;
    if (!rawId) continue;

    const lower = rawName.toLowerCase();
    const isHardcore = lower.includes('hardcore') || lower.startsWith('hc ');
    const isSsf = lower.includes('ssf') || lower.includes('solo');
    const isStandard = lower === 'standard' || lower === 'hardcore' || lower === 'early access';

    parsed.push({
      id: rawId,
      name: rawName,
      isChallenge: !isStandard,
      isHardcore,
      isSsf,
    });
  }

  return parsed;
}

export function selectActiveChallengeLeague(leagues: LeagueInfo[]): string {
  if (leagues.length === 0) return 'Standard';

  // Prefer active Softcore Trade Challenge League
  const scChallenge = leagues.find((l) => l.isChallenge && !l.isHardcore && !l.isSsf);
  if (scChallenge) return scChallenge.id;

  const anyChallenge = leagues.find((l) => l.isChallenge);
  if (anyChallenge) return anyChallenge.id;

  return leagues[0].id;
}

/**
 * Converts a poe.ninja PoE2 exchange overview payload into Chaos-denominated PriceEntry items.
 * Handles core.primary being 'divine', 'exalted', or 'chaos' via core.rates or Chaos Orb line lookup.
 */
export function parsePoeNinjaExchangeOverview(
  payload: PoeNinjaExchangeResponse,
  category: string,
  fallbackDivineToChaos = 128
): ParsedExchangeResult {
  const lines = Array.isArray(payload?.lines) ? payload.lines : [];
  const itemsMeta = Array.isArray(payload?.items) ? payload.items : [];
  const coreItems = Array.isArray(payload?.core?.items) ? payload.core!.items! : [];

  const metaById = new Map<string, PoeNinjaExchangeItemMeta>();
  for (const meta of [...coreItems, ...itemsMeta]) {
    if (meta?.id) {
      metaById.set(meta.id, meta);
    }
  }

  const primaryCurrency = (payload?.core?.primary ?? 'divine').toLowerCase();
  const rates = payload?.core?.rates ?? {};

  // Determine how many Chaos Orbs equal 1 primaryCurrency unit
  let primaryToChaos: number | null = null;
  if (primaryCurrency === 'chaos') {
    primaryToChaos = 1;
  } else if (typeof rates.chaos === 'number' && rates.chaos > 0) {
    primaryToChaos = rates.chaos;
  } else {
    // Fallback: look up the Chaos Orb line in lines[]
    const chaosLine = lines.find((line) => {
      const id = (line.id ?? '').toLowerCase();
      const metaName = (metaById.get(line.id ?? '')?.name ?? line.name ?? '').toLowerCase();
      return id === 'chaos' || metaName === 'chaos orb';
    });
    if (chaosLine && typeof chaosLine.primaryValue === 'number' && chaosLine.primaryValue > 0) {
      primaryToChaos = 1 / chaosLine.primaryValue;
    }
  }

  if (primaryToChaos === null || !Number.isFinite(primaryToChaos) || primaryToChaos <= 0) {
    primaryToChaos = primaryCurrency === 'divine' ? fallbackDivineToChaos : 1;
  }

  let divineToChaos: number | null = null;
  let exaltedToChaos: number | null = null;

  if (primaryCurrency === 'divine') {
    divineToChaos = primaryToChaos;
    if (typeof rates.exalted === 'number' && rates.exalted > 0) {
      exaltedToChaos = primaryToChaos / rates.exalted;
    }
  } else if (primaryCurrency === 'exalted') {
    exaltedToChaos = primaryToChaos;
    if (typeof rates.divine === 'number' && rates.divine > 0) {
      divineToChaos = primaryToChaos / rates.divine;
    }
  } else if (primaryCurrency === 'chaos') {
    if (typeof rates.divine === 'number' && rates.divine > 0) {
      divineToChaos = 1 / rates.divine;
    }
    if (typeof rates.exalted === 'number' && rates.exalted > 0) {
      exaltedToChaos = 1 / rates.exalted;
    }
  }

  const effectiveDivineRate = divineToChaos && divineToChaos > 0 ? divineToChaos : fallbackDivineToChaos;
  const now = new Date().toISOString();
  const entries: PriceEntry[] = [];

  for (const line of lines) {
    const id = line.id ?? '';
    const meta = metaById.get(id);
    const displayName = (meta?.name ?? line.name ?? '').trim();
    if (!displayName) continue;
    if (typeof line.primaryValue !== 'number' || !Number.isFinite(line.primaryValue) || line.primaryValue < 0) {
      continue;
    }

    const chaosValue = Number((line.primaryValue * primaryToChaos).toFixed(4));
    const divineValue = Number((chaosValue / effectiveDivineRate).toFixed(4));
    const change7d =
      typeof line.sparkline?.totalChange === 'number' && Number.isFinite(line.sparkline.totalChange)
        ? Number(line.sparkline.totalChange.toFixed(1))
        : 0;

    if (displayName.toLowerCase() === 'divine orb' && chaosValue > 0) {
      divineToChaos = chaosValue;
    }
    if (displayName.toLowerCase() === 'exalted orb' && chaosValue > 0) {
      exaltedToChaos = chaosValue;
    }

    const iconMeta = inferIconMeta(displayName, category);

    entries.push({
      id: id || normalizeItemKey(displayName).replace(/[^a-z0-9]+/g, '-'),
      name: displayName,
      category,
      tabId: iconMeta.tabId,
      chaosValue,
      divineValue,
      change7d,
      iconUrl: sanitizeIconUrl(meta?.image),
      iconKind: iconMeta.iconKind,
      accentColor: iconMeta.accentColor,
      updatedAt: now,
    });
  }

  return {
    entries,
    divineToChaos: divineToChaos ? Number(divineToChaos.toFixed(2)) : null,
    exaltedToChaos: exaltedToChaos ? Number(exaltedToChaos.toFixed(4)) : null,
  };
}
