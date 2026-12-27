/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileArchive,
  GitBranch,
  Grid2x2,
  Layers,
  Loader2,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Sparkles,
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
  const appVersion = status?.appVersion || '2.11.0';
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
      {/* Slim 3-Zone PoE2 Header */}
      <header className="sticky top-0 z-30 border-b border-[#252A36] bg-[#0B0D12]/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#C89B3C]/50 bg-gradient-to-b from-[#231D14] to-[#11131A] shadow-[0_0_20px_rgba(200,155,60,0.12)]">
              <Sparkles className="h-5 w-5 text-[#E8C67D]" />
            </div>
            <div>
              <div className="flex items-baseline gap-2.5">
                <h1 className="font-[family-name:var(--font-display)] text-lg font-bold tracking-[0.12em] text-[#F2DFB4]">
                  EXILELENS
                </h1>
                <span className="font-mono text-xs text-[#C89B3C]">v{appVersion}</span>
              </div>
              <p className="text-xs text-[#8D94A4]">
                Native Windows Desktop Overlay für Path of Exile 2
              </p>
            </div>
          </div>

          <div className="hidden items-center gap-6 md:flex">
            <div className="text-right">
              <div className="text-[11px] uppercase tracking-[0.08em] text-[#7E8596]">Aktive Liga</div>
              <div className="font-mono text-xs font-medium text-[#E8C67D]">{league}</div>
            </div>
            <div className="h-7 w-px bg-[#252A36]" />
            <div className="text-right">
              <div className="text-[11px] uppercase tracking-[0.08em] text-[#7E8596]">Preisanzeige</div>
              <div className="font-mono text-xs font-semibold text-[#F2DFB4]">Immer in Divine</div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => loadStatus(true)}
              disabled={refreshing}
              aria-label="poe.ninja Live-Status aktualisieren"
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#2C3240] bg-[#141822] px-3.5 text-xs font-medium text-[#CFD5E2] transition hover:border-[#C89B3C]/50 hover:text-[#F2DFB4] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Live-Sync</span>
            </button>
            <button
              type="button"
              onClick={() => triggerVerifiedDownload(exeReady ? 'exe' : 'zip')}
              disabled={isDownloading}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#D8AC52] bg-gradient-to-b from-[#D5A74B] to-[#A67B28] px-4 text-xs font-semibold tracking-wide text-[#0B0C10] shadow-[0_6px_22px_rgba(200,155,60,0.22)] transition hover:brightness-110 disabled:opacity-60"
            >
              {isDownloading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              <span>{exeReady ? 'Portable .exe' : 'Desktop-App (.zip)'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-10 px-6 py-10">
        {/* Hero Release Panel */}
        <section className="relative overflow-hidden rounded-xl border border-[#2A2F3D] bg-gradient-to-br from-[#131722] via-[#10131C] to-[#0B0D13] p-8 md:p-10">
          <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#C89B3C]/10 blur-3xl" />
          <div className="relative grid gap-8 lg:grid-cols-[1.35fr_0.9fr] lg:items-center">
            <div className="space-y-5">
              <div className="font-mono text-xs uppercase tracking-[0.14em] text-[#C89B3C]">
                Desktop-Only · 100% Lokal auf Windows · Alle Preise in Divine
              </div>
              <h2 className="font-[family-name:var(--font-display)] text-3xl font-bold leading-tight tracking-[0.04em] text-[#F5E7C6] md:text-4xl">
                Transparentes PoE2 Overlay direkt über deinem Spiel
              </h2>
              <p className="max-w-2xl text-sm leading-relaxed text-[#B2B8C7]">
                ExileLens läuft als eigenständige Windows-Desktop-App mit klickdurchlässigem Overlay
                über Path of Exile 2 (Windowed Fullscreen). Erkennt automatisch alle 11 Special Tabs
                inklusive Unter-Tabs, Normal- (12×12) &amp; Quad-Stash-Tabs (24×24), zeigt alle
                Stack-Preise durchgängig in <span className="font-semibold text-[#E8C67D]">Divine</span>{' '}
                direkt am unteren Rand der Item-Icons und aktualisiert sich beim Start automatisch.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                {exeReady && (
                  <button
                    type="button"
                    onClick={() => triggerVerifiedDownload('exe')}
                    disabled={isDownloading}
                    className="inline-flex h-12 items-center gap-2.5 rounded-lg border border-[#E0B860] bg-gradient-to-b from-[#D7A94D] to-[#A47926] px-6 text-sm font-semibold text-[#0B0C10] shadow-[0_10px_28px_rgba(200,155,60,0.25)] transition hover:brightness-110 disabled:opacity-60"
                  >
                    {downloadState.target === 'exe' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    <span>
                      {downloadState.target === 'exe'
                        ? exeProgressPct !== null
                          ? `Lade Portable .exe (${exeProgressPct}%)…`
                          : 'Lade Portable .exe…'
                        : `Portable Windows .exe herunterladen${exeSizeLabel ? ` (${exeSizeLabel})` : ''}`}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => triggerVerifiedDownload('zip')}
                  disabled={isDownloading}
                  className={
                    exeReady
                      ? 'inline-flex h-12 items-center gap-2.5 rounded-lg border border-[#343B4D] bg-[#151924] px-5 text-sm font-semibold text-[#EAE4D8] transition hover:border-[#C89B3C]/70 hover:text-[#F2DFB4] disabled:opacity-60'
                      : 'inline-flex h-12 items-center gap-2.5 rounded-lg border border-[#E0B860] bg-gradient-to-b from-[#D7A94D] to-[#A47926] px-6 text-sm font-semibold text-[#0B0C10] shadow-[0_10px_28px_rgba(200,155,60,0.25)] transition hover:brightness-110 disabled:opacity-60'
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
                      : 'Quellpaket herunterladen (.zip)'}
                  </span>
                </button>
              </div>

              {(downloadState.message || downloadState.error) && (
                <div
                  role="status"
                  className={`flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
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
                  ? `Direkt startbare Windows x64 Portable .exe (ohne Node.js) · alternativ vollständiges .zip (${status?.fileCount || 17} Dateien)`
                  : `${status?.fileCount || 17} Dateien · Node.js / Electron · Portable .exe per BUILD_EXE.bat`}
              </div>
            </div>

            {/* Live Catalog Summary Card */}
            <div className="rounded-xl border border-[#2B3140] bg-[#0C0F16]/90 p-5">
              <div className="mb-4 flex items-center justify-between border-b border-[#202532] pb-3">
                <span className="font-[family-name:var(--font-display)] text-xs font-semibold tracking-[0.12em] text-[#E8C67D]">
                  LIVE POE.NINJA KATALOG
                </span>
                <span className="font-mono text-[11px] text-[#8D94A4]">
                  Auto-Sync · 60 min
                </span>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-3 rounded-lg border border-[#1E2330] bg-[#121621] px-3.5 py-3">
                  <div className="text-[11px] uppercase tracking-wider text-[#7E8596]">Aktive Liga</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[#F2DFB4]">
                    {league}
                  </div>
                </div>
                <div className="rounded-lg border border-[#1E2330] bg-[#121621] p-3">
                  <div className="text-[11px] uppercase tracking-wider text-[#7E8596]">Währung</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-[#E8C67D]">
                    Divine
                  </div>
                </div>
                <div className="rounded-lg border border-[#1E2330] bg-[#121621] p-3">
                  <div className="text-[11px] uppercase tracking-wider text-[#7E8596]">Items</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#EAE4D8]">
                    {totalItems > 0 ? totalItems.toLocaleString('de-DE') : loading ? '…' : '680+'}
                  </div>
                </div>
                <div className="rounded-lg border border-[#1E2330] bg-[#121621] p-3">
                  <div className="text-[11px] uppercase tracking-wider text-[#7E8596]">Kategorien</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#5EC28E]">
                    {status?.activeCategories?.length || 16} Live
                  </div>
                </div>
              </div>
              <p className="mt-3.5 text-xs leading-relaxed text-[#8D94A4]">
                Neue Liga-Items &amp; Kategorien auf <span className="text-[#CFD5E2]">poe.ninja</span>{' '}
                werden stündlich in Divine umgerechnet und lokal für Offline-Betrieb
                zwischengespeichert.
              </p>
            </div>
          </div>
        </section>

        {/* Core Capabilities Row */}
        <section className="grid gap-4 md:grid-cols-4">
          <div className="rounded-xl border border-[#232836] bg-[#11141D] p-5">
            <Monitor className="h-5 w-5 text-[#E8C67D]" />
            <h3 className="mt-3 text-sm font-semibold text-[#F2DFB4]">Zero-Mouse-Lag &amp; Screenshot-sicher</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9DA4B4]">
              Ein einziger Hardware-Hintergrundstream ohne Maus-Forwarding und ohne 1-Hz-DXGI-Hänger.
              Bleibt bei Screenshots &amp; Snipping Tool sauber sichtbar.
            </p>
          </div>
          <div className="rounded-xl border border-[#232836] bg-[#11141D] p-5">
            <Grid2x2 className="h-5 w-5 text-[#E8C67D]" />
            <h3 className="mt-3 text-sm font-semibold text-[#F2DFB4]">DPI-exakt · Alle Tabs &amp; 2×2-Slots</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9DA4B4]">
              Exakte Positionierung bei jeder Windows-Skalierung (100–200%). Erkennt Items in allen
              Special Tabs, Normal &amp; Quad 24×24 — auch tab-übergreifend.
            </p>
          </div>
          <div className="rounded-xl border border-[#232836] bg-[#11141D] p-5">
            <Layers className="h-5 w-5 text-[#E8C67D]" />
            <h3 className="mt-3 text-sm font-semibold text-[#F2DFB4]">Top 15 Summary beim Öffnen</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9DA4B4]">
              Erscheint automatisch mittig (ziehbar &amp; gespeichert), sobald die Truhe offen ist,
              und zeigt sofort deine 15 wertvollsten Items tab-übergreifend.
            </p>
          </div>
          <div className="rounded-xl border border-[#232836] bg-[#11141D] p-5">
            <GitBranch className="h-5 w-5 text-[#E8C67D]" />
            <h3 className="mt-3 text-sm font-semibold text-[#F2DFB4]">Startup Auto-Updater</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9DA4B4]">
              Prüft beim Start auf neue Releases oder Git-Pushes (wartet still bei privaten Repos
              und aktiviert sich automatisch bei Public).
            </p>
          </div>
        </section>

        {/* All 12 Supported Special Tabs + Normal/Quad Matrix */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="font-[family-name:var(--font-display)] text-lg font-semibold tracking-[0.06em] text-[#F2DFB4]">
                ALLE UNTERSTÜTZTEN TABS &amp; UNTER-TABS
              </h2>
              <p className="text-xs text-[#8D94A4]">
                Jeder Tab und Unter-Tab wird beim Öffnen automatisch erkannt und separat im lokalen
                Cache gespeichert.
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
                  className="flex flex-col justify-between rounded-xl border border-[#222735] bg-[#11141D] p-4 transition hover:border-[#C89B3C]/40"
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
        <section className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-[#232836] bg-[#11141D] p-6">
            <div className="flex items-center gap-2.5">
              <Terminal className="h-4 w-4 text-[#E8C67D]" />
              <h3 className="font-[family-name:var(--font-display)] text-sm font-semibold tracking-[0.08em] text-[#F2DFB4]">
                START UNTER WINDOWS (PORTABLE .EXE ODER .ZIP)
              </h3>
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
                  starte <code className="font-mono text-[#E8C67D]">START_EXILELENS.bat</code>{' '}
                  (oder baue deine eigene .exe mit{' '}
                  <code className="font-mono text-[#E8C67D]">BUILD_EXE.bat</code>).
                </span>
              </li>
              <li className="flex gap-3">
                <span className="font-mono font-semibold text-[#C89B3C]">03</span>
                <span>
                  Stelle PoE2 auf <strong className="text-[#EAE4D8]">Windowed Fullscreen</strong>,
                  ziehe in ExileLens den Stash-Erfassungsbereich (ROI) auf und öffne deine Tabs —
                  Divine-Preise erscheinen direkt auf den Icons, Summary per Hotkey (Standard:{' '}
                  <code className="font-mono text-[#E8C67D]">F9</code>).
                </span>
              </li>
            </ol>
          </div>

          <div className="rounded-xl border border-[#232836] bg-[#11141D] p-6">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 text-[#E8C67D]" />
              <h3 className="font-[family-name:var(--font-display)] text-sm font-semibold tracking-[0.08em] text-[#F2DFB4]">
                AUTOMATISCHER STARTUP-UPDATER
              </h3>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-[#B2B8C7]">
              Das Repository{' '}
              <code className="font-mono text-[#E8C67D]">pointguard84/HmE-Currency-Reader</code> ist
              bereits fest voreingetragen. ExileLens prüft bei jedem App-Start automatisch auf neue
              Versionen (wartet still, solange das Repo privat ist) und installiert sie selbstständig:
            </p>
            <ul className="mt-4 space-y-2 text-xs text-[#9DA4B4]">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5EC28E]" />
                <span>
                  <strong className="text-[#EAE4D8]">Portable .exe (Direkt-Sync):</strong> zieht
                  neue Commits direkt vom <code className="font-mono text-[#CFD5E2]">main</code>-Branch
                  (oder neue Release-<code className="font-mono text-[#CFD5E2]">.exe</code>-Assets),
                  aktualisiert sich lokal in 2 Sekunden und startet automatisch neu.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5EC28E]" />
                <span>
                  <strong className="text-[#EAE4D8]">Git &amp; ZIP-Installationen:</strong> prüft
                  sofort beim Start neue Commits und aktualisiert per{' '}
                  <code className="font-mono text-[#CFD5E2]">git pull --ff-only</code> oder
                  signiertem GitHub-HTTPS-Archiv.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5EC28E]" />
                <span>
                  <strong className="text-[#EAE4D8]">Cache bleibt erhalten:</strong> gespeicherte
                  Tabs, Preise, ROI &amp; Summary-Position liegen getrennt in{' '}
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
