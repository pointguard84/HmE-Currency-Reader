import { useEffect, useState } from 'react';
import { Keyboard, RotateCcw } from 'lucide-react';
import type { AppSettings, HotkeyConfig, PriceSnapshot } from '../types/poe2';
import { DEFAULT_HOTKEY, formatHotkeyLabel } from '../utils/valuation';

interface SettingsViewProps {
  settings: AppSettings;
  priceSnapshot: PriceSnapshot;
  savedTabCount: number;
  onUpdateSettings: (partial: Partial<AppSettings>) => void;
  onResetSummaryPosition: () => void;
  onRefreshPrices: (leagueOverride?: string | null) => void;
  onOpenSummary: () => void;
}

const HOTKEY_PRESETS: Array<{ label: string; config: HotkeyConfig }> = [
  { label: 'F9', config: DEFAULT_HOTKEY },
  {
    label: 'Alt + S',
    config: { key: 's', code: 'KeyS', altKey: true, ctrlKey: false, shiftKey: false, metaKey: false },
  },
  {
    label: 'Shift + O',
    config: { key: 'o', code: 'KeyO', altKey: false, ctrlKey: false, shiftKey: true, metaKey: false },
  },
];

export function SettingsView({
  settings,
  priceSnapshot,
  savedTabCount,
  onUpdateSettings,
  onResetSummaryPosition,
  onRefreshPrices,
  onOpenSummary,
}: SettingsViewProps) {
  const [recordingHotkey, setRecordingHotkey] = useState(false);

  useEffect(() => {
    if (!recordingHotkey) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      // Ignore lone modifier presses until user presses a real key
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) {
        return;
      }

      if (e.key === 'Escape') {
        setRecordingHotkey(false);
        return;
      }

      onUpdateSettings({
        hotkey: {
          key: e.key,
          code: e.code,
          altKey: e.altKey,
          ctrlKey: e.ctrlKey,
          shiftKey: e.shiftKey,
          metaKey: e.metaKey,
        },
      });
      setRecordingHotkey(false);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [recordingHotkey, onUpdateSettings]);

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <div className="pb-4 border-b border-[#22252F]">
        <h1 className="text-xl font-semibold text-[#F2EDE2]">Einstellungen</h1>
        <p className="mt-1 text-xs text-[#9499A8]">
          Hotkey für das Top-20 Summary, stündliche Liga-Synchronisation und lokaler Offline-Speicher.
        </p>
      </div>

      {/* Section 1: Hotkey & Summary Position */}
      <section className="p-5 rounded-lg bg-[#13151C] border border-[#222632] flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#F2EDE2]">Summary Hotkey (frei belegbar)</h2>
            <p className="mt-1 text-xs text-[#8E94A6]">
              Blendet das verschiebbare Top-20 Summary mit dem Gesamtwert aller gespeicherten Tabs ein oder aus.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              data-testid="current-hotkey-label"
              className="px-3 py-1.5 text-xs font-mono font-semibold rounded bg-[#0C0D10] border border-[#C89B3C]/60 text-[#F5DFA8]"
            >
              {formatHotkeyLabel(settings.hotkey)}
            </span>
            <button
              type="button"
              onClick={() => setRecordingHotkey((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                recordingHotkey
                  ? 'bg-[#C89B3C] text-[#0E0F12] border-[#C89B3C]'
                  : 'bg-[#1B1F2A] text-[#E8E6E1] border-[#2F3647] hover:border-[#C89B3C]'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
              <span>{recordingHotkey ? 'Taste jetzt drücken...' : 'Taste festlegen'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#1F232E]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-[#8E94A6] mr-1">Schnellwahl:</span>
            {HOTKEY_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => onUpdateSettings({ hotkey: preset.config })}
                className="px-2.5 py-1 text-xs font-mono rounded bg-[#1B1F2A] text-[#D8D5CE] hover:bg-[#272D3D] transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenSummary}
              className="px-3 py-1.5 text-xs rounded bg-[#1B1F2A] text-[#E5C07B] hover:bg-[#252A38] transition-colors whitespace-nowrap"
            >
              Summary jetzt testen
            </button>
            <button
              type="button"
              onClick={onResetSummaryPosition}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded bg-[#171A23] text-[#9499A8] hover:text-[#F2EDE2] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Position zurücksetzen</span>
            </button>
          </div>
        </div>
      </section>

      {/* Section 2: League Auto-Detection & Hourly Pricing */}
      <section className="p-5 rounded-lg bg-[#13151C] border border-[#222632] flex flex-col gap-4">
        <div>
          <h2 className="text-sm font-semibold text-[#F2EDE2]">Liga-Erkennung & Stündliches Preis-Update</h2>
          <p className="mt-1 text-xs text-[#8E94A6]">
            Liest automatisch die aktuelle PoE2 Challenge-Liga von poe.ninja aus und aktualisiert alle Preise stündlich.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="league-select" className="block text-xs font-medium text-[#D8D5CE] mb-1.5">
              Aktive Liga
            </label>
            <select
              id="league-select"
              value={settings.selectedLeagueOverride ?? 'auto'}
              onChange={(e) => {
                const nextOverride = e.target.value === 'auto' ? null : e.target.value;
                onUpdateSettings({ selectedLeagueOverride: nextOverride });
                onRefreshPrices(nextOverride);
              }}
              className="w-full px-3 py-2 text-xs rounded-md bg-[#0C0D10] border border-[#2A2E3B] text-[#E8E6E1]"
            >
              <option value="auto">Automatisch erkennen ({priceSnapshot.league})</option>
              {priceSnapshot.leagues.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="min-chaos-input" className="block text-xs font-medium text-[#D8D5CE] mb-1.5">
              Mindestwert für Overlay-Anzeige (Chaos)
            </label>
            <input
              id="min-chaos-input"
              type="number"
              min={0}
              step={1}
              value={settings.minChaosOverlayThreshold}
              onChange={(e) =>
                onUpdateSettings({
                  minChaosOverlayThreshold: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-md bg-[#0C0D10] border border-[#2A2E3B] text-[#E8E6E1]"
            />
          </div>
        </div>

        <div className="flex flex-col gap-3 pt-2 border-t border-[#1F232E]">
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-xs font-medium text-[#ECE9E2]">Tabs beim Öffnen automatisch aktualisieren & speichern</div>
              <div className="text-[11px] text-[#8E94A6]">
                Erkennt Tab-Wechsel im gewählten Erfassungsbereich und speichert Item-Werte sofort im lokalen Cache.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.autoUpdateOnTabOpen}
              onChange={(e) => onUpdateSettings({ autoUpdateOnTabOpen: e.target.checked })}
              className="w-4 h-4 accent-[#C89B3C]"
            />
          </label>

          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-xs font-medium text-[#ECE9E2]">Offline-Fallback testen (Internet-Ausfall simulieren)</div>
              <div className="text-[11px] text-[#8E94A6]">
                Blockiert Live-Anfragen an poe.ninja und zeigt die zwischengespeicherten Preise und Tab-Werte aus dem Cache.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.simulateOfflineMode}
              onChange={(e) => onUpdateSettings({ simulateOfflineMode: e.target.checked })}
              className="w-4 h-4 accent-[#C89B3C]"
            />
          </label>
        </div>
      </section>

      {/* Section 3: Local Offline Cache Summary */}
      <section className="p-5 rounded-lg bg-[#13151C] border border-[#222632]">
        <h2 className="text-sm font-semibold text-[#F2EDE2]">Lokaler Zwischenspeicher (Offline-Schutz)</h2>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs tabular-nums">
          <div>
            <div className="text-[#8E94A6]">Zwischengespeicherte Preise</div>
            <div className="mt-1 font-mono text-base font-semibold text-[#F2EDE2]">
              {Object.keys(priceSnapshot.prices).length} Items
            </div>
          </div>
          <div>
            <div className="text-[#8E94A6]">Gespeicherte Special Tabs</div>
            <div className="mt-1 font-mono text-base font-semibold text-[#F2EDE2]">
              {savedTabCount} / 8 Tabs
            </div>
          </div>
          <div>
            <div className="text-[#8E94A6]">Gemerkte Summary-Position</div>
            <div className="mt-1 font-mono text-base font-semibold text-[#F2EDE2]">
              {settings.summaryPosition.x}px, {settings.summaryPosition.y}px
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
