/**
 * ExileLens — 100% Local PoE2 Stash Vision Engine (Electron Renderer).
 * Covers:
 * - All 11 Special Tabs + all Sub-Tabs (Currency, Fragments, Augments, Gems, Breach,
 *   Ritual, Abyss, Delirium, Essence, Expedition, Flask & Charms)
 * - Normal 12x12 Stash Tabs & Double-Sized Quad 24x24 Stash Tabs (small half-size icons)
 * - Dynamic future-league items automatically compiled from live poe.ninja + web.poecdn.com icons
 * - Zero remote vision server, zero API keys, zero LLM hallucinations
 */
window.ExileLensVision = (() => {
  const SQ_SIZE = 28;
  const TALL_W = 20;
  const TALL_H = 36;

  // Mask for standard square slots (excludes top-left stack digits & bottom-right Roman II/III)
  const SQ_MASK_STD = [];
  // Mask for small Quad Tab slots (stack digits cover a wider fraction of top-left corner)
  const SQ_MASK_QUAD = [];
  for (let y = 1; y < SQ_SIZE - 1; y++) {
    for (let x = 1; x < SQ_SIZE - 1; x++) {
      if (x >= 19 && y >= 19) continue; // Roman numeral II / III corner
      const k = (y * SQ_SIZE + x) * 4;
      if (!(x < 17 && y < 10)) SQ_MASK_STD.push(k);
      if (!(x < 20 && y < 12)) SQ_MASK_QUAD.push(k);
    }
  }

  // Mask for 1x2 tall Flask slots (no stack counts on flasks)
  const TALL_MASK = [];
  for (let y = 1; y < TALL_H - 1; y++) {
    for (let x = 1; x < TALL_W - 1; x++) {
      TALL_MASK.push((y * TALL_W + x) * 4);
    }
  }

  let cachedKey = '';
  let cachedSquareTemplates = [];
  let cachedTallTemplates = [];
  let loadingPromise = null;

  function loadImg(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = src;
    });
  }

  function isPoe2OccupiedSlotBg(r, g, b) {
    // PoE2 occupied stash slot interior (Currency, all Special Tabs, Flasks, Normal 12x12 & Quad 24x24)
    return b >= r + 4 && b >= g + 3 && r <= 34 && g <= 46 && b >= 14 && b <= 96;
  }

  function buildNormVec(rgba, offsets) {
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
    const inv = normSq > 1e-6 ? 1 / Math.sqrt(normSq) : 0;
    for (let i = 0; i < vec.length; i++) vec[i] *= inv;
    return vec;
  }

  function dot(a, b) {
    let s = 0;
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) s += a[i] * b[i];
    return s;
  }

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

  function detectOccupiedSlots(rgba, width, height) {
    const total = width * height;
    if (total < 1024) return { slots: [], isQuadTab: false, isGridStash: false, unitSlotPx: 0 };

    const mask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      const k = i * 4;
      if (isPoe2OccupiedSlotBg(rgba[k], rgba[k + 1], rgba[k + 2])) mask[i] = 1;
    }

    const morphR = 1;
    const dilated = new Uint8Array(total);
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

    const visited = new Uint8Array(total);
    const minDim = Math.min(width, height);
    const minSlotPx = Math.max(15, Math.round(minDim * 0.02));
    const minArea = Math.round(minSlotPx * minSlotPx * 0.14);
    const rawBoxes = [];
    const queue = new Int32Array(total);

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

    const squareSizes = rawBoxes
      .filter((b) => {
        const ar = b.w / Math.max(1, b.h);
        return ar >= 0.75 && ar <= 1.33 && b.w <= width * 0.22;
      })
      .map((b) => Math.round((b.w + b.h) / 2))
      .sort((a, b) => a - b);

    const preliminarySqUnit =
      squareSizes.length > 0 ? squareSizes[Math.floor(squareSizes.length / 2)] : 0;

    function detectValleyPitch(boxes) {
      const pitches = [];
      const maxPitch = Math.round(minDim * 0.14);
      for (const b of boxes) {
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
          return ar >= 0.38 && ar <= 0.65 && b.w <= width * 0.16;
        })
        .map((b) => b.w)
        .sort((a, b) => a - b);
      unitSlotPx =
        tallWidths.length > 0 ? tallWidths[Math.floor(tallWidths.length / 2)] : Math.round(minDim * 0.08);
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

      // Skip large 2x3 / 2x4 equipment crafting slots
      if (ar < 0.72 && box.w >= unitSlotPx * 1.38 && box.h >= unitSlotPx * 2.3) continue;

      // Accept tall 1x2 Flask slots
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

      const subs = subdivideGridBlock(box, unitSlotPx, 576);
      for (const sub of subs) {
        if (hasBrightArt(sub)) {
          candidates.push({ ...sub, isSmallQuad: isQuadTab || sub.w < 38 });
        }
      }
    }

    let tightNeighborPairs = 0;
    for (let i = 0; i < candidates.length; i++) {
      const a = candidates[i];
      for (let j = i + 1; j < candidates.length; j++) {
        const b = candidates[j];
        const sameRow = Math.abs(a.y - b.y) <= Math.max(4, unitSlotPx * 0.14);
        const dx = Math.abs(b.x - (a.x + a.w));
        const sameCol = Math.abs(a.x - b.x) <= Math.max(4, unitSlotPx * 0.14);
        const dy = Math.abs(b.y - (a.y + a.h));
        if (
          (sameRow && dx <= Math.max(5, unitSlotPx * 0.11)) ||
          (sameCol && dy <= Math.max(5, unitSlotPx * 0.11))
        ) {
          tightNeighborPairs++;
          break;
        }
      }
    }
    const isGridStash = isQuadTab || (candidates.length >= 6 && tightNeighborPairs >= candidates.length * 0.55);

    const rowTol = Math.max(12, Math.round(unitSlotPx * 0.5));
    candidates.sort((a, b) => Math.floor(a.y / rowTol) - Math.floor(b.y / rowTol) || a.x - b.x);
    return { slots: candidates, isQuadTab, isGridStash, unitSlotPx };
  }

  function detectRomanStrokes(rgba, width, height, box) {
    const x0 = Math.max(0, box.x + Math.floor(box.w * 0.58));
    const x1 = Math.min(width, box.x + box.w - 1);
    const y0 = Math.max(0, box.y + Math.floor(box.h * 0.62));
    const y1 = Math.min(height, box.y + box.h - 1);
    const minRun = Math.max(3, Math.round(box.h * 0.08));
    let strokes = 0;
    let inStroke = false;
    for (let x = x0; x < x1; x++) {
      let wp = 0;
      for (let y = y0; y < y1; y++) {
        const k = (y * width + x) * 4;
        const r = rgba[k];
        const g = rgba[k + 1];
        const b = rgba[k + 2];
        if (r > 178 && g > 178 && b > 178 && Math.max(r, g, b) - Math.min(r, g, b) < 48) wp++;
      }
      const act = wp >= minRun;
      if (act && !inStroke) {
        strokes++;
        inStroke = true;
      } else if (!act) {
        inStroke = false;
      }
    }
    return strokes;
  }

  function resolveTier(entries, strokes) {
    if (entries.length <= 1) return entries[0];
    const findPrefix = (p) => entries.find((e) => e.name.toLowerCase().startsWith(p));
    const base = entries.find((e) => !/^(lesser|greater|perfect)\s/i.test(e.name)) || entries[0];
    if (strokes >= 3) return findPrefix('perfect ') || base;
    if (strokes === 2) return findPrefix('greater ') || base;
    return base;
  }

  /**
   * Produces a 3x (standard) or 4x (Quad Tab) upscaled black-on-white PNG crop of
   * the slot's top-left stack digits for high-precision local Tesseract OCR.
   */
  function extractBinarizedDigitCrop(rgba, width, height, box) {
    if (box.shape === 'tall') return { hasDigits: false, dataUrl: null }; // Flasks do not stack
    const isSmall = box.isSmallQuad || box.w < 38;
    const cw = Math.max(14, Math.round(box.w * (isSmall ? 0.78 : 0.68)));
    const ch = Math.max(12, Math.round(box.h * (isSmall ? 0.48 : 0.42)));
    const scale = isSmall ? 4 : 3;
    const pad = 12;

    let whiteCount = 0;
    const bin = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) {
      const py = box.y + y;
      if (py >= height) break;
      for (let x = 0; x < cw; x++) {
        const px = box.x + x;
        if (px >= width) break;
        const k = (py * width + px) * 4;
        const r = rgba[k];
        const g = rgba[k + 1];
        const b = rgba[k + 2];
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        // Slightly lower threshold on tiny Quad icons where font anti-aliasing dims pixels
        const lumMin = isSmall ? 172 : 188;
        const satMax = isSmall ? 62 : 55;
        if (maxC >= lumMin && minC >= lumMin - 45 && maxC - minC <= satMax) {
          bin[y * cw + x] = 1;
          whiteCount++;
        }
      }
    }
    if (whiteCount < (isSmall ? 5 : 8)) {
      return { hasDigits: false, dataUrl: null };
    }

    const c = document.createElement('canvas');
    c.width = cw * scale + pad * 2;
    c.height = ch * scale + pad * 2;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#000000';
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        if (bin[y * cw + x]) {
          ctx.fillRect(pad + x * scale, pad + y * scale, scale, scale);
        }
      }
    }
    return { hasDigits: true, dataUrl: c.toDataURL('image/png') };
  }

  function isTrustedIconUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return (
      url.startsWith('https://assets.poe.ninja/poe2/items/') ||
      url.startsWith('https://web.poecdn.com/gen/image/')
    );
  }

  async function ensureTemplates(priceCache, api, onProgress) {
    const prices = priceCache?.prices || {};
    const byUrl = new Map();
    for (const entry of Object.values(prices)) {
      if (!isTrustedIconUrl(entry.iconUrl)) continue;
      if (!byUrl.has(entry.iconUrl)) byUrl.set(entry.iconUrl, []);
      byUrl.get(entry.iconUrl).push(entry);
    }

    const key = `${priceCache?.league || ''}:${byUrl.size}`;
    if (cachedKey === key && (cachedSquareTemplates.length > 0 || cachedTallTemplates.length > 0)) {
      return { square: cachedSquareTemplates, tall: cachedTallTemplates };
    }
    if (loadingPromise) return loadingPromise;

    loadingPromise = (async () => {
      try {
        const groups = Array.from(byUrl.entries());
        const squareOut = [];
        const tallOut = [];

        const sqCanvas = document.createElement('canvas');
        sqCanvas.width = SQ_SIZE;
        sqCanvas.height = SQ_SIZE;
        const sqCtx = sqCanvas.getContext('2d', { willReadFrequently: true });

        const tallCanvas = document.createElement('canvas');
        tallCanvas.width = TALL_W;
        tallCanvas.height = TALL_H;
        const tallCtx = tallCanvas.getContext('2d', { willReadFrequently: true });

        const batchSize = 24;
        for (let i = 0; i < groups.length; i += batchSize) {
          const slice = groups.slice(i, i + batchSize);
          const dataUrls = await Promise.all(slice.map(([url]) => api.fetchIconDataUrl(url)));
          for (let j = 0; j < slice.length; j++) {
            const dataUrl = dataUrls[j];
            if (!dataUrl) continue;
            const entries = slice[j][1];
            try {
              const img = await loadImg(dataUrl);
              const isTallIcon =
                entries.some((e) => e.aspect === 'tall') ||
                img.naturalHeight / Math.max(1, img.naturalWidth) >= 1.45;

              if (isTallIcon) {
                const sc = Math.min(
                  (TALL_W - 2) / Math.max(1, img.naturalWidth),
                  (TALL_H - 2) / Math.max(1, img.naturalHeight)
                );
                const dw = img.naturalWidth * sc;
                const dh = img.naturalHeight * sc;
                const dx = (TALL_W - dw) / 2;
                const dy = (TALL_H - dh) / 2;

                tallCtx.clearRect(0, 0, TALL_W, TALL_H);
                tallCtx.drawImage(img, dx, dy, dw, dh);
                const alphaData = tallCtx.getImageData(0, 0, TALL_W, TALL_H).data;
                const fgOffsets = [];
                for (const k of TALL_MASK) {
                  if (alphaData[k + 3] >= 90) fgOffsets.push(k);
                }
                if (fgOffsets.length < 18) continue;

                tallCtx.fillStyle = '#090D24';
                tallCtx.fillRect(0, 0, TALL_W, TALL_H);
                tallCtx.drawImage(img, dx, dy, dw, dh);
                const compData = tallCtx.getImageData(0, 0, TALL_W, TALL_H).data;
                tallOut.push({
                  url: slice[j][0],
                  entries,
                  fgOffsets,
                  fgVec: buildNormVec(compData, fgOffsets),
                  fullVec: buildNormVec(compData, TALL_MASK),
                });
              } else {
                const sc = Math.min(
                  (SQ_SIZE - 2) / Math.max(1, img.naturalWidth),
                  (SQ_SIZE - 2) / Math.max(1, img.naturalHeight)
                );
                const dw = img.naturalWidth * sc;
                const dh = img.naturalHeight * sc;
                const dx = (SQ_SIZE - dw) / 2;
                const dy = (SQ_SIZE - dh) / 2;

                sqCtx.clearRect(0, 0, SQ_SIZE, SQ_SIZE);
                sqCtx.drawImage(img, dx, dy, dw, dh);
                const alphaData = sqCtx.getImageData(0, 0, SQ_SIZE, SQ_SIZE).data;

                const fgStd = [];
                for (const k of SQ_MASK_STD) {
                  if (alphaData[k + 3] >= 90) fgStd.push(k);
                }
                if (fgStd.length < 16) continue;

                const fgQuad = [];
                for (const k of SQ_MASK_QUAD) {
                  if (alphaData[k + 3] >= 90) fgQuad.push(k);
                }

                sqCtx.fillStyle = '#090D24';
                sqCtx.fillRect(0, 0, SQ_SIZE, SQ_SIZE);
                sqCtx.drawImage(img, dx, dy, dw, dh);
                const compData = sqCtx.getImageData(0, 0, SQ_SIZE, SQ_SIZE).data;

                squareOut.push({
                  url: slice[j][0],
                  entries,
                  fgStd,
                  fgVecStd: buildNormVec(compData, fgStd),
                  fullVecStd: buildNormVec(compData, SQ_MASK_STD),
                  fgQuad: fgQuad.length >= 14 ? fgQuad : fgStd,
                  fgVecQuad: buildNormVec(compData, fgQuad.length >= 14 ? fgQuad : fgStd),
                  fullVecQuad: buildNormVec(compData, SQ_MASK_QUAD),
                });
              }
            } catch {
              // Skip malformed icon
            }
          }
          if (onProgress) onProgress(Math.min(groups.length, i + batchSize), groups.length);
        }

        cachedKey = key;
        cachedSquareTemplates = squareOut;
        cachedTallTemplates = tallOut;
        return { square: squareOut, tall: tallOut };
      } finally {
        loadingPromise = null;
      }
    })();

    return loadingPromise;
  }

  function classifyTabAndSubTab(matched, meta, activeTabId) {
    if (meta.isQuadTab) return { tabId: 'stash', subTabKey: 'Quad 24×24' };

    const tabVotes = new Map();
    const subVotes = new Map();
    let tallCount = 0;

    for (const item of matched) {
      if (item.shape === 'tall') tallCount++;
      const tid = item.tabId || 'stash';
      tabVotes.set(tid, (tabVotes.get(tid) || 0) + 1);
      const sk = `${tid}::${item.subTab || 'Standard'}`;
      subVotes.set(sk, (subVotes.get(sk) || 0) + 1);
    }

    if (tallCount >= Math.max(1, Math.ceil(matched.length * 0.4))) {
      return { tabId: 'flask', subTabKey: 'Unique Flasks' };
    }

    const sortedTabs = Array.from(tabVotes.entries()).sort((a, b) => b[1] - a[1]);
    if (sortedTabs.length === 0) return { tabId: activeTabId || 'currency', subTabKey: 'Standard' };

    const [topTab, topCount] = sortedTabs[0];
    const dominantRatio = topCount / Math.max(1, matched.length);

    if (meta.isGridStash && (sortedTabs.length >= 3 || dominantRatio < 0.65 || activeTabId === 'stash')) {
      return { tabId: 'stash', subTabKey: 'Normal 12×12' };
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

  async function scanRoiImageLocally(dataUrl, roi, priceCache, activeTabId, api) {
    const t0 = performance.now();
    const templates = await ensureTemplates(priceCache, api);
    if (templates.square.length === 0 && templates.tall.length === 0) {
      return { ok: false, error: 'Keine poe.ninja Item-Icons geladen. Bitte Preise aktualisieren.' };
    }

    const img = await loadImg(dataUrl);
    const W = img.naturalWidth;
    const H = img.naturalHeight;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const rgba = ctx.getImageData(0, 0, W, H).data;

    const detection = detectOccupiedSlots(rgba, W, H);
    const boxes = detection.slots;
    if (boxes.length === 0) {
      return {
        ok: true,
        detectedTabId: activeTabId,
        detectedSubTab: 'Standard',
        isQuadTab: false,
        items: [],
        durationMs: Math.round(performance.now() - t0),
        message: 'Keine belegten PoE2-Stash-Slots im gewählten Bereich erkannt.',
      };
    }

    const sqCanvas = document.createElement('canvas');
    sqCanvas.width = SQ_SIZE;
    sqCanvas.height = SQ_SIZE;
    const sqCtx = sqCanvas.getContext('2d', { willReadFrequently: true });

    const tallCanvas = document.createElement('canvas');
    tallCanvas.width = TALL_W;
    tallCanvas.height = TALL_H;
    const tallCtx = tallCanvas.getContext('2d', { willReadFrequently: true });

    const matched = [];
    const digitCropsToOcr = [];

    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      let bestTpl = null;
      let bestScore = -2;
      let secondScore = -2;

      if (box.shape === 'tall' && templates.tall.length > 0) {
        const padX = Math.max(1, Math.round(box.w * 0.03));
        const padY = Math.max(1, Math.round(box.h * 0.03));
        tallCtx.clearRect(0, 0, TALL_W, TALL_H);
        tallCtx.drawImage(
          canvas,
          box.x + padX,
          box.y + padY,
          Math.max(1, box.w - padX * 2),
          Math.max(1, box.h - padY * 2),
          0,
          0,
          TALL_W,
          TALL_H
        );
        const sd = tallCtx.getImageData(0, 0, TALL_W, TALL_H).data;
        const slotFullVec = buildNormVec(sd, TALL_MASK);
        for (const tpl of templates.tall) {
          const fullScore = dot(slotFullVec, tpl.fullVec);
          if (fullScore < 0.14) continue;
          const fgScore = dot(buildNormVec(sd, tpl.fgOffsets), tpl.fgVec);
          const combined = 0.54 * fgScore + 0.46 * fullScore;
          if (combined > bestScore) {
            secondScore = bestScore;
            bestScore = combined;
            bestTpl = tpl;
          } else if (combined > secondScore) {
            secondScore = combined;
          }
        }
      } else {
        const pad = Math.round(box.w * 0.03);
        sqCtx.clearRect(0, 0, SQ_SIZE, SQ_SIZE);
        sqCtx.drawImage(
          canvas,
          box.x + pad,
          box.y + pad,
          Math.max(1, box.w - pad * 2),
          Math.max(1, box.h - pad * 2),
          0,
          0,
          SQ_SIZE,
          SQ_SIZE
        );
        const sd = sqCtx.getImageData(0, 0, SQ_SIZE, SQ_SIZE).data;
        const useQuadMask = box.isSmallQuad;
        const slotFullVec = buildNormVec(sd, useQuadMask ? SQ_MASK_QUAD : SQ_MASK_STD);

        for (const tpl of templates.square) {
          const fullScore = dot(slotFullVec, useQuadMask ? tpl.fullVecQuad : tpl.fullVecStd);
          if (fullScore < 0.15) continue;
          const fgScore = dot(
            buildNormVec(sd, useQuadMask ? tpl.fgQuad : tpl.fgStd),
            useQuadMask ? tpl.fgVecQuad : tpl.fgVecStd
          );
          const combined = 0.52 * fgScore + 0.48 * fullScore;
          if (combined > bestScore) {
            secondScore = bestScore;
            bestScore = combined;
            bestTpl = tpl;
          } else if (combined > secondScore) {
            secondScore = combined;
          }
        }
      }

      const margin = secondScore > -1 ? bestScore - secondScore : 1;
      const minDirect = box.isSmallQuad ? 0.58 : 0.64;
      const minWithMargin = box.isSmallQuad ? 0.40 : 0.45;
      const minMargin = box.isSmallQuad ? 0.036 : 0.045;
      const isConfidentMatch =
        bestTpl && (bestScore >= minDirect || (bestScore >= minWithMargin && margin >= minMargin));
      if (!isConfidentMatch) continue;

      const strokes = box.shape === 'tall' ? 0 : detectRomanStrokes(rgba, W, H, box);
      const entry = resolveTier(bestTpl.entries, strokes);
      if (!entry) continue;
      const digitCrop = extractBinarizedDigitCrop(rgba, W, H, box);

      const idx = matched.length;
      if (digitCrop.hasDigits && digitCrop.dataUrl) {
        digitCropsToOcr.push({ index: idx, dataUrl: digitCrop.dataUrl });
      }

      const divRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
      const unitChaos = Number(entry.chaosValue) || 0;
      const unitDivine = Number((unitChaos / divRate).toFixed(4));

      matched.push({
        slotId: `local-slot-${idx}`,
        name: entry.name,
        category: entry.category,
        tabId: entry.tabId || 'stash',
        subTab: entry.subTab || 'Standard',
        shape: box.shape,
        isSmallQuad: box.isSmallQuad,
        quantity: 1,
        unitChaosValue: unitChaos,
        totalChaosValue: unitChaos,
        unitDivineValue: unitDivine,
        totalDivineValue: unitDivine,
        confidence: Number(Math.min(0.99, Math.max(0.55, bestScore)).toFixed(3)),
        iconUrl: entry.iconUrl,
        xPct: (box.x / W) * 100,
        yPct: (box.y / H) * 100,
        wPct: (box.w / W) * 100,
        hPct: (box.h / H) * 100,
        screenX: Math.round(roi.x + (box.x / W) * roi.width),
        screenY: Math.round(roi.y + (box.y / H) * roi.height),
        screenW: Math.max(18, Math.round((box.w / W) * roi.width)),
        screenH: Math.max(18, Math.round((box.h / H) * roi.height)),
      });
    }

    // Local Tesseract stack-digit OCR
    if (digitCropsToOcr.length > 0 && typeof api.ocrDigitsBatch === 'function') {
      const divRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
      const ocrResults = await api.ocrDigitsBatch(digitCropsToOcr);
      for (const row of ocrResults || []) {
        const target = matched[row.index];
        if (target && Number.isInteger(row.quantity) && row.quantity >= 1) {
          target.quantity = row.quantity;
          target.totalChaosValue = Number((target.unitChaosValue * row.quantity).toFixed(2));
          target.totalDivineValue = Number((target.totalChaosValue / divRate).toFixed(4));
        }
      }
    }

    const classified = classifyTabAndSubTab(matched, detection, activeTabId);

    return {
      ok: true,
      detectedTabId: classified.tabId,
      detectedSubTab: classified.subTabKey,
      isQuadTab: detection.isQuadTab,
      items: matched,
      durationMs: Math.round(performance.now() - t0),
    };
  }

  return {
    ensureTemplates,
    scanRoiImageLocally,
  };
})();
