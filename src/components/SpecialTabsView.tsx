import { useMemo, useState } from 'react';
import { ArrowUpDown, Search, Trash2 } from 'lucide-react';
import type { PriceSnapshot, SavedStashTab, SpecialTabId } from '../types/poe2';
import { SPECIAL_TABS } from '../data/poe2Catalog';
import { formatChaosFull, formatDivineValue } from '../utils/valuation';
import { PoeItemIcon } from './PoeItemIcon';

interface SpecialTabsViewProps {
  savedTabs: Record<SpecialTabId, SavedStashTab>;
  activeTabId: SpecialTabId;
  priceSnapshot: PriceSnapshot;
  onSelectTab: (tabId: SpecialTabId) => void;
  onOpenInOverlay: (tabId: SpecialTabId) => void;
  onClearTab: (tabId: SpecialTabId) => void;
}

type SortKey = 'total' | 'unit' | 'quantity' | 'name';

export function SpecialTabsView({
  savedTabs,
  activeTabId,
  priceSnapshot,
  onSelectTab,
  onOpenInOverlay,
  onClearTab,
}: SpecialTabsViewProps) {
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('total');
  const [sortAsc, setSortAsc] = useState(false);

  const selectedTab = savedTabs[activeTabId];

  const sortedItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = selectedTab.items.filter((item) =>
      query ? item.name.toLowerCase().includes(query) : true
    );
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'total') cmp = a.totalChaosValue - b.totalChaosValue;
      else if (sortBy === 'unit') cmp = a.unitChaosValue - b.unitChaosValue;
      else if (sortBy === 'quantity') cmp = a.quantity - b.quantity;
      else cmp = a.name.localeCompare(b.name);
      return sortAsc ? cmp : -cmp;
    });
  }, [selectedTab.items, search, sortBy, sortAsc]);

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortBy(key);
      setSortAsc(key === 'name');
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[#22252F]">
        <div>
          <h1 className="text-xl font-semibold text-[#F2EDE2]">Gespeicherte Special Tabs</h1>
          <p className="mt-1 text-xs text-[#9499A8]">
            Alle Special Tabs werden beim Öffnen im Spiel automatisch gescannt, lokal gespeichert und stündlich neu bewertet.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onOpenInOverlay(activeTabId)}
          className="px-4 py-2 text-xs font-medium rounded-md bg-[#C89B3C] text-[#0E0F12] hover:bg-[#D9AB4B] transition-colors whitespace-nowrap shrink-0"
        >
          Im Overlay auslesen
        </button>
      </div>

      {/* Special Tab Grid Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {SPECIAL_TABS.map((def) => {
          const tab = savedTabs[def.id];
          const isSelected = def.id === activeTabId;
          return (
            <button
              key={def.id}
              type="button"
              onClick={() => onSelectTab(def.id)}
              className={`text-left p-4 rounded-lg border transition-colors ${
                isSelected
                  ? 'bg-[#191713] border-[#C89B3C]/70'
                  : 'bg-[#13151C] border-[#222632] hover:border-[#353B4D]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-[#F2EDE2] truncate">{def.label}</span>
                <span className="text-[11px] font-mono text-[#8E94A6] tabular-nums shrink-0">
                  {tab.itemCount} Slots
                </span>
              </div>
              <div className="mt-2 font-mono text-base font-semibold text-[#E5C07B] tabular-nums">
                {formatChaosFull(tab.totalChaosValue)}
              </div>
              <div className="mt-0.5 text-[11px] text-[#8E94A6] font-mono tabular-nums">
                {tab.lastScannedAt
                  ? `${formatDivineValue(tab.totalChaosValue, priceSnapshot.divineToChaos)} · ${new Date(
                      tab.lastScannedAt
                    ).toLocaleTimeString('de-DE', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}`
                  : 'Noch nicht gescannt'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Tab Detail Table */}
      <div className="rounded-lg bg-[#13151C] border border-[#222632] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#222632]">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-sm font-semibold text-[#F2EDE2] truncate">{selectedTab.label}</h2>
            <span className="text-xs text-[#8E94A6] font-mono tabular-nums whitespace-nowrap">
              {selectedTab.stackCount.toLocaleString('de-DE')} Stück ·{' '}
              {formatChaosFull(selectedTab.totalChaosValue)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#7A8094] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Item suchen..."
                aria-label="Items im Tab filtern"
                className="pl-8 pr-3 py-1.5 text-xs rounded-md bg-[#0C0D10] border border-[#2A2E3B] text-[#E8E6E1] placeholder:text-[#6E7487] w-48"
              />
            </div>

            {selectedTab.items.length > 0 && (
              <button
                type="button"
                onClick={() => onClearTab(activeTabId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md bg-[#1D1719] text-[#E39EA4] hover:bg-[#2C1E22] transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Tab leeren</span>
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#222632] text-[11px] font-medium text-[#8E94A6] bg-[#101218]">
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1 hover:text-[#F2EDE2]"
                  >
                    <span>Item</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('quantity')}
                    className="inline-flex items-center gap-1 hover:text-[#F2EDE2]"
                  >
                    <span>Menge</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('unit')}
                    className="inline-flex items-center gap-1 hover:text-[#F2EDE2]"
                  >
                    <span>Stückpreis</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('total')}
                    className="inline-flex items-center gap-1 hover:text-[#F2EDE2]"
                  >
                    <span>Gesamtwert</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 text-right">Erkennung</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D202A] text-xs">
              {sortedItems.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 px-4 text-center text-[#8E94A6]">
                    Keine gespeicherten Items in diesem Tab. Öffne den Tab im Overlay oder starte einen Scan.
                  </td>
                </tr>
              ) : (
                sortedItems.map((item) => (
                  <tr key={item.slotId} className="hover:bg-[#181B24] transition-colors">
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2.5">
                        <PoeItemIcon
                          name={item.name}
                          iconKind={item.iconKind}
                          accentColor={item.accentColor}
                          iconUrl={item.iconUrl}
                          size={24}
                        />
                        <span className="font-medium text-[#ECE9E2]">{item.name}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#D8D5CE]">
                      {item.quantity.toLocaleString('de-DE')}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#9499A8]">
                      {formatChaosFull(item.unitChaosValue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-[#E5C07B]">
                      {formatChaosFull(item.totalChaosValue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#8E94A6]">
                      {item.needsReview ? (
                        <span className="text-[#FACC15]">Prüfen ({Math.round(item.confidence * 100)} %)</span>
                      ) : (
                        <span className="text-[#4CC983]">Verifiziert ({Math.round(item.confidence * 100)} %)</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
