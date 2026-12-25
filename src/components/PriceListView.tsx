import { useMemo, useState } from 'react';
import { ArrowUpDown, RefreshCw, Search, WifiOff } from 'lucide-react';
import type { PriceSnapshot } from '../types/poe2';
import { formatChaosFull } from '../utils/valuation';
import { PoeItemIcon } from './PoeItemIcon';

interface PriceListViewProps {
  priceSnapshot: PriceSnapshot;
  isRefreshingPrices: boolean;
  nextRefreshLabel: string;
  onRefreshPrices: () => void;
}

type PriceSort = 'chaos' | 'change' | 'name';

export function PriceListView({
  priceSnapshot,
  isRefreshingPrices,
  nextRefreshLabel,
  onRefreshPrices,
}: PriceListViewProps) {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('Alle');
  const [sortBy, setSortBy] = useState<PriceSort>('chaos');
  const [sortAsc, setSortAsc] = useState(false);

  const allEntries = useMemo(() => Object.values(priceSnapshot.prices), [priceSnapshot.prices]);

  const categories = useMemo(() => {
    const set = new Set<string>(['Alle']);
    for (const entry of allEntries) {
      set.add(entry.category);
    }
    return Array.from(set);
  }, [allEntries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allEntries.filter((entry) => {
      const catMatch = selectedCategory === 'Alle' || entry.category === selectedCategory;
      const textMatch = !q || entry.name.toLowerCase().includes(q) || entry.category.toLowerCase().includes(q);
      return catMatch && textMatch;
    });

    return list.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'chaos') cmp = a.chaosValue - b.chaosValue;
      else if (sortBy === 'change') cmp = a.change7d - b.change7d;
      else cmp = a.name.localeCompare(b.name);
      return sortAsc ? cmp : -cmp;
    });
  }, [allEntries, selectedCategory, search, sortBy, sortAsc]);

  const toggleSort = (key: PriceSort) => {
    if (sortBy === key) {
      setSortAsc((v) => !v);
    } else {
      setSortBy(key);
      setSortAsc(key === 'name');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[#22252F]">
        <div>
          <h1 className="text-xl font-semibold text-[#F2EDE2]">poe.ninja Marktpreise</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#9499A8] tabular-nums">
            <span>Aktive Liga: <strong className="text-[#F2EDE2]">{priceSnapshot.league}</strong></span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">1 Divine = {formatChaosFull(priceSnapshot.divineToChaos)}</span>
            <span aria-hidden="true">·</span>
            <span>{allEntries.length} zwischengespeicherte Items</span>
            <span aria-hidden="true">·</span>
            <span>Nächstes Auto-Update in {nextRefreshLabel}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefreshPrices}
          disabled={isRefreshingPrices}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#1D212B] border border-[#343A4B] text-[#F2EDE2] hover:border-[#C89B3C] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingPrices ? 'animate-spin' : ''}`} />
          <span>{isRefreshingPrices ? 'Aktualisiere...' : 'Preise jetzt aktualisieren'}</span>
        </button>
      </div>

      {priceSnapshot.offlineFallback && (
        <div className="flex items-center gap-2.5 px-4 py-3 rounded-lg bg-[#231D11] border border-[#7A5D24] text-xs text-[#F2D594]">
          <WifiOff className="w-4 h-4 shrink-0 text-[#EAB308]" />
          <span>
            {priceSnapshot.errorMessage ||
              'Offline-Cache aktiv: Internet oder poe.ninja aktuell nicht erreichbar. Alle Preise bleiben aus dem lokalen Speicher erhalten.'}
          </span>
        </div>
      )}

      {/* Search & Category Filter Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0 min-w-0" role="group" aria-label="Kategorien">
          {categories.map((cat) => {
            const active = cat === selectedCategory;
            const displayLabel = cat.replace(/([a-z])([A-Z])/g, '$1 $2');
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#C89B3C]/15 text-[#F5DFA8] border border-[#C89B3C]/60'
                    : 'bg-[#13151C] text-[#8E94A6] border border-transparent hover:text-[#E8E6E1]'
                }`}
              >
                {displayLabel}
              </button>
            );
          })}
        </div>

        <div className="relative shrink-0">
          <Search className="w-3.5 h-3.5 text-[#7A8094] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Item oder Kategorie suchen..."
            aria-label="Marktpreise durchsuchen"
            className="pl-8 pr-3 py-1.5 text-xs rounded-md bg-[#13151C] border border-[#262A36] text-[#E8E6E1] placeholder:text-[#6E7487] w-full sm:w-56"
          />
        </div>
      </div>

      {/* Price Table */}
      <div className="rounded-lg bg-[#13151C] border border-[#222632] overflow-hidden">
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
                <th className="py-2.5 px-4">Kategorie</th>
                <th className="py-2.5 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('chaos')}
                    className="inline-flex items-center gap-1 hover:text-[#F2EDE2]"
                  >
                    <span>Preis (Chaos)</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 text-right">Divine</th>
                <th className="py-2.5 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('change')}
                    className="inline-flex items-center gap-1 hover:text-[#F2EDE2]"
                  >
                    <span>7T Trend</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D202A] text-xs">
              {filteredEntries.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 px-4 text-center text-[#8E94A6]">
                    Keine Treffer für diese Suche.
                  </td>
                </tr>
              ) : (
                filteredEntries.slice(0, 120).map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#181B24] transition-colors">
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2.5">
                        <PoeItemIcon
                          name={entry.name}
                          iconKind={entry.iconKind}
                          accentColor={entry.accentColor}
                          iconUrl={entry.iconUrl}
                          size={24}
                        />
                        <span className="font-medium text-[#ECE9E2]">{entry.name}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-[#9499A8]">{entry.category}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-[#E5C07B]">
                      {formatChaosFull(entry.chaosValue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#9499A8]">
                      {entry.divineValue >= 0.01 ? `${entry.divineValue.toFixed(2)} div` : '—'}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                        entry.change7d > 0
                          ? 'text-[#4CC983]'
                          : entry.change7d < 0
                            ? 'text-[#E06C75]'
                            : 'text-[#8E94A6]'
                      }`}
                    >
                      {entry.change7d > 0 ? `+${entry.change7d}%` : `${entry.change7d}%`}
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
