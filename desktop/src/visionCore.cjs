'use strict';

/**
 * Pure, deterministic PoE2 Stash Vision Core (UMD: shared by Electron Renderer & Node tests).
 * Covers:
 * - All 11 Special Tabs + all Sub-Tabs (Currency, Fragments/Tablets/Trials, Augments 1-5,
 *   Gems, Breach, Ritual, Abyss, Delirium, Essence, Expedition, Flask & Charms)
 * - Normal 12x12 Stash Tabs & Double-Sized Quad 24x24 Stash Tabs (small half-size icons)
 * - Single 1x1, large 2x2 (Fragments/Breach/Expedition), and tall 1x2 Flask slots
 * - Horizontal row baseline alignment (all price tags sit on one straight bottom line)
 * - Ultra-fast 1 Hz Stash-Open detector for flicker-free zero-idle-scan overlay visibility
 */
(function initExileLensVisionCore(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.ExileLensVisionCore = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function buildVisionCore() {
  /**
   * Detects the exact PoE2 occupied-slot deep indigo-navy interior background
   * (#060A24 .. #1C225F) while strictly rejecting cool gray/blue stone tab wallpapers.
   * Verified across all 15 real in-game PoE2 Special, Normal, and Quad Stash screenshots.
   */
  function isPoe2OccupiedSlotBg(r, g, b) {
    return (
      b >= r + 10 &&
      b >= g + 9 &&
      b >= r * 1.48 &&
      b >= g * 1.32 &&
      r <= 44 &&
      g <= 52 &&
      b >= 18 &&
      b <= 135
    );
  }

  /**
   * Detects PoE2 occupied-slot indigo interior when Windows 11 HDR / WGC / Chromium
   * desktopCapturer delivers linear-gamma darkened frames (gamma ~1.8..2.4), where
   * normal sRGB indigo [14, 18, 46] collapses to [0, 1, 6] .. [2, 4, 16].
   * Strictly rejects pure black [0,0,0], neutral gray, and darkened stone/bronze backgrounds.
   */
  function isLinearDarkenedIndigoBg(r, g, b) {
    if (r === 0 && g <= 1 && b >= 2 && b <= 42) return true;
    return (
      r <= 12 &&
      g <= 16 &&
      b >= 3 &&
      b <= 42 &&
      b >= r + 3 &&
      b >= g + 2 &&
      b >= r * 1.9 &&
      b >= g * 1.45
    );
  }

  /**
   * Precomputed 256-entry IEC 61966-2-1 linear-to-sRGB transfer LUT.
   * Restores double-gamma / linear-darkened captures back to true sRGB in < 1.5 ms
   * so indigo slot boundaries, poe.ninja icon templates, Roman II/III strokes, and
   * stack-count digit OCR all recover full sRGB contrast simultaneously.
   */
  const LINEAR_TO_SRGB_LUT = (() => {
    const lut = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      const lin = i / 255;
      const srgb =
        lin <= 0.0031308
          ? 12.92 * lin
          : 1.055 * Math.pow(lin, 1 / 2.4) - 0.055;
      lut[i] = Math.round(Math.max(0, Math.min(1, srgb)) * 255);
    }
    return lut;
  })();

  function applyLinearToSrgbLut(rgba) {
    const out = new Uint8ClampedArray(rgba.length);
    const lut = LINEAR_TO_SRGB_LUT;
    for (let i = 0; i < rgba.length; i += 4) {
      out[i] = lut[rgba[i]];
      out[i + 1] = lut[rgba[i + 1]];
      out[i + 2] = lut[rgba[i + 2]];
      out[i + 3] = rgba[i + 3];
    }
    return out;
  }

  /**
   * Relaxed indigo-tint detector used ONLY as Pass 2A fallback when Pass 1 misses slots
   * (e.g., Windows HDR black-level lift, Windows Night Light reducing blue, or dark gamma).
   */
  function isRelaxedOccupiedSlotBg(r, g, b) {
    const bgDiff = b - g;
    const grDiff = g - r;
    return (
      b >= r + 10 &&
      bgDiff >= 8 &&
      bgDiff >= grDiff + 3 &&
      b >= r * 1.18 &&
      r <= 88 &&
      g <= 96 &&
      b >= 14 &&
      b <= 170
    );
  }

  /**
   * Detects PoE2 Ritual Altar affordable slot backgrounds (standard indigo + hovered/brighter
   * slate-blue cells) while rejecting warm stone, bronze frames, and bright text.
   */
  function isRitualAffordableSlotBg(r, g, b) {
    if (isPoe2OccupiedSlotBg(r, g, b)) return true;
    const bgDiff = b - g;
    const grDiff = g - r;
    return (
      b >= r + 10 &&
      bgDiff >= 5 &&
      bgDiff >= grDiff &&
      b >= r * 1.24 &&
      b >= g * 1.12 &&
      r <= 78 &&
      g <= 86 &&
      b >= 22 &&
      b <= 165
    );
  }

  /**
   * Detects PoE2 Ritual Altar unaffordable-item dark crimson/burgundy slot background
   * (#1E0507 .. #AA2C30, including hovered crimson cells) — used for expensive Omens (>1d),
   * Headhunter, Mageblood, etc. whenever the player does not yet have enough Tribute.
   * Rejects warm orange-bronze stone (where g - b is large relative to r - g).
   */
  function isRitualCrimsonSlotBg(r, g, b) {
    const rg = r - g;
    const gb = g - b;
    return (
      rg >= 9 &&
      r >= b + 9 &&
      r >= g * 1.35 &&
      r >= b * 1.35 &&
      r >= 18 &&
      r <= 172 &&
      g <= 74 &&
      b <= 74 &&
      (gb <= 4 || rg >= gb * 2.8)
    );
  }

  /**
   * Detects HDR linear-gamma darkened Ritual crimson slot interiors (gamma ~1.8..2.4).
   */
  function isRitualLinearDarkCrimsonBg(r, g, b) {
    return (
      r >= 4 &&
      r <= 44 &&
      g <= 14 &&
      b <= 14 &&
      r >= g + 3 &&
      r >= b + 3 &&
      r >= g * 1.85 &&
      r >= b * 1.85
    );
  }

  /**
   * Detects PoE2 Ritual Altar deferred-item saturated amber/gold slot background
   * while strictly rejecting warm dark-brown PoE2 stone/wood UI menu panels.
   */
  function isRitualDeferredSlotBg(r, g, b) {
    return (
      r >= 54 &&
      r <= 165 &&
      g >= 34 &&
      g <= 128 &&
      b <= 42 &&
      r >= b + 34 &&
      g >= b + 18 &&
      r >= b * 2.1 &&
      g >= b * 1.55 &&
      r >= g &&
      r <= g * 1.85
    );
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
   * Verifies that a detected tinted component outlines a genuine flat-filled rectangular PoE2
   * Stash or Ritual slot (solid tint along outer perimeter & corners, low RGB perimeter variance),
   * rejecting circular red Support Gem icons, textured blue Skill Icons, and ghost silhouettes.
   */
  function hasFlatSlotPerimeter(mask, rgba, width, height, box, opts = {}) {
    if (!mask || !box || box.w < 14 || box.h < 14) return false;
    const minPerimRatio = Number.isFinite(opts.minPerimRatio) ? opts.minPerimRatio : 0.24;
    const minCorners = Number.isFinite(opts.minCorners) ? opts.minCorners : 2;
    const maxStd = Number.isFinite(opts.maxStd) ? opts.maxStd : 26;

    const x0 = Math.max(0, box.x + 1);
    const x1 = Math.min(width - 1, box.x + box.w - 2);
    const y0 = Math.max(0, box.y + 1);
    const y1 = Math.min(height - 1, box.y + box.h - 2);
    if (x1 <= x0 + 4 || y1 <= y0 + 4) return false;

    let perimTotal = 0;
    let perimTint = 0;
    let rSum = 0, gSum = 0, bSum = 0;
    let rSq = 0, gSq = 0, bSq = 0;
    let rgbCount = 0;

    const samplePerimIdx = (idxA, idxB) => {
      const hitIdx = mask[idxA] ? idxA : mask[idxB] ? idxB : -1;
      if (hitIdx >= 0) {
        perimTint++;
        if (rgba) {
          const k = hitIdx * 4;
          const r = rgba[k], g = rgba[k + 1], b = rgba[k + 2];
          rSum += r; gSum += g; bSum += b;
          rSq += r * r; gSq += g * g; bSq += b * b;
          rgbCount++;
        }
      }
    };

    for (let x = x0; x <= x1; x++) {
      perimTotal += 2;
      samplePerimIdx(y0 * width + x, Math.min(height - 1, y0 + 1) * width + x);
      samplePerimIdx(y1 * width + x, Math.max(0, y1 - 1) * width + x);
    }
    for (let y = y0 + 1; y < y1; y++) {
      perimTotal += 2;
      const row = y * width;
      samplePerimIdx(row + x0, row + Math.min(width - 1, x0 + 1));
      samplePerimIdx(row + x1, row + Math.max(0, x1 - 1));
    }
    const perimRatio = perimTint / Math.max(1, perimTotal);
    if (perimRatio < minPerimRatio) return false;

    if (rgba && rgbCount >= 16) {
      const mr = rSum / rgbCount;
      const mg = gSum / rgbCount;
      const mb = bSum / rgbCount;
      const stdR = Math.sqrt(Math.max(0, rSq / rgbCount - mr * mr));
      const stdG = Math.sqrt(Math.max(0, gSq / rgbCount - mg * mg));
      const stdB = Math.sqrt(Math.max(0, bSq / rgbCount - mb * mb));
      if (Math.max(stdR, stdG, stdB) > maxStd) return false;
    }

    // Check 4 corner patches: real rectangular PoE2 slots have solid tint fill in >= 2 (Stash) or >= 3 (Ritual) corners
    // (circular Support Gem icons have 0-1 solid corners; top-left stack digits cover at most 1 corner)
    const cSz = Math.max(3, Math.min(6, Math.floor(Math.min(box.w, box.h) * 0.14)));
    const corners = [
      [x0, y0],
      [x1 - cSz + 1, y0],
      [x0, y1 - cSz + 1],
      [x1 - cSz + 1, y1 - cSz + 1],
    ];
    let solidCorners = 0;
    for (const [cx0, cy0] of corners) {
      let hits = 0;
      for (let dy = 0; dy < cSz; dy++) {
        const py = Math.max(0, Math.min(height - 1, cy0 + dy));
        const row = py * width;
        for (let dx = 0; dx < cSz; dx++) {
          const px = Math.max(0, Math.min(width - 1, cx0 + dx));
          if (mask[row + px]) hits++;
        }
      }
      if (hits >= 2) solidCorners++;
    }
    return solidCorners >= minCorners;
  }

  function hasOccupiedSlotPerimeter(mask, width, height, box, rgba = null) {
    return hasFlatSlotPerimeter(mask, rgba, width, height, box, {
      minPerimRatio: 0.24,
      minCorners: 2,
      maxStd: 24,
    });
  }

  /**
   * Determines whether a ~2x2 square occupied region has an internal dark metal grid divider
   * (meaning it is a 2x2 cluster of adjacent 1x1 slots in a Normal/Quad/Essence tab)
   * versus a single large 2x2 slot (such as the center Simulacrum/Keystone slot in Fragments Tab).
   */
  function hasInternalGridDivider(rgba, mask, width, height, box) {
    const midX = box.x + Math.floor(box.w / 2);
    const midY = box.y + Math.floor(box.h / 2);
    const bandX = Math.max(3, Math.round(box.w * 0.08));
    const bandY = Math.max(3, Math.round(box.h * 0.08));

    // A real grid seam between 1x1 slots is DARK (not bright item art!) AND non-indigo
    // across nearly the entire span including the top/bottom rims.
    let hasVertDivider = false;
    for (let x = Math.max(box.x + 2, midX - bandX); x <= Math.min(box.x + box.w - 3, midX + bandX); x++) {
      let darkSeamHits = 0;
      let rimDarkHits = 0;
      let rimTotal = 0;
      const rimLen = Math.max(6, Math.round(box.h * 0.14));
      for (let y = box.y + 2; y < box.y + box.h - 2; y++) {
        if (y < 0 || y >= height || x < 0 || x >= width) continue;
        const idx = y * width + x;
        const k = idx * 4;
        const lum = (rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) >> 8;
        const isDarkSeam = !mask[idx] && lum <= 40;
        if (isDarkSeam) darkSeamHits++;
        if (y < box.y + 2 + rimLen || y >= box.y + box.h - 2 - rimLen) {
          rimTotal++;
          if (isDarkSeam) rimDarkHits++;
        }
      }
      if (darkSeamHits >= box.h * 0.65 && rimTotal > 0 && rimDarkHits >= rimTotal * 0.72) {
        hasVertDivider = true;
        break;
      }
    }

    let hasHorizDivider = false;
    for (let y = Math.max(box.y + 2, midY - bandY); y <= Math.min(box.y + box.h - 3, midY + bandY); y++) {
      let darkSeamHits = 0;
      let rimDarkHits = 0;
      let rimTotal = 0;
      const rimLen = Math.max(6, Math.round(box.w * 0.14));
      const row = y * width;
      for (let x = box.x + 2; x < box.x + box.w - 2; x++) {
        if (y < 0 || y >= height || x < 0 || x >= width) continue;
        const idx = row + x;
        const k = idx * 4;
        const lum = (rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) >> 8;
        const isDarkSeam = !mask[idx] && lum <= 40;
        if (isDarkSeam) darkSeamHits++;
        if (x < box.x + 2 + rimLen || x >= box.x + box.w - 2 - rimLen) {
          rimTotal++;
          if (isDarkSeam) rimDarkHits++;
        }
      }
      if (darkSeamHits >= box.w * 0.65 && rimTotal > 0 && rimDarkHits >= rimTotal * 0.72) {
        hasHorizDivider = true;
        break;
      }
    }

    return hasVertDivider || hasHorizDivider;
  }

  /**
   * Checks whether a candidate slot contains real bright or chromatic item art
   * (rejecting empty dim gray PoE2 ghost slot silhouettes).
   */
  function hasBrightArtInRgba(rgba, width, height, box) {
    const padX = Math.max(2, Math.round(box.w * 0.12));
    const padY = Math.max(2, Math.round(box.h * 0.12));
    let bright = 0;
    const minBrightNeeded = box.w < 34 ? 8 : 16;
    for (let y = box.y + padY; y < box.y + box.h - padY; y++) {
      if (y < 0 || y >= height) continue;
      for (let x = box.x + padX; x < box.x + box.w - padX; x++) {
        if (x < 0 || x >= width) continue;
        const k = (y * width + x) * 4;
        const r = rgba[k];
        const g = rgba[k + 1];
        const b = rgba[k + 2];
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        if (r > 76 || g > 76 || b > 96 || (maxC >= 58 && maxC - minC >= 20)) {
          bright++;
          if (bright >= minBrightNeeded) return true;
        }
      }
    }
    return false;
  }

  /**
   * Merges split indigo-background fragments belonging to the same single PoE2 slot
   * (e.g. wide/bright Currency, Scroll, Vaal, Essence, or Rune icons that bisect their slot interior).
   */
  function mergeSplitSlotFragments(rawBoxes, unitSlotPx) {
    if (!unitSlotPx || rawBoxes.length < 2) return rawBoxes;
    const maxMerged = unitSlotPx * 1.32;
    const maxGap = Math.max(6, unitSlotPx * 0.42);
    const items = rawBoxes.map((b) => ({ ...b }));
    let mergedAny = true;

    while (mergedAny) {
      mergedAny = false;
      for (let i = 0; i < items.length; i++) {
        const a = items[i];
        if (!a) continue;
        if (a.w >= unitSlotPx * 0.86 && a.h >= unitSlotPx * 0.86) continue;

        for (let j = i + 1; j < items.length; j++) {
          const b = items[j];
          if (!b) continue;
          if (b.w >= unitSlotPx * 0.86 && b.h >= unitSlotPx * 0.86) continue;

          const ux0 = Math.min(a.x, b.x);
          const uy0 = Math.min(a.y, b.y);
          const ux1 = Math.max(a.x + a.w, b.x + b.w);
          const uy1 = Math.max(a.y + a.h, b.y + b.h);
          const uw = ux1 - ux0;
          const uh = uy1 - uy0;
          if (uw > maxMerged || uh > maxMerged) continue;

          const gapX = Math.max(0, Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w)));
          const gapY = Math.max(0, Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h)));
          if (gapX > maxGap || gapY > maxGap) continue;

          items[i] = { x: ux0, y: uy0, w: uw, h: uh, area: a.area + b.area };
          items[j] = null;
          mergedAny = true;
          break;
        }
      }
    }

    return items.filter(Boolean);
  }

  /**
   * Aligns every visual row of slots to a single exact horizontal baseline (`bottomY`)
   * so overlay price tags render along one razor-straight line at the bottom edge of each item.
   */
  function alignSlotRowBaselines(slots, unitSlotPx) {
    if (!Array.isArray(slots) || slots.length === 0) return [];
    const tol = Math.max(6, Math.round((unitSlotPx || 52) * 0.16));
    const rows = [];

    for (const slot of slots) {
      const cy = slot.y + slot.h / 2;
      const groupKey = slot.isLarge2x2 ? 'large2x2' : slot.shape || 'square';
      let targetRow = null;
      for (const row of rows) {
        if (row.groupKey === groupKey && Math.abs(cy - row.anchorCy) <= tol) {
          targetRow = row;
          break;
        }
      }
      if (!targetRow) {
        targetRow = { groupKey, anchorCy: cy, items: [] };
        rows.push(targetRow);
      }
      targetRow.items.push(slot);
      targetRow.anchorCy =
        targetRow.items.reduce((acc, it) => acc + it.y + it.h / 2, 0) / targetRow.items.length;
    }

    rows.sort((a, b) => a.anchorCy - b.anchorCy);
    rows.forEach((row, rowIdx) => {
      const bottoms = row.items.map((it) => it.y + it.h).sort((a, b) => a - b);
      const medianBottom = bottoms[Math.floor(bottoms.length / 2)];
      for (const it of row.items) {
        it.bottomY = Math.round(medianBottom);
        it.rowIndex = rowIdx;
      }
    });

    return slots;
  }

  /**
   * Core mask-based occupied-slot extraction (used by Pass 1 exact indigo & Pass 2A relaxed HDR/Night-Light tint).
   */
  function extractSlotsFromBgMask(rgba, width, height, bgPredicate) {
    const totalPx = width * height;
    if (totalPx < 1024) return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx: 0 };

    const mask = new Uint8Array(totalPx);
    let maskHits = 0;
    for (let i = 0; i < totalPx; i++) {
      const k = i * 4;
      if (bgPredicate(rgba[k], rgba[k + 1], rgba[k + 2])) {
        mask[i] = 1;
        maskHits++;
      }
    }
    if (maskHits < 64 || maskHits > totalPx * 0.58) {
      return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx: 0 };
    }

    // 3x3 morphological closing connects thin internal icon interruptions inside one slot
    // without bridging across the dark metal borders between neighboring slots.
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

    const visited = new Uint8Array(totalPx);
    const minDim = Math.min(width, height);
    const minSlotPx = Math.max(15, Math.round(minDim * 0.02));
    const minFragPx = Math.max(10, Math.round(minDim * 0.014));
    const minFragArea = Math.round(minFragPx * minFragPx * 0.25);
    let rawBoxes = [];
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
        if (area >= minFragArea && bw >= minFragPx && bh >= minFragPx) {
          rawBoxes.push({ x: minX, y: minY, w: bw, h: bh, area });
        }
      }
    }

    // Estimate 1x1 unit slot size using ONLY real occupied-slot rectangles (solid indigo perimeter)
    const squareSizes = rawBoxes
      .filter((b) => {
        const ar = b.w / Math.max(1, b.h);
        return (
          b.w >= minSlotPx &&
          b.h >= minSlotPx &&
          ar >= 0.78 &&
          ar <= 1.28 &&
          b.w <= width * 0.16 &&
          hasOccupiedSlotPerimeter(mask, width, height, b)
        );
      })
      .map((b) => Math.round((b.w + b.h) / 2))
      .sort((a, b) => a - b);

    const preliminarySqUnit =
      squareSizes.length > 0 ? squareSizes[Math.floor(squareSizes.length / 2)] : 0;

    function detectValleyPitch(boxes) {
      const pitches = [];
      const maxPitch = Math.round(minDim * 0.14);
      for (const b of boxes) {
        if (b.w < minSlotPx || b.h < minSlotPx) continue;
        if (!hasOccupiedSlotPerimeter(mask, width, height, b)) continue;
        const ar = b.w / Math.max(1, b.h);
        if (
          preliminarySqUnit > 0 &&
          ar < 0.72 &&
          b.w >= preliminarySqUnit * 1.38 &&
          b.h >= preliminarySqUnit * 2.3
        ) {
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
            if (isValley && runStart < 0) runStart = x;
            else if (!isValley && runStart >= 0) {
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
            if (isValley && runStart < 0) runStart = y;
            else if (!isValley && runStart >= 0) {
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
      const tallWidths = rawBoxes
        .filter((b) => {
          const ar = b.w / Math.max(1, b.h);
          return (
            b.w >= minSlotPx &&
            ar >= 0.38 &&
            ar <= 0.65 &&
            b.w <= width * 0.16 &&
            hasOccupiedSlotPerimeter(mask, width, height, b)
          );
        })
        .map((b) => b.w)
        .sort((a, b) => a - b);
      unitSlotPx =
        tallWidths.length > 0
          ? tallWidths[Math.floor(tallWidths.length / 2)]
          : Math.max(24, Math.min(Math.round(minDim * 0.12), Math.round(width / 12.2)));
    }

    // Merge split slot fragments before final filtering
    rawBoxes = mergeSplitSlotFragments(rawBoxes, unitSlotPx);

    // Preliminary small-cell flag; final isQuadTab is confirmed ONLY after filtering real occupied candidates
    const preliminaryQuad = rawBoxes.length > 0 && unitSlotPx > 0 && unitSlotPx <= width / 16.5;
    const minArea = Math.round(minSlotPx * minSlotPx * 0.18);

    const candidates = [];
    for (const box of rawBoxes) {
      if (box.w < minSlotPx || box.h < minSlotPx || box.area < minArea) continue;
      if (!hasOccupiedSlotPerimeter(mask, width, height, box, rgba)) continue;
      const ar = box.w / Math.max(1, box.h);

      // Reject giant central crafting/weapon slots (2x3 or 2x4 equipment slots in Currency / Essence tabs)
      if (ar < 0.72 && box.w >= unitSlotPx * 1.38 && box.h >= unitSlotPx * 2.3) {
        continue;
      }

      // Accept tall 1x2 Flask slots
      if (
        ar >= 0.38 &&
        ar <= 0.66 &&
        box.w >= unitSlotPx * 0.72 &&
        box.w <= unitSlotPx * 1.32 &&
        box.h >= unitSlotPx * 1.5 &&
        box.h <= unitSlotPx * 2.4
      ) {
        if (hasBrightArtInRgba(rgba, width, height, box)) {
          candidates.push({
            x: box.x,
            y: box.y,
            w: box.w,
            h: box.h,
            shape: 'tall',
            isSmallQuad: preliminaryQuad || box.w < 38,
          });
        }
        continue;
      }

      // Standard single 1x1 square slot (Special Tab, Normal 12x12, or Quad 24x24)
      if (box.w <= unitSlotPx * 1.48 && box.h <= unitSlotPx * 1.48) {
        if (
          ar >= 0.72 &&
          ar <= 1.38 &&
          box.w >= unitSlotPx * 0.64 &&
          box.h >= unitSlotPx * 0.64 &&
          hasBrightArtInRgba(rgba, width, height, box)
        ) {
          candidates.push({
            x: box.x,
            y: box.y,
            w: box.w,
            h: box.h,
            shape: 'square',
            isSmallQuad: preliminaryQuad || box.w < 38,
          });
        }
        continue;
      }

      // Single large 2x2 square slot (e.g. Fragments Simulacrum / Breachstone / Expedition 2x2)
      // Preserve intact if there is NO internal dark metal grid seam splitting it into 4 adjacent 1x1 slots.
      if (
        ar >= 0.78 &&
        ar <= 1.28 &&
        box.w >= unitSlotPx * 1.52 &&
        box.w <= unitSlotPx * 2.65 &&
        box.h >= unitSlotPx * 1.52 &&
        box.h <= unitSlotPx * 2.65 &&
        !hasInternalGridDivider(rgba, mask, width, height, box)
      ) {
        if (hasBrightArtInRgba(rgba, width, height, box)) {
          candidates.push({
            x: box.x,
            y: box.y,
            w: box.w,
            h: box.h,
            shape: 'square',
            isLarge2x2: true,
            isSmallQuad: false,
          });
        }
        continue;
      }

      // Multi-cell contiguous grid block (Normal 12x12, Quad 24x24, tightly adjacent Essence/Stash cells)
      const subCells = subdivideGridBlock(box, unitSlotPx, 576);
      for (const sub of subCells) {
        if (hasOccupiedSlotPerimeter(mask, width, height, sub, rgba) && hasBrightArtInRgba(rgba, width, height, sub)) {
          candidates.push({
            ...sub,
            isSmallQuad: preliminaryQuad || sub.w < 38,
          });
        }
      }
    }

    if (candidates.length === 0) {
      return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx };
    }

    // Detect regular tight Normal/Quad grid layout (cells touching within <= 4px, unlike Special Tabs)
    let tightNeighborPairs = 0;
    for (let i = 0; i < candidates.length; i++) {
      const a = candidates[i];
      for (let j = i + 1; j < candidates.length; j++) {
        const b = candidates[j];
        const sameRow = Math.abs(a.y - b.y) <= Math.max(3, unitSlotPx * 0.10);
        const dx = Math.abs(b.x - (a.x + a.w));
        const sameCol = Math.abs(a.x - b.x) <= Math.max(3, unitSlotPx * 0.10);
        const dy = Math.abs(b.y - (a.y + a.h));
        if ((sameRow && dx <= Math.max(4, unitSlotPx * 0.08)) || (sameCol && dy <= Math.max(4, unitSlotPx * 0.08))) {
          tightNeighborPairs++;
          break;
        }
      }
    }
    const isQuadTab =
      preliminaryQuad &&
      (candidates.length >= 2 ||
        (candidates.length === 1 && unitSlotPx <= width / 18.0 && detectEmptyGridStashFromRgba(rgba, width, height) === 'quad'));
    const isGridStash =
      isQuadTab || (candidates.length >= 6 && tightNeighborPairs >= candidates.length * 0.55);

    alignSlotRowBaselines(candidates, unitSlotPx);
    candidates.sort((a, b) => a.rowIndex - b.rowIndex || a.x - b.x);

    return {
      slots: candidates,
      isQuadTab,
      isGridStash,
      unitSlotPx,
    };
  }

  /**
   * Pass 2B chroma-invariant fallback (ONLY runs if BOTH Pass 1 and Pass 2A find 0 slots,
   * e.g. extreme Windows Night Light where blue <= red or heavy custom GPU color filters).
   */
  function detectSlotsByBrightIconsFallback(rgba, width, height) {
    const totalPx = width * height;
    if (totalPx < 4096) return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx: 0 };

    let darkCount = 0;
    let sampleCount = 0;
    const step = Math.max(1, Math.floor(totalPx / 2400));
    for (let i = 0; i < totalPx; i += step) {
      const k = i * 4;
      const lum = (rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) >> 8;
      sampleCount++;
      if (lum <= 95) darkCount++;
    }
    if (sampleCount === 0 || darkCount / sampleCount < 0.52) {
      return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx: 0 };
    }

    const fg = new Uint8Array(totalPx);
    for (let i = 0; i < totalPx; i++) {
      const k = i * 4;
      const r = rgba[k];
      const g = rgba[k + 1];
      const b = rgba[k + 2];
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      if (lum >= 110 || (maxC >= 96 && maxC - minC >= 36)) {
        fg[i] = 1;
      }
    }

    const dil = new Uint8Array(totalPx);
    for (let y = 2; y < height - 2; y++) {
      const row = y * width;
      for (let x = 2; x < width - 2; x++) {
        let hit = 0;
        for (let dy = -2; dy <= 2 && !hit; dy++) {
          const rr = (y + dy) * width;
          for (let dx = -2; dx <= 2; dx++) {
            if (fg[rr + x + dx]) {
              hit = 1;
              break;
            }
          }
        }
        dil[row + x] = hit;
      }
    }

    const minDim = Math.min(width, height);
    const estSlot = Math.max(24, Math.min(Math.round(minDim * 0.12), Math.round(minDim / 11.5)));
    const minBlob = Math.max(12, Math.round(estSlot * 0.28));
    const maxBlob = Math.round(estSlot * 1.45);
    const visited = new Uint8Array(totalPx);
    const queue = new Int32Array(totalPx);
    const blobs = [];

    for (let y = 2; y < height - 2; y++) {
      for (let x = 2; x < width - 2; x++) {
        const idx = y * width + x;
        if (!dil[idx] || visited[idx]) continue;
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
          if (cx > 0 && dil[cur - 1] && !visited[cur - 1]) {
            visited[cur - 1] = 1;
            queue[tail++] = cur - 1;
          }
          if (cx + 1 < width && dil[cur + 1] && !visited[cur + 1]) {
            visited[cur + 1] = 1;
            queue[tail++] = cur + 1;
          }
          if (cy > 0 && dil[cur - width] && !visited[cur - width]) {
            visited[cur - width] = 1;
            queue[tail++] = cur - width;
          }
          if (cy + 1 < height && dil[cur + width] && !visited[cur + width]) {
            visited[cur + width] = 1;
            queue[tail++] = cur + width;
          }
        }
        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        if (bw >= minBlob && bh >= minBlob && bw <= maxBlob && bh <= maxBlob && area >= minBlob * minBlob * 0.35) {
          const ar = bw / Math.max(1, bh);
          if (ar >= 0.48 && ar <= 1.85) {
            blobs.push({ x: minX, y: minY, w: bw, h: bh, area });
          }
        }
      }
    }

    if (blobs.length === 0 || blobs.length > 260) {
      return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx: 0 };
    }

    const sizes = blobs.map((b) => Math.max(b.w, b.h)).sort((a, b) => a - b);
    const medBlob = sizes[Math.floor(sizes.length / 2)];
    const unitSlotPx = Math.max(24, Math.min(Math.round(minDim * 0.14), Math.round(medBlob * 1.18)));
    const slots = [];
    for (const b of blobs) {
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      const sx = Math.max(0, Math.min(width - unitSlotPx, Math.round(cx - unitSlotPx / 2)));
      const sy = Math.max(0, Math.min(height - unitSlotPx, Math.round(cy - unitSlotPx / 2)));
      const sw = Math.min(unitSlotPx, width - sx);
      const sh = Math.min(unitSlotPx, height - sy);

      let rimTotal = 0;
      let rimDark = 0;
      const rx0 = sx + 2;
      const rx1 = sx + sw - 3;
      const ry0 = sy + 2;
      const ry1 = sy + sh - 3;
      for (let px = rx0; px <= rx1; px += 2) {
        const kTop = (ry0 * width + px) * 4;
        const kBot = (ry1 * width + px) * 4;
        rimTotal += 2;
        if (((rgba[kTop] * 77 + rgba[kTop + 1] * 150 + rgba[kTop + 2] * 29) >> 8) <= 46) rimDark++;
        if (((rgba[kBot] * 77 + rgba[kBot + 1] * 150 + rgba[kBot + 2] * 29) >> 8) <= 46) rimDark++;
      }
      for (let py = ry0; py <= ry1; py += 2) {
        const kL = (py * width + rx0) * 4;
        const kR = (py * width + rx1) * 4;
        rimTotal += 2;
        if (((rgba[kL] * 77 + rgba[kL + 1] * 150 + rgba[kL + 2] * 29) >> 8) <= 46) rimDark++;
        if (((rgba[kR] * 77 + rgba[kR + 1] * 150 + rgba[kR + 2] * 29) >> 8) <= 46) rimDark++;
      }
      if (rimTotal === 0 || rimDark / rimTotal < 0.52) continue;

      const dup = slots.some(
        (s) => Math.abs(s.x - sx) < unitSlotPx * 0.55 && Math.abs(s.y - sy) < unitSlotPx * 0.55
      );
      if (dup) continue;
      slots.push({
        x: sx,
        y: sy,
        w: sw,
        h: sh,
        shape: 'square',
        isSmallQuad: unitSlotPx < 38,
      });
    }

    if (slots.length === 0) {
      return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx: 0 };
    }

    alignSlotRowBaselines(slots, unitSlotPx);
    slots.sort((a, b) => a.rowIndex - b.rowIndex || a.x - b.x);
    return {
      slots,
      isQuadTab: slots.length >= 4 && unitSlotPx > 0 && unitSlotPx <= width / 17.5,
      isGridStash: false,
      unitSlotPx,
      detectionPass: '2B-bright-fallback',
    };
  }

  function estimateBlackFloorLum(rgba, width, height) {
    const totalPx = width * height;
    const step = Math.max(1, Math.floor(totalPx / 1200));
    const samples = [];
    for (let i = 0; i < totalPx; i += step) {
      const k = i * 4;
      samples.push((rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) >> 8);
    }
    if (samples.length === 0) return 0;
    samples.sort((a, b) => a - b);
    return samples[Math.floor(samples.length * 0.05)];
  }

  function countLinearIndigoPixels(rgba, width, height) {
    const totalPx = width * height;
    let linearHits = 0;
    let srgbHits = 0;
    const step = totalPx > 300000 ? 2 : 1;
    for (let i = 0; i < totalPx; i += step) {
      const k = i * 4;
      const r = rgba[k];
      const g = rgba[k + 1];
      const b = rgba[k + 2];
      if (isLinearDarkenedIndigoBg(r, g, b)) linearHits++;
      if (isPoe2OccupiedSlotBg(r, g, b)) srgbHits++;
    }
    return {
      linearHits: linearHits * step,
      srgbHits: srgbHits * step,
    };
  }

  /**
   * Detects all occupied PoE2 stash slots across ALL Special, Normal, and Quad tabs.
   * Pipeline:
   * - Pass 1: exact sRGB PoE2 indigo
   * - Pass 1-Linear: automatic Linear-to-sRGB recovery (fixes Windows 11 HDR / WGC / Chromium gamma ~1.8..2.4 capture)
   * - Pass 2A: relaxed indigo tint (fixes HDR black-level lift +20..+50)
   * - Pass 2B: chroma-invariant bright-icon fallback (extreme Night Light where B <= R)
   */
  function detectOccupiedSlotsFromRgba(rgba, width, height) {
    const pass1 = extractSlotsFromBgMask(rgba, width, height, isPoe2OccupiedSlotBg);
    const blackFloor = estimateBlackFloorLum(rgba, width, height);
    const { linearHits, srgbHits } = countLinearIndigoPixels(rgba, width, height);

    // Check Linear-to-sRGB recovery when Pass 1 missed all slots OR when dark gamma/dimming
    // (gamma ~1.4..2.6 or 0.5x HDR dimming) left linear-darkened indigo pixels below Pass 1's b>=18 floor.
    const shouldTryLinearRecovery =
      (pass1.slots.length === 0 && linearHits >= 64) ||
      (pass1.slots.length > 0 && blackFloor <= 6 && linearHits >= 400 && linearHits > srgbHits * 0.35);

    if (shouldTryLinearRecovery) {
      const recoveredRgba = applyLinearToSrgbLut(rgba);
      const passLin = extractSlotsFromBgMask(recoveredRgba, width, height, isPoe2OccupiedSlotBg);
      const improvesOnPass1 =
        pass1.slots.length === 0
          ? passLin.slots.length > 0
          : passLin.slots.length >= pass1.slots.length + 3;
      if (improvesOnPass1) {
        return {
          ...passLin,
          detectionPass: '1-linear-srgb-recovered',
          recoveredTransfer: 'linear-to-srgb',
          recoveredRgba,
        };
      }
    }

    if (pass1.slots.length > 0) {
      if (blackFloor >= 14 || pass1.slots.length <= 5) {
        const pass2a = extractSlotsFromBgMask(rgba, width, height, isRelaxedOccupiedSlotBg);
        if (pass2a.slots.length >= Math.max(pass1.slots.length + 3, Math.ceil(pass1.slots.length * 1.5))) {
          return { ...pass2a, detectionPass: '2A-relaxed-tint' };
        }
      }
      return { ...pass1, detectionPass: '1-indigo' };
    }

    const pass2a = extractSlotsFromBgMask(rgba, width, height, isRelaxedOccupiedSlotBg);
    if (pass2a.slots.length > 0) {
      return { ...pass2a, detectionPass: '2A-relaxed-tint' };
    }
    return detectSlotsByBrightIconsFallback(rgba, width, height);
  }

  /**
   * Splits a fused multi-slot Ritual tint blob ONLY along genuine continuous dark border/gap
   * seams between neighboring Ritual slots, while leaving genuine multi-cell Uniques intact
   * (2x1 Headhunter/Mageblood belts, 2x3 Body Armours, 2x4 Weapons, 1x3/1x4 Wands, 2x2 Helms).
   */
  function splitRitualBoxByDarkSeams(rgba, width, height, box, unitPx, rawMask = null, depth = 0) {
    if (depth >= 4 || !box || unitPx < 16) return [box];
    const minSub = Math.max(18, Math.round(unitPx * 0.72));

    function findBestSeam(axis) {
      const len = axis === 'x' ? box.w : box.h;
      const crossLen = axis === 'x' ? box.h : box.w;
      if (len < Math.round(unitPx * 1.65) || crossLen < 16) return -1;

      const margin = Math.max(minSub, Math.round(unitPx * 0.74));
      const rimBand = Math.max(3, Math.floor(crossLen * 0.16));
      let bestPos = -1;
      let bestScore = -1;
      for (let off = margin; off <= len - margin; off++) {
        let seamCount = 0;
        let samples = 0;
        let rimSeamCount = 0;
        let rimSamples = 0;
        const step = Math.max(1, Math.floor(crossLen / 56));
        for (let c = 1; c < crossLen - 1; c += step) {
          const px = axis === 'x' ? box.x + off : box.x + c;
          const py = axis === 'x' ? box.y + c : box.y + off;
          if (px < 0 || px >= width || py < 0 || py >= height) continue;
          const idx = py * width + px;
          const k = idx * 4;
          const lum = (rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) >> 8;
          const isRim = c <= rimBand || c >= crossLen - 1 - rimBand;
          const isNotTinted = rawMask ? !rawMask[idx] : true;
          const isSeamPx = isNotTinted && lum <= 52;
          samples++;
          if (isSeamPx) seamCount++;
          if (isRim) {
            rimSamples++;
            if (isSeamPx) rimSeamCount++;
          }
        }
        if (samples < 8) continue;
        const seamRatio = seamCount / samples;
        const rimSeamRatio = rimSamples > 0 ? rimSeamCount / rimSamples : seamRatio;
        const gridMod = (off % unitPx) / unitPx;
        const onGrid = gridMod <= 0.24 || gridMod >= 0.76;

        // Adjacent 1x1 Ritual slots have a dark non-tinted metallic border cutting cleanly
        // through BOTH outer rims (rimSeamRatio >= 0.75). Real multi-cell Uniques (2x1 Belt,
        // 2x3 Armour, 2x4 Weapon) keep continuous slot-tint along their outer rims so they NEVER split!
        const isCleanDivider =
          (seamRatio >= 0.72 && rimSeamRatio >= 0.65) ||
          (seamRatio >= 0.56 && rimSeamRatio >= 0.80 && onGrid);
        if (isCleanDivider) {
          const gridBonus = onGrid ? 0.14 : 0;
          const score = seamRatio + rimSeamRatio * 0.25 + gridBonus;
          if (score > bestScore) {
            bestScore = score;
            bestPos = off;
          }
        }
      }
      return bestPos;
    }

    const xSeam = findBestSeam('x');
    if (xSeam > 0) {
      const left = { ...box, w: xSeam };
      const right = { ...box, x: box.x + xSeam, w: box.w - xSeam };
      return [
        ...splitRitualBoxByDarkSeams(rgba, width, height, left, unitPx, rawMask, depth + 1),
        ...splitRitualBoxByDarkSeams(rgba, width, height, right, unitPx, rawMask, depth + 1),
      ];
    }

    const ySeam = findBestSeam('y');
    if (ySeam > 0) {
      const top = { ...box, h: ySeam };
      const bot = { ...box, y: box.y + ySeam, h: box.h - ySeam };
      return [
        ...splitRitualBoxByDarkSeams(rgba, width, height, top, unitPx, rawMask, depth + 1),
        ...splitRitualBoxByDarkSeams(rgba, width, height, bot, unitPx, rawMask, depth + 1),
      ];
    }

    return [box];
  }

  /**
   * Classifies a Ritual slot's exact PoE2 item shape without chopping multi-cell Uniques.
   */
  function classifyRitualSlotShape(w, h, unitPx) {
    const ar = w / Math.max(1, h);
    const wu = w / Math.max(1, unitPx);
    const hu = h / Math.max(1, unitPx);

    // 2x1 Wide Belt (Headhunter, Mageblood, etc.) or 3x1/4x1 Wide Relic
    if (ar >= 1.50 && ar <= 4.40 && wu >= 1.42 && wu <= 4.50 && hu >= 0.62 && hu <= 1.48) {
      return { shape: 'wide', isLarge2x2: false, wu, hu };
    }
    // 1x1 Square (Omen, Currency, Ring, Amulet, Jewel, Fragment) OR 2x2 Square (Helmet, Gloves, Boots, Shield)
    if (ar >= 0.72 && ar <= 1.38 && wu >= 0.62 && wu <= 2.70 && hu >= 0.62 && hu <= 2.70) {
      const isLarge2x2 = wu >= 1.48 && hu >= 1.48;
      return { shape: 'square', isLarge2x2, wu, hu };
    }
    // 2x4 Two-Handed Weapon (Bow, Staff, Greatclub, Greatsword, Crossbow)
    if (ar >= 0.36 && ar <= 0.64 && wu >= 1.42 && wu <= 2.70 && hu >= 3.15 && hu <= 4.80) {
      return { shape: 'tall2x4', isLarge2x2: false, wu, hu };
    }
    // 2x3 Body Armour / Medium Shield / Weapon
    if (ar >= 0.52 && ar <= 0.82 && wu >= 1.42 && wu <= 2.70 && hu >= 2.30 && hu < 3.48) {
      return { shape: 'tall2x3', isLarge2x2: false, wu, hu };
    }
    // 1x4 Narrow Long Weapon (Spear, Tall Wand, Quiver)
    if (ar >= 0.16 && ar <= 0.36 && wu >= 0.62 && wu <= 1.48 && hu >= 3.40 && hu <= 4.85) {
      return { shape: 'tall1x4', isLarge2x2: false, wu, hu };
    }
    // 1x3 Narrow Weapon (Wand, Sceptre, Dagger, Quiver)
    if (ar >= 0.22 && ar <= 0.46 && wu >= 0.62 && wu <= 1.48 && hu >= 2.35 && hu < 3.55) {
      return { shape: 'tallNarrow', isLarge2x2: false, wu, hu };
    }
    // 1x2 Tall Flask / 1x2 Weapon
    if (ar >= 0.38 && ar <= 0.68 && wu >= 0.62 && wu <= 1.48 && hu >= 1.46 && hu <= 2.58) {
      return { shape: 'tall', isLarge2x2: false, wu, hu };
    }
    return null;
  }

  /**
   * Builds a 3x3 dilated tint mask and extracts connected components (including small corner
   * fragments caused by dense item icons filling 75-90% of a Ritual slot).
   */
  function extractRawRitualComponents(rgba, width, height, bgPredicate, slotTint) {
    const rawMask = new Uint8Array(width * height);
    let maskHits = 0;
    for (let i = 0; i < width * height; i++) {
      const k = i * 4;
      if (bgPredicate(rgba[k], rgba[k + 1], rgba[k + 2])) {
        rawMask[i] = 1;
        maskHits++;
      }
    }
    if (maskHits < 90) return { rawMask, components: [] };

    // 3x3 morphological dilation bridges 1-2px gaps where dense artwork touches slot borders
    const mask = new Uint8Array(width * height);
    for (let y = 1; y < height - 1; y++) {
      const rowOff = y * width;
      for (let x = 1; x < width - 1; x++) {
        if (!rawMask[rowOff + x]) continue;
        mask[rowOff - width + x - 1] = 1;
        mask[rowOff - width + x] = 1;
        mask[rowOff - width + x + 1] = 1;
        mask[rowOff + x - 1] = 1;
        mask[rowOff + x] = 1;
        mask[rowOff + x + 1] = 1;
        mask[rowOff + width + x - 1] = 1;
        mask[rowOff + width + x] = 1;
        mask[rowOff + width + x + 1] = 1;
      }
    }

    const visited = new Uint8Array(width * height);
    const queue = new Int32Array(width * height);
    const components = [];
    const minDim = Math.max(18, Math.floor(Math.min(width, height) * 0.045));
    const fragMinDim = Math.max(7, Math.floor(minDim * 0.36));

    for (let y = 1; y < height - 1; y++) {
      const rowOff = y * width;
      for (let x = 1; x < width - 1; x++) {
        const start = rowOff + x;
        if (!mask[start] || visited[start]) continue;
        visited[start] = 1;
        let head = 0;
        let tail = 0;
        queue[tail++] = start;
        let minX = x, maxX = x, minY = y, maxY = y, area = 0;

        while (head < tail) {
          const cur = queue[head++];
          const cx = cur % width;
          const cy = (cur - cx) / width;
          area++;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          if (cx > 0 && mask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
          if (cx + 1 < width && mask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
          if (cy > 0 && mask[cur - width] && !visited[cur - width]) { visited[cur - width] = 1; queue[tail++] = cur - width; }
          if (cy + 1 < height && mask[cur + width] && !visited[cur + width]) { visited[cur + width] = 1; queue[tail++] = cur + width; }
        }

        // Trim 1px dilation padding back to exact pixel bounds
        const bx = Math.min(width - 1, minX + 1);
        const by = Math.min(height - 1, minY + 1);
        const bw = Math.max(1, maxX - minX - 1);
        const bh = Math.max(1, maxY - minY - 1);
        if (bw < fragMinDim && bh < fragMinDim) continue;
        if (area < 20) continue;
        if (bw > width * 0.75 || bh > height * 0.88) continue;
        const bgRatio = area / Math.max(1, (maxX - minX + 1) * (maxY - minY + 1));
        if (bgRatio < 0.08 || bgRatio > 0.99) continue;
        components.push({ x: bx, y: by, w: bw, h: bh, bgRatio, slotTint });
      }
    }

    return { rawMask, components };
  }

  /**
   * Reassembles sub-unit corner/edge fragments of dense Ritual slots (e.g. Omens, Currency Orbs,
   * Rings, Shields) back into single slot boxes without ever merging full adjacent 1x1 slots.
   */
  function mergeRitualTintFragments(components, unitPx) {
    if (!components || components.length <= 1) return components || [];
    const boxes = components.map((c) => ({ ...c }));
    const maxSingle = unitPx * 1.24;
    let changed = true;
    let passes = 0;

    while (changed && passes < 6) {
      changed = false;
      passes++;
      for (let i = 0; i < boxes.length; i++) {
        const a = boxes[i];
        if (!a) continue;
        for (let j = i + 1; j < boxes.length; j++) {
          const b = boxes[j];
          if (!b) continue;
          const aSub = a.w < unitPx * 0.82 || a.h < unitPx * 0.82;
          const bSub = b.w < unitPx * 0.82 || b.h < unitPx * 0.82;
          if (!aSub && !bSub) continue;

          const nx0 = Math.min(a.x, b.x);
          const ny0 = Math.min(a.y, b.y);
          const nx1 = Math.max(a.x + a.w, b.x + b.w);
          const ny1 = Math.max(a.y + a.h, b.y + b.h);
          const nw = nx1 - nx0;
          const nh = ny1 - ny0;

          // Allow merging corner fragments belonging to the same 1x1 cell (or a thin fragment
          // into its parent multi-cell Unique slot)
          const fitsOneCell = nw <= maxSingle && nh <= maxSingle;
          const fitsParent2x1 =
            nw <= unitPx * 2.24 &&
            nh <= maxSingle &&
            (a.w > unitPx * 1.35 || b.w > unitPx * 1.35 || (aSub && bSub && nw <= maxSingle));
          const fitsParentTall =
            nw <= unitPx * 2.24 &&
            nh <= unitPx * 4.24 &&
            ((a.h > unitPx * 1.35 && nw <= Math.max(a.w, unitPx * 1.2) + unitPx * 0.25) ||
              (b.h > unitPx * 1.35 && nw <= Math.max(b.w, unitPx * 1.2) + unitPx * 0.25));

          if (fitsOneCell || fitsParent2x1 || fitsParentTall) {
            a.x = nx0;
            a.y = ny0;
            a.w = nw;
            a.h = nh;
            boxes[j] = null;
            changed = true;
          }
        }
      }
    }
    return boxes.filter(Boolean);
  }

  /**
   * Finalizes raw components of one tint using the shared cross-tint `unitSlotPx`.
   * Enforces flat rectangular slot perimeter + >= 3 corners so circular red Support Gem icons
   * and textured UI cards NEVER pass as Ritual slots.
   */
  function finalizeRitualTintBoxes(rgba, width, height, components, rawMask, slotTint, estUnit) {
    if (!components || components.length === 0) return [];
    const minDim = Math.max(18, Math.floor(Math.min(width, height) * 0.045));
    const merged = mergeRitualTintFragments(components, estUnit);
    const out = [];

    for (const b of merged) {
      if (b.w < minDim || b.h < minDim) continue;
      const parts = splitRitualBoxByDarkSeams(rgba, width, height, b, estUnit, rawMask, 0);
      for (const p of parts) {
        if (p.w < minDim || p.h < minDim) continue;
        if (
          !hasFlatSlotPerimeter(rawMask, rgba, width, height, p, {
            minPerimRatio: 0.28,
            minCorners: 3,
            maxStd: 22,
          })
        ) {
          continue;
        }
        const cls = classifyRitualSlotShape(p.w, p.h, estUnit);
        if (!cls) continue;
        if (!hasBrightArtInRgba(rgba, width, height, p)) continue;
        out.push({
          x: p.x,
          y: p.y,
          w: p.w,
          h: p.h,
          shape: cls.shape,
          isLarge2x2: cls.isLarge2x2,
          wu: cls.wu,
          hu: cls.hu,
          isSmallQuad: false,
          slotTint,
        });
      }
    }
    return out;
  }

  /**
   * Fits a regular 1D lattice (`x_k = anchor + k * step`) to detected metallic grid line peaks,
   * snapping each lattice line to its matching inlier peak and extrapolating edge lines even when
   * column 0 or row 0 is 100% covered by occupied items!
   */
  function fitRegularGridAxisLines(peaks, limit) {
    if (!Array.isArray(peaks) || peaks.length < 4) return null;
    const gaps = [];
    for (let i = 1; i < peaks.length; i++) {
      const d = peaks[i] - peaks[i - 1];
      if (d >= 22 && d <= 155) gaps.push(d);
    }
    if (gaps.length < 3) return null;
    gaps.sort((a, b) => a - b);
    const medStep = gaps[Math.floor(gaps.length / 2)];
    const consistent = gaps.filter((d) => Math.abs(d - medStep) <= Math.max(4, medStep * 0.1));
    if (consistent.length < 3) return null;

    // Pick best anchor peak maximizing inliers within +/-3.5px
    let bestAnchor = peaks[0];
    let bestInliers = [];
    for (let i = 0; i < peaks.length; i++) {
      const a = peaks[i];
      const inliers = [];
      for (let j = 0; j < peaks.length; j++) {
        const k = Math.round((peaks[j] - a) / medStep);
        if (Math.abs(peaks[j] - (a + k * medStep)) <= 3.5) {
          inliers.push({ p: peaks[j], k });
        }
      }
      if (inliers.length > bestInliers.length) {
        bestInliers = inliers;
        bestAnchor = a;
      }
    }
    if (bestInliers.length < 4) return null;

    // Refine step using extreme inliers (sub-pixel accurate pitch across all 10..12 cells!)
    bestInliers.sort((a, b) => a.k - b.k);
    const firstIn = bestInliers[0];
    const lastIn = bestInliers[bestInliers.length - 1];
    const spanK = lastIn.k - firstIn.k;
    const exactStep = spanK >= 3 ? (lastIn.p - firstIn.p) / spanK : medStep;
    const origin = firstIn.p - firstIn.k * exactStep;

    const kMin = Math.ceil((-2 - origin) / exactStep);
    const kMax = Math.floor((limit - 1 + 2 - origin) / exactStep);
    const lines = [];
    for (let k = kMin; k <= kMax; k++) {
      const pred = origin + k * exactStep;
      if (pred < -2 || pred > limit + 1) continue;
      let snapped = Math.max(0, Math.min(limit - 1, Math.round(pred)));
      for (let j = 0; j < peaks.length; j++) {
        if (Math.abs(peaks[j] - pred) <= 3.2) {
          snapped = peaks[j];
          break;
        }
      }
      if (lines.length === 0 || snapped - lines[lines.length - 1] >= exactStep * 0.75) {
        lines.push(snapped);
      }
    }
    if (lines.length < 5) return null;
    return { lines, step: exactStep, inlierCount: bestInliers.length };
  }

  /**
   * Detects the regular square metallic grid lattice of a PoE2 Ritual Favor panel (12x10).
   */
  function detectRitualGridLattice(rgba, width, height) {
    if (!rgba || width < 180 || height < 150) return null;
    const colScore = new Uint32Array(width);
    const rowScore = new Uint32Array(height);
    for (let y = 0; y < height; y++) {
      const rowOff = y * width * 4;
      for (let x = 0; x < width; x++) {
        const k = rowOff + x * 4;
        const r = rgba[k];
        const g = rgba[k + 1];
        const b = rgba[k + 2];
        // PoE2 empty/metallic Ritual grid line: warm bronze/brown (r > b + 4, muted mid-dark)
        if (r >= 18 && r <= 135 && r > b + 4 && g >= 10 && g <= 112) {
          colScore[x]++;
          rowScore[y]++;
        }
      }
    }

    const minSpacing = Math.max(18, Math.floor(Math.min(width, height) * 0.04));
    const minColVotes = Math.floor(height * 0.25);
    const minRowVotes = Math.floor(width * 0.25);
    const xPeaks = [];
    for (let x = 1; x < width - 1; x++) {
      const v = colScore[x];
      if (v >= minColVotes && v >= colScore[x - 1] && v >= colScore[x + 1]) {
        if (xPeaks.length === 0 || x - xPeaks[xPeaks.length - 1] >= minSpacing) {
          xPeaks.push(x);
        } else if (v > colScore[xPeaks[xPeaks.length - 1]]) {
          xPeaks[xPeaks.length - 1] = x;
        }
      }
    }
    const yPeaks = [];
    for (let y = 1; y < height - 1; y++) {
      const v = rowScore[y];
      if (v >= minRowVotes && v >= rowScore[y - 1] && v >= rowScore[y + 1]) {
        if (yPeaks.length === 0 || y - yPeaks[yPeaks.length - 1] >= minSpacing) {
          yPeaks.push(y);
        } else if (v > rowScore[yPeaks[yPeaks.length - 1]]) {
          yPeaks[yPeaks.length - 1] = y;
        }
      }
    }

    const xFit = fitRegularGridAxisLines(xPeaks, width);
    const yFit = fitRegularGridAxisLines(yPeaks, height);
    if (!xFit || !yFit) return null;

    // Require square PoE2 grid cells (reject wide rectangular menus like Gemcutting cards!)
    const ratioDiff = Math.abs(xFit.step - yFit.step) / Math.max(1, Math.max(xFit.step, yFit.step));
    if (ratioDiff > 0.14) return null;

    const cols = xFit.lines.length - 1;
    const rows = yFit.lines.length - 1;
    if (cols < 4 || rows < 4 || cols > 26 || rows > 26) return null;

    return {
      xLines: xFit.lines,
      yLines: yFit.lines,
      cols,
      rows,
      cellW: xFit.step,
      cellH: yFit.step,
      cellSize: (xFit.step + yFit.step) / 2,
    };
  }

  /**
   * Grid-First PoE2 Ritual Favor Slot Detector:
   * - Fits the exact square Ritual grid lattice (e.g. 12x10, 70px cells)
   * - Classifies every cell (c, r) as empty or occupied ('indigo' / 'crimson' / 'amber')
   * - Distinguishes internal multi-cell item seams (where item artwork physically breaks the
   *   underlying 1px grid line!) from separate adjacent item boundaries (where the 1px grid line
   *   remains 100% intact with zero artwork crossing!)
   * - Enforces exact PoE2 rectangular item bounds (1x1, 2x1, 3x1, 4x1, 1x2, 1x3, 1x4, 2x2, 2x3, 2x4)
   */
  function detectRitualGridSlotsFromRgba(rgba, width, height) {
    const lattice = detectRitualGridLattice(rgba, width, height);
    if (!lattice) return null;

    const { xLines, yLines, cols, rows, cellSize } = lattice;
    const pad = Math.max(2, Math.round(cellSize * 0.04));

    // 1) Classify every grid cell + verify empty cells are genuinely dark PoE2 slate
    const grid = new Array(rows);
    let emptyCells = 0;
    let emptyLumSum = 0;
    let occupiedCount = 0;

    for (let r = 0; r < rows; r++) {
      grid[r] = new Array(cols);
      const y0 = yLines[r] + pad;
      const y1 = yLines[r + 1] - pad;
      for (let c = 0; c < cols; c++) {
        const x0 = xLines[c] + pad;
        const x1 = xLines[c + 1] - pad;
        let indigo = 0;
        let crimson = 0;
        let amber = 0;
        let bright = 0;
        let lumSum = 0;
        let tot = 0;
        for (let y = y0; y < y1; y++) {
          const rowOff = y * width * 4;
          for (let x = x0; x < x1; x++) {
            const k = rowOff + x * 4;
            const R = rgba[k];
            const G = rgba[k + 1];
            const B = rgba[k + 2];
            tot++;
            lumSum += (R * 77 + G * 150 + B * 29) >> 8;
            if (isRitualAffordableSlotBg(R, G, B)) indigo++;
            else if (isRitualCrimsonSlotBg(R, G, B)) crimson++;
            else if (isRitualDeferredSlotBg(R, G, B)) amber++;
            if (R >= 46 || G >= 46 || B >= 46) bright++;
          }
        }
        const domCount = Math.max(indigo, crimson, amber);
        const domRatio = tot > 0 ? domCount / tot : 0;
        const brightRatio = tot > 0 ? bright / tot : 0;
        const meanLum = tot > 0 ? lumSum / tot : 0;
        const occupied =
          domRatio >= 0.22 ||
          (domRatio >= 0.06 && brightRatio >= 0.03) ||
          (domRatio >= 0.025 && brightRatio >= 0.18);
        if (occupied) {
          const tint =
            indigo >= crimson && indigo >= amber
              ? 'indigo'
              : crimson >= amber
                ? 'crimson'
                : 'amber';
          const isPureTintCorner = domRatio >= 0.22 && brightRatio < 0.05;
          grid[r][c] = { occupied: true, tint, domRatio, brightRatio, isPureTintCorner };
          occupiedCount++;
        } else {
          grid[r][c] = { occupied: false, tint: null, domRatio, brightRatio, isPureTintCorner: false };
          emptyCells++;
          emptyLumSum += meanLum;
        }
      }
    }

    // Reject bright non-PoE2 UI grids: real empty Ritual/Stash cells have dark slate interior (meanLum <= 26)
    if (emptyCells >= 4 && emptyLumSum / emptyCells > 26) {
      return null;
    }
    if (occupiedCount === 0) {
      return {
        slots: [],
        unitSlotPx: Math.round(cellSize),
        gridCols: cols,
        gridRows: rows,
        isQuadTab: false,
        isGridStash: true,
      };
    }

    // 2) Score shared seams between adjacent same-tint occupied cells
    const isSlotBgOrDark = (k) => {
      const R = rgba[k];
      const G = rgba[k + 1];
      const B = rgba[k + 2];
      return (
        (R < 22 && G < 22 && B < 22) ||
        isRitualAffordableSlotBg(R, G, B) ||
        isRitualCrimsonSlotBg(R, G, B) ||
        isRitualDeferredSlotBg(R, G, B)
      );
    };

    const scoreSeam = (isH, startPx, endPx, midPx) => {
      const margin = Math.max(5, Math.round((endPx - startPx) * 0.1));
      const a = Math.max(0, startPx + margin);
      const b = Math.min((isH ? width : height) - 1, endPx - margin);
      if (b - a < 8) return { connected: false, strength: 0 };
      const probe = Math.max(3, Math.min(5, Math.round(cellSize * 0.06)));
      let prevLum = -1;
      let jumpSum = 0;
      let bigJumps = 0;
      let artAcross = 0;
      let total = 0;

      for (let p = a; p <= b; p++) {
        const x = isH ? p : midPx;
        const y = isH ? midPx : p;
        const k = (y * width + x) * 4;
        const lum = 0.299 * rgba[k] + 0.587 * rgba[k + 1] + 0.114 * rgba[k + 2];
        if (prevLum >= 0) {
          const d = Math.abs(lum - prevLum);
          jumpSum += d;
          if (d >= 12) bigJumps++;
        }
        prevLum = lum;

        const mA = Math.max(0, midPx - probe);
        const mB = Math.min((isH ? height : width) - 1, midPx + probe);
        const kA = isH ? (mA * width + p) * 4 : (p * width + mA) * 4;
        const kB = isH ? (mB * width + p) * 4 : (p * width + mB) * 4;
        if (!isSlotBgOrDark(kA) && !isSlotBgOrDark(kB)) {
          artAcross++;
        }
        total++;
      }

      const avgJump = total > 1 ? jumpSum / (total - 1) : 0;
      const bigJumpRatio = total > 1 ? bigJumps / (total - 1) : 0;
      const artAcrossRatio = total > 0 ? artAcross / total : 0;
      const connected =
        artAcrossRatio >= 0.06 ||
        (avgJump >= 6.2 && bigJumpRatio >= 0.12) ||
        avgJump >= 7.5;
      const strength = artAcrossRatio * 4 + avgJump / 10 + bigJumpRatio * 2;
      return { connected, strength };
    };

    // Build adjacency edge list for connected same-tint occupied cells
    const edges = [];
    const hasTintAcrossSeam = (isH, startPx, endPx, midPx) => {
      const margin = Math.max(5, Math.round((endPx - startPx) * 0.12));
      const a = Math.max(0, startPx + margin);
      const b = Math.min((isH ? width : height) - 1, endPx - margin);
      if (b - a < 8) return false;
      let tinted = 0;
      let tot = 0;
      for (let p = a; p <= b; p += 2) {
        const x = isH ? p : midPx;
        const y = isH ? midPx : p;
        const k = (y * width + x) * 4;
        const R = rgba[k];
        const G = rgba[k + 1];
        const B = rgba[k + 2];
        if (
          isRitualAffordableSlotBg(R, G, B) ||
          isRitualCrimsonSlotBg(R, G, B) ||
          isRitualDeferredSlotBg(R, G, B)
        ) {
          tinted++;
        }
        tot++;
      }
      return tot > 0 && tinted / tot >= 0.45;
    };

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!grid[r][c].occupied) continue;
        const idA = r * cols + c;
        if (c + 1 < cols && grid[r][c + 1].occupied && grid[r][c + 1].tint === grid[r][c].tint) {
          const s = scoreSeam(false, yLines[r], yLines[r + 1], xLines[c + 1]);
          const cornerBridge =
            !s.connected &&
            (grid[r][c].isPureTintCorner || grid[r][c + 1].isPureTintCorner) &&
            hasTintAcrossSeam(false, yLines[r], yLines[r + 1], xLines[c + 1]);
          if (s.connected || cornerBridge) {
            edges.push({
              a: idA,
              b: r * cols + (c + 1),
              strength: s.connected ? s.strength : 0.35,
              active: true,
            });
          }
        }
        if (r + 1 < rows && grid[r + 1][c].occupied && grid[r + 1][c].tint === grid[r][c].tint) {
          const s = scoreSeam(true, xLines[c], xLines[c + 1], yLines[r + 1]);
          const cornerBridge =
            !s.connected &&
            (grid[r][c].isPureTintCorner || grid[r + 1][c].isPureTintCorner) &&
            hasTintAcrossSeam(true, xLines[c], xLines[c + 1], yLines[r + 1]);
          if (s.connected || cornerBridge) {
            edges.push({
              a: idA,
              b: (r + 1) * cols + c,
              strength: s.connected ? s.strength : 0.35,
              active: true,
            });
          }
        }
      }
    }

    const extractComponents = (cellSet) => {
      const adj = new Map();
      for (const id of cellSet) adj.set(id, []);
      for (const e of edges) {
        if (!e.active) continue;
        if (adj.has(e.a) && adj.has(e.b)) {
          adj.get(e.a).push(e.b);
          adj.get(e.b).push(e.a);
        }
      }
      const seen = new Set();
      const comps = [];
      for (const id of cellSet) {
        if (seen.has(id)) continue;
        const comp = [];
        const q = [id];
        seen.add(id);
        while (q.length > 0) {
          const cur = q.pop();
          comp.push(cur);
          for (const nb of adj.get(cur)) {
            if (!seen.has(nb)) {
              seen.add(nb);
              q.push(nb);
            }
          }
        }
        comps.push(comp);
      }
      return comps;
    };

    const isValidPoe2Rect = (comp) => {
      let minC = cols, maxC = -1, minR = rows, maxR = -1;
      for (const id of comp) {
        const c = id % cols;
        const r = (id - c) / cols;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
      }
      const cw = maxC - minC + 1;
      const ch = maxR - minR + 1;
      const valid =
        comp.length === cw * ch &&
        cw >= 1 &&
        cw <= 4 &&
        ch >= 1 &&
        ch <= 4 &&
        (cw <= 2 || ch === 1);
      return { valid, minC, maxC, minR, maxR, cw, ch };
    };

    const allOccupied = new Set();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r][c].occupied) allOccupied.add(r * cols + c);
      }
    }

    // Iteratively cut weakest internal edge in any non-rectangular / oversized component
    const workQueue = extractComponents(allOccupied);
    const rects = [];
    let guard = 0;
    while (workQueue.length > 0 && guard++ < 500) {
      const comp = workQueue.pop();
      const info = isValidPoe2Rect(comp);
      if (info.valid) {
        rects.push({ comp, ...info });
        continue;
      }
      const compSet = new Set(comp);
      let weakest = null;
      for (const e of edges) {
        if (!e.active) continue;
        if (compSet.has(e.a) && compSet.has(e.b)) {
          if (!weakest || e.strength < weakest.strength) weakest = e;
        }
      }
      if (!weakest) {
        // Fallback: emit individual 1x1 cells
        for (const id of comp) {
          const c = id % cols;
          const r = (id - c) / cols;
          rects.push({ comp: [id], minC: c, maxC: c, minR: r, maxR: r, cw: 1, ch: 1 });
        }
        continue;
      }
      weakest.active = false;
      const subComps = extractComponents(compSet);
      for (const sc of subComps) workQueue.push(sc);
    }

    const slots = [];
    for (const rect of rects) {
      const { minC, maxC, minR, maxR, cw, ch } = rect;
      const x = xLines[minC];
      const y = yLines[minR];
      const w = xLines[maxC + 1] - x;
      const h = yLines[maxR + 1] - y;
      const tint = grid[minR][minC].tint || 'indigo';
      let shape = 'square';
      let isLarge2x2 = false;
      if (cw === 2 && ch === 2) {
        shape = 'square';
        isLarge2x2 = true;
      } else if (cw >= 2 && ch === 1) {
        shape = 'wide';
      } else if (cw === 1 && ch === 2) {
        shape = 'tall';
      } else if (cw === 1 && ch === 3) {
        shape = 'tallNarrow';
      } else if (cw === 1 && ch >= 4) {
        shape = 'tall1x4';
      } else if (cw === 2 && ch === 3) {
        shape = 'tall2x3';
      } else if (cw === 2 && ch >= 4) {
        shape = 'tall2x4';
      }
      const box = {
        x,
        y,
        w,
        h,
        shape,
        isLarge2x2,
        wu: cw,
        hu: ch,
        isSmallQuad: false,
        slotTint: tint,
      };
      if (!hasBrightArtInRgba(rgba, width, height, box)) continue;
      slots.push(box);
    }

    slots.sort((a, b) => (Math.abs(a.y - b.y) > 14 ? a.y - b.y : a.x - b.x));
    return {
      slots,
      unitSlotPx: Math.round(cellSize),
      gridCols: cols,
      gridRows: rows,
      isQuadTab: false,
      isGridStash: true,
    };
  }

  /**
   * Fast structural check identifying PoE2's 12x10 Ritual Favor grid (as distinct from
   * 12x12 Normal Stash, 24x24 Quad Stash, and Special Tabs) so overlapping Stash & Ritual
   * ROIs on the left side of the screen never hijack each other!
   */
  function isLikelyRitualGridFromRgba(rgba, width, height) {
    const lattice = detectRitualGridLattice(rgba, width, height);
    if (!lattice) return false;
    // PoE2 Ritual Favor panel is 12x10 (wider than tall: cols 10..13, rows 8..11, cols > rows)
    const isRitualDims =
      lattice.cols >= 10 &&
      lattice.cols <= 13 &&
      lattice.rows >= 8 &&
      lattice.rows <= 11 &&
      lattice.cols - lattice.rows >= 1;
    if (!isRitualDims) return false;
    const gridDet = detectRitualGridSlotsFromRgba(rgba, width, height);
    return Boolean(gridDet && gridDet.slots.length > 0);
  }

  /**
   * Dedicated PoE2 Ritual Altar Favours slot detector.
   * Pass 0: Grid-First exact PoE2 Ritual lattice detector (recovers all touching 1x1, 2x1, 2x2,
   * 2x3, 1x4, 2x4 items with exact cell pitch and zero sub-cell chopping!).
   * Pass 1 fallback: Multi-tint connected component detector for cropped/gridless captures.
   */
  function detectRitualSlotsFromRgba(rgba, width, height) {
    if (!rgba || width < 64 || height < 64) {
      return {
        slots: [],
        unitSlotPx: 48,
        isQuadTab: false,
        isGridStash: false,
        detectionPass: 'ritual-empty',
      };
    }

    let workRgba = rgba;
    let recoveredRgba = null;
    let recoveredTransfer = null;

    // Count linear HDR indigo + crimson pixels for automatic HDR sRGB lift
    let linearHits = 0;
    let srgbHits = 0;
    const step = Math.max(1, Math.floor((width * height) / 14000));
    for (let i = 0; i < width * height; i += step) {
      const k = i * 4;
      const r = rgba[k], g = rgba[k + 1], b = rgba[k + 2];
      if (isRitualAffordableSlotBg(r, g, b) || isRitualCrimsonSlotBg(r, g, b)) srgbHits++;
      else if (isLinearDarkenedIndigoBg(r, g, b) || isRitualLinearDarkCrimsonBg(r, g, b)) linearHits++;
    }

    const blackFloor = estimateBlackFloorLum(rgba, width, height);
    const shouldRecover =
      (srgbHits < 25 && linearHits >= 35) ||
      (blackFloor <= 6 && linearHits >= 120 && linearHits > srgbHits * 0.45);
    if (shouldRecover) {
      recoveredRgba = applyLinearToSrgbLut(rgba);
      workRgba = recoveredRgba;
      recoveredTransfer = 'linear-to-srgb';
    }

    // Pass 0: Grid-First Ritual lattice detection (100% accurate on real PoE2 12x10 Ritual boards!)
    const gridDet = detectRitualGridSlotsFromRgba(workRgba, width, height);
    if (gridDet && gridDet.slots.length > 0) {
      return {
        slots: gridDet.slots,
        unitSlotPx: gridDet.unitSlotPx,
        gridCols: gridDet.gridCols,
        gridRows: gridDet.gridRows,
        isQuadTab: false,
        isGridStash: true,
        detectionPass: recoveredRgba ? 'ritual-grid-linear-recovered' : 'ritual-grid',
        recoveredTransfer,
        recoveredRgba,
      };
    }

    // 1) Fallback: Extract raw dilated components for ALL three Ritual slot tints
    const indigoRaw = extractRawRitualComponents(workRgba, width, height, isRitualAffordableSlotBg, 'indigo');
    const crimsonRaw = extractRawRitualComponents(workRgba, width, height, isRitualCrimsonSlotBg, 'crimson');
    const amberRaw = extractRawRitualComponents(workRgba, width, height, isRitualDeferredSlotBg, 'amber');

    // 2) Estimate ONE unified 1x1 unitSlotPx across ALL tints combined, strictly immune to
    //    2x2 Unique armor/shield clusters doubling `estUnit`!
    const minDim = Math.max(18, Math.floor(Math.min(width, height) * 0.045));
    const maxSingle = Math.min(115, width * 0.145);
    const allTintPacks = [indigoRaw, crimsonRaw, amberRaw];
    const unitCandidates = [];
    const largeSquareSides = [];

    for (const pack of allTintPacks) {
      for (const c of pack.components) {
        if (c.w < minDim || c.h < minDim) continue;
        if (
          !hasFlatSlotPerimeter(pack.rawMask, workRgba, width, height, c, {
            minPerimRatio: 0.24,
            minCorners: 2,
            maxStd: 24,
          })
        ) {
          continue;
        }
        const ar = c.w / Math.max(1, c.h);
        const avg = (c.w + c.h) / 2;
        if (ar >= 0.78 && ar <= 1.28) {
          if (avg <= maxSingle) unitCandidates.push(avg);
          else if (avg <= width * 0.30) largeSquareSides.push(avg);
        } else if (ar >= 1.55 && ar <= 2.65 && c.h <= maxSingle) {
          // 2x1 Belt (Headhunter/Mageblood) height directly gives exact 1x1 unit!
          unitCandidates.push(c.h);
        } else if (ar >= 0.18 && ar <= 0.65 && c.w <= maxSingle) {
          // 1x2 / 1x3 / 1x4 Flask/Wand/Spear width directly gives exact 1x1 unit!
          unitCandidates.push(c.w);
        }
      }
    }

    unitCandidates.sort((a, b) => a - b);
    let estUnit;
    if (unitCandidates.length >= 2) {
      // If bimodal (e.g. 1x1 Omens + 2x2 Helmets), lock strictly onto the lower 1x1 cluster!
      const smallest = unitCandidates[0];
      const largest = unitCandidates[unitCandidates.length - 1];
      const cluster =
        largest >= smallest * 1.60
          ? unitCandidates.filter((v) => v <= smallest * 1.35)
          : unitCandidates;
      estUnit = cluster[Math.floor(cluster.length / 2)];
    } else if (unitCandidates.length === 1) {
      estUnit = unitCandidates[0];
    } else if (largeSquareSides.length > 0) {
      largeSquareSides.sort((a, b) => a - b);
      estUnit = Math.max(minDim, Math.round(largeSquareSides[Math.floor(largeSquareSides.length / 2)] / 2));
    } else {
      estUnit = Math.max(26, Math.min(105, Math.round(width / 10.2)));
    }

    // 3) Merge sub-unit fragments, split touching same-tint slots across dark dividers, classify shapes
    const indigoSlots = finalizeRitualTintBoxes(
      workRgba, width, height, indigoRaw.components, indigoRaw.rawMask, 'indigo', estUnit
    );
    const crimsonSlots = finalizeRitualTintBoxes(
      workRgba, width, height, crimsonRaw.components, crimsonRaw.rawMask, 'crimson', estUnit
    );
    const amberSlots = finalizeRitualTintBoxes(
      workRgba, width, height, amberRaw.components, amberRaw.rawMask, 'amber', estUnit
    );

    let combined = [...indigoSlots, ...crimsonSlots, ...amberSlots];
    let passName = recoveredRgba ? 'ritual-linear-srgb-recovered' : 'ritual-multi-tint';

    if (combined.length === 0) {
      const relaxedRaw = extractRawRitualComponents(workRgba, width, height, isRelaxedOccupiedSlotBg, 'indigo');
      const relaxed = finalizeRitualTintBoxes(
        workRgba, width, height, relaxedRaw.components, relaxedRaw.rawMask, 'indigo', estUnit
      );
      if (relaxed.length > 0) {
        combined = relaxed;
        passName = 'ritual-relaxed-tint';
      }
    }

    // Deduplicate overlapping boxes across tint passes (prefer larger area, then indigo > crimson > amber)
    const tintPriority = { indigo: 3, crimson: 2, amber: 1 };
    combined.sort((a, b) => {
      const areaDiff = b.w * b.h - a.w * a.h;
      if (Math.abs(areaDiff) > 64) return areaDiff;
      return (tintPriority[b.slotTint] || 0) - (tintPriority[a.slotTint] || 0);
    });

    const deduped = [];
    for (const box of combined) {
      let overlaps = false;
      for (const kept of deduped) {
        const ix0 = Math.max(box.x, kept.x);
        const iy0 = Math.max(box.y, kept.y);
        const ix1 = Math.min(box.x + box.w, kept.x + kept.w);
        const iy1 = Math.min(box.y + box.h, kept.y + kept.h);
        if (ix1 > ix0 && iy1 > iy0) {
          const inter = (ix1 - ix0) * (iy1 - iy0);
          const minArea = Math.min(box.w * box.h, kept.w * kept.h);
          if (inter / Math.max(1, minArea) >= 0.42) {
            overlaps = true;
            break;
          }
        }
      }
      if (!overlaps) deduped.push(box);
    }

    // Sort top-to-bottom, left-to-right for deterministic scan ordering
    deduped.sort((a, b) => (Math.abs(a.y - b.y) > 14 ? a.y - b.y : a.x - b.x));

    const sqSizes = deduped
      .filter((s) => s.shape === 'square' && !s.isLarge2x2)
      .map((s) => (s.w + s.h) / 2)
      .sort((a, b) => a - b);
    const unitSlotPx =
      sqSizes.length > 0
        ? Math.round(sqSizes[Math.floor(sqSizes.length / 2)])
        : Math.round(estUnit);

    return {
      slots: deduped,
      unitSlotPx,
      isQuadTab: false,
      isGridStash: false,
      detectionPass: passName,
      recoveredTransfer,
      recoveredRgba,
    };
  }

  /**
   * Ultra-fast 1 Hz check on a tiny screen thumbnail (e.g. 320x180) to determine whether
   * a PoE2 Stash Tab panel (Special, Normal 12x12, or Quad 24x24, full or empty) is currently open
   * inside the configured ROI. Also resilient to screen-dimming overlays (e.g. Windows Snipping Tool).
   * Supports both 'rgba' (Canvas/PNG) and 'bgra' (Electron nativeImage.toBitmap()).
   */
  function detectStashOpenFromThumbnail(buffer, width, height, roiNorm, channelOrder = 'rgba') {
    if (!buffer || width < 16 || height < 16) {
      return { isOpen: false, darkRatio: 0, veryBrightRatio: 1, occupiedRatio: 0, darkInteriorRatio: 0 };
    }
    const rx = Math.max(0, Math.min(width - 4, Math.floor((roiNorm?.x ?? 0) * width)));
    const ry = Math.max(0, Math.min(height - 4, Math.floor((roiNorm?.y ?? 0) * height)));
    const rw = Math.max(4, Math.min(width - rx, Math.ceil((roiNorm?.w ?? 1) * width)));
    const rh = Math.max(4, Math.min(height - ry, Math.ceil((roiNorm?.h ?? 1) * height)));

    const isBgra = channelOrder === 'bgra';
    let total = 0;
    let lumSum = 0;
    let darkPx = 0;
    let bright45Px = 0;
    let bright100Px = 0;
    let veryBrightPx = 0;
    let srgbIndigoPx = 0;
    let linearIndigoPx = 0;
    let ritualCrimsonPx = 0;
    let ritualAmberPx = 0;
    let darkSlotInteriorPx = 0;
    let midStonePx = 0;
    let subtleEdgePx = 0;
    let nonZeroPx = 0;
    let borderTotal = 0;
    let borderDark = 0;

    let topTotal = 0, topDark = 0;
    let botTotal = 0, botDark = 0;
    let leftTotal = 0, leftDark = 0;
    let rightTotal = 0, rightDark = 0;

    const borderX = Math.max(1, Math.floor(rw * 0.1));
    const borderY = Math.max(1, Math.floor(rh * 0.1));

    for (let y = ry; y < ry + rh; y++) {
      const isTop = y - ry < borderY;
      const isBot = ry + rh - 1 - y < borderY;
      let prevLum = -1;
      let prevB = -1;
      for (let x = rx; x < rx + rw; x++) {
        const k = (y * width + x) * 4;
        const r = isBgra ? buffer[k + 2] : buffer[k];
        const g = buffer[k + 1];
        const b = isBgra ? buffer[k] : buffer[k + 2];
        const lum = (r * 77 + g * 150 + b * 29) >> 8;

        total++;
        lumSum += lum;
        if (lum >= 2 || r >= 2 || g >= 2 || b >= 2) nonZeroPx++;
        if (lum <= 74) darkPx++;
        if (lum >= 45) bright45Px++;
        if (lum >= 100) bright100Px++;
        if (lum >= 195) veryBrightPx++;
        if (isPoe2OccupiedSlotBg(r, g, b)) srgbIndigoPx++;
        else if (isLinearDarkenedIndigoBg(r, g, b)) linearIndigoPx++;
        else if (isRitualCrimsonSlotBg(r, g, b) || isRitualLinearDarkCrimsonBg(r, g, b)) ritualCrimsonPx++;
        else if (isRitualDeferredSlotBg(r, g, b)) ritualAmberPx++;
        if (r <= 28 && g <= 30 && b <= 38) darkSlotInteriorPx++;
        if (lum >= 22 && lum <= 110) midStonePx++;
        if (prevLum >= 0 && (Math.abs(lum - prevLum) >= 2 || Math.abs(b - prevB) >= 3)) subtleEdgePx++;
        prevLum = lum;
        prevB = b;

        const isLeft = x - rx < borderX;
        const isRight = rx + rw - 1 - x < borderX;
        const isDarkEdge = lum <= 80;
        if (isTop) { topTotal++; if (isDarkEdge) topDark++; }
        if (isBot) { botTotal++; if (isDarkEdge) botDark++; }
        if (isLeft) { leftTotal++; if (isDarkEdge) leftDark++; }
        if (isRight) { rightTotal++; if (isDarkEdge) rightDark++; }
        if (isTop || isBot || isLeft || isRight) {
          borderTotal++;
          if (isDarkEdge) borderDark++;
        }
      }
    }

    if (total === 0) {
      return {
        isOpen: false,
        isStillOpen: false,
        isRitualCandidate: false,
        isRitualStillOpen: false,
        darkRatio: 0,
        veryBrightRatio: 1,
        occupiedRatio: 0,
        ritualSlotRatio: 0,
        darkInteriorRatio: 0,
      };
    }

    const meanLum = lumSum / total;
    const darkRatio = darkPx / total;
    const bright45Ratio = bright45Px / total;
    const bright100Ratio = bright100Px / total;
    const veryBrightRatio = veryBrightPx / total;
    const isLinearDarkFrame = meanLum <= 16 && bright45Ratio <= 0.14;
    const occupiedRatio = (srgbIndigoPx + (isLinearDarkFrame ? linearIndigoPx : 0)) / total;
    const ritualSlotRatio =
      (srgbIndigoPx + (isLinearDarkFrame ? linearIndigoPx : 0) + ritualCrimsonPx + ritualAmberPx) /
      total;
    const darkInteriorRatio = darkSlotInteriorPx / total;
    const midStoneRatio = midStonePx / total;
    const subtleEdgeRatio = subtleEdgePx / total;
    const nonZeroRatio = nonZeroPx / total;
    const borderDarkRatio = borderTotal > 0 ? borderDark / borderTotal : 0;
    const minEdgeDarkRatio = Math.min(
      topTotal > 0 ? topDark / topTotal : 0,
      botTotal > 0 ? botDark / botTotal : 0,
      leftTotal > 0 ? leftDark / leftTotal : 0,
      rightTotal > 0 ? rightDark / rightTotal : 0
    );

    // Reject bimodal bright-world gameplay scenes darkened by HDR (e.g. bright snow + dark statue)
    // without ever rejecting an open Stash Tab with occupied slots or a large hover tooltip.
    const isHdrDarkenedGameplay =
      darkRatio < 0.88 &&
      bright45Ratio >= 0.28 &&
      darkInteriorRatio >= 0.42 &&
      occupiedRatio < 0.025 &&
      ritualSlotRatio < 0.035;

    // Reject bright stone/text PoE2 menus (Gemcutting, Skills, Vendors, Atlas, Passive Tree, Settings)
    // which have bright gray/brown card backgrounds (bright45Ratio ~0.50+, meanLum ~50+) and few dark slots,
    // while genuine PoE2 Stash/Ritual panels stay dark (bright45Ratio ~0.05..0.32, meanLum ~8..38, darkInterior >= 0.22).
    const isBrightStoneMenu =
      (bright45Ratio > 0.42 || meanLum > 46) &&
      occupiedRatio < 0.035 &&
      darkInteriorRatio < 0.26;

    // Recognize Special Tabs (occupied slots or stone texture) AND empty Normal/Quad Stash grids
    // (including HDR-darkened empty grids where only subtle grid lines remain non-zero), while rejecting pure black screens.
    const hasStashTexture =
      occupiedRatio >= 0.005 ||
      (darkInteriorRatio >= 0.16 && midStoneRatio >= 0.10) ||
      (darkInteriorRatio >= 0.72 && nonZeroRatio >= 0.012 && subtleEdgeRatio >= 0.012);

    const hasRitualTexture = hasStashTexture || ritualSlotRatio >= 0.012;

    const isOpen =
      !isHdrDarkenedGameplay &&
      !isBrightStoneMenu &&
      darkRatio >= 0.78 &&
      bright100Ratio <= 0.15 &&
      veryBrightRatio <= 0.10 &&
      borderDarkRatio >= 0.72 &&
      minEdgeDarkRatio >= 0.62 &&
      hasStashTexture;

    // Tooltip-tolerant stay-open check (v2.25.0): once a Stash window is verified open, hovering over
    // large Rare/Unique/Tablet items (or holding Alt) can display a huge bright tooltip covering
    // occupied indigo slots and one border edge. Never let `isHdrDarkenedGameplay` falsely close
    // an already-open Stash while dark Stash interior/borders remain visible!
    const isStillOpen =
      isOpen ||
      (darkRatio >= 0.38 &&
        veryBrightRatio <= 0.42 &&
        borderDarkRatio >= 0.32 &&
        (hasStashTexture || darkInteriorRatio >= 0.28));

    // Ritual Altar Tribute window candidate (recognizes indigo, crimson unaffordable & amber deferred slots
    // while strictly rejecting bright gameplay AND bright stone/gem menus!).
    const isRitualCandidate =
      !isHdrDarkenedGameplay &&
      !isBrightStoneMenu &&
      bright45Ratio <= 0.42 &&
      meanLum <= 46 &&
      darkRatio >= 0.68 &&
      bright100Ratio <= 0.18 &&
      veryBrightRatio <= 0.12 &&
      borderDarkRatio >= 0.56 &&
      hasRitualTexture;

    // Fast-close stay-open check for Ritual Altar windows: tolerates item hover tooltips while
    // dropping IMMEDIATELY (< 50 ms) on tick 1 when the player closes Ritual onto maps/combat!
    const isRitualStillOpen =
      isRitualCandidate ||
      (!isHdrDarkenedGameplay &&
        !isBrightStoneMenu &&
        darkRatio >= 0.56 &&
        veryBrightRatio <= 0.22 &&
        borderDarkRatio >= 0.50 &&
        hasRitualTexture);

    return {
      isOpen,
      isStillOpen,
      isRitualCandidate,
      isRitualStillOpen,
      isBrightStoneMenu,
      darkRatio: Number(darkRatio.toFixed(3)),
      veryBrightRatio: Number(veryBrightRatio.toFixed(3)),
      bright45Ratio: Number(bright45Ratio.toFixed(3)),
      meanLum: Number(meanLum.toFixed(1)),
      occupiedRatio: Number(occupiedRatio.toFixed(3)),
      ritualSlotRatio: Number(ritualSlotRatio.toFixed(3)),
      darkInteriorRatio: Number(darkInteriorRatio.toFixed(3)),
      subtleEdgeRatio: Number(subtleEdgeRatio.toFixed(3)),
      borderDarkRatio: Number(borderDarkRatio.toFixed(3)),
      minEdgeDarkRatio: Number(minEdgeDarkRatio.toFixed(3)),
    };
  }

  /**
   * Pure state-machine invariant guaranteeing an overlay temporarily hidden during a transient
   * item-hover tooltip or mid-scan abort ALWAYS recovers the moment the live frame returns
   * to matching the verified panel (`!tabChanged && !slotChanged`).
   */
  function evaluateOverlayRecoveryState({
    reportedOpen = false,
    hasVisibleTags = false,
    isTemporarilyHidden = false,
    committedItemCount = 0,
    tabChanged = false,
    slotChanged = false,
  } = {}) {
    if (!reportedOpen) {
      return { shouldRestore: false, reason: 'panel-closed' };
    }
    if (tabChanged || slotChanged) {
      return { shouldRestore: false, reason: 'frame-changed' };
    }
    if (committedItemCount <= 0) {
      return { shouldRestore: false, reason: 'no-cached-items' };
    }
    if (isTemporarilyHidden || !hasVisibleTags) {
      return {
        shouldRestore: true,
        reason: isTemporarilyHidden ? 'transient-hide-recovered' : 'hidden-tags-restored',
      };
    }
    return { shouldRestore: false, reason: 'already-visible' };
  }

  /**
   * Pure Stash watch state-machine (v2.25.0): guarantees the Stash price overlay stays
   * 100% rock-solid whenever the user hovers over ANY item (small, edge, top-row, or giant
   * Alt-compare tooltip!), using BOTH tooltip geometry AND anchored-item invariance
   * (if other overlaid Stash items are still visibly sitting in their slots, the user is
   * mathematically still inside the exact same Stash tab!).
   */
  function evaluateStashWatchDelta({
    cmpPost = null,
    cmpPre = null,
    slotCheck = null,
    committedItemCount = 0,
  } = {}) {
    const slotsChanged = Boolean(slotCheck?.slotsChanged);
    const isLocalizedCluster = Boolean(slotCheck?.isLocalizedCluster);
    const isTooltipLikely = Boolean(cmpPost?.isTooltipLikely);
    const changedQuads = Number(slotCheck?.changedQuads) || 0;
    const totalChecked = Number(slotCheck?.totalChecked) || 0;
    const changedCount = Number(slotCheck?.changedCount) || 0;
    const unchangedSlots = Math.max(0, totalChecked - changedCount);
    const slotRatio = Number(slotCheck?.ratio) || 0;
    const changedCells = Number(cmpPost?.changedCells) || 0;
    const unchangedCells = Number(cmpPost?.unchangedCells) || 0;
    const sigQuads = Number(cmpPost?.changedQuadrants) || 0;
    const blocksChanged = Number(cmpPost?.blocksChanged) || 0;

    // ANCHORED-ITEMS INVARIANT (v2.25.0):
    // When >= 4 items are overlaid on the current Stash tab and at least 2 of them (>= 28%)
    // are STILL sitting untouched in their exact pixel slots, the user is 100% STILL IN THE
    // SAME STASH TAB — even if a gigantic top-row/edge/Alt tooltip tripped `isTabSwitch`!
    const anchoredItemsStillIntact =
      totalChecked >= 4 && unchangedSlots >= 2 && slotRatio < 0.72;
    if (anchoredItemsStillIntact) {
      if (isTooltipLikely || Boolean(cmpPost?.isChanged) || changedCount > 0) {
        return { action: 'hover-hold', reason: 'anchored-items-intact' };
      }
      return { action: 'steady', reason: 'unchanged' };
    }

    // Sparse tab (2-3 items): if at least 1 overlaid item is still intact AND over 35% of the
    // Stash panel is still pixel-identical, a huge hover tooltip is covering the other 1-2 items.
    const sparseAnchorIntact =
      totalChecked >= 2 &&
      totalChecked <= 3 &&
      unchangedSlots >= 1 &&
      unchangedCells >= 95 &&
      blocksChanged <= 10;
    if (sparseAnchorIntact) {
      if (isTooltipLikely || Boolean(cmpPost?.isChanged) || changedCount > 0) {
        return { action: 'hover-hold', reason: 'sparse-anchor-intact' };
      }
      return { action: 'steady', reason: 'unchanged' };
    }

    const tabChanged = Boolean(cmpPost?.isTabSwitch && cmpPre?.isTabSwitch);
    if (tabChanged) {
      return { action: 'tab-switch', reason: 'full-tab-switch' };
    }

    // A true tab switch between two dark grids (e.g. Tablets sub-tab 1 -> empty sub-tab 2,
    // or a sparse 1-2 item Normal tab -> empty Normal tab where all items vanish WITHOUT a tooltip)
    // replaces slots across >= 3 quadrants OR clears almost all items cleanly without tooltip geometry.
    const allSparseItemsVanishedWithoutTooltip =
      committedItemCount >= 1 &&
      committedItemCount <= 2 &&
      changedCount === committedItemCount &&
      !isTooltipLikely &&
      changedCells <= 10;

    const widespreadNonTooltipSlotSwitch =
      slotsChanged &&
      !isLocalizedCluster &&
      !isTooltipLikely &&
      (changedQuads >= 3 ||
        (committedItemCount >= 4 && slotRatio >= 0.78) ||
        (committedItemCount <= 3 &&
          changedCount === committedItemCount &&
          changedCells >= 24 &&
          sigQuads >= 3) ||
        allSparseItemsVanishedWithoutTooltip);

    if (widespreadNonTooltipSlotSwitch) {
      return { action: 'tab-switch', reason: 'slots-replaced' };
    }

    // Any localized tooltip, item hover highlight, or partial slot occlusion -> HOLD overlay persistently!
    if (isTooltipLikely || Boolean(cmpPost?.isChanged) || changedCount > 0) {
      return { action: 'hover-hold', reason: 'item-hover-persistent' };
    }

    return { action: 'steady', reason: 'unchanged' };
  }

  /**
   * Pure post-paint baseline gate (v2.25.1): distinguishes our own freshly painted price tags
   * (which can change 20-45 signature cells across dark tabs like Abyss/Breach/Currency while
   * leaving the upper-center slot interiors untouched -> `preSlotCheck.changedCount <= 1`) from
   * a real hover tooltip covering items right during DWM paint (`isTooltipLikely && changedCount >= 2`).
   * Guarantees dark Special Tabs NEVER enter a self-inflicted hide/rescan flicker loop!
   */
  function shouldAcceptPostOverlayBaseline({
    preCmp = null,
    preSlotCheck = null,
    waitTicks = 0,
    maxWaitTicks = 10,
  } = {}) {
    if (waitTicks >= maxWaitTicks) return true;
    const isTooltip = Boolean(preCmp?.isTooltipLikely);
    const coveredSlots = Number(preSlotCheck?.changedCount) || 0;
    if (isTooltip && coveredSlots >= 2) {
      return false;
    }
    return true;
  }

  /**
   * Perceptual gamma-lift LUT (v -> v^0.45) for ROI tab-switch signatures.
   * Restores gamma=2.2 Windows HDR/WGC dark streams ((x^2.2)^0.45 ≈ x) AND gently boosts
   * dark Special Tab color/art contrast (Abyss vs Breach vs Ritual vs Expedition) in SDR
   * so switching onto dark tabs ALWAYS triggers automatic scanning without false static loops.
   */
  const PERCEPTUAL_SIG_LUT = (() => {
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      lut[i] = Math.round(Math.pow(i / 255, 0.45) * 255);
    }
    return lut;
  })();

  /**
   * Computes a compact 16x16x3 (768-byte) perceptual RGB signature with 2x2 box averaging.
   * Executes in < 0.02 ms CPU and stays immune to single-pixel video dithering.
   */
  function computeRoiSignatureRgb(buf, width, height, channelOrder = 'rgba') {
    const sig = new Uint8Array(16 * 16 * 3);
    if (!buf || width < 4 || height < 4) return sig;
    const isBgra = channelOrder === 'bgra';
    const lut = PERCEPTUAL_SIG_LUT;
    for (let gy = 0; gy < 16; gy++) {
      const py0 = Math.min(height - 1, Math.floor(((gy + 0.35) * height) / 16));
      const py1 = Math.min(height - 1, Math.floor(((gy + 0.65) * height) / 16));
      for (let gx = 0; gx < 16; gx++) {
        const px0 = Math.min(width - 1, Math.floor(((gx + 0.35) * width) / 16));
        const px1 = Math.min(width - 1, Math.floor(((gx + 0.65) * width) / 16));
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        const pts = [
          (py0 * width + px0) * 4,
          (py0 * width + px1) * 4,
          (py1 * width + px0) * 4,
          (py1 * width + px1) * 4,
        ];
        for (let p = 0; p < 4; p++) {
          const k = pts[p];
          rSum += isBgra ? buf[k + 2] : buf[k];
          gSum += buf[k + 1];
          bSum += isBgra ? buf[k] : buf[k + 2];
        }
        const o = (gy * 16 + gx) * 3;
        sig[o] = lut[rSum >> 2];
        sig[o + 1] = lut[gSum >> 2];
        sig[o + 2] = lut[bSum >> 2];
      }
    }
    return sig;
  }

  /**
   * Compares two 16x16x3 perceptual RGB signatures to distinguish:
   * - `isChanged`: any localized ROI delta (item hover, tooltip, or tab switch)
   * - `isTabSwitch`: a true PoE2 Stash Tab switch (full-panel shift OR outer-frame/perimeter change
   *   across >= 3 quadrants), catching sparse/empty tabs & dark-map closes while strictly ignoring
   *   localized item-hover highlights and PoE2 item tooltips so overlays NEVER flicker!
   */
  function compareRoiSignatures(a, b) {
    if (!a || !b || a.length !== b.length || a.length < 3) {
      return {
        meanDiff: 255,
        changedCells: 256,
        unchangedCells: 0,
        changedQuadrants: 4,
        blocksChanged: 16,
        perimeterChanged: 60,
        topStripChanged: 48,
        isTooltipLikely: false,
        isChanged: true,
        isTabSwitch: true,
      };
    }
    const cells = Math.floor(a.length / 3);
    let diffSum = 0;
    let changedCells = 0;
    let unchangedCells = 0;
    let perimeterChanged = 0;
    let topStripChanged = 0;
    let minGx = 16, maxGx = -1, minGy = 16, maxGy = -1;
    const quadChanged = [0, 0, 0, 0];
    const blockCounts = new Uint8Array(16);

    for (let i = 0; i < cells; i++) {
      const o = i * 3;
      const dr = Math.abs(a[o] - b[o]);
      const dg = Math.abs(a[o + 1] - b[o + 1]);
      const db = Math.abs(a[o + 2] - b[o + 2]);
      const maxD = dr > dg ? (dr > db ? dr : db) : dg > db ? dg : db;
      diffSum += (dr + dg + db) / 3;
      if (maxD <= 10) {
        unchangedCells++;
      } else if (maxD >= 20) {
        changedCells++;
        const gx = i & 15;
        const gy = i >> 4;
        if (gx < minGx) minGx = gx;
        if (gx > maxGx) maxGx = gx;
        if (gy < minGy) minGy = gy;
        if (gy > maxGy) maxGy = gy;
        if (gy <= 2) topStripChanged++;
        if (gx === 0 || gx === 15 || gy === 0 || gy === 15) {
          perimeterChanged++;
        }
        const qi = (gy >= 8 ? 2 : 0) + (gx >= 8 ? 1 : 0);
        quadChanged[qi]++;
        const bi = (gy >> 2) * 4 + (gx >> 2);
        if (bi < 16) blockCounts[bi]++;
      }
    }

    let changedQuadrants = 0;
    for (let q = 0; q < 4; q++) {
      if (quadChanged[q] >= 6) changedQuadrants++;
    }
    let blocksChanged = 0;
    for (let bi = 0; bi < 16; bi++) {
      if (blockCounts[bi] >= 4) blocksChanged++;
    }

    const bboxW = changedCells > 0 ? maxGx - minGx + 1 : 0;
    const bboxH = changedCells > 0 ? maxGy - minGy + 1 : 0;
    const meanDiff = diffSum / Math.max(1, cells);
    const isChanged = meanDiff >= 7.0 || changedCells >= 12;

    // A PoE2 item hover tooltip is a single localized rectangle:
    //  1) 1-2 quadrants anywhere in the panel, OR
    //  2) a tall/wide 6-mod or Alt-compare tooltip touching 3-4 quadrants (even touching one edge!)
    //     while keeping a bounded rectangle (`bboxW <= 11`, `bboxW * bboxH <= 132`) and leaving
    //     at least half the panel (`unchangedCells >= 120`) completely untouched!
    const isSmallOrMidTooltip =
      changedCells >= 6 &&
      changedQuadrants <= 2 &&
      blocksChanged <= 8 &&
      perimeterChanged <= 14 &&
      topStripChanged <= 7 &&
      (bboxW <= 11 || bboxH <= 13);
    const isTallCenterTooltip =
      changedCells >= 6 &&
      changedQuadrants >= 3 &&
      blocksChanged <= 8 &&
      perimeterChanged <= 10 &&
      topStripChanged <= 6 &&
      unchangedCells >= 120 &&
      bboxW <= 11 &&
      bboxH <= 13 &&
      bboxW * bboxH <= 132;
    const isTooltipLikely = isSmallOrMidTooltip || isTallCenterTooltip;

    // Broadened dark-to-dark Special Tab switch detection (e.g. Currency -> Fragments/Tablets!):
    // Catches switching between two dark tabs even when dark black cells stay dark (`unchangedCells > 165`),
    // while strictly staying immune to localized, edge-touching & tall PoE2 item hover tooltips!
    const isFullPanelSwitch =
      !isTallCenterTooltip &&
      changedCells >= 30 &&
      changedQuadrants >= 3 &&
      blocksChanged >= 5 &&
      (changedQuadrants === 4 ||
        perimeterChanged >= 10 ||
        topStripChanged >= 5 ||
        unchangedCells < 145 ||
        changedCells >= 58);
    const isHeaderAndBodySwitch =
      !isTallCenterTooltip &&
      topStripChanged >= 5 &&
      changedCells >= 24 &&
      changedQuadrants >= 3;
    const isBorderSwitch =
      !isTallCenterTooltip &&
      perimeterChanged >= 12 &&
      changedQuadrants >= 3 &&
      changedCells >= 26;
    const isTabSwitch = isFullPanelSwitch || isHeaderAndBodySwitch || isBorderSwitch;

    return {
      meanDiff: Number(meanDiff.toFixed(2)),
      changedCells,
      unchangedCells,
      changedQuadrants,
      blocksChanged,
      perimeterChanged,
      topStripChanged,
      isTooltipLikely,
      isChanged,
      isTabSwitch,
    };
  }

  /**
   * Checks whether the currently overlaid item slots themselves vanished or changed art
   * (e.g. switching from Currency Tab to Fragments/Tablets Tab or an empty Quad/Normal tab,
   * or closing the stash onto a dark map/hideout).
   * Strictly samples the upper-center interior of each slot (ABOVE the bottom 25% price tag)
   * so our own price tags NEVER trigger false hides, and returns `isLocalizedCluster` so
   * single-column hover tooltips can pause tags cleanly without triggering a destructive rescan.
   */
  function haveOverlaidSlotsChanged(
    curBuf,
    width,
    height,
    channelOrder,
    baseBuf,
    items,
    baseChannelOrder = 'rgba',
    baseWidth = 0,
    baseHeight = 0
  ) {
    if (
      !curBuf ||
      !baseBuf ||
      width < 16 ||
      height < 16 ||
      curBuf.length < width * height * 4 ||
      !Array.isArray(items) ||
      items.length === 0
    ) {
      return { slotsChanged: false, isLocalizedCluster: false, changedCount: 0, totalChecked: 0, ratio: 0 };
    }

    let baseW = baseWidth > 0 ? baseWidth : width;
    let baseH = baseHeight > 0 ? baseHeight : height;
    if (baseBuf.length < baseW * baseH * 4) {
      if (baseBuf.length === 64 * 64 * 4) {
        baseW = 64;
        baseH = 64;
      } else {
        return { slotsChanged: false, isLocalizedCluster: false, changedCount: 0, totalChecked: 0, ratio: 0 };
      }
    }

    const curIsBgra = channelOrder === 'bgra';
    const baseIsBgra = baseChannelOrder === 'bgra';
    const lut = PERCEPTUAL_SIG_LUT;
    let totalChecked = 0;
    let changedCount = 0;
    const changedQuads = new Set();
    let minCx = 100, maxCx = 0, minCy = 100, maxCy = 0;

    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      if (!Number.isFinite(it?.xPct) || !Number.isFinite(it?.yPct) || !Number.isFinite(it?.wPct)) {
        continue;
      }
      const hPct = Number.isFinite(it.hPct) ? it.hPct : it.wPct;
      // Sample upper-center 50% of slot (y: 18%..62% of slot height -> completely above bottom price tag!)
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(((it.xPct + it.wPct * 0.25) / 100) * width)));
      const x1 = Math.max(x0, Math.min(width - 1, Math.ceil(((it.xPct + it.wPct * 0.75) / 100) * width)));
      const y0 = Math.max(0, Math.min(height - 1, Math.floor(((it.yPct + hPct * 0.18) / 100) * height)));
      const y1 = Math.max(y0, Math.min(height - 1, Math.ceil(((it.yPct + hPct * 0.62) / 100) * height)));

      let diffSum = 0;
      let samples = 0;
      for (let y = y0; y <= y1; y++) {
        const rowOff = y * width;
        const by = baseH === height ? y : Math.min(baseH - 1, Math.floor(((y + 0.5) * baseH) / height));
        const bRowOff = by * baseW;
        for (let x = x0; x <= x1; x++) {
          const k = (rowOff + x) * 4;
          const bx = baseW === width ? x : Math.min(baseW - 1, Math.floor(((x + 0.5) * baseW) / width));
          const bk = (bRowOff + bx) * 4;
          const r1 = lut[curIsBgra ? curBuf[k + 2] : curBuf[k]];
          const g1 = lut[curBuf[k + 1]];
          const b1 = lut[curIsBgra ? curBuf[k] : curBuf[k + 2]];
          const r0 = lut[baseIsBgra ? baseBuf[bk + 2] : baseBuf[bk]];
          const g0 = lut[baseBuf[bk + 1]];
          const b0 = lut[baseIsBgra ? baseBuf[bk] : baseBuf[bk + 2]];
          diffSum += (Math.abs(r1 - r0) + Math.abs(g1 - g0) + Math.abs(b1 - b0)) / 3;
          samples++;
        }
      }
      if (samples === 0) continue;
      totalChecked++;
      const slotMeanDiff = diffSum / samples;
      // Threshold 22 ignores animated orb glow/YUV jitter (~4..14) while reliably catching
      // dark-to-dark Special Tab switches (Currency orbs -> dark Tablets / empty black cells!)
      if (slotMeanDiff >= 22) {
        changedCount++;
        const cx = it.xPct + it.wPct * 0.5;
        const cy = it.yPct + hPct * 0.5;
        if (cx < minCx) minCx = cx;
        if (cx > maxCx) maxCx = cx;
        if (cy < minCy) minCy = cy;
        if (cy > maxCy) maxCy = cy;
        changedQuads.add((cy >= 50 ? 2 : 0) + (cx >= 50 ? 1 : 0));
      }
    }

    if (totalChecked === 0) {
      return { slotsChanged: false, isLocalizedCluster: false, changedCount: 0, totalChecked: 0, ratio: 0 };
    }
    const ratio = changedCount / totalChecked;
    const xSpan = changedCount > 0 ? maxCx - minCx : 0;
    const ySpan = changedCount > 0 ? maxCy - minCy : 0;
    const isLocalizedCluster =
      changedCount > 0 &&
      (changedQuads.size <= 1 || (xSpan <= 36 && ySpan <= 55 && ratio < 0.72));

    // Catch dark-to-dark tab switches (Currency -> Tablets where >= 42% or >= 5 slots across >= 2 quadrants changed!)
    const slotsChanged =
      totalChecked <= 2
        ? changedCount === totalChecked
        : totalChecked === 3
          ? changedCount === 3 || (changedCount >= 2 && changedQuads.size >= 2)
          : (ratio >= 0.42 && changedQuads.size >= 2) ||
            (changedCount >= 5 && changedQuads.size >= 2 && !isLocalizedCluster) ||
            ratio >= 0.78;

    return {
      slotsChanged,
      isLocalizedCluster,
      changedCount,
      totalChecked,
      changedQuads: changedQuads.size,
      ratio: Number(ratio.toFixed(3)),
    };
  }

  /**
   * Detects whether an empty (or nearly empty) PoE2 ROI shows a regular 24x24 Quad Stash
   * or 12x12 Normal Stash grid (dark flat cell interiors separated by thin periodic grid lines)
   * so opening an empty Quad/Normal tab automatically clears stale cached items from Summary.
   * Returns 'quad' | 'normal' | null (never triggers on textured Special Tabs).
   */
  function detectEmptyGridStashFromRgba(rgba, width, height) {
    if (!rgba || width < 120 || height < 120) return null;
    const x0 = Math.floor(width * 0.08);
    const x1 = Math.ceil(width * 0.92);
    const y0 = Math.floor(height * 0.08);
    const y1 = Math.ceil(height * 0.92);
    const cw = x1 - x0;
    const ch = y1 - y0;
    if (cw < 96 || ch < 96) return null;

    const colMean = new Float32Array(cw);
    const rowMean = new Float32Array(ch);
    let darkCellPx = 0;
    let midStonePx = 0;
    let total = 0;

    for (let y = y0; y < y1; y++) {
      let rSum = 0;
      const rowOff = y * width;
      for (let x = x0; x < x1; x++) {
        const k = (rowOff + x) * 4;
        const lum = (rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) >> 8;
        rSum += lum;
        colMean[x - x0] += lum;
        total++;
        if (lum <= 26) darkCellPx++;
        if (lum >= 34 && lum <= 115) midStonePx++;
      }
      rowMean[y - y0] = rSum / cw;
    }
    for (let x = 0; x < cw; x++) colMean[x] /= ch;

    const darkRatio = darkCellPx / Math.max(1, total);
    const midStoneRatio = midStonePx / Math.max(1, total);
    // Textured Special Tabs have stone/metal art (midStoneRatio > 0.22); empty Normal/Quad grids are flat near-black cells
    if (darkRatio < 0.68 || midStoneRatio > 0.22) return null;

    function countGridPeaks(profile) {
      const n = profile.length;
      if (n < 64) return { count: 0, medianPitch: 0 };
      let mean = 0;
      for (let i = 0; i < n; i++) mean += profile[i];
      mean /= n;
      let varSum = 0;
      for (let i = 0; i < n; i++) {
        const d = profile[i] - mean;
        varSum += d * d;
      }
      const std = Math.sqrt(varSum / n);
      if (std < 0.8) return { count: 0, medianPitch: 0 };

      // Grid lines are thin local brightness peaks above the flat dark cell floor
      const thresh = mean + Math.max(1.2, std * 0.9);
      const peaks = [];
      const minSep = Math.max(8, Math.floor(n / 34));
      for (let i = 2; i < n - 2; i++) {
        const v = profile[i];
        if (v >= thresh && v >= profile[i - 1] && v >= profile[i + 1] && v >= profile[i - 2] && v >= profile[i + 2]) {
          if (peaks.length === 0 || i - peaks[peaks.length - 1] >= minSep) {
            peaks.push(i);
          }
        }
      }
      if (peaks.length < 6) return { count: peaks.length, medianPitch: 0 };
      const diffs = [];
      for (let i = 1; i < peaks.length; i++) diffs.push(peaks[i] - peaks[i - 1]);
      diffs.sort((a, b) => a - b);
      const med = diffs[Math.floor(diffs.length / 2)];
      // Verify periodicity: at least 60% of gaps must be within +/-22% of median pitch
      const consistent = diffs.filter((d) => Math.abs(d - med) <= Math.max(2, med * 0.22)).length;
      if (consistent < diffs.length * 0.6) return { count: 0, medianPitch: 0 };
      return { count: peaks.length, medianPitch: med };
    }

    const xGrid = countGridPeaks(colMean);
    const yGrid = countGridPeaks(rowMean);
    if (xGrid.medianPitch <= 0 || yGrid.medianPitch <= 0) return null;
    // Square cells: horizontal & vertical pitch must closely match
    const pitchRatio = xGrid.medianPitch / Math.max(1, yGrid.medianPitch);
    if (pitchRatio < 0.78 || pitchRatio > 1.28) return null;

    const avgPitch = (xGrid.medianPitch + yGrid.medianPitch) / 2;
    const estCols = width / avgPitch;
    if (estCols >= 17.5 && estCols <= 30) return 'quad';
    if (estCols >= 9.5 && estCols <= 15.5) return 'normal';
    return null;
  }

  /**
   * Detects crisp, aligned empty rectangular PoE2 Special-Tab slot boxes (e.g., an empty
   * Idols/Breach/Abyss/Essence/Fragments tab) by downsampling to ~200px and locating uniform
   * dark square slot interiors surrounded on all 4 sides by brighter bronze/stone borders.
   * Returns count of verified aligned empty slot boxes (0 on Hideout / 3D world gameplay).
   */
  function detectEmptySpecialTabSlotsFromRgba(rgba, width, height) {
    if (!rgba || width < 120 || height < 120) return 0;

    const scale = Math.min(1, 200 / Math.max(width, height));
    const sw = Math.max(64, Math.round(width * scale));
    const sh = Math.max(64, Math.round(height * scale));
    const lum = new Uint8Array(sw * sh);
    let lumSum = 0;

    for (let y = 0; y < sh; y++) {
      const sy = Math.min(height - 1, Math.floor((y + 0.5) / scale));
      const rowOff = sy * width;
      for (let x = 0; x < sw; x++) {
        const sx = Math.min(width - 1, Math.floor((x + 0.5) / scale));
        const k = (rowOff + sx) * 4;
        const lv = (rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) >> 8;
        lum[y * sw + x] = lv;
        lumSum += lv;
      }
    }

    const meanLum = lumSum / (sw * sh);
    if (meanLum <= 16) {
      for (let i = 0; i < lum.length; i++) {
        lum[i] = LINEAR_TO_SRGB_LUT[lum[i]];
      }
    }

    const darkMask = new Uint8Array(sw * sh);
    for (let i = 0; i < lum.length; i++) {
      if (lum[i] <= 24) darkMask[i] = 1;
    }

    const visited = new Uint8Array(sw * sh);
    const minSide = Math.max(7, Math.floor(sw * 0.048));
    const maxSide = Math.max(minSide + 8, Math.ceil(sw * 0.16));
    const queue = new Int32Array(sw * sh);
    const boxes = [];

    for (let y = 2; y < sh - 2; y++) {
      for (let x = 2; x < sw - 2; x++) {
        const start = y * sw + x;
        if (!darkMask[start] || visited[start]) continue;
        visited[start] = 1;
        let head = 0;
        let tail = 0;
        queue[tail++] = start;
        let minX = x, maxX = x, minY = y, maxY = y, area = 0;

        while (head < tail) {
          const cur = queue[head++];
          const cx = cur % sw;
          const cy = (cur - cx) / sw;
          area++;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          if (cx > 0 && darkMask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
          if (cx + 1 < sw && darkMask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
          if (cy > 0 && darkMask[cur - sw] && !visited[cur - sw]) { visited[cur - sw] = 1; queue[tail++] = cur - sw; }
          if (cy + 1 < sh && darkMask[cur + sw] && !visited[cur + sw]) { visited[cur + sw] = 1; queue[tail++] = cur + sw; }
        }

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        if (bw < minSide || bw > maxSide || bh < minSide || bh > maxSide) continue;
        const ar = bw / Math.max(1, bh);
        if (ar < 0.72 || ar > 1.38) continue;
        const fill = area / Math.max(1, bw * bh);
        if (fill < 0.70) continue;

        const pad = 2;
        const sampleBand = (x0, y0, x1, y1) => {
          let sum = 0, cnt = 0;
          for (let py = Math.max(0, y0); py <= Math.min(sh - 1, y1); py++) {
            for (let px = Math.max(0, x0); px <= Math.min(sw - 1, x1); px++) {
              sum += lum[py * sw + px];
              cnt++;
            }
          }
          return cnt > 0 ? sum / cnt : 0;
        };
        const innerLum = sampleBand(minX + 2, minY + 2, maxX - 2, maxY - 2);
        const topLum = sampleBand(minX, minY - pad - 2, maxX, minY - 1);
        const botLum = sampleBand(minX, maxY + 1, maxX, maxY + pad + 2);
        const leftLum = sampleBand(minX - pad - 2, minY, minX - 1, maxY);
        const rightLum = sampleBand(maxX + 1, minY, maxX + pad + 2, maxY);
        let framedSides = 0;
        if (topLum >= innerLum + 10) framedSides++;
        if (botLum >= innerLum + 10) framedSides++;
        if (leftLum >= innerLum + 10) framedSides++;
        if (rightLum >= innerLum + 10) framedSides++;

        if (framedSides >= 3) {
          boxes.push({ x: minX, y: minY, w: bw, h: bh });
        }
      }
    }

    if (boxes.length < 3) return 0;

    const sizes = boxes.map((b) => (b.w + b.h) / 2).sort((a, b) => a - b);
    const med = sizes[Math.floor(sizes.length / 2)];
    const consistent = boxes.filter((b) => {
      const s = (b.w + b.h) / 2;
      return Math.abs(s - med) <= Math.max(2.5, med * 0.25);
    });
    return consistent.length;
  }

  /**
   * Measures axis-aligned 2D UI geometry (crisp straight horizontal & vertical borders/frames)
   * on a fast 160x160 Sobel edge map (with automatic HDR linear-to-sRGB lift when meanLum <= 14).
   * Every authentic PoE2 Stash Tab (Special, Normal 12x12, Quad 24x24, full or empty, SDR or HDR)
   * has strong orthogonal 2D UI borders (axialRatio >= 0.57, hLongRuns >= 15, vLongRuns >= 15),
   * whereas 3D PoE2 map combat, dark caves, Hideout, and horizontal-only ground loot labels fail.
   */
  function measureStashUiGeometry(rgba, width, height) {
    if (!rgba || width < 64 || height < 64) {
      return { axialRatio: 0, hLongRuns: 0, vLongRuns: 0, hasUiFrame: false };
    }
    const sw = 160;
    const sh = 160;
    const lum = new Uint8Array(sw * sh);
    let lumSum = 0;
    for (let y = 0; y < sh; y++) {
      const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / sh));
      const rowOff = sy * width;
      for (let x = 0; x < sw; x++) {
        const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / sw));
        const k = (rowOff + sx) * 4;
        const lv = (rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) >> 8;
        lum[y * sw + x] = lv;
        lumSum += lv;
      }
    }

    const meanLum = lumSum / (sw * sh);
    if (meanLum <= 14) {
      for (let i = 0; i < lum.length; i++) {
        lum[i] = LINEAR_TO_SRGB_LUT[lum[i]];
      }
    }

    let axialEdges = 0;
    let totalEdges = 0;
    const hMap = new Uint8Array(sw * sh);
    const vMap = new Uint8Array(sw * sh);

    for (let y = 1; y < sh - 1; y++) {
      const r0 = (y - 1) * sw;
      const r1 = y * sw;
      const r2 = (y + 1) * sw;
      for (let x = 1; x < sw - 1; x++) {
        const tl = lum[r0 + x - 1];
        const tc = lum[r0 + x];
        const tr = lum[r0 + x + 1];
        const ml = lum[r1 + x - 1];
        const mr = lum[r1 + x + 1];
        const bl = lum[r2 + x - 1];
        const bc = lum[r2 + x];
        const br = lum[r2 + x + 1];

        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const agx = gx < 0 ? -gx : gx;
        const agy = gy < 0 ? -gy : gy;
        if (agx + agy < 24) continue;

        totalEdges++;
        if (agy >= 24 && agy >= agx * 2.2) {
          hMap[r1 + x] = 1;
          axialEdges++;
        } else if (agx >= 24 && agx >= agy * 2.2) {
          vMap[r1 + x] = 1;
          axialEdges++;
        }
      }
    }

    let hLongRuns = 0;
    for (let y = 1; y < sh - 1; y++) {
      const row = y * sw;
      let run = 0;
      for (let x = 1; x < sw - 1; x++) {
        if (hMap[row + x]) {
          run++;
        } else {
          if (run >= 10) hLongRuns++;
          run = 0;
        }
      }
      if (run >= 10) hLongRuns++;
    }

    let vLongRuns = 0;
    for (let x = 1; x < sw - 1; x++) {
      let run = 0;
      for (let y = 1; y < sh - 1; y++) {
        if (vMap[y * sw + x]) {
          run++;
        } else {
          if (run >= 10) vLongRuns++;
          run = 0;
        }
      }
      if (run >= 10) vLongRuns++;
    }

    const axialRatio = totalEdges > 0 ? axialEdges / totalEdges : 0;
    const hasUiFrame =
      hLongRuns >= 16 &&
      vLongRuns >= 16 &&
      (axialRatio >= 0.50 || (hLongRuns >= 45 && vLongRuns >= 45));
    return {
      axialRatio: Number(axialRatio.toFixed(3)),
      hLongRuns,
      vLongRuns,
      hasUiFrame,
    };
  }

  /**
   * High-precision structural verification run ONCE when transitioning from Stash Closed -> Open.
   * Guarantees that hovering over the Stash chest in Hideout or fighting on dark PoE2 Maps NEVER
   * opens the Summary/Overlay — only an authentic opened PoE2 Stash Tab (full or empty) passes.
   */
  function verifyStashPanelFromRgba(rgba, width, height, options = {}) {
    if (!rgba || width < 120 || height < 120) {
      return {
        isRealStash: false,
        reason: 'too-small',
        slotsCount: 0,
        emptyGridKind: null,
        emptySpecialSlots: 0,
        needsItemMatchConfirm: false,
      };
    }
    const allowTooltipTolerance = Boolean(options && options.allowTooltipTolerance);
    const tw = 64;
    const th = 64;
    const thumb = new Uint8ClampedArray(tw * th * 4);
    for (let ty = 0; ty < th; ty++) {
      const sy = Math.min(height - 1, Math.floor(((ty + 0.5) * height) / th));
      const rowOff = sy * width;
      for (let tx = 0; tx < tw; tx++) {
        const sx = Math.min(width - 1, Math.floor(((tx + 0.5) * width) / tw));
        const sk = (rowOff + sx) * 4;
        const dk = (ty * tw + tx) * 4;
        thumb[dk] = rgba[sk];
        thumb[dk + 1] = rgba[sk + 1];
        thumb[dk + 2] = rgba[sk + 2];
        thumb[dk + 3] = 255;
      }
    }
    const frameCheck = detectStashOpenFromThumbnail(thumb, tw, th, { x: 0, y: 0, w: 1, h: 1 }, 'rgba');
    const framePassed = allowTooltipTolerance ? frameCheck.isStillOpen : frameCheck.isOpen;
    if (!framePassed) {
      return {
        isRealStash: false,
        reason: 'not-dark-stash-frame',
        slotsCount: 0,
        emptyGridKind: null,
        emptySpecialSlots: 0,
        needsItemMatchConfirm: false,
      };
    }

    // Gate 2: Require authentic 2D axis-aligned UI frame geometry (rejects 100% of dark 3D map combat,
    // caves, Hideout floors, and horizontal-only ground loot bars).
    const uiGeo = measureStashUiGeometry(rgba, width, height);
    if (!uiGeo.hasUiFrame) {
      return {
        isRealStash: false,
        reason: 'no-ui-frame',
        slotsCount: 0,
        emptyGridKind: null,
        emptySpecialSlots: 0,
        uiGeo,
        needsItemMatchConfirm: false,
      };
    }

    // Gate 3: Structural Stash evidence — STRICTLY reject chroma-invariant 2B-bright-fallback
    // (which can trigger on bright spell particles / fireballs / lightning during dark map combat!).
    const det = detectOccupiedSlotsFromRgba(rgba, width, height);
    const isStrictIndigoPass =
      Boolean(det) &&
      det.detectionPass !== '2B-bright-fallback' &&
      Array.isArray(det.slots) &&
      det.slots.length > 0;
    const strictSlotsCount = isStrictIndigoPass ? det.slots.length : 0;

    const workRgba =
      det?.recoveredRgba || (frameCheck.meanLum <= 6 ? applyLinearToSrgbLut(rgba) : rgba);
    const emptyGridKind = detectEmptyGridStashFromRgba(workRgba, width, height);
    const emptySpecialSlots = detectEmptySpecialTabSlotsFromRgba(workRgba, width, height);

    if (strictSlotsCount >= 2 || (strictSlotsCount === 1 && (emptyGridKind !== null || emptySpecialSlots >= 3))) {
      // Reject non-stash UI sidebars (e.g. Gemcutting / Skills menu showing 2-6 blue square skill icons
      // stacked in one narrow vertical column on a bright stone panel with no empty stash slots).
      if (strictSlotsCount <= 6 && emptyGridKind === null && emptySpecialSlots < 3 && frameCheck.darkInteriorRatio < 0.28) {
        const cxs = det.slots.map((s) => s.x + s.w / 2);
        const spanX = Math.max(...cxs) - Math.min(...cxs);
        if (spanX < width * 0.12) {
          return {
            isRealStash: false,
            reason: 'non-stash-sidebar-menu',
            slotsCount: strictSlotsCount,
            emptyGridKind: null,
            emptySpecialSlots,
            uiGeo,
            needsItemMatchConfirm: false,
          };
        }
      }
      return {
        isRealStash: true,
        reason: 'occupied-slots',
        slotsCount: strictSlotsCount,
        detectionPass: det.detectionPass,
        emptyGridKind,
        emptySpecialSlots,
        uiGeo,
        needsItemMatchConfirm: strictSlotsCount <= 4 && emptySpecialSlots < 3 && emptyGridKind === null,
      };
    }
    if (emptyGridKind) {
      return {
        isRealStash: true,
        reason: 'empty-' + emptyGridKind,
        slotsCount: 0,
        emptyGridKind,
        emptySpecialSlots,
        uiGeo,
        needsItemMatchConfirm: false,
      };
    }
    if (emptySpecialSlots >= 4) {
      return {
        isRealStash: true,
        reason: 'empty-special-tab',
        slotsCount: 0,
        emptyGridKind: null,
        emptySpecialSlots,
        uiGeo,
        needsItemMatchConfirm: false,
      };
    }
    return {
      isRealStash: false,
      reason: 'no-stash-structure',
      slotsCount: strictSlotsCount,
      emptyGridKind: null,
      emptySpecialSlots,
      uiGeo,
      needsItemMatchConfirm: false,
    };
  }

  /**
   * Combat-safe structural verification for the 2nd ROI (PoE2 Ritual Altar Tribute/Favour window).
   * Because Ritual Altars are opened inside dark maps, this strictly requires:
   *  1) Dark UI panel (tolerating Ritual's dark-crimson/gold frame or open hover tooltip)
   *  2) Crisp 2D axis-aligned UI frame borders (rejecting 3D map terrain & combat particles)
   *  3) Occupied Ritual slots across indigo (affordable), crimson (unaffordable), or amber (deferred)
   *     tints — preserving all multi-cell Unique shapes and returning `detection` for zero-rework scan reuse!
   *  4) Always sets `needsItemMatchConfirm: true` so >= 1 real poe.ninja item MUST match
   *     before the Ritual price overlay ever becomes visible!
   */
  function verifyRitualPanelFromRgba(rgba, width, height, options = {}) {
    if (!rgba || width < 96 || height < 96) {
      return {
        isRealRitual: false,
        reason: 'too-small',
        slotsCount: 0,
        detection: null,
        needsItemMatchConfirm: true,
      };
    }
    const allowTooltipTolerance = Boolean(options && options.allowTooltipTolerance);
    const tw = 64;
    const th = 64;
    const thumb = new Uint8ClampedArray(tw * th * 4);
    for (let ty = 0; ty < th; ty++) {
      const sy = Math.min(height - 1, Math.floor(((ty + 0.5) * height) / th));
      const rowOff = sy * width;
      for (let tx = 0; tx < tw; tx++) {
        const sx = Math.min(width - 1, Math.floor(((tx + 0.5) * width) / tw));
        const sk = (rowOff + sx) * 4;
        const dk = (ty * tw + tx) * 4;
        thumb[dk] = rgba[sk];
        thumb[dk + 1] = rgba[sk + 1];
        thumb[dk + 2] = rgba[sk + 2];
        thumb[dk + 3] = 255;
      }
    }
    const frameCheck = detectStashOpenFromThumbnail(thumb, tw, th, { x: 0, y: 0, w: 1, h: 1 }, 'rgba');
    const framePassed = allowTooltipTolerance ? frameCheck.isRitualStillOpen : frameCheck.isRitualCandidate;
    if (!framePassed || (!allowTooltipTolerance && (frameCheck.bright45Ratio > 0.42 || frameCheck.meanLum > 46))) {
      return {
        isRealRitual: false,
        reason: 'not-dark-ritual-frame',
        slotsCount: 0,
        detection: null,
        needsItemMatchConfirm: true,
      };
    }

    const uiGeo = measureStashUiGeometry(rgba, width, height);
    const hasRitualUiFrame =
      uiGeo.hasUiFrame ||
      (uiGeo.hLongRuns >= 10 && uiGeo.vLongRuns >= 10 && uiGeo.axialRatio >= 0.42);
    if (!hasRitualUiFrame) {
      return {
        isRealRitual: false,
        reason: 'no-ui-frame',
        slotsCount: 0,
        detection: null,
        uiGeo,
        needsItemMatchConfirm: true,
      };
    }

    const det = detectRitualSlotsFromRgba(rgba, width, height);
    const slotsCount = Array.isArray(det?.slots) ? det.slots.length : 0;

    if (slotsCount >= 1) {
      const isRitualGrid = String(det?.detectionPass || '').startsWith('ritual-grid');
      const hasRitualTint = det.slots.some(
        (s) => s && (s.slotTint === 'crimson' || s.slotTint === 'amber')
      );

      // Anti-Stash-Overlap Guard (v2.24.0):
      // When the Ritual ROI slightly overlaps the Stash ROI (e.g. 94px / 11.7% on the left edge),
      // plain indigo Stash slots bleeding into the overlap edge must NEVER trigger a Ritual scan!
      // Authentic Ritual grids (`ritual-grid-*`) and crimson/amber Tribute slots always pass.
      if (!isRitualGrid && !hasRitualTint) {
        const overlap = options && options.stashOverlapNorm;
        if (
          overlap &&
          Number.isFinite(overlap.x0) &&
          Number.isFinite(overlap.y0) &&
          Number.isFinite(overlap.x1) &&
          Number.isFinite(overlap.y1)
        ) {
          const overlapArea = Math.max(0, overlap.x1 - overlap.x0) * Math.max(0, overlap.y1 - overlap.y0);
          if (overlapArea > 0 && overlapArea < 0.7) {
            const margin = 0.03;
            const allInsideOverlap = det.slots.every((s) => {
              const cx = (s.x + s.w * 0.5) / width;
              const cy = (s.y + s.h * 0.5) / height;
              return (
                cx >= overlap.x0 - margin &&
                cx <= overlap.x1 + margin &&
                cy >= overlap.y0 - margin &&
                cy <= overlap.y1 + margin
              );
            });
            if (allInsideOverlap) {
              return {
                isRealRitual: false,
                reason: 'all-slots-inside-stash-overlap',
                slotsCount: 0,
                detection: det,
                uiGeo,
                needsItemMatchConfirm: true,
              };
            }
          }
        }

        let minSlotLeft = width;
        let maxSlotRight = 0;
        for (let i = 0; i < det.slots.length; i++) {
          const s = det.slots[i];
          if (s.x < minSlotLeft) minSlotLeft = s.x;
          if (s.x + s.w > maxSlotRight) maxSlotRight = s.x + s.w;
        }
        if (maxSlotRight <= width * 0.28 || minSlotLeft >= width * 0.72) {
          return {
            isRealRitual: false,
            reason: 'stash-edge-overlap-strip',
            slotsCount: 0,
            detection: det,
            uiGeo,
            needsItemMatchConfirm: true,
          };
        }
      }

      return {
        isRealRitual: true,
        reason: 'ritual-occupied-slots',
        slotsCount,
        detectionPass: det.detectionPass,
        detection: det,
        uiGeo,
        needsItemMatchConfirm: true,
      };
    }

    return {
      isRealRitual: false,
      reason: 'no-ritual-slots',
      slotsCount: 0,
      detection: det,
      uiGeo,
      needsItemMatchConfirm: true,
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

  // Canonical 10x14 PoE2 Fontin stack-count digit templates (0-9) extracted from real in-game PoE2 screenshots.
  const POE2_DIGIT_TW = 10;
  const POE2_DIGIT_TH = 14;
  const POE2_DIGIT_TEMPLATES_RAW = {
    '0': [
      '...####...',
      '..######..',
      '.##...###.',
      '.##....##.',
      '##.....##.',
      '##.....###',
      '##.....###',
      '##.....###',
      '##.....##.',
      '##.....##.',
      '###....##.',
      '.##....##.',
      '.###..##..',
      '..#####...',
    ],
    '1': [
      '.....#####',
      '##########',
      '##...#####',
      '.....#####',
      '.....#####',
      '.....#####',
      '.....#####',
      '.....#####',
      '.....#####',
      '.....#####',
      '.....#####',
      '.....#####',
      '.....#####',
      '.....#####',
    ],
    '2': [
      '.######...',
      '##...####.',
      '##....###.',
      '......####',
      '......###.',
      '......###.',
      '.....##...',
      '.....##...',
      '.....##...',
      '....##....',
      '..###.....',
      '.###......',
      '##########',
      '##########',
    ],
    '3': [
      '.######...',
      '##...####.',
      '##....###.',
      '......###.',
      '.....####.',
      '.....#....',
      '....###...',
      '.....####.',
      '......####',
      '......####',
      '......####',
      '......###.',
      '.....####.',
      '..#####...',
    ],
    '4': [
      '......##..',
      '......##..',
      '....####..',
      '...#####..',
      '...#..##..',
      '..#...##..',
      '.##...##..',
      '.#....##..',
      '##....##..',
      '##########',
      '##########',
      '......##..',
      '......##..',
      '......##..',
    ],
    '5': [
      '.########.',
      '.########.',
      '.#........',
      '##........',
      '##........',
      '######....',
      '....#####.',
      '.....####.',
      '......####',
      '......####',
      '......###.',
      '......###.',
      '.....####.',
      '..#####...',
    ],
    '6': [
      '.....###..',
      '...######.',
      '..###.....',
      '..##......',
      '.##.......',
      '.##.......',
      '.##.####..',
      '###....###',
      '###....###',
      '.##.....##',
      '.##.....##',
      '.##....##.',
      '..##...##.',
      '...#####..',
    ],
    '7': [
      '##########',
      '##########',
      '......###.',
      '......###.',
      '.....##...',
      '.....##...',
      '.....#....',
      '....##....',
      '....##....',
      '..###.....',
      '..###.....',
      '.###......',
      '.###......',
      '.#........',
    ],
    '8': [
      '...#####..',
      '..#######.',
      '.##.....##',
      '.##.....##',
      '.##.....#.',
      '.###...#..',
      '..#####...',
      '..#######.',
      '.##....###',
      '.#......##',
      '##......##',
      '##......##',
      '.##....##.',
      '..######..',
    ],
    '9': [
      '...####...',
      '..##.###..',
      '.##...###.',
      '.##....##.',
      '###....##.',
      '###....###',
      '###....###',
      '.##....###',
      '.########.',
      '...##..##.',
      '.......##.',
      '......###.',
      '......##..',
      '.....##...',
    ],
  };

  const POE2_DIGIT_CANON_AR = {
    '0': 0.85,
    '1': 0.31,
    '2': 0.62,
    '3': 0.56,
    '4': 0.63,
    '5': 0.57,
    '6': 0.67,
    '7': 0.57,
    '8': 0.60,
    '9': 0.70,
  };

  function featherAndNormalizeDigitGrid(grid) {
    const N = POE2_DIGIT_TW * POE2_DIGIT_TH;
    const out = new Float32Array(N);
    let mean = 0;
    for (let y = 0; y < POE2_DIGIT_TH; y++) {
      const row = y * POE2_DIGIT_TW;
      for (let x = 0; x < POE2_DIGIT_TW; x++) {
        const idx = row + x;
        let sum = grid[idx] * 3;
        let weight = 3;
        if (x > 0) { sum += grid[idx - 1]; weight += 1; }
        if (x + 1 < POE2_DIGIT_TW) { sum += grid[idx + 1]; weight += 1; }
        if (y > 0) { sum += grid[idx - POE2_DIGIT_TW]; weight += 1; }
        if (y + 1 < POE2_DIGIT_TH) { sum += grid[idx + POE2_DIGIT_TW]; weight += 1; }
        const val = sum / weight;
        out[idx] = val;
        mean += val;
      }
    }
    mean /= N;
    let normSq = 0;
    for (let i = 0; i < N; i++) {
      out[i] -= mean;
      normSq += out[i] * out[i];
    }
    const invNorm = normSq > 1e-6 ? 1 / Math.sqrt(normSq) : 0;
    for (let i = 0; i < N; i++) {
      out[i] *= invNorm;
    }
    return out;
  }

  const POE2_DIGIT_TEMPLATES = Object.keys(POE2_DIGIT_TEMPLATES_RAW).map((digit) => {
    const rows = POE2_DIGIT_TEMPLATES_RAW[digit];
    const grid = new Float32Array(POE2_DIGIT_TW * POE2_DIGIT_TH);
    for (let y = 0; y < POE2_DIGIT_TH; y++) {
      const line = rows[y];
      for (let x = 0; x < POE2_DIGIT_TW; x++) {
        grid[y * POE2_DIGIT_TW + x] = line[x] === '#' ? 1 : 0;
      }
    }
    return {
      digit,
      ar: POE2_DIGIT_CANON_AR[digit],
      vec: featherAndNormalizeDigitGrid(grid),
    };
  });

  function resampleDigitSubMask(labels, cw, ch, idSet, minX, maxX, minY, maxY) {
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw <= 0 || bh <= 0) return null;
    const grid = new Float32Array(POE2_DIGIT_TW * POE2_DIGIT_TH);
    for (let ty = 0; ty < POE2_DIGIT_TH; ty++) {
      const sy0 = minY + (ty * bh) / POE2_DIGIT_TH;
      const sy1 = minY + ((ty + 1) * bh) / POE2_DIGIT_TH;
      const iy0 = Math.max(0, Math.floor(sy0));
      const iy1 = Math.min(ch - 1, Math.max(iy0, Math.ceil(sy1) - 1));
      for (let tx = 0; tx < POE2_DIGIT_TW; tx++) {
        const sx0 = minX + (tx * bw) / POE2_DIGIT_TW;
        const sx1 = minX + ((tx + 1) * bw) / POE2_DIGIT_TW;
        const ix0 = Math.max(0, Math.floor(sx0));
        const ix1 = Math.min(cw - 1, Math.max(ix0, Math.ceil(sx1) - 1));
        let hits = 0;
        let total = 0;
        for (let y = iy0; y <= iy1; y++) {
          const rowOff = y * cw;
          for (let x = ix0; x <= ix1; x++) {
            total++;
            if (idSet.has(labels[rowOff + x])) hits++;
          }
        }
        grid[ty * POE2_DIGIT_TW + tx] = total > 0 ? hits / total : 0;
      }
    }
    return featherAndNormalizeDigitGrid(grid);
  }

  function classifyDigitSubBox(labels, cw, ch, idSet, x0, x1, y0, y1) {
    // Tighten bounding box within [x0..x1, y0..y1] strictly to pixels belonging to idSet
    let minX = x1;
    let maxX = x0;
    let minY = y1;
    let maxY = y0;
    let area = 0;
    for (let y = y0; y <= y1; y++) {
      const rowOff = y * cw;
      for (let x = x0; x <= x1; x++) {
        if (idSet.has(labels[rowOff + x])) {
          area++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (area < 4 || maxX < minX || maxY < minY) {
      return { digit: null, score: -1, secondScore: -1, margin: 0, ar: 0, w: 0, h: 0, area };
    }
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const ar = bw / Math.max(1, bh);
    if (ar > 1.35 || ar < 0.14) {
      return { digit: null, score: -1, secondScore: -1, margin: 0, ar, w: bw, h: bh, area };
    }

    const vec = resampleDigitSubMask(labels, cw, ch, idSet, minX, maxX, minY, maxY);
    if (!vec) {
      return { digit: null, score: -1, secondScore: -1, margin: 0, ar, w: bw, h: bh, area };
    }

    let bestDigit = null;
    let bestScore = -2;
    let secondScore = -2;
    const N = POE2_DIGIT_TW * POE2_DIGIT_TH;
    for (let t = 0; t < POE2_DIGIT_TEMPLATES.length; t++) {
      const tpl = POE2_DIGIT_TEMPLATES[t];
      const tv = tpl.vec;
      let dot = 0;
      for (let i = 0; i < N; i++) {
        dot += vec[i] * tv[i];
      }
      const arDiff = Math.abs(ar - tpl.ar);
      const arPenalty = arDiff > 0.20 ? (arDiff - 0.20) * 0.65 : 0;
      const score = dot - arPenalty;
      if (score > bestScore) {
        secondScore = bestScore;
        bestScore = score;
        bestDigit = tpl.digit;
      } else if (score > secondScore) {
        secondScore = score;
      }
    }

    return {
      digit: bestDigit,
      score: bestScore,
      secondScore,
      margin: bestScore - secondScore,
      ar,
      w: bw,
      h: bh,
      area,
    };
  }

  /**
   * Internal extractor returning tightly aligned top-left white stack-digit connected components.
   * Uses dark drop-shadow gating, sub-height fragment rescue, and strict Fontin vertical alignment
   * so bright icon highlights (Orb of Annulment forehead, Perfect Jeweller's Orb gold ring glint,
   * Glassblower's Bauble glass rim) never enter the digit chain.
   */
  function extractStackDigitComponents(rgba, width, height, box) {
    if (!box || box.shape === 'tall') {
      return { hasDigits: false, cw: 0, ch: 0, labels: null, kept: [], isSmall: false };
    }
    // Large 2x2 slots (e.g. Fragments Simulacrum/Origin Cradle) still render normal 1x1 font size.
    // Use max(w, h) as square unit dimension so overlay badges occluding bottom rows never shrink effH.
    const unitDim = box.isLarge2x2 ? Math.round(Math.max(box.w, box.h) / 2) : Math.max(box.w, box.h);
    const isSmall = unitDim < 42;
    const effW = box.isLarge2x2 ? Math.round(box.w / 2) : Math.max(box.w, Math.round(unitDim * 0.92));
    const effH = unitDim;
    // Stack digits sit at y = ~10..33% of unit slot height; allow up to 78% width for 5-digit stacks
    const cw = Math.max(14, Math.min(width - box.x, Math.round(effW * (isSmall ? 0.84 : 0.78))));
    const ch = Math.max(12, Math.min(height - box.y, Math.round(effH * (isSmall ? 0.48 : 0.37))));
    if (cw < 10 || ch < 10) {
      return { hasDigits: false, cw: 0, ch: 0, labels: null, kept: [], isSmall };
    }

    const lumMin = isSmall ? 168 : 186;
    const minChannelMin = isSmall ? 132 : 145;
    const satMax = isSmall ? 58 : 48;

    // Pass 1: White text pixels with dark drop-shadow/outline within 3px neighborhood (2px on Quad)
    const rawBin = new Uint8Array(cw * ch);
    let rawCount = 0;
    const rad = isSmall ? 2 : 3;
    for (let y = 0; y < ch; y++) {
      const py = box.y + y;
      if (py < 0 || py >= height) continue;
      for (let x = 0; x < cw; x++) {
        const px = box.x + x;
        if (px < 0 || px >= width) continue;
        const k = (py * width + px) * 4;
        const r = rgba[k];
        const g = rgba[k + 1];
        const b = rgba[k + 2];
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        if (maxC < lumMin || minC < minChannelMin || maxC - minC > satMax) continue;

        let hasDarkOutline = false;
        outer: for (let dy = -rad; dy <= rad; dy++) {
          const ny = py + dy;
          if (ny < 0 || ny >= height) continue;
          const rowOff = ny * width;
          for (let dx = -rad; dx <= rad; dx++) {
            const nx = px + dx;
            if (nx < 0 || nx >= width) continue;
            const nk = (rowOff + nx) * 4;
            const nlum = (rgba[nk] * 77 + rgba[nk + 1] * 150 + rgba[nk + 2] * 29) >> 8;
            if (nlum <= 72) {
              hasDarkOutline = true;
              break outer;
            }
          }
        }
        if (hasDarkOutline) {
          rawBin[y * cw + x] = 1;
          rawCount++;
        }
      }
    }

    if (rawCount < (isSmall ? 5 : 8)) {
      return { hasDigits: false, cw: 0, ch: 0, labels: null, kept: [], isSmall };
    }

    // Pass 2: 8-connected components on rawBin
    const labels = new Int32Array(cw * ch);
    const comps = [];
    const q = new Int32Array(cw * ch);
    let labelId = 0;

    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const start = y * cw + x;
        if (!rawBin[start] || labels[start]) continue;
        labelId++;
        let head = 0;
        let tail = 0;
        q[tail++] = start;
        labels[start] = labelId;
        let minX = x;
        let maxX = x;
        let minY = y;
        let maxY = y;
        let area = 0;

        while (head < tail) {
          const cur = q[head++];
          const cy = (cur / cw) | 0;
          const cx = cur - cy * cw;
          area++;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < 0 || ny >= ch) continue;
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = cx + dx;
              if (nx < 0 || nx >= cw) continue;
              const nIdx = ny * cw + nx;
              if (rawBin[nIdx] && !labels[nIdx]) {
                labels[nIdx] = labelId;
                q[tail++] = nIdx;
              }
            }
          }
        }

        comps.push({
          id: labelId,
          ids: [labelId],
          minX,
          maxX,
          minY,
          maxY,
          w: maxX - minX + 1,
          h: maxY - minY + 1,
          area,
        });
      }
    }

    const minDigitH = Math.max(5, Math.round(effH * (isSmall ? 0.16 : 0.13)));
    const maxDigitH = Math.max(minDigitH + 6, Math.round(effH * (isSmall ? 0.38 : 0.28)));

    // Rescue vertically split sub-height digit strokes (e.g. thin serif break on 2/3/5/7 at low res)
    // ONLY merges two sub-height fragments; never attaches stray noise to a full-height digit.
    const mergedUsed = new Set();
    const mergedComps = [];
    for (let i = 0; i < comps.length; i++) {
      if (mergedUsed.has(comps[i].id)) continue;
      const a = comps[i];
      let merged = a;
      if (a.h < minDigitH && a.area >= 3) {
        for (let j = i + 1; j < comps.length; j++) {
          const b = comps[j];
          if (mergedUsed.has(b.id) || b.h >= minDigitH || b.area < 3) continue;
          const ovX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) + 1;
          if (ovX < 2) continue;
          const gapY = Math.max(a.minY - b.maxY, b.minY - a.maxY) - 1;
          if (gapY > 3) continue;
          const uMinX = Math.min(a.minX, b.minX);
          const uMaxX = Math.max(a.maxX, b.maxX);
          const uMinY = Math.min(a.minY, b.minY);
          const uMaxY = Math.max(a.maxY, b.maxY);
          const uW = uMaxX - uMinX + 1;
          const uH = uMaxY - uMinY + 1;
          if (uH >= minDigitH && uH <= maxDigitH && uW <= uH * 0.90) {
            mergedUsed.add(b.id);
            merged = {
              id: a.id,
              ids: [a.id, b.id],
              minX: uMinX,
              maxX: uMaxX,
              minY: uMinY,
              maxY: uMaxY,
              w: uW,
              h: uH,
              area: a.area + b.area,
            };
            break;
          }
        }
      }
      mergedUsed.add(a.id);
      mergedComps.push(merged);
    }

    const valid = mergedComps
      .filter((c) => {
        if (c.area < (isSmall ? 5 : 7)) return false;
        if (c.h < minDigitH || c.h > maxDigitH) return false;
        // Stack digits always begin in the upper half of the top strip (not down in the icon!)
        if (c.minY > Math.round(ch * 0.54)) return false;
        // Reject components clearly starting lower down & bleeding out the bottom edge into icon art
        if (c.maxY >= ch - 1 && c.minY > Math.round(ch * 0.44)) return false;
        // Reject wide horizontal icon glare bars
        if (c.w > c.h * 3.8) return false;
        return true;
      })
      .sort((a, b) => a.minX - b.minX);

    if (valid.length === 0) {
      return { hasDigits: false, cw: 0, ch: 0, labels: null, kept: [], isSmall };
    }

    // Pass 3: Anchor strictly to the leftmost top-left digit and chain consecutive digits left-to-right!
    const maxAnchorX = Math.max(12, Math.round(effW * (isSmall ? 0.26 : 0.22)));
    const anchor = valid.find((c) => c.minX <= maxAnchorX);
    if (!anchor) {
      return { hasDigits: false, cw: 0, ch: 0, labels: null, kept: [], isSmall };
    }

    const kept = [anchor];
    const refH = anchor.h;
    const refMinY = anchor.minY;
    const refMaxY = anchor.maxY;
    let chainMaxX = anchor.maxX;
    const maxGap = Math.max(3, Math.round(refH * 0.42));
    // PoE2 Fontin old-style numerals vary by at most ~1-2px at top/bottom (never >=4px like icon glints)
    const maxTopDiff = Math.max(2, Math.round(refH * 0.20));
    const maxBotDiff = Math.max(2, Math.round(refH * 0.24));

    for (const c of valid) {
      if (c.id === anchor.id) continue;
      if (c.minX < anchor.minX) continue;
      const gap = c.minX - chainMaxX;
      if (gap > maxGap) break; // First clear horizontal gap -> icon art begins!
      const topAlignOk = Math.abs(c.minY - refMinY) <= maxTopDiff;
      const botAlignOk = Math.abs(c.maxY - refMaxY) <= maxBotDiff;
      const heightOk = c.h >= refH * 0.74 && c.h <= refH * 1.24;
      if (topAlignOk && botAlignOk && heightOk) {
        kept.push(c);
        if (c.maxX > chainMaxX) chainMaxX = c.maxX;
      }
    }

    return { hasDigits: true, cw, ch, labels, kept, isSmall };
  }

  function buildTightMaskFromComponents(cw, ch, labels, components) {
    if (!components || components.length === 0 || !labels) {
      return { width: 0, height: 0, mask: null, expectedMaxDigits: 0 };
    }
    const keptIds = new Set();
    let outMinX = cw;
    let outMinY = ch;
    let outMaxX = 0;
    let outMaxY = 0;
    for (const c of components) {
      const ids = c.ids || [c.id];
      for (const id of ids) keptIds.add(id);
      if (c.minX < outMinX) outMinX = c.minX;
      if (c.minY < outMinY) outMinY = c.minY;
      if (c.maxX > outMaxX) outMaxX = c.maxX;
      if (c.maxY > outMaxY) outMaxY = c.maxY;
    }
    const outW = outMaxX - outMinX + 1;
    const outH = outMaxY - outMinY + 1;
    const outMask = new Uint8Array(outW * outH);
    for (let y = outMinY; y <= outMaxY; y++) {
      const rowOff = y * cw;
      const outOff = (y - outMinY) * outW;
      for (let x = outMinX; x <= outMaxX; x++) {
        if (keptIds.has(labels[rowOff + x])) {
          outMask[outOff + (x - outMinX)] = 1;
        }
      }
    }
    const expectedMaxDigits = Math.max(
      components.length,
      Math.min(6, Math.ceil(outW / Math.max(3, outH * 0.36)))
    );
    return { width: outW, height: outH, mask: outMask, expectedMaxDigits };
  }

  /**
   * Isolates ONLY the top-left white stack-count digits of a PoE2 slot using
   * dark-outline gating + 8-connected left-to-right digit chaining so bright icon
   * highlights (Divine/Regal/Exalted Orb speculars, Annulment forehead, Perfect
   * Jeweller's gold ring glint, Glassblower rim) NEVER leak into OCR as phantom digits.
   * Returns a tight binary glyph mask { hasDigits, width, height, mask, componentCount, expectedMaxDigits }.
   */
  function extractIsolatedStackDigits(rgba, width, height, box) {
    const ext = extractStackDigitComponents(rgba, width, height, box);
    if (!ext.hasDigits || ext.kept.length === 0) {
      return { hasDigits: false, width: 0, height: 0, mask: null, expectedMaxDigits: 0 };
    }
    const tight = buildTightMaskFromComponents(ext.cw, ext.ch, ext.labels, ext.kept);
    return {
      hasDigits: true,
      width: tight.width,
      height: tight.height,
      mask: tight.mask,
      componentCount: ext.kept.length,
      expectedMaxDigits: tight.expectedMaxDigits,
    };
  }

  /**
   * Native pure-JS PoE2 Fontin stack-count recognizer.
   * Classifies each tightly isolated top-left glyph against canonical PoE2 Fontin 0-9 templates,
   * splits touching digit pairs, and terminates chaining on the first non-digit icon highlight.
   * Eliminates Tesseract hallucinations (e.g. 2->22, 7->77, 29->20, 118->18, 40->400) while
   * running 5-10x faster with zero IPC/WASM overhead.
   */
  function recognizeStackCountFromRgba(rgba, width, height, box) {
    const ext = extractStackDigitComponents(rgba, width, height, box);
    if (!ext.hasDigits || ext.kept.length === 0) {
      return {
        hasDigits: false,
        quantity: 1,
        digits: '',
        confidence: 0,
        minDigitScore: 0,
        needsOcrFallback: false,
        width: 0,
        height: 0,
        mask: null,
        expectedMaxDigits: 0,
      };
    }

    const { cw, ch, labels, kept, isSmall } = ext;
    const minAcceptScore = isSmall ? 0.54 : 0.56;
    const recognisedDigits = [];
    const digitScores = [];
    const acceptedComps = [];

    for (let ci = 0; ci < kept.length; ci++) {
      const c = kept[ci];
      const idSet = new Set(c.ids || [c.id]);
      const single = classifyDigitSubBox(labels, cw, ch, idSet, c.minX, c.maxX, c.minY, c.maxY);

      let resolved = null;
      // Wide component could be 2 touching digits (or an anchor digit fused with icon highlight)
      if (c.w >= 7 && c.w / Math.max(1, c.h) >= 0.88) {
        const sxMin = c.minX + Math.max(2, Math.floor(c.w * 0.20));
        const sxMax = c.minX + Math.min(c.w - 3, Math.ceil(c.w * 0.80));
        let bestPair = null;
        let bestLeftOnly = null;

        for (let sx = sxMin; sx <= sxMax; sx++) {
          const left = classifyDigitSubBox(labels, cw, ch, idSet, c.minX, sx, c.minY, c.maxY);
          if (left.digit !== null && (!bestLeftOnly || left.score > bestLeftOnly.score)) {
            bestLeftOnly = left;
          }
          if (left.digit === null || left.score < minAcceptScore) continue;
          const right = classifyDigitSubBox(labels, cw, ch, idSet, sx + 1, c.maxX, c.minY, c.maxY);
          if (right.digit === null || right.score < minAcceptScore) continue;
          const avgScore = (left.score + right.score) * 0.5;
          if (!bestPair || avgScore > bestPair.avgScore) {
            bestPair = { left, right, avgScore };
          }
        }

        if (bestPair && bestPair.avgScore > single.score + 0.04) {
          resolved = {
            digits: [bestPair.left.digit, bestPair.right.digit],
            scores: [bestPair.left.score, bestPair.right.score],
            stopAfter: false,
          };
        } else if (
          ci === 0 &&
          single.score < minAcceptScore &&
          bestLeftOnly &&
          bestLeftOnly.score >= 0.72
        ) {
          // Anchor digit touching bright icon art on its right side -> rescue anchor digit and stop!
          resolved = {
            digits: [bestLeftOnly.digit],
            scores: [bestLeftOnly.score],
            stopAfter: true,
          };
        }
      }

      if (!resolved) {
        if (single.digit !== null && single.score >= minAcceptScore) {
          resolved = {
            digits: [single.digit],
            scores: [single.score],
            stopAfter: false,
          };
        } else {
          // Non-digit icon art encountered -> stop chaining immediately!
          break;
        }
      }

      for (let k = 0; k < resolved.digits.length; k++) {
        recognisedDigits.push(resolved.digits[k]);
        digitScores.push(resolved.scores[k]);
      }
      acceptedComps.push(c);
      if (resolved.stopAfter) break;
    }

    if (recognisedDigits.length === 0) {
      // Anchor component itself did not resemble any PoE2 Fontin digit (e.g. Quad Tab icon edge highlight)
      return {
        hasDigits: false,
        quantity: 1,
        digits: '',
        confidence: 0,
        minDigitScore: 0,
        needsOcrFallback: false,
        width: 0,
        height: 0,
        mask: null,
        expectedMaxDigits: 0,
      };
    }

    const digitStr = recognisedDigits.join('');
    const parsedQty = parseInt(digitStr, 10);
    const minDigitScore = Math.min(...digitScores);
    const avgScore = digitScores.reduce((s, v) => s + v, 0) / digitScores.length;
    const validQty = Number.isInteger(parsedQty) && parsedQty >= 1 && parsedQty <= 999999;

    // Require OCR fallback only on genuinely ambiguous / low-confidence reads (never on clean >=0.62 matches)
    const needsOcrFallback = !validQty || minDigitScore < 0.62;
    const tight = needsOcrFallback
      ? buildTightMaskFromComponents(cw, ch, labels, acceptedComps)
      : { width: 0, height: 0, mask: null, expectedMaxDigits: recognisedDigits.length };

    return {
      hasDigits: true,
      quantity: validQty ? parsedQty : 1,
      digits: digitStr,
      confidence: Number(avgScore.toFixed(4)),
      minDigitScore: Number(minDigitScore.toFixed(4)),
      needsOcrFallback,
      width: tight.width,
      height: tight.height,
      mask: tight.mask,
      expectedMaxDigits: tight.expectedMaxDigits || recognisedDigits.length,
    };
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
   * PoE2 item categories that NEVER stack in a stash grid slot (never carry top-left stack digits >= 2).
   * Disqualifying these whenever a slot visibly has stack digits >= 2 structurally prevents
   * non-stackable Gems/Jewels/Flasks/Charms/Tablets (such as Lineage Support Gems like
   * "Xibaqua's Rending" or "Doedre's Undoing") from ever matching stacked shards or currency.
   */
  const NON_STACKABLE_CATEGORIES = new Set([
    'LineageSupportGems',
    'UncutGems',
    'UniqueFlasks',
    'UniqueCharms',
    'UniqueJewels',
    'UniqueTablets',
    'PrecursorTablets',
    'UniqueSanctumRelics',
    'UniqueAccessories',
    'UniqueArmours',
    'UniqueWeapons',
  ]);

  function isCategoryCompatibleWithStackCount(category, quantity, hasDigits) {
    if (!category || !hasDigits || !(Number(quantity) >= 2)) return true;
    return !NON_STACKABLE_CATEGORIES.has(String(category));
  }

  /**
   * Computes a brightness-invariant foreground color signature from RGBA bytes at `offsets`
   * (with optional pixel byte shift `shiftBytes`):
   * - `meanRgb`: [r, g, b]
   * - `chromaNorm`: [r/lum, g/lum, b/lum] (invariant to HDR brightness/gamma scaling)
   * - `chromaVec`: [r-g, g-b, r-b] and `sat`: ||chromaVec||
   */
  function computeForegroundColorSignature(rgba, offsets, shiftBytes = 0) {
    if (!rgba || !offsets || offsets.length === 0) {
      return {
        meanRgb: [0, 0, 0],
        chromaNorm: [1, 1, 1],
        chromaVec: [0, 0, 0],
        sat: 0,
      };
    }
    const len = rgba.length;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let cnt = 0;
    for (let i = 0; i < offsets.length; i++) {
      const k = offsets[i] + shiftBytes;
      if (k < 0 || k + 2 >= len) continue;
      rSum += rgba[k];
      gSum += rgba[k + 1];
      bSum += rgba[k + 2];
      cnt++;
    }
    const n = Math.max(1, cnt);
    const r = rSum / n;
    const g = gSum / n;
    const b = bSum / n;
    const lum = Math.max(12, (r + g + b) / 3);
    const c1 = r - g;
    const c2 = g - b;
    const c3 = r - b;
    const sat = Math.sqrt(c1 * c1 + c2 * c2 + c3 * c3);
    return {
      meanRgb: [r, g, b],
      chromaNorm: [r / lum, g / lum, b / lum],
      chromaVec: [c1, c2, c3],
      sat,
    };
  }

  /**
   * Evaluates chromaticity distance & hue agreement between a slot's foreground color signature
   * and a template's precomputed foreground color signature.
   * Brightness-invariant (handles Windows HDR dimming/brightening) while strictly rejecting
   * wrong-colored false matches (e.g., red league shard vs blue/grey/gold icons).
   */
  function evaluateColorCompatibility(slotColor, tplColor, opts = {}) {
    if (!slotColor || !tplColor || !slotColor.chromaNorm || !tplColor.chromaNorm) {
      return { compatible: true, chromaDist: 0, hueCos: 1 };
    }
    const sc = slotColor.chromaNorm;
    const tc = tplColor.chromaNorm;
    const dr = sc[0] - tc[0];
    const dg = sc[1] - tc[1];
    const db = sc[2] - tc[2];
    const chromaDist = Math.sqrt(dr * dr + dg * dg + db * db);

    let hueCos = 1;
    const sSat = Number(slotColor.sat) || 0;
    const tSat = Number(tplColor.sat) || 0;
    if (sSat >= 18 && tSat >= 18 && slotColor.chromaVec && tplColor.chromaVec) {
      const sv = slotColor.chromaVec;
      const tv = tplColor.chromaVec;
      hueCos = (sv[0] * tv[0] + sv[1] * tv[1] + sv[2] * tv[2]) / (sSat * tSat);
    }

    const isRitual = opts.mode === 'ritual';
    const isTintedRitualSlot = isRitual && (opts.slotTint === 'crimson' || opts.slotTint === 'amber');
    const isRelaxedColorPass =
      opts.detectionPass === '2A-relaxed-tint' ||
      opts.detectionPass === '2B-bright-fallback' ||
      opts.detectionPass === 'ritual-relaxed-tint';
    const isStrongStructural =
      (Number(opts.rawScore) || 0) >= 0.76 && (Number(opts.gradScore) || 0) >= 0.54;
    const maxChromaDist = isTintedRitualSlot
      ? 0.39
      : isRelaxedColorPass
        ? 0.25
        : isRitual
          ? 0.22
          : isStrongStructural
            ? 0.195
            : opts.matchesConsensusTab
              ? 0.172
              : 0.165;
    const minHueCos = isTintedRitualSlot
      ? 0.28
      : isRelaxedColorPass
        ? 0.65
        : isRitual
          ? 0.72
          : opts.matchesConsensusTab
            ? 0.82
            : 0.85;
    const requireHueCheck = sSat >= 24 && tSat >= 24;
    // Under PoE2's red unaffordable Ritual tint, blue/cyan/silver icons can hue-flip completely
    // toward red (chromaDist ~0.7..1.0); trust structural + 2D edge-gradient agreement ONLY when contours match strongly.
    const tintedStructuralBypass =
      isTintedRitualSlot &&
      chromaDist <= 1.12 &&
      (Number(opts.rawScore) || 0) >= 0.55 &&
      (Number(opts.gradScore) || 0) >= 0.33;

    const compatible =
      tintedStructuralBypass ||
      (chromaDist <= maxChromaDist && (!requireHueCheck || hueCos >= minHueCos));
    return {
      compatible,
      chromaDist: Number(chromaDist.toFixed(4)),
      hueCos: Number(hueCos.toFixed(4)),
    };
  }

  /**
   * Builds a unit-normalized 2D spatial luminance-gradient vector [gx, gy, ...] over `maskCoords`
   * (with optional pixel shift `dx, dy`). Captures fine internal artwork contours/edges that
   * separate true PoE2 icons from similarly-colored radial glows/blobs (e.g., Origin Spark).
   * Color-temperature and brightness invariant.
   */
  function buildNormalizedGradientVector(rgba, width, height, maskCoords, dx = 0, dy = 0) {
    const n = maskCoords ? maskCoords.length : 0;
    const vec = new Float32Array(n * 2);
    if (!rgba || n === 0 || width < 3 || height < 3) return vec;
    let normSq = 0;
    for (let i = 0; i < n; i++) {
      const x = maskCoords[i][0] + dx;
      const y = maskCoords[i][1] + dy;
      if (x <= 0 || x >= width - 1 || y <= 0 || y >= height - 1) continue;
      const kl = (y * width + (x - 1)) * 4;
      const kr = (y * width + (x + 1)) * 4;
      const ku = ((y - 1) * width + x) * 4;
      const kd = ((y + 1) * width + x) * 4;
      const ll = rgba[kl] * 0.299 + rgba[kl + 1] * 0.587 + rgba[kl + 2] * 0.114;
      const lr = rgba[kr] * 0.299 + rgba[kr + 1] * 0.587 + rgba[kr + 2] * 0.114;
      const lu = rgba[ku] * 0.299 + rgba[ku + 1] * 0.587 + rgba[ku + 2] * 0.114;
      const ld = rgba[kd] * 0.299 + rgba[kd + 1] * 0.587 + rgba[kd + 2] * 0.114;
      const gx = lr - ll;
      const gy = ld - lu;
      vec[i * 2] = gx;
      vec[i * 2 + 1] = gy;
      normSq += gx * gx + gy * gy;
    }
    const inv = normSq > 1e-6 ? 1 / Math.sqrt(normSq) : 0;
    for (let i = 0; i < vec.length; i++) {
      vec[i] *= inv;
    }
    return vec;
  }

  /**
   * Detects PoE2's unmistakable burnt-orange Unique corner filigree brackets in the 4 outer
   * corners of an occupied item slot. Measured on real PoE2 screenshots:
   * - 7/7 real Unique items (1x1 Rings, 2x2 Boots/Gloves, 2x3 Body Armour): 24.5%-26.0% orange across 4/4 corners
   * - 2/2 Ritual Omens + 124/124 Currency/Essence/Augment Stash slots: 0.0%-4.9% (0/126 false hits)
   */
  function detectUniqueCornerFiligreeFromRgba(rgba, width, height, box) {
    if (!rgba || !box || width < 4 || height < 4 || box.w < 18 || box.h < 18) {
      return { isUniqueFiligree: false, orangeRatio: 0, hitCorners: 0 };
    }
    const cs = Math.max(5, Math.min(10, Math.round(Math.min(box.w, box.h) * 0.14)));
    const corners = [
      [box.x, box.y],
      [box.x + box.w - cs, box.y],
      [box.x, box.y + box.h - cs],
      [box.x + box.w - cs, box.y + box.h - cs],
    ];
    let totalOrange = 0;
    let totalPixels = 0;
    let hitCorners = 0;
    for (let c = 0; c < corners.length; c++) {
      const cx = corners[c][0];
      const cy = corners[c][1];
      let cOrange = 0;
      let cPixels = 0;
      const yEnd = Math.min(height, cy + cs);
      const xEnd = Math.min(width, cx + cs);
      for (let y = Math.max(0, cy); y < yEnd; y++) {
        const rowOff = y * width;
        for (let x = Math.max(0, cx); x < xEnd; x++) {
          const k = (rowOff + x) * 4;
          const r = rgba[k];
          const g = rgba[k + 1];
          const b = rgba[k + 2];
          cPixels++;
          if (r >= 95 && g >= 35 && g <= 135 && b <= 65 && r >= g * 1.35 && r - b >= 65) {
            cOrange++;
          }
        }
      }
      totalOrange += cOrange;
      totalPixels += cPixels;
      if (cPixels > 0 && cOrange / cPixels >= 0.08) {
        hitCorners++;
      }
    }
    const orangeRatio = totalPixels > 0 ? totalOrange / totalPixels : 0;
    const isUniqueFiligree = hitCorners >= 3 || (hitCorners >= 2 && orangeRatio >= 0.14);
    return {
      isUniqueFiligree,
      orangeRatio: Number(orangeRatio.toFixed(4)),
      hitCorners,
    };
  }

  /**
   * Multi-layer confidence gate deciding whether a top template candidate is a genuine PoE2 item
   * or an unlisted/unknown/wrong item.
   *
   * Key invariants (sustainable false-positive elimination):
   * 1. Rejects color/chromaticity mismatches (eliminates red shards -> blue/purple gems, etc.).
   * 2. Rejects poor 2D spatial edge-gradient correlation (eliminates glowing radial blobs -> Origin Spark).
   * 3. Requires independent minimums on BOTH `fgScore` AND `fullScore`.
   * 4. Uses TRUE visual `rawMargin` (never consensus-inflated margin) so a Special Tab bonus
   *    can only break close ties among real candidates and NEVER rescue low-score noise.
   * 5. Applies stricter thresholds when a candidate does NOT match a verified Special Tab consensus
   *    (e.g. generic bottom 2x7 Currency slots, Normal/Dump/Sale/Unique/Ring/Quad tabs).
   * 6. Uses PoE2 Unique burnt-orange corner filigree & strict Chase-Belt verification to eliminate
   *    Rare/Magic gear false-matching Uniques or triggering false Headhunter/Mageblood banners.
   */
  function evaluateTemplateMatchConfidence(params) {
    const fgScore = Number(params?.fgScore) || 0;
    const fullScore = Number(params?.fullScore) || 0;
    const gradScore = Number(params?.gradScore) || 0;
    const rawScore = Number(params?.rawScore) || 0;
    const rawMargin = Number.isFinite(params?.rawMargin) ? params.rawMargin : 1;
    const chromaDist = Number.isFinite(params?.chromaDist) ? params.chromaDist : 0;
    const colorCompatible = params?.colorCompatible !== false;
    const isSmallQuad = Boolean(params?.isSmallQuad);
    const isTall = Boolean(params?.isTall);
    const matchesConsensusTab = Boolean(params?.matchesConsensusTab);
    const sameTabRunnerUp = Boolean(params?.sameTabRunnerUp);
    const sameCategoryRunnerUp = Boolean(params?.sameCategoryRunnerUp);
    const detectionPass = params?.detectionPass || '1-indigo';
    const isRitual = params?.mode === 'ritual';
    const isTintedRitualSlot = isRitual && (params?.slotTint === 'crimson' || params?.slotTint === 'amber');
    const isRitualOmen = Boolean(params?.isRitualOmen);
    const isMultiCellUnique = Boolean(params?.isMultiCellUnique);
    const isRitualUnique = Boolean(params?.isRitualUnique || isMultiCellUnique);
    const isUniqueCategory = Boolean(params?.isUniqueCategory);
    const isChaseItem = Boolean(params?.isChaseItem);
    const hasUniqueFiligree =
      typeof params?.hasUniqueFiligree === 'boolean' ? params.hasUniqueFiligree : null;
    const hasDigits = typeof params?.hasDigits === 'boolean' ? params.hasDigits : null;
    const isRelaxedPass =
      detectionPass === '2A-relaxed-tint' ||
      detectionPass === '2B-bright-fallback' ||
      detectionPass === 'ritual-relaxed-tint';

    if (!colorCompatible) {
      return { accepted: false, reason: 'color-mismatch' };
    }

    // Mythic Chase-Belt anti-false-alarm guard: never flash HEADHUNTER / MAGEBLOOD on a random Rare belt
    if (isChaseItem) {
      if (fgScore < 0.60 || fullScore < 0.56 || gradScore < 0.42 || rawScore < 0.64 || rawMargin < 0.08) {
        return { accepted: false, reason: 'low-chase-item-confidence' };
      }
      if (hasUniqueFiligree === false && !isTintedRitualSlot && !isRelaxedPass) {
        const ultraChaseOk =
          rawScore >= 0.80 &&
          fgScore >= 0.78 &&
          fullScore >= 0.76 &&
          gradScore >= 0.58 &&
          rawMargin >= 0.14 &&
          chromaDist <= 0.10;
        if (!ultraChaseOk) {
          return { accepted: false, reason: 'chase-item-missing-filigree' };
        }
      }
    }

    // Non-filigree Unique false-positive guard: Rare/Magic/Normal gear on normal indigo slots
    // lacks PoE2's burnt-orange Unique corner filigree and must meet an ultra-strict visual bar.
    if (isUniqueCategory && hasUniqueFiligree === false && !isTintedRitualSlot && !isRelaxedPass) {
      const ultraUniqueOk =
        rawScore >= 0.78 &&
        fgScore >= 0.76 &&
        fullScore >= 0.74 &&
        gradScore >= 0.56 &&
        rawMargin >= 0.14 &&
        chromaDist <= 0.10;
      if (!ultraUniqueOk) {
        return { accepted: false, reason: 'unique-missing-filigree' };
      }
    }

    if (isRitual) {
      const tintSlack = isTintedRitualSlot ? 0.032 : 0;
      if (isRitualUnique) {
        if (fgScore < 0.43 - tintSlack || fullScore < 0.42 - tintSlack || gradScore < 0.26) {
          return { accepted: false, reason: 'low-ritual-unique-component' };
        }
        const ok =
          rawScore >= 0.54 - tintSlack ||
          (rawScore >= 0.48 - tintSlack && (rawMargin >= 0.035 || sameCategoryRunnerUp) && gradScore >= 0.30);
        return { accepted: ok, reason: ok ? 'ok-ritual-unique' : 'low-ritual-unique-score' };
      }
      if (isRitualOmen) {
        if (fgScore < 0.44 - tintSlack || fullScore < 0.43 - tintSlack || gradScore < 0.27) {
          return { accepted: false, reason: 'low-ritual-omen-component' };
        }
        const ok =
          rawScore >= 0.55 - tintSlack ||
          (rawScore >= 0.49 - tintSlack && (rawMargin >= 0.035 || sameCategoryRunnerUp) && gradScore >= 0.31);
        return { accepted: ok, reason: ok ? 'ok-ritual-omen' : 'low-ritual-omen-score' };
      }
      // Unstacked non-Unique, non-Omen 1x1 Ritual slots (e.g. random Rare Rings/Amulets/Jewels):
      // require higher visual & gradient certainty so unlisted Rares do not false-match Currency/Runes.
      if (hasDigits === false && !isTintedRitualSlot) {
        const okUnstacked =
          fgScore >= 0.54 &&
          fullScore >= 0.52 &&
          gradScore >= 0.40 &&
          rawScore >= 0.64 &&
          rawMargin >= 0.07 &&
          chromaDist <= 0.14;
        return { accepted: okUnstacked, reason: okUnstacked ? 'ok-ritual-unstacked' : 'low-ritual-unstacked-score' };
      }
      if (fgScore < 0.46 - tintSlack || fullScore < 0.45 - tintSlack || gradScore < 0.30) {
        return { accepted: false, reason: 'low-ritual-component' };
      }
      const ok =
        rawScore >= 0.57 - tintSlack ||
        (rawScore >= 0.52 - tintSlack && (rawMargin >= 0.04 || sameCategoryRunnerUp) && gradScore >= 0.32);
      return { accepted: ok, reason: ok ? 'ok-ritual-item' : 'low-ritual-score' };
    }

    if (isTall) {
      const ok =
        fgScore >= 0.50 &&
        fullScore >= 0.50 &&
        gradScore >= 0.30 &&
        (rawScore >= 0.65 || (rawScore >= 0.58 && rawMargin >= 0.065));
      return { accepted: ok, reason: ok ? 'ok-tall' : 'low-tall-confidence' };
    }

    if (detectionPass === '2B-bright-fallback') {
      const ok =
        fgScore >= 0.58 &&
        fullScore >= 0.58 &&
        gradScore >= 0.42 &&
        (rawScore >= 0.70 || (rawScore >= 0.64 && rawMargin >= 0.085));
      return { accepted: ok, reason: ok ? 'ok-fallback' : 'low-fallback-confidence' };
    }

    if (isSmallQuad) {
      const ok =
        fgScore >= 0.54 &&
        fullScore >= 0.52 &&
        gradScore >= 0.28 &&
        (rawScore >= 0.66 || (rawScore >= 0.59 && rawMargin >= 0.065 && gradScore >= 0.36));
      return { accepted: ok, reason: ok ? 'ok-quad' : 'low-quad-confidence' };
    }

    if (matchesConsensusTab) {
      // Verified Special Tab item (e.g. Currency orb in Currency Tab, Omen in Ritual Tab,
      // Catalyst in Breach Tab, Essence in Essence Tab). Still demands color + edge-gradient agreement!
      if (fgScore < 0.44 || fullScore < 0.46 || gradScore < 0.28) {
        return { accepted: false, reason: 'low-consensus-component' };
      }
      const ok =
        rawScore >= 0.60 ||
        (rawScore >= 0.515 && (rawMargin >= 0.015 || sameTabRunnerUp) && gradScore >= 0.34) ||
        (rawScore >= 0.47 && rawMargin >= 0.10 && gradScore >= 0.38);
      return { accepted: ok, reason: ok ? 'ok-consensus' : 'low-consensus-score' };
    }

    // Foreign-tab or unconstrained slot (Currency bottom 2x7 slots, Normal 12x12, Sale/Dump/Ring/Unique tabs):
    // Strict multi-signal verification prevents unlisted items from ever false-matching poe.ninja items!
    if (fgScore < 0.55 || fullScore < 0.54 || gradScore < 0.39) {
      return { accepted: false, reason: 'low-unconstrained-component' };
    }
    const ok =
      (rawScore >= 0.68 && gradScore >= 0.40) ||
      (rawScore >= 0.62 && rawMargin >= 0.08 && gradScore >= 0.42) ||
      (rawScore >= 0.60 && rawMargin >= 0.14 && gradScore >= 0.40 && chromaDist <= 0.11);
    return { accepted: ok, reason: ok ? 'ok-unconstrained' : 'low-unconstrained-score' };
  }

  /**
   * Classifies high-priority PoE2 jackpot items that deserve unmistakable visual framing
   * in both Ritual and Stash overlays:
   * - Headhunter & Mageblood -> 'chase-belt' (mythic gold/crimson full-slot callout + top banner)
   * - Ritual Omens worth >= 1.0 Divine -> 'expensive-omen' (royal violet/gold full-slot callout + top banner)
   */
  function classifySpecialItemHighlight(item, divineRate = 1) {
    if (!item || typeof item !== 'object') return null;
    const rawName = String(item.name || '').trim();
    const normName = rawName.toLowerCase();
    if (normName === 'headhunter') {
      return {
        kind: 'chase-belt',
        tier: 'mythic',
        badgeText: '★ HEADHUNTER',
        shortLabel: 'HEADHUNTER',
        priority: 100,
      };
    }
    if (normName === 'mageblood') {
      return {
        kind: 'chase-belt',
        tier: 'mythic',
        badgeText: '★ MAGEBLOOD',
        shortLabel: 'MAGEBLOOD',
        priority: 100,
      };
    }

    const cat = String(item.category || '').toLowerCase();
    const isOmen =
      cat === 'ritual' ||
      cat === 'omens' ||
      normName.startsWith('omen of ');
    if (isOmen) {
      const rate = Math.max(1, Number(divineRate) || 1);
      const divVal =
        Number.isFinite(item.totalDivineValue) && item.totalDivineValue > 0
          ? item.totalDivineValue
          : Number.isFinite(item.unitDivineValue) && item.unitDivineValue > 0
            ? item.unitDivineValue * Math.max(1, Number(item.quantity) || 1)
            : (Number(item.totalChaosValue) || Number(item.unitChaosValue) || 0) / rate;
      if (divVal >= 1.0 - 1e-6) {
        return {
          kind: 'expensive-omen',
          tier: 'omen-div',
          badgeText: '★ OMEN',
          shortLabel: 'OMEN',
          priority: 80,
        };
      }
    }
    return null;
  }

  /**
   * Pure Ritual watcher delta evaluator separating:
   * - 'close-now': Ritual window closed (either non-Ritual frame OR 3+ ticks of continuous map motion)
   * - 'reroll-or-change': Player clicked Reroll Favours (even if ornate outer borders stayed static!)
   *   or bought/deferred items -> instant hide + immediate rescan
   * - 'steady': Ritual window unchanged (recover from transient hover tooltip if needed)
   */
  function evaluateRitualWatchDelta({
    openCheck = null,
    cmpPost = null,
    cmpPre = null,
    slotCheck = null,
    committedItemCount = 0,
    unstableChangeTicks = 0,
  } = {}) {
    if (!openCheck || !openCheck.isRitualStillOpen) {
      return { action: 'close-now', reason: 'not-ritual-panel' };
    }
    if (unstableChangeTicks >= 3) {
      return { action: 'close-now', reason: 'continuous-motion-closed' };
    }

    const tabChanged = Boolean(cmpPost?.isTabSwitch && cmpPre?.isTabSwitch);
    const isLocalizedTooltip = Boolean(
      !tabChanged &&
        (cmpPost?.changedQuadrants || 0) <= 2 &&
        (slotCheck?.isLocalizedCluster || cmpPost?.isTooltipLikely)
    );
    if (isLocalizedTooltip) {
      return { action: 'hover-tooltip', reason: 'localized-ritual-tooltip' };
    }

    const interiorReroll = Boolean(
      ((cmpPost?.changedCells || 0) >= 16 &&
        (cmpPost?.changedQuadrants || 0) >= 2 &&
        (cmpPre?.changedCells || 0) >= 16) ||
        ((cmpPost?.meanDiff || 0) >= 10.5 && (cmpPre?.meanDiff || 0) >= 10.5)
    );
    const slotChanged = Boolean(
      slotCheck?.slotsChanged &&
        (committedItemCount > 2 || (cmpPost?.changedCells || 0) >= 6)
    );
    const partialSlotSwap = Boolean(
      committedItemCount >= 3 &&
        (slotCheck?.ratio || 0) >= 0.45 &&
        (cmpPost?.changedCells || 0) >= 12
    );

    if (tabChanged || interiorReroll || slotChanged || partialSlotSwap) {
      return {
        action: 'reroll-or-change',
        reason: tabChanged
          ? 'panel-change'
          : interiorReroll
            ? 'interior-reroll'
            : 'slots-changed',
      };
    }

    return { action: 'steady', reason: 'unchanged' };
  }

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
    let large2x2Count = 0;

    for (const item of matchedItems) {
      if (item.shape === 'tall') tallCount++;
      if (item.isLarge2x2) large2x2Count++;
      const tid = item.tabId || 'stash';
      // Weight high-confidence matches slightly higher so a single stray item in bottom Currency/Normal slots doesn't flip the tab
      const w = (item.confidence || 0.7) >= 0.72 ? 1.25 : 1;
      tabVotes.set(tid, (tabVotes.get(tid) || 0) + w);
      const sk = `${tid}::${item.subTab || 'Standard'}`;
      subVotes.set(sk, (subVotes.get(sk) || 0) + w);
    }

    if (tallCount >= Math.max(1, Math.ceil(matchedItems.length * 0.4))) {
      return { tabId: 'flask', subTabKey: 'Unique Flasks' };
    }

    const sortedTabs = Array.from(tabVotes.entries()).sort((a, b) => b[1] - a[1]);
    if (sortedTabs.length === 0) {
      return { tabId: activeTabId || 'currency', subTabKey: 'Standard' };
    }

    const totalWeight = sortedTabs.reduce((s, [, w]) => s + w, 0);
    const [topTab, topWeight] = sortedTabs[0];
    const dominantRatio = topWeight / Math.max(1, totalWeight);

    // Fragments Tab often holds Breach Splinters + Simulacrum + Delirium Splinters + Boss Fragments together
    // If a large 2x2 Fragment/Keystone slot is present alongside Fragments/Breach/Delirium splinters -> Fragments Tab
    if (large2x2Count > 0 && (tabVotes.has('fragments') || tabVotes.has('breach') || tabVotes.has('delirium'))) {
      return { tabId: 'fragments', subTabKey: 'Fragments' };
    }

    // Normal 12x12 Stash Tab: tight grid with mixed item categories (NOT Essence Tab where 80%+ are Essences!)
    if (
      detectionMeta?.isGridStash &&
      dominantRatio < 0.62 &&
      (sortedTabs.length >= 3 || activeTabId === 'stash')
    ) {
      return {
        tabId: 'stash',
        subTabKey: 'Normal 12×12',
      };
    }

    let bestSub = 'Standard';
    let bestSubWeight = 0;
    for (const [k, w] of subVotes.entries()) {
      if (k.startsWith(`${topTab}::`) && w > bestSubWeight) {
        bestSubWeight = w;
        bestSub = k.slice(topTab.length + 2);
      }
    }

    return { tabId: topTab, subTabKey: bestSub };
  }

  return {
    isPoe2OccupiedSlotBg,
    isLinearDarkenedIndigoBg,
    isRitualAffordableSlotBg,
    isRitualCrimsonSlotBg,
    isRitualLinearDarkCrimsonBg,
    isRitualDeferredSlotBg,
    applyLinearToSrgbLut,
    hasFlatSlotPerimeter,
    hasOccupiedSlotPerimeter,
    subdivideGridBlock,
    hasInternalGridDivider,
    hasBrightArtInRgba,
    mergeSplitSlotFragments,
    alignSlotRowBaselines,
    detectOccupiedSlotsFromRgba,
    detectRitualGridSlotsFromRgba,
    isLikelyRitualGridFromRgba,
    detectRitualSlotsFromRgba,
    detectStashOpenFromThumbnail,
    evaluateOverlayRecoveryState,
    evaluateStashWatchDelta,
    shouldAcceptPostOverlayBaseline,
    evaluateRitualWatchDelta,
    computeRoiSignatureRgb,
    compareRoiSignatures,
    haveOverlaidSlotsChanged,
    detectEmptyGridStashFromRgba,
    detectEmptySpecialTabSlotsFromRgba,
    measureStashUiGeometry,
    verifyStashPanelFromRgba,
    verifyRitualPanelFromRgba,
    detectBottomRightRomanStrokes,
    extractIsolatedStackDigits,
    recognizeStackCountFromRgba,
    resolveTieredItemEntry,
    buildNormalizedRgbVector,
    buildNormalizedGradientVector,
    dotProduct,
    NON_STACKABLE_CATEGORIES,
    isCategoryCompatibleWithStackCount,
    computeForegroundColorSignature,
    evaluateColorCompatibility,
    detectUniqueCornerFiligreeFromRgba,
    evaluateTemplateMatchConfidence,
    classifySpecialItemHighlight,
    classifyDetectedTab,
  };
});
