import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Keyboard,
  Layers,
  MonitorOff,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import type {
  AppSettings,
  PriceSnapshot,
  RoiRect,
  SavedStashTab,
  SpecialTabId,
  StashSlotItem,
  SummaryPosition,
} from './types/poe2';
import { SPECIAL_TABS } from './data/poe2Catalog';
import {
  loadCachedPrices,
  loadSavedTabs,
  loadSettings,
  saveCachedPrices,
  saveCachedTabs,
  saveSettings,
} from './utils/storage';
import {
  computePortfolioSummary,
  DEFAULT_SETTINGS,
  formatChaosFull,
  formatDivineValue,
  formatHotkeyLabel,
  matchesHotkey,
  recalculateSavedTabs,
} from './utils/valuation';
import { OverlayViewport } from './components/OverlayViewport';
import { DesktopAppView } from './components/DesktopAppView';
import { SpecialTabsView } from './components/SpecialTabsView';
import { PriceListView } from './components/PriceListView';
import { SettingsView } from './components/SettingsView';
import { SummaryOverlay } from './components/SummaryOverlay';

type ActiveView = 'desktop' | 'overlay' | 'tabs' | 'prices' | 'settings';

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>('desktop');
  const [activeTabId, setActiveTabId] = useState<SpecialTabId>('currency');

  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [priceSnapshot, setPriceSnapshot] = useState<PriceSnapshot>(() => loadCachedPrices());
  const [savedTabs, setSavedTabs] = useState<Record<SpecialTabId, SavedStashTab>>(() => {
    const cachedPrices = loadCachedPrices();
    return recalculateSavedTabs(loadSavedTabs(), cachedPrices);
  });

  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryFilterTab, setSummaryFilterTab] = useState<SpecialTabId | 'all'>('all');

  const [isRefreshingPrices, setIsRefreshingPrices] = useState(false);
  const [nextRefreshAt, setNextRefreshAt] = useState<number>(() => Date.now() + 60 * 60 * 1000);
  const [countdownLabel, setCountdownLabel] = useState<string>('59:59');

  const [captureStream, setCaptureStream] = useState<MediaStream | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastAutoSaveNote, setLastAutoSaveNote] = useState<string | null>(null);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Persist settings whenever they change
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  // Persist saved stash tabs whenever they change
  useEffect(() => {
    saveCachedTabs(savedTabs);
  }, [savedTabs]);

  // Persist price snapshot whenever it updates
  useEffect(() => {
    saveCachedPrices(priceSnapshot);
  }, [priceSnapshot]);

  const updateSettings = useCallback((partial: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
  }, []);

  const refreshPrices = useCallback(
    async (force = false, leagueOverrideArg?: string | null) => {
      const currentSettings = settingsRef.current;
      const targetOverride =
        leagueOverrideArg !== undefined ? leagueOverrideArg : currentSettings.selectedLeagueOverride;

      if (currentSettings.simulateOfflineMode) {
        setPriceSnapshot((prev) => ({
          ...prev,
          source: 'local-cache',
          offlineFallback: true,
          errorMessage:
            'Offline-Modus aktiv – zwischengespeicherte poe.ninja Preise werden weiterverwendet.',
        }));
        return;
      }

      setIsRefreshingPrices(true);
      try {
        const params = new URLSearchParams();
        if (targetOverride) params.set('league', targetOverride);
        if (force) params.set('force', '1');
        const query = params.toString();
        const res = await fetch(`/api/poe-ninja/prices${query ? `?${query}` : ''}`);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const liveData = (await res.json()) as PriceSnapshot;
        if (liveData && liveData.prices && Object.keys(liveData.prices).length > 0) {
          setPriceSnapshot(liveData);
          setSavedTabs((prevTabs) => recalculateSavedTabs(prevTabs, liveData));
          setNextRefreshAt(Date.now() + currentSettings.autoRefreshMinutes * 60 * 1000);
        }
      } catch {
        setPriceSnapshot((prev) => ({
          ...prev,
          source: 'local-cache',
          offlineFallback: true,
          errorMessage:
            'Internet oder poe.ninja nicht erreichbar – gespeicherte Offline-Preise bleiben aktiv.',
        }));
      } finally {
        setIsRefreshingPrices(false);
      }
    },
    []
  );

  // Initial poe.ninja league detection + hourly auto-update schedule
  useEffect(() => {
    refreshPrices(false);
    const hourlyMs = Math.max(5, settings.autoRefreshMinutes) * 60 * 1000;
    const timer = window.setInterval(() => {
      refreshPrices(true);
    }, hourlyMs);
    return () => window.clearInterval(timer);
  }, [refreshPrices, settings.autoRefreshMinutes]);

  // Countdown display until next hourly poe.ninja sync
  useEffect(() => {
    const tick = () => {
      const remainingMs = Math.max(0, nextRefreshAt - Date.now());
      const mins = Math.floor(remainingMs / 60000);
      const secs = Math.floor((remainingMs % 60000) / 1000);
      setCountdownLabel(`${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [nextRefreshAt]);

  // Global configurable Hotkey listener for toggling the draggable Top-20 Summary
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        matchesHotkey(
          {
            key: e.key,
            code: e.code,
            altKey: e.altKey,
            ctrlKey: e.ctrlKey,
            shiftKey: e.shiftKey,
            metaKey: e.metaKey,
            targetTagName: target?.tagName,
            isContentEditable: target?.isContentEditable,
          },
          settingsRef.current.hotkey
        )
      ) {
        e.preventDefault();
        setSummaryOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Stop media tracks cleanly on unmount
  useEffect(() => {
    return () => {
      if (captureStream) {
        captureStream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [captureStream]);

  const handleStartScreenCapture = async () => {
    setScanError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      setScanError(
        'Bildschirm-Erfassung wird in diesem Browser nicht unterstützt. Nutze alternativ "Screenshot scannen".'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 30 } },
        audio: false,
      });
      const [track] = stream.getVideoTracks();
      if (track) {
        track.onended = () => setCaptureStream(null);
      }
      setCaptureStream(stream);
      setActiveView('overlay');
    } catch {
      setScanError('Bildschirm-Erfassung wurde abgebrochen.');
    }
  };

  const handleStopScreenCapture = () => {
    if (captureStream) {
      captureStream.getTracks().forEach((track) => track.stop());
      setCaptureStream(null);
    }
  };

  const handleSelectTab = useCallback((tabId: SpecialTabId) => {
    setActiveTabId(tabId);
    setScanError(null);
  }, []);

  const handleScanImageBase64 = useCallback(
    async (
      base64: string,
      mimeType: string,
      source: 'live-capture' | 'screenshot',
      roiAtScan: RoiRect
    ) => {
      setIsScanning(true);
      setScanError(null);
      try {
        const res = await fetch('/api/recognize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: base64,
            mimeType,
            hintTabId: activeTabId,
            league: priceSnapshot.league,
          }),
        });
        const data = (await res.json()) as {
          detectedTabId?: SpecialTabId;
          items?: StashSlotItem[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || `Scan fehlgeschlagen (HTTP ${res.status})`);
        }

        const targetTabId = data.detectedTabId ?? activeTabId;
        // Project coordinates returned relative to the cropped ROI back onto the full viewport
        const rawItems = Array.isArray(data.items) ? data.items : [];
        const items = rawItems.map((item) => ({
          ...item,
          xPct: Number((roiAtScan.x + (item.xPct / 100) * roiAtScan.width).toFixed(2)),
          yPct: Number((roiAtScan.y + (item.yPct / 100) * roiAtScan.height).toFixed(2)),
          wPct: Number(((item.wPct / 100) * roiAtScan.width).toFixed(2)),
          hPct: Number(((item.hPct / 100) * roiAtScan.height).toFixed(2)),
        }));

        const def = SPECIAL_TABS.find((t) => t.id === targetTabId) ?? SPECIAL_TABS[0];
        const totalChaosValue = Number(
          items.reduce((sum, i) => sum + i.totalChaosValue, 0).toFixed(2)
        );
        const divineRate = priceSnapshot.divineToChaos > 0 ? priceSnapshot.divineToChaos : 1;

        setSavedTabs((prev) => ({
          ...prev,
          [targetTabId]: {
            tabId: targetTabId,
            label: def.label,
            items,
            totalChaosValue,
            totalDivineValue: Number((totalChaosValue / divineRate).toFixed(2)),
            itemCount: items.length,
            stackCount: items.reduce((sum, i) => sum + i.quantity, 0),
            lastScannedAt: new Date().toISOString(),
            scanSource: source,
            autoSaved: true,
          },
        }));
        setActiveTabId(targetTabId);
        setLastAutoSaveNote(`${def.shortLabel} aus PoE2 erkannt (${items.length} Items) & gespeichert`);
      } catch (err) {
        setScanError((err as Error).message);
      } finally {
        setIsScanning(false);
      }
    },
    [activeTabId, priceSnapshot.divineToChaos, priceSnapshot.league]
  );

  const handleUpdateSlotItem = useCallback(
    (tabId: SpecialTabId, slotId: string, nextQuantity: number, verified: boolean) => {
      setSavedTabs((prev) => {
        const tab = prev[tabId];
        if (!tab) return prev;
        const nextItems =
          nextQuantity === 0
            ? tab.items.filter((i) => i.slotId !== slotId)
            : tab.items.map((item) => {
                if (item.slotId !== slotId) return item;
                const totalChaosValue = Number((item.unitChaosValue * nextQuantity).toFixed(2));
                return {
                  ...item,
                  quantity: nextQuantity,
                  totalChaosValue,
                  verified,
                  needsReview: false,
                  confidence: verified ? 1 : item.confidence,
                };
              });
        const totalChaosValue = Number(
          nextItems.reduce((sum, item) => sum + item.totalChaosValue, 0).toFixed(2)
        );
        const divineRate = priceSnapshot.divineToChaos > 0 ? priceSnapshot.divineToChaos : 1;
        return {
          ...prev,
          [tabId]: {
            ...tab,
            items: nextItems,
            totalChaosValue,
            totalDivineValue: Number((totalChaosValue / divineRate).toFixed(2)),
            itemCount: nextItems.length,
            stackCount: nextItems.reduce((sum, item) => sum + item.quantity, 0),
            lastScannedAt: new Date().toISOString(),
          },
        };
      });
      setLastAutoSaveNote('Stückzahl verifiziert & gespeichert');
    },
    [priceSnapshot.divineToChaos]
  );

  const handleClearTab = useCallback((tabId: SpecialTabId) => {
    setSavedTabs((prev) => ({
      ...prev,
      [tabId]: {
        ...prev[tabId],
        items: [],
        totalChaosValue: 0,
        totalDivineValue: 0,
        itemCount: 0,
        stackCount: 0,
        lastScannedAt: null,
        scanSource: 'none',
      },
    }));
  }, []);

  const portfolioSummary = useMemo(
    () =>
      computePortfolioSummary(
        savedTabs,
        priceSnapshot.divineToChaos,
        20,
        summaryFilterTab
      ),
    [savedTabs, priceSnapshot.divineToChaos, summaryFilterTab]
  );

  const overallPortfolio = useMemo(
    () => computePortfolioSummary(savedTabs, priceSnapshot.divineToChaos, 20, 'all'),
    [savedTabs, priceSnapshot.divineToChaos]
  );

  const handleChangeRoi = useCallback(
    (roi: RoiRect) => updateSettings({ roi }),
    [updateSettings]
  );

  const handleChangeSummaryPosition = useCallback(
    (summaryPosition: SummaryPosition) => updateSettings({ summaryPosition }),
    [updateSettings]
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#0C0D10] text-[#E8E6E1]">
      {/* Strictly 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-[#0F1116]/95 backdrop-blur-sm border-b border-[#20232D] flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => setActiveView('desktop')}
          className="text-lg font-bold tracking-wide text-[#F2E3C2] whitespace-nowrap shrink-0 hover:text-[#FFF3D6] transition-colors"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          ExileLens
        </button>

        {/* Zone 2: 5 concise single-line text navigation links (desktop) */}
        <nav className="hidden md:flex items-center gap-6" aria-label="Hauptnavigation">
          {(
            [
              { id: 'desktop', label: 'Desktop-App' },
              { id: 'overlay', label: 'Overlay' },
              { id: 'tabs', label: 'Special Tabs' },
              { id: 'prices', label: 'Preisliste' },
              { id: 'settings', label: 'Einstellungen' },
            ] as const
          ).map((navItem) => {
            const active = activeView === navItem.id;
            return (
              <button
                key={navItem.id}
                type="button"
                onClick={() => setActiveView(navItem.id)}
                className={`py-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#C89B3C] text-[#F5E6C4]'
                    : 'border-transparent text-[#8F95A6] hover:text-[#E8E6E1]'
                }`}
              >
                {navItem.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary CTA button */}
        <div className="shrink-0">
          {captureStream ? (
            <button
              type="button"
              onClick={handleStopScreenCapture}
              className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 bg-[#2C181B] border border-[#7A2D34] text-[#F5BEC3] hover:bg-[#3B2024]"
            >
              <MonitorOff className="w-3.5 h-3.5" />
              <span>Erfassung beenden</span>
            </button>
          ) : (
            <a
              href="/api/download-desktop-app"
              download="ExileLens-PoE2-Desktop.zip"
              className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 bg-[#C89B3C] text-[#0E0F12] hover:bg-[#DCAE4D]"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Windows-App (.zip)</span>
            </a>
          )}
        </div>
      </header>

      {/* Mobile Navigation Row (non-sticky so sticky cap stays <= 15%) */}
      <nav
        className="flex md:hidden items-center gap-1 px-4 py-2 bg-[#0F1116] border-b border-[#1E212B] overflow-x-auto"
        aria-label="Mobile Navigation"
      >
        {(
          [
            { id: 'desktop', label: 'Desktop-App' },
            { id: 'overlay', label: 'Overlay' },
            { id: 'tabs', label: 'Special Tabs' },
            { id: 'prices', label: 'Preisliste' },
            { id: 'settings', label: 'Einstellungen' },
          ] as const
        ).map((navItem) => {
          const active = activeView === navItem.id;
          return (
            <button
              key={navItem.id}
              type="button"
              onClick={() => setActiveView(navItem.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#1D1B17] text-[#F5E6C4] border border-[#C89B3C]/60'
                  : 'text-[#8F95A6] hover:text-[#E8E6E1]'
              }`}
            >
              {navItem.label}
            </button>
          );
        })}
      </nav>

      {/* Main Workspace Layout: Sidebar + Primary Viewport */}
      <div className="flex-1 flex flex-col-reverse lg:flex-row max-w-[1600px] w-full mx-auto">
        {/* Left Navigation & Cached Special Tabs Sidebar */}
        <aside className="w-full lg:w-[268px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#1F222C] bg-[#0F1116] p-4 flex flex-col gap-5">
          {/* Overall Portfolio Total + Hotkey Summary Trigger */}
          <div className="pb-4 border-b border-[#1E212B]">
            <div className="text-xs text-[#8E94A6]">Gesamtwert (alle Tabs)</div>
            <div
              data-testid="sidebar-grand-total"
              className="mt-1 font-mono text-2xl font-semibold text-[#E5C07B] tabular-nums"
            >
              {formatChaosFull(overallPortfolio.totalChaosValue)}
            </div>
            <div className="mt-0.5 text-xs font-mono text-[#9499A8] tabular-nums">
              ≈ {formatDivineValue(overallPortfolio.totalChaosValue, priceSnapshot.divineToChaos)}
            </div>

            <button
              type="button"
              onClick={() => setSummaryOpen((prev) => !prev)}
              aria-expanded={summaryOpen}
              className="mt-3 w-full inline-flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-md bg-[#171A23] border border-[#2B3040] text-[#F2EDE2] hover:border-[#C89B3C] transition-colors"
            >
              <span className="inline-flex items-center gap-2 whitespace-nowrap">
                <Keyboard className="w-3.5 h-3.5 text-[#C89B3C]" />
                <span>Top-20 Summary</span>
              </span>
              <span className="font-mono text-[11px] text-[#C89B3C] whitespace-nowrap">
                {formatHotkeyLabel(settings.hotkey)}
              </span>
            </button>
          </div>

          {/* Special Tabs List */}
          <div className="flex-1 flex flex-col gap-1">
            <div className="flex items-center justify-between px-1 mb-1.5">
              <span className="text-xs font-semibold text-[#C9C6BE] inline-flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#8E94A6]" />
                <span>Special Tabs</span>
              </span>
              <span className="text-[11px] text-[#7A8094]">Auto-Save</span>
            </div>

            <div className="flex flex-col gap-1">
              {SPECIAL_TABS.map((def) => {
                const tab = savedTabs[def.id];
                const isActive = activeTabId === def.id;
                return (
                  <button
                    key={def.id}
                    type="button"
                    onClick={() => {
                      handleSelectTab(def.id);
                      if (activeView === 'prices' || activeView === 'settings' || activeView === 'desktop') {
                        setActiveView('overlay');
                      }
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-left transition-colors ${
                      isActive
                        ? 'bg-[#1B1914] border border-[#C89B3C]/55 text-[#F5E6C4]'
                        : 'border border-transparent text-[#B4B8C4] hover:bg-[#161922] hover:text-[#F2EDE2]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate">{def.shortLabel}</div>
                      <div className="text-[11px] text-[#7A8094] font-mono tabular-nums">
                        {tab.itemCount} Items
                      </div>
                    </div>
                    <div className="text-right font-mono text-xs font-semibold tabular-nums text-[#E5C07B] shrink-0">
                      {formatChaosFull(tab.totalChaosValue)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active League & Hourly poe.ninja Sync Block (Clean Unboxed Metadata) */}
          <div className="pt-4 border-t border-[#1E212B] flex flex-col gap-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8E94A6]">Liga (poe.ninja)</span>
              <button
                type="button"
                onClick={() => refreshPrices(true)}
                disabled={isRefreshingPrices}
                aria-label="Preise jetzt von poe.ninja aktualisieren"
                className="p-1 rounded text-[#9499A8] hover:text-[#E5C07B] transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingPrices ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <div className="font-medium text-[#F2EDE2] truncate">{priceSnapshot.league}</div>
            <div className="font-mono text-[11px] text-[#9499A8] tabular-nums">
              1 Divine = {formatChaosFull(priceSnapshot.divineToChaos)}
            </div>
            <div className="text-[11px] text-[#7A8094] font-mono tabular-nums">
              Update in {countdownLabel}
              {priceSnapshot.fetchedAt
                ? ` · ${new Date(priceSnapshot.fetchedAt).toLocaleTimeString('de-DE', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}`
                : ''}
            </div>
            {priceSnapshot.offlineFallback && (
              <div className="flex items-center gap-1.5 text-[11px] text-[#EAB308]">
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
                <span>Offline-Cache aktiv</span>
              </div>
            )}
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 min-w-0 p-5 lg:p-7">
          {activeView === 'desktop' && (
            <DesktopAppView
              priceSnapshot={priceSnapshot}
              hotkeyLabel={formatHotkeyLabel(settings.hotkey)}
              onOpenBrowserOverlay={() => setActiveView('overlay')}
            />
          )}

          {activeView === 'overlay' && (
            <OverlayViewport
              activeTabId={activeTabId}
              activeTab={savedTabs[activeTabId]}
              priceSnapshot={priceSnapshot}
              roi={settings.roi}
              autoUpdateOnTabOpen={settings.autoUpdateOnTabOpen}
              minChaosOverlayThreshold={settings.minChaosOverlayThreshold}
              isCapturingScreen={Boolean(captureStream)}
              captureStream={captureStream}
              isScanning={isScanning}
              scanError={scanError}
              lastAutoSaveNote={lastAutoSaveNote}
              onChangeRoi={handleChangeRoi}
              onSelectTab={handleSelectTab}
              onStartScreenCapture={handleStartScreenCapture}
              onStopScreenCapture={handleStopScreenCapture}
              onScanImageBase64={handleScanImageBase64}
              onUpdateSlotItem={handleUpdateSlotItem}
            />
          )}

          {activeView === 'tabs' && (
            <SpecialTabsView
              savedTabs={savedTabs}
              activeTabId={activeTabId}
              priceSnapshot={priceSnapshot}
              onSelectTab={handleSelectTab}
              onOpenInOverlay={(tabId) => {
                handleSelectTab(tabId);
                setActiveView('overlay');
              }}
              onClearTab={handleClearTab}
            />
          )}

          {activeView === 'prices' && (
            <PriceListView
              priceSnapshot={priceSnapshot}
              isRefreshingPrices={isRefreshingPrices}
              nextRefreshLabel={countdownLabel}
              onRefreshPrices={() => refreshPrices(true)}
            />
          )}

          {activeView === 'settings' && (
            <SettingsView
              settings={settings}
              priceSnapshot={priceSnapshot}
              savedTabCount={Object.values(savedTabs).filter((t) => t.itemCount > 0).length}
              onUpdateSettings={updateSettings}
              onResetSummaryPosition={() =>
                updateSettings({ summaryPosition: DEFAULT_SETTINGS.summaryPosition })
              }
              onRefreshPrices={(leagueOverride) => refreshPrices(true, leagueOverride)}
              onOpenSummary={() => setSummaryOpen(true)}
            />
          )}
        </main>
      </div>

      {/* Draggable Floating Top-20 Summary Window (remembers position) */}
      <SummaryOverlay
        open={summaryOpen}
        summary={portfolioSummary}
        league={priceSnapshot.league}
        hotkey={settings.hotkey}
        position={settings.summaryPosition}
        filterTabId={summaryFilterTab}
        onChangeFilterTab={setSummaryFilterTab}
        onChangePosition={handleChangeSummaryPosition}
        onClose={() => setSummaryOpen(false)}
      />
    </div>
  );
}
