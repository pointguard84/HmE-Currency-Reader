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
      isOverOneDiv: entry.totalChaos >= divineToChaos,
    }))
    .sort((a, b) => b.totalChaos - a.totalChaos);

  // Summarize ALL items whose summed value is >= 1 Divine Orb AND always expose Top 15 best items
  const overOneDivItems = allAggregated.filter((entry) => entry.isOverOneDiv);
  const topItems = allAggregated.slice(0, 15);
  const displayItems = overOneDivItems.length >= 15 ? overOneDivItems : topItems;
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
    topItems,
    displayItems,
    totalUniqueItemCount: allAggregated.length,
    totalStackCount,
    scannedTabCount,
  };
}

const SINGLE_SUBTAB_IDS = new Set([
  'currency',
  'ritual',
  'abyss',
  'delirium',
  'essence',
  'expedition',
]);

/**
 * Prevents the same PoE2 stash tab from ever being stored twice under two different
 * tabId/subTabKey slots (e.g. Currency Tab previously misclassified into Normal Stash
 * or saved under two sub-tab labels), which would otherwise double item counts in Summary.
 *
 * Returns an array of pruned tabIds whose totals should be re-rolled-up.
 */
function pruneDuplicateTabSnapshots(tabsCache, targetTabId, targetSubTabKey, incomingItems) {
  if (!tabsCache || typeof tabsCache !== 'object') return [];
  const items = Array.isArray(incomingItems) ? incomingItems : [];
  const prunedTabIds = new Set();

  // 1) Single-subtab Special Tabs may only ever hold ONE canonical subTab snapshot
  if (SINGLE_SUBTAB_IDS.has(targetTabId) && tabsCache[targetTabId]?.subTabs) {
    for (const existingKey of Object.keys(tabsCache[targetTabId].subTabs)) {
      if (existingKey !== targetSubTabKey) {
        delete tabsCache[targetTabId].subTabs[existingKey];
        prunedTabIds.add(targetTabId);
      }
    }
  }

  // Build normalized (name -> totalQty) map for incoming scan
  const incomingMap = new Map();
  for (const it of items) {
    const key = String(it?.name || '').trim().toLowerCase();
    if (!key) continue;
    const qty = Math.max(1, Math.round(Number(it.quantity) || 1));
    incomingMap.set(key, (incomingMap.get(key) || 0) + qty);
  }
  if (incomingMap.size < 2) {
    return Array.from(prunedTabIds);
  }

  // 2) Cross-tab duplicate snapshot guard: remove any OTHER (tabId, subTabKey) whose
  //    item set and stack quantities match >= 75% of the incoming scan.
  for (const [otherTabId, otherTab] of Object.entries(tabsCache)) {
    if (!otherTab || !otherTab.subTabs || typeof otherTab.subTabs !== 'object') continue;
    for (const [otherSubKey, otherSub] of Object.entries(otherTab.subTabs)) {
      if (otherTabId === targetTabId && otherSubKey === targetSubTabKey) continue;
      const otherItems = Array.isArray(otherSub?.items) ? otherSub.items : [];
      if (otherItems.length < 2) continue;

      const otherMap = new Map();
      for (const it of otherItems) {
        const key = String(it?.name || '').trim().toLowerCase();
        if (!key) continue;
        const qty = Math.max(1, Math.round(Number(it.quantity) || 1));
        otherMap.set(key, (otherMap.get(key) || 0) + qty);
      }

      const minUnique = Math.min(incomingMap.size, otherMap.size);
      const maxUnique = Math.max(incomingMap.size, otherMap.size);
      // Require strong cardinality similarity unless one is a stash fallback
      const isStashFallback = otherTabId === 'stash' || targetTabId === 'stash' || otherTabId === targetTabId;
      if (minUnique < (isStashFallback ? 2 : 3)) continue;
      if (minUnique / maxUnique < 0.65) continue;

      let nameOverlap = 0;
      let qtyCloseMatch = 0;
      for (const [k, qty] of incomingMap.entries()) {
        if (otherMap.has(k)) {
          nameOverlap++;
          const oQty = otherMap.get(k);
          const tol = Math.max(1, Math.round(Math.max(qty, oQty) * 0.1));
          if (Math.abs(qty - oQty) <= tol) {
            qtyCloseMatch++;
          }
        }
      }

      const overlapRatio = nameOverlap / minUnique;
      const qtyRatio = nameOverlap > 0 ? qtyCloseMatch / nameOverlap : 0;
      if (overlapRatio >= 0.75 && qtyRatio >= 0.75) {
        delete otherTab.subTabs[otherSubKey];
        if (otherTab.activeSubTab === otherSubKey) {
          const remaining = Object.keys(otherTab.subTabs);
          otherTab.activeSubTab = remaining[0] || 'Standard';
        }
        prunedTabIds.add(otherTabId);
      }
    }
  }

  return Array.from(prunedTabIds);
}

function formatDivDe(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num) || num <= 0) return '0,00 div';
  if (num >= 100) return `${num.toFixed(1).replace('.', ',')} div`;
  return `${num.toFixed(2).replace('.', ',')} div`;
}

function formatSignedDivDe(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num) || Math.abs(num) < 0.005) return '±0,00 div';
  const sign = num > 0 ? '+' : '-';
  const abs = Math.abs(num);
  if (abs >= 100) return `${sign}${abs.toFixed(1).replace('.', ',')} div`;
  return `${sign}${abs.toFixed(2).replace('.', ',')} div`;
}

/**
 * Computes live farming session profit/loss delta & div/h rate from a saved baseline snapshot.
 * Pure function exported for both Electron main/renderer and unit tests.
 */
function computeSessionDelta(summary, baseline, nowMs = Date.now()) {
  if (!baseline || typeof baseline !== 'object' || !baseline.startedAt) {
    return {
      active: false,
      startedAt: null,
      elapsedMinutes: 0,
      baselineDivine: 0,
      currentDivine: Number(summary?.grandTotalDivine || 0),
      deltaDivine: 0,
      divinePerHour: null,
      formattedDelta: '±0,00 div',
      formattedRate: null,
    };
  }

  const startedMs = Date.parse(baseline.startedAt);
  const validStart = Number.isFinite(startedMs) ? startedMs : nowMs;
  const elapsedMs = Math.max(0, nowMs - validStart);
  const elapsedMinutes = Math.floor(elapsedMs / 60000);
  const baselineDivine = Number.isFinite(Number(baseline.baselineDivine))
    ? Number(baseline.baselineDivine)
    : 0;
  const currentDivine = Number.isFinite(Number(summary?.grandTotalDivine))
    ? Number(summary.grandTotalDivine)
    : 0;
  const deltaDivine = Number((currentDivine - baselineDivine).toFixed(2));

  // Only show div/h once at least 1 minute has elapsed to avoid wild initial spikes
  let divinePerHour = null;
  let formattedRate = null;
  if (elapsedMs >= 60_000) {
    const hours = elapsedMs / 3_600_000;
    divinePerHour = Number((deltaDivine / hours).toFixed(2));
    const sign = divinePerHour > 0.005 ? '+' : divinePerHour < -0.005 ? '-' : '';
    const absRate = Math.abs(divinePerHour);
    const rateStr = absRate >= 100 ? absRate.toFixed(0) : absRate.toFixed(1).replace('.', ',');
    formattedRate = `${sign}${rateStr} div/h`;
  }

  return {
    active: true,
    startedAt: baseline.startedAt,
    elapsedMinutes,
    baselineDivine: Number(baselineDivine.toFixed(2)),
    currentDivine: Number(currentDivine.toFixed(2)),
    deltaDivine,
    divinePerHour,
    formattedDelta: formatSignedDivDe(deltaDivine),
    formattedRate,
  };
}

/**
 * Formats a clean, Discord/chat-ready plain-text summary of the player's PoE2 Stash
 * (always denominated in Divine Orbs). Pure function for direct unit testing.
 */
function formatSummaryClipboardText(summary, league = 'PoE2', sessionDelta = null) {
  const s = summary || {};
  const leagueName = String(league || 'PoE2').trim() || 'PoE2';
  const items = Array.isArray(s.displayItems) && s.displayItems.length > 0
    ? s.displayItems
    : Array.isArray(s.topItems)
      ? s.topItems
      : [];

  const lines = [
    `ExileLens PoE2 Stash Summary (${leagueName})`,
    `Gesamtwert: ${formatDivDe(s.grandTotalDivine)} (${s.scannedTabCount || 0} Tabs · ${s.totalUniqueItemCount || 0} Items)`,
    `Items >= 1 div: ${formatDivDe(s.overOneDivTotalDivine)} (${(s.overOneDivItems || []).length} Positionen)`,
  ];

  if (sessionDelta && sessionDelta.active) {
    const ratePart = sessionDelta.formattedRate ? ` (${sessionDelta.formattedRate})` : '';
    lines.push(`Session: ${sessionDelta.formattedDelta}${ratePart}`);
  }

  if (items.length > 0) {
    lines.push('');
    lines.push(`Top ${Math.min(15, items.length)} Items:`);
    items.slice(0, 15).forEach((it, idx) => {
      const qty = Math.max(1, Math.round(Number(it.quantity) || 1));
      const tabs = Array.isArray(it.tabs) && it.tabs.length > 0 ? ` [${it.tabs.join(', ')}]` : '';
      lines.push(`${idx + 1}. ${it.name} (${qty}x) — ${formatDivDe(it.totalDivine)}${tabs}`);
    });
  } else {
    lines.push('');
    lines.push('Noch keine Stash-Tabs erfasst.');
  }

  return lines.join('\n');
}

/**
 * Searches all scanned tabs and sub-tabs for items matching `query` (case-insensitive substring,
 * multi-token AND match), sorted by descending total value.
 */
function searchItemsAcrossTabs(tabsCache, rawQuery, divineToChaosRaw = 1) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  const divRate =
    typeof divineToChaosRaw === 'number' && Number.isFinite(divineToChaosRaw) && divineToChaosRaw > 0
      ? divineToChaosRaw
      : 1;

  const matches = [];
  for (const tab of Object.values(tabsCache || {})) {
    if (!tab) continue;
    const subEntries =
      tab.subTabs && typeof tab.subTabs === 'object' && Object.keys(tab.subTabs).length > 0
        ? Object.entries(tab.subTabs).map(([subKey, subVal]) => ({
            tabId: tab.tabId,
            subTabKey: subKey,
            locationLabel: subKey === 'Standard' ? tab.label : `${tab.label} · ${subKey}`,
            items: Array.isArray(subVal?.items) ? subVal.items : [],
          }))
        : [
            {
              tabId: tab.tabId,
              subTabKey: 'Standard',
              locationLabel: tab.label || tab.tabId,
              items: Array.isArray(tab.items) ? tab.items : [],
            },
          ];

    for (const sub of subEntries) {
      for (const item of sub.items) {
        const nameLower = String(item?.name || '').toLowerCase();
        const catLower = String(item?.category || '').toLowerCase();
        const locLower = String(sub.locationLabel || '').toLowerCase();
        const hay = `${nameLower} ${catLower} ${locLower}`;
        if (!tokens.every((tok) => hay.includes(tok))) continue;
        const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
        const unitChaos = Number(item.unitChaosValue) || 0;
        const totalChaos = Number((item.totalChaosValue ?? unitChaos * qty) || 0);
        matches.push({
          name: item.name,
          quantity: qty,
          unitChaosValue: unitChaos,
          totalChaosValue: Number(totalChaos.toFixed(2)),
          unitDivineValue: Number((unitChaos / divRate).toFixed(4)),
          totalDivineValue: Number((totalChaos / divRate).toFixed(4)),
          iconUrl: item.iconUrl || null,
          tabId: sub.tabId,
          subTabKey: sub.subTabKey,
          locationLabel: sub.locationLabel,
        });
      }
    }
  }

  matches.sort((a, b) => b.totalChaosValue - a.totalChaosValue);
  return matches;
}

const summaryExports = {
  SINGLE_SUBTAB_IDS,
  buildOverOneDivineSummary,
  pruneDuplicateTabSnapshots,
  computeSessionDelta,
  formatSummaryClipboardText,
  searchItemsAcrossTabs,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = summaryExports;
}
if (typeof window !== 'undefined') {
  window.ExileLensSummary = summaryExports;
}


