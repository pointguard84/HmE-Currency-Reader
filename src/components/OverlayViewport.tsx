import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardPaste,
  Crop,
  Eye,
  Monitor,
  MonitorOff,
  ScanSearch,
  Upload,
} from 'lucide-react';
import type {
  PriceSnapshot,
  RoiRect,
  SavedStashTab,
  SpecialTabId,
  StashSlotItem,
} from '../types/poe2';
import { SPECIAL_TABS } from '../data/poe2Catalog';
import {
  clampRoiRect,
  formatChaosCompact,
  formatChaosFull,
  formatDivineValue,
} from '../utils/valuation';
import { PoeItemIcon } from './PoeItemIcon';

interface OverlayViewportProps {
  activeTabId: SpecialTabId;
  activeTab: SavedStashTab;
  priceSnapshot: PriceSnapshot;
  roi: RoiRect;
  autoUpdateOnTabOpen: boolean;
  minChaosOverlayThreshold: number;
  isCapturingScreen: boolean;
  captureStream: MediaStream | null;
  isScanning: boolean;
  scanError: string | null;
  lastAutoSaveNote: string | null;
  onChangeRoi: (roi: RoiRect) => void;
  onSelectTab: (tabId: SpecialTabId) => void;
  onStartScreenCapture: () => void;
  onStopScreenCapture: () => void;
  onScanImageBase64: (
    base64: string,
    mimeType: string,
    source: 'live-capture' | 'screenshot',
    roiAtScan: RoiRect
  ) => Promise<void>;
  onUpdateSlotItem: (tabId: SpecialTabId, slotId: string, nextQuantity: number, verified: boolean) => void;
}

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;

const ROI_PRESETS: Array<{ label: string; rect: RoiRect }> = [
  { label: 'Stash Links (16:9)', rect: { x: 2, y: 12, width: 34, height: 68 } },
  { label: 'Special Tab (Standard)', rect: { x: 2, y: 2, width: 96, height: 96 } },
  { label: 'Ultrawide Links (21:9)', rect: { x: 1, y: 11, width: 26, height: 70 } },
  { label: 'Vollbild (100%)', rect: { x: 0, y: 0, width: 100, height: 100 } },
];

async function cropImageDataUrlToRoi(
  dataUrl: string,
  roi: RoiRect
): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const sx = Math.round((roi.x / 100) * img.naturalWidth);
      const sy = Math.round((roi.y / 100) * img.naturalHeight);
      const sw = Math.max(32, Math.round((roi.width / 100) * img.naturalWidth));
      const sh = Math.max(32, Math.round((roi.height / 100) * img.naturalHeight));

      const canvas = document.createElement('canvas');
      canvas.width = Math.min(1280, sw);
      canvas.height = Math.max(32, Math.round((canvas.width / sw) * sh));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas nicht verfügbar.'));
        return;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      resolve({ base64: canvas.toDataURL('image/png'), mimeType: 'image/png' });
    };
    img.onerror = () => reject(new Error('Screenshot konnte nicht gelesen werden.'));
    img.src = dataUrl;
  });
}

export function OverlayViewport({
  activeTabId,
  activeTab,
  priceSnapshot,
  roi,
  autoUpdateOnTabOpen,
  minChaosOverlayThreshold,
  isCapturingScreen,
  captureStream,
  isScanning,
  scanError,
  lastAutoSaveNote,
  onChangeRoi,
  onSelectTab,
  onStartScreenCapture,
  onStopScreenCapture,
  onScanImageBase64,
  onUpdateSlotItem,
}: OverlayViewportProps) {
  const [editRoiMode, setEditRoiMode] = useState(false);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [editQty, setEditQty] = useState<string>('');
  const [autoWatchEnabled, setAutoWatchEnabled] = useState(true);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prevFrameHashRef = useRef<number[] | null>(null);

  const dragStateRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    initialRoi: RoiRect;
  } | null>(null);

  // Attach live screen capture stream to video element
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (captureStream) {
      video.srcObject = captureStream;
      video.play().catch(() => {
        // Autoplay handled by user gesture
      });
    } else {
      video.srcObject = null;
    }
  }, [captureStream]);

  useEffect(() => {
    setSelectedSlotId(null);
  }, [activeTabId]);

  const selectedSlot = activeTab.items.find((item) => item.slotId === selectedSlotId) ?? null;

  const captureCurrentRoiFrame = useCallback(async (): Promise<{
    base64: string;
    mimeType: string;
  } | null> => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return null;

    const sx = Math.round((roi.x / 100) * video.videoWidth);
    const sy = Math.round((roi.y / 100) * video.videoHeight);
    const sw = Math.max(32, Math.round((roi.width / 100) * video.videoWidth));
    const sh = Math.max(32, Math.round((roi.height / 100) * video.videoHeight));

    const canvas = document.createElement('canvas');
    canvas.width = Math.min(1280, sw);
    canvas.height = Math.max(32, Math.round((canvas.width / sw) * sh));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

    return { base64: canvas.toDataURL('image/png'), mimeType: 'image/png' };
  }, [roi]);

  const scanScreenshotDataUrl = useCallback(
    async (dataUrl: string) => {
      setUploadedPreviewUrl(dataUrl);
      try {
        const cropped = await cropImageDataUrlToRoi(dataUrl, roi);
        await onScanImageBase64(cropped.base64, cropped.mimeType, 'screenshot', roi);
      } catch {
        await onScanImageBase64(dataUrl, 'image/png', 'screenshot', roi);
      }
    },
    [onScanImageBase64, roi]
  );

  // Instant Clipboard Paste (Ctrl+V) for PoE2 screenshots (Win+Shift+S / PrtSc)
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (!blob) continue;
          e.preventDefault();
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = typeof reader.result === 'string' ? reader.result : '';
            if (dataUrl) {
              scanScreenshotDataUrl(dataUrl);
            }
          };
          reader.readAsDataURL(blob);
          break;
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [scanScreenshotDataUrl]);

  // Automatic frame-change watcher when PoE2 screen capture is active
  useEffect(() => {
    if (!isCapturingScreen || !autoWatchEnabled || !autoUpdateOnTabOpen) {
      prevFrameHashRef.current = null;
      return;
    }

    const interval = window.setInterval(async () => {
      if (isScanning) return;
      const video = videoRef.current;
      if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

      const sampleCanvas = document.createElement('canvas');
      sampleCanvas.width = 24;
      sampleCanvas.height = 24;
      const ctx = sampleCanvas.getContext('2d');
      if (!ctx) return;

      const sx = (roi.x / 100) * video.videoWidth;
      const sy = (roi.y / 100) * video.videoHeight;
      const sw = (roi.width / 100) * video.videoWidth;
      const sh = (roi.height / 100) * video.videoHeight;
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, 24, 24);

      const pixels = ctx.getImageData(0, 0, 24, 24).data;
      const signature: number[] = [];
      for (let i = 0; i < pixels.length; i += 16) {
        signature.push(Math.round((pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3));
      }

      if (prevFrameHashRef.current) {
        let diffSum = 0;
        for (let i = 0; i < signature.length; i++) {
          diffSum += Math.abs(signature[i] - prevFrameHashRef.current[i]);
        }
        const avgDiff = diffSum / signature.length;
        if (avgDiff > 16) {
          prevFrameHashRef.current = signature;
          const frame = await captureCurrentRoiFrame();
          if (frame) {
            onScanImageBase64(frame.base64, frame.mimeType, 'live-capture', roi);
          }
        }
      } else {
        prevFrameHashRef.current = signature;
      }
    }, 2200);

    return () => window.clearInterval(interval);
  }, [
    isCapturingScreen,
    autoWatchEnabled,
    autoUpdateOnTabOpen,
    isScanning,
    roi,
    captureCurrentRoiFrame,
    onScanImageBase64,
  ]);

  const handleRoiPointerDown = (e: React.PointerEvent, mode: DragMode) => {
    if (!editRoiMode || !mode) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragStateRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      initialRoi: { ...roi },
    };
  };

  const handleRoiPointerMove = (e: React.PointerEvent) => {
    const drag = dragStateRef.current;
    const stage = stageRef.current;
    if (!drag || !stage) return;

    const bounds = stage.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) return;

    const dxPct = ((e.clientX - drag.startX) / bounds.width) * 100;
    const dyPct = ((e.clientY - drag.startY) / bounds.height) * 100;
    const base = drag.initialRoi;

    let next: RoiRect = { ...base };
    if (drag.mode === 'move') {
      next = {
        ...base,
        x: Math.max(0, Math.min(100 - base.width, base.x + dxPct)),
        y: Math.max(0, Math.min(100 - base.height, base.y + dyPct)),
      };
    } else if (drag.mode === 'se') {
      next = {
        ...base,
        width: Math.max(15, Math.min(100 - base.x, base.width + dxPct)),
        height: Math.max(15, Math.min(100 - base.y, base.height + dyPct)),
      };
    } else if (drag.mode === 'nw') {
      const newX = Math.max(0, Math.min(base.x + base.width - 15, base.x + dxPct));
      const newY = Math.max(0, Math.min(base.y + base.height - 15, base.y + dyPct));
      next = {
        x: newX,
        y: newY,
        width: base.width + (base.x - newX),
        height: base.height + (base.y - newY),
      };
    } else if (drag.mode === 'ne') {
      const newY = Math.max(0, Math.min(base.y + base.height - 15, base.y + dyPct));
      next = {
        x: base.x,
        y: newY,
        width: Math.max(15, Math.min(100 - base.x, base.width + dxPct)),
        height: base.height + (base.y - newY),
      };
    } else if (drag.mode === 'sw') {
      const newX = Math.max(0, Math.min(base.x + base.width - 15, base.x + dxPct));
      next = {
        x: newX,
        y: base.y,
        width: base.width + (base.x - newX),
        height: Math.max(15, Math.min(100 - base.y, base.height + dyPct)),
      };
    }

    onChangeRoi(clampRoiRect(next));
  };

  const handleRoiPointerUp = () => {
    dragStateRef.current = null;
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (dataUrl) {
        scanScreenshotDataUrl(dataUrl);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleManualScanLive = async () => {
    if (isCapturingScreen) {
      const frame = await captureCurrentRoiFrame();
      if (frame) {
        await onScanImageBase64(frame.base64, frame.mimeType, 'live-capture', roi);
      }
    } else if (uploadedPreviewUrl) {
      await scanScreenshotDataUrl(uploadedPreviewUrl);
    } else {
      onStartScreenCapture();
    }
  };

  const hasLiveOrScreenshotFeed = isCapturingScreen || Boolean(uploadedPreviewUrl);
  const hasScannedItems = activeTab.items.length > 0;
  const reviewCount = activeTab.items.filter((i) => i.needsReview).length;

  return (
    <div className="flex flex-col gap-5">
      {/* Contextual Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#22252F]">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-[#F2EDE2] tracking-tight">
            {activeTab.label}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#9499A8] tabular-nums">
            <span>
              Gesamtwert:{' '}
              <strong className="text-[#E5C07B] font-mono">
                {formatChaosFull(activeTab.totalChaosValue)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">
              {formatDivineValue(activeTab.totalChaosValue, priceSnapshot.divineToChaos)}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {hasScannedItems
                ? `${activeTab.itemCount} erkannte Items (${activeTab.stackCount.toLocaleString('de-DE')} Stück)`
                : 'Noch nicht aus PoE2 ausgelesen'}
            </span>
            {lastAutoSaveNote && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#4CC983]">{lastAutoSaveNote}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setEditRoiMode((prev) => !prev)}
            aria-pressed={editRoiMode}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              editRoiMode
                ? 'bg-[#C89B3C]/15 border-[#C89B3C] text-[#F5DFA8]'
                : 'bg-[#151820] border-[#282C38] text-[#D8D5CE] hover:border-[#3E4455]'
            }`}
          >
            <Crop className="w-3.5 h-3.5" />
            <span>{editRoiMode ? 'Bereich fertig' : 'Erfassungsbereich wählen'}</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md bg-[#151820] border border-[#282C38] text-[#D8D5CE] hover:border-[#3E4455] transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Screenshot scannen</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileUpload}
            className="hidden"
            aria-label="PoE2 Stash Screenshot hochladen"
          />

          <button
            type="button"
            onClick={handleManualScanLive}
            disabled={isScanning}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md bg-[#1D212B] border border-[#343A4B] text-[#F2EDE2] hover:border-[#C89B3C] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <ScanSearch className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            <span>
              {isScanning
                ? 'Erkenne Items...'
                : hasLiveOrScreenshotFeed
                  ? 'Bereich jetzt scannen'
                  : 'PoE2 auslesen'}
            </span>
          </button>
        </div>
      </div>

      {/* Special Tab Quick Switcher Row */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1" role="tablist" aria-label="PoE2 Special Tabs">
        {SPECIAL_TABS.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => {
                setUploadedPreviewUrl(null);
                onSelectTab(tab.id);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 border ${
                isActive
                  ? 'bg-[#1D1B17] border-[#C89B3C]/70 text-[#F5DFA8]'
                  : 'bg-[#13151B] border-transparent text-[#8F95A6] hover:text-[#E8E6E1] hover:bg-[#191C24]'
              }`}
            >
              {tab.shortLabel}
            </button>
          );
        })}
      </div>

      {/* ROI Controls Bar when ROI editing is active */}
      {editRoiMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg bg-[#14171F] border border-[#C89B3C]/45">
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#D6D2C8]">
            <span className="font-medium text-[#F5DFA8]">Erfassungsbereich (ROI):</span>
            <span className="font-mono tabular-nums text-[#A6ACBC]">
              X {roi.x}% · Y {roi.y}% · B {roi.width}% · H {roi.height}%
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {ROI_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => onChangeRoi(preset.rect)}
                className="px-2.5 py-1 text-xs rounded bg-[#1E222E] text-[#D8D5CE] hover:bg-[#292F3F] hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Error Banner */}
      {scanError && (
        <div role="alert" className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-[#2B1517] border border-[#7F2A31] text-xs text-[#F5B8BC]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-[#EF4444]" />
            <span>{scanError}</span>
          </div>
        </div>
      )}

      {/* Primary PoE2 Live Capture / Screenshot / Scanned Tab Viewport */}
      <div
        ref={stageRef}
        data-testid="overlay-viewport"
        className="relative w-full aspect-[16/9] min-h-[380px] max-h-[540px] rounded-lg overflow-hidden bg-[#0E1015] border border-[#262A36] select-none"
      >
        {/* Subtle grid texture */}
        <div
          className="absolute inset-0 pointer-events-none opacity-35"
          style={{
            backgroundImage:
              'radial-gradient(circle at 50% 0%, rgba(200,155,60,0.08), transparent 60%), linear-gradient(to right, rgba(255,255,255,0.025) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.025) 1px, transparent 1px)',
            backgroundSize: '100% 100%, 48px 48px, 48px 48px',
          }}
        />

        {/* Layer 1: Live Game Video OR Uploaded/Pasted Screenshot */}
        {isCapturingScreen ? (
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className="absolute inset-0 w-full h-full object-contain bg-black"
          />
        ) : uploadedPreviewUrl ? (
          <img
            src={uploadedPreviewUrl}
            alt="PoE2 Stash Screenshot"
            className="absolute inset-0 w-full h-full object-contain bg-black"
          />
        ) : !hasScannedItems ? (
          /* Clean Empty Game-Capture State (ZERO fake data) */
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-6 text-center">
            <div className="max-w-md flex flex-col items-center gap-4">
              <div className="w-12 h-12 rounded-lg bg-[#161922] border border-[#2A2F3D] flex items-center justify-center text-[#C89B3C]">
                <Monitor className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#F2EDE2]">
                  {activeTab.label} aus Path of Exile 2 auslesen
                </h2>
                <p className="mt-1.5 text-xs text-[#9499A8] leading-relaxed">
                  Verbinde dein PoE2-Spielfenster für automatische Erkennung bei jedem Tab-Wechsel
                  oder füge direkt einen Screenshot mit <span className="font-mono text-[#E8E6E1]">Strg + V</span> ein.
                  Die Werte in Chaos erscheinen direkt klein am unteren Rand jedes Item-Icons.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onStartScreenCapture}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-[#C89B3C] text-[#0E0F12] hover:bg-[#DCAE4D] transition-colors whitespace-nowrap"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>PoE2 Fenster erfassen</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#161922] border border-[#2B3040] text-[#E8E6E1] hover:border-[#C89B3C] transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Screenshot wählen</span>
                </button>
              </div>

              <div className="flex flex-col items-center gap-1.5 text-[11px] text-[#7D8396]">
                <div className="flex items-center gap-2">
                  <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
                  <span>Tipp: Win + Shift + S in PoE2 drücken und hier mit Strg + V einfügen</span>
                </div>
                <a
                  href="/api/download-desktop-app"
                  download="ExileLens-PoE2-Desktop.zip"
                  className="text-[#C89B3C] hover:text-[#E5C07B] underline underline-offset-2 transition-colors"
                >
                  Direkt über dem Spiel nutzen? Native Windows Desktop-App (.zip) laden
                </a>
              </div>
            </div>
          </div>
        ) : null}

        {/* Layer 2: Scanned Real Items Overlay (either over live video/screenshot OR saved tab grid with real poe.ninja icons) */}
        {hasScannedItems && (
          <div className="absolute inset-0 z-10 pointer-events-none">
            {activeTab.items.map((item) => {
              const showChaosTag = item.totalChaosValue >= minChaosOverlayThreshold;
              const isSelected = item.slotId === selectedSlotId;
              const isHighValue = item.totalChaosValue >= priceSnapshot.divineToChaos;

              return (
                <button
                  key={item.slotId}
                  type="button"
                  title={`${item.name} · ${item.quantity}× ${formatChaosFull(item.unitChaosValue)} = ${formatChaosFull(item.totalChaosValue)}`}
                  onClick={() => {
                    setSelectedSlotId(item.slotId);
                    setEditQty(String(item.quantity));
                  }}
                  aria-label={`${item.name}, Menge ${item.quantity}, Wert ${formatChaosFull(item.totalChaosValue)}`}
                  style={{
                    left: `${item.xPct}%`,
                    top: `${item.yPct}%`,
                    width: `${item.wPct}%`,
                    height: `${item.hPct}%`,
                  }}
                  className={`pointer-events-auto absolute rounded-md flex flex-col items-center justify-center transition-all duration-150 ${
                    hasLiveOrScreenshotFeed
                      ? 'bg-transparent hover:bg-black/25'
                      : 'bg-[#151821]/95 hover:bg-[#1D212D]'
                  } border ${
                    isSelected
                      ? 'border-[#E5C07B] ring-1 ring-[#E5C07B]/50 z-20'
                      : item.needsReview
                        ? 'border-[#EAB308]/85 z-10'
                        : hasLiveOrScreenshotFeed
                          ? 'border-[#C89B3C]/35'
                          : 'border-[#272C38]'
                  }`}
                >
                  {/* Show stack count & real poe.ninja icon when displaying saved tab without live game image behind */}
                  {!hasLiveOrScreenshotFeed && (
                    <>
                      <span className="absolute top-1 left-1.5 text-[11px] font-mono font-semibold tabular-nums leading-none text-[#F4F2ED] drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]">
                        {item.quantity}
                      </span>
                      <div className="mb-3 flex items-center justify-center">
                        <PoeItemIcon
                          name={item.name}
                          iconKind={item.iconKind}
                          accentColor={item.accentColor}
                          iconUrl={item.iconUrl}
                          size={40}
                        />
                      </div>
                    </>
                  )}

                  {item.needsReview && (
                    <span
                      className="absolute top-0.5 right-1 text-[10px] font-mono font-bold text-[#FACC15] drop-shadow"
                      title="Stückzahl oder Item zur Sicherheit prüfen"
                    >
                      !
                    </span>
                  )}

                  {/* SMALL CHAOS VALUE AT THE BOTTOM EDGE OF THE ITEM ICON */}
                  {showChaosTag && (
                    <span
                      data-testid={`chaos-overlay-${item.slotId}`}
                      className={`absolute inset-x-0.5 bottom-0.5 py-0.5 px-1 rounded-sm text-center font-mono text-[10px] font-semibold tabular-nums leading-tight truncate bg-gradient-to-t from-black/95 via-black/88 to-black/75 ${
                        isHighValue ? 'text-[#F5D68E]' : 'text-[#F0EDE6]'
                      }`}
                    >
                      {formatChaosCompact(item.totalChaosValue)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Layer 3: Interactive ROI Selection Frame */}
        <div
          data-testid="roi-frame"
          style={{
            left: `${roi.x}%`,
            top: `${roi.y}%`,
            width: `${roi.width}%`,
            height: `${roi.height}%`,
          }}
          onPointerDown={(e) => handleRoiPointerDown(e, 'move')}
          onPointerMove={handleRoiPointerMove}
          onPointerUp={handleRoiPointerUp}
          className={`absolute rounded-sm transition-colors ${
            editRoiMode
              ? 'border-2 border-[#C89B3C] bg-[#C89B3C]/10 cursor-move z-30'
              : hasLiveOrScreenshotFeed
                ? 'border border-dashed border-[#C89B3C]/50 pointer-events-none z-20'
                : 'border border-dashed border-[#C89B3C]/25 pointer-events-none z-0'
          }`}
        >
          {editRoiMode && (
            <>
              <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 text-[10px] font-mono tabular-nums bg-[#0C0D10]/92 text-[#E5C07B] border border-[#C89B3C]/50 rounded-xs whitespace-nowrap pointer-events-none">
                ROI {roi.width}% × {roi.height}%
              </span>
              <button
                type="button"
                aria-label="Erfassungsbereich oben links vergrößern"
                onPointerDown={(e) => handleRoiPointerDown(e, 'nw')}
                className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 rounded-xs bg-[#E5C07B] border border-[#0C0D10] cursor-nwse-resize"
              />
              <button
                type="button"
                aria-label="Erfassungsbereich oben rechts vergrößern"
                onPointerDown={(e) => handleRoiPointerDown(e, 'ne')}
                className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-xs bg-[#E5C07B] border border-[#0C0D10] cursor-nesw-resize"
              />
              <button
                type="button"
                aria-label="Erfassungsbereich unten links vergrößern"
                onPointerDown={(e) => handleRoiPointerDown(e, 'sw')}
                className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 rounded-xs bg-[#E5C07B] border border-[#0C0D10] cursor-nesw-resize"
              />
              <button
                type="button"
                aria-label="Erfassungsbereich unten rechts vergrößern"
                onPointerDown={(e) => handleRoiPointerDown(e, 'se')}
                className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-xs bg-[#E5C07B] border border-[#0C0D10] cursor-nwse-resize"
              />
            </>
          )}
        </div>
      </div>

      {/* Bottom Precision Verification & Live Capture Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 rounded-lg bg-[#13151C] border border-[#222632]">
        {selectedSlot ? (
          <div className="flex flex-wrap items-center justify-between gap-4 w-full">
            <div className="flex items-center gap-3 min-w-0">
              <PoeItemIcon
                name={selectedSlot.name}
                iconKind={selectedSlot.iconKind}
                accentColor={selectedSlot.accentColor}
                iconUrl={selectedSlot.iconUrl}
                size={32}
              />
              <div className="min-w-0">
                <div className="text-sm font-medium text-[#F2EDE2] truncate">{selectedSlot.name}</div>
                <div className="text-xs text-[#9499A8] font-mono tabular-nums">
                  Stückpreis {formatChaosFull(selectedSlot.unitChaosValue)} × {selectedSlot.quantity} ={' '}
                  <span className="text-[#E5C07B]">{formatChaosFull(selectedSlot.totalChaosValue)}</span>
                  <span className="mx-1.5">·</span>
                  Erkennung {Math.round(selectedSlot.confidence * 100)} %
                </div>
              </div>
            </div>

            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = Number.parseInt(editQty, 10);
                if (Number.isFinite(parsed) && parsed >= 0) {
                  onUpdateSlotItem(activeTabId, selectedSlot.slotId, parsed, true);
                }
              }}
            >
              <label htmlFor="slot-qty-input" className="text-xs text-[#9499A8]">
                Stückzahl prüfen:
              </label>
              <input
                id="slot-qty-input"
                type="number"
                min={0}
                max={999999}
                value={editQty}
                onChange={(e) => setEditQty(e.target.value)}
                className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums rounded bg-[#0C0D10] border border-[#2E3342] text-[#F2EDE2]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#C89B3C] text-[#0E0F12] hover:bg-[#D9AB4B] transition-colors whitespace-nowrap shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Bestätigen</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedSlotId(null)}
                className="px-2.5 py-1.5 text-xs text-[#9499A8] hover:text-[#F2EDE2] transition-colors"
              >
                Schließen
              </button>
            </form>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 text-xs text-[#9AA0B0]">
              <span className="text-[#D8D5CE] font-medium">
                {isCapturingScreen
                  ? 'Live-Bildschirm-Erfassung aktiv'
                  : uploadedPreviewUrl
                    ? 'Screenshot geladen'
                    : 'Bereit für PoE2-Erfassung'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {!hasScannedItems
                  ? 'Keine gespeicherten Daten für diesen Tab'
                  : reviewCount === 0
                    ? `${activeTab.itemCount} Slots verifiziert`
                    : `${reviewCount} Slot(s) zur Prüfung markiert`}
              </span>
              <span aria-hidden="true">·</span>
              <span>Strg + V fügt Screenshots direkt ein</span>
            </div>

            <div className="flex items-center gap-3">
              {isCapturingScreen && (
                <button
                  type="button"
                  onClick={() => setAutoWatchEnabled((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs text-[#C89B3C] hover:text-[#E5C07B] transition-colors whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Auto-Tab-Scan: {autoWatchEnabled ? 'An' : 'Aus'}</span>
                </button>
              )}

              {isCapturingScreen ? (
                <button
                  type="button"
                  onClick={onStopScreenCapture}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#2A181A] border border-[#6E2A30] text-[#F2B5BA] hover:bg-[#3A2023] transition-colors whitespace-nowrap"
                >
                  <MonitorOff className="w-3.5 h-3.5" />
                  <span>Bildschirm trennen</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onStartScreenCapture}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#1B1F2A] border border-[#2F3647] text-[#E8E6E1] hover:border-[#C89B3C] transition-colors whitespace-nowrap"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>PoE2 Fenster live erfassen</span>
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
