'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');

const poeNinja = require('../src/poeNinja.cjs');
const visionCore = require('../src/visionCore.cjs');
const summary = require('../src/summary.cjs');
const updater = require('../src/updater.cjs');

// Helper: paint a synthetic RGBA PoE2 stash canvas
function createCanvasBuffer(width, height, bg = [18, 18, 20, 255]) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = bg[0];
    rgba[i * 4 + 1] = bg[1];
    rgba[i * 4 + 2] = bg[2];
    rgba[i * 4 + 3] = bg[3];
  }
  return rgba;
}

function paintSlot(rgba, width, height, x, y, w, h, slotBg = [14, 18, 44], artColor = [195, 160, 90]) {
  for (let py = y; py < y + h && py < height; py++) {
    for (let px = x; px < x + w && px < width; px++) {
      if (px < 0 || py < 0) continue;
      const k = (py * width + px) * 4;
      rgba[k] = slotBg[0];
      rgba[k + 1] = slotBg[1];
      rgba[k + 2] = slotBg[2];
      rgba[k + 3] = 255;
    }
  }
  // Draw bright central icon art
  const ix0 = x + Math.floor(w * 0.28);
  const ix1 = x + Math.ceil(w * 0.72);
  const iy0 = y + Math.floor(h * 0.28);
  const iy1 = y + Math.ceil(h * 0.72);
  for (let py = iy0; py < iy1 && py < height; py++) {
    for (let px = ix0; px < ix1 && px < width; px++) {
      const k = (py * width + px) * 4;
      rgba[k] = artColor[0];
      rgba[k + 1] = artColor[1];
      rgba[k + 2] = artColor[2];
      rgba[k + 3] = 255;
    }
  }
}

function paintRomanStrokes(rgba, width, height, box, count) {
  const startX = box.x + Math.floor(box.w * 0.64);
  const startY = box.y + Math.floor(box.h * 0.68);
  const strokeH = Math.max(5, Math.floor(box.h * 0.22));
  for (let s = 0; s < count; s++) {
    const sx = startX + s * 4;
    for (let dy = 0; dy < strokeH; dy++) {
      const py = startY + dy;
      if (sx < width && py < height) {
        const k = (py * width + sx) * 4;
        rgba[k] = 240;
        rgba[k + 1] = 240;
        rgba[k + 2] = 240;
        rgba[k + 3] = 255;
      }
    }
  }
}

// Minimal valid ZIP writer for updater round-trip testing (supports STORE & DEFLATE)
function makeTestZip(files) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const rawBuf = Buffer.from(file.content, 'utf8');
    const method = file.deflate ? 8 : 0;
    const dataBuf = file.deflate ? zlib.deflateRawSync(rawBuf) : rawBuf;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(dataBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    localParts.push(lh, nameBuf, dataBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(dataBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt32LE(offset, 42);

    cdParts.push(cd, nameBuf);
    offset += lh.length + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

// =========================================================================
// 1. poeNinja.cjs tests
// =========================================================================
test('poeNinja: selects active softcore challenge league over Standard/HC/SSF', () => {
  const leagues = [
    { id: 'Standard', name: 'Standard' },
    { id: 'Hardcore Conquerors', name: 'Hardcore Conquerors' },
    { id: 'SSF Conquerors', name: 'SSF Conquerors' },
    { id: 'Conquerors of Wraeclast', name: 'Conquerors of Wraeclast' },
  ];
  assert.equal(poeNinja.selectActiveLeague(leagues), 'Conquerors of Wraeclast');
});

test('poeNinja: maps all 11 special tabs, sub-tabs, and future-league items accurately', () => {
  assert.deepEqual(poeNinja.mapCategoryToTabId('Currency'), { tabId: 'currency', subTab: 'Standard' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Fragments'), { tabId: 'fragments', subTab: 'Fragments' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Runes', 'Iron Rune'), { tabId: 'augments', subTab: 'Runes' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Runes', 'Greater Rune of Warding'), {
    tabId: 'augments',
    subTab: 'Warding & Special Runes',
  });
  assert.deepEqual(poeNinja.mapCategoryToTabId('SoulCores'), { tabId: 'augments', subTab: 'Soul Cores' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Idols'), { tabId: 'augments', subTab: 'Idols' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('UncutGems'), { tabId: 'gems', subTab: 'Uncut Gems' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('LineageSupportGems'), { tabId: 'gems', subTab: 'Lineage Gems' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Breach'), { tabId: 'breach', subTab: 'Catalysts & Splinters' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Ritual'), { tabId: 'ritual', subTab: 'Omens & Audience' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Abyss'), { tabId: 'abyss', subTab: 'Bones & Currencies' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Delirium'), { tabId: 'delirium', subTab: 'Emotions & Simulacrum' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Essences'), { tabId: 'essence', subTab: 'Essences' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Expedition'), { tabId: 'expedition', subTab: 'Verisium & Logbooks' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Fragments', "Medved's Saga"), {
    tabId: 'expedition',
    subTab: 'Verisium & Logbooks',
  });
  assert.deepEqual(poeNinja.mapCategoryToTabId('UniqueFlasks'), { tabId: 'flask', subTab: 'Unique Flasks' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('UniqueCharms'), { tabId: 'flask', subTab: 'Charms' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('UniqueJewels'), { tabId: 'stash', subTab: 'Unique Jewels' });
  // Dynamic future league fallback heuristic
  assert.deepEqual(poeNinja.mapCategoryToTabId('MirageLeague', 'Mirage Catalyst'), {
    tabId: 'breach',
    subTab: 'Catalysts & Splinters',
  });
});

test('poeNinja: parses exchange overview and UniqueFlasks/UniqueCharms stash overview with icon allowlist', () => {
  const exch = poeNinja.parseOverview(
    {
      core: { primary: 'divine', rates: { chaos: 150 }, items: [] },
      items: [
        { id: 'divine', name: 'Divine Orb', image: '/poe2/items/currency/divine.webp' },
        { id: 'chaos', name: 'Chaos Orb', image: '/poe2/items/currency/chaos.webp' },
      ],
      lines: [
        { id: 'divine', primaryValue: 1, sparkline: { totalChange: 2.5 } },
        { id: 'chaos', primaryValue: 1 / 150, sparkline: { totalChange: 0 } },
      ],
    },
    'Currency',
    1
  );
  assert.equal(exch.divineToChaos, 150);
  assert.equal(exch.entries[0].chaosValue, 150);
  assert.equal(exch.entries[0].iconUrl, 'https://assets.poe.ninja/poe2/items/currency/divine.webp');

  const flasks = poeNinja.parseStashItemOverview(
    {
      core: { primary: 'divine', rates: { chaos: 150 } },
      lines: [
        {
          name: 'Olroth\'s Resolve',
          primaryValue: 4.5,
          icon: 'https://web.poecdn.com/gen/image/flask-test.png',
          detailsId: 'olroths-resolve',
        },
        {
          name: 'Blocked Evil Flask',
          primaryValue: 1,
          icon: 'https://evil.example.com/x.png',
          detailsId: 'evil',
        },
      ],
    },
    { type: 'UniqueFlasks', tabId: 'flask', subTab: 'Unique Flasks', aspect: 'tall' },
    150
  );
  assert.equal(flasks.entries.length, 2);
  assert.equal(flasks.entries[0].chaosValue, 675);
  assert.equal(flasks.entries[0].aspect, 'tall');
  assert.equal(flasks.entries[0].iconUrl, 'https://web.poecdn.com/gen/image/flask-test.png');
  assert.equal(flasks.entries[1].iconUrl, undefined);
});

// =========================================================================
// 2. visionCore.cjs tests (Special, Normal 12x12, Quad 24x24, Tall 1x2 Flask)
// =========================================================================
test('visionCore: detects standard slots, ignores 2x3 crafting gear slot, and reads Roman II/III strokes', () => {
  const w = 700;
  const h = 700;
  const rgba = createCanvasBuffer(w, h);

  // 4 standard 54x54 currency slots
  paintSlot(rgba, w, h, 30, 30, 54, 54);
  paintSlot(rgba, w, h, 100, 30, 54, 54);
  paintSlot(rgba, w, h, 170, 30, 54, 54);
  paintSlot(rgba, w, h, 240, 30, 54, 54);
  // Roman II on slot 2, Roman III on slot 3
  paintRomanStrokes(rgba, w, h, { x: 100, y: 30, w: 54, h: 54 }, 2);
  paintRomanStrokes(rgba, w, h, { x: 170, y: 30, w: 54, h: 54 }, 3);

  // Giant central 2x3 equipment crafting slot (112x190) -> must be ignored!
  paintSlot(rgba, w, h, 290, 220, 112, 190);

  const det = visionCore.detectOccupiedSlotsFromRgba(rgba, w, h);
  assert.equal(det.isQuadTab, false);
  assert.equal(det.slots.length, 4);

  assert.equal(visionCore.detectBottomRightRomanStrokes(rgba, w, h, det.slots[0]), 0);
  assert.equal(visionCore.detectBottomRightRomanStrokes(rgba, w, h, det.slots[1]), 2);
  assert.equal(visionCore.detectBottomRightRomanStrokes(rgba, w, h, det.slots[2]), 3);

  const tierEntries = [
    { name: 'Exalted Orb' },
    { name: 'Greater Exalted Orb' },
    { name: 'Perfect Exalted Orb' },
  ];
  assert.equal(visionCore.resolveTieredItemEntry(tierEntries, 0).name, 'Exalted Orb');
  assert.equal(visionCore.resolveTieredItemEntry(tierEntries, 2).name, 'Greater Exalted Orb');
  assert.equal(visionCore.resolveTieredItemEntry(tierEntries, 3).name, 'Perfect Exalted Orb');
});

test('visionCore: detects small 24x24 Quad Tab icons and classifies as stash / Quad 24×24', () => {
  const w = 648; // 24 cells * 27px
  const h = 648;
  const rgba = createCanvasBuffer(w, h);

  // Paint 12 small Quad Tab cells (24x24px with 3px grid gap)
  for (let c = 0; c < 6; c++) {
    paintSlot(rgba, w, h, 10 + c * 27, 10, 24, 24);
    paintSlot(rgba, w, h, 10 + c * 27, 37, 24, 24);
  }

  const det = visionCore.detectOccupiedSlotsFromRgba(rgba, w, h);
  assert.equal(det.isQuadTab, true);
  assert.equal(det.isGridStash, true);
  assert.equal(det.slots.length, 12);
  assert.ok(det.slots.every((s) => s.isSmallQuad === true));

  const classified = visionCore.classifyDetectedTab(
    det.slots.map(() => ({ tabId: 'currency', subTab: 'Standard', shape: 'square' })),
    det,
    'currency'
  );
  assert.deepEqual(classified, { tabId: 'stash', subTabKey: 'Quad 24×24' });
});

test('visionCore: detects tightly-packed 1px-border merged 24x24 Quad Tab block via valley pitch', () => {
  const w = 648;
  const h = 648;
  const rgba = createCanvasBuffer(w, h);

  // Paint 12 Quad Tab cells with only 1px dark border (dilates into one merged 6x2 block)
  for (let c = 0; c < 6; c++) {
    paintSlot(rgba, w, h, 20 + c * 26, 20, 25, 25);
    paintSlot(rgba, w, h, 20 + c * 26, 46, 25, 25);
  }

  const det = visionCore.detectOccupiedSlotsFromRgba(rgba, w, h);
  assert.equal(det.isQuadTab, true);
  assert.equal(det.slots.length, 12);
});

test('visionCore: detects tall 1x2 Unique Flask slots and ignores bronze stone filigree background', () => {
  const w = 700;
  const h = 700;
  const rgba = createCanvasBuffer(w, h, [36, 22, 14, 255]); // Warm bronze PoE2 stone filigree background

  // 3 tall 1x2 flask slots (52x104) + 2 square charm slots (52x52) with authentic PoE2 indigo-navy interiors
  paintSlot(rgba, w, h, 40, 40, 52, 104, [14, 18, 44], [220, 175, 95]);
  paintSlot(rgba, w, h, 110, 40, 52, 104, [14, 18, 44], [210, 120, 90]);
  paintSlot(rgba, w, h, 180, 40, 52, 104, [14, 18, 44], [120, 210, 230]);
  paintSlot(rgba, w, h, 40, 200, 52, 52, [14, 18, 44], [180, 190, 220]);
  paintSlot(rgba, w, h, 110, 200, 52, 52, [14, 18, 44], [180, 190, 220]);

  const det = visionCore.detectOccupiedSlotsFromRgba(rgba, w, h);
  const tallSlots = det.slots.filter((s) => s.shape === 'tall');
  const squareSlots = det.slots.filter((s) => s.shape === 'square');
  assert.equal(tallSlots.length, 3);
  assert.equal(squareSlots.length, 2);

  const classified = visionCore.classifyDetectedTab(
    det.slots.map((s) => ({
      tabId: 'flask',
      subTab: s.shape === 'tall' ? 'Unique Flasks' : 'Charms',
      shape: s.shape,
    })),
    det,
    'currency'
  );
  assert.deepEqual(classified, { tabId: 'flask', subTabKey: 'Unique Flasks' });
});

test('visionCore: classifies mixed-category Normal 12x12 grid as stash / Normal 12×12', () => {
  const matched = [
    { tabId: 'currency', subTab: 'Standard', shape: 'square' },
    { tabId: 'currency', subTab: 'Standard', shape: 'square' },
    { tabId: 'fragments', subTab: 'Fragments', shape: 'square' },
    { tabId: 'essence', subTab: 'Essences', shape: 'square' },
    { tabId: 'delirium', subTab: 'Emotions & Simulacrum', shape: 'square' },
    { tabId: 'breach', subTab: 'Catalysts & Splinters', shape: 'square' },
  ];
  const classified = visionCore.classifyDetectedTab(
    matched,
    { isQuadTab: false, isGridStash: true },
    'currency'
  );
  assert.deepEqual(classified, { tabId: 'stash', subTabKey: 'Normal 12×12' });
});

// =========================================================================
// 3. summary.cjs tests (>= 1 Divine aggregation across tabs & sub-tabs)
// =========================================================================
test('summary: aggregates across special tabs, sub-tabs & quad stash and filters strictly >= 1 Divine', () => {
  const tabsCache = {
    currency: {
      tabId: 'currency',
      label: 'Currency Tab',
      subTabs: {
        Standard: {
          items: [
            { name: 'Divine Orb', quantity: 3, unitChaosValue: 150, iconUrl: 'https://assets.poe.ninja/poe2/items/div.webp' },
            { name: 'Chaos Orb', quantity: 90, unitChaosValue: 1, iconUrl: 'https://assets.poe.ninja/poe2/items/chaos.webp' },
            { name: 'Orb of Alchemy', quantity: 20, unitChaosValue: 0.5 },
          ],
        },
      },
    },
    stash: {
      tabId: 'stash',
      label: 'Normal / Quad Stash',
      subTabs: {
        'Quad 24×24': {
          items: [
            // Another 70 Chaos in Quad Tab -> 90 + 70 = 160c >= 150c (1.07 div) -> MUST appear in >= 1 div summary!
            { name: 'Chaos Orb', quantity: 70, unitChaosValue: 1 },
          ],
        },
      },
    },
    flask: {
      tabId: 'flask',
      label: 'Flask & Charm Tab',
      subTabs: {
        'Unique Flasks': {
          items: [
            { name: 'Olroth\'s Resolve', quantity: 1, unitChaosValue: 600, iconUrl: 'https://web.poecdn.com/gen/image/olroth.png' },
          ],
        },
      },
    },
  };

  const result = summary.buildOverOneDivineSummary(tabsCache, 150);
  assert.equal(result.scannedTabCount, 3);
  assert.equal(result.overOneDivItems.length, 3); // Olroth (600c), Divine Orb (450c), Chaos Orb (160c)
  assert.equal(result.overOneDivItems[0].name, 'Olroth\'s Resolve');
  assert.equal(result.overOneDivItems[0].totalDivine, 4);
  assert.equal(result.overOneDivItems[1].name, 'Divine Orb');
  assert.equal(result.overOneDivItems[1].totalChaos, 450);
  assert.equal(result.overOneDivItems[2].name, 'Chaos Orb');
  assert.equal(result.overOneDivItems[2].quantity, 160);
  assert.deepEqual(result.overOneDivItems[2].tabs, [
    'Currency Tab',
    'Normal / Quad Stash · Quad 24×24',
  ]);
  // Orb of Alchemy (10c < 150c) excluded from >= 1 div list, but still counted in grandTotalChaos!
  assert.equal(result.overOneDivTotalChaos, 1210);
  assert.equal(result.grandTotalChaos, 1220);
});

// =========================================================================
// 4. updater.cjs tests (Git validation, SSRF allowlist, Zip-Slip, ZIP parsing)
// =========================================================================
test('updater: validates GitHub repo/branch and blocks command/argument injection', () => {
  assert.deepEqual(updater.validateGitConfig('https://github.com/my-user/exilelens.git', 'main'), {
    ok: true,
    repo: 'my-user/exilelens',
    branch: 'main',
  });
  assert.equal(updater.validateGitConfig('user/repo; rm -rf /', 'main').ok, false);
  assert.equal(updater.validateGitConfig('user/../other', 'main').ok, false);
  assert.equal(updater.validateGitConfig('user/repo', '--upload-pack=evil').ok, false);
});

test('updater: enforces strict HTTPS GitHub host allowlist and Zip-Slip path confinement', () => {
  assert.ok(updater.assertAllowedHttpsUrl('https://api.github.com/repos/u/r/commits/main'));
  assert.ok(updater.assertAllowedHttpsUrl('https://codeload.github.com/u/r/zip/refs/heads/main'));
  assert.throws(() => updater.assertAllowedHttpsUrl('http://api.github.com/repos/u/r'));
  assert.throws(() => updater.assertAllowedHttpsUrl('https://evil.example.com/payload.zip'));

  assert.equal(updater.resolveUpdatableRelativePath('repo-main/desktop/src/main.cjs'), 'src/main.cjs');
  assert.equal(updater.resolveUpdatableRelativePath('repo-main/src/control.html'), 'src/control.html');
  assert.equal(updater.resolveUpdatableRelativePath('repo-main/../../etc/passwd'), null);
  assert.equal(updater.resolveUpdatableRelativePath('repo-main/desktop/evil.exe'), null);
});

test('updater: parses STORE and DEFLATE ZIP archives cleanly', () => {
  const zipBuf = makeTestZip([
    { name: 'repo-main/desktop/src/summary.cjs', content: 'module.exports = { ok: 1 };', deflate: false },
    { name: 'repo-main/desktop/README.md', content: '# ExileLens Updated v2.1\n'.repeat(20), deflate: true },
  ]);

  const entries = updater.parseZipEntries(zipBuf);
  assert.equal(entries.length, 2);
  assert.equal(updater.resolveUpdatableRelativePath(entries[0].name), 'src/summary.cjs');
  assert.equal(entries[0].content.toString('utf8'), 'module.exports = { ok: 1 };');
  assert.equal(updater.resolveUpdatableRelativePath(entries[1].name), 'README.md');
  assert.ok(entries[1].content.toString('utf8').startsWith('# ExileLens Updated v2.1'));
});

test('updater: compares semver tags and validates Windows PE MZ headers for portable EXE updates', () => {
  assert.ok(updater.compareVersions('2.1.0', 'v2.2.0') > 0);
  assert.ok(updater.compareVersions('2.1.0', '2.1.1') > 0);
  assert.equal(updater.compareVersions('2.1.0', 'v2.1.0'), 0);
  assert.ok(updater.compareVersions('2.2.0', '2.1.9') < 0);

  const validPe = Buffer.alloc(2048);
  validPe[0] = 0x4d; // M
  validPe[1] = 0x5a; // Z
  assert.equal(updater.isValidWindowsPeBuffer(validPe, 1024), true);
  assert.equal(updater.isValidWindowsPeBuffer(Buffer.from('not-an-exe'), 4), false);
  assert.equal(updater.isValidWindowsPeBuffer(validPe, 1024 * 1024), false); // too small

  assert.ok(
    updater.assertAllowedHttpsUrl(
      'https://release-assets.githubusercontent.com/github-production-release-asset/12345/ExileLens-PoE2-Portable.exe'
    )
  );
});

test('summary: computes exact unitDivine alongside totalDivine for Divine-only UI', () => {
  const result = summary.buildOverOneDivineSummary(
    {
      currency: {
        tabId: 'currency',
        label: 'Currency Tab',
        subTabs: {
          Standard: {
            items: [{ name: 'Exalted Orb', quantity: 20, unitChaosValue: 15 }],
          },
        },
      },
    },
    150
  );
  assert.equal(result.overOneDivItems.length, 1);
  assert.equal(result.overOneDivItems[0].unitDivine, 0.1);
  assert.equal(result.overOneDivItems[0].totalDivine, 2);
});

// =========================================================================
// 5. v2.2.0 Upgrades: Row Baseline Alignment, 1 Hz Stash-Open Detection,
//    Pass-2 Special Tabs, Real PoE2 Screenshot & Private-Repo Updater
// =========================================================================
test('visionCore: alignSlotRowBaselines snaps all items in a row onto ONE exact horizontal bottomY line', () => {
  const slots = [
    { x: 20, y: 30, w: 68, h: 66, shape: 'square' },  // bottom 96
    { x: 100, y: 32, w: 68, h: 68, shape: 'square' }, // bottom 100
    { x: 180, y: 29, w: 68, h: 71, shape: 'square' }, // bottom 100
    { x: 260, y: 31, w: 68, h: 72, shape: 'square' }, // bottom 103
    // Second row
    { x: 20, y: 120, w: 68, h: 67, shape: 'square' },  // bottom 187
    { x: 100, y: 122, w: 68, h: 69, shape: 'square' }, // bottom 191
    { x: 180, y: 121, w: 68, h: 70, shape: 'square' }, // bottom 191
  ];
  visionCore.alignSlotRowBaselines(slots, 68);
  // All 4 slots in row 0 share the exact same bottomY!
  assert.equal(slots[0].bottomY, slots[1].bottomY);
  assert.equal(slots[1].bottomY, slots[2].bottomY);
  assert.equal(slots[2].bottomY, slots[3].bottomY);
  assert.equal(slots[0].bottomY, 100);
  // All 3 slots in row 1 share the exact same bottomY!
  assert.equal(slots[4].bottomY, slots[5].bottomY);
  assert.equal(slots[5].bottomY, slots[6].bottomY);
  assert.equal(slots[4].bottomY, 191);
});

test('visionCore: rejects cool stone wallpaper & blue ghost silhouettes, detects authentic indigo slots & 2x2 Fragment slots', () => {
  const w = 700;
  const h = 700;
  // Cool slate-blue PoE2 Augments/Expedition stone wallpaper (must NOT trigger occupied slots!)
  const rgba = createCanvasBuffer(w, h, [32, 42, 48, 255]);

  // Empty Augments slot with dim blue ghost rune in center (dark black corners, no indigo perimeter -> MUST be ignored!)
  paintSlot(rgba, w, h, 40, 200, 68, 68, [10, 12, 16], [18, 26, 56]);

  // 3 authentic indigo-backed 1x1 Special Tab slots (68x68)
  paintSlot(rgba, w, h, 40, 40, 68, 68, [14, 18, 46], [95, 225, 130]);
  paintSlot(rgba, w, h, 130, 40, 68, 68, [14, 18, 46], [195, 90, 235]);
  paintSlot(rgba, w, h, 220, 40, 68, 68, [14, 18, 46], [235, 95, 95]);

  // 1 isolated large 2x2 Fragment slot (142x142, no internal grid seam -> MUST stay intact as isLarge2x2!)
  paintSlot(rgba, w, h, 350, 200, 142, 142, [14, 18, 46], [210, 165, 110]);

  const det = visionCore.detectOccupiedSlotsFromRgba(rgba, w, h);
  assert.equal(det.isQuadTab, false);
  assert.equal(det.slots.length, 4);
  const largeSlots = det.slots.filter((s) => s.isLarge2x2 === true);
  assert.equal(largeSlots.length, 1);
  assert.ok(largeSlots[0].w >= 130 && largeSlots[0].h >= 130);
  // First 3 slots share exact row baseline
  assert.equal(det.slots[0].bottomY, det.slots[1].bottomY);
  assert.equal(det.slots[1].bottomY, det.slots[2].bottomY);
});

test('visionCore: detects empty Normal/Quad Stash grid as open while rejecting pure black screen', () => {
  const tw = 320;
  const th = 180;
  const roiNorm = { x: 0.02, y: 0.1, w: 0.35, h: 0.78 };

  // Empty PoE2 Normal/Quad Stash: dark slot interior (12,13,15) with thin 1px dark-bronze grid lines (24,25,28)
  const emptyGrid = createCanvasBuffer(tw, th, [12, 13, 15, 255]);
  for (let y = 18; y < 158; y++) {
    for (let x = 6; x < 118; x++) {
      if ((x - 6) % 9 === 0 || (y - 18) % 9 === 0) {
        const k = (y * tw + x) * 4;
        emptyGrid[k] = 24;
        emptyGrid[k + 1] = 25;
        emptyGrid[k + 2] = 28;
        emptyGrid[k + 3] = 255;
      }
    }
  }
  assert.equal(visionCore.detectStashOpenFromThumbnail(emptyGrid, tw, th, roiNorm, 'rgba').isOpen, true);

  // Pure pitch-black loading screen -> MUST be closed!
  const blackScreen = createCanvasBuffer(tw, th, [0, 0, 0, 255]);
  assert.equal(visionCore.detectStashOpenFromThumbnail(blackScreen, tw, th, roiNorm, 'rgba').isOpen, false);
});

test('visionCore: detects PoE2 stash open vs closed from 320x180 thumbnail (both RGBA and Windows BGRA)', () => {
  const tw = 320;
  const th = 180;
  const roiNorm = { x: 0.02, y: 0.1, w: 0.35, h: 0.78 };

  // 1) Open PoE2 Stash (dark stone + occupied navy slots) in RGBA
  const openRgba = createCanvasBuffer(tw, th, [26, 28, 34, 255]);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      paintSlot(openRgba, tw, th, 12 + col * 18, 26 + row * 20, 14, 14, [14, 20, 52], [200, 170, 95]);
    }
  }
  assert.equal(visionCore.detectStashOpenFromThumbnail(openRgba, tw, th, roiNorm, 'rgba').isOpen, true);

  // Convert same image to Windows BGRA byte order
  const openBgra = new Uint8ClampedArray(openRgba.length);
  for (let i = 0; i < openRgba.length; i += 4) {
    openBgra[i] = openRgba[i + 2];
    openBgra[i + 1] = openRgba[i + 1];
    openBgra[i + 2] = openRgba[i];
    openBgra[i + 3] = 255;
  }
  assert.equal(visionCore.detectStashOpenFromThumbnail(openBgra, tw, th, roiNorm, 'bgra').isOpen, true);

  // 2) Bright desktop / bright gameplay -> MUST be closed!
  const brightDesktop = createCanvasBuffer(tw, th, [235, 238, 244, 255]);
  assert.equal(visionCore.detectStashOpenFromThumbnail(brightDesktop, tw, th, roiNorm, 'bgra').isOpen, false);

  // 3) Pure pitch-black loading screen -> MUST be closed!
  const blackScreen = createCanvasBuffer(tw, th, [0, 0, 0, 255]);
  assert.equal(visionCore.detectStashOpenFromThumbnail(blackScreen, tw, th, roiNorm, 'bgra').isOpen, false);
});

test('poeNinja: maps UniqueTablets to fragments/Tablets and hashes price changes deterministically', () => {
  assert.deepEqual(poeNinja.mapCategoryToTabId('UniqueTablets'), { tabId: 'fragments', subTab: 'Tablets' });
  const snapA = {
    league: 'Conquerors of Wraeclast',
    divineToChaos: 150,
    prices: {
      'divine orb': { chaosValue: 150, divineValue: 1 },
      'exalted orb': { chaosValue: 5, divineValue: 0.0333 },
    },
  };
  const snapSame = JSON.parse(JSON.stringify(snapA));
  const snapChanged = JSON.parse(JSON.stringify(snapA));
  snapChanged.prices['exalted orb'].chaosValue = 6;

  assert.equal(poeNinja.computePriceSnapshotHash(snapA), poeNinja.computePriceSnapshotHash(snapSame));
  assert.notEqual(poeNinja.computePriceSnapshotHash(snapA), poeNinja.computePriceSnapshotHash(snapChanged));
});

test('updater: handles private GitHub repo (HTTP 404/403) gracefully without error and parses SSH git URLs', async () => {
  assert.deepEqual(updater.validateGitConfig('git@github.com:my-user/exilelens-poe2.git', 'main'), {
    ok: true,
    repo: 'my-user/exilelens-poe2',
    branch: 'main',
  });

  const mock404 = async () => ({ status: 404, ok: false });
  const exeRes = await updater.checkForPortableExeUpdate({
    repo: 'my-user/private-exilelens',
    currentVersion: '2.2.0',
    fetchImpl: mock404,
  });
  assert.equal(exeRes.ok, true);
  assert.equal(exeRes.hasUpdate, false);
  assert.equal(exeRes.privateRepo, true);

  const gitRes = await updater.checkForGitUpdate({
    repo: 'my-user/private-exilelens',
    branch: 'main',
    isPackaged: false,
    fetchImpl: mock404,
  });
  assert.equal(gitRes.ok, true);
  assert.equal(gitRes.hasUpdate, false);
  assert.equal(gitRes.privateRepo, true);

  const defaultCfg = require('../config.default.json');
  assert.equal(defaultCfg.updater.repo, 'pointguard84/HmE-Currency-Reader');
  assert.equal(updater.validateGitConfig(defaultCfg.updater.repo, defaultCfg.updater.branch).ok, true);
});

test('v2.4.0 architecture: zero-mouse-lag (no forward:true), screenshot-safe (no setContentProtection), lossless native ROI capture & media permissions', () => {
  const fs = require('fs');
  const path = require('path');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');
  const mainCode = mainSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const scannerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');

  assert.equal(/forward\s*:\s*true/.test(mainCode), false, 'overlay must NEVER use setIgnoreMouseEvents(..., { forward: true })');
  assert.equal(/setContentProtection\s*\(\s*true\s*\)/.test(mainCode), false, 'overlay/summary must NEVER enable WDA_EXCLUDEFROMCAPTURE so screenshots work');
  assert.equal(/exilelens:capture-roi-native/.test(mainCode), true, 'main.cjs must expose lossless native ROI capture');
  assert.equal(/exilelens:capture-watch-thumb/.test(mainCode), true, 'main.cjs must expose watch thumbnail fallback');
  assert.equal(/setPermissionRequestHandler/.test(mainCode), true, 'main.cjs must grant local media capture permission');
  assert.equal(/captureRoiNative/.test(scannerSrc), true, 'scanner.html must use lossless captureRoiNative for item scans');
  assert.equal(updater.resolveUpdatableRelativePath('repo-main/desktop/src/scanner.html'), 'src/scanner.html');
});

test('summary v2.4.0: pruneDuplicateTabSnapshots prevents 24 orbs from doubling to 48 across duplicate tab keys', () => {
  const currencyItems = [
    { name: 'Divine Orb', quantity: 40, unitChaosValue: 150 },
    { name: 'Perfect Orb of Augmentation', quantity: 24, unitChaosValue: 30 },
    { name: 'Perfect Orb of Transmutation', quantity: 24, unitChaosValue: 8 },
    { name: 'Vaal Orb', quantity: 120, unitChaosValue: 2 },
  ];

  // Simulate bug scenario: the same Currency Tab was previously saved under stash/Normal 12×12
  // AND under currency/LegacySubTab
  const tabsCache = {
    currency: {
      tabId: 'currency',
      label: 'Currency Tab',
      activeSubTab: 'LegacySubTab',
      subTabs: {
        LegacySubTab: { items: currencyItems },
      },
    },
    stash: {
      tabId: 'stash',
      label: 'Normal / Quad Stash',
      activeSubTab: 'Normal 12×12',
      subTabs: {
        'Normal 12×12': { items: JSON.parse(JSON.stringify(currencyItems)) },
        'Quad 24×24': {
          items: [
            // Genuine distinct Quad tab with different items -> MUST NOT be pruned!
            { name: 'Chaos Orb', quantity: 180, unitChaosValue: 1 },
            { name: 'Exalted Orb', quantity: 50, unitChaosValue: 3 },
          ],
        },
      },
    },
  };

  const pruned = summary.pruneDuplicateTabSnapshots(tabsCache, 'currency', 'Standard', currencyItems);
  tabsCache.currency.subTabs.Standard = { items: currencyItems };

  assert.ok(pruned.includes('currency'));
  assert.ok(pruned.includes('stash'));
  assert.equal(tabsCache.currency.subTabs.LegacySubTab, undefined);
  assert.equal(tabsCache.stash.subTabs['Normal 12×12'], undefined);
  assert.ok(tabsCache.stash.subTabs['Quad 24×24'], 'Distinct Quad tab must be preserved');

  const sum = summary.buildOverOneDivineSummary(tabsCache, 150);
  const perfAug = sum.overOneDivItems.find((i) => i.name === 'Perfect Orb of Augmentation');
  assert.ok(perfAug);
  assert.equal(perfAug.quantity, 24, '24 Perfect Orb of Augmentation must stay 24, NEVER 48!');
  const divOrb = sum.overOneDivItems.find((i) => i.name === 'Divine Orb');
  assert.equal(divOrb.quantity, 40, '40 Divine Orb must stay 40, NEVER 80!');
});

test('visionCore v2.4.0: extractIsolatedStackDigits isolates crisp dark-outlined white digits and rejects icon glare', () => {
  const w = 100;
  const h = 100;
  const rgba = createCanvasBuffer(w, h, [14, 18, 46, 255]);

  // Paint dark outline halo + two crisp white digit strokes ("24"-like blocks) at top-left (x=9..21, y=8..20)
  for (let py = 6; py <= 22; py++) {
    for (let px = 7; px <= 23; px++) {
      const k = (py * w + px) * 4;
      rgba[k] = 10;
      rgba[k + 1] = 10;
      rgba[k + 2] = 12;
      rgba[k + 3] = 255;
    }
  }
  // Digit 1 at x=9..14, y=8..20
  for (let py = 8; py <= 20; py++) {
    for (let px = 9; px <= 14; px++) {
      const k = (py * w + px) * 4;
      rgba[k] = 242;
      rgba[k + 1] = 242;
      rgba[k + 2] = 242;
      rgba[k + 3] = 255;
    }
  }
  // Digit 2 at x=16..21, y=8..20
  for (let py = 8; py <= 20; py++) {
    for (let px = 16; px <= 21; px++) {
      const k = (py * w + px) * 4;
      rgba[k] = 245;
      rgba[k + 1] = 245;
      rgba[k + 2] = 245;
      rgba[k + 3] = 255;
    }
  }
  // Bright icon highlight far to the right (x=36..48, y=10..24) WITHOUT dark outline -> MUST be rejected!
  for (let py = 10; py <= 24; py++) {
    for (let px = 36; px <= 48; px++) {
      const k = (py * w + px) * 4;
      rgba[k] = 240;
      rgba[k + 1] = 240;
      rgba[k + 2] = 240;
      rgba[k + 3] = 255;
    }
  }

  const iso = visionCore.extractIsolatedStackDigits(rgba, w, h, { x: 0, y: 0, w: 72, h: 72, isLarge2x2: false });
  assert.ok(iso, 'must extract digit bitmap');
  assert.equal(iso.componentCount, 2, 'must isolate exactly 2 digit components and ignore far icon glare');
  assert.ok(iso.width <= 20, 'cropped width must tightly bound the 2 digits only');
});

// =========================================================================
// 6. v2.5.0 Upgrades: HDR Black-Lift (Pass 2A), Night Light (Pass 2B),
//    Ultrawide Watch-Thumb & Auto-Hide / Multi-Monitor / Live Diagnostics
// =========================================================================
test('visionCore v2.5.0: Pass 2A detects slots under Windows HDR black-level lift (+35)', () => {
  const w = 700;
  const h = 700;
  // HDR lifts black background from (18,18,20) to (53,53,55) and indigo slot from (14,18,46) to (49,53,81)
  const rgba = createCanvasBuffer(w, h, [53, 53, 55, 255]);
  for (let i = 0; i < 6; i++) {
    paintSlot(rgba, w, h, 30 + i * 95, 40, 68, 68, [49, 53, 81], [235, 195, 115]);
  }
  const det = visionCore.detectOccupiedSlotsFromRgba(rgba, w, h);
  assert.equal(det.detectionPass, '2A-relaxed-tint');
  assert.equal(det.slots.length, 6);
});

test('visionCore v2.5.0: Pass 2B detects slots under extreme Night Light (B <= R) while rejecting bright desktop', () => {
  const w = 700;
  const h = 700;
  // Extreme Night Light removes blue tint completely: slot bg becomes warm dark (22, 18, 12), icon stays bright
  const rgba = createCanvasBuffer(w, h, [16, 14, 10, 255]);
  for (let i = 0; i < 4; i++) {
    paintSlot(rgba, w, h, 40 + i * 110, 50, 72, 72, [22, 18, 12], [240, 185, 90]);
  }
  const det = visionCore.detectOccupiedSlotsFromRgba(rgba, w, h);
  assert.equal(det.detectionPass, '2B-bright-fallback');
  assert.equal(det.slots.length, 4);

  // Bright Windows desktop / browser window -> MUST return 0 slots!
  const brightDesktop = createCanvasBuffer(w, h, [225, 228, 236, 255]);
  const detDesktop = visionCore.detectOccupiedSlotsFromRgba(brightDesktop, w, h);
  assert.equal(detDesktop.slots.length, 0);
});

test('visionCore v2.5.0: detectStashOpenFromThumbnail accepts 24x24 cropped ultrawide ROIs', () => {
  const tw = 320;
  const th = 180;
  // Narrow 32:9 ultrawide ROI (0.08 * 320 = 25px wide, 0.25 * 180 = 45px tall)
  const roiNorm = { x: 0.02, y: 0.15, w: 0.08, h: 0.25 };
  const openRgba = createCanvasBuffer(tw, th, [24, 26, 32, 255]);
  paintSlot(openRgba, tw, th, 8, 30, 10, 10, [14, 20, 52], [210, 175, 95]);
  paintSlot(openRgba, tw, th, 19, 30, 10, 10, [14, 20, 52], [210, 175, 95]);
  paintSlot(openRgba, tw, th, 8, 44, 10, 10, [14, 20, 52], [210, 175, 95]);
  assert.equal(visionCore.detectStashOpenFromThumbnail(openRgba, tw, th, roiNorm, 'rgba').isOpen, true);
});

test('v2.5.0 architecture: auto-hide on overlapping scan, Spiel-Monitor selector, 320x180 watch-thumb & live ROI diagnostics', () => {
  const fs = require('fs');
  const path = require('path');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');
  const controlSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'control.html'), 'utf8');
  const scannerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');

  assert.equal(/rectsOverlap/.test(mainSrc), true, 'main.cjs must detect overlap between controlWin and ROI');
  assert.equal(/exilelens:set-display/.test(mainSrc), true, 'main.cjs must support explicit Spiel-Monitor selection');
  assert.equal(/width:\s*320,\s*height:\s*180/.test(mainSrc), true, 'watch-thumb must be 320x180 for ultrawide monitors');
  assert.equal(/lastScanDiagnostics/.test(mainSrc), true, 'main.cjs must publish lastScanDiagnostics');
  assert.equal(/id="displaySelect"/.test(controlSrc), true, 'control.html must render Spiel-Monitor selector');
  assert.equal(/id="diagThumb"/.test(controlSrc), true, 'control.html must render live ROI diagnostic preview');
  assert.equal(/hideControlWin/.test(scannerSrc), true, 'scanner.html must request controlWin auto-hide on manual scan');
});

// =========================================================================
// 7. v2.6.0 Upgrades: Automatic Linear-to-sRGB Gamma Recovery (Windows 11 HDR / WGC)
// =========================================================================
test('visionCore v2.6.0: automatically recovers gamma=2.2 linear-darkened PoE2 slots back to sRGB indigo & digits', () => {
  const w = 700;
  const h = 700;
  const srgb = createCanvasBuffer(w, h, [22, 24, 28, 255]);
  for (let i = 0; i < 6; i++) {
    paintSlot(srgb, w, h, 30 + i * 95, 40, 68, 68, [14, 18, 46], [215, 175, 95]);
  }

  // Apply exact Windows 11 HDR / WGC double-gamma darkening (c' = 255 * (c / 255)^2.2)
  const linearDark = new Uint8ClampedArray(srgb.length);
  for (let i = 0; i < srgb.length; i += 4) {
    linearDark[i] = Math.round(255 * Math.pow(srgb[i] / 255, 2.2));
    linearDark[i + 1] = Math.round(255 * Math.pow(srgb[i + 1] / 255, 2.2));
    linearDark[i + 2] = Math.round(255 * Math.pow(srgb[i + 2] / 255, 2.2));
    linearDark[i + 3] = 255;
  }

  // Confirm slot background really collapsed to [0, 1, 6] below normal Pass 1 threshold
  const sampleIdx = (45 * w + 35) * 4;
  assert.equal(visionCore.isPoe2OccupiedSlotBg(linearDark[sampleIdx], linearDark[sampleIdx + 1], linearDark[sampleIdx + 2]), false);
  assert.equal(visionCore.isLinearDarkenedIndigoBg(linearDark[sampleIdx], linearDark[sampleIdx + 1], linearDark[sampleIdx + 2]), true);

  const det = visionCore.detectOccupiedSlotsFromRgba(linearDark, w, h);
  assert.equal(det.detectionPass, '1-linear-srgb-recovered');
  assert.equal(det.slots.length, 6);
  assert.ok(det.recoveredRgba instanceof Uint8ClampedArray);
  assert.equal(det.recoveredRgba.length, linearDark.length);
  // Recovered slot background must once again satisfy strict sRGB PoE2 indigo!
  assert.equal(
    visionCore.isPoe2OccupiedSlotBg(
      det.recoveredRgba[sampleIdx],
      det.recoveredRgba[sampleIdx + 1],
      det.recoveredRgba[sampleIdx + 2]
    ),
    true
  );
  // Recovered midtone icon art must restore near original sRGB brightness (~215, 175, 95)
  const artIdx = (74 * w + 64) * 4;
  assert.ok(det.recoveredRgba[artIdx] >= 195 && det.recoveredRgba[artIdx] <= 235);
  assert.ok(det.recoveredRgba[artIdx + 1] >= 155 && det.recoveredRgba[artIdx + 1] <= 195);
});

test('visionCore v2.6.0: detectStashOpenFromThumbnail recognizes gamma=2.2 darkened stash while rejecting black & desktop', () => {
  const tw = 320;
  const th = 180;
  const roiNorm = { x: 0.02, y: 0.1, w: 0.35, h: 0.78 };
  const srgb = createCanvasBuffer(tw, th, [26, 28, 34, 255]);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      paintSlot(srgb, tw, th, 12 + col * 18, 26 + row * 20, 14, 14, [14, 18, 46], [200, 170, 95]);
    }
  }
  const linearDark = new Uint8ClampedArray(srgb.length);
  for (let i = 0; i < srgb.length; i += 4) {
    linearDark[i] = Math.round(255 * Math.pow(srgb[i] / 255, 2.2));
    linearDark[i + 1] = Math.round(255 * Math.pow(srgb[i + 1] / 255, 2.2));
    linearDark[i + 2] = Math.round(255 * Math.pow(srgb[i + 2] / 255, 2.2));
    linearDark[i + 3] = 255;
  }
  assert.equal(visionCore.detectStashOpenFromThumbnail(linearDark, tw, th, roiNorm, 'rgba').isOpen, true);
  assert.equal(visionCore.detectStashOpenFromThumbnail(createCanvasBuffer(tw, th, [0, 0, 0, 255]), tw, th, roiNorm, 'rgba').isOpen, false);
  assert.equal(visionCore.detectStashOpenFromThumbnail(createCanvasBuffer(tw, th, [235, 238, 244, 255]), tw, th, roiNorm, 'rgba').isOpen, false);
});

test('v2.6.0 architecture: poe2Vision applies recoveredRgba canvas & strict 95% icon cache lock', () => {
  const fs = require('fs');
  const path = require('path');
  const visionSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'poe2Vision.js'), 'utf8');
  const controlSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'control.html'), 'utf8');
  assert.equal(/detection\.recoveredRgba/.test(visionSrc), true, 'poe2Vision.js must apply recoveredRgba before template matching & OCR');
  assert.equal(/loadedRatio >= 0\.95/.test(visionSrc), true, 'poe2Vision.js must require >=95% icon load before locking cache key');
  assert.equal(/1-linear-srgb-recovered/.test(controlSrc), true, 'control.html must label linear-to-sRGB recovery in diagnostics');
});

// =========================================================================
// 8. v2.7.0 Upgrades: Verisium Expedition Pricing, Instant Native-Feel Hide,
//    and Empty Quad/Normal Stash Auto-Cleanup (Zero Ghost Items)
// =========================================================================
test('poeNinja v2.7.0: indexes Verisium (Expedition Tab) & PrecursorTablets and maps Verisium to expedition tab', () => {
  assert.ok(poeNinja.CORE_EXCHANGE_CATEGORIES.includes('Verisium'), 'CORE_EXCHANGE_CATEGORIES must include Verisium');
  assert.ok(
    poeNinja.STASH_ITEM_CATEGORIES.some((c) => c.type === 'PrecursorTablets'),
    'STASH_ITEM_CATEGORIES must include PrecursorTablets'
  );
  assert.deepEqual(poeNinja.mapCategoryToTabId('Verisium', 'Exceptional Verisium'), {
    tabId: 'expedition',
    subTab: 'Verisium & Logbooks',
  });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Verisium', "Olroth's Crest of the Sun"), {
    tabId: 'expedition',
    subTab: 'Verisium & Logbooks',
  });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Expedition', 'Expedition Logbook'), {
    tabId: 'expedition',
    subTab: 'Verisium & Logbooks',
  });
  assert.deepEqual(poeNinja.mapCategoryToTabId('PrecursorTablets', 'Delirium Tablet'), {
    tabId: 'fragments',
    subTab: 'Tablets',
  });
});

test('visionCore v2.7.0: detectEmptyGridStashFromRgba distinguishes empty Quad 24x24, Normal 12x12, and textured Special Tabs', () => {
  function makeEmptyGrid(w, h, cells) {
    const rgba = createCanvasBuffer(w, h, [8, 9, 11, 255]);
    const pitchX = w / cells;
    const pitchY = h / cells;
    for (let c = 0; c <= cells; c++) {
      const x = Math.min(w - 1, Math.round(c * pitchX));
      for (let y = 0; y < h; y++) {
        const k = (y * w + x) * 4;
        rgba[k] = 36;
        rgba[k + 1] = 38;
        rgba[k + 2] = 44;
      }
    }
    for (let r = 0; r <= cells; r++) {
      const y = Math.min(h - 1, Math.round(r * pitchY));
      for (let x = 0; x < w; x++) {
        const k = (y * w + x) * 4;
        rgba[k] = 36;
        rgba[k + 1] = 38;
        rgba[k + 2] = 44;
      }
    }
    return rgba;
  }

  const quadEmpty = makeEmptyGrid(720, 720, 24);
  const normalEmpty = makeEmptyGrid(720, 720, 12);
  // Textured stone Special Tab background -> MUST return null (never wipe Special Tabs!)
  const stoneTab = createCanvasBuffer(720, 720, [52, 54, 58, 255]);

  assert.equal(visionCore.detectEmptyGridStashFromRgba(quadEmpty, 720, 720), 'quad');
  assert.equal(visionCore.detectEmptyGridStashFromRgba(normalEmpty, 720, 720), 'normal');
  assert.equal(visionCore.detectEmptyGridStashFromRgba(stoneTab, 720, 720), null);
});

test('v2.7.0 architecture: instant-hide IPC (<125ms native feel), 8 FPS GPU watcher, maxChan<=1 HDR fix & empty Quad cleanup', () => {
  const fs = require('fs');
  const path = require('path');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.cjs'), 'utf8');
  const overlaySrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'overlay.html'), 'utf8');
  const scannerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');
  const visionSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'poe2Vision.js'), 'utf8');

  assert.equal(/exilelens:instant-hide-overlay/.test(mainSrc), true, 'main.cjs must expose instant-hide-overlay IPC');
  assert.equal(/exilelens:instant-hide/.test(preloadSrc), true, 'preload.cjs must forward instant-hide events');
  assert.equal(/onInstantHide/.test(overlaySrc), true, 'overlay.html must listen to onInstantHide for <1ms hide');
  assert.equal(/maxFrameRate:\s*(?:8|15|20)/.test(scannerSrc), true, 'scanner.html must use high-speed GPU MediaStreamTrackProcessor');
  assert.equal(/maxChan\s*<=\s*1/.test(scannerSrc), true, 'scanner.html must only treat <=1 as pure black frame');
  assert.equal(/TABS_CACHE_SCHEMA_VERSION\s*=\s*(?:[5-9]|\d{2,})/.test(mainSrc), true, 'main.cjs must keep TABS_CACHE_SCHEMA_VERSION >= 5');
  assert.equal(/emptyGridKind/.test(mainSrc) && /emptyGridKind/.test(visionSrc), true, 'empty Quad/Normal grid auto-clear must be wired end-to-end');
});

// =========================================================================
// 9. v2.8.0 Upgrades: Frameless Live Overlay, Perceptual RGB Dark-Tab
//    Auto-Scan (Abyss / HDR), Centered Auto-Show Top 15 Summary
// =========================================================================
test('visionCore v2.8.0: computeRoiSignatureRgb detects dark-to-dark tab switches (Abyss) under gamma=2.2 HDR while staying stable on identical frames', () => {
  const w = 64;
  const h = 64;
  // Two dark tabs in gamma=2.2 HDR (meanLum ~ 3..5): purple Breach vs green Abyss with items
  const breachSrgb = createCanvasBuffer(w, h, [28, 22, 34, 255]);
  const abyssSrgb = createCanvasBuffer(w, h, [20, 32, 24, 255]);
  for (let i = 0; i < 4; i++) {
    paintSlot(breachSrgb, w, h, 8 + i * 13, 18, 10, 10, [14, 18, 46], [210, 90, 220]);
    paintSlot(abyssSrgb, w, h, 8 + i * 13, 34, 10, 10, [14, 18, 46], [85, 225, 110]);
  }
  const toGamma22 = (src) => {
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      out[i] = Math.round(Math.pow(src[i] / 255, 2.2) * 255);
      out[i + 1] = Math.round(Math.pow(src[i + 1] / 255, 2.2) * 255);
      out[i + 2] = Math.round(Math.pow(src[i + 2] / 255, 2.2) * 255);
      out[i + 3] = 255;
    }
    return out;
  };

  const sigBreachHdr = visionCore.computeRoiSignatureRgb(toGamma22(breachSrgb), w, h, 'rgba');
  const sigAbyssHdr = visionCore.computeRoiSignatureRgb(toGamma22(abyssSrgb), w, h, 'rgba');
  const diffSwitch = visionCore.compareRoiSignatures(sigBreachHdr, sigAbyssHdr);
  assert.equal(diffSwitch.isChanged, true, `HDR dark-tab switch must be detected (got meanDiff=${diffSwitch.meanDiff}, changed=${diffSwitch.changedCells})`);

  const diffSame = visionCore.compareRoiSignatures(sigAbyssHdr, sigAbyssHdr);
  assert.equal(diffSame.isChanged, false);
  assert.equal(diffSame.meanDiff, 0);
});

test('summary v2.8.0: returns Top 15 best items (topItems & displayItems) while keeping overOneDivItems strictly >= 1 Divine', () => {
  const mockItems = [];
  for (let i = 1; i <= 20; i++) {
    // Top 8 items >= 1 Divine (150c..290c), next 12 items < 1 Divine (20c..130c)
    const totalChaos = i <= 8 ? 300 - i * 15 : 140 - (i - 8) * 10;
    mockItems.push({
      name: `Test Currency ${i}`,
      quantity: 1,
      unitChaosValue: totalChaos,
    });
  }
  const res = summary.buildOverOneDivineSummary(
    {
      currency: {
        tabId: 'currency',
        label: 'Currency Tab',
        subTabs: { Standard: { items: mockItems } },
      },
    },
    150
  );
  assert.equal(res.overOneDivItems.length, 8);
  assert.equal(res.topItems.length, 15);
  assert.equal(res.displayItems.length, 15, 'displayItems must expand to Top 15 when fewer than 15 items exceed 1 Divine');
  assert.equal(res.displayItems[0].name, 'Test Currency 1');
  assert.equal(res.displayItems[0].isOverOneDiv, true);
  assert.equal(res.displayItems[14].name, 'Test Currency 15');
  assert.equal(res.displayItems[14].isOverOneDiv, false);
});

test('v2.8.0 architecture: no ROI frame on live overlay, perceptual RGB watcher, centered draggable auto-show Top 15 Summary', () => {
  const fs = require('fs');
  const path = require('path');
  const overlaySrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'overlay.html'), 'utf8');
  const scannerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');
  const summaryHtmlSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'summary.html'), 'utf8');

  assert.equal(/roi-outline/.test(overlaySrc), false, 'live overlay.html must NOT render any visible ROI outline frame');
  assert.equal(/computeRoiSignatureRgb/.test(scannerSrc), true, 'scanner.html must use perceptual RGB ROI signatures');
  assert.equal(/syncSummaryWindowVisibility/.test(mainSrc), true, 'main.cjs must auto-show/hide Summary on Stash visibility changes');
  assert.equal(/summaryPositionCustomized/.test(mainSrc), true, 'main.cjs must default to centered Summary and persist user drag coordinates');
  assert.equal(/summaryWin\.showInactive\(\)/.test(mainSrc), true, 'main.cjs must use non-focus-stealing showInactive() for Summary');
  assert.equal(/Top 15/.test(summaryHtmlSrc), true, 'summary.html must present Top 15 items clearly');
});

// =========================================================================
// 10. v2.9.0 Upgrades: Zero-Flicker Hover Tracking (isTabSwitch & isStillOpen),
//     Strict Stash-Open Verification (No Hover-Open), Bespoke Tray & App Icons
// =========================================================================
test('visionCore v2.9.0: compareRoiSignatures distinguishes localized item hover tooltips (isTabSwitch=false) from full tab switches (isTabSwitch=true)', () => {
  const w = 64;
  const h = 64;
  const tabA = createCanvasBuffer(w, h, [22, 26, 28, 255]);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      paintSlot(tabA, w, h, 4 + c * 15, 4 + r * 15, 11, 11, [14, 18, 46], [210, 175, 95]);
    }
  }
  const tabAWithTooltip = new Uint8ClampedArray(tabA);
  for (let y = 14; y < 44; y++) {
    for (let x = 14; x < 49; x++) {
      const k = (y * w + x) * 4;
      const isTextLine = y % 5 === 2 && x > 18 && x < 45;
      tabAWithTooltip[k] = isTextLine ? 140 : 10;
      tabAWithTooltip[k + 1] = isTextLine ? 175 : 12;
      tabAWithTooltip[k + 2] = isTextLine ? 245 : 16;
      tabAWithTooltip[k + 3] = 255;
    }
  }
  const tabB = createCanvasBuffer(w, h, [44, 30, 42, 255]);
  for (let i = 0; i < 6; i++) {
    paintSlot(tabB, w, h, 6 + (i % 3) * 18, 20 + Math.floor(i / 3) * 18, 12, 12, [14, 18, 46], [190, 90, 230]);
  }

  const sigA = visionCore.computeRoiSignatureRgb(tabA, w, h, 'rgba');
  const sigTooltip = visionCore.computeRoiSignatureRgb(tabAWithTooltip, w, h, 'rgba');
  const sigB = visionCore.computeRoiSignatureRgb(tabB, w, h, 'rgba');

  const cmpHover = visionCore.compareRoiSignatures(sigA, sigTooltip);
  assert.equal(cmpHover.isTabSwitch, false, `Item hover tooltip must NEVER trigger isTabSwitch (got changed=${cmpHover.changedCells}, unchanged=${cmpHover.unchangedCells})`);

  const cmpSwitch = visionCore.compareRoiSignatures(sigA, sigB);
  assert.equal(cmpSwitch.isTabSwitch, true, `Full tab switch must ALWAYS trigger isTabSwitch (got changed=${cmpSwitch.changedCells}, blocks=${cmpSwitch.blocksChanged}, quads=${cmpSwitch.changedQuadrants})`);

  const hoverOpen = visionCore.detectStashOpenFromThumbnail(tabAWithTooltip, w, h, { x: 0, y: 0, w: 1, h: 1 }, 'rgba');
  assert.equal(hoverOpen.isStillOpen, true, 'Hovering over an item inside an open Stash must keep isStillOpen=true');
});

test('visionCore v2.9.0: verifyStashPanelFromRgba rejects bright Hideout scenes even with a stray blue patch and accepts authentic Stash Tabs', () => {
  const w = 400;
  const h = 400;
  const hideout = createCanvasBuffer(w, h, [165, 168, 174, 255]);
  paintSlot(hideout, w, h, 180, 180, 48, 48, [14, 18, 46], [210, 175, 95]);
  const verHideout = visionCore.verifyStashPanelFromRgba(hideout, w, h);
  assert.equal(verHideout.isRealStash, false, 'Bright Hideout must NEVER pass verifyStashPanelFromRgba');
  assert.equal(verHideout.reason, 'not-dark-stash-frame');

  const stash = createCanvasBuffer(w, h, [22, 24, 28, 255]);
  // Authentic PoE2 metallic outer panel border & 2 rows of framed slots
  for (let x = 14; x < w - 14; x++) {
    for (const y of [14, 15, h - 16, h - 15]) {
      const k = (y * w + x) * 4;
      stash[k] = 74; stash[k + 1] = 66; stash[k + 2] = 50;
    }
  }
  for (let y = 14; y < h - 14; y++) {
    for (const x of [14, 15, w - 16, w - 15]) {
      const k = (y * w + x) * 4;
      stash[k] = 74; stash[k + 1] = 66; stash[k + 2] = 50;
    }
  }
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < 4; i++) {
      paintSlot(stash, w, h, 30 + i * 76, 40 + r * 84, 56, 56, [14, 18, 46], [215, 175, 95]);
    }
  }
  const verStash = visionCore.verifyStashPanelFromRgba(stash, w, h);
  assert.equal(verStash.isRealStash, true, 'Authentic PoE2 Stash Tab must pass verifyStashPanelFromRgba');
  assert.equal(verStash.reason, 'occupied-slots');
});

test('v2.9.0 architecture: valid PNG/ICO tray & app icon assets, zero SVG tray icons, flicker-free scanner & hover-safe stash gate', () => {
  const fs = require('fs');
  const path = require('path');
  const assetsDir = path.join(__dirname, '..', 'assets');

  const png256 = fs.readFileSync(path.join(assetsDir, 'icon.png'));
  const tray1x = fs.readFileSync(path.join(assetsDir, 'tray-icon.png'));
  const tray2x = fs.readFileSync(path.join(assetsDir, 'tray-icon@2x.png'));
  const ico = fs.readFileSync(path.join(assetsDir, 'icon.ico'));

  assert.equal(png256.subarray(0, 4).toString('hex'), '89504e47', 'icon.png must be a valid PNG');
  assert.equal(tray1x.subarray(0, 4).toString('hex'), '89504e47', 'tray-icon.png must be a valid PNG');
  assert.equal(tray2x.subarray(0, 4).toString('hex'), '89504e47', 'tray-icon@2x.png must be a valid PNG');
  assert.equal(ico.subarray(0, 4).toString('hex'), '00000100', 'icon.ico must be a valid Windows ICO');
  assert.ok(ico.readUInt16LE(4) >= 4, 'icon.ico must embed multiple DPI sizes (16/24/32/48/64/256)');

  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');
  const scannerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));

  assert.equal(/data:image\/svg\+xml/.test(mainSrc), false, 'main.cjs must NOT pass SVG data URLs to Windows Tray');
  assert.equal(/loadAppIcon/.test(mainSrc), true, 'main.cjs must load real PNG/ICO icons via loadAppIcon');
  assert.equal(/icon:\s*loadAppIcon/.test(mainSrc), true, 'controlWin must receive app icon');
  assert.equal(/isTabSwitch/.test(scannerSrc), true, 'scanner.html must gate instant-hide/rescan on isTabSwitch');
  assert.equal(/isStillOpen/.test(scannerSrc), true, 'scanner.html must use tooltip-tolerant isStillOpen when stash is open');
  assert.equal(/verifyStashPanelFromRgba/.test(scannerSrc), true, 'scanner.html must structurally verify stash before opening Summary');
  assert.ok(Array.isArray(pkg.build?.files) && pkg.build.files.includes('assets/**/*'), 'desktop/package.json must bundle assets/**/*');
  assert.ok(Array.isArray(pkg.build?.asarUnpack) && pkg.build.asarUnpack.includes('assets/**/*'), 'desktop/package.json must unpack assets/**/* for Windows ICO loading');
});

// =========================================================================
// 11. v2.10.0 Upgrades: Zero False Opens in Map Combat (2D UI Geometry Gate,
//     Strict Rejection of 2B-bright-fallback, 3-Tick Static & Pre-Match Shield)
// =========================================================================
test('visionCore v2.10.0: measureStashUiGeometry & verifyStashPanelFromRgba block dark map combat, frost blobs & horizontal loot bars', () => {
  const w = 480;
  const h = 480;

  // 1) Dark map combat with bright orange fire/spell blobs (previously fooled 2B-bright-fallback!)
  const fireMap = createCanvasBuffer(w, h, [16, 15, 18, 255]);
  for (let i = 0; i < 12; i++) {
    const cx = 60 + (i % 4) * 95;
    const cy = 70 + Math.floor(i / 4) * 115;
    for (let dy = -16; dy <= 16; dy++) {
      for (let dx = -16; dx <= 16; dx++) {
        if (dx * dx + dy * dy <= 256) {
          const k = ((cy + dy) * w + (cx + dx)) * 4;
          fireMap[k] = 240; fireMap[k + 1] = 145; fireMap[k + 2] = 45;
        }
      }
    }
  }
  assert.equal(visionCore.measureStashUiGeometry(fireMap, w, h).hasUiFrame, false, 'Organic fire spell blobs must fail 2D UI geometry');
  assert.equal(visionCore.verifyStashPanelFromRgba(fireMap, w, h).isRealStash, false, 'Dark combat fire map must NEVER open Summary');

  // 2) Dark map with horizontal ground loot labels (many horizontal edges, almost zero vertical runs)
  const lootMap = createCanvasBuffer(w, h, [14, 15, 18, 255]);
  for (let i = 0; i < 8; i++) {
    const lx = 80 + (i % 2) * 140;
    const ly = 60 + i * 44;
    for (let y = ly; y < ly + 16; y++) {
      for (let x = lx; x < lx + 140; x++) {
        const isBorder = y === ly || y === ly + 15 || x === lx || x === lx + 139;
        const k = (y * w + x) * 4;
        lootMap[k] = isBorder ? 175 : 14;
        lootMap[k + 1] = isBorder ? 145 : 18;
        lootMap[k + 2] = isBorder ? 85 : 46;
      }
    }
  }
  const lootGeo = visionCore.measureStashUiGeometry(lootMap, w, h);
  assert.equal(lootGeo.hasUiFrame, false, `Horizontal ground loot labels must fail 2D UI geometry (vLongRuns=${lootGeo.vLongRuns})`);
  assert.equal(visionCore.verifyStashPanelFromRgba(lootMap, w, h).isRealStash, false, 'Ground loot bars must NEVER open Summary');

  // 3) Dark map with crisp 2D UI frame lines AND bright warm blobs (no PoE2 indigo slots -> 2B fallback MUST be rejected!)
  const nonIndigoUi = createCanvasBuffer(w, h, [16, 16, 18, 255]);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const bx = 40 + c * 96;
      const by = 40 + r * 96;
      for (let x = bx; x < bx + 64; x++) {
        for (const y of [by, by + 63]) {
          const k = (y * w + x) * 4;
          nonIndigoUi[k] = 75; nonIndigoUi[k + 1] = 68; nonIndigoUi[k + 2] = 52;
        }
      }
      for (let y = by; y < by + 64; y++) {
        for (const x of [bx, bx + 63]) {
          const k = (y * w + x) * 4;
          nonIndigoUi[k] = 75; nonIndigoUi[k + 1] = 68; nonIndigoUi[k + 2] = 52;
        }
      }
      // Bright warm spell/non-indigo center (triggers 2B-bright-fallback in detectOccupiedSlotsFromRgba)
      for (let y = by + 18; y < by + 46; y++) {
        for (let x = bx + 18; x < bx + 46; x++) {
          const k = (y * w + x) * 4;
          nonIndigoUi[k] = 225; nonIndigoUi[k + 1] = 175; nonIndigoUi[k + 2] = 85;
        }
      }
    }
  }
  const det2b = visionCore.detectOccupiedSlotsFromRgba(nonIndigoUi, w, h);
  assert.equal(det2b.detectionPass, '2B-bright-fallback');
  const ver2b = visionCore.verifyStashPanelFromRgba(nonIndigoUi, w, h);
  assert.equal(ver2b.isRealStash, false, 'verifyStashPanelFromRgba must STRICTLY reject 2B-bright-fallback');
});

test('v2.10.0 architecture: strict combat-safe open confirmation, 2D UI geometry gate & scan-before-show guard', () => {
  const fs = require('fs');
  const path = require('path');
  const vcSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'visionCore.cjs'), 'utf8');
  const scannerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');

  assert.equal(/function measureStashUiGeometry/.test(vcSrc), true, 'visionCore.cjs must implement measureStashUiGeometry');
  assert.equal(/det\.detectionPass\s*!==\s*'2B-bright-fallback'/.test(vcSrc), true, 'verifyStashPanelFromRgba must strictly exclude 2B-bright-fallback');
  assert.equal(/needsItemMatchConfirm/.test(vcSrc) && /needsItemMatchConfirm/.test(scannerSrc), true, 'Low-slot detections must require pre-open item match confirmation');
  assert.equal(/meanDiff\s*<=\s*2\.2\s*&&\s*openCmp\.changedCells\s*<=\s*3/.test(scannerSrc), true, 'scanner.html must enforce strict static ROI threshold before opening');
  assert.equal(/watchMode\s*===\s*'track-processor'\s*\?\s*3\s*:\s*2/.test(scannerSrc), true, 'scanner.html must require 3 static ticks (track-processor) or 2 ticks (thumb-fallback)');
});

// =========================================================================
// 12. v2.11.0 Upgrades: Portable .exe Direct GitHub `main` Hot-Patch Updater
//     (Works on Public Repos WITHOUT GitHub Releases!)
// =========================================================================
test('updater v2.11.0: Portable .exe falls back from 404 /releases/latest to public main-branch hot-patch cleanly', async () => {
  const remoteSha = '4f87ca40880b4bf60a808948c21ce9121694b020';
  const mockPublicNoReleases = (remoteVersion) => async (url) => {
    if (url.includes('/releases/latest')) {
      return { status: 404, ok: false };
    }
    if (url.includes('/commits/main')) {
      return {
        status: 200,
        ok: true,
        headers: { get: () => '55' },
        json: async () => ({
          sha: remoteSha,
          commit: {
            message: `feat(desktop): release v${remoteVersion}`,
            author: { name: 'pointguard84', date: '2026-12-27T00:29:15Z' },
          },
        }),
      };
    }
    if (url.includes('raw.githubusercontent.com') && url.endsWith('/desktop/package.json')) {
      return {
        status: 200,
        ok: true,
        json: async () => ({ version: remoteVersion }),
      };
    }
    return { status: 404, ok: false };
  };

  // Case 1: Local v2.10.0 vs remote v2.11.0 -> MUST report hasUpdate=true & privateRepo=false!
  const newerVer = await updater.checkForGitUpdate({
    repo: 'pointguard84/HmE-Currency-Reader',
    branch: 'main',
    currentVersion: '2.10.0',
    currentSha: null,
    isPackaged: true,
    fetchImpl: mockPublicNoReleases('2.11.0'),
  });
  assert.equal(newerVer.ok, true);
  assert.equal(newerVer.privateRepo, false);
  assert.equal(newerVer.mode, 'portable-hotpatch');
  assert.equal(newerVer.hasUpdate, true);
  assert.equal(newerVer.remoteVersion, '2.11.0');
  assert.equal(newerVer.remoteSha, remoteSha);

  // Case 2: Fresh install on same version (2.11.0 === 2.11.0, currentSha=null) -> up-to-date + records syncBaselineSha!
  const freshSame = await updater.checkForGitUpdate({
    repo: 'pointguard84/HmE-Currency-Reader',
    branch: 'main',
    currentVersion: '2.11.0',
    currentSha: null,
    isPackaged: true,
    fetchImpl: mockPublicNoReleases('2.11.0'),
  });
  assert.equal(freshSame.ok, true);
  assert.equal(freshSame.privateRepo, false);
  assert.equal(freshSame.hasUpdate, false);
  assert.equal(freshSame.syncBaselineSha, remoteSha);

  // Case 3: Same version but new commit pushed after baseline SHA -> MUST trigger update!
  const newerCommit = await updater.checkForGitUpdate({
    repo: 'pointguard84/HmE-Currency-Reader',
    branch: 'main',
    currentVersion: '2.11.0',
    currentSha: '1111111111111111111111111111111111111111',
    isPackaged: true,
    fetchImpl: mockPublicNoReleases('2.11.0'),
  });
  assert.equal(newerCommit.ok, true);
  assert.equal(newerCommit.hasUpdate, true);
  assert.equal(newerCommit.mode, 'portable-hotpatch');

  // Case 4: Local newer than remote (2.11.0 > 2.10.0) -> NEVER downgrade!
  const localAhead = await updater.checkForGitUpdate({
    repo: 'pointguard84/HmE-Currency-Reader',
    branch: 'main',
    currentVersion: '2.11.0',
    currentSha: null,
    isPackaged: true,
    fetchImpl: mockPublicNoReleases('2.10.0'),
  });
  assert.equal(localAhead.ok, true);
  assert.equal(localAhead.hasUpdate, false);
});

test('updater & boot v2.11.0: applyHotPatchUpdate extracts atomically and boot.cjs resolves newer hotpatch vs newer EXE', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  process.env.EXILELENS_BOOT_TEST = '1';
  const boot = require('../src/boot.cjs');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'exilelens-hotpatch-test-'));
  try {
    const hotpatchDir = path.join(tmpRoot, 'hotpatch');
    const bundledDir = path.join(tmpRoot, 'bundled');
    fs.mkdirSync(path.join(bundledDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(bundledDir, 'package.json'), JSON.stringify({ version: '2.11.0' }));
    fs.writeFileSync(path.join(bundledDir, 'src', 'main.cjs'), '// bundled');

    const zipBuf = makeTestZip([
      { name: 'repo-main/desktop/package.json', content: JSON.stringify({ version: '2.12.0' }), deflate: true },
      { name: 'repo-main/desktop/src/boot.cjs', content: '// boot', deflate: true },
      { name: 'repo-main/desktop/src/main.cjs', content: '// hotpatched v2.12.0', deflate: true },
      { name: 'repo-main/desktop/src/updater.cjs', content: '// updater', deflate: true },
      { name: 'repo-main/desktop/src/visionCore.cjs', content: '// vision', deflate: true },
      { name: 'repo-main/desktop/evil.exe', content: 'blocked', deflate: false },
    ]);

    const res = await updater.applyHotPatchUpdate({
      repo: 'pointguard84/HmE-Currency-Reader',
      branch: 'main',
      remoteSha: 'abcdef1234567890abcdef1234567890abcdef12',
      hotpatchDir,
      fetchImpl: async (url) => ({
        ok: true,
        status: 200,
        url,
        arrayBuffer: async () => zipBuf.buffer.slice(zipBuf.byteOffset, zipBuf.byteOffset + zipBuf.byteLength),
      }),
    });

    assert.equal(res.ok, true);
    assert.equal(res.mode, 'portable-hotpatch');
    assert.equal(res.updatedFilesCount, 5);
    assert.equal(res.newVersion, '2.12.0');
    assert.equal(fs.existsSync(path.join(hotpatchDir, 'evil.exe')), false, 'Non-allowlisted files must be ignored');

    // boot.cjs must select hotpatch when hotpatch (2.12.0) >= bundled (2.11.0)
    const targetNewer = boot.resolveBootTarget({ bundledDir, hotpatchDir });
    assert.equal(targetNewer.useHotpatch, true);
    assert.equal(targetNewer.mainPath, path.join(hotpatchDir, 'src', 'main.cjs'));

    // When user later downloads a newer Portable .exe (2.13.0 > 2.12.0), boot.cjs must discard stale hotpatch!
    fs.writeFileSync(path.join(bundledDir, 'package.json'), JSON.stringify({ version: '2.13.0' }));
    const targetExeWins = boot.resolveBootTarget({ bundledDir, hotpatchDir });
    assert.equal(targetExeWins.useHotpatch, false);
    assert.equal(targetExeWins.cleanupStaleHotpatch, true);
    assert.equal(targetExeWins.mainPath, path.join(bundledDir, 'src', 'main.cjs'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    delete process.env.EXILELENS_BOOT_TEST;
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.main, 'src/boot.cjs', 'desktop/package.json must boot via src/boot.cjs');
  assert.equal(updater.resolveUpdatableRelativePath('repo-main/desktop/src/boot.cjs'), 'src/boot.cjs');
});

// =========================================================================
// 13. v2.12.0 Upgrades: Native PoE2 Fontin Stack-Count Recognizer
//     (Fixes 2->22 Annulment, 7->77 Perfect Jeweller's, 29->20, 118->18, 40->400)
// =========================================================================
function decodeTestPng(filePath) {
  const fs = require('fs');
  const zlib = require('zlib');
  const buf = fs.readFileSync(filePath);
  let off = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const stride = width * bpp;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const prev = new Uint8Array(stride);
  const cur = new Uint8Array(stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const f = raw[pos++];
    for (let i = 0; i < stride; i++) {
      const x = raw[pos++];
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      cur[i] =
        (f === 0
          ? x
          : f === 1
            ? x + a
            : f === 2
              ? x + b
              : f === 3
                ? x + ((a + b) >> 1)
                : x + paeth(a, b, c)) & 0xff;
    }
    prev.set(cur);
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      if (bpp === 4) {
        rgba[dst] = cur[x * 4];
        rgba[dst + 1] = cur[x * 4 + 1];
        rgba[dst + 2] = cur[x * 4 + 2];
        rgba[dst + 3] = cur[x * 4 + 3];
      } else if (bpp === 3) {
        rgba[dst] = cur[x * 3];
        rgba[dst + 1] = cur[x * 3 + 1];
        rgba[dst + 2] = cur[x * 3 + 2];
        rgba[dst + 3] = 255;
      } else {
        rgba[dst] = rgba[dst + 1] = rgba[dst + 2] = cur[x];
        rgba[dst + 3] = 255;
      }
    }
  }
  return { width, height, rgba };
}

test('visionCore v2.12.0: recognizeStackCountFromRgba reads 39/39 slots exact on real PoE2 Currency screenshot (SDR, unbadged 72x72 & HDR)', () => {
  const fs = require('fs');
  const path = require('path');
  const imgPath = path.resolve(__dirname, '..', '..', 'public', 'assets', 'aistudio', 'image_9cf29905.png');
  assert.equal(fs.existsSync(imgPath), true, 'Expected real PoE2 screenshot image_9cf29905.png');

  const img = decodeTestPng(imgPath);
  const det = visionCore.detectOccupiedSlotsFromRgba(img.rgba, img.width, img.height);
  assert.equal(det.slots.length, 39);

  const expected = [
    100, 120, 29, 279, 78, 2, 55, 29, 7,
    105, 141, 4, 11, 40, 45,
    214, 64, 1, 24, 95, 63,
    118, 20, 58, 69,
    154, 5, 254,
    2, 4,
    1, 1, 2,
    8, 3, 13, 1, 4, 4,
  ];
  const actual = det.slots.map((box) => {
    const r = visionCore.recognizeStackCountFromRgba(img.rgba, img.width, img.height, box);
    assert.equal(r.needsOcrFallback, false, `Slot at (${box.x},${box.y}) should not need OCR fallback`);
    return r.quantity;
  });
  assert.deepEqual(actual, expected);

  // Unbadged live 72x72 slots (Orb of Annulment #5 = 2, Perfect Jeweller's Orb #8 = 7)
  const annul72 = visionCore.recognizeStackCountFromRgba(img.rgba, img.width, img.height, {
    ...det.slots[5],
    w: 72,
    h: 72,
  });
  assert.equal(annul72.quantity, 2, 'Unbadged 72x72 Orb of Annulment must read 2 (never 22)');
  assert.equal(annul72.needsOcrFallback, false);

  const perfJew72 = visionCore.recognizeStackCountFromRgba(img.rgba, img.width, img.height, {
    ...det.slots[8],
    w: 72,
    h: 72,
  });
  assert.equal(perfJew72.quantity, 7, 'Unbadged 72x72 Perfect Jeweller\'s Orb must read 7 (never 77)');
  assert.equal(perfJew72.needsOcrFallback, false);

  // HDR gamma=2.2 darkened -> Linear-to-sRGB recovered must still read 39/39 exact!
  const hdr = new Uint8ClampedArray(img.rgba.length);
  for (let i = 0; i < img.rgba.length; i += 4) {
    hdr[i] = Math.round(Math.pow(img.rgba[i] / 255, 2.2) * 255);
    hdr[i + 1] = Math.round(Math.pow(img.rgba[i + 1] / 255, 2.2) * 255);
    hdr[i + 2] = Math.round(Math.pow(img.rgba[i + 2] / 255, 2.2) * 255);
    hdr[i + 3] = 255;
  }
  const hdrDet = visionCore.detectOccupiedSlotsFromRgba(hdr, img.width, img.height);
  assert.equal(hdrDet.detectionPass, '1-linear-srgb-recovered');
  assert.equal(hdrDet.slots.length, 39);
  const hdrWork = hdrDet.recoveredRgba || hdr;
  const hdrActual = hdrDet.slots.map(
    (box) => visionCore.recognizeStackCountFromRgba(hdrWork, img.width, img.height, box).quantity
  );
  assert.deepEqual(hdrActual, expected);
});

test('visionCore v2.12.0: regression checks across real Currency, Expedition & Quad Tab screenshots', () => {
  const fs = require('fs');
  const path = require('path');
  const assetsDir = path.resolve(__dirname, '..', '..', 'public', 'assets', 'aistudio');

  // Currency screenshot #2: fixes Exalted 118 (was 18), Annulment 2 (was 22), Glassblower 49 (was 490)
  const ce4 = decodeTestPng(path.join(assetsDir, 'image_ce4d4df8.png'));
  const ce4Det = visionCore.detectOccupiedSlotsFromRgba(ce4.rgba, ce4.width, ce4.height);
  assert.equal(visionCore.recognizeStackCountFromRgba(ce4.rgba, ce4.width, ce4.height, ce4Det.slots[1]).quantity, 118);
  assert.equal(visionCore.recognizeStackCountFromRgba(ce4.rgba, ce4.width, ce4.height, ce4Det.slots[5]).quantity, 2);
  assert.equal(visionCore.recognizeStackCountFromRgba(ce4.rgba, ce4.width, ce4.height, ce4Det.slots[24]).quantity, 49);

  // Currency screenshot #3: fixes 117 (was 7), 113 (was 13), 119 (was 19), Glassblower 40 (was 400)
  const i11 = decodeTestPng(path.join(assetsDir, 'image_11887611.png'));
  const i11Det = visionCore.detectOccupiedSlotsFromRgba(i11.rgba, i11.width, i11.height);
  assert.equal(visionCore.recognizeStackCountFromRgba(i11.rgba, i11.width, i11.height, i11Det.slots[1]).quantity, 117);
  assert.equal(visionCore.recognizeStackCountFromRgba(i11.rgba, i11.width, i11.height, i11Det.slots[4]).quantity, 113);
  assert.equal(visionCore.recognizeStackCountFromRgba(i11.rgba, i11.width, i11.height, i11Det.slots[18]).quantity, 119);
  assert.equal(visionCore.recognizeStackCountFromRgba(i11.rgba, i11.width, i11.height, i11Det.slots[22]).quantity, 40);

  // Expedition screenshot: 10/10 exact (including 4-digit 3138)
  const exp = decodeTestPng(path.join(assetsDir, 'image_e361cc12.png'));
  const expDet = visionCore.detectOccupiedSlotsFromRgba(exp.rgba, exp.width, exp.height);
  const expActual = expDet.slots.map(
    (box) => visionCore.recognizeStackCountFromRgba(exp.rgba, exp.width, exp.height, box).quantity
  );
  assert.deepEqual(expActual, [2, 3138, 22, 6, 6, 2, 1, 1, 1, 1]);

  // Quad Tab screenshot: non-stackable items must stay quantity 1 with zero false OCR fallback
  const quad = decodeTestPng(path.join(assetsDir, 'image_a2db819a.png'));
  const quadDet = visionCore.detectOccupiedSlotsFromRgba(quad.rgba, quad.width, quad.height);
  assert.equal(quadDet.slots.length, 55);
  for (const box of quadDet.slots) {
    const r = visionCore.recognizeStackCountFromRgba(quad.rgba, quad.width, quad.height, box);
    assert.equal(r.quantity, 1);
    assert.equal(r.needsOcrFallback, false);
  }

  // Wiring guard: poe2Vision.js must call recognizeStackCountFromRgba directly and gate Tesseract on needsOcrFallback
  const visionJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'poe2Vision.js'), 'utf8');
  assert.equal(/vc\.recognizeStackCountFromRgba\(rgba,\s*W,\s*H,\s*box\)/.test(visionJs), true);
  assert.equal(/recognized\.needsOcrFallback/.test(visionJs), true);
});

// =========================================================================
// 14. v2.12.1 Upgrades: Terminal-Free Windows 11 Portable Relaunch
//     (Fixes hanging black Windows Terminal window titled `find /I "<pid>"`)
// =========================================================================
test('updater v2.12.1: schedulePortableRelaunch spawns Portable .exe directly with zero cmd.exe/tasklist/find hang', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');

  const tmpExe = path.join(os.tmpdir(), `exilelens-dummy-${Date.now()}.exe`);
  fs.writeFileSync(tmpExe, Buffer.from([0x4d, 0x5a, 0x90, 0x00]));
  try {
    const calls = [];
    let unrefCalled = false;
    const ok = updater.schedulePortableRelaunch({
      targetExePath: tmpExe,
      platform: 'win32',
      spawnImpl: (cmd, args, opts) => {
        calls.push({ cmd, args, opts });
        return { unref: () => { unrefCalled = true; } };
      },
    });
    assert.equal(ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, path.resolve(tmpExe), 'Must spawn Portable GUI .exe directly, never cmd.exe');
    assert.deepEqual(calls[0].args, []);
    assert.equal(calls[0].opts.detached, true);
    assert.equal(calls[0].opts.stdio, 'ignore');
    assert.equal(calls[0].opts.shell, false);
    assert.equal(unrefCalled, true);

    const vbs = updater.buildSilentSwapVbs('C:\\Apps\\ExileLens.exe.update.tmp', 'C:\\Apps\\ExileLens.exe');
    assert.equal(/For i = 1 To 40/.test(vbs), true, 'Swap loop must be strictly bounded');
    assert.equal(/fso\.DeleteFile WScript\.ScriptFullName/.test(vbs), true, 'Swap script must self-delete');
    assert.equal(/tasklist|find \/I|cmd\.exe|timeout \/t/i.test(vbs), false, 'VBS must never invoke console commands');

    const updaterSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'updater.cjs'), 'utf8');
    assert.equal(/spawn\(\s*['"]cmd\.exe['"]/.test(updaterSrc), false, 'updater.cjs must never spawn cmd.exe');
    assert.equal(/tasklist\s+\/FI/i.test(updaterSrc), false, 'updater.cjs must never run tasklist /FI');
    assert.equal(/find\s+\/I/i.test(updaterSrc), false, 'updater.cjs must never pipe into find /I');
  } finally {
    fs.rmSync(tmpExe, { force: true });
  }
});

// =========================================================================
// 15. v2.13.0 Upgrades: Optional Summary Button, Zero-Ghost Tab/Close
//     Detection, Overlaid-Slot Watcher & 20 FPS / Zero-PNG Speedups
// =========================================================================
test('visionCore v2.13.0: haveOverlaidSlotsChanged catches sparse tab switch & dark-map close on frame 1 while ignoring localized hover tooltips', () => {
  const w = 64;
  const h = 64;
  // Simulate a sparse stash tab with 3 bright currency items on a dark background (using real xPct/yPct/wPct/hPct format)
  const baseBuf = createCanvasBuffer(w, h, [14, 15, 22, 255]);
  const items = [
    { xPct: 10, yPct: 10, wPct: 14, hPct: 14 },
    { xPct: 42, yPct: 12, wPct: 14, hPct: 14 },
    { xPct: 74, yPct: 14, wPct: 14, hPct: 14 },
  ];
  for (const it of items) {
    paintSlot(
      baseBuf,
      w,
      h,
      Math.round((it.xPct / 100) * w),
      Math.round((it.yPct / 100) * h),
      Math.round((it.wPct / 100) * w),
      Math.round((it.hPct / 100) * h),
      [18, 22, 54],
      [215, 175, 92]
    );
  }

  // Case 1: Identical frame (with only bottom price tags drawn at y > 72% of each slot) -> NO change!
  const withTags = new Uint8ClampedArray(baseBuf);
  for (const it of items) {
    const x0 = Math.round((it.xPct / 100) * w);
    const yTag = Math.round(((it.yPct + it.hPct * 0.78) / 100) * h);
    const sw = Math.round((it.wPct / 100) * w);
    const sh = Math.max(1, Math.round(((it.hPct * 0.22) / 100) * h));
    for (let y = yTag; y < Math.min(h, yTag + sh); y++) {
      for (let x = x0; x < Math.min(w, x0 + sw); x++) {
        const k = (y * w + x) * 4;
        withTags[k] = 240;
        withTags[k + 1] = 210;
        withTags[k + 2] = 120;
      }
    }
  }
  const sameCheck = visionCore.haveOverlaidSlotsChanged(withTags, w, h, 'rgba', baseBuf, items);
  assert.equal(sameCheck.slotsChanged, false, 'Our own bottom price tags must NOT trigger slotChanged');

  // Case 2: Hover tooltip covering ONLY 1 of 3 items -> NO change (zero flicker!)
  const hoverOne = new Uint8ClampedArray(baseBuf);
  paintSlot(hoverOne, w, h, 6, 6, 9, 9, [8, 8, 10], [18, 18, 22]);
  const hoverCheck = visionCore.haveOverlaidSlotsChanged(hoverOne, w, h, 'rgba', baseBuf, items);
  assert.equal(hoverCheck.slotsChanged, false, 'Hovering a single slot must NOT trigger slotChanged');

  // Case 3: Switched to an empty dark tab (all 3 items vanished!) -> INSTANT slotChanged === true!
  const emptyTab = createCanvasBuffer(w, h, [14, 15, 22, 255]);
  const emptyCheck = visionCore.haveOverlaidSlotsChanged(emptyTab, w, h, 'rgba', baseBuf, items);
  assert.equal(emptyCheck.slotsChanged, true, 'Switching from 3-item tab to empty tab must trigger instant hide');
  assert.equal(emptyCheck.changedCount, 3);

  // Case 4: Mixed-resolution BGRA thumbnail (e.g. thumb-fallback 96x96) vs 64x64 RGBA baseBuf
  const emptyBgra96 = createCanvasBuffer(96, 96, [22, 15, 14, 255]);
  const mixedCheck = visionCore.haveOverlaidSlotsChanged(emptyBgra96, 96, 96, 'bgra', baseBuf, items);
  assert.equal(mixedCheck.slotsChanged, true, 'BGRA thumb-fallback must also catch empty-tab switch cleanly');
});

test('v2.13.0 architecture: optional Summary button (autoShow off by default), zero-ghost epoch guards, 20 FPS watcher & zero-PNG BGRA capture', () => {
  const fs = require('fs');
  const path = require('path');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.cjs'), 'utf8');
  const controlSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'control.html'), 'utf8');
  const scannerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');
  const visionJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'poe2Vision.js'), 'utf8');

  // Optional Summary by default + explicit toggle button & auto-show checkbox
  assert.equal(/summaryAutoShow:\s*false/.test(mainSrc), true, 'summaryAutoShow must default to false');
  assert.equal(/exilelens:toggle-summary-autoshow/.test(mainSrc), true, 'main.cjs must expose toggle-summary-autoshow IPC');
  assert.equal(/toggleSummaryAutoShow/.test(preloadSrc), true, 'preload.cjs must expose toggleSummaryAutoShow');
  assert.equal(/Summary einblenden/.test(controlSrc) && /Summary ausblenden/.test(controlSrc), true, 'control.html must toggle Summary einblenden/ausblenden');
  assert.equal(/summaryAutoShowCheck/.test(controlSrc), true, 'control.html must provide optional auto-show checkbox');

  // Zero-ghost-numbers epoch & immediate clearing
  assert.equal(/let overlayEpoch\s*=\s*0/.test(mainSrc), true, 'main.cjs must track overlayEpoch');
  assert.equal(/result\.scanEpoch\s*!==\s*overlayEpoch/.test(mainSrc), true, 'commit-local-scan must discard stale scanEpoch');
  assert.equal(/restoreCachedTab/.test(mainSrc) && /restoreCachedTab/.test(scannerSrc), true, 'report-stash-visibility must gate cached tab restore');
  assert.equal(/haveOverlaidSlotsChanged/.test(scannerSrc), true, 'scanner.html must watch overlaid item slots for instant hide');
  assert.equal(/isLiveFrameStillMatching/.test(scannerSrc), true, 'scanner.html must verify live GPU frame right before commit');
  assert.equal(/verifyOpenBeforeCommit/.test(scannerSrc), true, 'scanner.html must verify real stash panel on auto tab-switch scans');

  // 20 FPS watcher & zero-PNG raw BGRA capture pipeline
  assert.equal(/maxFrameRate:\s*20/.test(scannerSrc), true, 'scanner.html must capture GPU frames at 20 FPS');
  assert.equal(/setInterval\(watchStashTick,\s*50\)/.test(scannerSrc), true, 'scanner.html must tick every 50 ms');
  assert.equal(/format:\s*'bgra'/.test(mainSrc) && /bgraToRgba/.test(scannerSrc), true, 'capture-roi-native must transfer raw BGRA without PNG encode');
  assert.equal(/imageOrDataUrl\s*&&\s*imageOrDataUrl\.rgba/.test(visionJs), true, 'poe2Vision.js must accept raw RGBA objects directly');
});

test('v2.13.1 regression: strict same-pipeline watcher baseline prevents premature overlay vanish on HDR/YUV & DPI systems', () => {
  const fs = require('fs');
  const path = require('path');
  const scannerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');

  // scanner.html must NEVER compare live VideoFrame against captureRoiNative's cleanWatchBuf
  assert.equal(/lastCleanWatchBuf/.test(scannerSrc), false, 'scanner.html must NOT use cross-pipeline lastCleanWatchBuf');
  assert.equal(/lastPostOverlayBuf/.test(scannerSrc), true, 'scanner.html must compare against same-pipeline lastPostOverlayBuf');
  assert.equal(/preScanWatchSig/.test(scannerSrc), true, 'isLiveFrameStillMatching must compare against same-pipeline preScanWatchSig');
  assert.equal(/if\s*\(forceShowOverlay\)\s*\{\s*reportedStashOpen\s*=\s*true;/.test(scannerSrc), true, 'manual scan must sync reportedStashOpen = true');

  // main.cjs must verify exact BGRA bitmap byte-length before zero-PNG transfer
  assert.equal(/bgra\.length\s*===\s*bw\s*\*\s*bh\s*\*\s*4/.test(mainSrc), true, 'capture-roi-native must validate exact BGRA byte length');

  // Shimmer / YUV jitter tolerance: +/-8 RGB noise on dark items must NOT trigger slotChanged
  const w = 64;
  const h = 64;
  const baseBuf = createCanvasBuffer(w, h, [14, 15, 22, 255]);
  const items = [
    { xPct: 10, yPct: 10, wPct: 14, hPct: 14 },
    { xPct: 42, yPct: 12, wPct: 14, hPct: 14 },
    { xPct: 74, yPct: 14, wPct: 14, hPct: 14 },
  ];
  for (const it of items) {
    paintSlot(
      baseBuf,
      w,
      h,
      Math.round((it.xPct / 100) * w),
      Math.round((it.yPct / 100) * h),
      Math.round((it.wPct / 100) * w),
      Math.round((it.hPct / 100) * h),
      [18, 22, 54],
      [180, 145, 78]
    );
  }
  const jittered = new Uint8ClampedArray(baseBuf);
  for (let i = 0; i < jittered.length; i += 4) {
    jittered[i] = Math.min(255, jittered[i] + 6);
    jittered[i + 1] = Math.max(0, jittered[i + 1] - 5);
    jittered[i + 2] = Math.min(255, jittered[i + 2] + 6);
  }
  const jitterRes = visionCore.haveOverlaidSlotsChanged(jittered, w, h, 'rgba', baseBuf, items, 'rgba', w, h);
  assert.equal(jitterRes.slotsChanged, false, 'Minor YUV/shimmer jitter must NOT hide the overlay');
});

// =========================================================================
// 16. v2.14.0 Upgrades: Sustainable Multi-Layer False-Positive Elimination
//     (Fixes Xibaqua's Rending, Doedre's Undoing, Origin Spark & unlisted items)
// =========================================================================
test('visionCore v2.14.0: isCategoryCompatibleWithStackCount strictly blocks non-stackable categories on stacked slots (>= 2)', () => {
  // Stacked slot (13x red shard in Currency Tab) must NEVER match LineageSupportGems (e.g. Xibaqua's Rending)
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('LineageSupportGems', 13, true), false);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('LineageSupportGems', 2, true), false);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('UniqueJewels', 4, true), false);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('UniqueFlasks', 2, true), false);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('UniqueCharms', 3, true), false);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('UniqueTablets', 2, true), false);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('PrecursorTablets', 5, true), false);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('UncutGems', 2, true), false);

  // Quantity 1 (or no digits) allows non-stackable items normally
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('LineageSupportGems', 1, false), true);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('LineageSupportGems', 1, true), true);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('UniqueFlasks', 1, false), true);

  // Genuine stackable categories allow any stack count
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('Currency', 124, true), true);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('Fragments', 87, true), true);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('Breach', 515, true), true);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('Essences', 20, true), true);
  assert.equal(visionCore.isCategoryCompatibleWithStackCount('Delirium', 28, true), true);
});

test('visionCore v2.14.0: computeForegroundColorSignature & evaluateColorCompatibility reject wrong-colored false matches while staying HDR brightness-invariant', () => {
  const mkPatch = (r, g, b) => {
    const buf = new Uint8ClampedArray(16 * 4);
    const offs = [];
    for (let i = 0; i < 16; i++) {
      const k = i * 4;
      buf[k] = r;
      buf[k + 1] = g;
      buf[k + 2] = b;
      buf[k + 3] = 255;
      offs.push(k);
    }
    return visionCore.computeForegroundColorSignature(buf, offs, 0);
  };

  // True match with HDR brightness shift (0.65x darker Vaal Orb red vs template red) -> compatible!
  const slotRedDark = mkPatch(92, 33, 23);
  const tplRed = mkPatch(142, 50, 35);
  const sameColor = visionCore.evaluateColorCompatibility(slotRedDark, tplRed, { matchesConsensusTab: true });
  assert.equal(sameColor.compatible, true, 'Brightness-scaled same hue must remain compatible');
  assert.ok(sameColor.chromaDist < 0.03);

  // False match: Crimson red shard [74, 35, 35] vs blue-slate Xibaqua's Rending [55, 72, 96] -> REJECTED!
  const redShard = mkPatch(74, 35, 35);
  const blueGem = mkPatch(55, 72, 96);
  const wrongColor = visionCore.evaluateColorCompatibility(redShard, blueGem, { matchesConsensusTab: false });
  assert.equal(wrongColor.compatible, false, 'Red shard vs blue gem must be strictly rejected');
  assert.ok(wrongColor.chromaDist > 0.35);

  // False match: Green/red scroll [48, 18, 31] vs bright orange-red Essence [94, 41, 44] -> REJECTED!
  const darkPurpleRed = mkPatch(48, 18, 31);
  const brightOrange = mkPatch(110, 82, 42);
  const mismatch2 = visionCore.evaluateColorCompatibility(darkPurpleRed, brightOrange, { matchesConsensusTab: false });
  assert.equal(mismatch2.compatible, false, 'Purple-red vs orange-gold must be rejected');
});

test('visionCore v2.14.0: buildNormalizedGradientVector separates true icon edges from same-colored radial blobs (Origin Spark defense)', () => {
  const S = 24;
  const coords = [];
  for (let y = 2; y < S - 2; y++) {
    for (let x = 2; x < S - 2; x++) coords.push([x, y]);
  }
  const mkImg = (fn) => {
    const buf = new Uint8ClampedArray(S * S * 4);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const [r, g, b] = fn(x, y);
        const k = (y * S + x) * 4;
        buf[k] = r;
        buf[k + 1] = g;
        buf[k + 2] = b;
        buf[k + 3] = 255;
      }
    }
    return buf;
  };

  // Golden radial spark (smooth radial falloff like Origin Spark)
  const radialSpark = mkImg((x, y) => {
    const d = Math.hypot(x - 11.5, y - 11.5);
    const v = Math.max(15, Math.round(230 * Math.exp(-(d * d) / 28)));
    return [v, Math.round(v * 0.72), Math.round(v * 0.25)];
  });
  // Golden checkerboard/ring item (same golden color, totally different sharp internal artwork!)
  const ringArt = mkImg((x, y) => {
    const d = Math.hypot(x - 11.5, y - 11.5);
    const onRing = Math.abs(d - 6.5) <= 1.8 || (Math.abs(x - 11.5) < 1.5 && y < 7);
    const v = onRing ? 225 : 22;
    return [v, Math.round(v * 0.72), Math.round(v * 0.25)];
  });

  const gSpark = visionCore.buildNormalizedGradientVector(radialSpark, S, S, coords, 0, 0);
  const gSparkSame = visionCore.buildNormalizedGradientVector(radialSpark, S, S, coords, 0, 0);
  const gRing = visionCore.buildNormalizedGradientVector(ringArt, S, S, coords, 0, 0);

  assert.ok(visionCore.dotProduct(gSpark, gSparkSame) > 0.99, 'Identical artwork must have ~1.0 gradient score');
  assert.ok(
    visionCore.dotProduct(gSpark, gRing) < 0.25,
    'Same-colored ring vs radial spark must have low 2D edge-gradient correlation'
  );
});

test('visionCore v2.14.0: evaluateTemplateMatchConfidence rejects false matches (Xibaqua, Doedre, Origin Spark blobs) while accepting genuine PoE2 items', () => {
  // 1. False match: Xibaqua's Rending (color mismatch + mediocre score + low grad)
  assert.equal(
    visionCore.evaluateTemplateMatchConfidence({
      fgScore: 0.591,
      fullScore: 0.583,
      gradScore: 0.364,
      rawScore: 0.542,
      rawMargin: 0.053,
      chromaDist: 0.34,
      colorCompatible: false,
      matchesConsensusTab: false,
    }).accepted,
    false
  );

  // 2. False match: Same-colored golden ring falsely scoring 0.62 RGB against Origin Spark but low edge-gradient (0.28)
  assert.equal(
    visionCore.evaluateTemplateMatchConfidence({
      fgScore: 0.61,
      fullScore: 0.65,
      gradScore: 0.28,
      rawScore: 0.56,
      rawMargin: 0.06,
      chromaDist: 0.07,
      colorCompatible: true,
      matchesConsensusTab: false,
    }).accepted,
    false
  );

  // 3. False match: Unlisted bottom-row item at old leaky 0.58 / low margin 0.02
  assert.equal(
    visionCore.evaluateTemplateMatchConfidence({
      fgScore: 0.58,
      fullScore: 0.60,
      gradScore: 0.31,
      rawScore: 0.534,
      rawMargin: 0.02,
      chromaDist: 0.14,
      colorCompatible: true,
      matchesConsensusTab: false,
    }).accepted,
    false
  );

  // 4. Genuine item in Special Tab (Ritual Omen of Sinistral Annulment: high margin, crisp edges, exact color)
  assert.equal(
    visionCore.evaluateTemplateMatchConfidence({
      fgScore: 0.474,
      fullScore: 0.509,
      gradScore: 0.47,
      rawScore: 0.487,
      rawMargin: 0.156,
      chromaDist: 0.007,
      colorCompatible: true,
      matchesConsensusTab: true,
    }).accepted,
    true
  );

  // 5. Genuine foreign item in Normal/Dump Tab (Divine Orb: strong fg, full, grad, color)
  assert.equal(
    visionCore.evaluateTemplateMatchConfidence({
      fgScore: 0.68,
      fullScore: 0.76,
      gradScore: 0.58,
      rawScore: 0.69,
      rawMargin: 0.22,
      chromaDist: 0.037,
      colorCompatible: true,
      matchesConsensusTab: false,
    }).accepted,
    true
  );

  // Wiring guard: poe2Vision.js must call all v2.14.0 gates and cache schema version must be >= 6
  const fs = require('fs');
  const path = require('path');
  const visionJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'poe2Vision.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');
  assert.equal(/vc\.buildNormalizedGradientVector/.test(visionJs), true);
  assert.equal(/vc\.computeForegroundColorSignature/.test(visionJs), true);
  assert.equal(/vc\.evaluateColorCompatibility/.test(visionJs), true);
  assert.equal(/vc\.evaluateTemplateMatchConfidence/.test(visionJs), true);
  assert.equal(/vc\.isCategoryCompatibleWithStackCount/.test(visionJs), true);
  assert.equal(/TABS_CACHE_SCHEMA_VERSION\s*=\s*6/.test(mainJs), true);
});

// =========================================================================
// 17. v2.15.0 Upgrades: Hover-Hide Permanent Disappearance Fix +
//     2nd ROI Region for PoE2 Ritual Altar Window (Combat-Safe & Isolated)
// =========================================================================
test('visionCore v2.15.0: evaluateOverlayRecoveryState guarantees transient hover-hide or mid-scan abort ALWAYS restores', () => {
  // Hover tooltip triggered instant-hide while stash stayed open, then mouse moved away -> MUST restore!
  const recovered = visionCore.evaluateOverlayRecoveryState({
    reportedOpen: true,
    hasVisibleTags: false,
    isTemporarilyHidden: true,
    committedItemCount: 14,
    tabChanged: false,
    slotChanged: false,
  });
  assert.equal(recovered.shouldRestore, true);
  assert.equal(recovered.reason, 'transient-hide-recovered');

  // Overlay tags cleared while panel still open & matching baseline -> MUST restore!
  const silentBlank = visionCore.evaluateOverlayRecoveryState({
    reportedOpen: true,
    hasVisibleTags: false,
    isTemporarilyHidden: false,
    committedItemCount: 8,
    tabChanged: false,
    slotChanged: false,
  });
  assert.equal(silentBlank.shouldRestore, true);

  // Panel closed -> NEVER restore
  assert.equal(
    visionCore.evaluateOverlayRecoveryState({
      reportedOpen: false,
      hasVisibleTags: false,
      isTemporarilyHidden: true,
      committedItemCount: 14,
      tabChanged: false,
      slotChanged: false,
    }).shouldRestore,
    false
  );

  // Tab actively switched -> wait for rescan, do NOT restore stale tags
  assert.equal(
    visionCore.evaluateOverlayRecoveryState({
      reportedOpen: true,
      hasVisibleTags: false,
      isTemporarilyHidden: true,
      committedItemCount: 14,
      tabChanged: true,
      slotChanged: false,
    }).shouldRestore,
    false
  );

  // Empty tab (0 items) -> nothing to restore
  assert.equal(
    visionCore.evaluateOverlayRecoveryState({
      reportedOpen: true,
      hasVisibleTags: false,
      isTemporarilyHidden: true,
      committedItemCount: 0,
      tabChanged: false,
      slotChanged: false,
    }).shouldRestore,
    false
  );

  // Already visible -> no redundant IPC
  assert.equal(
    visionCore.evaluateOverlayRecoveryState({
      reportedOpen: true,
      hasVisibleTags: true,
      isTemporarilyHidden: false,
      committedItemCount: 14,
      tabChanged: false,
      slotChanged: false,
    }).shouldRestore,
    false
  );
});

test('visionCore v2.15.0: tooltip-occluded Stash stays valid under allowTooltipTolerance & Ritual verifier stays combat-safe', () => {
  const fs = require('fs');
  const path = require('path');
  const imgPath = path.resolve(__dirname, '..', '..', 'public', 'assets', 'aistudio', 'image_9cf29905.png');
  assert.equal(fs.existsSync(imgPath), true);
  const img = decodeTestPng(imgPath);

  // Paint a large simulated PoE2 item hover tooltip (bright gold header + dark body + white/blue mods)
  // covering ~32% of the Stash ROI including one edge, which previously caused verifyStashPanelFromRgba to fail!
  const withTooltip = new Uint8ClampedArray(img.rgba);
  const tx0 = Math.floor(img.width * 0.56);
  const tx1 = Math.floor(img.width * 0.98);
  const ty0 = Math.floor(img.height * 0.04);
  const ty1 = Math.floor(img.height * 0.68);
  for (let y = ty0; y < ty1; y++) {
    for (let x = tx0; x < tx1; x++) {
      const k = (y * img.width + x) * 4;
      const isHeader = y < ty0 + 36;
      const isTextStripe = !isHeader && y % 9 < 3 && x > tx0 + 18 && x < tx1 - 18;
      if (isHeader) {
        withTooltip[k] = 195;
        withTooltip[k + 1] = 158;
        withTooltip[k + 2] = 88;
      } else if (isTextStripe) {
        withTooltip[k] = 155;
        withTooltip[k + 1] = 175;
        withTooltip[k + 2] = 245;
      } else {
        withTooltip[k] = 14;
        withTooltip[k + 1] = 15;
        withTooltip[k + 2] = 22;
      }
      withTooltip[k + 3] = 255;
    }
  }

  const tooltipCheck = visionCore.verifyStashPanelFromRgba(withTooltip, img.width, img.height, {
    allowTooltipTolerance: true,
  });
  assert.equal(
    tooltipCheck.isRealStash,
    true,
    `Tooltip-covered Stash Tab must still verify under allowTooltipTolerance (reason: ${tooltipCheck.reason})`
  );

  // Authentic PoE2 panel with indigo slots passes verifyRitualPanelFromRgba AND always enforces item match confirm
  const ritualValid = visionCore.verifyRitualPanelFromRgba(img.rgba, img.width, img.height);
  assert.equal(ritualValid.isRealRitual, true);
  assert.equal(ritualValid.needsItemMatchConfirm, true, 'Ritual MUST always require >= 1 real poe.ninja item match');
  assert.ok(ritualValid.slotsCount >= 1);

  // Synthetic dark chaotic 3D combat scene (no 2D UI frame, no indigo slots) MUST be rejected by verifyRitualPanelFromRgba
  const cw = 320;
  const ch = 320;
  const combatRgba = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const k = (y * cw + x) * 4;
      const wave = Math.sin(x * 0.13 + y * 0.09) * Math.cos(x * 0.05 - y * 0.11);
      const fire = x > 110 && x < 170 && y > 100 && y < 160;
      combatRgba[k] = fire ? 220 : Math.max(0, Math.min(255, Math.round(28 + wave * 20)));
      combatRgba[k + 1] = fire ? 90 : Math.max(0, Math.min(255, Math.round(22 + wave * 15)));
      combatRgba[k + 2] = fire ? 25 : Math.max(0, Math.min(255, Math.round(20 + wave * 14)));
      combatRgba[k + 3] = 255;
    }
  }
  const ritualCombat = visionCore.verifyRitualPanelFromRgba(combatRgba, cw, ch);
  assert.equal(ritualCombat.isRealRitual, false, 'Dark map combat with fireballs must NEVER open Ritual overlay');
});

test('v2.15.0 architecture: hover-hide in-place recovery + 2nd Ritual ROI wiring & strict tabsCache isolation', () => {
  const fs = require('fs');
  const path = require('path');
  const readSrc = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

  const mainJs = readSrc('main.cjs');
  const preloadJs = readSrc('preload.cjs');
  const scannerHtml = readSrc('scanner.html');
  const overlayHtml = readSrc('overlay.html');
  const roiSelectorHtml = readSrc('roi-selector.html');
  const controlHtml = readSrc('control.html');

  // 1. Hover-hide recovery wiring
  assert.equal(/vc\.evaluateOverlayRecoveryState/.test(scannerHtml), true, 'scanner.html must invoke evaluateOverlayRecoveryState');
  assert.equal(/allowTooltipTolerance:\s*true/.test(scannerHtml), true, 'scanner.html must use allowTooltipTolerance during open tab-switch checks');
  assert.equal(
    /overlayCaptureMuted\s*\|\|\s*liveOverlayItems\.length\s*===\s*0/.test(mainJs),
    true,
    'main.cjs report-stash-visibility must restore cached overlay even when stashOpen stayed true'
  );

  // 2. 2nd Ritual ROI full end-to-end wiring
  assert.equal(/exilelens:report-ritual-visibility/.test(mainJs) && /reportRitualVisibility/.test(preloadJs), true);
  assert.equal(/exilelens:commit-ritual-scan/.test(mainJs) && /commitRitualScan/.test(preloadJs), true);
  assert.equal(/exilelens:clear-ritual-roi/.test(mainJs) && /clearRitualRoi/.test(preloadJs), true);
  assert.equal(/exilelens:toggle-ritual-enabled/.test(mainJs) && /toggleRitualEnabled/.test(preloadJs), true);
  assert.equal(/exilelens:trigger-ritual-scan/.test(mainJs) && /triggerRitualScan/.test(preloadJs), true);

  // 3. Strict Ritual isolation from Stash tabsCache & Summary
  const commitRitualMatch = mainJs.match(/ipcMain\.handle\('exilelens:commit-ritual-scan'[\s\S]*?\n\}\);/);
  assert.ok(commitRitualMatch, 'main.cjs must define exilelens:commit-ritual-scan');
  assert.equal(/tabsCache/.test(commitRitualMatch[0]), false, 'commit-ritual-scan must NEVER mutate tabsCache');
  assert.equal(/persistTabsCache/.test(commitRitualMatch[0]), false, 'commit-ritual-scan must NEVER write tabs-cache.json');

  // 4. Overlay dual-zone independent DOM layers & zone-aware instant-hide
  assert.equal(/id="slots"/.test(overlayHtml) && /id="ritual-slots"/.test(overlayHtml), true);
  assert.equal(/zone === 'ritual'/.test(overlayHtml), true);

  // 5. ROI selector & Control Panel Ritual UI
  assert.equal(/target === 'ritual'|params\.get\('target'\) === 'ritual'/.test(roiSelectorHtml), true);
  assert.equal(/id="ritualRoiBtn"/.test(controlHtml) && /id="ritualScanBtn"/.test(controlHtml) && /id="ritualEnabledCheck"/.test(controlHtml), true);
  assert.equal(/async function watchRitualStep/.test(scannerHtml), true);
});

// =========================================================================
// 18. v2.16.0 Upgrades: Performance, Reliability, Usability & Hardening
//     (Lazy gradients, parallel icon decode, slim UI IPC, single-instance
//      lock, atomic writes, offline auto-retry, cross-tab search, clipboard
//      export, minDisplayDivine filter, & BrowserWindow/icon hardening)
// =========================================================================
test('summary v2.16.0: formatSummaryClipboardText & searchItemsAcrossTabs produce exact German output and multi-token search results', () => {
  const tabsCache = {
    currency: {
      tabId: 'currency',
      label: 'Currency Tab',
      subTabs: {
        Standard: {
          items: [
            { name: 'Divine Orb', category: 'Currency', quantity: 14, unitChaosValue: 100, totalChaosValue: 1400 },
            { name: 'Orb of Annulment', category: 'Currency', quantity: 5, unitChaosValue: 40, totalChaosValue: 200 },
          ],
        },
      },
    },
    ritual: {
      tabId: 'ritual',
      label: 'Ritual Tab',
      subTabs: {
        'Omens & Audience': {
          items: [
            { name: 'Omen of Whittling', category: 'Ritual', quantity: 2, unitChaosValue: 250, totalChaosValue: 500 },
          ],
        },
      },
    },
    breach: {
      tabId: 'breach',
      label: 'Breach Tab',
      subTabs: {
        'Catalysts & Splinters': {
          items: [
            { name: 'Reaver Catalyst', category: 'Breach', quantity: 10, unitChaosValue: 30, totalChaosValue: 300 },
          ],
        },
      },
    },
  };

  const sum = summary.buildOverOneDivineSummary(tabsCache, 100);
  const clip = summary.formatSummaryClipboardText(sum, 'Conquerors of Wraeclast');
  assert.equal(clip.includes('ExileLens PoE2 Stash Summary (Conquerors of Wraeclast)'), true);
  assert.equal(clip.includes('Gesamtwert: 24,00 div (3 Tabs · 4 Items)'), true);
  assert.equal(clip.includes('1. Divine Orb (14x) — 14,00 div [Currency Tab]'), true);
  assert.equal(clip.includes('2. Omen of Whittling (2x) — 5,00 div [Ritual Tab · Omens & Audience]'), true);

  // Empty stash summary formatting
  const emptyClip = summary.formatSummaryClipboardText(summary.buildOverOneDivineSummary({}, 100), 'Standard');
  assert.equal(emptyClip.includes('Noch keine Stash-Tabs erfasst.'), true);

  // Cross-tab search: single token, multi-token, and tab-name match
  const annulHits = summary.searchItemsAcrossTabs(tabsCache, 'annul', 100);
  assert.equal(annulHits.length, 1);
  assert.equal(annulHits[0].name, 'Orb of Annulment');
  assert.equal(annulHits[0].locationLabel, 'Currency Tab');
  assert.equal(annulHits[0].totalDivineValue, 2);

  const omenHits = summary.searchItemsAcrossTabs(tabsCache, 'whittling ritual', 100);
  assert.equal(omenHits.length, 1);
  assert.equal(omenHits[0].name, 'Omen of Whittling');

  const emptySearch = summary.searchItemsAcrossTabs(tabsCache, '   ', 100);
  assert.deepEqual(emptySearch, []);
});

test('v2.16.0 architecture: performance (lazy gradients, reusable canvases, slim IPC), reliability (single-instance, atomic writes, offline retry, VideoFrame guard) & usability controls', () => {
  const fs = require('fs');
  const path = require('path');
  const readSrc = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

  const mainJs = readSrc('main.cjs');
  const preloadJs = readSrc('preload.cjs');
  const visionJs = readSrc('poe2Vision.js');
  const scannerHtml = readSrc('scanner.html');
  const overlayHtml = readSrc('overlay.html');
  const summaryHtml = readSrc('summary.html');
  const controlHtml = readSrc('control.html');
  const serverTs = fs.readFileSync(path.join(__dirname, '..', '..', 'server.ts'), 'utf8');

  // Performance upgrades
  assert.equal(/getSharedWorkCanvas/.test(visionJs) && (/getSharedSlotCanvases/.test(visionJs) || /getSharedSqCtx/.test(visionJs)), true, 'poe2Vision.js must reuse persistent canvases');
  assert.equal(/decodedImgs = await Promise\.all/.test(visionJs), true, 'poe2Vision.js must decode icon batches in parallel');
  assert.equal(/if \(!useQuadMask && bestFg >= 0\.2[24]\)/.test(visionJs) && /if \(!gv\)/.test(visionJs), true, 'poe2Vision.js must compute shifted gradients lazily');
  assert.equal(/buildSlimPriceCache/.test(mainJs) && /includeFullPrices:\s*false/.test(mainJs), true, 'main.cjs must send slim price metadata to UI windows');
  assert.equal(/watchCanvas/.test(scannerHtml), false, 'scanner.html must remove dead unused watchCanvas');

  // Reliability & security upgrades
  assert.equal(/app\.requestSingleInstanceLock\(\)/.test(mainJs), true, 'main.cjs must enforce single-instance lock');
  assert.equal(/fs\.renameSync\(tmpPath,\s*filePath\)/.test(mainJs), true, 'writeJsonSafe must perform atomic temp-file rename');
  assert.equal(/retryDelaysMs\s*=\s*\[20_000,\s*60_000,\s*180_000\]/.test(mainJs), true, 'main.cjs must auto-retry poe.ninja after transient startup failure');
  assert.equal(/hardenLocalWindow/.test(mainJs) && /setWindowOpenHandler/.test(mainJs), true, 'main.cjs must harden local BrowserWindows against popups/external nav');
  assert.equal(/pendingIconFetches/.test(mainJs) && /MAX_ICON_BYTES/.test(mainJs) && /MAX_SCREENSHOT_BYTES/.test(mainJs), true, 'main.cjs must deduplicate icon fetches and enforce byte caps');
  assert.equal(/track\.onended/.test(scannerHtml) && /streamReconnectAttempts/.test(scannerHtml), true, 'scanner.html must auto-reconnect ended DWM video tracks');
  assert.equal(/finalValidPath/.test(serverTs) && /413/.test(serverTs), true, 'server.ts /api/preview-icon must re-validate redirect hosts and cap size');

  // Usability upgrades
  assert.equal(/exilelens:set-min-display-divine/.test(mainJs) && /setMinDisplayDivine/.test(preloadJs), true);
  assert.equal(/exilelens:toggle-overlay-enabled/.test(mainJs) && /toggleOverlayEnabled/.test(preloadJs), true);
  assert.equal(/exilelens:reset-summary-position/.test(mainJs) && /resetSummaryPosition/.test(preloadJs), true);
  assert.equal(/filterItemsByMinDivine/.test(overlayHtml), true, 'overlay.html must filter live tags by config.minDisplayDivine');
  assert.equal(/id="copyBtn"/.test(summaryHtml) && /formatSummaryClipboardText/.test(summaryHtml), true, 'summary.html must include Copy button wired to summary.cjs');
  assert.equal(
    /id="itemSearchInput"/.test(controlHtml) &&
      /id="minDisplaySelect"/.test(controlHtml) &&
      /id="overlayToggleBtn"/.test(controlHtml) &&
      /id="resetSummaryPosBtn"/.test(controlHtml),
    true,
    'control.html must render cross-tab search, min-value filter, overlay toggle, and summary center button'
  );
});

// =========================================================================
// 19. v2.17.0 Upgrades: Session Profit Tracker, League Selector, Relaunch
//     Lock Release, Lazy Capture Preview, 3-Tier Overlay & ROI Guides
// =========================================================================
test('summary v2.17.0: computeSessionDelta accurately tracks profit, loss, div/h rate, and clipboard export integration', () => {
  const sum = {
    grandTotalDivine: 48.5,
    overOneDivTotalDivine: 32.0,
    overOneDivItems: [{ name: 'Divine Orb', quantity: 32, totalDivine: 32.0, tabs: ['Currency Tab'] }],
    displayItems: [{ name: 'Divine Orb', quantity: 32, totalDivine: 32.0, tabs: ['Currency Tab'] }],
    scannedTabCount: 4,
    totalUniqueItemCount: 22,
  };

  // Inactive baseline
  const inactive = summary.computeSessionDelta(sum, null, Date.parse('2026-12-29T12:00:00Z'));
  assert.equal(inactive.active, false);
  assert.equal(inactive.formattedDelta, '±0,00 div');
  assert.equal(inactive.formattedRate, null);

  // Active profit after 30 minutes (+6.50 div => +13,0 div/h)
  const startIso = '2026-12-29T11:30:00Z';
  const nowMs = Date.parse('2026-12-29T12:00:00Z');
  const profit = summary.computeSessionDelta(sum, { startedAt: startIso, baselineDivine: 42.0 }, nowMs);
  assert.equal(profit.active, true);
  assert.equal(profit.elapsedMinutes, 30);
  assert.equal(profit.deltaDivine, 6.5);
  assert.equal(profit.divinePerHour, 13);
  assert.equal(profit.formattedDelta, '+6,50 div');
  assert.equal(profit.formattedRate, '+13,0 div/h');

  // Active loss (crafting spend) under 1 minute suppresses wild div/h spike
  const craftNow = Date.parse('2026-12-29T11:30:20Z');
  const loss = summary.computeSessionDelta(
    { ...sum, grandTotalDivine: 40.25 },
    { startedAt: startIso, baselineDivine: 42.0 },
    craftNow
  );
  assert.equal(loss.active, true);
  assert.equal(loss.deltaDivine, -1.75);
  assert.equal(loss.formattedDelta, '-1,75 div');
  assert.equal(loss.formattedRate, null);

  // Clipboard text includes active Session line
  const clip = summary.formatSummaryClipboardText(sum, 'Conquerors of Wraeclast', profit);
  assert.equal(clip.includes('Session: +6,50 div (+13,0 div/h)'), true);
});

test('v2.17.0 architecture: relaunch lock release, lazy preview, deduplicated broadcast, league & session IPCs, 3-tier overlay & ROI guides', () => {
  const fs = require('fs');
  const path = require('path');
  const readSrc = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

  const mainJs = readSrc('main.cjs');
  const preloadJs = readSrc('preload.cjs');
  const visionJs = readSrc('poe2Vision.js');
  const scannerHtml = readSrc('scanner.html');
  const overlayHtml = readSrc('overlay.html');
  const summaryHtml = readSrc('summary.html');
  const controlHtml = readSrc('control.html');
  const roiSelectorHtml = readSrc('roi-selector.html');

  // Critical reliability & performance fixes
  assert.equal(
    (mainJs.match(/app\.releaseSingleInstanceLock\(\)/g) || []).length >= 3,
    true,
    'main.cjs must release single-instance lock before every updater relaunch'
  );
  assert.equal(
    /rebuildTrayMenu\(\)/.test(mainJs.slice(mainJs.indexOf('function registerSummaryHotkey'), mainJs.indexOf('function scheduleOcrIdleCleanup'))),
    true,
    'registerSummaryHotkey must refresh tray menu hotkey label'
  );
  assert.equal(/tabLabel:\s*resolvedDiagTabLabel/.test(mainJs) && /durationMs:\s*Number\(result\.durationMs\)/.test(mainJs), true);
  assert.equal(/getPreviewUrl\(\)/.test(scannerHtml) && /previewCanvas/.test(scannerHtml), true, 'scanner.html must generate capture preview lazily via reusable canvas');
  assert.equal(/sharedOcrCanvas/.test(visionJs), true, 'poe2Vision.js must reuse sharedOcrCanvas');

  // League selector + Session Tracker IPC & UI
  assert.equal(/exilelens:set-league/.test(mainJs) && /setLeague/.test(preloadJs), true);
  assert.equal(/exilelens:start-session/.test(mainJs) && /startSession/.test(preloadJs), true);
  assert.equal(/exilelens:reset-session/.test(mainJs) && /resetSession/.test(preloadJs), true);
  assert.equal(/id="leagueSelect"/.test(controlHtml) && /id="sessionStartBtn"/.test(controlHtml) && /Wirklich leeren\?/.test(controlHtml), true);
  assert.equal(/id="sessionStrip"/.test(summaryHtml) && /Escape/.test(summaryHtml), true);

  // 3-tier overlay value hierarchy + Ritual best-pick highlight + ROI reference guides
  assert.equal(/tier-low/.test(overlayHtml) && /tier-mid/.test(overlayHtml) && /tier-div/.test(overlayHtml) && /ritual-best/.test(overlayHtml), true);
  assert.equal(/id="refGuides"/.test(roiSelectorHtml) && /renderReferenceGuides/.test(roiSelectorHtml), true);
});

// =========================================================================
// 20. v2.18.0 Upgrades: Full PoE2 Uniques Catalog, Ritual Uniques & Omens
//     (Crimson/Amber/Multi-Shape Detection), Headhunter/Mageblood/>1d Omen
//     Callout Highlights, & Instant Ritual Reroll / Window-Close Response
// =========================================================================
test('poeNinja v2.18.0: UniqueAccessories/Armours/Weapons categories, poecdn grid dimension decoding & standard-base deduplication', () => {
  const types = poeNinja.STASH_ITEM_CATEGORIES.map((c) => c.type);
  assert.equal(types.includes('UniqueAccessories'), true);
  assert.equal(types.includes('UniqueArmours'), true);
  assert.equal(types.includes('UniqueWeapons'), true);

  const mkPoecdn = (w, h) => {
    const b64 = Buffer.from(JSON.stringify([25, 1, { f: 'Art/2DItems/Test', w, h, scale: 1 }])).toString('base64');
    return `https://web.poecdn.com/gen/image/${b64}/test/Test.png`;
  };

  assert.deepEqual(poeNinja.parsePoecdnGridDims(mkPoecdn(2, 1), 'auto'), { gridW: 2, gridH: 1, aspect: 'wide' });
  assert.deepEqual(poeNinja.parsePoecdnGridDims(mkPoecdn(1, 1), 'auto'), { gridW: 1, gridH: 1, aspect: 'square' });
  assert.deepEqual(poeNinja.parsePoecdnGridDims(mkPoecdn(2, 2), 'auto'), { gridW: 2, gridH: 2, aspect: 'square' });
  assert.deepEqual(poeNinja.parsePoecdnGridDims(mkPoecdn(1, 2), 'auto'), { gridW: 1, gridH: 2, aspect: 'tall' });
  assert.deepEqual(poeNinja.parsePoecdnGridDims(mkPoecdn(1, 3), 'auto'), { gridW: 1, gridH: 3, aspect: 'tallNarrow' });
  assert.deepEqual(poeNinja.parsePoecdnGridDims(mkPoecdn(2, 3), 'auto'), { gridW: 2, gridH: 3, aspect: 'tall2x3' });
  assert.deepEqual(poeNinja.parsePoecdnGridDims(mkPoecdn(2, 4), 'auto'), { gridW: 2, gridH: 4, aspect: 'tall2x4' });

  // Deduplication prefers standard base over Runeforged/Runemastered outlier, and non-corrupted over corrupted
  const runeforged = { name: 'Tabula Rasa', baseType: 'Runeforged Garment', listingCount: 2, corrupted: false, chaosValue: 11790 };
  const standard = { name: 'Tabula Rasa', baseType: 'Garment', listingCount: 349, corrupted: false, chaosValue: 48 };
  const corrupted = { name: 'Tabula Rasa', baseType: 'Garment', listingCount: 500, corrupted: true, chaosValue: 30 };

  assert.equal(poeNinja.shouldReplaceStashEntry(runeforged, standard), true, 'Standard base must replace Runeforged outlier');
  assert.equal(poeNinja.shouldReplaceStashEntry(standard, runeforged), false, 'Runeforged outlier must NOT replace standard base');
  assert.equal(poeNinja.shouldReplaceStashEntry(standard, corrupted), false, 'Corrupted listing must NOT replace non-corrupted');
  assert.equal(poeNinja.shouldReplaceStashEntry(corrupted, standard), true, 'Non-corrupted must replace corrupted');
});

test('visionCore v2.18.0: detectRitualSlotsFromRgba & verifyRitualPanelFromRgba detect crimson unaffordable 2x1 Belts, 1x1 Omens & 2x3 Armours intact', () => {
  const w = 480;
  const h = 420;
  const rgba = createCanvasBuffer(w, h, [14, 13, 16, 255]);

  // Paint crisp 2D Ritual Altar UI frame borders so measureStashUiGeometry sees authentic 2D panel
  for (let x = 16; x < w - 16; x++) {
    for (const y of [16, 17, h - 18, h - 17, 62, 63]) {
      const k = (y * w + x) * 4;
      rgba[k] = 118; rgba[k + 1] = 88; rgba[k + 2] = 56; rgba[k + 3] = 255;
    }
  }
  for (let y = 16; y < h - 16; y++) {
    for (const x of [16, 17, w - 18, w - 17]) {
      const k = (y * w + x) * 4;
      rgba[k] = 118; rgba[k + 1] = 88; rgba[k + 2] = 56; rgba[k + 3] = 255;
    }
  }

  // 1) Unaffordable crimson 2x1 Belt (Headhunter/Mageblood): 100x48
  paintSlot(rgba, w, h, 36, 84, 100, 48, [68, 16, 18], [218, 168, 86]);
  // 2) Unaffordable crimson 1x1 Omen (Omen of Light >1d): 48x48
  paintSlot(rgba, w, h, 154, 84, 48, 48, [64, 14, 16], [212, 168, 240]);
  // 3) Affordable indigo 1x1 Currency: 48x48
  paintSlot(rgba, w, h, 218, 84, 48, 48, [16, 20, 56], [225, 192, 108]);
  // 4) Unaffordable crimson 2x3 Body Armour: 98x146
  paintSlot(rgba, w, h, 286, 84, 98, 146, [66, 15, 18], [190, 148, 104]);

  const det = visionCore.detectRitualSlotsFromRgba(rgba, w, h);
  assert.equal(det.slots.length, 4, `Expected all 4 Ritual slots (2x1, 1x1 crimson, 1x1 indigo, 2x3), got ${det.slots.length}`);

  const wideSlot = det.slots.find((s) => s.shape === 'wide');
  const tall2x3Slot = det.slots.find((s) => s.shape === 'tall2x3');
  const crimsonOmen = det.slots.find((s) => s.shape === 'square' && s.slotTint === 'crimson');
  const indigoSq = det.slots.find((s) => s.shape === 'square' && s.slotTint === 'indigo');

  assert.ok(wideSlot && wideSlot.slotTint === 'crimson', '2x1 Belt on crimson unaffordable background must remain wide');
  assert.ok(tall2x3Slot && tall2x3Slot.slotTint === 'crimson', '2x3 Body Armour on crimson background must remain tall2x3');
  assert.ok(crimsonOmen, '1x1 Omen on crimson background must be detected');
  assert.ok(indigoSq, '1x1 affordable indigo slot must be detected');

  // Single-pass verification reuses `detection` directly
  const ver = visionCore.verifyRitualPanelFromRgba(rgba, w, h);
  assert.equal(ver.isRealRitual, true, `Ritual panel must verify (reason: ${ver.reason})`);
  assert.equal(ver.slotsCount, 4);
  assert.ok(ver.detection && ver.detection.slots.length === 4, 'verifyRitualPanelFromRgba must return detection for single-pass reuse');
});

test('visionCore v2.18.0: classifySpecialItemHighlight marks Headhunter, Mageblood & Omens >= 1 Divine unmistakably', () => {
  const hh = visionCore.classifySpecialItemHighlight({ name: 'Headhunter', category: 'UniqueAccessories', totalChaosValue: 29400 }, 100);
  assert.equal(hh?.kind, 'chase-belt');
  assert.equal(hh?.badgeText, '★ HEADHUNTER');

  const mb = visionCore.classifySpecialItemHighlight({ name: 'Mageblood', category: 'UniqueAccessories', totalChaosValue: 56000 }, 100);
  assert.equal(mb?.kind, 'chase-belt');
  assert.equal(mb?.badgeText, '★ MAGEBLOOD');

  const expOmen = visionCore.classifySpecialItemHighlight({ name: 'Omen of Light', category: 'Ritual', totalChaosValue: 1934 }, 100);
  assert.equal(expOmen?.kind, 'expensive-omen');
  assert.equal(expOmen?.badgeText, '★ OMEN');

  const exactOneDivOmen = visionCore.classifySpecialItemHighlight({ name: 'Omen of Whittling', category: 'Ritual', totalDivineValue: 1.0 }, 100);
  assert.equal(exactOneDivOmen?.kind, 'expensive-omen');

  const cheapOmen = visionCore.classifySpecialItemHighlight({ name: 'Omen of Refreshment', category: 'Ritual', totalChaosValue: 25 }, 100);
  assert.equal(cheapOmen, null, 'Cheap Omens (< 1 Divine) must NOT receive special >1d highlight');

  const divineOrb = visionCore.classifySpecialItemHighlight({ name: 'Divine Orb', category: 'Currency', totalChaosValue: 100 }, 100);
  assert.equal(divineOrb, null, 'Normal Currency must NOT be flagged as expensive Omen or chase belt');
});

test('visionCore v2.18.0: evaluateRitualWatchDelta handles instant window close, moving dark maps & interior-only Reroll swaps', () => {
  // 1) Non-Ritual frame -> instant close-now on tick 1
  const closed = visionCore.evaluateRitualWatchDelta({
    openCheck: { isRitualStillOpen: false },
    cmpPost: { isTabSwitch: false, changedCells: 0 },
    cmpPre: { isTabSwitch: false, changedCells: 0 },
    slotCheck: { slotsChanged: false, ratio: 0 },
    committedItemCount: 6,
    unstableChangeTicks: 0,
  });
  assert.equal(closed.action, 'close-now');

  // 2) Closed onto a dark moving map (continuous motion for 3 ticks) -> close-now!
  const movingMap = visionCore.evaluateRitualWatchDelta({
    openCheck: { isRitualStillOpen: true },
    cmpPost: { isTabSwitch: false, changedCells: 30, changedQuadrants: 3, meanDiff: 18 },
    cmpPre: { isTabSwitch: false, changedCells: 30, changedQuadrants: 3, meanDiff: 18 },
    slotCheck: { slotsChanged: true, ratio: 0.8 },
    committedItemCount: 6,
    unstableChangeTicks: 3,
  });
  assert.equal(movingMap.action, 'close-now');
  assert.equal(movingMap.reason, 'continuous-motion-closed');

  // 3) Clicked Reroll Favours: outer border static (`isTabSwitch: false`), interior grid swapped!
  const rerolled = visionCore.evaluateRitualWatchDelta({
    openCheck: { isRitualStillOpen: true },
    cmpPost: { isTabSwitch: false, changedCells: 22, changedQuadrants: 3, meanDiff: 12.4 },
    cmpPre: { isTabSwitch: false, changedCells: 24, changedQuadrants: 3, meanDiff: 13.1 },
    slotCheck: { slotsChanged: false, ratio: 0.35 },
    committedItemCount: 6,
    unstableChangeTicks: 0,
  });
  assert.equal(rerolled.action, 'reroll-or-change');
  assert.equal(rerolled.reason, 'interior-reroll');

  // 4) Steady Ritual window -> steady (zero flicker)
  const steady = visionCore.evaluateRitualWatchDelta({
    openCheck: { isRitualStillOpen: true },
    cmpPost: { isTabSwitch: false, changedCells: 2, changedQuadrants: 0, meanDiff: 1.8 },
    cmpPre: { isTabSwitch: false, changedCells: 3, changedQuadrants: 0, meanDiff: 2.1 },
    slotCheck: { slotsChanged: false, ratio: 0 },
    committedItemCount: 6,
    unstableChangeTicks: 0,
  });
  assert.equal(steady.action, 'steady');
});

test('visionCore v2.18.0: Ritual confidence & color gates accept crimson Ritual Omens & multi-cell Uniques without relaxing Stash guards', () => {
  // Crimson Ritual Omen passes Ritual gate
  const ritualOmen = visionCore.evaluateTemplateMatchConfidence({
    mode: 'ritual',
    slotTint: 'crimson',
    isRitualOmen: true,
    fgScore: 0.51,
    fullScore: 0.50,
    gradScore: 0.31,
    rawScore: 0.54,
    rawMargin: 0.06,
    chromaDist: 0.24,
    colorCompatible: true,
  });
  assert.equal(ritualOmen.accepted, true);

  // Crimson 2x1 Belt (Headhunter/Mageblood) passes Ritual multi-cell Unique gate
  const ritualBelt = visionCore.evaluateTemplateMatchConfidence({
    mode: 'ritual',
    slotTint: 'crimson',
    isMultiCellUnique: true,
    fgScore: 0.52,
    fullScore: 0.49,
    gradScore: 0.30,
    rawScore: 0.53,
    rawMargin: 0.05,
    chromaDist: 0.25,
    colorCompatible: true,
  });
  assert.equal(ritualBelt.accepted, true);

  // Exact same mediocre scores in Stash unconstrained mode remain strictly rejected (zero Stash regression!)
  const stashNoise = visionCore.evaluateTemplateMatchConfidence({
    mode: 'stash',
    fgScore: 0.51,
    fullScore: 0.50,
    gradScore: 0.31,
    rawScore: 0.54,
    rawMargin: 0.06,
    chromaDist: 0.24,
    colorCompatible: true,
    matchesConsensusTab: false,
  });
  assert.equal(stashNoise.accepted, false);

  // Architecture wiring checks across poe2Vision.js, scanner.html, overlay.html
  const fs = require('fs');
  const path = require('path');
  const readSrc = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  const visionJs = readSrc('poe2Vision.js');
  const scannerHtml = readSrc('scanner.html');
  const overlayHtml = readSrc('overlay.html');

  assert.equal(/deTintCrimsonSlotRgba/.test(visionJs) && /tall2x3/.test(visionJs) && /tall2x4/.test(visionJs) && /SQ_MASK_FULL/.test(visionJs), true);
  assert.equal(/decodeCaptureForRitual/.test(scannerHtml) && /evaluateRitualWatchDelta/.test(scannerHtml) && /preDetected/.test(scannerHtml), true);
  assert.equal(/slot-callout/.test(overlayHtml) && /chase-belt/.test(overlayHtml) && /expensive-omen/.test(overlayHtml) && /classifySpecialItemHighlight/.test(overlayHtml), true);
});

// =========================================================================
// 21. v2.19.0 Upgrades: Hidden Update Path, Fixed poecdn Grid Dim Regex,
//     Dense/Touching/Hovered Ritual Slot Detection & Crimson Hue-Flip Fix
// =========================================================================
test('v2.19.0: update path/repo/branch is completely hidden from all user-facing UI & messages while config.default.json stays functional', () => {
  const fs = require('fs');
  const path = require('path');
  const readDesktop = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

  const controlHtml = readDesktop('control.html');
  const mainJs = readDesktop('main.cjs');
  const updaterJs = readDesktop('updater.cjs');
  const webAppTsx = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'App.tsx'), 'utf8');

  // 1) Zero repo/branch inputs or path strings in control.html and web portal App.tsx
  assert.equal(/gitRepoInput|gitBranchInput|saveUpdaterBtn/.test(controlHtml), false, 'control.html must not expose repo/branch input fields');
  assert.equal(/pointguard84|HmE-Currency-Reader/i.test(controlHtml), false, 'control.html must not contain repo path');
  assert.equal(/pointguard84|HmE-Currency-Reader/i.test(webAppTsx), false, 'src/App.tsx must not display repo path');

  // 2) main.cjs masks config.updater.repo/branch in renderer state and preserves hidden repo on autoUpdate toggle
  assert.equal(/const safeConfig\s*=/.test(mainJs), true, 'main.cjs must sanitize config.updater before sending state to renderer');
  assert.equal(/hasExplicitRepo/.test(mainJs), true, 'save-updater-config must preserve hidden repo when omitted');
  assert.equal(/\$\{repo\}|\$\{branch\}/.test(mainJs), false, 'main.cjs user-facing messages must never interpolate repo or branch');

  // 3) updater.cjs errors never expose repo/branch
  assert.equal(/\(\$\{valid\.repo\}/.test(updaterJs), false, 'updater.cjs error messages must not expose repo/branch');

  // 4) Hidden default config still preserves valid updater repo so silent auto-updates continue working
  const defaultCfg = require('../config.default.json');
  assert.equal(updater.validateGitConfig(defaultCfg.updater.repo, defaultCfg.updater.branch).ok, true);
});

test('poeNinja v2.19.0: parsePoecdnGridDims accurately decodes REAL web.poecdn.com multi-segment URLs without greedy slash bug', () => {
  // Real multi-segment URLs from live poe.ninja PoE2 API (contain /<hash>/<filename>.png after base64!)
  const realHeadhunter =
    'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQmVsdHMvSGVhZGh1bnRlciIsInciOjIsImgiOjEsInNjYWxlIjoxLCJyZWFsbSI6InBvZTIifV0/24accb4eec/Headhunter.png';
  const real2x2Helm =
    'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQXJtb3Vycy9IZWxtZXRzL1Rlc3QiLCJ3IjoyLCJoIjoyLCJzY2FsZSI6MSwicmVhbG0iOiJwb2UyIn1d/9a8b7c6d5e/Helm.png';
  const real2x3Armour =
    'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQXJtb3Vycy9Cb2R5QXJtb3Vycy9UZXN0IiwidyI6MiwiaCI6Mywic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/1122334455/Armour.png';
  const real2x4Bow =
    'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvV2VhcG9ucy9Ud29IYW5kV2VhcG9ucy9Cb3dzL1Rlc3QiLCJ3IjoyLCJoIjo0LCJzY2FsZSI6MSwicmVhbG0iOiJwb2UyIn1d/aabbccddee/Bow.png';
  const real1x3Wand =
    'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvV2VhcG9ucy9PbmVIYW5kV2VhcG9ucy9XYW5kcy9UZXN0IiwidyI6MSwiaCI6Mywic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/5566778899/Wand.png';

  assert.deepEqual(poeNinja.parsePoecdnGridDims(realHeadhunter, 'auto'), { gridW: 2, gridH: 1, aspect: 'wide' });
  assert.deepEqual(poeNinja.parsePoecdnGridDims(real2x2Helm, 'auto'), { gridW: 2, gridH: 2, aspect: 'square' });
  assert.deepEqual(poeNinja.parsePoecdnGridDims(real2x3Armour, 'auto'), { gridW: 2, gridH: 3, aspect: 'tall2x3' });
  assert.deepEqual(poeNinja.parsePoecdnGridDims(real2x4Bow, 'auto'), { gridW: 2, gridH: 4, aspect: 'tall2x4' });
  assert.deepEqual(poeNinja.parsePoecdnGridDims(real1x3Wand, 'auto'), { gridW: 1, gridH: 3, aspect: 'tallNarrow' });
});

test('visionCore v2.19.0: detectRitualSlotsFromRgba handles touching same-tint slots (lum=36 border), dense icon-filled slots, hovered blue/crimson slots & unified multi-tint sizing', () => {
  const w = 520;
  const h = 440;
  const rgba = createCanvasBuffer(w, h, [14, 13, 16, 255]);

  // Helper: paint dense 1x1 slot where art fills 86% of interior (splits tint into thin corner strips!)
  const paintDenseSlot = (x, y, sw, sh, slotBg, artColor) => {
    for (let py = y; py < y + sh; py++) {
      for (let px = x; px < x + sw; px++) {
        const k = (py * w + px) * 4;
        rgba[k] = slotBg[0]; rgba[k + 1] = slotBg[1]; rgba[k + 2] = slotBg[2]; rgba[k + 3] = 255;
      }
    }
    for (let py = y + 3; py < y + sh - 3; py++) {
      for (let px = x + 3; px < x + sw - 3; px++) {
        // Leave only tiny 7x7 tint corners visible -> previously dropped completely!
        const inCorner =
          (px < x + 10 || px >= x + sw - 10) && (py < y + 10 || py >= y + sh - 10);
        if (inCorner) continue;
        const k = (py * w + px) * 4;
        rgba[k] = artColor[0]; rgba[k + 1] = artColor[1]; rgba[k + 2] = artColor[2]; rgba[k + 3] = 255;
      }
    }
  };

  // 1) Two touching same-tint indigo 1x1 slots separated by a 2px dark metallic border (lum=36, previously fused!)
  paintSlot(rgba, w, h, 30, 40, 48, 48, [16, 20, 56], [220, 188, 102]);
  for (let py = 40; py < 88; py++) {
    for (let px = 78; px < 80; px++) {
      const k = (py * w + px) * 4;
      rgba[k] = 36; rgba[k + 1] = 36; rgba[k + 2] = 38; rgba[k + 3] = 255;
    }
  }
  paintSlot(rgba, w, h, 80, 40, 48, 48, [16, 20, 56], [140, 215, 240]);

  // 2) Dense icon-filled crimson Omen (86% filled -> only 4 thin corner strips visible)
  paintDenseSlot(150, 40, 48, 48, [72, 16, 18], [210, 175, 235]);

  // 3) Hovered brighter blue affordable slot (previously missed by strict isPoe2OccupiedSlotBg)
  paintSlot(rgba, w, h, 220, 40, 48, 48, [54, 62, 128], [230, 200, 120]);

  // 4) Unaffordable crimson 2x1 Belt (no 1x1 crimson other than dense Omen -> tests unified unitSlotPx!)
  paintSlot(rgba, w, h, 290, 40, 98, 48, [96, 28, 30], [220, 175, 92]);

  // 5) Unaffordable crimson 2x4 Two-Handed Weapon (98x194)
  paintSlot(rgba, w, h, 398, 40, 98, 194, [70, 16, 18], [205, 168, 118]);

  const det = visionCore.detectRitualSlotsFromRgba(rgba, w, h);
  assert.equal(det.slots.length, 6, `Expected all 6 Ritual slots (2 split touching + 1 dense + 1 hovered + 2x1 + 2x4), got ${det.slots.length}`);
  assert.ok(det.slots.some((s) => s.shape === 'wide' && s.slotTint === 'crimson'), '2x1 crimson Belt must remain intact');
  assert.ok(det.slots.some((s) => s.shape === 'tall2x4' && s.slotTint === 'crimson'), '2x4 crimson 2H Weapon must remain intact');
  assert.equal(det.slots.filter((s) => s.shape === 'square' && !s.isLarge2x2).length, 4, 'All 4 1x1 slots (2 touching + dense + hovered) must be detected individually');

  // Warm bronze PoE2 stone must NOT trigger isRitualCrimsonSlotBg
  assert.equal(visionCore.isRitualCrimsonSlotBg(36, 22, 14), false);
  assert.equal(visionCore.isRitualCrimsonSlotBg(118, 88, 56), false);
  assert.equal(visionCore.isRitualCrimsonSlotBg(96, 28, 30), true);
  assert.equal(visionCore.isRitualAffordableSlotBg(54, 62, 128), true);
});

test('visionCore v2.19.0: crimson red-wash blue icon hue-flip bypass & 1x1 Ritual matching work without loosening Stash guards', () => {
  // Blue Omen / Ring washed red by PoE2 unaffordable crimson tint -> structurally verified match passes in Ritual
  const mkSig = (r, g, b) => {
    const buf = new Uint8ClampedArray(16 * 4);
    const offs = [];
    for (let i = 0; i < 16; i++) {
      const k = i * 4;
      buf[k] = r; buf[k + 1] = g; buf[k + 2] = b; buf[k + 3] = 255;
      offs.push(k);
    }
    return visionCore.computeForegroundColorSignature(buf, offs, 0);
  };

  const redWashedBlue = mkSig(128, 72, 78);
  const cleanBlueIcon = mkSig(72, 118, 165);
  const ritualColor = visionCore.evaluateColorCompatibility(redWashedBlue, cleanBlueIcon, {
    mode: 'ritual',
    slotTint: 'crimson',
    rawScore: 0.56,
    gradScore: 0.34,
  });
  assert.equal(ritualColor.compatible, true, 'Structurally verified red-washed blue icon must pass in Ritual crimson slot');

  // Exact same mismatch in Stash mode MUST still be strictly rejected!
  const stashColor = visionCore.evaluateColorCompatibility(redWashedBlue, cleanBlueIcon, {
    mode: 'stash',
    rawScore: 0.56,
    gradScore: 0.34,
    matchesConsensusTab: false,
  });
  assert.equal(stashColor.compatible, false, 'Stash mode must keep strict color rejection');

  // General 1x1 Ritual item (Unique Ring / Currency / Fragment) with solid score passes Ritual gate
  const ritualRing = visionCore.evaluateTemplateMatchConfidence({
    mode: 'ritual',
    slotTint: 'indigo',
    fgScore: 0.50,
    fullScore: 0.52,
    gradScore: 0.32,
    rawScore: 0.57,
    rawMargin: 0.06,
    chromaDist: 0.14,
    colorCompatible: true,
  });
  assert.equal(ritualRing.accepted, true);

  // Wiring check in poe2Vision.js and overlay.html
  const fs = require('fs');
  const path = require('path');
  const visionJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'poe2Vision.js'), 'utf8');
  const overlayHtml = fs.readFileSync(path.join(__dirname, '..', 'src', 'overlay.html'), 'utf8');
  assert.equal(/deTintCrimsonSlotStrongRgba/.test(visionJs) && /dualRitualMasks/.test(visionJs), true);
  assert.equal(/special\?\.kind === 'expensive-omen'/.test(overlayHtml), true);
  assert.equal(/const ritualItems = resolveRitualItems\(currentState\);/.test(overlayHtml), true);
});

// Minimal built-in PNG RGBA decoder (supports 8-bit RGB/RGBA with Paeth/Up/Sub/Avg/None filters) for real screenshot tests
function decodePngRgbaSync(filePath) {
  const fs = require('fs');
  const zlib = require('zlib');
  const buf = fs.readFileSync(filePath);
  let off = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idatChunks = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 4;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const recon = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowOff = y * stride;
    const inOff = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const val = raw[inOff + x];
      const a = x >= bpp ? recon[rowOff + x - bpp] : 0;
      const b = y > 0 ? recon[rowOff - stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[rowOff - stride + x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 255;
      else if (filter === 2) out = (val + b) & 255;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 255;
      else if (filter === 4) out = (val + paeth(a, b, c)) & 255;
      recon[rowOff + x] = out;
    }
  }
  const rgba = new Uint8ClampedArray(width * height * 4);
  if (bpp === 4) {
    rgba.set(recon);
  } else {
    for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
      rgba[j] = recon[i];
      rgba[j + 1] = recon[i + 1];
      rgba[j + 2] = recon[i + 2];
      rgba[j + 3] = 255;
    }
  }
  return { rgba, width, height };
}

test('visionCore v2.20.0: real PoE2 Gemcutting menu screenshot is rejected by both Stash & Ritual verifiers, while real Currency Stash passes', () => {
  const fs = require('fs');
  const path = require('path');
  const gemPath = path.resolve(__dirname, '..', '..', 'public', 'assets', 'aistudio', 'image_7dd0c97f.png');
  if (fs.existsSync(gemPath)) {
    const gem = decodePngRgbaSync(gemPath);
    const stashVer = visionCore.verifyStashPanelFromRgba(gem.rgba, gem.width, gem.height);
    assert.equal(
      stashVer.isRealStash,
      false,
      `Gemcutting menu must NEVER pass verifyStashPanelFromRgba (got reason=${stashVer.reason}, slots=${stashVer.slotsCount})`
    );
    const ritualVer = visionCore.verifyRitualPanelFromRgba(gem.rgba, gem.width, gem.height);
    assert.equal(
      ritualVer.isRealRitual,
      false,
      `Gemcutting menu must NEVER pass verifyRitualPanelFromRgba (got reason=${ritualVer.reason}, slots=${ritualVer.slotsCount})`
    );
  }

  const stashPath = path.resolve(__dirname, '..', '..', 'public', 'assets', 'aistudio', 'image_61601723.png');
  if (fs.existsSync(stashPath)) {
    const full = decodePngRgbaSync(stashPath);
    // Crop to left 51% where the Currency Stash ROI sits
    const cw = Math.floor(full.width * 0.51);
    const ch = full.height;
    const crop = new Uint8ClampedArray(cw * ch * 4);
    for (let y = 0; y < ch; y++) {
      const srcOff = y * full.width * 4;
      crop.set(full.rgba.subarray(srcOff, srcOff + cw * 4), y * cw * 4);
    }
    const stashVer = visionCore.verifyStashPanelFromRgba(crop, cw, ch);
    assert.equal(stashVer.isRealStash, true, `Real Currency Stash must pass verifyStashPanelFromRgba (reason=${stashVer.reason})`);
    assert.ok(stashVer.slotsCount >= 35, `Expected >=35 detected Currency Stash slots, got ${stashVer.slotsCount}`);
  }
});

test('visionCore v2.20.0: dark-to-dark Stash Tab switch (Currency -> Tablets) triggers immediate clear, while localized hover tooltip does not', () => {
  const w = 64;
  const h = 64;
  const currencyBuf = new Uint8ClampedArray(w * h * 4);
  const tabletsBuf = new Uint8ClampedArray(w * h * 4);
  const tooltipBuf = new Uint8ClampedArray(w * h * 4);

  // Fill both tabs with dark PoE2 slate base
  for (let i = 0; i < w * h * 4; i += 4) {
    currencyBuf[i] = 14; currencyBuf[i + 1] = 16; currencyBuf[i + 2] = 24; currencyBuf[i + 3] = 255;
    tabletsBuf[i] = 14; tabletsBuf[i + 1] = 16; tabletsBuf[i + 2] = 24; tabletsBuf[i + 3] = 255;
  }

  // Paint Currency tab orbs distributed across all 4 quadrants
  const paintRect = (buf, x0, y0, rw, rh, rgb) => {
    for (let y = y0; y < y0 + rh; y++) {
      for (let x = x0; x < x0 + rw; x++) {
        const k = (y * w + x) * 4;
        buf[k] = rgb[0]; buf[k + 1] = rgb[1]; buf[k + 2] = rgb[2]; buf[k + 3] = 255;
      }
    }
  };
  const currencyItems = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      const x = 4 + col * 11;
      const y = 8 + row * 12;
      paintRect(currencyBuf, x, y, 7, 7, [120 + row * 25, 165, 220 - col * 20]);
      currencyItems.push({ xPct: (x / w) * 100, yPct: (y / h) * 100, wPct: (7 / w) * 100, hPct: (7 / h) * 100 });
    }
  }
  // Top strip sub-tabs on Tablets tab (Fragments / Tablets / Trials headers) + different slot layout
  paintRect(tabletsBuf, 6, 1, 52, 5, [120, 96, 60]);
  for (let col = 0; col < 4; col++) {
    paintRect(tabletsBuf, 5 + col * 13, 14, 9, 9, [95, 45, 45]);
  }

  const sigCurrency = visionCore.computeRoiSignatureRgb(currencyBuf, w, h, 'rgba');
  const sigTablets = visionCore.computeRoiSignatureRgb(tabletsBuf, w, h, 'rgba');
  const tabCmp = visionCore.compareRoiSignatures(sigTablets, sigCurrency);
  assert.equal(tabCmp.isTabSwitch, true, `Dark-to-dark Currency->Tablets tab switch must set isTabSwitch=true (got ${JSON.stringify(tabCmp)})`);
  const slotSwitch = visionCore.haveOverlaidSlotsChanged(tabletsBuf, w, h, 'rgba', currencyBuf, currencyItems, 'rgba', w, h);
  assert.equal(slotSwitch.slotsChanged, true, `Currency->Tablets switch must set slotsChanged=true (got ${JSON.stringify(slotSwitch)})`);

  // Localized hover tooltip over just 2 adjacent slots in quadrant 0
  tooltipBuf.set(currencyBuf);
  paintRect(tooltipBuf, 4, 8, 18, 18, [26, 28, 34]);
  const sigTooltip = visionCore.computeRoiSignatureRgb(tooltipBuf, w, h, 'rgba');
  const ttCmp = visionCore.compareRoiSignatures(sigTooltip, sigCurrency);
  assert.equal(ttCmp.isTabSwitch, false, `Localized 1-quadrant hover tooltip must NOT trigger isTabSwitch (got ${JSON.stringify(ttCmp)})`);
  const slotTt = visionCore.haveOverlaidSlotsChanged(tooltipBuf, w, h, 'rgba', currencyBuf, currencyItems, 'rgba', w, h);
  assert.equal(slotTt.isLocalizedCluster, true, `Small 1-quadrant hover tooltip must flag isLocalizedCluster=true (got ${JSON.stringify(slotTt)})`);
});

test('visionCore v2.20.0: Ritual 2x2-heavy board preserves true 1x1 estUnit, classifies tall1x4 Spears, and rejects warm stone / circular gems', () => {
  const w = 560;
  const h = 340;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h * 4; i += 4) {
    rgba[i] = 10; rgba[i + 1] = 10; rgba[i + 2] = 12; rgba[i + 3] = 255;
  }

  const paintSlot = (x0, y0, sw, sh, bg, art) => {
    for (let y = y0; y < y0 + sh; y++) {
      for (let x = x0; x < x0 + sw; x++) {
        const k = (y * w + x) * 4;
        const insetX = Math.min(x - x0, x0 + sw - 1 - x);
        const insetY = Math.min(y - y0, y0 + sh - 1 - y);
        const isArt = insetX >= 6 && insetY >= 6;
        const c = isArt ? art : bg;
        rgba[k] = c[0]; rgba[k + 1] = c[1]; rgba[k + 2] = c[2]; rgba[k + 3] = 255;
      }
    }
  };

  // Three 2x2 Uniques (96x96 each — previously fooled median estUnit into 96px!)
  paintSlot(20, 20, 96, 96, [18, 22, 58], [185, 130, 68]);
  paintSlot(128, 20, 96, 96, [68, 16, 18], [195, 145, 76]);
  paintSlot(236, 20, 96, 96, [18, 22, 58], [175, 120, 64]);
  // One 1x1 Omen (48x48)
  paintSlot(344, 20, 48, 48, [68, 16, 18], [210, 175, 240]);
  // One 2x1 Belt (Headhunter, 96x48)
  paintSlot(344, 78, 96, 48, [68, 16, 18], [215, 170, 88]);
  // One 1x4 Spear/Quiver (48x192)
  paintSlot(456, 20, 48, 192, [18, 22, 58], [205, 185, 140]);
  // Decoy: Circular red Support Gem medallion sitting on dark stone (NO flat rectangular perimeter!)
  for (let y = 160; y < 230; y++) {
    for (let x = 40; x < 110; x++) {
      const dx = x - 75;
      const dy = y - 195;
      if (dx * dx + dy * dy <= 28 * 28) {
        const k = (y * w + x) * 4;
        rgba[k] = 160; rgba[k + 1] = 24; rgba[k + 2] = 24; rgba[k + 3] = 255;
      }
    }
  }

  const det = visionCore.detectRitualSlotsFromRgba(rgba, w, h);
  assert.equal(det.slots.length, 6, `Expected exactly 6 real Ritual slots (circular gem rejected), got ${det.slots.length}`);
  assert.ok(det.slots.some((s) => s.shape === 'tall1x4'), '1x4 Spear/Quiver must be classified as tall1x4');
  assert.ok(det.slots.some((s) => s.shape === 'wide'), '2x1 Belt must be classified as wide');
  assert.equal(det.slots.filter((s) => s.shape === 'square' && s.isLarge2x2).length, 3, 'All three 2x2 Uniques must remain isLarge2x2=true');
  assert.equal(det.slots.filter((s) => s.shape === 'square' && !s.isLarge2x2).length, 1, '1x1 Omen must remain isLarge2x2=false');
  assert.equal(visionCore.isRitualDeferredSlotBg(84, 66, 48), false, 'Warm brown UI stone must not match deferred golden-amber');
  assert.equal(visionCore.isRitualDeferredSlotBg(112, 84, 24), true, 'Saturated golden-amber deferred slot must still match');
});

test('v2.20.0 multi-source catalog & desktop wiring: poe2scout parser, UniqueSanctumRelics, tall1x4, letterbox matchRectSlot, and anti-ghost scanner guards', () => {
  const fs = require('fs');
  const path = require('path');

  // 1) poe2scout parser converts Exalted -> Divine/Chaos, normalizes //gen/image/, drops <=0 and placeholders
  const { entries: parsed } = poeNinja.parsePoe2ScoutItems(
    [
      {
        Name: 'The Last Flame',
        Category: 'UniqueRelic',
        CurrentPrice: 1200,
        IconUrl: 'https://web.poecdn.com//gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvUmVsaWNzL1VuaXF1ZVJlbGljMSIsInciOjQsImgiOjF9XQ/abc/Relic.png',
      },
      { Name: 'Headhunter', Category: 'UniqueBelt', CurrentPrice: 4500, IconUrl: 'https://web.poecdn.com/gen/image/hh.png' },
      { Name: 'INCOMPLETE', Category: 'UniqueWeapon', CurrentPrice: 99, IconUrl: 'https://web.poecdn.com/gen/image/x.png' },
      { Name: 'Zero Price Junk', Category: 'UniqueArmour', CurrentPrice: 0, IconUrl: 'https://web.poecdn.com/gen/image/z.png' },
    ],
    [
      { Text: 'Divine Orb', RelativePrice: 300 },
      { Text: 'Chaos Orb', RelativePrice: 2 },
    ],
    150
  );
  assert.equal(parsed.length, 2, 'Should keep only valid priced items and drop placeholders/zero-price entries');
  assert.equal(parsed[0].category, 'UniqueSanctumRelics');
  assert.equal(parsed[0].divineValue, 4);
  assert.equal(parsed[0].iconUrl.includes('//gen/image/'), false, 'Double-slash //gen/image/ must be normalized');
  assert.equal(parsed[1].name, 'Headhunter');
  assert.equal(parsed[1].divineValue, 15);

  // 2) UniqueSanctumRelics category & tall1x4 grid dim support
  assert.ok(
    poeNinja.STASH_ITEM_CATEGORIES.some((c) => c.type === 'UniqueSanctumRelics'),
    'UniqueSanctumRelics must be included in STASH_ITEM_CATEGORIES'
  );
  const spearUrl = `https://web.poecdn.com/gen/image/${Buffer.from(
    JSON.stringify([25, 14, { f: '2DItems/Weapons/Spear', w: 1, h: 4 }])
  ).toString('base64')}/hash/Spear.png`;
  assert.equal(poeNinja.parsePoecdnGridDims(spearUrl)?.aspect, 'tall1x4');

  // 3) Architectural wiring checks in scanner.html, poe2Vision.js, and main.cjs
  const scannerHtml = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');
  const visionJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'poe2Vision.js'), 'utf8');
  const mainCjs = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');
  assert.equal(/Boolean\(pendingOpenSig\)\s*\|\|/.test(scannerHtml), true, 'scanner.html anyPending must include pendingOpenSig');
  assert.equal(/function roisOverlap\(/.test(scannerHtml), true, 'scanner.html must include Stash/Ritual ROI overlap guard');
  assert.equal(/lastCommittedOverlayItems = \[\];/.test(scannerHtml), true, 'scanner.html must purge lastCommittedOverlayItems on tab switch');
  assert.equal(/likelyHoverTooltip/.test(scannerHtml), true, 'scanner.html must support localized hover-tooltip hold');
  assert.equal(/tall1x4:\s*buildRectMask\(12,\s*36\)/.test(visionJs), true, 'poe2Vision.js must include tall1x4 template spec');
  assert.equal(/runWithIconHostSlot/.test(mainCjs), true, 'main.cjs must throttle icon fetches per host');
});

test('visionCore v2.21.0: real PoE2 12x10 Ritual Favor screenshot detects all 9 touching items (2x2 Boots/Gloves, 2x3 Body Armour, 4x Rings, 2x Omens) & yields Stash overlap cleanly', () => {
  const fs = require('fs');
  const path = require('path');
  const ritPath = path.resolve(__dirname, '..', '..', 'public', 'assets', 'aistudio', 'image_93ad7424.png');
  if (fs.existsSync(ritPath)) {
    const rit = decodePngRgbaSync(ritPath);
    const det = visionCore.detectRitualSlotsFromRgba(rit.rgba, rit.width, rit.height);
    assert.equal(det.detectionPass, 'ritual-grid', `Expected ritual-grid pass, got ${det.detectionPass}`);
    assert.equal(det.gridCols, 12, 'PoE2 Ritual Favor grid must detect 12 columns');
    assert.equal(det.gridRows, 10, 'PoE2 Ritual Favor grid must detect 10 rows');
    assert.ok(det.unitSlotPx >= 66 && det.unitSlotPx <= 74, `Expected unitSlotPx ~70px, got ${det.unitSlotPx}`);
    assert.equal(det.slots.length, 9, `Expected all 9 Ritual items intact, got ${det.slots.length}`);
    assert.equal(det.slots.filter((s) => s.shape === 'square' && s.isLarge2x2).length, 2, 'Must detect 2x2 Boots and 2x2 Gloves intact');
    assert.equal(det.slots.filter((s) => s.shape === 'tall2x3').length, 1, 'Must detect 2x3 Unique Body Armour intact');
    assert.equal(det.slots.filter((s) => s.shape === 'square' && !s.isLarge2x2).length, 6, 'Must detect all 6 1x1 items (4 Rings + 2 Omens) intact');
    assert.equal(visionCore.isLikelyRitualGridFromRgba(rit.rgba, rit.width, rit.height), true, '12x10 Ritual board must be recognized by overlap discriminator');
  }

  // Verify scanner.html & poe2Vision.js v2.21.0 overlap + Ritual dual-mask fixes
  const scannerHtml = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');
  const visionJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'poe2Vision.js'), 'utf8');
  assert.equal(/isLikelyRitualGridFromRgba/.test(scannerHtml), true, 'scanner.html must yield overlapping Stash ROI on 12x10 Ritual grid');
  assert.equal(/if \(reportedStashOpen\)\s*\{[\s\S]{0,520}reportRitualVisibility\(false\)/.test(scannerHtml), true, 'scanner.html must unconditionally suppress Ritual while Stash is open');
  assert.equal(/const dualRitualMasks = !useQuadMask && mode === 'ritual';/.test(visionJs), true, 'poe2Vision.js must enable dualRitualMasks for both 1x1 and 2x2 Ritual slots');
});

test('visionCore v2.22.0: diagonal 2x4 Unique Bow/Staff with pure-tint empty corner cell stays an intact tall2x4 rectangle', () => {
  const cols = 12;
  const rows = 10;
  const cell = 60;
  const offX = 20;
  const offY = 12;
  const w = offX * 2 + cols * cell;
  const h = offY * 2 + rows * cell;
  const rgba = createCanvasBuffer(w, h, [8, 9, 12, 255]);

  // Draw 12x10 dark slate Ritual lattice with 1px dark metal gridlines
  for (let r = 0; r <= rows; r++) {
    const y = offY + r * cell;
    for (let x = offX; x <= offX + cols * cell; x++) {
      const k = (y * w + x) * 4;
      rgba[k] = 36; rgba[k + 1] = 33; rgba[k + 2] = 28;
    }
  }
  for (let c = 0; c <= cols; c++) {
    const x = offX + c * cell;
    for (let y = offY; y <= offY + rows * cell; y++) {
      const k = (y * w + x) * 4;
      rgba[k] = 36; rgba[k + 1] = 33; rgba[k + 2] = 28;
    }
  }

  // Place a 2x4 diagonal Unique Bow at cols [1..2], rows [1..4] where top-right corner cell (col=2,row=1)
  // is pure indigo slot tint (brightRatio = 0%) and continuous indigo tint crosses the internal gridlines!
  const x0 = offX + 1 * cell + 1;
  const x1 = offX + 3 * cell - 1;
  const y0 = offY + 1 * cell + 1;
  const y1 = offY + 5 * cell - 1;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const k = (y * w + x) * 4;
      rgba[k] = 10; rgba[k + 1] = 15; rgba[k + 2] = 44; // PoE2 affordable indigo background
    }
  }
  // Draw bright diagonal Bow shaft across cells (1,1), (1,2), (2,2), (1,3), (2,3), (1,4), (2,4)
  // deliberately leaving corner cell (2,1) completely free of bright artwork!
  for (let t = 0; t < 200; t++) {
    const px = Math.round(offX + 1 * cell + 16 + (t / 200) * 86);
    const py = Math.round(offY + 1 * cell + 14 + (t / 200) * 208);
    for (let dy = -6; dy <= 6; dy++) {
      for (let dx = -6; dx <= 6; dx++) {
        const xx = px + dx;
        const yy = py + dy;
        // Ensure top-right corner cell (col 2, row 1) stays strictly pure indigo!
        if (xx >= offX + 2 * cell && yy < offY + 2 * cell) continue;
        const k = (yy * w + xx) * 4;
        rgba[k] = 210; rgba[k + 1] = 170; rgba[k + 2] = 95;
      }
    }
  }

  const det = visionCore.detectRitualSlotsFromRgba(rgba, w, h);
  assert.equal(det.detectionPass, 'ritual-grid');
  assert.equal(det.slots.length, 1, `Expected 1 intact 2x4 Unique Bow slot, got ${det.slots.length}`);
  assert.equal(det.slots[0].shape, 'tall2x4');
  assert.equal(det.slots[0].wu, 2);
  assert.equal(det.slots[0].hu, 4);
});

test('v2.22.0 anti-flicker & Unique matching: hover-tooltip hold, 1x1 Ritual Unique gate & architecture invariants', () => {
  const fs = require('fs');
  const path = require('path');

  // 1) evaluateRitualWatchDelta returns 'hover-tooltip' on localized hover (ZERO flicker!)
  const hover = visionCore.evaluateRitualWatchDelta({
    openCheck: { isRitualStillOpen: true },
    cmpPost: { isTabSwitch: false, isTooltipLikely: true, changedCells: 20, changedQuadrants: 2, meanDiff: 11.2 },
    cmpPre: { isTabSwitch: false, isTooltipLikely: true, changedCells: 20, changedQuadrants: 2, meanDiff: 11.2 },
    slotCheck: { slotsChanged: true, isLocalizedCluster: true, ratio: 0.35 },
    committedItemCount: 8,
    unstableChangeTicks: 0,
  });
  assert.equal(hover.action, 'hover-tooltip', 'Localized item hover in Ritual must return hover-tooltip instead of triggering rescan flicker');

  // Real full-board Reroll (3+ quadrants, non-tooltip) MUST still trigger immediate reroll-or-change!
  const reroll = visionCore.evaluateRitualWatchDelta({
    openCheck: { isRitualStillOpen: true },
    cmpPost: { isTabSwitch: false, isTooltipLikely: false, changedCells: 28, changedQuadrants: 3, meanDiff: 14.0 },
    cmpPre: { isTabSwitch: false, isTooltipLikely: false, changedCells: 28, changedQuadrants: 3, meanDiff: 14.0 },
    slotCheck: { slotsChanged: true, isLocalizedCluster: false, ratio: 0.85 },
    committedItemCount: 8,
    unstableChangeTicks: 0,
  });
  assert.equal(reroll.action, 'reroll-or-change');

  // 2) 1x1 Ritual Unique Ring passes isRitualUnique gate cleanly
  const ringGate = visionCore.evaluateTemplateMatchConfidence({
    mode: 'ritual',
    slotTint: 'indigo',
    isRitualUnique: true,
    fgScore: 0.50,
    fullScore: 0.48,
    gradScore: 0.31,
    rawScore: 0.54,
    rawMargin: 0.08,
    chromaDist: 0.14,
    colorCompatible: true,
  });
  assert.equal(ringGate.accepted, true, '1x1 Unique Ring in Ritual must pass isRitualUnique gate');

  // 3) Architecture invariants across overlay.html, scanner.html, poe2Vision.js, main.cjs
  const readSrc = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  const overlayHtml = readSrc('overlay.html');
  const scannerHtml = readSrc('scanner.html');
  const visionJs = readSrc('poe2Vision.js');
  const mainCjs = readSrc('main.cjs');

  assert.equal(/@keyframes\s+(chasePulse|omenPulse)/.test(overlayHtml), false, 'overlay.html must not run infinite CSS pulse animations that churn WGC capture');
  assert.equal(/ritualTooltipHoldSinceMs/.test(scannerHtml), true, 'scanner.html must track ritualTooltipHoldSinceMs for zero-flicker hover hold');
  assert.equal(/ritualPostPaintDelayTicks\s*=\s*watchMode\s*===\s*'track-processor'\s*\?\s*5\s*:\s*2/.test(scannerHtml), true, 'scanner.html must allow 5 ticks DWM post-paint settle for Ritual overlay');
  assert.equal(/reportedRitualOpen\s*&&\s*stashOverlapsRitual/.test(scannerHtml), true, 'watchStashTick must yield whenever reportedRitualOpen && stashOverlapsRitual');
  assert.equal(/const sc = Math\.min\(\(SQ_SIZE - 2\) \/ srcW,\s*\(SQ_SIZE - 2\) \/ srcH\);/.test(visionJs), true, 'poe2Vision.js must letterbox square crops into SQ_SIZE - 2 matching ensureTemplates()');
  assert.equal(/scoreSquarePool\(templates\.square2x2\)/.test(visionJs), true, 'poe2Vision.js must match confirmed 2x2 Ritual slots against pure square2x2 bucket first');
  assert.equal(/const fineLimit = mode === 'ritual' \? 64 : 24;/.test(visionJs), true, 'poe2Vision.js must widen Ritual square finePool to 64');
  assert.equal(/const fineLimit = mode === 'ritual' \? 40 : 18;/.test(visionJs), true, 'poe2Vision.js must widen Ritual rect finePool to 40');
  assert.equal(/pendingRefill/.test(visionJs), true, 'poe2Vision.js must run gentle background refill for rate-limited web.poecdn.com Unique icons');
  assert.equal(/const maxConcurrent = isPoeCdn \? 4 : 16;/.test(mainCjs), true, 'main.cjs must throttle web.poecdn.com concurrency to 4');
});

test('visionCore v2.23.0: detectUniqueCornerFiligreeFromRgba separates real PoE2 Uniques from Omens and Stash slots with 0% false positives', () => {
  const fs = require('fs');
  const path = require('path');

  const ritPath = path.resolve(__dirname, '..', '..', 'public', 'assets', 'aistudio', 'image_93ad7424.png');
  if (fs.existsSync(ritPath)) {
    const img = decodePngRgbaSync(ritPath);
    const det = visionCore.detectRitualSlotsFromRgba(img.rgba, img.width, img.height);
    assert.equal(det.slots.length, 9, `Expected 9 slots in real Ritual screenshot, got ${det.slots.length}`);
    let uniqueFiligreeHits = 0;
    let nonUniqueHits = 0;
    for (const box of det.slots) {
      const f = visionCore.detectUniqueCornerFiligreeFromRgba(img.rgba, img.width, img.height, box);
      if (f.isUniqueFiligree) uniqueFiligreeHits++;
      else nonUniqueHits++;
    }
    assert.equal(uniqueFiligreeHits, 7, `Expected 7/7 real Uniques with burnt-orange corner filigree, got ${uniqueFiligreeHits}`);
    assert.equal(nonUniqueHits, 2, `Expected 2/2 real Omens without Unique corner filigree, got ${nonUniqueHits}`);
  }

  // Zero false Unique-filigree positives on real Currency & Essence Stash tabs
  for (const name of ['image_9cf29905.png', 'image_a2db819a.png']) {
    const p = path.resolve(__dirname, '..', '..', 'public', 'assets', 'aistudio', name);
    if (!fs.existsSync(p)) continue;
    const img = decodePngRgbaSync(p);
    const det = visionCore.detectOccupiedSlotsFromRgba(img.rgba, img.width, img.height);
    assert.ok(det.slots.length >= 25, `Expected occupied Stash slots in ${name}`);
    let falseUniqueCount = 0;
    for (const box of det.slots) {
      if (visionCore.detectUniqueCornerFiligreeFromRgba(img.rgba, img.width, img.height, box).isUniqueFiligree) {
        falseUniqueCount++;
      }
    }
    assert.equal(falseUniqueCount, 0, `Expected 0 false Unique filigree hits in ${name}, got ${falseUniqueCount}`);
  }
});

test('visionCore v2.23.0: anti-false-positive gates block Rare-to-Unique, fake Chase Belts, unstacked Ritual Rares & noisy Stash', () => {
  // 1) Random Rare Heavy Belt lacking Unique filigree MUST NEVER trigger Headhunter/Mageblood banner!
  const fakeChase = visionCore.evaluateTemplateMatchConfidence({
    mode: 'ritual',
    slotTint: 'indigo',
    isMultiCellUnique: true,
    isRitualUnique: true,
    isUniqueCategory: true,
    isChaseItem: true,
    hasUniqueFiligree: false,
    fgScore: 0.66,
    fullScore: 0.64,
    gradScore: 0.45,
    rawScore: 0.67,
    rawMargin: 0.09,
    chromaDist: 0.12,
    colorCompatible: true,
  });
  assert.equal(fakeChase.accepted, false);
  assert.equal(fakeChase.reason, 'chase-item-missing-filigree');

  // Genuine Headhunter/Mageblood WITH Unique filigree & strong scores MUST pass!
  const realChase = visionCore.evaluateTemplateMatchConfidence({
    mode: 'ritual',
    slotTint: 'indigo',
    isMultiCellUnique: true,
    isRitualUnique: true,
    isUniqueCategory: true,
    isChaseItem: true,
    hasUniqueFiligree: true,
    fgScore: 0.86,
    fullScore: 0.84,
    gradScore: 0.62,
    rawScore: 0.82,
    rawMargin: 0.18,
    chromaDist: 0.07,
    colorCompatible: true,
  });
  assert.equal(realChase.accepted, true);

  // 2) Rare non-filigree 2x3 Body Armour scoring 0.65 MUST be rejected as Unique
  const rareArmour = visionCore.evaluateTemplateMatchConfidence({
    mode: 'ritual',
    slotTint: 'indigo',
    isMultiCellUnique: true,
    isRitualUnique: true,
    isUniqueCategory: true,
    hasUniqueFiligree: false,
    fgScore: 0.66,
    fullScore: 0.65,
    gradScore: 0.44,
    rawScore: 0.65,
    rawMargin: 0.09,
    chromaDist: 0.13,
    colorCompatible: true,
  });
  assert.equal(rareArmour.accepted, false);
  assert.equal(rareArmour.reason, 'unique-missing-filigree');

  // Ultra-high-confidence Unique (0.86+) still passes even if filigree occluded
  const occludedUnique = visionCore.evaluateTemplateMatchConfidence({
    mode: 'ritual',
    slotTint: 'indigo',
    isMultiCellUnique: true,
    isRitualUnique: true,
    isUniqueCategory: true,
    hasUniqueFiligree: false,
    fgScore: 0.88,
    fullScore: 0.86,
    gradScore: 0.64,
    rawScore: 0.85,
    rawMargin: 0.22,
    chromaDist: 0.06,
    colorCompatible: true,
  });
  assert.equal(occludedUnique.accepted, true);

  // 3) Unstacked non-Unique, non-Omen 1x1 Ritual Rare (e.g. Rare Ring matching Currency at 0.58) is rejected
  const unstackedRare = visionCore.evaluateTemplateMatchConfidence({
    mode: 'ritual',
    slotTint: 'indigo',
    isRitualUnique: false,
    isRitualOmen: false,
    hasDigits: false,
    fgScore: 0.55,
    fullScore: 0.54,
    gradScore: 0.35,
    rawScore: 0.58,
    rawMargin: 0.05,
    chromaDist: 0.12,
    colorCompatible: true,
  });
  assert.equal(unstackedRare.accepted, false);
  assert.equal(unstackedRare.reason, 'low-ritual-unstacked-score');

  // 4) Unconstrained Stash slot with middling score (0.56) is rejected after tightening
  const noisyStash = visionCore.evaluateTemplateMatchConfidence({
    mode: 'stash',
    matchesConsensusTab: false,
    fgScore: 0.54,
    fullScore: 0.53,
    gradScore: 0.38,
    rawScore: 0.56,
    rawMargin: 0.16,
    chromaDist: 0.10,
    colorCompatible: true,
  });
  assert.equal(noisyStash.accepted, false);
});

test('v2.23.0 UI clarity & architecture invariants: 3-tab Control Center, clean Web Portal & Unique filigree routing', () => {
  const fs = require('fs');
  const path = require('path');

  const visionJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'poe2Vision.js'), 'utf8');
  const controlHtml = fs.readFileSync(path.join(__dirname, '..', 'src', 'control.html'), 'utf8');
  const appTsx = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'App.tsx'), 'utf8');

  // poe2Vision.js invariants
  assert.equal(/squareUnique:\s*\[\]/.test(visionJs), true);
  assert.equal(/detectUniqueCornerFiligreeFromRgba/.test(visionJs), true);
  assert.equal(/skipUniqueTemplates/.test(visionJs), true);
  assert.equal(/isChaseItem/.test(visionJs), true);

  // control.html 3-tab workspace & Ritual pass labels (no hidden repo/branch exposure)
  assert.equal(/id="navTabStash"/.test(controlHtml), true);
  assert.equal(/id="navTabAreas"/.test(controlHtml), true);
  assert.equal(/id="navTabSettings"/.test(controlHtml), true);
  assert.equal(/Truhenfenster wählen/.test(controlHtml), true);
  assert.equal(/Ritualfenster wählen/.test(controlHtml), true);
  assert.equal(/ritual-grid/.test(controlHtml), true);
  assert.equal(/ritual-multi-tint/.test(controlHtml), true);
  assert.equal(/ritual-linear-srgb-recovered/.test(controlHtml), true);
  assert.equal(/pointguard84|HmE-Currency-Reader|gitRepoInput|gitBranchInput/.test(controlHtml), false);

  // Web Portal clean top bar (zero AI-slop Sparkles icon, clean geometric SVG lens mark)
  assert.equal(/Sparkles/.test(appTsx), false);
  assert.equal(/aria-label="Hauptnavigation"/.test(appTsx), true);
  assert.equal(/pointguard84|HmE-Currency-Reader/.test(appTsx), false);
});

test('visionCore v2.24.0: evaluateStashWatchDelta keeps Stash overlay persistent on small & tall hover tooltips while switching cleanly on tab change', () => {
  const w = 64;
  const h = 64;
  const baseBuf = new Uint8ClampedArray(w * h * 4);
  const smallHoverBuf = new Uint8ClampedArray(w * h * 4);
  const tallHoverBuf = new Uint8ClampedArray(w * h * 4);
  const switchedTabBuf = new Uint8ClampedArray(w * h * 4);

  for (let i = 0; i < w * h * 4; i += 4) {
    baseBuf[i] = 14; baseBuf[i + 1] = 16; baseBuf[i + 2] = 24; baseBuf[i + 3] = 255;
    switchedTabBuf[i] = 14; switchedTabBuf[i + 1] = 16; switchedTabBuf[i + 2] = 24; switchedTabBuf[i + 3] = 255;
  }
  const paintRect = (buf, x0, y0, rw, rh, rgb) => {
    for (let y = y0; y < Math.min(h, y0 + rh); y++) {
      for (let x = x0; x < Math.min(w, x0 + rw); x++) {
        const k = (y * w + x) * 4;
        buf[k] = rgb[0]; buf[k + 1] = rgb[1]; buf[k + 2] = rgb[2]; buf[k + 3] = 255;
      }
    }
  };

  // Paint a Currency/Tablets tab with 12 occupied slots across all 4 quadrants
  const items = [];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      const x = 6 + col * 14;
      const y = 10 + row * 16;
      paintRect(baseBuf, x, y, 9, 9, [135, 165, 225]);
      items.push({ xPct: (x / w) * 100, yPct: (y / h) * 100, wPct: (9 / w) * 100, hPct: (9 / h) * 100 });
    }
  }
  const baseSig = visionCore.computeRoiSignatureRgb(baseBuf, w, h, 'rgba');

  // 1) Small 1-quadrant item hover tooltip -> MUST return hover-hold (never hide!)
  smallHoverBuf.set(baseBuf);
  paintRect(smallHoverBuf, 10, 12, 18, 16, [28, 30, 38]);
  const smallSig = visionCore.computeRoiSignatureRgb(smallHoverBuf, w, h, 'rgba');
  const smallCmp = visionCore.compareRoiSignatures(smallSig, baseSig);
  const smallSlots = visionCore.haveOverlaidSlotsChanged(smallHoverBuf, w, h, 'rgba', baseBuf, items, 'rgba', w, h);
  const smallDelta = visionCore.evaluateStashWatchDelta({
    cmpPost: smallCmp,
    cmpPre: smallCmp,
    slotCheck: smallSlots,
    committedItemCount: items.length,
  });
  assert.equal(smallDelta.action, 'hover-hold', `Small hover tooltip must hold overlay persistently (got ${JSON.stringify(smallDelta)})`);

  // 2) Tall 6-mod PoE2 Rare/Tablet hover tooltip covering center across 2-3 quadrants (leaving header & outer border intact)
  tallHoverBuf.set(baseBuf);
  paintRect(tallHoverBuf, 16, 12, 26, 36, [34, 30, 26]);
  paintRect(tallHoverBuf, 18, 14, 22, 4, [155, 125, 70]);
  const tallSig = visionCore.computeRoiSignatureRgb(tallHoverBuf, w, h, 'rgba');
  const tallCmp = visionCore.compareRoiSignatures(tallSig, baseSig);
  const tallSlots = visionCore.haveOverlaidSlotsChanged(tallHoverBuf, w, h, 'rgba', baseBuf, items, 'rgba', w, h);
  const tallDelta = visionCore.evaluateStashWatchDelta({
    cmpPost: tallCmp,
    cmpPre: tallCmp,
    slotCheck: tallSlots,
    committedItemCount: items.length,
  });
  assert.equal(tallCmp.isTabSwitch, false, `Tall center PoE2 tooltip must NOT trip isTabSwitch (got ${JSON.stringify(tallCmp)})`);
  assert.equal(tallDelta.action, 'hover-hold', `Tall 6-mod tooltip must hold Stash overlay persistently (got ${JSON.stringify(tallDelta)})`);

  // 3) Real Stash tab switch (new sub-tab header bar + different item layout across all 4 quadrants)
  paintRect(switchedTabBuf, 4, 2, 56, 6, [130, 100, 62]);
  for (let col = 0; col < 4; col++) {
    paintRect(switchedTabBuf, 5 + col * 14, 22, 10, 10, [110, 48, 52]);
  }
  const tabSig = visionCore.computeRoiSignatureRgb(switchedTabBuf, w, h, 'rgba');
  const tabCmp = visionCore.compareRoiSignatures(tabSig, baseSig);
  const tabSlots = visionCore.haveOverlaidSlotsChanged(switchedTabBuf, w, h, 'rgba', baseBuf, items, 'rgba', w, h);
  const tabDelta = visionCore.evaluateStashWatchDelta({
    cmpPost: tabCmp,
    cmpPre: tabCmp,
    slotCheck: tabSlots,
    committedItemCount: items.length,
  });
  assert.equal(tabDelta.action, 'tab-switch', `Switching Stash tabs must trigger tab-switch rescan (got ${JSON.stringify(tabDelta)})`);

  // 4) Unchanged steady frame -> steady
  const steadyCmp = visionCore.compareRoiSignatures(baseSig, baseSig);
  const steadySlots = visionCore.haveOverlaidSlotsChanged(baseBuf, w, h, 'rgba', baseBuf, items, 'rgba', w, h);
  const steadyDelta = visionCore.evaluateStashWatchDelta({
    cmpPost: steadyCmp,
    cmpPre: steadyCmp,
    slotCheck: steadySlots,
    committedItemCount: items.length,
  });
  assert.equal(steadyDelta.action, 'steady');
});

test('visionCore v2.24.0: verifyRitualPanelFromRgba rejects Stash edge overlap bleed-over while accepting real Ritual panels', () => {
  const w = 480;
  const h = 440;
  const rgba = new Uint8ClampedArray(w * h * 4);
  // Dark hideout background with subtle stone/UI frame lines along the left overlap edge
  for (let i = 0; i < w * h * 4; i += 4) {
    rgba[i] = 10; rgba[i + 1] = 11; rgba[i + 2] = 14; rgba[i + 3] = 255;
  }
  // Draw crisp 2D UI border lines so measureStashUiGeometry passes
  for (let x = 8; x < w - 8; x++) {
    for (const y of [8, 10, 40, h - 10, h - 8]) {
      const k = (y * w + x) * 4;
      rgba[k] = 75; rgba[k + 1] = 62; rgba[k + 2] = 44; rgba[k + 3] = 255;
    }
  }
  for (let y = 8; y < h - 8; y++) {
    for (const x of [8, 10, 62, w - 10, w - 8]) {
      const k = (y * w + x) * 4;
      rgba[k] = 75; rgba[k + 1] = 62; rgba[k + 2] = 44; rgba[k + 3] = 255;
    }
  }
  const paintIndigoSlot = (x0, y0, sw, sh, isCrimson = false) => {
    for (let y = y0; y < y0 + sh; y++) {
      for (let x = x0; x < x0 + sw; x++) {
        const k = (y * w + x) * 4;
        const inset = Math.min(x - x0, x0 + sw - 1 - x, y - y0, y0 + sh - 1 - y);
        if (inset >= 10) {
          rgba[k] = 195; rgba[k + 1] = 165; rgba[k + 2] = 115;
        } else if (isCrimson) {
          rgba[k] = 56; rgba[k + 1] = 10; rgba[k + 2] = 12;
        } else {
          rgba[k] = 10; rgba[k + 1] = 16; rgba[k + 2] = 54;
        }
        rgba[k + 3] = 255;
      }
    }
  };

  // Paint 2 plain indigo Stash slots bleeding into the left 12% overlap strip (like 94px / 804px overlap!)
  paintIndigoSlot(12, 80, 46, 46, false);
  paintIndigoSlot(12, 134, 46, 46, false);

  // 1) With explicit stashOverlapNorm (0..0.14 on left edge): MUST reject as all-slots-inside-stash-overlap!
  const verWithOverlap = visionCore.verifyRitualPanelFromRgba(rgba, w, h, {
    stashOverlapNorm: { x0: 0, y0: 0, x1: 0.14, y1: 1 },
  });
  assert.equal(verWithOverlap.isRealRitual, false, `Stash bleed-over inside overlap must be rejected (got ${JSON.stringify(verWithOverlap)})`);
  assert.equal(verWithOverlap.reason, 'all-slots-inside-stash-overlap');

  // 2) Even WITHOUT stashOverlapNorm, plain indigo slots confined exclusively to outer 28% edge strip MUST be rejected!
  const verEdgeStrip = visionCore.verifyRitualPanelFromRgba(rgba, w, h);
  assert.equal(verEdgeStrip.isRealRitual, false, `Plain indigo slots confined to outer edge strip must be rejected (got ${JSON.stringify(verEdgeStrip)})`);
  assert.equal(verEdgeStrip.reason, 'stash-edge-overlap-strip');

  // 3) Once real Ritual slots exist outside the overlap strip (e.g. crimson unaffordable slot in center): MUST pass!
  paintIndigoSlot(180, 120, 48, 48, true);
  const verRealRitual = visionCore.verifyRitualPanelFromRgba(rgba, w, h, {
    stashOverlapNorm: { x0: 0, y0: 0, x1: 0.14, y1: 1 },
  });
  assert.equal(verRealRitual.isRealRitual, true, `Real Ritual panel with crimson slot outside overlap must pass (got ${JSON.stringify(verRealRitual)})`);
});

test('v2.24.0 scanner.html architecture invariants: persistent Stash hover + unconditional Stash-over-Ritual mutual exclusion', () => {
  const fs = require('fs');
  const path = require('path');
  const scannerHtml = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');

  // 1) Stash watch must delegate to evaluateStashWatchDelta and NEVER call triggerInstantHide inside if (likelyHoverTooltip)
  assert.equal(/vc\.evaluateStashWatchDelta\(/.test(scannerHtml), true);
  const hoverBranchMatch = scannerHtml.match(/if \(likelyHoverTooltip\)\s*\{([\s\S]*?)\}\s*else if/);
  assert.ok(hoverBranchMatch, 'scanner.html must have an if (likelyHoverTooltip) branch');
  assert.equal(
    /triggerInstantHide|runFullResScan/.test(hoverBranchMatch[1]),
    false,
    'if (likelyHoverTooltip) must NEVER hide the Stash overlay or trigger a tooltip-occluded rescan'
  );

  // 2) Ritual watch must unconditionally suppress Ritual whenever reportedStashOpen is true (no 25% area or >=2 item loophole!)
  assert.equal(/if \(reportedStashOpen\)\s*\{[\s\S]{0,520}return;/.test(scannerHtml), true);
  assert.equal(/function getRoiOverlapInTarget\(/.test(scannerHtml), true);
  assert.equal(/stashOverlapNorm/.test(scannerHtml), true);
  assert.equal(
    /const requiredOpenTicks = watchMode === 'track-processor' \? 3 : 2;[\s\S]{0,80}ritualOpenConfirmTicks/.test(scannerHtml),
    true,
    'Ritual open confirmation must require 3 ticks (matching Stash) to eliminate open race conditions'
  );
});

test('visionCore v2.25.0: anchored-items invariance & bright Alt-compare tooltips never drop or hide an open Stash overlay', () => {
  // 1) Even if a gigantic top-row/edge Alt-compare tooltip trips isTabSwitch=true,
  //    having >= 2 intact anchored Stash items (< 72% changed) MUST hold the overlay!
  const giantEdgeTooltipDelta = visionCore.evaluateStashWatchDelta({
    cmpPost: { isTabSwitch: true, isTooltipLikely: false, isChanged: true, changedCells: 92, unchangedCells: 140, changedQuadrants: 4, blocksChanged: 9 },
    cmpPre: { isTabSwitch: true, isTooltipLikely: false, isChanged: true, changedCells: 92, unchangedCells: 140, changedQuadrants: 4, blocksChanged: 9 },
    slotCheck: { slotsChanged: true, isLocalizedCluster: false, totalChecked: 12, changedCount: 6, changedQuads: 3, ratio: 0.5 },
    committedItemCount: 12,
  });
  assert.equal(giantEdgeTooltipDelta.action, 'hover-hold');
  assert.equal(giantEdgeTooltipDelta.reason, 'anchored-items-intact');

  // 2) Sparse 3-item tab where a huge tooltip covers 2 items while 1 anchor + background stays intact -> hover-hold!
  const sparseTooltipDelta = visionCore.evaluateStashWatchDelta({
    cmpPost: { isTabSwitch: true, isTooltipLikely: false, isChanged: true, changedCells: 70, unchangedCells: 165, changedQuadrants: 3, blocksChanged: 7 },
    cmpPre: { isTabSwitch: true, isTooltipLikely: false, isChanged: true, changedCells: 70, unchangedCells: 165, changedQuadrants: 3, blocksChanged: 7 },
    slotCheck: { slotsChanged: true, isLocalizedCluster: false, totalChecked: 3, changedCount: 2, changedQuads: 2, ratio: 0.667 },
    committedItemCount: 3,
  });
  assert.equal(sparseTooltipDelta.action, 'hover-hold');
  assert.equal(sparseTooltipDelta.reason, 'sparse-anchor-intact');

  // 3) Real tab switch where >= 80% of items vanish (0-1 intact anchors) -> tab-switch!
  const realSwitchDelta = visionCore.evaluateStashWatchDelta({
    cmpPost: { isTabSwitch: true, isTooltipLikely: false, isChanged: true, changedCells: 110, unchangedCells: 120, changedQuadrants: 4, blocksChanged: 11 },
    cmpPre: { isTabSwitch: true, isTooltipLikely: false, isChanged: true, changedCells: 110, unchangedCells: 120, changedQuadrants: 4, blocksChanged: 11 },
    slotCheck: { slotsChanged: true, isLocalizedCluster: false, totalChecked: 12, changedCount: 11, changedQuads: 4, ratio: 0.917 },
    committedItemCount: 12,
  });
  assert.equal(realSwitchDelta.action, 'tab-switch');

  // 4) Bright Alt-compare tooltip covering indigo slots (occupiedRatio=0, bright45Ratio >= 0.30, darkRatio ~0.52)
  //    MUST keep isStillOpen=true (never falsely tripped by isHdrDarkenedGameplay!)
  const w = 64, h = 64;
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      const inTooltipTextBand = x >= 10 && x <= 54 && y >= 10 && y <= 50 && (y % 3 !== 0);
      if (inTooltipTextBand) {
        buf[k] = 115; buf[k + 1] = 112; buf[k + 2] = 105; buf[k + 3] = 255;
      } else {
        buf[k] = 12; buf[k + 1] = 14; buf[k + 2] = 18; buf[k + 3] = 255;
      }
    }
  }
  const openRes = visionCore.detectStashOpenFromThumbnail(buf, w, h, { x: 0, y: 0, w: 1, h: 1 }, 'rgba');
  assert.equal(openRes.isStillOpen, true, `Large bright tooltip inside open Stash must keep isStillOpen=true (got ${JSON.stringify(openRes)})`);
});

test('poeNinja v2.25.0: automatic new-league item discovery, Forgemarks/Vaal/Incursion/VaultKeys mapping & catalog reconciliation', () => {
  // 1) New league category mappings
  assert.equal(poeNinja.CORE_EXCHANGE_CATEGORIES.includes('Forgemarks'), true);
  assert.equal(poeNinja.mapPoe2ScoutCategory('forgemarks', 'Bloodvial of Eldra'), 'Forgemarks');
  assert.equal(poeNinja.mapPoe2ScoutCategory('vaal', 'Vaal Catalysing Infuser'), 'Vaal');
  assert.equal(poeNinja.mapPoe2ScoutCategory('incursion', "Architect's Orb"), 'Incursion');
  assert.equal(poeNinja.mapPoe2ScoutCategory('vaultkeys', "The Trialmaster's Reliquary Key"), 'VaultKeys');
  assert.equal(poeNinja.mapPoe2ScoutCategory('map', 'Visions of Paradise'), 'UniqueTablets');
  assert.equal(poeNinja.mapPoe2ScoutCategory('ultimatum', 'Soul Core of Tacati'), 'SoulCores');
  assert.equal(poeNinja.mapPoe2ScoutCategory('brand_new_mechanic', 'Mystery Orb'), 'BrandNewMechanic');
  assert.deepEqual(poeNinja.mapCategoryToTabId('Forgemarks', 'Bloodvial of Eldra'), { tabId: 'currency', subTab: 'Forgemarks' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('VaultKeys', "Olroth's Reliquary Key"), { tabId: 'fragments', subTab: 'Reliquary Keys' });

  // 2) Cross-source dynamic discovery derives brand-new poe.ninja probes from scout slugs
  const probes = poeNinja.derivePoeNinjaProbeCandidatesFromScout(
    ['currency', 'forgemarks', 'crucible', 'sentinel_shards', 'weapon'],
    new Set(['Currency', 'Forgemarks'])
  );
  assert.equal(probes.includes('Crucible'), true);
  assert.equal(probes.includes('SentinelShards'), true);
  assert.equal(probes.includes('Currency'), false);
  assert.equal(probes.includes('Forgemarks'), false);
  assert.equal(probes.includes('UniqueWeapons'), false);

  // 3) Catalog fingerprint changes on item addition OR icon swap (even if count stays equal!),
  //    but stays stable on pure price ticks!
  const snapA = {
    league: 'Fate of the Vaal',
    activeCategories: ['Currency'],
    prices: {
      'divine orb': { name: 'Divine Orb', iconUrl: 'https://assets.poe.ninja/poe2/items/div.webp', category: 'Currency', aspect: 'square', chaosValue: 20, divineValue: 1 },
      'old orb': { name: 'Old Orb', iconUrl: 'https://assets.poe.ninja/poe2/items/old.webp', category: 'Currency', aspect: 'square', chaosValue: 2, divineValue: 0.1 },
    },
  };
  const snapAPriceTick = {
    ...snapA,
    prices: {
      'divine orb': { ...snapA.prices['divine orb'], chaosValue: 25 },
      'old orb': { ...snapA.prices['old orb'], chaosValue: 3 },
    },
  };
  const snapASwappedItem = {
    ...snapA,
    prices: {
      'divine orb': snapA.prices['divine orb'],
      'bloodvial of eldra': { name: 'Bloodvial of Eldra', iconUrl: 'https://assets.poe.ninja/poe2/items/bv.webp', category: 'Forgemarks', aspect: 'square', chaosValue: 40, divineValue: 2 },
    },
  };
  const snapNewLeague = {
    league: 'Conquerors of Wraeclast',
    activeCategories: ['Currency', 'Forgemarks'],
    prices: {
      ...snapA.prices,
      'bloodvial of eldra': { name: 'Bloodvial of Eldra', iconUrl: 'https://assets.poe.ninja/poe2/items/bv.webp', category: 'Forgemarks', aspect: 'square', chaosValue: 40, divineValue: 2 },
    },
  };
  assert.equal(poeNinja.computeCatalogFingerprint(snapA), poeNinja.computeCatalogFingerprint(snapAPriceTick));
  assert.notEqual(poeNinja.computeCatalogFingerprint(snapA), poeNinja.computeCatalogFingerprint(snapASwappedItem));

  const rec = poeNinja.reconcileLeagueCatalog(snapA, snapNewLeague);
  assert.equal(rec.leagueChanged, true);
  assert.equal(rec.addedCount, 1);
  assert.deepEqual(rec.addedItems, ['Bloodvial of Eldra']);
  assert.deepEqual(rec.addedCategories, ['Forgemarks']);
  assert.equal(rec.catalogChanged, true);
});

test('v2.25.0 architecture invariants: hover-proof scanner + automatic league catalog sync wiring', () => {
  const fs = require('fs');
  const path = require('path');
  const scannerHtml = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');
  const mainCjs = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');
  const visionJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'poe2Vision.js'), 'utf8');

  assert.equal(/stillSameOpenStashUnderBrightTooltip/.test(scannerHtml), true);
  assert.equal(/shouldAcceptPostOverlayBaseline/.test(scannerHtml), true);
  assert.equal(/reqStableTicks = watchMode === 'track-processor' \? 2 : 1/.test(scannerHtml), true);
  assert.equal(/catalogFingerprint/.test(scannerHtml), true);
  assert.equal(/catalogFingerprint/.test(visionJs), true);
  assert.equal(/reconcileLeagueCatalog/.test(mainCjs), true);
  assert.equal(/discoveredCategories/.test(mainCjs), true);
  assert.equal(/30 \* 60 \* 1000/.test(mainCjs), true);
});

test('visionCore v2.25.1: dark Abyss/Special Tab price tags NEVER trigger a post-paint flicker loop', () => {
  // 1) Abyss / Breach / Currency dark tab: our own freshly painted gold/white price tags change
  // 35 signature cells across all 4 quadrants (`isTabSwitch: true` vs pre-scan baseline),
  // while the upper-center slot interiors remain untouched (`changedCount: 0` or `1`).
  // Must accept IMMEDIATELY as post-overlay baseline -> ZERO flicker!
  assert.equal(
    visionCore.shouldAcceptPostOverlayBaseline({
      preCmp: { isTabSwitch: true, isTooltipLikely: false, changedCells: 35, changedQuadrants: 4 },
      preSlotCheck: { slotsChanged: false, changedCount: 0, totalChecked: 18 },
      waitTicks: 0,
      maxWaitTicks: 10,
    }),
    true
  );
  assert.equal(
    visionCore.shouldAcceptPostOverlayBaseline({
      preCmp: { isTabSwitch: true, isTooltipLikely: true, changedCells: 22, changedQuadrants: 3 },
      preSlotCheck: { slotsChanged: false, changedCount: 1, totalChecked: 18 },
      waitTicks: 0,
      maxWaitTicks: 10,
    }),
    true
  );

  // 2) Real hover tooltip actively covering >= 2 item interiors during DWM paint: defer briefly
  // while waitTicks < maxWaitTicks, then force-accept at waitTicks >= maxWaitTicks (never deadlocks!).
  assert.equal(
    visionCore.shouldAcceptPostOverlayBaseline({
      preCmp: { isTabSwitch: false, isTooltipLikely: true, changedCells: 28, changedQuadrants: 2 },
      preSlotCheck: { slotsChanged: true, changedCount: 3, totalChecked: 18 },
      waitTicks: 0,
      maxWaitTicks: 10,
    }),
    false
  );
  assert.equal(
    visionCore.shouldAcceptPostOverlayBaseline({
      preCmp: { isTabSwitch: false, isTooltipLikely: true, changedCells: 28, changedQuadrants: 2 },
      preSlotCheck: { slotsChanged: true, changedCount: 3, totalChecked: 18 },
      waitTicks: 10,
      maxWaitTicks: 10,
    }),
    true
  );

  // 3) Architectural invariant on scanner.html: the `else if (!lastPostOverlaySig)` branch MUST
  // use `shouldAcceptPostOverlayBaseline` and NEVER call `triggerInstantHide` or `runFullResScan`!
  const fs = require('fs');
  const path = require('path');
  const scannerHtml = fs.readFileSync(path.join(__dirname, '..', 'src', 'scanner.html'), 'utf8');
  const nullBaselineMatch = scannerHtml.match(
    /else if \(!lastPostOverlaySig\) \{([\s\S]*?)\} else \{\s*const cmpPost = compareSigs/
  );
  assert.ok(nullBaselineMatch, 'expected else if (!lastPostOverlaySig) block in scanner.html');
  const block = nullBaselineMatch[1];
  assert.equal(/shouldAcceptPostOverlayBaseline/.test(block), true);
  assert.equal(/triggerInstantHide/.test(block), false);
  assert.equal(/runFullResScan/.test(block), false);
});




