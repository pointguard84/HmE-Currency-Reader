/**
 * ExileLens — 100% Local PoE2 Stash Vision Engine (Electron Renderer).
 * Delegates all geometry, slot detection, row-baseline alignment & tab classification
 * directly to window.ExileLensVisionCore (zero duplicated code).
 *
 * Background-invariant alpha-masked foreground correlation (78% fg / 22% full) ensures
 * reliable recognition across ALL 11 Special Tabs + Sub-Tabs + Normal 12x12 + Quad 24x24.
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

  function core() {
    if (!window.ExileLensVisionCore) {
      throw new Error('ExileLensVisionCore nicht geladen.');
    }
    return window.ExileLensVisionCore;
  }

  function loadImg(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = src;
    });
  }

  /**
   * Produces a 3x (standard) or 4x (Quad Tab) upscaled black-on-white PNG crop of
   * the slot's top-left stack digits for high-precision local Tesseract OCR.
   */
  function extractBinarizedDigitCrop(rgba, width, height, box) {
    if (box.shape === 'tall') return { hasDigits: false, dataUrl: null };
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
    const vc = core();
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
        let failedCount = 0;

        const sqCanvas = document.createElement('canvas');
        sqCanvas.width = SQ_SIZE;
        sqCanvas.height = SQ_SIZE;
        const sqCtx = sqCanvas.getContext('2d', { willReadFrequently: true });

        const tallCanvas = document.createElement('canvas');
        tallCanvas.width = TALL_W;
        tallCanvas.height = TALL_H;
        const tallCtx = tallCanvas.getContext('2d', { willReadFrequently: true });

        // Lower concurrency (8) avoids CDN rate limits & dropped icons across all 700 PoE2 items
        const batchSize = 8;
        for (let i = 0; i < groups.length; i += batchSize) {
          const slice = groups.slice(i, i + batchSize);
          const dataUrls = await Promise.all(slice.map(([url]) => api.fetchIconDataUrl(url)));
          for (let j = 0; j < slice.length; j++) {
            const dataUrl = dataUrls[j];
            if (!dataUrl) {
              failedCount++;
              continue;
            }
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
                  if (alphaData[k + 3] >= 100) fgOffsets.push(k);
                }
                if (fgOffsets.length < 18) continue;

                tallCtx.fillStyle = '#0B0F20';
                tallCtx.fillRect(0, 0, TALL_W, TALL_H);
                tallCtx.drawImage(img, dx, dy, dw, dh);
                const compData = tallCtx.getImageData(0, 0, TALL_W, TALL_H).data;

                tallOut.push({
                  url: slice[j][0],
                  entries,
                  fgOffsets,
                  fgVec: vc.buildNormalizedRgbVector(compData, fgOffsets),
                  fullVec: vc.buildNormalizedRgbVector(compData, TALL_MASK),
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
                  if (alphaData[k + 3] >= 110) fgStd.push(k);
                }
                if (fgStd.length < 14) continue;

                const fgQuad = [];
                for (const k of SQ_MASK_QUAD) {
                  if (alphaData[k + 3] >= 110) fgQuad.push(k);
                }
                const effectiveQuad = fgQuad.length >= 12 ? fgQuad : fgStd;

                sqCtx.fillStyle = '#0B0F20';
                sqCtx.fillRect(0, 0, SQ_SIZE, SQ_SIZE);
                sqCtx.drawImage(img, dx, dy, dw, dh);
                const compData = sqCtx.getImageData(0, 0, SQ_SIZE, SQ_SIZE).data;

                squareOut.push({
                  url: slice[j][0],
                  entries,
                  fgStd,
                  fgVecStd: vc.buildNormalizedRgbVector(compData, fgStd),
                  fullVecStd: vc.buildNormalizedRgbVector(compData, SQ_MASK_STD),
                  fgQuad: effectiveQuad,
                  fgVecQuad: vc.buildNormalizedRgbVector(compData, effectiveQuad),
                  fullVecQuad: vc.buildNormalizedRgbVector(compData, SQ_MASK_QUAD),
                });
              }
            } catch {
              failedCount++;
            }
          }
          if (onProgress) onProgress(Math.min(groups.length, i + batchSize), groups.length);
        }

        // Only lock cache key if nearly all icons succeeded; otherwise retry missing icons on next scan
        const loadedRatio = groups.length > 0 ? (groups.length - failedCount) / groups.length : 0;
        cachedKey = loadedRatio >= 0.96 ? key : '';
        cachedSquareTemplates = squareOut;
        cachedTallTemplates = tallOut;
        return { square: squareOut, tall: tallOut };
      } finally {
        loadingPromise = null;
      }
    })();

    return loadingPromise;
  }

  async function scanRoiImageLocally(dataUrl, roi, priceCache, activeTabId, api) {
    const vc = core();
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

    const detection = vc.detectOccupiedSlotsFromRgba(rgba, W, H);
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
    const matchedBoxes = [];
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
        const slotFullVec = vc.buildNormalizedRgbVector(sd, TALL_MASK);
        for (const tpl of templates.tall) {
          const fullScore = vc.dotProduct(slotFullVec, tpl.fullVec);
          if (fullScore < 0.14) continue;
          const fgScore = vc.dotProduct(vc.buildNormalizedRgbVector(sd, tpl.fgOffsets), tpl.fgVec);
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
        // Sample tight (3%) and framed (8%) crops to handle both full-bleed Special slots & inset General/Stash slots
        const pads = box.isSmallQuad ? [Math.round(box.w * 0.03)] : [Math.round(box.w * 0.03), Math.round(box.w * 0.08)];
        const useQuadMask = box.isSmallQuad;
        const mask = useQuadMask ? SQ_MASK_QUAD : SQ_MASK_STD;
        const samples = [];
        for (const pad of pads) {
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
          samples.push({ sd, fullVec: vc.buildNormalizedRgbVector(sd, mask) });
        }

        for (const tpl of templates.square) {
          const tplFull = useQuadMask ? tpl.fullVecQuad : tpl.fullVecStd;
          const tplFgOffsets = useQuadMask ? tpl.fgQuad : tpl.fgStd;
          const tplFgVec = useQuadMask ? tpl.fgVecQuad : tpl.fgVecStd;

          let tplBest = -2;
          for (let sIdx = 0; sIdx < samples.length; sIdx++) {
            const sample = samples[sIdx];
            const fullScore = vc.dotProduct(sample.fullVec, tplFull);
            if (fullScore < 0.14) continue;
            const fgScore = vc.dotProduct(vc.buildNormalizedRgbVector(sample.sd, tplFgOffsets), tplFgVec);
            const combined = 0.52 * fgScore + 0.48 * fullScore;
            if (combined > tplBest) tplBest = combined;
          }

          if (tplBest > bestScore) {
            secondScore = bestScore;
            bestScore = tplBest;
            bestTpl = tpl;
          } else if (tplBest > secondScore) {
            secondScore = tplBest;
          }
        }
      }

      const margin = secondScore > -1 ? bestScore - secondScore : 1;
      let isConfidentMatch = false;
      if (bestTpl) {
        if (box.fromPass2) {
          isConfidentMatch = bestScore >= 0.62 || (bestScore >= 0.54 && margin >= 0.04);
        } else if (box.isSmallQuad) {
          isConfidentMatch = bestScore >= 0.54 || (bestScore >= 0.39 && margin >= 0.03);
        } else {
          isConfidentMatch = bestScore >= 0.58 || (bestScore >= 0.44 && margin >= 0.035);
        }
      }
      if (!isConfidentMatch) continue;

      const strokes = box.shape === 'tall' ? 0 : vc.detectBottomRightRomanStrokes(rgba, W, H, box);
      const entry = vc.resolveTieredItemEntry(bestTpl.entries, strokes);
      if (!entry) continue;
      const digitCrop = extractBinarizedDigitCrop(rgba, W, H, box);

      const idx = matched.length;
      if (digitCrop.hasDigits && digitCrop.dataUrl) {
        digitCropsToOcr.push({ index: idx, dataUrl: digitCrop.dataUrl });
      }

      const divRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);
      const unitChaos = Number(entry.chaosValue) || 0;
      const unitDivine = Number((unitChaos / divRate).toFixed(4));

      matchedBoxes.push({ x: box.x, y: box.y, w: box.w, h: box.h, shape: box.shape, matchedIdx: idx });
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
        screenBottomY: Math.round(roi.y + ((box.y + box.h) / H) * roi.height),
      });
    }

    // Align baselines strictly across REAL matched items so every row forms ONE straight horizontal bottom line!
    if (matchedBoxes.length > 0) {
      vc.alignSlotRowBaselines(matchedBoxes, detection.unitSlotPx);
      for (const mb of matchedBoxes) {
        const target = matched[mb.matchedIdx];
        if (target && Number.isFinite(mb.bottomY)) {
          target.screenBottomY = Math.round(roi.y + (mb.bottomY / H) * roi.height);
        }
      }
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

    const classified = vc.classifyDetectedTab(matched, detection, activeTabId);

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
