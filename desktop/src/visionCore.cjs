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
      b >= r + 14 &&
      b >= g + 12 &&
      b >= r * 1.75 &&
      b >= g * 1.45 &&
      r <= 30 &&
      g <= 36 &&
      b >= 24 &&
      b <= 104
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
   * Verifies that a detected indigo component actually outlines a real PoE2 occupied slot
   * (solid indigo-navy interior along its outer perimeter / corners) rather than a thin
   * glowing blue ghost silhouette inside an empty black slot or decorative border runes.
   */
  function hasOccupiedSlotPerimeter(mask, width, height, box) {
    if (box.w < 14 || box.h < 14) return false;
    const x0 = Math.max(0, box.x + 1);
    const x1 = Math.min(width - 1, box.x + box.w - 2);
    const y0 = Math.max(0, box.y + 1);
    const y1 = Math.min(height - 1, box.y + box.h - 2);
    if (x1 <= x0 + 4 || y1 <= y0 + 4) return false;

    let perimTotal = 0;
    let perimIndigo = 0;
    for (let x = x0; x <= x1; x++) {
      perimTotal += 2;
      if (mask[y0 * width + x] || mask[Math.min(height - 1, y0 + 1) * width + x]) perimIndigo++;
      if (mask[y1 * width + x] || mask[Math.max(0, y1 - 1) * width + x]) perimIndigo++;
    }
    for (let y = y0 + 1; y < y1; y++) {
      perimTotal += 2;
      const row = y * width;
      if (mask[row + x0] || mask[row + Math.min(width - 1, x0 + 1)]) perimIndigo++;
      if (mask[row + x1] || mask[row + Math.max(0, x1 - 1)]) perimIndigo++;
    }
    const perimRatio = perimIndigo / Math.max(1, perimTotal);
    if (perimRatio < 0.24) return false;

    // Check 4 corner 5x5 patches: real occupied slots have indigo fill in at least 2 corners
    // (top-left digits or bottom-right Roman II/III can cover at most 1-2 corners)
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
    return solidCorners >= 2;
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
   * Detects all occupied PoE2 stash slots (square 1x1, large 2x2 Fragments/Breach,
   * quad 24x24 small 1x1, and tall 1x2 Flasks) across ALL Special, Normal, and Quad tabs.
   */
  function detectOccupiedSlotsFromRgba(rgba, width, height) {
    const totalPx = width * height;
    if (totalPx < 1024) return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx: 0 };

    const mask = new Uint8Array(totalPx);
    for (let i = 0; i < totalPx; i++) {
      const k = i * 4;
      if (isPoe2OccupiedSlotBg(rgba[k], rgba[k + 1], rgba[k + 2])) {
        mask[i] = 1;
      }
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

    const isQuadTab = rawBoxes.length > 0 && unitSlotPx > 0 && unitSlotPx <= width / 16.5;
    const minArea = Math.round(minSlotPx * minSlotPx * 0.18);

    const candidates = [];
    for (const box of rawBoxes) {
      if (box.w < minSlotPx || box.h < minSlotPx || box.area < minArea) continue;
      if (!hasOccupiedSlotPerimeter(mask, width, height, box)) continue;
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
            isSmallQuad: isQuadTab || box.w < 38,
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
            isSmallQuad: isQuadTab || box.w < 38,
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
        if (hasOccupiedSlotPerimeter(mask, width, height, sub) && hasBrightArtInRgba(rgba, width, height, sub)) {
          candidates.push({
            ...sub,
            isSmallQuad: isQuadTab || sub.w < 38,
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
   * Ultra-fast 1 Hz check on a tiny screen thumbnail (e.g. 320x180) to determine whether
   * a PoE2 Stash Tab panel (Special, Normal 12x12, or Quad 24x24, full or empty) is currently open
   * inside the configured ROI. Also resilient to screen-dimming overlays (e.g. Windows Snipping Tool).
   * Supports both 'rgba' (Canvas/PNG) and 'bgra' (Electron nativeImage.toBitmap()).
   */
  function detectStashOpenFromThumbnail(buffer, width, height, roiNorm, channelOrder = 'rgba') {
    if (!buffer || width < 32 || height < 32) {
      return { isOpen: false, darkRatio: 0, veryBrightRatio: 1, occupiedRatio: 0, darkInteriorRatio: 0 };
    }
    const rx = Math.max(0, Math.min(width - 4, Math.floor((roiNorm?.x ?? 0) * width)));
    const ry = Math.max(0, Math.min(height - 4, Math.floor((roiNorm?.y ?? 0) * height)));
    const rw = Math.max(4, Math.min(width - rx, Math.ceil((roiNorm?.w ?? 1) * width)));
    const rh = Math.max(4, Math.min(height - ry, Math.ceil((roiNorm?.h ?? 1) * height)));

    const isBgra = channelOrder === 'bgra';
    let total = 0;
    let darkPx = 0;
    let veryBrightPx = 0;
    let occupiedBgPx = 0;
    let darkSlotInteriorPx = 0;
    let midStonePx = 0;
    let subtleEdgePx = 0;
    let nonZeroPx = 0;
    let borderTotal = 0;
    let borderDark = 0;

    const borderX = Math.max(1, Math.floor(rw * 0.1));
    const borderY = Math.max(1, Math.floor(rh * 0.1));

    for (let y = ry; y < ry + rh; y++) {
      const isBorderY = y - ry < borderY || ry + rh - 1 - y < borderY;
      let prevLum = -1;
      for (let x = rx; x < rx + rw; x++) {
        const k = (y * width + x) * 4;
        const r = isBgra ? buffer[k + 2] : buffer[k];
        const g = buffer[k + 1];
        const b = isBgra ? buffer[k] : buffer[k + 2];
        const lum = (r * 77 + g * 150 + b * 29) >> 8;

        total++;
        if (lum >= 5) nonZeroPx++;
        if (lum <= 74) darkPx++;
        if (lum >= 195) veryBrightPx++;
        if (isPoe2OccupiedSlotBg(r, g, b)) occupiedBgPx++;
        if (r <= 28 && g <= 30 && b <= 38) darkSlotInteriorPx++;
        if (lum >= 22 && lum <= 110) midStonePx++;
        if (prevLum >= 0 && Math.abs(lum - prevLum) >= 3) subtleEdgePx++;
        prevLum = lum;

        const isBorderX = x - rx < borderX || rx + rw - 1 - x < borderX;
        if (isBorderX || isBorderY) {
          borderTotal++;
          if (lum <= 80) borderDark++;
        }
      }
    }

    if (total === 0) {
      return { isOpen: false, darkRatio: 0, veryBrightRatio: 1, occupiedRatio: 0, darkInteriorRatio: 0 };
    }

    const darkRatio = darkPx / total;
    const veryBrightRatio = veryBrightPx / total;
    const occupiedRatio = occupiedBgPx / total;
    const darkInteriorRatio = darkSlotInteriorPx / total;
    const midStoneRatio = midStonePx / total;
    const subtleEdgeRatio = subtleEdgePx / total;
    const nonZeroRatio = nonZeroPx / total;
    const borderDarkRatio = borderTotal > 0 ? borderDark / borderTotal : 0;

    // Recognize Special Tabs (occupied slots or stone texture) AND empty Normal/Quad Stash grids
    // (which are dark interior + subtle grid-line luminance contrast), while rejecting pure black screens.
    const hasStashTexture =
      occupiedRatio >= 0.005 ||
      (darkInteriorRatio >= 0.16 && midStoneRatio >= 0.10) ||
      (darkInteriorRatio >= 0.72 && nonZeroRatio >= 0.30 && subtleEdgeRatio >= 0.025);

    const isOpen =
      darkRatio >= 0.56 &&
      veryBrightRatio <= 0.12 &&
      borderDarkRatio >= 0.50 &&
      hasStashTexture;

    return {
      isOpen,
      darkRatio: Number(darkRatio.toFixed(3)),
      veryBrightRatio: Number(veryBrightRatio.toFixed(3)),
      occupiedRatio: Number(occupiedRatio.toFixed(3)),
      darkInteriorRatio: Number(darkInteriorRatio.toFixed(3)),
      subtleEdgeRatio: Number(subtleEdgeRatio.toFixed(3)),
      borderDarkRatio: Number(borderDarkRatio.toFixed(3)),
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
    hasOccupiedSlotPerimeter,
    subdivideGridBlock,
    hasInternalGridDivider,
    hasBrightArtInRgba,
    mergeSplitSlotFragments,
    alignSlotRowBaselines,
    detectOccupiedSlotsFromRgba,
    detectStashOpenFromThumbnail,
    detectBottomRightRomanStrokes,
    resolveTieredItemEntry,
    buildNormalizedRgbVector,
    dotProduct,
    classifyDetectedTab,
  };
});
