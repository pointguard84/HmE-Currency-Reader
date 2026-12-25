import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmptySavedTabs,
  normalizeItemKey,
} from '../data/poe2Catalog';
import {
  parseLeaguesResponse,
  parsePoeNinjaExchangeOverview,
  sanitizeIconUrl,
  selectActiveChallengeLeague,
} from './poeNinjaParser';
import {
  clampRoiRect,
  clampSummaryPosition,
  computePortfolioSummary,
  formatChaosCompact,
  formatHotkeyLabel,
  matchesHotkey,
  parseStackQuantity,
  recalculateSavedTabs,
  reconcileRecognizedItems,
} from './valuation';
import type { PriceEntry, PriceSnapshot } from '../types/poe2';

function makeTestPriceSnapshot(): PriceSnapshot {
  const now = new Date().toISOString();
  const entries: PriceEntry[] = [
    {
      id: 'divine',
      name: 'Divine Orb',
      category: 'Currency',
      tabId: 'currency',
      chaosValue: 128,
      divineValue: 1,
      change7d: 2.1,
      iconUrl: 'https://assets.poe.ninja/poe2/items/stackablecurrency/currencymodvalues.webp',
      iconKind: 'orb-divine',
      accentColor: '#E5C07B',
      updatedAt: now,
    },
    {
      id: 'chaos',
      name: 'Chaos Orb',
      category: 'Currency',
      tabId: 'currency',
      chaosValue: 1,
      divineValue: 0.0078,
      change7d: 0,
      iconUrl: 'https://assets.poe.ninja/poe2/items/stackablecurrency/currencyrerollrare.webp',
      iconKind: 'orb-chaos',
      accentColor: '#C89B3C',
      updatedAt: now,
    },
    {
      id: 'ancient-jawbone',
      name: 'Ancient Jawbone',
      category: 'Abyss',
      tabId: 'abyss',
      chaosValue: 310,
      divineValue: 2.42,
      change7d: 5.0,
      iconUrl: 'https://assets.poe.ninja/poe2/items/abyss/ancientjawbone.webp',
      iconKind: 'abyss-bone',
      accentColor: '#57C98A',
      updatedAt: now,
    },
  ];
  const prices: Record<string, PriceEntry> = {};
  for (const e of entries) {
    prices[normalizeItemKey(e.name)] = e;
  }
  return {
    league: 'Conquerors of Wraeclast',
    leagues: [{ id: 'Conquerors of Wraeclast', name: 'Conquerors of Wraeclast', isChallenge: true, isHardcore: false, isSsf: false }],
    divineToChaos: 128,
    exaltedToChaos: 0.5,
    prices,
    fetchedAt: now,
    source: 'live',
    offlineFallback: false,
  };
}

test('formatChaosCompact renders crisp compact Chaos labels for slot footers', () => {
  assert.equal(formatChaosCompact(0), '0c');
  assert.equal(formatChaosCompact(0.65), '0.7c');
  assert.equal(formatChaosCompact(4.5), '4.5c');
  assert.equal(formatChaosCompact(245), '245c');
  assert.equal(formatChaosCompact(1792), '1.8k c');
});

test('parseStackQuantity corrects OCR digit confusions and rejects invalid values', () => {
  assert.deepEqual(parseStackQuantity(42), { quantity: 42, wasCorrected: false });
  assert.deepEqual(parseStackQuantity('1O5'), { quantity: 105, wasCorrected: true });
  assert.deepEqual(parseStackQuantity('l2S'), { quantity: 125, wasCorrected: true });
  assert.deepEqual(parseStackQuantity(-4), { quantity: 1, wasCorrected: true });
  assert.deepEqual(parseStackQuantity(''), { quantity: 1, wasCorrected: true });
});

test('buildEmptySavedTabs starts with zero fake items across all 8 special tabs', () => {
  const tabs = buildEmptySavedTabs();
  assert.equal(Object.keys(tabs).length, 8);
  for (const tab of Object.values(tabs)) {
    assert.equal(tab.items.length, 0);
    assert.equal(tab.totalChaosValue, 0);
    assert.equal(tab.lastScannedAt, null);
  }
});

test('reconcileRecognizedItems attaches real assets.poe.ninja iconUrl, computes stack totals, and flags low confidence', () => {
  const snapshot = makeTestPriceSnapshot();
  const items = reconcileRecognizedItems(
    [
      { name: 'Divine Orb', quantity: 10, xPct: 5, yPct: 5, wPct: 12, hPct: 16, confidence: 0.99 },
      { name: 'Ancint Jawbone', quantity: '3', xPct: 20, yPct: 5, wPct: 12, hPct: 16, confidence: 0.97 },
      { name: 'Unknown Relic', quantity: 2, xPct: 40, yPct: 5, wPct: 12, hPct: 16, confidence: 0.85 },
    ],
    snapshot.prices,
    0.95
  );

  assert.equal(items[0].name, 'Divine Orb');
  assert.equal(items[0].quantity, 10);
  assert.equal(items[0].totalChaosValue, 1280);
  assert.equal(items[0].iconUrl, 'https://assets.poe.ninja/poe2/items/stackablecurrency/currencymodvalues.webp');
  assert.equal(items[0].verified, true);

  assert.equal(items[1].name, 'Ancient Jawbone');
  assert.equal(items[1].totalChaosValue, 930);

  assert.equal(items[2].needsReview, true);
  assert.equal(items[2].verified, false);
});

test('computePortfolioSummary aggregates scanned tabs and sorts descending', () => {
  const snapshot = makeTestPriceSnapshot();
  const tabs = buildEmptySavedTabs();
  const scannedCurrency = reconcileRecognizedItems(
    [
      { name: 'Divine Orb', quantity: 5, xPct: 10, yPct: 10, wPct: 10, hPct: 10, confidence: 0.99 },
      { name: 'Chaos Orb', quantity: 100, xPct: 25, yPct: 10, wPct: 10, hPct: 10, confidence: 0.99 },
    ],
    snapshot.prices
  );
  const scannedAbyss = reconcileRecognizedItems(
    [{ name: 'Ancient Jawbone', quantity: 3, xPct: 10, yPct: 10, wPct: 10, hPct: 10, confidence: 0.99 }],
    snapshot.prices
  );

  tabs.currency = {
    ...tabs.currency,
    items: scannedCurrency,
    totalChaosValue: 740,
    itemCount: 2,
    stackCount: 105,
    lastScannedAt: new Date().toISOString(),
  };
  tabs.abyss = {
    ...tabs.abyss,
    items: scannedAbyss,
    totalChaosValue: 930,
    itemCount: 1,
    stackCount: 3,
    lastScannedAt: new Date().toISOString(),
  };

  const summary = computePortfolioSummary(tabs, snapshot.divineToChaos, 20);
  assert.equal(summary.totalTabsSaved, 2);
  assert.equal(summary.totalChaosValue, 1670);
  assert.equal(summary.topItems[0].name, 'Ancient Jawbone');
  assert.equal(summary.topItems[1].name, 'Divine Orb');
  assert.equal(summary.topItems[2].name, 'Chaos Orb');
});

test('recalculateSavedTabs updates cached tab totals when live poe.ninja prices change', () => {
  const snapshot = makeTestPriceSnapshot();
  const tabs = buildEmptySavedTabs();
  tabs.currency.items = reconcileRecognizedItems(
    [{ name: 'Divine Orb', quantity: 10, xPct: 10, yPct: 10, wPct: 10, hPct: 10, confidence: 0.99 }],
    snapshot.prices
  );
  tabs.currency.totalChaosValue = 1280;

  const updatedSnapshot: PriceSnapshot = {
    ...snapshot,
    divineToChaos: 200,
    prices: {
      ...snapshot.prices,
      [normalizeItemKey('Divine Orb')]: {
        ...snapshot.prices[normalizeItemKey('Divine Orb')],
        chaosValue: 200,
      },
    },
  };

  const recalculated = recalculateSavedTabs(tabs, updatedSnapshot);
  assert.equal(recalculated.currency.totalChaosValue, 2000);
});

test('parseLeaguesResponse and selectActiveChallengeLeague pick active SC challenge league automatically', () => {
  const leagues = parseLeaguesResponse([
    { id: 'Standard', name: 'Standard' },
    { id: 'HC Conquerors of Wraeclast', name: 'HC Conquerors of Wraeclast' },
    { id: 'SSF Conquerors of Wraeclast', name: 'SSF Conquerors of Wraeclast' },
    { id: 'Conquerors of Wraeclast', name: 'Conquerors of Wraeclast' },
  ]);
  assert.equal(leagues.length, 4);
  assert.equal(selectActiveChallengeLeague(leagues), 'Conquerors of Wraeclast');
});

test('parsePoeNinjaExchangeOverview preserves assets.poe.ninja icon URLs and blocks unsafe schemes', () => {
  const parsed = parsePoeNinjaExchangeOverview(
    {
      core: {
        primary: 'divine',
        rates: { chaos: 150, exalted: 250 },
        items: [
          {
            id: 'divine',
            name: 'Divine Orb',
            image: 'https://assets.poe.ninja/poe2/items/stackablecurrency/currencymodvalues.webp',
          },
        ],
      },
      items: [
        {
          id: 'chaos',
          name: 'Chaos Orb',
          image: 'https://assets.poe.ninja/poe2/items/stackablecurrency/currencyrerollrare.webp',
        },
        { id: 'ancient-jawbone', name: 'Ancient Jawbone', image: 'javascript:alert(1)' },
      ],
      lines: [
        { id: 'divine', primaryValue: 1, sparkline: { totalChange: 3.4 } },
        { id: 'chaos', primaryValue: 1 / 150, sparkline: { totalChange: 0 } },
        { id: 'ancient-jawbone', primaryValue: 2.5, sparkline: { totalChange: 12.1 } },
      ],
    },
    'Abyss'
  );

  assert.equal(parsed.divineToChaos, 150);
  const divine = parsed.entries.find((e) => e.name === 'Divine Orb');
  assert.equal(
    divine?.iconUrl,
    'https://assets.poe.ninja/poe2/items/stackablecurrency/currencymodvalues.webp'
  );
  const jawbone = parsed.entries.find((e) => e.name === 'Ancient Jawbone');
  assert.equal(jawbone?.chaosValue, 375);
  assert.equal(jawbone?.iconUrl, undefined, 'javascript: URLs must be stripped');

  assert.equal(
    sanitizeIconUrl('https://assets.poe.ninja/poe2/items/stackablecurrency/currencymodvalues.webp'),
    'https://assets.poe.ninja/poe2/items/stackablecurrency/currencymodvalues.webp'
  );
  assert.equal(sanitizeIconUrl('https://evil.example/a.png'), undefined);
});

test('hotkey matching respects modifiers and ignores active input elements', () => {
  const hotkey = {
    key: 's',
    code: 'KeyS',
    altKey: true,
    ctrlKey: false,
    shiftKey: false,
    metaKey: false,
  };

  assert.equal(formatHotkeyLabel(hotkey), 'Alt + S');
  assert.equal(
    matchesHotkey(
      { key: 's', code: 'KeyS', altKey: true, ctrlKey: false, shiftKey: false, metaKey: false },
      hotkey
    ),
    true
  );
  assert.equal(
    matchesHotkey(
      {
        key: 's',
        code: 'KeyS',
        altKey: true,
        ctrlKey: false,
        shiftKey: false,
        metaKey: false,
        targetTagName: 'INPUT',
      },
      hotkey
    ),
    false
  );
});

test('clampSummaryPosition and clampRoiRect keep coordinates within valid bounds', () => {
  assert.deepEqual(clampSummaryPosition({ x: 2000, y: -50 }, 420, 520, 1440, 900), {
    x: 1008,
    y: 12,
  });
  assert.deepEqual(clampRoiRect({ x: 95, y: 95, width: 40, height: 40 }), {
    x: 60,
    y: 60,
    width: 40,
    height: 40,
  });
});
