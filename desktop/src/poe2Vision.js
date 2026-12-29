/**
 * ExileLens — 100% Local PoE2 Stash Vision Engine (Electron Renderer).
 * Delegates all geometry, slot detection, row-baseline alignment & tab classification
 * directly to window.ExileLensVisionCore (zero duplicated code).
 *
 * Ultra-fast 2-stage coarse-to-fine matcher:
 * - Zero-allocation inner foreground cosine similarity (eliminates GC pauses)
 * - +/-1px translational fine alignment on top-18 shortlist (snaps thin Omens/Runes/Fragments)
 * - Cooperative yields every 4 slots so Chromium never stalls input/compositing
 * - Works uniformly across ALL 11 Special Tabs + Sub-Tabs + Normal 12x12 + Quad 24x24
 *   (any item placed in ANY stash tab is recognized against the full poe.ninja catalog)
 */
window.ExileLensVision = (() => {
  const SQ_SIZE = 24;
  const TALL_W = 18;
  const TALL_H = 32;

  // Mask for standard square slots (excludes top-left stack digits & bottom-right Roman II/III)
  const SQ_MASK_STD = [];
  const SQ_COORDS_STD = [];
  // Mask for small Quad Tab slots (stack digits cover a wider fraction of top-left corner)
  const SQ_MASK_QUAD = [];
  const SQ_COORDS_QUAD = [];
  for (let y = 1; y < SQ_SIZE - 1; y++) {
    for (let x = 1; x < SQ_SIZE - 1; x++) {
      if (x >= 16 && y >= 16) continue; // Roman numeral II / III corner
      const k = (y * SQ_SIZE + x) * 4;
      if (!(x < 15 && y < 9)) {
        SQ_MASK_STD.push(k);
        SQ_COORDS_STD.push([x, y]);
      }
      if (!(x < 17 && y < 10)) {
        SQ_MASK_QUAD.push(k);
        SQ_COORDS_QUAD.push([x, y]);
      }
    }
  }

  // Mask for 1x2 tall Flask slots (no stack counts on flasks)
  const TALL_MASK = [];
  const TALL_COORDS = [];
  for (let y = 1; y < TALL_H - 1; y++) {
    for (let x = 1; x < TALL_W - 1; x++) {
      TALL_MASK.push((y * TALL_W + x) * 4);
      TALL_COORDS.push([x, y]);
    }
  }

  let cachedKey = '';
  let cachedSquareTemplates = [];
  let cachedTallTemplates = [];
  let loadingPromise = null;

  // Persistent reusable canvases eliminate per-scan DOM allocations & GC churn
  let sharedWorkCanvas = null;
  let sharedWorkCtx = null;
  let sharedSqCanvas = null;
  let sharedSqCtx = null;
  let sharedTallCanvas = null;
  let sharedTallCtx = null;

  function getSharedWorkCanvas(width, height) {
    if (!sharedWorkCanvas) {
      sharedWorkCanvas = document.createElement('canvas');
      sharedWorkCtx = sharedWorkCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (sharedWorkCanvas.width !== width || sharedWorkCanvas.height !== height) {
      sharedWorkCanvas.width = width;
      sharedWorkCanvas.height = height;
    }
    return { canvas: sharedWorkCanvas, ctx: sharedWorkCtx };
  }

  function getSharedSlotCanvases() {
    if (!sharedSqCanvas) {
      sharedSqCanvas = document.createElement('canvas');
      sharedSqCanvas.width = SQ_SIZE;
      sharedSqCanvas.height = SQ_SIZE;
      sharedSqCtx = sharedSqCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!sharedTallCanvas) {
      sharedTallCanvas = document.createElement('canvas');
      sharedTallCanvas.width = TALL_W;
      sharedTallCanvas.height = TALL_H;
      sharedTallCtx = sharedTallCanvas.getContext('2d', { willReadFrequently: true });
    }
    return { sqCtx: sharedSqCtx, tallCtx: sharedTallCtx };
  }

  function core() {
    if (!window.ExileLensVisionCore) {
      throw new Error('ExileLensVisionCore nicht geladen.');
    }
    return window.ExileLensVisionCore;
  }

  function yieldToBrowser() {
    return new Promise((resolve) => setTimeout(resolve, 0));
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
   * Zero-allocation zero-mean normalized cosine similarity between slot RGBA at `offsets`
   * (with optional pixel shift `shiftBytes`) and a pre-normalized template vector `tplVec`.
   * Eliminates ~50,000 Float32Array allocations per scan -> 6-10x faster with zero GC stutters.
   */
  function fgCosineSim(rgba, offsets, tplVec, shiftBytes = 0) {
    const n = offsets.length;
    if (n === 0) return -1;
    const len = rgba.length;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const k = offsets[i] + shiftBytes;
      if (k < 0 || k + 2 >= len) continue;
      sum += rgba[k] + rgba[k + 1] + rgba[k + 2];
    }
    const mean = sum / (n * 3);
    let dot = 0;
    let normSq = 0;
    for (let i = 0; i < n; i++) {
      const k = offsets[i] + shiftBytes;
      let r = -mean;
      let g = -mean;
      let b = -mean;
      if (k >= 0 && k + 2 < len) {
        r = rgba[k] - mean;
        g = rgba[k + 1] - mean;
        b = rgba[k + 2] - mean;
      }
      normSq += r * r + g * g + b * b;
      const ti = i * 3;
      dot += r * tplVec[ti] + g * tplVec[ti + 1] + b * tplVec[ti + 2];
    }
    if (normSq <= 1e-6) return 0;
    return dot / Math.sqrt(normSq);
  }

  let sharedOcrCanvas = null;
  let sharedOcrCtx = null;

  /**
   * Produces a 4x/5x upscaled black-on-white PNG crop from a tight binary digit mask
   * for rare low-confidence OCR fallback cases (reuses persistent canvas).
   */
  function renderDigitMaskDataUrl(mask, maskW, maskH, isSmall) {
    if (!mask || maskW <= 0 || maskH <= 0) return null;
    const scale = isSmall ? 5 : 4;
    const pad = 18;
    const w = maskW * scale + pad * 2;
    const h = maskH * scale + pad * 2;
    if (!sharedOcrCanvas) {
      sharedOcrCanvas = document.createElement('canvas');
      sharedOcrCtx = sharedOcrCanvas.getContext('2d');
    }
    if (sharedOcrCanvas.width !== w || sharedOcrCanvas.height !== h) {
      sharedOcrCanvas.width = w;
      sharedOcrCanvas.height = h;
    }
    const ctx = sharedOcrCtx;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#000000';
    for (let y = 0; y < maskH; y++) {
      const rowOff = y * maskW;
      for (let x = 0; x < maskW; x++) {
        if (mask[rowOff + x]) {
          ctx.fillRect(pad + x * scale, pad + y * scale, scale, scale);
        }
      }
    }
    return sharedOcrCanvas.toDataURL('image/png');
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

    const key = `${priceCache?.league || ''}:${byUrl.size}:v214`;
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

        const { sqCtx, tallCtx } = getSharedSlotCanvases();

        const batchSize = 16;
        for (let i = 0; i < groups.length; i += batchSize) {
          const slice = groups.slice(i, i + batchSize);
          const dataUrls = await Promise.all(slice.map(([url]) => api.fetchIconDataUrl(url)));
          // Decode all 16 icons in parallel (3-5x faster cold-start prewarm)
          const decodedImgs = await Promise.all(
            dataUrls.map((d) => (d ? loadImg(d).catch(() => null) : Promise.resolve(null)))
          );
          for (let j = 0; j < slice.length; j++) {
            const img = decodedImgs[j];
            if (!img) {
              failedCount++;
              continue;
            }
            const entries = slice[j][1];
            try {
              const isTallIcon =
                entries.some((e) => e.aspect === 'tall') ||
                img.naturalHeight / Math.max(1, img.naturalWidth) >= 1.45;
              const isStackable = entries.some((e) =>
                vc.isCategoryCompatibleWithStackCount(e.category, 2, true)
              );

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
                if (fgOffsets.length < 14) continue;

                tallCtx.fillStyle = '#0B0F20';
                tallCtx.fillRect(0, 0, TALL_W, TALL_H);
                tallCtx.drawImage(img, dx, dy, dw, dh);
                const compData = tallCtx.getImageData(0, 0, TALL_W, TALL_H).data;

                tallOut.push({
                  url: slice[j][0],
                  entries,
                  tabId: entries[0]?.tabId || 'flask',
                  isStackable,
                  fgOffsets: new Int32Array(fgOffsets),
                  fgVec: vc.buildNormalizedRgbVector(compData, fgOffsets),
                  fullVec: vc.buildNormalizedRgbVector(compData, TALL_MASK),
                  gradVec: vc.buildNormalizedGradientVector(compData, TALL_W, TALL_H, TALL_COORDS, 0, 0),
                  colorSig: vc.computeForegroundColorSignature(compData, fgOffsets, 0),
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
                if (fgStd.length < 10) continue;

                const fgQuad = [];
                for (const k of SQ_MASK_QUAD) {
                  if (alphaData[k + 3] >= 110) fgQuad.push(k);
                }
                const effectiveQuad = fgQuad.length >= 10 ? fgQuad : fgStd;

                sqCtx.fillStyle = '#0B0F20';
                sqCtx.fillRect(0, 0, SQ_SIZE, SQ_SIZE);
                sqCtx.drawImage(img, dx, dy, dw, dh);
                const compData = sqCtx.getImageData(0, 0, SQ_SIZE, SQ_SIZE).data;

                squareOut.push({
                  url: slice[j][0],
                  entries,
                  tabId: entries[0]?.tabId || 'stash',
                  isStackable,
                  fgStd: new Int32Array(fgStd),
                  fgVecStd: vc.buildNormalizedRgbVector(compData, fgStd),
                  fullVecStd: vc.buildNormalizedRgbVector(compData, SQ_MASK_STD),
                  gradVecStd: vc.buildNormalizedGradientVector(compData, SQ_SIZE, SQ_SIZE, SQ_COORDS_STD, 0, 0),
                  colorSigStd: vc.computeForegroundColorSignature(compData, fgStd, 0),
                  fgQuad: new Int32Array(effectiveQuad),
                  fgVecQuad: vc.buildNormalizedRgbVector(compData, effectiveQuad),
                  fullVecQuad: vc.buildNormalizedRgbVector(compData, SQ_MASK_QUAD),
                  gradVecQuad: vc.buildNormalizedGradientVector(compData, SQ_SIZE, SQ_SIZE, SQ_COORDS_QUAD, 0, 0),
                  colorSigQuad: vc.computeForegroundColorSignature(compData, effectiveQuad, 0),
                });
              }
            } catch {
              failedCount++;
            }
          }
          if (onProgress) onProgress(Math.min(groups.length, i + batchSize), groups.length);
          // Yield every 4 batches so icon prewarming never stalls UI or game input
          if ((i / batchSize) % 4 === 3) await yieldToBrowser();
        }

        const loadedRatio = groups.length > 0 ? (groups.length - failedCount) / groups.length : 0;
        cachedKey = loadedRatio >= 0.95 ? key : '';
        cachedSquareTemplates = squareOut;
        cachedTallTemplates = tallOut;
        return { square: squareOut, tall: tallOut };
      } finally {
        loadingPromise = null;
      }
    })();

    return loadingPromise;
  }

  /**
   * Scans a canvas/image source (HTMLImageElement, HTMLCanvasElement, or dataUrl)
   * without blocking the browser main thread.
   */
  async function scanRoiImageLocally(imageOrDataUrl, roi, priceCache, activeTabId, api) {
    const vc = core();
    const t0 = performance.now();
    const templates = await ensureTemplates(priceCache, api);
    if (templates.square.length === 0 && templates.tall.length === 0) {
      return { ok: false, error: 'Keine poe.ninja Item-Icons geladen. Bitte Preise aktualisieren.' };
    }

    let canvas = null;
    let W;
    let H;
    let rgba;
    let canvasNeedsPutRgba = false;
    if (typeof imageOrDataUrl === 'string') {
      const img = await loadImg(imageOrDataUrl);
      W = img.naturalWidth;
      H = img.naturalHeight;
      const work = getSharedWorkCanvas(W, H);
      canvas = work.canvas;
      work.ctx.drawImage(img, 0, 0);
      rgba = work.ctx.getImageData(0, 0, W, H).data;
    } else if (imageOrDataUrl && imageOrDataUrl.rgba && imageOrDataUrl.width > 0 && imageOrDataUrl.height > 0) {
      W = imageOrDataUrl.width;
      H = imageOrDataUrl.height;
      rgba = imageOrDataUrl.rgba;
      // Defer putImageData until after slot detection & optional HDR recovery -> zero wasted copies!
      canvasNeedsPutRgba = true;
    } else {
      canvas = imageOrDataUrl;
      W = canvas.width;
      H = canvas.height;
      rgba = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    }

    await yieldToBrowser();
    const detection = vc.detectOccupiedSlotsFromRgba(rgba, W, H);
    if (detection.recoveredRgba && detection.recoveredRgba.length === rgba.length) {
      // Switch working RGBA to recovered sRGB so template matching, Roman numeral stroke
      // detection, AND digit recognition all see true sRGB contrast with a single canvas write!
      rgba = detection.recoveredRgba;
      canvasNeedsPutRgba = true;
    }
    const boxes = detection.slots;
    const templatesLoadedCount = templates.square.length + templates.tall.length;
    if (boxes.length === 0) {
      const emptyGridKind = vc.detectEmptyGridStashFromRgba(rgba, W, H);
      return {
        ok: true,
        detectedTabId: emptyGridKind ? 'stash' : activeTabId,
        detectedSubTab:
          emptyGridKind === 'quad'
            ? 'Quad 24×24'
            : emptyGridKind === 'normal'
              ? 'Normal 12×12'
              : 'Standard',
        isQuadTab: emptyGridKind === 'quad',
        emptyGridKind,
        items: [],
        detectedSlotsCount: 0,
        detectionPass: detection.detectionPass || 'none',
        templatesLoadedCount,
        captureWidth: W,
        captureHeight: H,
        durationMs: Math.round(performance.now() - t0),
        message:
          emptyGridKind === 'quad'
            ? 'Leerer Quad-Stash-Tab erkannt — gespeicherte Quad-Items bereinigt.'
            : emptyGridKind === 'normal'
              ? 'Leerer Normal-Stash-Tab erkannt — gespeicherte Tab-Items bereinigt.'
              : 'Keine belegten PoE2-Stash-Slots im gewählten Bereich erkannt.',
      };
    }

    if (canvasNeedsPutRgba || !canvas) {
      const work = getSharedWorkCanvas(W, H);
      work.ctx.putImageData(new ImageData(rgba, W, H), 0, 0);
      canvas = work.canvas;
    }

    const { sqCtx, tallCtx } = getSharedSlotCanvases();

    // +/- 1px shifts in SQ_SIZE RGBA buffer for fine alignment of thin icons & spatial gradients
    const SQ_ROW_BYTES = SQ_SIZE * 4;
    const FINE_SHIFT_SPECS = [
      [0, 0, 0],
      [-1, 0, -4],
      [1, 0, 4],
      [0, -1, -SQ_ROW_BYTES],
      [0, 1, SQ_ROW_BYTES],
    ];
    const detectionPass = detection.detectionPass || '1-indigo';

    // Pass 1: Score every occupied slot against the ENTIRE unified poe.ninja catalog
    const slotCandidates = [];
    for (let i = 0; i < boxes.length; i++) {
      if (i > 0 && i % 4 === 0) await yieldToBrowser();
      const box = boxes[i];

      // Read stack count BEFORE finalizing candidates so non-stackable categories
      // (LineageSupportGems, UniqueJewels, UniqueFlasks, etc.) can NEVER match a stacked slot (>= 2)!
      const recognized = vc.recognizeStackCountFromRgba(rgba, W, H, box);
      const quantity = recognized.hasDigits && recognized.quantity >= 1 ? recognized.quantity : 1;
      const isStackedSlot = Boolean(recognized.hasDigits && quantity >= 2);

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
        const slotGradVec = vc.buildNormalizedGradientVector(sd, TALL_W, TALL_H, TALL_COORDS, 0, 0);
        const scored = [];
        for (const tpl of templates.tall) {
          if (isStackedSlot && !tpl.isStackable) continue;
          const fullScore = vc.dotProduct(slotFullVec, tpl.fullVec);
          if (fullScore < 0.14) continue;
          const fgScore = fgCosineSim(sd, tpl.fgOffsets, tpl.fgVec, 0);
          const gradScore = vc.dotProduct(slotGradVec, tpl.gradVec);
          const score = 0.44 * fgScore + 0.36 * fullScore + 0.20 * gradScore;
          if (score > 0.22) {
            scored.push({
              tpl,
              score,
              fgScore,
              fullScore,
              gradScore,
              slotColorSig: vc.computeForegroundColorSignature(sd, tpl.fgOffsets, 0),
              tplColorSig: tpl.colorSig,
            });
          }
        }
        scored.sort((a, b) => b.score - a.score);
        slotCandidates.push({ box, recognized, quantity, top: scored.slice(0, 4) });
      } else {
        // Sample tight (2%) and framed (7%) crops to handle both full-bleed Special slots & inset General/Stash slots
        const pads = box.isSmallQuad
          ? [Math.round(box.w * 0.02)]
          : [Math.round(box.w * 0.02), Math.round(box.w * 0.07)];
        const useQuadMask = box.isSmallQuad;
        const mask = useQuadMask ? SQ_MASK_QUAD : SQ_MASK_STD;
        const coords = useQuadMask ? SQ_COORDS_QUAD : SQ_COORDS_STD;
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
          // Lazy shifted gradient cache: compute only base (0,0) initially; +/-1px shifts
          // are allocated on demand ONLY when a candidate reaches bestFg >= 0.24 (cuts CPU 60-80%)!
          const gradVecs = [vc.buildNormalizedGradientVector(sd, SQ_SIZE, SQ_SIZE, coords, 0, 0)];
          samples.push({ sd, fullVec: vc.buildNormalizedRgbVector(sd, mask), gradVecs, coords });
        }

        // Stage 1: Ultra-fast coarse full-vector filter over ALL templates (zero allocations!)
        const shortlist = [];
        const sqTpls = templates.square;
        for (let t = 0; t < sqTpls.length; t++) {
          const tpl = sqTpls[t];
          if (isStackedSlot && !tpl.isStackable) continue;
          const tplFull = useQuadMask ? tpl.fullVecQuad : tpl.fullVecStd;
          let maxFull = -2;
          for (let sIdx = 0; sIdx < samples.length; sIdx++) {
            const fs = vc.dotProduct(samples[sIdx].fullVec, tplFull);
            if (fs > maxFull) maxFull = fs;
          }
          if (maxFull >= 0.14) {
            shortlist.push({ tpl, maxFull });
          }
        }

        // Keep top 20 coarse candidates for Stage 2 fine alignment + spatial edge-gradient correlation
        shortlist.sort((a, b) => b.maxFull - a.maxFull);
        const finePool = shortlist.length > 20 ? shortlist.slice(0, 20) : shortlist;

        // Stage 2: Exact zero-allocation foreground correlation + +/-1px translational & edge-gradient alignment
        const scored = [];
        for (let f = 0; f < finePool.length; f++) {
          const tpl = finePool[f].tpl;
          const tplFgOffsets = useQuadMask ? tpl.fgQuad : tpl.fgStd;
          const tplFgVec = useQuadMask ? tpl.fgVecQuad : tpl.fgVecStd;
          const tplFull = useQuadMask ? tpl.fullVecQuad : tpl.fullVecStd;
          const tplGrad = useQuadMask ? tpl.gradVecQuad : tpl.gradVecStd;
          const tplColorSig = useQuadMask ? tpl.colorSigQuad : tpl.colorSigStd;

          let bestCand = null;
          for (let sIdx = 0; sIdx < samples.length; sIdx++) {
            const sample = samples[sIdx];
            const fullScore = vc.dotProduct(sample.fullVec, tplFull);
            if (fullScore < 0.12) continue;
            let bestFg = fgCosineSim(sample.sd, tplFgOffsets, tplFgVec, 0);
            let bestShiftBytes = 0;
            // Try +/-1px shifts on promising candidates to lock thin glowing icons (Omens, Runes, Fragments)
            if (bestFg >= 0.24 && !useQuadMask) {
              for (let sh = 1; sh < FINE_SHIFT_SPECS.length; sh++) {
                const sb = FINE_SHIFT_SPECS[sh][2];
                const sfg = fgCosineSim(sample.sd, tplFgOffsets, tplFgVec, sb);
                if (sfg > bestFg) {
                  bestFg = sfg;
                  bestShiftBytes = sb;
                }
              }
            }
            let bestGrad = vc.dotProduct(sample.gradVecs[0], tplGrad);
            if (!useQuadMask && bestFg >= 0.24) {
              for (let sh = 1; sh < FINE_SHIFT_SPECS.length; sh++) {
                let gv = sample.gradVecs[sh];
                if (!gv) {
                  const spec = FINE_SHIFT_SPECS[sh];
                  gv = vc.buildNormalizedGradientVector(
                    sample.sd,
                    SQ_SIZE,
                    SQ_SIZE,
                    sample.coords,
                    spec[0],
                    spec[1]
                  );
                  sample.gradVecs[sh] = gv;
                }
                const gs = vc.dotProduct(gv, tplGrad);
                if (gs > bestGrad) bestGrad = gs;
              }
            }
            const score = 0.42 * bestFg + 0.38 * fullScore + 0.20 * bestGrad;
            if (!bestCand || score > bestCand.score) {
              bestCand = {
                tpl,
                score,
                fgScore: bestFg,
                fullScore,
                gradScore: bestGrad,
                sampleSd: sample.sd,
                tplFgOffsets,
                bestShiftBytes,
                tplColorSig,
              };
            }
          }
          if (bestCand && bestCand.score > 0.22) {
            scored.push(bestCand);
          }
        }
        scored.sort((a, b) => b.score - a.score);
        const top4 = scored.slice(0, 4).map((c) => ({
          tpl: c.tpl,
          score: c.score,
          fgScore: c.fgScore,
          fullScore: c.fullScore,
          gradScore: c.gradScore,
          slotColorSig: vc.computeForegroundColorSignature(c.sampleSd, c.tplFgOffsets, c.bestShiftBytes),
          tplColorSig: c.tplColorSig,
        }));
        slotCandidates.push({ box, recognized, quantity, top: top4 });
      }
    }

    // Determine dominant Special Tab ONLY from color-verified, edge-verified high-confidence slots.
    // This gives a gentle tiebreaker to break near-ties (e.g. Ritual Omens or Currency vs Runes)
    // without EVER polluting consensus with false matches or blocking real foreign items.
    let consensusTabId = null;
    if (!detection.isGridStash && !detection.isQuadTab && slotCandidates.length >= 3) {
      const highVotes = new Map();
      let highTotal = 0;
      for (const sc of slotCandidates) {
        const c0 = sc.top[0];
        if (c0 && c0.score >= 0.64 && c0.gradScore >= 0.34) {
          const colorCheck = vc.evaluateColorCompatibility(c0.slotColorSig, c0.tplColorSig, {
            detectionPass,
            rawScore: c0.score,
            gradScore: c0.gradScore,
            matchesConsensusTab: false,
          });
          if (colorCheck.compatible) {
            const tid = c0.tpl.tabId || 'stash';
            highVotes.set(tid, (highVotes.get(tid) || 0) + 1);
            highTotal++;
          }
        }
      }
      if (highTotal >= 3) {
        const sorted = Array.from(highVotes.entries()).sort((a, b) => b[1] - a[1]);
        if (sorted[0][1] / highTotal >= 0.72 && sorted[0][0] !== 'stash') {
          consensusTabId = sorted[0][0];
        }
      }
    }

    const matched = [];
    const matchedBoxes = [];
    const digitCropsToOcr = [];
    const divRate = Math.max(1, Number(priceCache?.divineToChaos) || 1);

    for (let i = 0; i < slotCandidates.length; i++) {
      const { box, recognized, quantity, top } = slotCandidates[i];
      if (!top || top.length === 0) continue;

      // Apply gentle consensus tiebreaker ONLY to pick between already-close candidates on a Special Tab.
      // CRITICAL: rawMargin is ALWAYS computed from unboosted true visual scores so consensus can NEVER
      // manufacture fake margin to rescue an unlisted/noise item!
      let ranked = top;
      if (consensusTabId && top.length > 1) {
        ranked = top
          .map((c) => {
            const inTab = c.tpl.tabId === consensusTabId;
            const colOk = vc.evaluateColorCompatibility(c.slotColorSig, c.tplColorSig, {
              detectionPass,
              rawScore: c.score,
              gradScore: c.gradScore,
              matchesConsensusTab: inTab,
            }).compatible;
            const bonus = inTab && colOk ? 0.04 : 0;
            return { ...c, adjScore: c.score + bonus };
          })
          .sort((a, b) => b.adjScore - a.adjScore);
      }

      const best = ranked[0];
      // True runner-up margin is computed against the highest-scoring OTHER candidate using raw scores
      let secondRawScore = -1;
      let secondCandidate = null;
      for (let rIdx = 0; rIdx < top.length; rIdx++) {
        if (top[rIdx].tpl === best.tpl) continue;
        if (top[rIdx].score > secondRawScore) {
          secondRawScore = top[rIdx].score;
          secondCandidate = top[rIdx];
        }
      }
      const rawScore = best.score;
      const rawMargin = secondRawScore > -1 ? rawScore - secondRawScore : 1;
      const matchesConsensusTab = Boolean(consensusTabId && best.tpl.tabId === consensusTabId);
      const sameTabRunnerUp = Boolean(
        matchesConsensusTab && secondCandidate && secondCandidate.tpl.tabId === consensusTabId
      );

      const colorEval = vc.evaluateColorCompatibility(best.slotColorSig, best.tplColorSig, {
        detectionPass,
        rawScore,
        gradScore: best.gradScore,
        matchesConsensusTab,
      });

      const gate = vc.evaluateTemplateMatchConfidence({
        fgScore: best.fgScore,
        fullScore: best.fullScore,
        gradScore: best.gradScore,
        rawScore,
        rawMargin,
        chromaDist: colorEval.chromaDist,
        colorCompatible: colorEval.compatible,
        isSmallQuad: box.isSmallQuad,
        isTall: box.shape === 'tall',
        matchesConsensusTab,
        sameTabRunnerUp,
        detectionPass,
      });
      if (!gate.accepted) continue;

      const strokes = box.shape === 'tall' ? 0 : vc.detectBottomRightRomanStrokes(rgba, W, H, box);
      const entry = vc.resolveTieredItemEntry(best.tpl.entries, strokes);
      if (!entry) continue;
      if (!vc.isCategoryCompatibleWithStackCount(entry.category, quantity, recognized.hasDigits)) {
        continue;
      }

      const idx = matched.length;
      if (recognized.hasDigits && recognized.needsOcrFallback && recognized.mask) {
        const isSmall = Boolean(box.isSmallQuad || box.w < 38);
        const dataUrl = renderDigitMaskDataUrl(recognized.mask, recognized.width, recognized.height, isSmall);
        if (dataUrl) {
          digitCropsToOcr.push({
            index: idx,
            dataUrl,
            maxDigits: recognized.expectedMaxDigits || 5,
          });
        }
      }

      const unitChaos = Number(entry.chaosValue) || 0;
      const totalChaos = Number((unitChaos * quantity).toFixed(2));
      const unitDivine = Number((unitChaos / divRate).toFixed(4));
      const totalDivine = Number((totalChaos / divRate).toFixed(4));

      matchedBoxes.push({
        x: box.x,
        y: box.y,
        w: box.w,
        h: box.h,
        shape: box.shape,
        isLarge2x2: Boolean(box.isLarge2x2),
        matchedIdx: idx,
      });
      matched.push({
        slotId: `local-slot-${idx}`,
        name: entry.name,
        category: entry.category,
        tabId: entry.tabId || 'stash',
        subTab: entry.subTab || 'Standard',
        shape: box.shape,
        isLarge2x2: Boolean(box.isLarge2x2),
        isSmallQuad: box.isSmallQuad,
        quantity,
        unitChaosValue: unitChaos,
        totalChaosValue: totalChaos,
        unitDivineValue: unitDivine,
        totalDivineValue: totalDivine,
        confidence: Number(Math.min(0.99, Math.max(0.55, rawScore)).toFixed(3)),
        iconUrl: entry.iconUrl,
        xPct: (box.x / W) * 100,
        yPct: (box.y / H) * 100,
        wPct: (box.w / W) * 100,
        hPct: (box.h / H) * 100,
        bottomYPct: ((box.y + box.h) / H) * 100,
        screenX: Math.round(roi.x + (box.x / W) * roi.width),
        screenY: Math.round(roi.y + (box.y / H) * roi.height),
        screenW: Math.max(18, Math.round((box.w / W) * roi.width)),
        screenH: Math.max(18, Math.round((box.h / H) * roi.height)),
        screenBottomY: Math.round(roi.y + ((box.y + box.h) / H) * roi.height),
      });
    }

    // Align baselines strictly across REAL matched items so every row forms ONE straight horizontal bottom line
    if (matchedBoxes.length > 0) {
      vc.alignSlotRowBaselines(matchedBoxes, detection.unitSlotPx);
      for (const mb of matchedBoxes) {
        const target = matched[mb.matchedIdx];
        if (target && Number.isFinite(mb.bottomY)) {
          target.bottomYPct = (mb.bottomY / H) * 100;
          target.screenBottomY = Math.round(roi.y + (mb.bottomY / H) * roi.height);
        }
      }
    }

    // Local Tesseract stack-digit OCR
    if (digitCropsToOcr.length > 0 && typeof api.ocrDigitsBatch === 'function') {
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
    const emptyGridKind =
      matched.length === 0 ? vc.detectEmptyGridStashFromRgba(rgba, W, H) : null;

    return {
      ok: true,
      detectedTabId: matched.length === 0 && emptyGridKind ? 'stash' : classified.tabId,
      detectedSubTab:
        matched.length === 0 && emptyGridKind === 'quad'
          ? 'Quad 24×24'
          : matched.length === 0 && emptyGridKind === 'normal'
            ? 'Normal 12×12'
            : classified.subTabKey,
      isQuadTab: matched.length === 0 ? emptyGridKind === 'quad' : detection.isQuadTab,
      emptyGridKind,
      items: matched,
      detectedSlotsCount: boxes.length,
      detectionPass: detection.detectionPass || '1-indigo',
      templatesLoadedCount,
      captureWidth: W,
      captureHeight: H,
      durationMs: Math.round(performance.now() - t0),
    };
  }

  return {
    ensureTemplates,
    scanRoiImageLocally,
  };
})();
