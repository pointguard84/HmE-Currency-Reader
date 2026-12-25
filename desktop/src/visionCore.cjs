'use strict';

/**
 * Pure, deterministic PoE2 Stash Vision Core (shared by Electron Desktop App & node:test).
 * Supports:
 * - All 11 Special Tabs + Sub-Tabs (Currency, Fragments, Augments, Gems, Breach, Ritual,
 *   Abyss, Delirium, Essence, Expedition, Flask & Charms)
 * - Normal 12x12 Stash Tabs (including Currency/Fragments/Jewels inside normal tabs)
 * - Double-sized Quad 24x24 Stash Tabs (small half-size icons ~18–36px)
 * - Tall 1x2 Flask slots while filtering out 2x3/2x4 gear crafting slots
 */

/**
 * Detects PoE2 occupied-slot interior background:
 * 1) Standard dark indigo-navy (#070B20 .. #1A2454) used in Currency, Special, Normal & Quad tabs
 * 2) Dark warm-amber / crimson / teal tint used behind Unique Flasks, Charms & Gems
 */
function isPoe2OccupiedSlotBg(r, g, b) {
  // PoE2 occupied stash slot interior (Currency, all Special Tabs, Flasks, Normal 12x12 & Quad 24x24)
  return b >= r + 4 && b >= g + 3 && r <= 34 && g <= 46 && b >= 14 && b <= 96;
}

/**
 * Splits a contiguous rectangular occupied region into individual grid cells,
 * handling both 12x12 Standard Tabs and 24x24 Quad Stash Tabs.
 */
function subdivideGridBlock(box, cellSize, maxCells = 576) {
  const cols = Math.max(1, Math.round(box.w / cellSize));
  const rows = Math.max(1, Math.round(box.h / cellSize));
  if (cols * rows > maxCells) return [];

  const cellW = box.w / cols;
  const cellH = box.h / rows;
  const ar = cellW / Math.max(1, cellH);
  if (ar < 0.72 || ar > 1.38) return [];

  const cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      cells.push({
        x: Math.round(box.x + c * cellW),
        y: Math.round(box.y + r * cellH),
        w: Math.round(cellW),
        h: Math.round(cellH),
        shape: 'square',
      });
    }
  }
  return cells;
}

/**
 * Detects all occupied PoE2 stash slots (square 1x1, quad 24x24 small 1x1, and tall 1x2 Flasks)
 * from raw RGBA pixels of the cropped ROI.
 */
function detectOccupiedSlotsFromRgba(rgba, width, height) {
  const totalPx = width * height;
  if (totalPx < 1024) return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx: 0 };

  // Build occupied-slot interior mask
  const mask = new Uint8Array(totalPx);
  for (let i = 0; i < totalPx; i++) {
    const k = i * 4;
    if (isPoe2OccupiedSlotBg(rgba[k], rgba[k + 1], rgba[k + 2])) {
      mask[i] = 1;
    }
  }

  // Morphological radius 1px preserves 3px Quad-Tab borders AND minimizes stray background noise on Special Tabs
  const morphR = 1;
  const dilated = new Uint8Array(totalPx);
  for (let y = morphR; y < height - morphR; y++) {
    const row = y * width;
    for (let x = morphR; x < width - morphR; x++) {
      let hit = 0;
      for (let dy = -morphR; dy <= morphR && !hit; dy++) {
        const rr = (y + dy) * width;
        for (let dx = -morphR; dx <= morphR; dx++) {
          if (mask[rr + x + dx]) {
            hit = 1;
            break;
          }
        }
      }
      dilated[row + x] = hit;
    }
  }

  // Connected component flood-fill
  const visited = new Uint8Array(totalPx);
  const minDim = Math.min(width, height);
  // Lower threshold down to ~15px so 24x24 Quad Stash Tab cells (~22-34px) are reliably captured!
  const minSlotPx = Math.max(15, Math.round(minDim * 0.02));
  const minArea = Math.round(minSlotPx * minSlotPx * 0.14);
  const rawBoxes = [];
  const queue = new Int32Array(totalPx);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (!dilated[idx] || visited[idx]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = idx;
      visited[idx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % width;
        const cy = (cur - cx) / width;
        area++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx > 0 && dilated[cur - 1] && !visited[cur - 1]) {
          visited[cur - 1] = 1;
          queue[tail++] = cur - 1;
        }
        if (cx + 1 < width && dilated[cur + 1] && !visited[cur + 1]) {
          visited[cur + 1] = 1;
          queue[tail++] = cur + 1;
        }
        if (cy > 0 && dilated[cur - width] && !visited[cur - width]) {
          visited[cur - width] = 1;
          queue[tail++] = cur - width;
        }
        if (cy + 1 < height && dilated[cur + width] && !visited[cur + width]) {
          visited[cur + width] = 1;
          queue[tail++] = cur + width;
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (area >= minArea && bw >= minSlotPx && bh >= minSlotPx) {
        rawBoxes.push({ x: minX, y: minY, w: bw, h: bh, area });
      }
    }
  }

  if (rawBoxes.length === 0) {
    return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx: 0 };
  }

  // Estimate unit cell size from square-ish candidate widths first
  const squareSizes = rawBoxes
    .filter((b) => {
      const ar = b.w / Math.max(1, b.h);
      return ar >= 0.75 && ar <= 1.33 && b.w <= width * 0.22;
    })
    .map((b) => Math.round((b.w + b.h) / 2))
    .sort((a, b) => a - b);

  const preliminarySqUnit =
    squareSizes.length > 0 ? squareSizes[Math.floor(squareSizes.length / 2)] : 0;

  // Detect exact grid cell pitch ONLY inside genuinely multi-cell merged blocks (never inside a single 1x1 orb!)
  function detectValleyPitch(boxes) {
    const pitches = [];
    const maxPitch = Math.round(minDim * 0.14);
    for (const b of boxes) {
      const ar = b.w / Math.max(1, b.h);
      // Skip 2x3/2x4 central gear crafting slots
      if (preliminarySqUnit > 0 && ar < 0.72 && b.w >= preliminarySqUnit * 1.38 && b.h >= preliminarySqUnit * 2.3) {
        continue;
      }
      const isMergedBlock =
        preliminarySqUnit > 0
          ? b.w >= preliminarySqUnit * 1.75 || b.h >= preliminarySqUnit * 1.75
          : ar >= 1.65 || ar <= 0.6 || b.w >= minDim * 0.18 || b.h >= minDim * 0.18;
      if (!isMergedBlock) continue;

      if (b.w >= minSlotPx * 3) {
        const valleys = [];
        let runStart = -1;
        for (let x = b.x; x < b.x + b.w; x++) {
          let hits = 0;
          for (let y = b.y; y < b.y + b.h; y++) {
            if (mask[y * width + x]) hits++;
          }
          const isValley = hits <= b.h * 0.1;
          if (isValley && runStart < 0) {
            runStart = x;
          } else if (!isValley && runStart >= 0) {
            if (x - runStart <= 5) valleys.push((runStart + x - 1) / 2);
            runStart = -1;
          }
        }
        for (let i = 1; i < valleys.length; i++) {
          const d = Math.round(valleys[i] - valleys[i - 1]);
          if (d >= minSlotPx && d <= maxPitch) pitches.push(d);
        }
      }
      if (b.h >= minSlotPx * 3) {
        const valleys = [];
        let runStart = -1;
        for (let y = b.y; y < b.y + b.h; y++) {
          let hits = 0;
          const row = y * width;
          for (let x = b.x; x < b.x + b.w; x++) {
            if (mask[row + x]) hits++;
          }
          const isValley = hits <= b.w * 0.1;
          if (isValley && runStart < 0) {
            runStart = y;
          } else if (!isValley && runStart >= 0) {
            if (y - runStart <= 5) valleys.push((runStart + y - 1) / 2);
            runStart = -1;
          }
        }
        for (let i = 1; i < valleys.length; i++) {
          const d = Math.round(valleys[i] - valleys[i - 1]);
          if (d >= minSlotPx && d <= maxPitch) pitches.push(d);
        }
      }
    }
    if (pitches.length < 2) return 0;
    pitches.sort((a, b) => a - b);
    return pitches[Math.floor(pitches.length / 2)];
  }

  const valleyPitch = detectValleyPitch(rawBoxes);

  let unitSlotPx;
  if (preliminarySqUnit > 0) {
    unitSlotPx =
      valleyPitch >= minSlotPx && valleyPitch < preliminarySqUnit * 0.65
        ? valleyPitch
        : preliminarySqUnit;
  } else if (valleyPitch >= minSlotPx) {
    unitSlotPx = valleyPitch;
  } else {
    // Check if there are tall 1x2 Flask slots (their width IS the unit slot width!)
    const tallWidths = rawBoxes
      .filter((b) => {
        const ar = b.w / Math.max(1, b.h);
        return ar >= 0.38 && ar <= 0.65 && b.w <= width * 0.16;
      })
      .map((b) => b.w)
      .sort((a, b) => a - b);
    unitSlotPx = tallWidths.length > 0 ? tallWidths[Math.floor(tallWidths.length / 2)] : Math.round(minDim * 0.08);
  }

  const isQuadTab = unitSlotPx > 0 && unitSlotPx <= width / 16.5;

  function hasBrightArt(box) {
    const padX = Math.max(2, Math.round(box.w * 0.12));
    const padY = Math.max(2, Math.round(box.h * 0.12));
    let bright = 0;
    const minBrightNeeded = box.w < 34 ? 8 : 16;
    for (let y = box.y + padY; y < box.y + box.h - padY; y++) {
      if (y < 0 || y >= height) continue;
      for (let x = box.x + padX; x < box.x + box.w - padX; x++) {
        if (x < 0 || x >= width) continue;
        const k = (y * width + x) * 4;
        if (rgba[k] > 58 || rgba[k + 1] > 58 || rgba[k + 2] > 76) {
          bright++;
          if (bright >= minBrightNeeded) return true;
        }
      }
    }
    return false;
  }

  const candidates = [];
  for (const box of rawBoxes) {
    const ar = box.w / Math.max(1, box.h);

    // Reject giant central crafting/weapon slots (2x3 or 2x4 equipment slots)
    if (ar < 0.72 && box.w >= unitSlotPx * 1.38 && box.h >= unitSlotPx * 2.3) {
      continue;
    }

    // Accept tall 1x2 Flask slots (width ~ 1 cell, height ~ 2 cells)
    if (
      ar >= 0.38 &&
      ar <= 0.66 &&
      box.w >= unitSlotPx * 0.72 &&
      box.w <= unitSlotPx * 1.32 &&
      box.h >= unitSlotPx * 1.5 &&
      box.h <= unitSlotPx * 2.4
    ) {
      if (hasBrightArt(box)) {
        candidates.push({
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
          shape: 'tall',
          isSmallQuad: isQuadTab || box.w < 38,
        });
      }
      continue;
    }

    // Standard single 1x1 square slot (Special Tab, Normal 12x12, or Quad 24x24)
    if (box.w <= unitSlotPx * 1.48 && box.h <= unitSlotPx * 1.48) {
      if (ar >= 0.72 && ar <= 1.38 && box.w >= unitSlotPx * 0.62 && hasBrightArt(box)) {
        candidates.push({
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
          shape: 'square',
          isSmallQuad: isQuadTab || box.w < 38,
        });
      }
      continue;
    }

    // Multi-cell contiguous grid block (common in Normal 12x12, Quad 24x24, Essence, Fragments)
    const subCells = subdivideGridBlock(box, unitSlotPx, 576);
    for (const sub of subCells) {
      if (hasBrightArt(sub)) {
        candidates.push({
          ...sub,
          isSmallQuad: isQuadTab || sub.w < 38,
        });
      }
    }
  }

  // Detect whether slots sit on a tight regular Normal/Quad grid (flush spacing <= 10% of slot width)
  let tightNeighborPairs = 0;
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i];
    for (let j = i + 1; j < candidates.length; j++) {
      const b = candidates[j];
      const sameRow = Math.abs(a.y - b.y) <= Math.max(4, unitSlotPx * 0.14);
      const dx = Math.abs(b.x - (a.x + a.w));
      const sameCol = Math.abs(a.x - b.x) <= Math.max(4, unitSlotPx * 0.14);
      const dy = Math.abs(b.y - (a.y + a.h));
      if ((sameRow && dx <= Math.max(5, unitSlotPx * 0.11)) || (sameCol && dy <= Math.max(5, unitSlotPx * 0.11))) {
        tightNeighborPairs++;
        break;
      }
    }
  }
  const isGridStash = isQuadTab || (candidates.length >= 6 && tightNeighborPairs >= candidates.length * 0.55);

  const rowTol = Math.max(12, Math.round(unitSlotPx * 0.5));
  candidates.sort((a, b) => Math.floor(a.y / rowTol) - Math.floor(b.y / rowTol) || a.x - b.x);

  return {
    slots: candidates,
    isQuadTab,
    isGridStash,
    unitSlotPx,
  };
}

/**
 * Counts vertical bright white Roman numeral strokes (II / III) in the bottom-right corner
 * of a PoE2 slot so Greater (II) and Perfect (III) variants resolve deterministically.
 */
function detectBottomRightRomanStrokes(rgba, width, height, box) {
  const x0 = Math.max(0, box.x + Math.floor(box.w * 0.58));
  const x1 = Math.min(width, box.x + box.w - 1);
  const y0 = Math.max(0, box.y + Math.floor(box.h * 0.62));
  const y1 = Math.min(height, box.y + box.h - 1);
  const minVerticalRun = Math.max(3, Math.round(box.h * 0.08));

  let strokes = 0;
  let inStroke = false;
  for (let x = x0; x < x1; x++) {
    let whitePx = 0;
    for (let y = y0; y < y1; y++) {
      const k = (y * width + x) * 4;
      const r = rgba[k];
      const g = rgba[k + 1];
      const b = rgba[k + 2];
      if (r > 178 && g > 178 && b > 178 && Math.max(r, g, b) - Math.min(r, g, b) < 48) {
        whitePx++;
      }
    }
    const active = whitePx >= minVerticalRun;
    if (active && !inStroke) {
      strokes++;
      inStroke = true;
    } else if (!active) {
      inStroke = false;
    }
  }
  return strokes;
}

function resolveTieredItemEntry(entries, romanStrokes) {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  if (entries.length === 1) return entries[0];
  const findPrefix = (prefix) =>
    entries.find((e) => String(e.name || '').toLowerCase().startsWith(prefix));
  const base =
    entries.find((e) => !/^(lesser|greater|perfect)\s/i.test(String(e.name || ''))) || entries[0];

  if (romanStrokes >= 3) return findPrefix('perfect ') || base;
  if (romanStrokes === 2) return findPrefix('greater ') || base;
  return base;
}

function buildNormalizedRgbVector(rgba, offsets) {
  const vec = new Float32Array(offsets.length * 3);
  let mean = 0;
  for (let i = 0; i < offsets.length; i++) {
    const k = offsets[i];
    const r = rgba[k];
    const g = rgba[k + 1];
    const b = rgba[k + 2];
    vec[i * 3] = r;
    vec[i * 3 + 1] = g;
    vec[i * 3 + 2] = b;
    mean += r + g + b;
  }
  mean /= Math.max(1, vec.length);
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    vec[i] -= mean;
    normSq += vec[i] * vec[i];
  }
  const invNorm = normSq > 1e-6 ? 1 / Math.sqrt(normSq) : 0;
  for (let i = 0; i < vec.length; i++) {
    vec[i] *= invNorm;
  }
  return vec;
}

function dotProduct(a, b) {
  let sum = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

/**
 * Classifies which Special Tab (and Sub-Tab key) a scanned batch of items belongs to.
 * Distinguishes:
 * - Quad Stash Tab (24x24) -> tabId: 'stash', subTabKey: 'Quad 24×24'
 * - Mixed-category Normal 12x12 Stash Tab -> tabId: 'stash', subTabKey: 'Normal 12×12'
 * - Currency/Items in Normal 12x12 grid when user selected 'stash' -> preserves 'stash'
 * - Specific Special Tab + Sub-Tab (e.g. Augments -> Runes vs Soul Cores vs Idols,
 *   Gems -> Uncut Gems vs Lineage Gems, Flask -> Unique Flasks vs Charms)
 */
function classifyDetectedTab(matchedItems, detectionMeta, activeTabId = 'currency') {
  if (detectionMeta?.isQuadTab) {
    return {
      tabId: 'stash',
      subTabKey: 'Quad 24×24',
    };
  }

  const tabVotes = new Map();
  const subVotes = new Map();
  let tallCount = 0;

  for (const item of matchedItems) {
    if (item.shape === 'tall') tallCount++;
    const tid = item.tabId || 'stash';
    tabVotes.set(tid, (tabVotes.get(tid) || 0) + 1);
    const sk = `${tid}::${item.subTab || 'Standard'}`;
    subVotes.set(sk, (subVotes.get(sk) || 0) + 1);
  }

  if (tallCount >= Math.max(1, Math.ceil(matchedItems.length * 0.4))) {
    return { tabId: 'flask', subTabKey: 'Unique Flasks' };
  }

  // Sort tabs by vote count
  const sortedTabs = Array.from(tabVotes.entries()).sort((a, b) => b[1] - a[1]);
  if (sortedTabs.length === 0) {
    return { tabId: activeTabId || 'currency', subTabKey: 'Standard' };
  }

  const [topTab, topCount] = sortedTabs[0];
  const dominantRatio = topCount / Math.max(1, matchedItems.length);

  // If items come from 3+ distinct Special Tab categories inside a regular grid -> Normal Stash Tab!
  if (detectionMeta?.isGridStash && (sortedTabs.length >= 3 || dominantRatio < 0.65 || activeTabId === 'stash')) {
    return {
      tabId: 'stash',
      subTabKey: 'Normal 12×12',
    };
  }

  // Pick dominant sub-tab inside the winning Special Tab
  let bestSub = 'Standard';
  let bestSubCount = 0;
  for (const [k, cnt] of subVotes.entries()) {
    if (k.startsWith(`${topTab}::`) && cnt > bestSubCount) {
      bestSubCount = cnt;
      bestSub = k.slice(topTab.length + 2);
    }
  }

  return { tabId: topTab, subTabKey: bestSub };
}

module.exports = {
  isPoe2OccupiedSlotBg,
  subdivideGridBlock,
  detectOccupiedSlotsFromRgba,
  detectBottomRightRomanStrokes,
  resolveTieredItemEntry,
  buildNormalizedRgbVector,
  dotProduct,
  classifyDetectedTab,
};
