import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { createZipBuffer } from './src/utils/zipBuilder';
import {
  buildEmptyPriceSnapshot,
  normalizeItemKey,
  POE2_EXCHANGE_CATEGORIES,
  SPECIAL_TABS,
} from './src/data/poe2Catalog';
import {
  parseLeaguesResponse,
  parsePoeNinjaExchangeOverview,
  selectActiveChallengeLeague,
  type PoeNinjaExchangeResponse,
} from './src/utils/poeNinjaParser';
import { reconcileRecognizedItems } from './src/utils/valuation';
import type {
  ExchangeCategory,
  LeagueInfo,
  PriceEntry,
  PriceSnapshot,
  RawRecognizedItem,
  SpecialTabId,
} from './src/types/poe2';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const POE_NINJA_USER_AGENT = 'ExileLens-PoE2-Overlay/1.0 (+https://poe.ninja/poe2)';
const ALLOWED_LEAGUE_RE = /^[a-zA-Z0-9 _'-]{1,64}$/;
const ALLOWED_CATEGORIES = new Set<string>(POE2_EXCHANGE_CATEGORIES);
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const VALID_TAB_IDS = new Set<string>(SPECIAL_TABS.map((t) => t.id));
const ALLOWED_HOST_RE = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;

const DESKTOP_APP_ALLOWLIST = [
  'package.json',
  'START_EXILELENS.bat',
  'BUILD_EXE.bat',
  'README.md',
  'src/main.cjs',
  'src/preload.cjs',
  'src/poeNinja.cjs',
  'src/overlay.html',
  'src/roi-selector.html',
  'src/summary.html',
  'src/control.html',
] as const;

function resolveRecognitionServerUrl(req: express.Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && /^https?:\/\/[a-zA-Z0-9.-]+(?::\d{1,5})?(\/.*)?$/.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const proto = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : req.protocol;
  const host = req.get('host')?.trim();
  if (host && ALLOWED_HOST_RE.test(host)) {
    return `${proto}://${host}`;
  }
  return `http://localhost:${PORT}`;
}

const LEAGUE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const PRICE_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes (client polls hourly)

let cachedLeagues: { data: LeagueInfo[]; fetchedAt: number } | null = null;
const cachedPriceSnapshots = new Map<string, { data: PriceSnapshot; fetchedAt: number }>();

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': POE_NINJA_USER_AGENT,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from poe.ninja`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function getPoeNinjaLeagues(forceRefresh = false): Promise<{
  leagues: LeagueInfo[];
  activeLeague: string;
  source: 'live' | 'server-cache' | 'baseline';
}> {
  const now = Date.now();
  if (!forceRefresh && cachedLeagues && now - cachedLeagues.fetchedAt < LEAGUE_CACHE_TTL_MS) {
    return {
      leagues: cachedLeagues.data,
      activeLeague: selectActiveChallengeLeague(cachedLeagues.data),
      source: 'server-cache',
    };
  }

  try {
    const raw = await fetchJsonWithTimeout<unknown>('https://poe.ninja/poe2/api/economy/leagues');
    const leagues = parseLeaguesResponse(raw);
    if (leagues.length > 0) {
      cachedLeagues = { data: leagues, fetchedAt: now };
      return {
        leagues,
        activeLeague: selectActiveChallengeLeague(leagues),
        source: 'live',
      };
    }
  } catch (err) {
    console.warn('[poe.ninja] Leagues fetch failed, using fallback:', (err as Error).message);
  }

  if (cachedLeagues) {
    return {
      leagues: cachedLeagues.data,
      activeLeague: selectActiveChallengeLeague(cachedLeagues.data),
      source: 'server-cache',
    };
  }

  const empty = buildEmptyPriceSnapshot();
  return {
    leagues: empty.leagues,
    activeLeague: 'Standard',
    source: 'baseline',
  };
}

async function fetchLivePoeNinjaPrices(
  requestedLeague: string | null,
  forceRefresh = false
): Promise<PriceSnapshot> {
  const leagueInfo = await getPoeNinjaLeagues(forceRefresh);
  const targetLeague =
    requestedLeague && ALLOWED_LEAGUE_RE.test(requestedLeague)
      ? requestedLeague
      : leagueInfo.activeLeague;

  const cacheKey = targetLeague.toLowerCase();
  const now = Date.now();
  const existingCache = cachedPriceSnapshots.get(cacheKey);
  if (!forceRefresh && existingCache && now - existingCache.fetchedAt < PRICE_CACHE_TTL_MS) {
    return {
      ...existingCache.data,
      source: 'server-cache',
      offlineFallback: false,
    };
  }

  const mergedPrices: Record<string, PriceEntry> = {};
  let divineToChaos = 1;
  let exaltedToChaos = 1;
  let liveCategoriesCount = 0;

  // Fetch Currency first so we lock in the exact Divine-to-Chaos conversion rate
  const primaryCategories: ExchangeCategory[] = ['Currency'];
  const secondaryCategories = POE2_EXCHANGE_CATEGORIES.filter((c) => c !== 'Currency');

  const fetchCategory = async (category: ExchangeCategory) => {
    if (!ALLOWED_CATEGORIES.has(category)) return null;
    const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(
      targetLeague
    )}&type=${encodeURIComponent(category)}`;
    try {
      const payload = await fetchJsonWithTimeout<PoeNinjaExchangeResponse>(url, 8000);
      return { category, payload };
    } catch {
      return null;
    }
  };

  for (const cat of primaryCategories) {
    const res = await fetchCategory(cat);
    if (res && Array.isArray(res.payload?.lines) && res.payload.lines.length > 0) {
      const parsed = parsePoeNinjaExchangeOverview(res.payload, res.category, divineToChaos);
      if (parsed.divineToChaos && parsed.divineToChaos > 0) {
        divineToChaos = parsed.divineToChaos;
      }
      if (parsed.exaltedToChaos && parsed.exaltedToChaos > 0) {
        exaltedToChaos = parsed.exaltedToChaos;
      }
      for (const entry of parsed.entries) {
        mergedPrices[normalizeItemKey(entry.name)] = entry;
      }
      liveCategoriesCount += 1;
    }
  }

  const secondaryResults = await Promise.all(secondaryCategories.map((cat) => fetchCategory(cat)));
  for (const res of secondaryResults) {
    if (!res || !Array.isArray(res.payload?.lines) || res.payload.lines.length === 0) continue;
    const parsed = parsePoeNinjaExchangeOverview(res.payload, res.category, divineToChaos);
    for (const entry of parsed.entries) {
      mergedPrices[normalizeItemKey(entry.name)] = entry;
    }
    liveCategoriesCount += 1;
  }

  // Always guarantee Chaos Orb = 1.0c
  const chaosKey = normalizeItemKey('Chaos Orb');
  if (mergedPrices[chaosKey]) {
    mergedPrices[chaosKey] = {
      ...mergedPrices[chaosKey],
      chaosValue: 1,
      divineValue: Number((1 / Math.max(1, divineToChaos)).toFixed(4)),
    };
  }

  if (liveCategoriesCount > 0) {
    const snapshot: PriceSnapshot = {
      league: targetLeague,
      leagues: leagueInfo.leagues,
      divineToChaos: Number(divineToChaos.toFixed(2)),
      exaltedToChaos: Number(exaltedToChaos.toFixed(4)),
      prices: mergedPrices,
      fetchedAt: new Date().toISOString(),
      source: 'live',
      offlineFallback: false,
    };
    cachedPriceSnapshots.set(cacheKey, { data: snapshot, fetchedAt: now });
    return snapshot;
  }

  // Fallback to last-known-good server cache if poe.ninja is unreachable
  if (existingCache) {
    return {
      ...existingCache.data,
      source: 'server-cache',
      offlineFallback: true,
      errorMessage: 'poe.ninja aktuell nicht erreichbar – zwischengespeicherte Server-Preise aktiv.',
    };
  }

  return {
    ...buildEmptyPriceSnapshot(),
    league: targetLeague,
    leagues: leagueInfo.leagues,
    source: 'empty',
    offlineFallback: true,
    errorMessage: 'poe.ninja aktuell nicht erreichbar – bitte lokale zwischengespeicherte Preise prüfen.',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/download-desktop-app', (req, res) => {
    try {
      const desktopRoot = path.resolve(__dirname, 'desktop');
      const entries: Array<{ name: string; content: Buffer | string }> = [];

      for (const relPath of DESKTOP_APP_ALLOWLIST) {
        const fullPath = path.resolve(desktopRoot, relPath);
        if (!fullPath.startsWith(desktopRoot + path.sep)) {
          throw new Error(`Unsafe desktop path: ${relPath}`);
        }
        let content: Buffer | string = fs.readFileSync(fullPath);
        // Ensure Windows Batch files always use CRLF line endings
        if (relPath.endsWith('.bat')) {
          content = content.toString('utf8').replace(/\r?\n/g, '\r\n');
        }
        entries.push({
          name: `ExileLens-PoE2-Desktop/${relPath}`,
          content,
        });
      }

      const recognitionServerUrl = resolveRecognitionServerUrl(req);
      entries.push({
        name: 'ExileLens-PoE2-Desktop/config.default.json',
        content: JSON.stringify({ recognitionServerUrl }, null, 2) + '\n',
      });

      const zipBuffer = createZipBuffer(entries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="ExileLens-PoE2-Desktop.zip"');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.setHeader('Cache-Control', 'no-store');
      res.send(zipBuffer);
    } catch (err) {
      console.error('[/api/download-desktop-app] Packaging failed:', err);
      res.status(500).json({
        error: 'Desktop-App-Paket konnte nicht erstellt werden.',
      });
    }
  });

  app.get('/api/poe-ninja/leagues', async (req, res) => {
    try {
      const force = req.query.force === '1';
      const result = await getPoeNinjaLeagues(force);
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: 'Ligen konnten nicht von poe.ninja geladen werden.',
        details: (err as Error).message,
      });
    }
  });

  app.get('/api/poe-ninja/prices', async (req, res) => {
    try {
      const rawLeague = typeof req.query.league === 'string' ? req.query.league.trim() : null;
      if (rawLeague && !ALLOWED_LEAGUE_RE.test(rawLeague)) {
        res.status(400).json({ error: 'Ungültiger Liga-Name.' });
        return;
      }
      const force = req.query.force === '1';
      const snapshot = await fetchLivePoeNinjaPrices(rawLeague, force);
      res.json(snapshot);
    } catch (err) {
      res.status(502).json({
        error: 'Preise konnten nicht von poe.ninja geladen werden.',
        details: (err as Error).message,
      });
    }
  });

  app.post('/api/recognize', async (req, res) => {
    try {
      const { imageBase64, mimeType, hintTabId, league } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        hintTabId?: string;
        league?: string;
      };

      if (typeof imageBase64 !== 'string' || imageBase64.length < 32 || imageBase64.length > 7_500_000) {
        res.status(400).json({ error: 'Ungültige oder fehlende Bilddaten.' });
        return;
      }

      const safeMime =
        typeof mimeType === 'string' && ALLOWED_MIME_TYPES.has(mimeType) ? mimeType : 'image/png';
      const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');

      if (!ai) {
        res.status(503).json({
          error:
            'Bilderkennungs-Dienst nicht konfiguriert (GEMINI_API_KEY fehlt in den Server-Umgebungsvariablen).',
        });
        return;
      }

      const safeLeague =
        typeof league === 'string' && ALLOWED_LEAGUE_RE.test(league) ? league : null;
      const priceSnapshot = await fetchLivePoeNinjaPrices(safeLeague, false);
      const safeHint =
        typeof hintTabId === 'string' && VALID_TAB_IDS.has(hintTabId) ? hintTabId : 'auto';
      const allEntries = Object.values(priceSnapshot.prices);
      const prioritized =
        safeHint !== 'auto'
          ? [
              ...allEntries.filter((p) => p.tabId === safeHint),
              ...allEntries.filter((p) => p.tabId !== safeHint),
            ]
          : allEntries;
      const catalogNames = prioritized.map((p) => p.name).slice(0, 420);

      const prompt = [
        'Analyze this Path of Exile 2 (PoE2) stash tab screenshot region with extreme precision.',
        'Your job is ZERO-ERROR item identification AND exact stack quantity OCR.',
        `Active tab hint: ${safeHint}. Detect the actual special tab type from: currency, abyss, jewels, delirium, essence, fragments, ritual, gems.`,
        'For EVERY occupied item slot visible in the image:',
        '1. Identify the exact canonical English PoE2 item name (preferring exact matches from the catalog below when applicable).',
        '2. Read the exact integer stack size number printed in the top-left corner of the icon. If no number is printed, quantity is 1. NEVER confuse 0/O, 1/7, 5/S, 6/8, or misread multi-digit numbers.',
        '3. Return the tight bounding box of the item slot in percentages (0..100) relative to the image: xPct, yPct, wPct, hPct.',
        '4. Return a calibrated confidence score between 0 and 1. Use < 0.94 if any digit or icon is partially obscured.',
        'Known PoE2 catalog items:',
        catalogNames.join(', '),
      ].join('\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        generation_config: {
          thinking_level: 'medium',
        },
        input: [
          {
            type: 'image',
            mime_type: safeMime,
            data: cleanBase64,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              detectedTabId: {
                type: 'string',
                description:
                  'One of currency, abyss, jewels, delirium, essence, fragments, ritual, gems',
              },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    quantity: { type: 'integer' },
                    xPct: { type: 'number' },
                    yPct: { type: 'number' },
                    wPct: { type: 'number' },
                    hPct: { type: 'number' },
                    confidence: { type: 'number' },
                  },
                  required: ['name', 'quantity', 'xPct', 'yPct', 'wPct', 'hPct', 'confidence'],
                },
              },
            },
            required: ['detectedTabId', 'items'],
          },
        },
      });

      const rawText = interaction.output_text?.trim() ?? '{}';
      const parsed = JSON.parse(rawText) as {
        detectedTabId?: string;
        items?: RawRecognizedItem[];
      };

      const detectedTabId: SpecialTabId =
        typeof parsed.detectedTabId === 'string' && VALID_TAB_IDS.has(parsed.detectedTabId)
          ? (parsed.detectedTabId as SpecialTabId)
          : safeHint !== 'auto'
            ? (safeHint as SpecialTabId)
            : 'currency';

      const reconciled = reconcileRecognizedItems(
        Array.isArray(parsed.items) ? parsed.items : [],
        priceSnapshot.prices
      );

      res.json({
        detectedTabId,
        items: reconciled,
        league: priceSnapshot.league,
        divineToChaos: priceSnapshot.divineToChaos,
        scannedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error('[/api/recognize] Vision error:', err);
      res.status(502).json({
        error: 'KI-Item-Erkennung fehlgeschlagen.',
        details: (err as Error).message,
      });
    }
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ExileLens server listening on http://localhost:${PORT}`);
  });
}

startServer();
