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
  assert.deepEqual(poeNinja.mapCategoryToTabId('Expedition'), { tabId: 'expedition', subTab: 'Artifacts & Sagas' });
  assert.deepEqual(poeNinja.mapCategoryToTabId('Fragments', "Medved's Saga"), {
    tabId: 'expedition',
    subTab: 'Artifacts & Sagas',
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

test('v2.3.0 architecture: zero-mouse-lag (no forward:true, no 1Hz desktopCapturer polling) & screenshot-safe (no setContentProtection(true))', () => {
  const fs = require('fs');
  const path = require('path');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.cjs'), 'utf8');
  const mainCode = mainSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const scannerPath = path.join(__dirname, '..', 'src', 'scanner.html');

  assert.equal(fs.existsSync(scannerPath), true, 'scanner.html must exist for persistent low-overhead desktop capture');
  assert.equal(/forward\s*:\s*true/.test(mainCode), false, 'overlay must NEVER use setIgnoreMouseEvents(..., { forward: true })');
  assert.equal(/setContentProtection\s*\(\s*true\s*\)/.test(mainCode), false, 'overlay/summary must NEVER enable WDA_EXCLUDEFROMCAPTURE so screenshots work');
  assert.equal(updater.resolveUpdatableRelativePath('repo-main/desktop/src/scanner.html'), 'src/scanner.html');
});


