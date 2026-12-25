import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { createZipBuffer } from './src/utils/zipBuilder';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

// Reuse the Desktop App's own poe.ninja module so live catalog stats match 1:1
const {
  SPECIAL_TABS,
  fetchPoeNinjaSnapshot,
} = require('./desktop/src/poeNinja.cjs') as {
  SPECIAL_TABS: Array<{ id: string; label: string; shortLabel: string; subTabs: string[] }>;
  fetchPoeNinjaSnapshot: (
    leagueOverride?: string | null,
    options?: { probeFutureCategories?: boolean }
  ) => Promise<{
    league: string;
    leagues: Array<{ id?: string; name?: string }>;
    divineToChaos: number;
    activeCategories: string[];
    prices: Record<
      string,
      {
        name: string;
        category: string;
        tabId: string;
        subTab: string;
        aspect: string;
        chaosValue: number;
        divineValue: number;
        iconUrl?: string;
      }
    >;
    fetchedAt: string;
    offlineFallback: boolean;
  }>;
};

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const USER_AGENT = 'ExileLens-PoE2-Desktop-Portal/2.0 (+https://poe.ninja/poe2)';

const DESKTOP_APP_ALLOWLIST = [
  'package.json',
  'START_EXILELENS.bat',
  'BUILD_EXE.bat',
  'README.md',
  'src/main.cjs',
  'src/preload.cjs',
  'src/poeNinja.cjs',
  'src/visionCore.cjs',
  'src/poe2Vision.js',
  'src/summary.cjs',
  'src/updater.cjs',
  'src/overlay.html',
  'src/roi-selector.html',
  'src/summary.html',
  'src/control.html',
] as const;

const PREVIEW_FILE_ALLOWLIST = new Map<string, string>([
  ['control.html', 'text/html; charset=utf-8'],
  ['summary.html', 'text/html; charset=utf-8'],
  ['overlay.html', 'text/html; charset=utf-8'],
  ['roi-selector.html', 'text/html; charset=utf-8'],
  ['poe2Vision.js', 'application/javascript; charset=utf-8'],
]);

const ALLOWED_ICON_HOSTS = new Set(['assets.poe.ninja', 'web.poecdn.com']);
const STATUS_CACHE_TTL_MS = 15 * 60 * 1000;

let cachedStatus: {
  fetchedAtMs: number;
  payload: {
    appVersion: string;
    league: string;
    divineToChaos: number;
    activeCategories: string[];
    totalItems: number;
    categoryCounts: Record<string, number>;
    tabCounts: Record<string, number>;
    samplePrices: Array<{
      name: string;
      category: string;
      tabId: string;
      subTab: string;
      chaosValue: number;
      divineValue: number;
      iconUrl?: string;
    }>;
    tabs: typeof SPECIAL_TABS;
    fetchedAt: string;
    fileCount: number;
  };
} | null = null;

const PORTABLE_EXE_FILENAME = 'ExileLens-PoE2-Portable.exe';
const PORTABLE_EXE_PATH = path.resolve(__dirname, 'desktop', 'dist', PORTABLE_EXE_FILENAME);

function readDesktopVersion(): string {
  try {
    const pkgPath = path.resolve(__dirname, 'desktop', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version || '2.1.0';
  } catch {
    return '2.1.0';
  }
}

function getPortableExeInfo(): {
  portableExeReady: boolean;
  portableExeSizeBytes: number;
  portableExeFilename: string;
} {
  try {
    const stat = fs.statSync(PORTABLE_EXE_PATH);
    if (!stat.isFile() || stat.size < 1024 * 1024) {
      return { portableExeReady: false, portableExeSizeBytes: 0, portableExeFilename: PORTABLE_EXE_FILENAME };
    }
    const fd = fs.openSync(PORTABLE_EXE_PATH, 'r');
    const magic = Buffer.alloc(2);
    try {
      fs.readSync(fd, magic, 0, 2, 0);
    } finally {
      fs.closeSync(fd);
    }
    const isPe = magic[0] === 0x4d && magic[1] === 0x5a; // 'MZ'
    return {
      portableExeReady: isPe,
      portableExeSizeBytes: isPe ? stat.size : 0,
      portableExeFilename: PORTABLE_EXE_FILENAME,
    };
  } catch {
    return { portableExeReady: false, portableExeSizeBytes: 0, portableExeFilename: PORTABLE_EXE_FILENAME };
  }
}

async function getDesktopStatus(force = false) {
  const now = Date.now();
  const exeInfo = getPortableExeInfo();
  if (!force && cachedStatus && now - cachedStatus.fetchedAtMs < STATUS_CACHE_TTL_MS) {
    return { ...cachedStatus.payload, ...exeInfo };
  }

  const snap = await fetchPoeNinjaSnapshot(null, { probeFutureCategories: true });
  const entries = Object.values(snap.prices);
  const categoryCounts: Record<string, number> = {};
  const tabCounts: Record<string, number> = {};

  for (const entry of entries) {
    categoryCounts[entry.category] = (categoryCounts[entry.category] || 0) + 1;
    tabCounts[entry.tabId] = (tabCounts[entry.tabId] || 0) + 1;
  }

  // Provide top representative priced items (with real official icons) for release preview/status
  const samplePrices = entries
    .filter((e) => e.iconUrl && e.chaosValue > 0)
    .sort((a, b) => b.chaosValue - a.chaosValue)
    .slice(0, 120)
    .map((e) => ({
      name: e.name,
      category: e.category,
      tabId: e.tabId,
      subTab: e.subTab,
      chaosValue: e.chaosValue,
      divineValue: e.divineValue,
      iconUrl: e.iconUrl,
    }));

  const payload = {
    appVersion: readDesktopVersion(),
    league: snap.league,
    divineToChaos: snap.divineToChaos,
    activeCategories: snap.activeCategories,
    totalItems: entries.length,
    categoryCounts,
    tabCounts,
    samplePrices,
    tabs: SPECIAL_TABS,
    fetchedAt: snap.fetchedAt,
    fileCount: DESKTOP_APP_ALLOWLIST.length + 1,
  };

  cachedStatus = { fetchedAtMs: now, payload };
  return { ...payload, ...exeInfo };
}

async function startServer() {
  const app = express();
  app.set('etag', false);

  app.get('/api/desktop-status', async (req, res) => {
    try {
      const force = req.query.force === '1';
      const status = await getDesktopStatus(force);
      res.setHeader('Cache-Control', 'no-store');
      res.json(status);
    } catch (err) {
      console.error('[/api/desktop-status] Error:', err);
      const exeInfo = getPortableExeInfo();
      res.status(502).json({
        appVersion: readDesktopVersion(),
        league: 'Standard',
        divineToChaos: 1,
        activeCategories: [],
        totalItems: 0,
        categoryCounts: {},
        tabCounts: {},
        samplePrices: [],
        tabs: SPECIAL_TABS,
        fetchedAt: new Date().toISOString(),
        fileCount: DESKTOP_APP_ALLOWLIST.length + 1,
        ...exeInfo,
        error: 'poe.ninja aktuell nicht erreichbar.',
      });
    }
  });

  app.get('/api/download-desktop-app', (_req, res) => {
    try {
      const desktopRoot = path.resolve(__dirname, 'desktop');
      const entries: Array<{ name: string; content: Buffer | string }> = [];

      for (const relPath of DESKTOP_APP_ALLOWLIST) {
        const fullPath = path.resolve(desktopRoot, relPath);
        if (!fullPath.startsWith(desktopRoot + path.sep)) {
          throw new Error(`Unsafe desktop path: ${relPath}`);
        }
        let content: Buffer | string = fs.readFileSync(fullPath);
        if (relPath.endsWith('.bat')) {
          content = content.toString('utf8').replace(/\r?\n/g, '\r\n');
        }
        entries.push({
          name: `ExileLens-PoE2-Desktop/${relPath}`,
          content,
        });
      }

      entries.push({
        name: 'ExileLens-PoE2-Desktop/config.default.json',
        content:
          JSON.stringify(
            {
              updater: {
                repo: '',
                branch: 'main',
                autoUpdateOnPush: true,
              },
            },
            null,
            2
          ) + '\n',
      });

      const zipBuffer = createZipBuffer(entries);
      res.status(200);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="ExileLens-PoE2-Desktop.zip"');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store, no-transform');
      res.end(zipBuffer);
    } catch (err) {
      console.error('[/api/download-desktop-app] Packaging failed:', err);
      res.status(500).json({ error: 'Desktop-App-Paket konnte nicht erstellt werden.' });
    }
  });

  app.get('/api/download-desktop-exe', (_req, res) => {
    const exeInfo = getPortableExeInfo();
    if (!exeInfo.portableExeReady) {
      res.status(404).json({
        error: 'Portable .exe ist aktuell nicht gebaut. Nutze das .zip-Paket mit BUILD_EXE.bat.',
      });
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${PORTABLE_EXE_FILENAME}"`);
    res.setHeader('Content-Length', String(exeInfo.portableExeSizeBytes));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, no-transform');

    const stream = fs.createReadStream(PORTABLE_EXE_PATH);
    stream.on('error', (err) => {
      console.error('[/api/download-desktop-exe] Stream error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Portable .exe konnte nicht gestreamt werden.' });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  });

  // Strictly allowlisted read-only preview of Electron Desktop UI files for visual verification
  app.get('/api/desktop-preview/:file', (req, res) => {
    const file = String(req.params.file || '');
    const contentType = PREVIEW_FILE_ALLOWLIST.get(file);
    if (!contentType) {
      res.status(404).json({ error: 'Preview-Datei nicht erlaubt.' });
      return;
    }
    const desktopSrcDir = path.resolve(__dirname, 'desktop', 'src');
    const targetPath = path.resolve(desktopSrcDir, file);
    if (!targetPath.startsWith(desktopSrcDir + path.sep)) {
      res.status(400).json({ error: 'Ungültiger Pfad.' });
      return;
    }
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(targetPath);
  });

  // Strictly allowlisted icon proxy (assets.poe.ninja & web.poecdn.com) for Desktop preview & vision testing
  const iconCache = new Map<string, { buf: Buffer; contentType: string }>();
  app.get('/api/preview-icon', async (req, res) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        res.status(400).end();
        return;
      }
      const validPath =
        (parsed.hostname === 'assets.poe.ninja' && parsed.pathname.startsWith('/poe2/items/')) ||
        (parsed.hostname === 'web.poecdn.com' && parsed.pathname.startsWith('/gen/image/'));
      if (parsed.protocol !== 'https:' || !ALLOWED_ICON_HOSTS.has(parsed.hostname) || !validPath) {
        res.status(400).end();
        return;
      }
      const safeUrl = parsed.toString();
      const cached = iconCache.get(safeUrl);
      if (cached) {
        res.setHeader('Content-Type', cached.contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
        res.send(cached.buf);
        return;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const upstream = await fetch(safeUrl, {
          headers: { 'User-Agent': USER_AGENT },
          signal: controller.signal,
        });
        if (!upstream.ok) {
          res.status(upstream.status).end();
          return;
        }
        const contentType = upstream.headers.get('content-type') || 'image/webp';
        if (!contentType.startsWith('image/')) {
          res.status(415).end();
          return;
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (iconCache.size < 1200) {
          iconCache.set(safeUrl, { buf, contentType });
        }
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
        res.send(buf);
      } finally {
        clearTimeout(timer);
      }
    } catch {
      res.status(502).end();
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
    console.log(`ExileLens Desktop Release Server listening on http://localhost:${PORT}`);
  });
}

startServer();
