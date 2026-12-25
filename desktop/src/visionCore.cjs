'use strict';

/**
 * Pure, deterministic PoE2 Stash Vision Core (UMD: shared by Electron Renderer & Node tests).
 * Covers:
 * - All 11 Special Tabs + all Sub-Tabs (Currency, Fragments/Tablets, Augments, Gems, Breach,
 *   Ritual, Abyss, Delirium, Essence, Expedition, Flask & Charms)
 * - Normal 12x12 Stash Tabs & Double-Sized Quad 24x24 Stash Tabs (small half-size icons)
 * - Tall 1x2 Flask slots while filtering out 2x3/2x4 gear crafting slots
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
   * Detects PoE2 occupied-slot indigo-navy interior background (#060A1E .. #263268).
   */
  function isPoe2OccupiedSlotBg(r, g, b) {
    return b >= r + 3 && b >= g + 2 && r <= 38 && g <= 50 && b >= 12 && b <= 104;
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
   * Checks whether a candidate slot contains real bright or chromatic item art
   * (rejecting empty dim gray PoE2 ghost slot silhouettes).
   */
  function hasBrightArtInRgba(rgba, width, height, box) {
    const padX = Math.max(2, Math.round(box.w * 0.12));
    const padY = Math.max(2, Math.round(box.h * 0.12));
    let bright = 0;
    const minBrightNeeded = box.w < 34 ? 8 : 18;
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
        if (r > 82 || g > 82 || b > 98 || (maxC >= 64 && maxC - minC >= 20)) {
          bright++;
          if (bright >= minBrightNeeded) return true;
        }
      }
    }
    return false;
  }

  /**
   * Merges split blue-background fragments belonging to the same single PoE2 slot
   * (e.g. wide/bright Currency, Scroll, Vaal, Essence or Fragment icons that divide their slot interior).
   */
  function mergeSplitSlotFragments(rawBoxes, unitSlotPx) {
    if (!unitSlotPx || rawBoxes.length < 2) return rawBoxes;
    const maxMerged = unitSlotPx * 1.36;
    const maxGap = Math.max(6, unitSlotPx * 0.45);
    const items = rawBoxes.map((b) => ({ ...b }));
    let mergedAny = true;

    while (mergedAny) {
      mergedAny = false;
      for (let i = 0; i < items.length; i++) {
        const a = items[i];
        if (!a) continue;
        // Only try merging boxes that are smaller than a full slot on at least one axis
        if (a.w >= unitSlotPx * 0.88 && a.h >= unitSlotPx * 0.88) continue;

        for (let j = i + 1; j < items.length; j++) {
          const b = items[j];
          if (!b) continue;
          if (b.w >= unitSlotPx * 0.88 && b.h >= unitSlotPx * 0.88) continue;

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

  function boxesOverlapRatio(a, b) {
    const ox = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
    const oy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    const inter = ox * oy;
    if (inter <= 0) return 0;
    const minArea = Math.max(1, Math.min(a.w * a.h, b.w * b.h));
    return inter / minArea;
  }

  /**
   * Pass 2: Background-invariant bright/chromatic item-art detector for Special Tabs
   * whose slot background tint differs from Currency navy (or where large art covers >85% of the slot).
   * Strictly verifies a dark stash-slot halo around each candidate so UI stone filigree is ignored.
   */
  function detectPass2BrightItemSlots(rgba, width, height, existingSlots, unitSlotPx, isQuadTab) {
    if (!unitSlotPx || unitSlotPx < 18) return [];
    // Downsample by 2x for ultra-fast (<2 ms) connected-component art detection
    const scale = width >= 400 ? 2 : 1;
    const sw = Math.floor(width / scale);
    const sh = Math.floor(height / scale);
    const total = sw * sh;
    if (total < 256) return [];

    // Mark pixels already covered by Pass 1 candidates
    const covered = new Uint8Array(total);
    for (const s of existingSlots) {
      const x0 = Math.max(0, Math.floor((s.x - 2) / scale));
      const y0 = Math.max(0, Math.floor((s.y - 2) / scale));
      const x1 = Math.min(sw - 1, Math.ceil((s.x + s.w + 2) / scale));
      const y1 = Math.min(sh - 1, Math.ceil((s.y + s.h + 2) / scale));
      for (let y = y0; y <= y1; y++) {
        const row = y * sw;
        for (let x = x0; x <= x1; x++) covered[row + x] = 1;
      }
    }

    // Detect bright OR chromatic foreground art pixels
    const artMask = new Uint8Array(total);
    for (let sy = 0; sy < sh; sy++) {
      const py = sy * scale;
      const sRow = sy * sw;
      for (let sx = 0; sx < sw; sx++) {
        if (covered[sRow + sx]) continue;
        const k = (py * width + sx * scale) * 4;
        const r = rgba[k];
        const g = rgba[k + 1];
        const b = rgba[k + 2];
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        const lum = (r * 77 + g * 150 + b * 29) >> 8;
        const sat = maxC - minC;
        if (maxC >= 72 && (lum >= 84 || sat >= 34)) {
          artMask[sRow + sx] = 1;
        }
      }
    }

    // Dilate by 1px in downsampled space (=2px full-res) to connect split icon highlights
    const dil = new Uint8Array(total);
    for (let y = 1; y < sh - 1; y++) {
      const row = y * sw;
      for (let x = 1; x < sw - 1; x++) {
        if (
          artMask[row + x] ||
          artMask[row + x - 1] ||
          artMask[row + x + 1] ||
          artMask[row - sw + x] ||
          artMask[row + sw + x]
        ) {
          dil[row + x] = 1;
        }
      }
    }

    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    const sUnit = unitSlotPx / scale;
    const minBlobDim = Math.max(4, Math.floor(sUnit * 0.28));
    const maxBlobW = Math.ceil(sUnit * 1.18);
    const maxBlobH = Math.ceil(sUnit * 2.15);
    const extraSlots = [];

    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const idx = y * sw + x;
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
          const cx = cur % sw;
          const cy = (cur - cx) / sw;
          area++;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          if (cx > 0 && dil[cur - 1] && !visited[cur - 1]) {
            visited[cur - 1] = 1;
            queue[tail++] = cur - 1;
          }
          if (cx + 1 < sw && dil[cur + 1] && !visited[cur + 1]) {
            visited[cur + 1] = 1;
            queue[tail++] = cur + 1;
          }
          if (cy > 0 && dil[cur - sw] && !visited[cur - sw]) {
            visited[cur - sw] = 1;
            queue[tail++] = cur - sw;
          }
          if (cy + 1 < sh && dil[cur + sw] && !visited[cur + sw]) {
            visited[cur + sw] = 1;
            queue[tail++] = cur + sw;
          }
        }

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        if (bw < minBlobDim || bh < minBlobDim || bw > maxBlobW || bh > maxBlobH) continue;
        if (area < Math.max(12, minBlobDim * minBlobDim * 0.45)) continue;

        const isTall = bh >= sUnit * 1.35 && bw <= sUnit * 1.1 && bw / Math.max(1, bh) <= 0.68;
        const targetW = Math.round(unitSlotPx);
        const targetH = isTall ? Math.round(unitSlotPx * 2) : Math.round(unitSlotPx);
        const centerX = Math.round(((minX + maxX + 1) * scale) / 2);
        const centerY = Math.round(((minY + maxY + 1) * scale) / 2);
        const sx0 = Math.max(0, Math.min(width - targetW, centerX - Math.round(targetW / 2)));
        const sy0 = Math.max(0, Math.min(height - targetH, centerY - Math.round(targetH / 2)));

        // Verify dark stash border/halo around this candidate slot (rejects bright stone/UI ornaments)
        let borderSamples = 0;
        let darkBorderSamples = 0;
        const step = Math.max(2, Math.floor(targetW / 12));
        for (let bx = sx0; bx < sx0 + targetW; bx += step) {
          for (const by of [sy0 + 1, sy0 + targetH - 2]) {
            if (by < 0 || by >= height || bx < 0 || bx >= width) continue;
            const k = (by * width + bx) * 4;
            const lum = (rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) >> 8;
            borderSamples++;
            if (lum <= 56) darkBorderSamples++;
          }
        }
        for (let by = sy0; by < sy0 + targetH; by += step) {
          for (const bx of [sx0 + 1, sx0 + targetW - 2]) {
            if (by < 0 || by >= height || bx < 0 || bx >= width) continue;
            const k = (by * width + bx) * 4;
            const lum = (rgba[k] * 77 + rgba[k + 1] * 150 + rgba[k + 2] * 29) >> 8;
            borderSamples++;
            if (lum <= 56) darkBorderSamples++;
          }
        }
        if (borderSamples === 0 || darkBorderSamples / borderSamples < 0.62) continue;

        const cand = {
          x: sx0,
          y: sy0,
          w: targetW,
          h: targetH,
          shape: isTall ? 'tall' : 'square',
          isSmallQuad: isQuadTab || targetW < 38,
          fromPass2: true,
        };

        // Avoid overlapping existing Pass 1 or earlier Pass 2 candidates
        let dup = false;
        for (const ex of existingSlots) {
          if (boxesOverlapRatio(cand, ex) > 0.35) {
            dup = true;
            break;
          }
        }
        if (!dup) {
          for (const ex of extraSlots) {
            if (boxesOverlapRatio(cand, ex) > 0.35) {
              dup = true;
              break;
            }
          }
        }
        if (!dup && hasBrightArtInRgba(rgba, width, height, cand)) {
          extraSlots.push(cand);
        }
      }
    }

    return extraSlots;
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
      let targetRow = null;
      for (const row of rows) {
        if (row.shape === slot.shape && Math.abs(cy - row.anchorCy) <= tol) {
          targetRow = row;
          break;
        }
      }
      if (!targetRow) {
        targetRow = { shape: slot.shape, anchorCy: cy, items: [] };
        rows.push(targetRow);
      }
      targetRow.items.push(slot);
      // Update running mean center for stable row grouping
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
   * Detects all occupied PoE2 stash slots (square 1x1, quad 24x24 small 1x1, and tall 1x2 Flasks)
   * across Currency, all Special Tabs, Normal 12x12, and Quad 24x24 tabs.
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

    const squareSizes = rawBoxes
      .filter((b) => {
        const ar = b.w / Math.max(1, b.h);
        return b.w >= minSlotPx && b.h >= minSlotPx && ar >= 0.75 && ar <= 1.33 && b.w <= width * 0.22;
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
        const ar = b.w / Math.max(1, b.h);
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
          return b.w >= minSlotPx && ar >= 0.38 && ar <= 0.65 && b.w <= width * 0.16;
        })
        .map((b) => b.w)
        .sort((a, b) => a - b);
      unitSlotPx =
        tallWidths.length > 0
          ? tallWidths[Math.floor(tallWidths.length / 2)]
          : Math.max(24, Math.min(Math.round(minDim * 0.13), Math.round(width / 12.2)));
    }

    // Merge split slot fragments before final filtering
    rawBoxes = mergeSplitSlotFragments(rawBoxes, unitSlotPx);

    const isQuadTab = rawBoxes.length > 0 && unitSlotPx > 0 && unitSlotPx <= width / 16.5;
    const minArea = Math.round(minSlotPx * minSlotPx * 0.14);

    const candidates = [];
    const rejectedLargeSlots = [];
    for (const box of rawBoxes) {
      if (box.w < minSlotPx || box.h < minSlotPx || box.area < minArea) continue;
      const ar = box.w / Math.max(1, box.h);

      // Reject giant central crafting/weapon slots (2x3 or 2x4 equipment slots)
      if (ar < 0.72 && box.w >= unitSlotPx * 1.38 && box.h >= unitSlotPx * 2.3) {
        rejectedLargeSlots.push(box);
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
        if (ar >= 0.72 && ar <= 1.38 && box.w >= unitSlotPx * 0.62 && hasBrightArtInRgba(rgba, width, height, box)) {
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

      // Multi-cell contiguous grid block (Normal 12x12, Quad 24x24, Essence, Fragments)
      const subCells = subdivideGridBlock(box, unitSlotPx, 576);
      for (const sub of subCells) {
        if (hasBrightArtInRgba(rgba, width, height, sub)) {
          candidates.push({
            ...sub,
            isSmallQuad: isQuadTab || sub.w < 38,
          });
        }
      }
    }

    // Pass 2: Catch items in non-navy Special Tabs or slots completely covered by bright art
    const pass2Slots = detectPass2BrightItemSlots(
      rgba,
      width,
      height,
      candidates.concat(rejectedLargeSlots),
      unitSlotPx,
      isQuadTab
    );
    for (const extra of pass2Slots) {
      candidates.push(extra);
    }

    if (candidates.length === 0) {
      return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx };
    }

    // Detect regular tight Normal/Quad grid layout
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

    alignSlotRowBaselines(candidates, unitSlotPx);
    candidates.sort((a, b) => (a.rowIndex - b.rowIndex) || (a.x - b.x));

    return {
      slots: candidates,
      isQuadTab,
      isGridStash,
      unitSlotPx,
    };
  }

  /**
   * Ultra-fast 1 Hz check on a tiny screen thumbnail (e.g. 320x180) to determine whether
   * a PoE2 Stash Tab panel is currently open inside the configured ROI.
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
    let borderTotal = 0;
    let borderDark = 0;

    const borderX = Math.max(1, Math.floor(rw * 0.1));
    const borderY = Math.max(1, Math.floor(rh * 0.1));

    for (let y = ry; y < ry + rh; y++) {
      const isBorderY = y - ry < borderY || ry + rh - 1 - y < borderY;
      for (let x = rx; x < rx + rw; x++) {
        const k = (y * width + x) * 4;
        const r = isBgra ? buffer[k + 2] : buffer[k];
        const g = buffer[k + 1];
        const b = isBgra ? buffer[k] : buffer[k + 2];
        const lum = (r * 77 + g * 150 + b * 29) >> 8;

        total++;
        if (lum <= 70) darkPx++;
        if (lum >= 195) veryBrightPx++;
        if (isPoe2OccupiedSlotBg(r, g, b)) occupiedBgPx++;
        if (r <= 26 && g <= 28 && b <= 36) darkSlotInteriorPx++;
        if (lum >= 24 && lum <= 110) midStonePx++;

        const isBorderX = x - rx < borderX || rx + rw - 1 - x < borderX;
        if (isBorderX || isBorderY) {
          borderTotal++;
          if (lum <= 76) borderDark++;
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
    const borderDarkRatio = borderTotal > 0 ? borderDark / borderTotal : 0;

    // Must NOT be a white/bright desktop or bright gameplay scene
    // Must NOT be a pure pitch-black loading screen (needs either occupied indigo slots or PoE2 stone frame texture)
    const hasStashTexture = occupiedRatio >= 0.008 || (darkInteriorRatio >= 0.22 && midStoneRatio >= 0.12);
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

    const sortedTabs = Array.from(tabVotes.entries()).sort((a, b) => b[1] - a[1]);
    if (sortedTabs.length === 0) {
      return { tabId: activeTabId || 'currency', subTabKey: 'Standard' };
    }

    const [topTab, topCount] = sortedTabs[0];
    const dominantRatio = topCount / Math.max(1, matchedItems.length);

    if (detectionMeta?.isGridStash && (sortedTabs.length >= 3 || dominantRatio < 0.65 || activeTabId === 'stash')) {
      return {
        tabId: 'stash',
        subTabKey: 'Normal 12×12',
      };
    }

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

  return {
    isPoe2OccupiedSlotBg,
    subdivideGridBlock,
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
