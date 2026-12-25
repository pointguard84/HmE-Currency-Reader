'use strict';

/**
 * Aggregates all recognized items across all Special Tabs, Sub-Tabs, and Normal/Quad Stash Tabs,
 * and filters all aggregated item stacks whose summed total value is >= 1 Divine Orb.
 */
function buildOverOneDivineSummary(tabsCache, divineToChaosRaw) {
  const divineToChaos =
    typeof divineToChaosRaw === 'number' && Number.isFinite(divineToChaosRaw) && divineToChaosRaw > 0
      ? divineToChaosRaw
      : 1;

  const agg = new Map();
  let grandTotalChaos = 0;
  let totalStackCount = 0;
  let scannedTabCount = 0;

  for (const tab of Object.values(tabsCache || {})) {
    if (!tab) continue;

    // Collect items from both subTabs (new multi-subtab structure) and legacy flat items array
    const subEntries =
      tab.subTabs && typeof tab.subTabs === 'object' && Object.keys(tab.subTabs).length > 0
        ? Object.entries(tab.subTabs).map(([subKey, subVal]) => ({
            label: subKey === 'Standard' ? tab.label : `${tab.label} · ${subKey}`,
            items: Array.isArray(subVal?.items) ? subVal.items : [],
          }))
        : [{ label: tab.label || tab.tabId, items: Array.isArray(tab.items) ? tab.items : [] }];

    let tabHasItems = false;
    for (const sub of subEntries) {
      if (sub.items.length > 0) tabHasItems = true;
      for (const item of sub.items) {
        const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
        const unitChaos = Number(item.unitChaosValue) || 0;
        if (unitChaos <= 0) continue;
        const tot = unitChaos * qty;
        grandTotalChaos += tot;
        totalStackCount += qty;

        const key = String(item.name || '').trim().toLowerCase();
        if (!key) continue;

        if (agg.has(key)) {
          const cur = agg.get(key);
          cur.quantity += qty;
          cur.totalChaos += tot;
          if (!cur.tabs.includes(sub.label)) cur.tabs.push(sub.label);
          if (!cur.iconUrl && item.iconUrl) cur.iconUrl = item.iconUrl;
        } else {
          agg.set(key, {
            name: item.name,
            quantity: qty,
            unitChaos,
            totalChaos: tot,
            iconUrl: item.iconUrl || null,
            tabs: [sub.label],
            category: item.category || 'Currency',
          });
        }
      }
    }
    if (tabHasItems) scannedTabCount++;
  }

  const allAggregated = Array.from(agg.values())
    .map((entry) => ({
      ...entry,
      unitDivine: Number((entry.unitChaos / divineToChaos).toFixed(4)),
      totalChaos: Number(entry.totalChaos.toFixed(2)),
      totalDivine: Number((entry.totalChaos / divineToChaos).toFixed(2)),
    }))
    .sort((a, b) => b.totalChaos - a.totalChaos);

  // User requirement: summarize ALL items whose summed value is >= 1 Divine Orb
  const overOneDivItems = allAggregated.filter((entry) => entry.totalChaos >= divineToChaos);
  const overOneDivTotalChaos = Number(
    overOneDivItems.reduce((sum, e) => sum + e.totalChaos, 0).toFixed(2)
  );

  return {
    divineToChaos,
    grandTotalChaos: Number(grandTotalChaos.toFixed(2)),
    grandTotalDivine: Number((grandTotalChaos / divineToChaos).toFixed(2)),
    overOneDivTotalChaos,
    overOneDivTotalDivine: Number((overOneDivTotalChaos / divineToChaos).toFixed(2)),
    overOneDivItems,
    totalUniqueItemCount: allAggregated.length,
    totalStackCount,
    scannedTabCount,
  };
}

module.exports = {
  buildOverOneDivineSummary,
};
