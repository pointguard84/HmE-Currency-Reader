import React, { useEffect, useRef, useState } from 'react';
import { GripHorizontal, X } from 'lucide-react';
import type {
  HotkeyConfig,
  PortfolioSummary,
  SpecialTabId,
  SummaryPosition,
} from '../types/poe2';
import { SPECIAL_TABS } from '../data/poe2Catalog';
import {
  clampSummaryPosition,
  formatChaosFull,
  formatDivineValue,
  formatHotkeyLabel,
} from '../utils/valuation';
import { PoeItemIcon } from './PoeItemIcon';

interface SummaryOverlayProps {
  open: boolean;
  summary: PortfolioSummary;
  league: string;
  hotkey: HotkeyConfig;
  position: SummaryPosition;
  filterTabId: SpecialTabId | 'all';
  onChangeFilterTab: (tabId: SpecialTabId | 'all') => void;
  onChangePosition: (pos: SummaryPosition) => void;
  onClose: () => void;
}

const PANEL_WIDTH = 440;
const PANEL_MAX_HEIGHT = 620;

export function SummaryOverlay({
  open,
  summary,
  league,
  hotkey,
  position,
  filterTabId,
  onChangeFilterTab,
  onChangePosition,
  onClose,
}: SummaryOverlayProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  // Clamp saved position inside viewport on open or window resize
  useEffect(() => {
    if (!open) return;
    const ensureInViewport = () => {
      const width = Math.min(PANEL_WIDTH, window.innerWidth - 24);
      const height = panelRef.current?.offsetHeight || Math.min(PANEL_MAX_HEIGHT, window.innerHeight - 24);
      const clamped = clampSummaryPosition(
        position,
        width,
        height,
        window.innerWidth,
        window.innerHeight
      );
      if (clamped.x !== position.x || clamped.y !== position.y) {
        onChangePosition(clamped);
      }
    };
    ensureInViewport();
    window.addEventListener('resize', ensureInViewport);
    return () => window.removeEventListener('resize', ensureInViewport);
  }, [open, position, onChangePosition]);

  if (!open) return null;

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Do not start drag if user clicked the close button
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragOffsetRef.current = {
      dx: e.clientX - position.x,
      dy: e.clientY - position.y,
    };
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    const width = panelRef.current?.offsetWidth || PANEL_WIDTH;
    const height = panelRef.current?.offsetHeight || 520;
    const next = clampSummaryPosition(
      {
        x: e.clientX - dragOffsetRef.current.dx,
        y: e.clientY - dragOffsetRef.current.dy,
      },
      width,
      height,
      window.innerWidth,
      window.innerHeight
    );
    onChangePosition(next);
  };

  const handleHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer already released
    }
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Top 20 Wertvollste Items Summary"
      data-testid="summary-overlay"
      style={{
        transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
        width: `min(${PANEL_WIDTH}px, calc(100vw - 24px))`,
      }}
      className="fixed top-0 left-0 z-50 rounded-lg bg-[#111319]/97 backdrop-blur-md border border-[#C89B3C]/55 shadow-[0_24px_64px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden"
    >
      {/* Draggable Header Bar */}
      <div
        data-testid="summary-drag-handle"
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        className={`flex items-center justify-between gap-3 px-4 py-3 bg-[#171921] border-b border-[#262A36] select-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <GripHorizontal className="w-4 h-4 text-[#C89B3C] shrink-0" />
          <div className="min-w-0">
            <h2
              className="text-sm font-semibold text-[#F5E6C4] truncate"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Stash Summary · Top 20
            </h2>
            <p className="text-[11px] text-[#8E94A6] truncate">
              {league} · Taste {formatHotkeyLabel(hotkey)} · Verschiebbar
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Summary schließen"
          className="p-1.5 rounded text-[#9499A8] hover:text-[#F2EDE2] hover:bg-[#232734] transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Grand Total & Tab Filter Strip */}
      <div className="px-4 py-3.5 bg-[#13161E] border-b border-[#222632] flex items-end justify-between gap-3">
        <div>
          <div className="text-[11px] text-[#8E94A6]">Gesamtwert ({summary.totalTabsSaved} Tabs)</div>
          <div className="mt-0.5 flex items-baseline gap-2.5 tabular-nums">
            <span
              data-testid="summary-grand-total-chaos"
              className="text-2xl font-mono font-semibold text-[#E5C07B]"
            >
              {formatChaosFull(summary.totalChaosValue)}
            </span>
            <span className="text-xs font-mono text-[#A6ACBC]">
              ≈ {formatDivineValue(summary.totalChaosValue, summary.divineToChaos)}
            </span>
          </div>
        </div>

        <div className="shrink-0">
          <label htmlFor="summary-tab-filter" className="sr-only">
            Tab-Filter
          </label>
          <select
            id="summary-tab-filter"
            value={filterTabId}
            onChange={(e) => onChangeFilterTab(e.target.value as SpecialTabId | 'all')}
            className="px-2.5 py-1.5 text-xs rounded bg-[#0C0D10] border border-[#2A2E3B] text-[#E8E6E1] focus:border-[#C89B3C]"
          >
            <option value="all">Alle Special Tabs</option>
            {SPECIAL_TABS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.shortLabel}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Top 20 Ranked Items List */}
      <div className="max-h-[410px] overflow-y-auto divide-y divide-[#1E212B]">
        {summary.topItems.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-[#8E94A6]">
            Keine Items in den ausgewählten Tabs gespeichert.
          </div>
        ) : (
          summary.topItems.map((item, idx) => (
            <div
              key={`${item.name}-${idx}`}
              data-testid={`summary-row-${idx + 1}`}
              className="flex items-center justify-between gap-3 px-4 py-2 hover:bg-[#181B24] transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-5 text-right font-mono text-[11px] text-[#7A8094] tabular-nums shrink-0">
                  {idx + 1}.
                </span>
                <PoeItemIcon
                  name={item.name}
                  iconKind={item.iconKind}
                  accentColor={item.accentColor}
                  iconUrl={item.iconUrl}
                  size={26}
                />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[#ECE9E2] truncate">{item.name}</div>
                  <div className="text-[11px] text-[#83899B] font-mono tabular-nums truncate">
                    {item.totalQuantity.toLocaleString('de-DE')}× · {formatChaosFull(item.unitChaosValue)} / Stk · {item.tabs.join(', ')}
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0 tabular-nums">
                <div className="text-xs font-mono font-semibold text-[#E5C07B]">
                  {formatChaosFull(item.totalChaosValue)}
                </div>
                {item.totalChaosValue >= summary.divineToChaos && (
                  <div className="text-[10px] font-mono text-[#8E94A6]">
                    {formatDivineValue(item.totalChaosValue, summary.divineToChaos)}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Compact Footer showing remembered coordinates */}
      <div className="px-4 py-2 bg-[#0F1117] border-t border-[#20232E] flex items-center justify-between text-[11px] text-[#7A8094] font-mono tabular-nums">
        <span>Top {summary.topItems.length} von {summary.totalDistinctItems} Items</span>
        <span>Pos {position.x}, {position.y} · Gespeichert</span>
      </div>
    </div>
  );
}
