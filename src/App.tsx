/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Crosshair,
  Download,
  FileArchive,
  GitBranch,
  Grid2x2,
  Loader2,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';

interface DesktopTabMeta {
  id: string;
  label: string;
  shortLabel: string;
  subTabs: string[];
}

interface DesktopStatusResponse {
  appVersion: string;
  league: string;
  divineToChaos: number;
  activeCategories: string[];
  totalItems: number;
  categoryCounts: Record<string, number>;
  tabCounts: Record<string, number>;
  tabs: DesktopTabMeta[];
  fetchedAt: string;
  fileCount: number;
  portableExeReady?: boolean;
  portableExeSizeBytes?: number;
  portableExeFilename?: string;
  error?: string;
}

interface DownloadProgressState {
  target: 'exe' | 'zip' | null;
  loadedBytes: number;
  totalBytes: number;
  message: string | null;
  error: string | null;
}

const FALLBACK_TABS: DesktopTabMeta[] = [
  { id: 'currency', label: 'Currency Tab', shortLabel: 'Currency', subTabs: ['Standard'] },
  { id: 'fragments', label: 'Fragments Tab', shortLabel: 'Fragments', subTabs: ['Fragments', 'Tablets', 'Pinnacle'] },
  { id: 'augments', label: 'Augments Tab', shortLabel: 'Augments', subTabs: ['Runes', 'Warding & Special Runes', 'Soul Cores', 'Idols'] },
  { id: 'gems', label: 'Gems Tab', shortLabel: 'Gems', subTabs: ['Uncut Gems', 'Lineage Gems'] },
  { id: 'breach', label: 'Breach Tab', shortLabel: 'Breach', subTabs: ['Catalysts & Splinters'] },
  { id: 'ritual', label: 'Ritual Tab', shortLabel: 'Ritual', subTabs: ['Omens & Audience'] },
  { id: 'abyss', label: 'Abyss Tab', shortLabel: 'Abyss', subTabs: ['Bones & Currencies'] },
  { id: 'delirium', label: 'Delirium Tab', shortLabel: 'Delirium', subTabs: ['Emotions & Simulacrum'] },
  { id: 'essence', label: 'Essence Tab', shortLabel: 'Essence', subTabs: ['Essences'] },
  { id: 'expedition', label: 'Expedition Tab', shortLabel: 'Expedition', subTabs: ['Artifacts & Sagas'] },
  { id: 'flask', label: 'Flask & Charm Tab', shortLabel: 'Flask', subTabs: ['Unique Flasks', 'Charms'] },
  { id: 'stash', label: 'Normal / Quad Stash', shortLabel: 'Stash / Quad', subTabs: ['Normal 12×12', 'Quad 24×24'] },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function App() {
  const [status, setStatus] = useState<DesktopStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [downloadState, setDownloadState] = useState<DownloadProgressState>({
    target: null,
    loadedBytes: 0,
    totalBytes: 0,
    message: null,
    error: null,
  });

  const loadStatus = async (force = false) => {
    try {
      if (force) setRefreshing(true);
      else setLoading(true);
      const res = await fetch(force ? '/api/desktop-status?force=1' : '/api/desktop-status', {
        cache: 'no-store',
      });
      const data = (await res.json()) as DesktopStatusResponse;
      setStatus(data);
    } catch {
      // Keep previous status if network temporarily unavailable
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadStatus(false);
  }, []);

  /**
   * Verified Blob download (works reliably inside iframes & behind Cloud Run's 32 MiB HTTP limit).
   * - Portable .exe: downloads in 6 MB verified chunks with 3x retry per chunk, validates MZ PE header
   *   and full SHA-256 checksum before saving.
   * - .zip source package: validates PK\x03\x04 signature before saving.
   */
  const triggerVerifiedDownload = async (kind: 'exe' | 'zip') => {
    if (downloadState.target !== null) return;

    let filename =
      kind === 'exe'
        ? status?.portableExeFilename || 'ExileLens-PoE2-Portable.exe'
        : 'ExileLens-PoE2-Desktop.zip';
    const mime = kind === 'exe' ? 'application/octet-stream' : 'application/zip';

    setDownloadState({
      target: kind,
      loadedBytes: 0,
      totalBytes: kind === 'exe' ? status?.portableExeSizeBytes || 0 : 0,
      message: kind === 'exe' ? 'Prüfe Portable .exe & starte Chunk-Download…' : 'Erstelle & prüfe .zip-Archiv…',
      error: null,
    });

    try {
      let bytes: Uint8Array;

      if (kind === 'exe') {
        const metaRes = await fetch('/api/download-desktop-exe/meta', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!metaRes.ok) {
          throw new Error(`Portable .exe nicht bereit (HTTP ${metaRes.status})`);
        }
        const meta = (await metaRes.json()) as {
          ready: boolean;
          filename?: string;
          sizeBytes: number;
          sha256?: string;
          chunkSize?: number;
        };
        if (!meta.ready || !Number.isFinite(meta.sizeBytes) || meta.sizeBytes < 1024 * 1024) {
          throw new Error('Portable .exe-Metadaten ungültig.');
        }

        if (meta.filename) filename = meta.filename;
        const totalBytes = meta.sizeBytes;
        const chunkSize = Math.min(Math.max(1024 * 1024, meta.chunkSize || 6 * 1024 * 1024), 8 * 1024 * 1024);
        const totalChunks = Math.ceil(totalBytes / chunkSize);
        bytes = new Uint8Array(totalBytes);

        setDownloadState({
          target: 'exe',
          loadedBytes: 0,
          totalBytes,
          message: `Lade Portable .exe (0 / ${totalChunks} Pakete)…`,
          error: null,
        });

        let offset = 0;
        let chunkIdx = 0;
        while (offset < totalBytes) {
          const reqLen = Math.min(chunkSize, totalBytes - offset);
          let chunkBuf: Uint8Array | null = null;
          let lastErr: Error | null = null;

          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const chunkRes = await fetch(
                `/api/download-desktop-exe?offset=${offset}&length=${reqLen}`,
                {
                  method: 'GET',
                  credentials: 'same-origin',
                  cache: 'no-store',
                }
              );
              if (chunkRes.status !== 206 && chunkRes.status !== 200) {
                throw new Error(`Chunk ${chunkIdx + 1} HTTP ${chunkRes.status}`);
              }
              const arr = new Uint8Array(await chunkRes.arrayBuffer());
              if (arr.byteLength !== reqLen) {
                throw new Error(
                  `Unvollständiger Chunk ${chunkIdx + 1} (${arr.byteLength} statt ${reqLen} Bytes)`
                );
              }
              chunkBuf = arr;
              break;
            } catch (err) {
              lastErr = err instanceof Error ? err : new Error('Chunk-Übertragung fehlgeschlagen');
              if (attempt < 2) {
                await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
              }
            }
          }

          if (!chunkBuf) {
            throw lastErr || new Error(`Chunk ${chunkIdx + 1} fehlgeschlagen.`);
          }

          bytes.set(chunkBuf, offset);
          offset += reqLen;
          chunkIdx++;

          setDownloadState({
            target: 'exe',
            loadedBytes: offset,
            totalBytes,
            message: `Lade Portable .exe (${chunkIdx} / ${totalChunks} Pakete · ${formatBytes(offset)} / ${formatBytes(totalBytes)})…`,
            error: null,
          });
        }

        // Verify Windows PE Executable signature: MZ (0x4D 0x5A)
        if (bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
          throw new Error('EXE-Signaturprüfung fehlgeschlagen (keine gültige Windows-Anwendung).');
        }

        // Verify full SHA-256 checksum when Web Crypto subtle API is available
        if (meta.sha256 && window.crypto?.subtle?.digest) {
          setDownloadState((prev) => ({
            ...prev,
            message: 'Prüfe SHA-256 Integrität der Portable .exe…',
          }));
          const digestBuf = await window.crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer);
          const actualHash = Array.from(new Uint8Array(digestBuf))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
          if (actualHash !== meta.sha256.toLowerCase()) {
            throw new Error('SHA-256 Integritätsprüfung fehlgeschlagen — bitte erneut herunterladen.');
          }
        }
      } else {
        const res = await fetch('/api/download-desktop-app', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!res.ok) {
          throw new Error(`Server meldete HTTP ${res.status}`);
        }
        bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.byteLength < 1024) {
          throw new Error('Die heruntergeladene ZIP-Datei ist unerwartet klein oder leer.');
        }
        // Verify PKZIP Local File Header signature: PK\x03\x04
        if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
          throw new Error('ZIP-Signaturprüfung fehlgeschlagen (kein gültiges PKZIP-Archiv).');
        }
      }

      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);

      setDownloadState({
        target: null,
        loadedBytes: bytes.byteLength,
        totalBytes: bytes.byteLength,
        message: `${filename} geprüft & heruntergeladen (${formatBytes(bytes.byteLength)}).`,
        error: null,
      });
    } catch (err) {
      setDownloadState({
        target: null,
        loadedBytes: 0,
        totalBytes: 0,
        message: null,
        error: err instanceof Error ? err.message : 'Download fehlgeschlagen.',
      });
    }
  };

  const tabs = status?.tabs && status.tabs.length > 0 ? status.tabs : FALLBACK_TABS;
  const appVersion = status?.appVersion || '2.25.0';
  const league = status?.league || (loading ? 'Lade Liga…' : 'Standard');
  const totalItems = status?.totalItems ?? 0;
  const exeReady = Boolean(status?.portableExeReady);
  const exeSizeLabel = status?.portableExeSizeBytes ? formatBytes(status.portableExeSizeBytes) : '';
  const isDownloading = downloadState.target !== null;

  const exeProgressPct =
    downloadState.target === 'exe' && downloadState.totalBytes > 0
      ? Math.min(100, Math.round((downloadState.loadedBytes / downloadState.totalBytes) * 100))
      : null;

  return (
    <div className="min-h-screen bg-[#090A0D] text-[#EAE4D8] flex flex-col">
      {/* Slim 3-Zone Top Bar: Wordmark | 4 Single-Line Nav Links | 1 Primary CTA */}
      <header className="sticky top-0 z-30 border-b border-[#222735] bg-[#0B0D12]/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3.5">
          <a href="#download" className="flex items-center gap-3 shrink-0">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-md border border-[#C89B3C]/50 bg-gradient-to-b from-[#211B12] to-[#11131A]"
              aria-hidden="true"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                <polygon points="12,2 21,12 12,22 3,12" stroke="#E8C67D" strokeWidth="1.8" />
                <circle cx="12" cy="12" r="3.4" fill="#E8C67D" />
              </svg>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-[family-name:var(--font-display)] text-base font-bold tracking-[0.12em] text-[#F2DFB4]">
                EXILELENS
              </span>
              <span className="font-mono text-xs text-[#C89B3C]">v{appVersion}</span>
            </div>
          </a>

          <nav aria-label="Hauptnavigation" className="hidden items-center gap-7 md:flex">
            <a
              href="#download"
              className="whitespace-nowrap text-xs font-medium text-[#A9B0C0] transition hover:text-[#F2DFB4]"
            >
              Download
            </a>
            <a
              href="#funktionen"
              className="whitespace-nowrap text-xs font-medium text-[#A9B0C0] transition hover:text-[#F2DFB4]"
            >
              Funktionen
            </a>
            <a
              href="#tabs"
              className="whitespace-nowrap text-xs font-medium text-[#A9B0C0] transition hover:text-[#F2DFB4]"
            >
              Tabs
            </a>
            <a
              href="#start"
              className="whitespace-nowrap text-xs font-medium text-[#A9B0C0] transition hover:text-[#F2DFB4]"
            >
              Start
            </a>
          </nav>

          <button
            type="button"
            onClick={() => triggerVerifiedDownload(exeReady ? 'exe' : 'zip')}
            disabled={isDownloading}
            className="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border border-[#D8AC52] bg-gradient-to-b from-[#D5A74B] to-[#A67B28] px-4 text-xs font-semibold tracking-wide text-[#0B0C10] transition hover:brightness-110 disabled:opacity-60"
          >
            {isDownloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{exeReady ? 'Portable .exe' : 'Desktop-App (.zip)'}</span>
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-12 px-6 py-10">
        {/* Hero Release Panel */}
        <section
          id="download"
          className="rounded-xl border border-[#252B39] bg-gradient-to-br from-[#121621] via-[#0F121B] to-[#0B0D13] p-7 md:p-10"
        >
          <div className="grid gap-10 lg:grid-cols-[1.35fr_0.9fr] lg:items-center">
            <div className="space-y-5">
              <div className="font-mono text-xs uppercase tracking-[0.14em] text-[#C89B3C]">
                Windows Desktop · 100% Lokal · Stash &amp; Ritual in Divine
              </div>
              <h1 className="font-[family-name:var(--font-display)] text-3xl font-bold leading-tight tracking-[0.03em] text-[#F5E7C6] md:text-4xl [text-wrap:balance]">
                Präzises PoE2 Preis-Overlay für Stash &amp; Ritual
              </h1>
              <p className="max-w-2xl text-sm leading-relaxed text-[#B2B8C7]">
                ExileLens läuft als eigenständige Windows-App direkt über Path of Exile 2 (Windowed
                Fullscreen). Erkennt alle 11 Special Tabs, Normal- &amp; Quad-Stash sowie
                Ritual-Angebote inklusive Uniques, Omens ab 1&nbsp;Divine und{' '}
                <span className="font-semibold text-[#E8C67D]">Headhunter / Mageblood</span>{' '}
                zuverlässig und ohne Fehlerkennungen.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                {exeReady && (
                  <button
                    type="button"
                    onClick={() => triggerVerifiedDownload('exe')}
                    disabled={isDownloading}
                    className="inline-flex min-h-11 items-center gap-2.5 rounded-md border border-[#E0B860] bg-gradient-to-b from-[#D7A94D] to-[#A47926] px-5 py-2.5 text-sm font-semibold text-[#0B0C10] transition hover:brightness-110 disabled:opacity-60"
                  >
                    {downloadState.target === 'exe' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4 shrink-0" />
                    )}
                    <span>
                      {downloadState.target === 'exe'
                        ? exeProgressPct !== null
                          ? `Lade Portable .exe (${exeProgressPct}%)…`
                          : 'Lade Portable .exe…'
                        : `Portable Windows .exe laden${exeSizeLabel ? ` (${exeSizeLabel})` : ''}`}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => triggerVerifiedDownload('zip')}
                  disabled={isDownloading}
                  className={
                    exeReady
                      ? 'inline-flex min-h-11 items-center gap-2 rounded-md border border-[#31384A] bg-[#141823] px-4 py-2.5 text-sm font-medium text-[#EAE4D8] transition hover:border-[#C89B3C]/70 hover:text-[#F2DFB4] disabled:opacity-60'
                      : 'inline-flex min-h-11 items-center gap-2.5 rounded-md border border-[#E0B860] bg-gradient-to-b from-[#D7A94D] to-[#A47926] px-5 py-2.5 text-sm font-semibold text-[#0B0C10] transition hover:brightness-110 disabled:opacity-60'
                  }
                >
                  {downloadState.target === 'zip' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileArchive className="h-4 w-4" />
                  )}
                  <span>
                    {downloadState.target === 'zip'
                      ? 'Prüfe & lade .zip…'
                      : 'Quellpaket (.zip)'}
                  </span>
                </button>
              </div>

              {(downloadState.message || downloadState.error) && (
                <div
                  role="status"
                  className={`flex items-center gap-2 rounded-md border px-3.5 py-2.5 text-xs ${
                    downloadState.error
                      ? 'border-[#7C2D35] bg-[#231215] text-[#F3B5BB]'
                      : 'border-[#254434] bg-[#0F1E17] text-[#8CE0B4]'
                  }`}
                >
                  {downloadState.error ? (
                    <AlertCircle className="h-4 w-4 shrink-0" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  )}
                  <span>{downloadState.error || downloadState.message}</span>
                </div>
              )}

              <div className="font-mono text-xs text-[#8D94A4]">
                {exeReady
                  ? `Windows x64 Portable .exe (ohne Node.js) · SHA-256 geprüft · alternativ .zip (${status?.fileCount || 17} Dateien)`
                  : `${status?.fileCount || 17} Dateien · Node.js / Electron · Portable .exe per BUILD_EXE.bat`}
              </div>
            </div>

            {/* Live Catalog Summary Panel — flat hairline-divided, zero nested cards */}
            <div className="rounded-lg border border-[#262C3B] bg-[#0C0F16]">
              <div className="flex items-center justify-between border-b border-[#1E2330] px-5 py-3.5">
                <span className="font-[family-name:var(--font-display)] text-xs font-semibold tracking-[0.12em] text-[#E8C67D]">
                  POE.NINJA LIVE-KATALOG
                </span>
                <button
                  type="button"
                  onClick={() => loadStatus(true)}
                  disabled={refreshing}
                  aria-label="poe.ninja Live-Status aktualisieren"
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#9AA1B2] transition hover:text-[#F2DFB4] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>Aktualisieren</span>
                </button>
              </div>

              <div className="border-b border-[#1E2330] px-5 py-3.5">
                <div className="text-[11px] uppercase tracking-wider text-[#7E8596]">Aktive Liga</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-[#F2DFB4]">{league}</div>
              </div>

              <div className="grid grid-cols-3 divide-x divide-[#1E2330] border-b border-[#1E2330]">
                <div className="px-4 py-3.5">
                  <div className="text-[11px] uppercase tracking-wider text-[#7E8596]">Währung</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-[#E8C67D]">Divine</div>
                </div>
                <div className="px-4 py-3.5">
                  <div className="text-[11px] uppercase tracking-wider text-[#7E8596]">Items</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#EAE4D8]">
                    {totalItems > 0 ? totalItems.toLocaleString('de-DE') : loading ? '…' : '1.400+'}
                  </div>
                </div>
                <div className="px-4 py-3.5">
                  <div className="text-[11px] uppercase tracking-wider text-[#7E8596]">Kategorien</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#5EC28E]">
                    {status?.activeCategories?.length || 19} Live
                  </div>
                </div>
              </div>

              <p className="px-5 py-3.5 text-xs leading-relaxed text-[#8D94A4]">
                Alle Währungen, Omens und Uniques von <span className="text-[#CFD5E2]">poe.ninja</span>{' '}
                werden stündlich in Divine umgerechnet und lokal zwischengespeichert.
              </p>
            </div>
          </div>
        </section>

        {/* Core Capabilities Row */}
        <section id="funktionen" className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-[#222735] bg-[#10131B] p-5">
            <Crosshair className="h-5 w-5 text-[#E8C67D]" />
            <h2 className="mt-3 text-sm font-semibold text-[#F2DFB4]">Ritual &amp; Chase-Erkennung</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9DA4B4]">
              Erkennt alle 1×1 bis 2×4 Uniques und Omens im Ritual-Altar flackerfrei — inklusive
              Hervorhebung für Headhunter, Mageblood und Omens ab 1&nbsp;Divine.
            </p>
          </div>
          <div className="rounded-lg border border-[#222735] bg-[#10131B] p-5">
            <Grid2x2 className="h-5 w-5 text-[#E8C67D]" />
            <h2 className="mt-3 text-sm font-semibold text-[#F2DFB4]">Präzise gegen Fehlerkennungen</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9DA4B4]">
              Unique-Eckfiligran-Prüfung, Farbsignatur- und Kantenabgleich verhindern Fehlanzeigen
              auf Rares, Menüs oder fremden Fenstern.
            </p>
          </div>
          <div className="rounded-lg border border-[#222735] bg-[#10131B] p-5">
            <Monitor className="h-5 w-5 text-[#E8C67D]" />
            <h2 className="mt-3 text-sm font-semibold text-[#F2DFB4]">Sofort-Refresh &amp; Zero-Lag</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9DA4B4]">
              Aktualisiert nach Ritual-Reroll oder Tab-Wechsel sofort, blendet beim Schließen
              augenblicklich aus und bleibt bei Screenshots sauber sichtbar.
            </p>
          </div>
          <div className="rounded-lg border border-[#222735] bg-[#10131B] p-5">
            <GitBranch className="h-5 w-5 text-[#E8C67D]" />
            <h2 className="mt-3 text-sm font-semibold text-[#F2DFB4]">Startup Auto-Updater</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9DA4B4]">
              Prüft beim App-Start und im Hintergrund automatisch auf neue Versionen und installiert
              Updates selbstständig.
            </p>
          </div>
        </section>

        {/* All 12 Supported Special Tabs + Normal/Quad Matrix */}
        <section id="tabs" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="font-[family-name:var(--font-display)] text-lg font-semibold tracking-[0.06em] text-[#F2DFB4]">
                ALLE UNTERSTÜTZTEN TABS &amp; UNTER-TABS
              </h2>
              <p className="text-xs text-[#8D94A4]">
                Jeder Tab und Unter-Tab wird beim Öffnen automatisch erkannt und separat gespeichert.
              </p>
            </div>
            <div className="font-mono text-xs text-[#C89B3C]">
              11 Special Tabs + Normal 12×12 &amp; Quad 24×24
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tabs.map((tab) => {
              const count = status?.tabCounts?.[tab.id] ?? 0;
              return (
                <div
                  key={tab.id}
                  className="flex flex-col justify-between rounded-lg border border-[#222735] bg-[#10131B] p-4 transition hover:border-[#C89B3C]/40"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-[#EAE4D8]">{tab.label}</div>
                      <div className="mt-1 text-xs text-[#8D94A4]">
                        {tab.subTabs.join(' · ')}
                      </div>
                    </div>
                    <span className="font-mono text-xs tabular-nums text-[#C89B3C]">
                      {count > 0 ? `${count} Items` : 'Aktiv'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Quick Start & Startup Auto-Updater Guide */}
        <section id="start" className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-lg border border-[#222735] bg-[#10131B] p-6">
            <div className="flex items-center gap-2.5">
              <Terminal className="h-4 w-4 text-[#E8C67D]" />
              <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold tracking-[0.08em] text-[#F2DFB4]">
                SCHNELLSTART UNTER WINDOWS
              </h2>
            </div>
            <ol className="mt-4 space-y-3 text-xs leading-relaxed text-[#B2B8C7]">
              <li className="flex gap-3">
                <span className="font-mono font-semibold text-[#C89B3C]">01</span>
                <span>
                  <strong className="text-[#EAE4D8]">Direktstart (empfohlen):</strong> Lade{' '}
                  <code className="font-mono text-[#E8C67D]">ExileLens-PoE2-Portable.exe</code>{' '}
                  herunter und starte sie direkt ohne Installation oder Node.js.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="font-mono font-semibold text-[#C89B3C]">02</span>
                <span>
                  <strong className="text-[#EAE4D8]">Alternativ (.zip-Quellpaket):</strong> Entpacke{' '}
                  <code className="font-mono text-[#E8C67D]">ExileLens-PoE2-Desktop.zip</code> und
                  starte <code className="font-mono text-[#E8C67D]">START_EXILELENS.bat</code>.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="font-mono font-semibold text-[#C89B3C]">03</span>
                <span>
                  Stelle PoE2 auf <strong className="text-[#EAE4D8]">Windowed Fullscreen</strong>,
                  wähle unter <strong className="text-[#EAE4D8]">Bereiche &amp; Overlay</strong> den
                  Stash- und optional den Ritual-Bereich — Preise erscheinen automatisch in Divine,
                  Summary per <code className="font-mono text-[#E8C67D]">F9</code>.
                </span>
              </li>
            </ol>
          </div>

          <div className="rounded-lg border border-[#222735] bg-[#10131B] p-6">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 text-[#E8C67D]" />
              <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold tracking-[0.08em] text-[#F2DFB4]">
                AUTOMATISCHER STARTUP-UPDATER
              </h2>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-[#B2B8C7]">
              ExileLens prüft bei jedem App-Start automatisch auf neue Versionen und installiert
              verfügbare Aktualisierungen lautlos im Hintergrund:
            </p>
            <ul className="mt-4 space-y-2 text-xs text-[#9DA4B4]">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5EC28E]" />
                <span>
                  <strong className="text-[#EAE4D8]">Portable .exe (Direkt-Sync):</strong> lädt
                  neue Updates automatisch herunter, aktualisiert sich lokal in wenigen Sekunden
                  und startet direkt neu.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5EC28E]" />
                <span>
                  <strong className="text-[#EAE4D8]">Jederzeit steuerbar:</strong> automatische
                  Updates lassen sich unter Einstellungen mit einem Klick aktivieren, pausieren
                  oder manuell prüfen.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5EC28E]" />
                <span>
                  <strong className="text-[#EAE4D8]">Cache bleibt erhalten:</strong> gespeicherte
                  Tabs, Preise, Fensterbereiche &amp; Summary-Position liegen getrennt in{' '}
                  <code className="font-mono text-[#CFD5E2]">%APPDATA%</code>.
                </span>
              </li>
            </ul>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#1C202B] bg-[#0B0D12] py-5">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-6 text-xs text-[#6E7585]">
          <span>ExileLens v{appVersion} · Path of Exile 2 Native Desktop Overlay</span>
          <span className="font-mono">
            Preise: poe.ninja (Divine) · 100% lokale Bilderkennung ohne Cloud-Upload
          </span>
        </div>
      </footer>
    </div>
  );
}
