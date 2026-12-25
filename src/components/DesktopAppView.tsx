import {
  CheckCircle2,
  Crop,
  Download,
  FolderArchive,
  HardDrive,
  Keyboard,
  Layers,
  Monitor,
  RefreshCw,
} from 'lucide-react';
import type { PriceSnapshot } from '../types/poe2';
import { formatChaosFull } from '../utils/valuation';

interface DesktopAppViewProps {
  priceSnapshot: PriceSnapshot;
  hotkeyLabel: string;
  onOpenBrowserOverlay: () => void;
}

export function DesktopAppView({
  priceSnapshot,
  hotkeyLabel,
  onOpenBrowserOverlay,
}: DesktopAppViewProps) {
  const liveItemCount = Object.keys(priceSnapshot.prices).length;

  return (
    <div className="flex flex-col gap-6 max-w-5xl">
      {/* Header & Primary Download Action */}
      <section className="flex flex-col md:flex-row md:items-center justify-between gap-5 pb-6 border-b border-[#22252F]">
        <div className="max-w-2xl">
          <div className="text-xs font-medium text-[#C89B3C] tracking-wide uppercase">
            Native Windows Desktop-App (Electron)
          </div>
          <h1
            className="mt-1.5 text-2xl sm:text-3xl font-bold text-[#F5EFE2] tracking-tight"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            ExileLens für Path of Exile 2
          </h1>
          <p className="mt-2 text-sm text-[#9DA3B3] leading-relaxed">
            Transparentes, klickdurchlässiges Always-on-Top Overlay für deinen Windows-Desktop.
            Ziehe den Erfassungsbereich direkt über dein PoE2-Stash-Fenster — Chaos-Preise erscheinen
            klein am unteren Rand jedes Item-Icons, und dein Top-20 Summary öffnet sich per globalem
            Windows-Hotkey überall im Spiel.
          </p>
        </div>

        <div className="flex flex-col items-stretch sm:items-end gap-2 shrink-0">
          <a
            href="/api/download-desktop-app"
            download="ExileLens-PoE2-Desktop.zip"
            data-testid="download-desktop-zip-btn"
            className="inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold rounded-md bg-[#C89B3C] text-[#0D0E12] hover:bg-[#DCAE4D] transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Windows-App herunterladen (.zip)</span>
          </a>
          <div className="text-[11px] text-[#848A9C] font-mono tabular-nums text-left sm:text-right">
            Windows 10/11 · Liga: {priceSnapshot.league} · {liveItemCount} Live-Preise
          </div>
        </div>
      </section>

      {/* 3-Step Windows Launch Guide */}
      <section aria-labelledby="desktop-steps-heading">
        <div className="flex items-center justify-between gap-4 mb-3">
          <h2 id="desktop-steps-heading" className="text-sm font-semibold text-[#F2EDE2]">
            In 3 Schritten über Path of Exile 2 starten
          </h2>
          <button
            type="button"
            onClick={onOpenBrowserOverlay}
            className="text-xs text-[#9AA0B0] hover:text-[#E5C07B] transition-colors whitespace-nowrap"
          >
            Alternativ: Browser-Scanner öffnen →
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-lg bg-[#13151C] border border-[#232734] flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[#E5C07B]">
              <FolderArchive className="w-4 h-4 shrink-0" />
              <span className="text-xs font-mono font-semibold uppercase tracking-wider">
                Schritt 1
              </span>
            </div>
            <h3 className="text-sm font-semibold text-[#F2EDE2]">ZIP-Archiv entpacken</h3>
            <p className="text-xs text-[#9499A8] leading-relaxed">
              Entpacke <span className="font-mono text-[#E8E6E1]">ExileLens-PoE2-Desktop.zip</span>{' '}
              in einen beliebigen Ordner auf deinem PC. Alle Dateien und deine aktuelle
              Erkennungs-Verbindung sind bereits vorkonfiguriert.
            </p>
          </div>

          <div className="p-4 rounded-lg bg-[#13151C] border border-[#232734] flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[#E5C07B]">
              <Monitor className="w-4 h-4 shrink-0" />
              <span className="text-xs font-mono font-semibold uppercase tracking-wider">
                Schritt 2
              </span>
            </div>
            <h3 className="text-sm font-semibold text-[#F2EDE2]">START_EXILELENS.bat starten</h3>
            <p className="text-xs text-[#9499A8] leading-relaxed">
              Doppelklick auf <span className="font-mono text-[#E8E6E1]">START_EXILELENS.bat</span>{' '}
              installiert Electron beim ersten Start automatisch und öffnet das Overlay. Mit{' '}
              <span className="font-mono text-[#E8E6E1]">BUILD_EXE.bat</span> baust du dir eine
              portable <span className="font-mono text-[#E8E6E1]">ExileLens.exe</span>.
            </p>
          </div>

          <div className="p-4 rounded-lg bg-[#13151C] border border-[#232734] flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[#E5C07B]">
              <Crop className="w-4 h-4 shrink-0" />
              <span className="text-xs font-mono font-semibold uppercase tracking-wider">
                Schritt 3
              </span>
            </div>
            <h3 className="text-sm font-semibold text-[#F2EDE2]">PoE2 Fenstermodus (Vollbild)</h3>
            <p className="text-xs text-[#9499A8] leading-relaxed">
              Stelle Path of Exile 2 in den Grafik-Optionen auf{' '}
              <strong className="text-[#F2EDE2] font-medium">Fenstermodus (Vollbild)</strong>.
              Ziehe im Tray-Menü den Stash-Bereich (ROI) einmal auf — ab dann scannt jeder Tab-Wechsel
              automatisch.
            </p>
          </div>
        </div>
      </section>

      {/* Native Capabilities Grid */}
      <section aria-labelledby="desktop-features-heading" className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-5 rounded-lg bg-[#13151C] border border-[#232734] flex flex-col gap-3">
          <h2 id="desktop-features-heading" className="text-sm font-semibold text-[#F2EDE2]">
            Was die native Desktop-App direkt über dem Spiel kann
          </h2>
          <ul className="flex flex-col gap-2.5 text-xs text-[#A5ABB9]">
            <li className="flex items-start gap-2.5">
              <Layers className="w-4 h-4 text-[#C89B3C] shrink-0 mt-0.5" />
              <span>
                <strong className="text-[#F2EDE2] font-medium">Klickdurchlässiges Always-on-Top Overlay:</strong>{' '}
                Liegt unsichtbar über PoE2 und blendet nur die kleinen Chaos-Werte am unteren Rand
                jedes erkannten Item-Icons ein — alle Mausklicks gehen direkt ins Spiel durch.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Crop className="w-4 h-4 text-[#C89B3C] shrink-0 mt-0.5" />
              <span>
                <strong className="text-[#F2EDE2] font-medium">Monitor-ROI direkt aufziehen:</strong>{' '}
                Markiere exakt den Stash-Bereich auf deinem Bildschirm. Bei jedem Special-Tab-Wechsel
                erkennt ExileLens die Änderung, aktualisiert den Tab und speichert ihn lokal.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Keyboard className="w-4 h-4 text-[#C89B3C] shrink-0 mt-0.5" />
              <span>
                <strong className="text-[#F2EDE2] font-medium">
                  Globaler Hotkey ({hotkeyLabel}) & verschiebbares Top-20 Summary:
                </strong>{' '}
                Funktioniert direkt während PoE2 im Fokus ist. Ziehe das Summary frei auf deinen
                Wunschplatz — die exakten Desktop-Koordinaten bleiben dauerhaft gespeichert.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <RefreshCw className="w-4 h-4 text-[#C89B3C] shrink-0 mt-0.5" />
              <span>
                <strong className="text-[#F2EDE2] font-medium">
                  Live poe.ninja Sync + Offline-Cache:
                </strong>{' '}
                Liest automatisch die aktive Liga (<span className="text-[#E5C07B]">{priceSnapshot.league}</span>,
                1 Divine = {formatChaosFull(priceSnapshot.divineToChaos)}), aktualisiert stündlich
                alle offiziellen Icons & Preise und puffert alles lokal unter{' '}
                <span className="font-mono text-[#E8E6E1]">%APPDATA%\ExileLensCache</span>.
              </span>
            </li>
          </ul>
        </div>

        <div className="p-5 rounded-lg bg-[#13151C] border border-[#232734] flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold text-[#F2EDE2]">
              Im Download-Paket enthalten
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono text-[#A6ACBC]">
              <div className="flex items-center gap-2 py-1.5 px-2.5 rounded bg-[#0E1016] border border-[#1E222E]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#4CC983] shrink-0" />
                <span className="truncate">START_EXILELENS.bat</span>
              </div>
              <div className="flex items-center gap-2 py-1.5 px-2.5 rounded bg-[#0E1016] border border-[#1E222E]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#4CC983] shrink-0" />
                <span className="truncate">BUILD_EXE.bat</span>
              </div>
              <div className="flex items-center gap-2 py-1.5 px-2.5 rounded bg-[#0E1016] border border-[#1E222E]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#4CC983] shrink-0" />
                <span className="truncate">src/main.cjs (Electron)</span>
              </div>
              <div className="flex items-center gap-2 py-1.5 px-2.5 rounded bg-[#0E1016] border border-[#1E222E]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#4CC983] shrink-0" />
                <span className="truncate">src/poeNinja.cjs</span>
              </div>
              <div className="flex items-center gap-2 py-1.5 px-2.5 rounded bg-[#0E1016] border border-[#1E222E]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#4CC983] shrink-0" />
                <span className="truncate">src/overlay.html</span>
              </div>
              <div className="flex items-center gap-2 py-1.5 px-2.5 rounded bg-[#0E1016] border border-[#1E222E]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#4CC983] shrink-0" />
                <span className="truncate">src/summary.html</span>
              </div>
              <div className="flex items-center gap-2 py-1.5 px-2.5 rounded bg-[#0E1016] border border-[#1E222E]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#4CC983] shrink-0" />
                <span className="truncate">src/roi-selector.html</span>
              </div>
              <div className="flex items-center gap-2 py-1.5 px-2.5 rounded bg-[#0E1016] border border-[#1E222E]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#4CC983] shrink-0" />
                <span className="truncate">src/control.html</span>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-[#1E222E] flex items-start gap-2.5 text-xs text-[#9499A8]">
            <HardDrive className="w-4 h-4 text-[#8E94A6] shrink-0 mt-0.5" />
            <span>
              <strong className="text-[#D8D5CE] font-medium">Voraussetzung:</strong> Windows 10/11
              sowie <span className="font-mono text-[#E8E6E1]">Node.js 20+</span> für den Start per
              <span className="font-mono text-[#E8E6E1]"> START_EXILELENS.bat</span> oder den
              einmaligen Bau der portablen <span className="font-mono text-[#E8E6E1]">.exe</span>.
              Kein API-Schlüssel-Setup nötig.
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
