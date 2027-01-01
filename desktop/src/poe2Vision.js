/**
 * ExileLens — 100% Local PoE2 Stash & Ritual Vision Engine (Electron Renderer).
 * Delegates all geometry, slot detection, row-baseline alignment & tab classification
 * directly to window.ExileLensVisionCore (zero duplicated code).
 *
 * Ultra-fast 2-stage coarse-to-fine matcher:
 * - Zero-allocation inner foreground cosine similarity (eliminates GC pauses)
 * - 7 exact aspect-matched template buckets (1x1 square, 2x2 square2x2, 2x1 wide Belts,
 *   1x2 tall Flasks, 1x3/1x4 tallNarrow Wands, 2x3 Body Armours, 2x4 2H Weapons)
 * - Full-icon unmasked matching for unstacked Ritual Omens & Uniques + crimson de-tint pass
 * - +/-1px translational fine alignment on top shortlist (snaps thin Omens/Runes/Fragments/Uniques)
 * - Cooperative yields every 4 slots so Chromium never stalls input/compositing
 */
window.ExileLensVision = (() => {
  const SQ_SIZE = 24;

  // Mask for standard Stash square slots (excludes top-left stack digits & bottom-right Roman II/III)
  const SQ_MASK_STD = [];
  const SQ_COORDS_STD = [];
  // Mask for small Quad Tab slots (stack digits cover a wider fraction of top-left corner)
  const SQ_MASK_QUAD = [];
  const SQ_COORDS_QUAD = [];
  // Full-icon mask for unstacked Ritual Omens & 1x1 / 2x2 Uniques:
  // excludes the 4 tiny corner filigree triangles (PoE2 Ritual orange Unique corner brackets!)
  // so every 1x1 Ring/Amulet & 2x2 Unique matches its clean web.poecdn.com artwork!
  const SQ_MASK_FULL = [];
  const SQ_COORDS_FULL = [];
  for (let y = 1; y < SQ_SIZE - 1; y++) {
    for (let x = 1; x < SQ_SIZE - 1; x++) {
      const k = (y * SQ_SIZE + x) * 4;
      const inCornerBracket =
        x + y <= 5 ||
        SQ_SIZE - 1 - x + y <= 5 ||
        x + (SQ_SIZE - 1 - y) <= 5 ||
        SQ_SIZE - 1 - x + (SQ_SIZE - 1 - y) <= 5;
      if (!inCornerBracket) {
        SQ_MASK_FULL.push(k);
        SQ_COORDS_FULL.push([x, y]);
      }
      if (x >= 16 && y >= 16) continue; // Roman numeral II / III corner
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

  function buildRectMask(w, h) {
    const mask = [];
    const coords = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const inCornerBracket =
          x + y <= 4 ||
          w - 1 - x + y <= 4 ||
          x + (h - 1 - y) <= 4 ||
          w - 1 - x + (h - 1 - y) <= 4;
        if (inCornerBracket) continue;
        mask.push((y * w + x) * 4);
        coords.push([x, y]);
      }
    }
    return { w, h, mask, coords };
  }

  // Aspect-matched template specs for all non-square PoE2 item shapes
  const RECT_SPECS = {
    wide: buildRectMask(34, 18),       // 2x1 Belts (Headhunter, Mageblood, etc.) & 3x1/4x1 Relics
    tall: buildRectMask(18, 32),       // 1x2 Flasks & 1x2 Weapons
    tallNarrow: buildRectMask(14, 34), // 1x3 Wands, Sceptres, Daggers
    tall1x4: buildRectMask(12, 36),    // 1x4 Spears, Tall Wands, Quivers
    tall2x3: buildRectMask(20, 30),    // 2x3 Body Armours, Medium Shields/Weapons
    tall2x4: buildRectMask(18, 34),    // 2x4 Two-Handed Weapons, Bows, Staves
  };

  let cachedKey = '';
  let cachedBuckets = null;
  let loadingPromise = null;
  let refillGeneration = 0;

  // Persistent reusable canvases eliminate per-scan DOM allocations & GC churn
  let sharedWorkCanvas = null;
  let sharedWorkCtx = null;
  let sharedSqCanvas = null;
  let sharedSqCtx = null;
  const sharedRectCtxs = {};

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

  function getSharedSqCtx() {
    if (!sharedSqCanvas) {
      sharedSqCanvas = document.createElement('canvas');
      sharedSqCanvas.width = SQ_SIZE;
      sharedSqCanvas.height = SQ_SIZE;
      sharedSqCtx = sharedSqCanvas.getContext('2d', { willReadFrequently: true });
    }
    return sharedSqCtx;
  }

  function getSharedRectCtx(shapeKey) {
    if (!sharedRectCtxs[shapeKey]) {
      const spec = RECT_SPECS[shapeKey];
      const c = document.createElement('canvas');
      c.width = spec.w;
      c.height = spec.h;
      sharedRectCtxs[shapeKey] = c.getContext('2d', { willReadFrequently: true });
    }
    return sharedRectCtxs[shapeKey];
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

  /**
   * Neutralizes PoE2 Ritual's red "cannot afford" overlay tint on crimson Ritual slots
   * (e.g. Headhunter, Mageblood, expensive >1d Omens) so both RGB template vectors and
   * foreground chromaticity match the true poe.ninja icon artwork cleanly.
   */
  function deTintCrimsonSlotRgba(sd) {
    const out = new Uint8ClampedArray(sd.length);
    for (let i = 0; i < sd.length; i += 4) {
      const r = sd[i];
      const g = sd[i + 1];
      const b = sd[i + 2];
      // Replace dark crimson slot background with neutral PoE2 indigo slot background
      if (r >= g + 10 && r >= b + 10 && r <= 125 && g <= 48 && b <= 48) {
        out[i] = 11;
        out[i + 1] = 15;
        out[i + 2] = 32;
      } else {
        // Gently pull back excess red tint on foreground art while restoring green/blue contrast
        const excessR = Math.max(0, r - Math.max(g, b));
        out[i] = Math.max(0, Math.min(255, Math.round(r - excessR * 0.38)));
        out[i + 1] = Math.max(0, Math.min(255, Math.round(g * 1.18)));
        out[i + 2] = Math.max(0, Math.min(255, Math.round(b * 1.24)));
      }
      out[i + 3] = 255;
    }
    return out;
  }

  /**
   * Stronger multiplicative inverse of PoE2's red unaffordable Ritual tint so blue/cyan/silver
   * Omens, Rings, Currencies, and Uniques recover their true RGB balance.
   */
  function deTintCrimsonSlotStrongRgba(rgba) {
    const out = new Uint8ClampedArray(rgba.length);
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const isCrimsonBg = r >= g + 9 && r >= b + 9 && r >= g * 1.35 && r >= b * 1.35 && r <= 172 && g <= 74 && b <= 74;
      if (isCrimsonBg) {
        out[i] = 11;
        out[i + 1] = 15;
        out[i + 2] = 32;
      } else {
        out[i] = Math.max(0, Math.min(255, Math.round(r * 0.85)));
        out[i + 1] = Math.max(0, Math.min(255, Math.round(g * 1.52)));
        out[i + 2] = Math.max(0, Math.min(255, Math.round(b * 1.62)));
      }
      out[i + 3] = 255;
    }
    return out;
  }

  /**
   * Neutralizes PoE2's deferred amber/gold Ritual slot background to dark navy.
   */
  function deTintAmberSlotRgba(rgba) {
    const out = new Uint8ClampedArray(rgba.length);
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const isAmberBg = r >= 24 && r <= 148 && g >= 16 && g <= 112 && b <= 46 && r >= b + 14 && g >= b + 8;
      if (isAmberBg) {
        out[i] = 11;
        out[i + 1] = 15;
        out[i + 2] = 32;
      } else {
        out[i] = Math.max(0, Math.min(255, Math.round(r * 0.94)));
        out[i + 1] = Math.max(0, Math.min(255, Math.round(g * 0.98)));
        out[i + 2] = Math.max(0, Math.min(255, Math.round(b * 1.24)));
      }
      out[i + 3] = 255;
    }
    return out;
  }

  function buildRitualTintVariants(rawSd, slotTint, mode) {
    if (mode !== 'ritual') return [rawSd];
    if (slotTint === 'crimson') {
      return [rawSd, deTintCrimsonSlotRgba(rawSd), deTintCrimsonSlotStrongRgba(rawSd)];
    }
    if (slotTint === 'amber') {
      return [rawSd, deTintAmberSlotRgba(rawSd)];
    }
    return [rawSd];
  }

  let sharedOcrCanvas = null;
  let sharedOcrCtx = null;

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
    const norm = url.replace('https://web.poecdn.com//gen/image/', 'https://web.poecdn.com/gen/image/');
    return (
      norm.startsWith('https://assets.poe.ninja/poe2/items/') ||
      norm.startsWith('https://web.poecdn.com/gen/image/')
    );
  }

  function resolveTemplateBucket(entries, img) {
    const first = entries[0] || {};
    const explicit = entries.find((e) => e.aspect && e.aspect !== 'auto')?.aspect || first.aspect || '';
    const gw = Number(first.gridW) || 0;
    const gh = Number(first.gridH) || 0;
    if (explicit === 'wide' || (gw >= 2 && gh === 1)) return 'wide';
    if (explicit === 'tall1x4' || (gw === 1 && gh >= 4)) return 'tall1x4';
    if (explicit === 'tallNarrow' || (gw === 1 && gh === 3)) return 'tallNarrow';
    if (explicit === 'tall2x3' || (gw === 2 && gh === 3)) return 'tall2x3';
    if (explicit === 'tall2x4' || (gw === 2 && gh >= 4)) return 'tall2x4';
    if (explicit === 'tall' || (gw === 1 && gh === 2)) return 'tall';
    if (gw === 2 && gh === 2) return 'square2x2';

    const nw = Math.max(1, img.naturalWidth || 1);
    const nh = Math.max(1, img.naturalHeight || 1);
    const ar = nw / nh;
    if (ar >= 1.55) return 'wide';
    if (ar <= 0.30) return 'tall1x4';
    if (ar <= 0.42) return 'tallNarrow';
    if (ar <= 0.60) return 'tall';
    if (ar <= 0.78) return 'tall2x3';
    return 'square';
  }

  function categoryPriority(entries) {
    const cat = String(entries?.[0]?.category || '').toLowerCase();
    if (cat === 'currency') return 0;
    if (cat === 'ritual' || cat === 'omens') return 1;
    if (cat === 'uniqueaccessories') return 2;
    if (cat === 'fragments' || cat === 'breach' || cat === 'delirium' || cat === 'essences') return 3;
    if (cat === 'uniquearmours' || cat === 'uniqueweapons') return 5;
    return 4;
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

    const key = `${priceCache?.league || ''}:${byUrl.size}:${priceCache?.catalogFingerprint || ''}:v225`;
    if (cachedKey === key && cachedBuckets && cachedBuckets.totalCount > 0) {
      return cachedBuckets;
    }
    if (loadingPromise) return loadingPromise;

    const myRefillGen = ++refillGeneration;
    loadingPromise = (async () => {
      try {
        const groups = Array.from(byUrl.entries()).sort(
          (a, b) => categoryPriority(a[1]) - categoryPriority(b[1])
        );
        const buckets = {
          square: [],
          squareUnique: [],
          square2x2: [],
          wide: [],
          tall: [],
          tallNarrow: [],
          tall1x4: [],
          tall2x3: [],
          tall2x4: [],
          totalCount: 0,
        };
        let failedCount = 0;
        const retryQueue = [];
        const stillFailed = [];

        const sqCtx = getSharedSqCtx();
        const batchSize = 18;

        const processBatch = async (slice, allowQueueRetry) => {
          const dataUrls = await Promise.all(slice.map(([url]) => api.fetchIconDataUrl(url)));
          const decodedImgs = await Promise.all(
            dataUrls.map((d) => (d ? loadImg(d).catch(() => null) : Promise.resolve(null)))
          );
          for (let j = 0; j < slice.length; j++) {
            const img = decodedImgs[j];
            if (!img) {
              if (allowQueueRetry) {
                retryQueue.push(slice[j]);
              } else {
                failedCount++;
                stillFailed.push(slice[j]);
              }
              continue;
            }
            const url = slice[j][0];
            const entries = slice[j][1];
            try {
              const bucketName = resolveTemplateBucket(entries, img);
              const isStackable = entries.some((e) =>
                vc.isCategoryCompatibleWithStackCount(e.category, 2, true)
              );
              const isOmen = entries.some(
                (e) =>
                  String(e.category || '').toLowerCase() === 'ritual' ||
                  String(e.category || '').toLowerCase() === 'omens' ||
                  String(e.name || '').toLowerCase().startsWith('omen of ')
              );
              const primaryCategory = String(entries[0]?.category || '');
              const isUnique = primaryCategory.toLowerCase().startsWith('unique');

              if (bucketName === 'square' || bucketName === 'square2x2') {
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

                const fgFull = [];
                for (const k of SQ_MASK_FULL) {
                  if (alphaData[k + 3] >= 100) fgFull.push(k);
                }
                if (fgFull.length < 10) continue;

                const fgStd = [];
                for (const k of SQ_MASK_STD) {
                  if (alphaData[k + 3] >= 110) fgStd.push(k);
                }
                const effectiveStd = fgStd.length >= 10 ? fgStd : fgFull;

                const fgQuad = [];
                for (const k of SQ_MASK_QUAD) {
                  if (alphaData[k + 3] >= 110) fgQuad.push(k);
                }
                const effectiveQuad = fgQuad.length >= 10 ? fgQuad : effectiveStd;

                sqCtx.fillStyle = '#0B0F20';
                sqCtx.fillRect(0, 0, SQ_SIZE, SQ_SIZE);
                sqCtx.drawImage(img, dx, dy, dw, dh);
                const compData = sqCtx.getImageData(0, 0, SQ_SIZE, SQ_SIZE).data;

                const tplObj = {
                  url,
                  entries,
                  tabId: entries[0]?.tabId || 'stash',
                  category: primaryCategory,
                  isStackable,
                  isOmen,
                  isUnique,
                  fgStd: new Int32Array(effectiveStd),
                  fgVecStd: vc.buildNormalizedRgbVector(compData, effectiveStd),
                  fullVecStd: vc.buildNormalizedRgbVector(compData, SQ_MASK_STD),
                  gradVecStd: vc.buildNormalizedGradientVector(compData, SQ_SIZE, SQ_SIZE, SQ_COORDS_STD, 0, 0),
                  colorSigStd: vc.computeForegroundColorSignature(compData, effectiveStd, 0),
                  fgQuad: new Int32Array(effectiveQuad),
                  fgVecQuad: vc.buildNormalizedRgbVector(compData, effectiveQuad),
                  fullVecQuad: vc.buildNormalizedRgbVector(compData, SQ_MASK_QUAD),
                  gradVecQuad: vc.buildNormalizedGradientVector(compData, SQ_SIZE, SQ_SIZE, SQ_COORDS_QUAD, 0, 0),
                  colorSigQuad: vc.computeForegroundColorSignature(compData, effectiveQuad, 0),
                  fgFull: new Int32Array(fgFull),
                  fgVecFull: vc.buildNormalizedRgbVector(compData, fgFull),
                  fullVecFull: vc.buildNormalizedRgbVector(compData, SQ_MASK_FULL),
                  gradVecFull: vc.buildNormalizedGradientVector(compData, SQ_SIZE, SQ_SIZE, SQ_COORDS_FULL, 0, 0),
                  colorSigFull: vc.computeForegroundColorSignature(compData, fgFull, 0),
                };

                buckets[bucketName].push(tplObj);
                if (bucketName === 'square' && isUnique) {
                  buckets.squareUnique.push(tplObj);
                }
                // Keep 2x2 icons out of 1x1 Stash square matching to preserve 100% Stash precision,
                // while square2x2 matches all 2x2 Ritual/Stash armor slots cleanly!
                buckets.totalCount++;
              } else {
                const spec = RECT_SPECS[bucketName];
                const rCtx = getSharedRectCtx(bucketName);
                const sc = Math.min(
                  (spec.w - 2) / Math.max(1, img.naturalWidth),
                  (spec.h - 2) / Math.max(1, img.naturalHeight)
                );
                const dw = img.naturalWidth * sc;
                const dh = img.naturalHeight * sc;
                const dx = (spec.w - dw) / 2;
                const dy = (spec.h - dh) / 2;

                rCtx.clearRect(0, 0, spec.w, spec.h);
                rCtx.drawImage(img, dx, dy, dw, dh);
                const alphaData = rCtx.getImageData(0, 0, spec.w, spec.h).data;
                const fgOffsets = [];
                for (const k of spec.mask) {
                  if (alphaData[k + 3] >= 95) fgOffsets.push(k);
                }
                if (fgOffsets.length < 12) continue;

                rCtx.fillStyle = '#0B0F20';
                rCtx.fillRect(0, 0, spec.w, spec.h);
                rCtx.drawImage(img, dx, dy, dw, dh);
                const compData = rCtx.getImageData(0, 0, spec.w, spec.h).data;

                buckets[bucketName].push({
                  url,
                  entries,
                  tabId: entries[0]?.tabId || 'stash',
                  category: primaryCategory,
                  isStackable,
                  isOmen,
                  isUnique,
                  fgOffsets: new Int32Array(fgOffsets),
                  fgVec: vc.buildNormalizedRgbVector(compData, fgOffsets),
                  fullVec: vc.buildNormalizedRgbVector(compData, spec.mask),
                  gradVec: vc.buildNormalizedGradientVector(compData, spec.w, spec.h, spec.coords, 0, 0),
                  colorSig: vc.computeForegroundColorSignature(compData, fgOffsets, 0),
                });
                buckets.totalCount++;
              }
            } catch {
              failedCount++;
            }
          }
        };

        for (let i = 0; i < groups.length; i += batchSize) {
          await processBatch(groups.slice(i, i + batchSize), true);
          if (onProgress) onProgress(Math.min(groups.length, i + batchSize), groups.length);
          if ((i / batchSize) % 3 === 2) await yieldToBrowser();
        }

        // Gentle second pass for any web.poecdn.com icons that hit transient rate limits
        if (retryQueue.length > 0) {
          for (let r = 0; r < retryQueue.length; r += 6) {
            await processBatch(retryQueue.slice(r, r + 6), false);
            await yieldToBrowser();
          }
        }

        const loadedRatio = groups.length > 0 ? (groups.length - failedCount) / groups.length : 0;
        cachedKey = loadedRatio >= 0.95 ? key : '';
        cachedBuckets = buckets;

        // Non-blocking gentle background refill for any rate-limited web.poecdn.com Unique icons
        // so zero Unique templates stay permanently missing after a cold-start 429 burst!
        if (stillFailed.length > 0) {
          const pendingRefill = stillFailed.slice();
          setTimeout(async () => {
            for (let k = 0; k < pendingRefill.length; k += 3) {
              if (myRefillGen !== refillGeneration || cachedBuckets !== buckets) return;
              try {
                await processBatch(pendingRefill.slice(k, k + 3), false);
              } catch {
                // ignore transient network errors during background refill
              }
              await new Promise((res) => setTimeout(res, 220));
            }
          }, 900);
        }

        return buckets;
      } finally {
        loadingPromise = null;
      }
    })();

    return loadingPromise;
  }

  /**
   * Matches a rectangular multi-cell slot ('wide', 'tall', 'tallNarrow', 'tall2x3', 'tall2x4')
   * against its exact aspect-matched template bucket, including optional crimson de-tint pass
   * and +/-1px translational fine alignment.
   */
  function matchRectSlot(canvas, box, shapeKey, bucket, isStackedSlot, vc, mode = 'stash') {
    if (!bucket || bucket.length === 0) return [];
    const spec = RECT_SPECS[shapeKey];
    const rCtx = getSharedRectCtx(shapeKey);
    const pads = mode === 'ritual' ? [0, 0.04] : [0.02, 0.06];
    const samples = [];

    for (const pFrac of pads) {
      const padX = pFrac === 0 ? 0 : Math.max(1, Math.round(box.w * pFrac));
      const padY = pFrac === 0 ? 0 : Math.max(1, Math.round(box.h * pFrac));
      const srcW = Math.max(1, box.w - padX * 2);
      const srcH = Math.max(1, box.h - padY * 2);
      // Use the EXACT same aspect-preserving letterbox framing as ensureTemplates() so
      // 2x1 Belts, 1x3/1x4 Wands/Spears, 2x3 Armours, and 2x4 Weapons NEVER suffer stretch distortion!
      const sc = Math.min((spec.w - 2) / srcW, (spec.h - 2) / srcH);
      const dw = srcW * sc;
      const dh = srcH * sc;
      const dx = (spec.w - dw) / 2;
      const dy = (spec.h - dh) / 2;
      rCtx.fillStyle = '#0B0F20';
      rCtx.fillRect(0, 0, spec.w, spec.h);
      rCtx.drawImage(canvas, box.x + padX, box.y + padY, srcW, srcH, dx, dy, dw, dh);
      const rawSd = rCtx.getImageData(0, 0, spec.w, spec.h).data;
      const variants = buildRitualTintVariants(rawSd, box.slotTint, mode);
      for (const sd of variants) {
        samples.push({
          sd,
          fullVec: vc.buildNormalizedRgbVector(sd, spec.mask),
          gradVecs: [vc.buildNormalizedGradientVector(sd, spec.w, spec.h, spec.coords, 0, 0)],
        });
      }
    }

    const rowBytes = spec.w * 4;
    const shiftSpecs = [
      [0, 0, 0],
      [-1, 0, -4],
      [1, 0, 4],
      [0, -1, -rowBytes],
      [0, 1, rowBytes],
    ];

    const shortlist = [];
    for (let t = 0; t < bucket.length; t++) {
      const tpl = bucket[t];
      if (isStackedSlot && !tpl.isStackable) continue;
      let maxRank = -2;
      for (let s = 0; s < samples.length; s++) {
        const fs = vc.dotProduct(samples[s].fullVec, tpl.fullVec);
        let rank = fs;
        if (mode === 'ritual' && fs >= 0.08) {
          const gs = vc.dotProduct(samples[s].gradVecs[0], tpl.gradVec);
          const blended = 0.55 * fs + 0.45 * gs;
          if (blended > rank) rank = blended;
        }
        if (rank > maxRank) maxRank = rank;
      }
      if (maxRank >= 0.11) shortlist.push({ tpl, maxFull: maxRank });
    }
    shortlist.sort((a, b) => b.maxFull - a.maxFull);
    const fineLimit = mode === 'ritual' ? 40 : 18;
    const finePool = shortlist.length > fineLimit ? shortlist.slice(0, fineLimit) : shortlist;

    const scored = [];
    for (let f = 0; f < finePool.length; f++) {
      const tpl = finePool[f].tpl;
      let bestCand = null;
      for (let s = 0; s < samples.length; s++) {
        const sample = samples[s];
        const fullScore = vc.dotProduct(sample.fullVec, tpl.fullVec);
        if (fullScore < 0.10) continue;
        let bestFg = fgCosineSim(sample.sd, tpl.fgOffsets, tpl.fgVec, 0);
        let bestShiftBytes = 0;
        if (bestFg >= 0.22) {
          for (let sh = 1; sh < shiftSpecs.length; sh++) {
            const sb = shiftSpecs[sh][2];
            const sfg = fgCosineSim(sample.sd, tpl.fgOffsets, tpl.fgVec, sb);
            if (sfg > bestFg) {
              bestFg = sfg;
              bestShiftBytes = sb;
            }
          }
        }
        let bestGrad = vc.dotProduct(sample.gradVecs[0], tpl.gradVec);
        if (bestFg >= 0.22) {
          for (let sh = 1; sh < shiftSpecs.length; sh++) {
            let gv = sample.gradVecs[sh];
            if (!gv) {
              gv = vc.buildNormalizedGradientVector(
                sample.sd,
                spec.w,
                spec.h,
                spec.coords,
                shiftSpecs[sh][0],
                shiftSpecs[sh][1]
              );
              sample.gradVecs[sh] = gv;
            }
            const gs = vc.dotProduct(gv, tpl.gradVec);
            if (gs > bestGrad) bestGrad = gs;
          }
        }
        const score = 0.44 * bestFg + 0.36 * fullScore + 0.20 * bestGrad;
        if (!bestCand || score > bestCand.score) {
          bestCand = {
            tpl,
            score,
            fgScore: bestFg,
            fullScore,
            gradScore: bestGrad,
            sampleSd: sample.sd,
            bestShiftBytes,
          };
        }
      }
      if (bestCand && bestCand.score > 0.20) {
        scored.push(bestCand);
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 4).map((c) => ({
      tpl: c.tpl,
      score: c.score,
      fgScore: c.fgScore,
      fullScore: c.fullScore,
      gradScore: c.gradScore,
      slotColorSig: vc.computeForegroundColorSignature(c.sampleSd, c.tpl.fgOffsets, c.bestShiftBytes),
      tplColorSig: c.tpl.colorSig,
    }));
  }

  /**
   * Scans a canvas/image source (HTMLImageElement, HTMLCanvasElement, {rgba,width,height}, or dataUrl)
   * without blocking the browser main thread.
   * Supports `options = { mode: 'stash' | 'ritual', preDetected }`.
   */
  async function scanRoiImageLocally(imageOrDataUrl, roi, priceCache, activeTabId, api, options = {}) {
    const vc = core();
    const t0 = performance.now();
    const mode = options?.mode === 'ritual' ? 'ritual' : 'stash';
    const templates = await ensureTemplates(priceCache, api);
    if (!templates || templates.totalCount === 0) {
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
      canvasNeedsPutRgba = true;
    } else {
      canvas = imageOrDataUrl;
      W = canvas.width;
      H = canvas.height;
      rgba = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    }

    await yieldToBrowser();
    const detection =
      options?.preDetected && Array.isArray(options.preDetected.slots)
        ? options.preDetected
        : mode === 'ritual'
          ? vc.detectRitualSlotsFromRgba(rgba, W, H)
          : vc.detectOccupiedSlotsFromRgba(rgba, W, H);

    if (detection.recoveredRgba && detection.recoveredRgba.length === rgba.length) {
      rgba = detection.recoveredRgba;
      canvasNeedsPutRgba = true;
    }
    const boxes = detection.slots;
    const templatesLoadedCount = templates.totalCount;
    if (boxes.length === 0) {
      const emptyGridKind = mode === 'ritual' ? null : vc.detectEmptyGridStashFromRgba(rgba, W, H);
      return {
        ok: true,
        detectedTabId: mode === 'ritual' ? 'ritual' : emptyGridKind ? 'stash' : activeTabId,
        detectedSubTab:
          mode === 'ritual'
            ? 'Ritual Altar'
            : emptyGridKind === 'quad'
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
          mode === 'ritual'
            ? 'Keine belegten Ritual-Slots erkannt.'
            : emptyGridKind === 'quad'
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

    const sqCtx = getSharedSqCtx();
    const SQ_ROW_BYTES = SQ_SIZE * 4;
    const FINE_SHIFT_SPECS = [
      [0, 0, 0],
      [-1, 0, -4],
      [1, 0, 4],
      [0, -1, -SQ_ROW_BYTES],
      [0, 1, SQ_ROW_BYTES],
    ];
    const detectionPass = detection.detectionPass || '1-indigo';

    const slotCandidates = [];
    for (let i = 0; i < boxes.length; i++) {
      if (i > 0 && i % 4 === 0) await yieldToBrowser();
      const box = boxes[i];

      const isRectShape = Boolean(RECT_SPECS[box.shape]);
      const recognized = isRectShape
        ? { hasDigits: false, quantity: 1 }
        : vc.recognizeStackCountFromRgba(rgba, W, H, box);
      const quantity = recognized.hasDigits && recognized.quantity >= 1 ? recognized.quantity : 1;
      const isStackedSlot = Boolean(recognized.hasDigits && quantity >= 2);
      const filigree = vc.detectUniqueCornerFiligreeFromRgba(rgba, W, H, box);
      const hasUniqueFiligree = Boolean(filigree?.isUniqueFiligree);
      const skipUniqueTemplates = Boolean(recognized.hasDigits && !hasUniqueFiligree);

      if (isRectShape) {
        const bucket = templates[box.shape] || [];
        let top = matchRectSlot(canvas, box, box.shape, bucket, isStackedSlot, vc, mode);
        // In Ritual, slight unitPx variance can land a 2x4 Weapon in tall2x3 or a 1x3 Wand in tall;
        // check the single adjacent shape bucket whenever the primary score is weak.
        if (mode === 'ritual' && (!top[0] || top[0].score < 0.58)) {
          const adjMap = {
            tall2x3: ['tall2x4'],
            tall2x4: ['tall2x3', 'tall1x4'],
            tall: ['tallNarrow'],
            tallNarrow: ['tall1x4', 'tall'],
            tall1x4: ['tallNarrow', 'tall2x4'],
          };
          const adjShapes = adjMap[box.shape] || [];
          for (const adjShape of adjShapes) {
            if (templates[adjShape]?.length) {
              const adjTop = matchRectSlot(canvas, box, adjShape, templates[adjShape], isStackedSlot, vc, mode);
              if (adjTop[0] && (!top[0] || adjTop[0].score > top[0].score + 0.025)) {
                top = adjTop;
              }
            }
          }
        }
        slotCandidates.push({ box, recognized, quantity, hasUniqueFiligree, top });
      } else {
        const useQuadMask = Boolean(box.isSmallQuad);
        // In Ritual, score BOTH Full (clean unstacked icons) AND Std (protects against top-left '1' Omen digits
        // and orange Unique corner brackets) on ALL square 1x1 & 2x2 slots!
        const dualRitualMasks = !useQuadMask && mode === 'ritual';
        const useFullMask = !useQuadMask && mode === 'ritual' && (!recognized.hasDigits || box.isLarge2x2);
        const mask = useQuadMask ? SQ_MASK_QUAD : useFullMask ? SQ_MASK_FULL : SQ_MASK_STD;
        const coords = useQuadMask ? SQ_COORDS_QUAD : useFullMask ? SQ_COORDS_FULL : SQ_COORDS_STD;
        const pads = box.isSmallQuad
          ? [Math.round(box.w * 0.02)]
          : mode === 'ritual'
            ? [0, Math.round(box.w * 0.04)]
            : [Math.round(box.w * 0.02), Math.round(box.w * 0.07)];

        const samples = [];
        for (const pad of pads) {
          const srcW = Math.max(1, box.w - pad * 2);
          const srcH = Math.max(1, box.h - pad * 2);
          // Exact 1:1 letterbox framing matching ensureTemplates() (SQ_SIZE - 2 centered on #0B0F20)
          // eliminates the 9.1% scale distortion on 1x1 Unique Rings, Omens, and 2x2 Unique Armours!
          const sc = Math.min((SQ_SIZE - 2) / srcW, (SQ_SIZE - 2) / srcH);
          const dw = srcW * sc;
          const dh = srcH * sc;
          const dx = (SQ_SIZE - dw) / 2;
          const dy = (SQ_SIZE - dh) / 2;
          sqCtx.fillStyle = '#0B0F20';
          sqCtx.fillRect(0, 0, SQ_SIZE, SQ_SIZE);
          sqCtx.drawImage(canvas, box.x + pad, box.y + pad, srcW, srcH, dx, dy, dw, dh);
          const rawSd = sqCtx.getImageData(0, 0, SQ_SIZE, SQ_SIZE).data;
          const variants = buildRitualTintVariants(rawSd, box.slotTint, mode);
          for (const sd of variants) {
            const gradVecs = [vc.buildNormalizedGradientVector(sd, SQ_SIZE, SQ_SIZE, coords, 0, 0)];
            const sampleObj = { sd, fullVec: vc.buildNormalizedRgbVector(sd, mask), gradVecs, coords };
            if (dualRitualMasks) {
              sampleObj.fullVecAlt = vc.buildNormalizedRgbVector(sd, useFullMask ? SQ_MASK_STD : SQ_MASK_FULL);
              sampleObj.coordsAlt = useFullMask ? SQ_COORDS_STD : SQ_COORDS_FULL;
              sampleObj.gradVecsAlt = [
                vc.buildNormalizedGradientVector(sd, SQ_SIZE, SQ_SIZE, sampleObj.coordsAlt, 0, 0),
              ];
            }
            samples.push(sampleObj);
          }
        }

        const scoreSquarePool = (poolTpls) => {
          const shortlist = [];
          for (let t = 0; t < poolTpls.length; t++) {
            const tpl = poolTpls[t];
            if (isStackedSlot && !tpl.isStackable) continue;
            if (skipUniqueTemplates && tpl.isUnique) continue;
            const tplFull = useQuadMask
              ? tpl.fullVecQuad
              : useFullMask
                ? tpl.fullVecFull
                : tpl.fullVecStd;
            const tplGrad = useQuadMask
              ? tpl.gradVecQuad
              : useFullMask
                ? tpl.gradVecFull
                : tpl.gradVecStd;
            const tplFullAlt = dualRitualMasks ? (useFullMask ? tpl.fullVecStd : tpl.fullVecFull) : null;
            const tplGradAlt = dualRitualMasks ? (useFullMask ? tpl.gradVecStd : tpl.gradVecFull) : null;
            let maxRank = -2;
            for (let sIdx = 0; sIdx < samples.length; sIdx++) {
              const sObj = samples[sIdx];
              const fs = vc.dotProduct(sObj.fullVec, tplFull);
              let rank = fs;
              if (mode === 'ritual' && fs >= 0.08) {
                const gs = vc.dotProduct(sObj.gradVecs[0], tplGrad);
                const blended = 0.55 * fs + 0.45 * gs;
                if (blended > rank) rank = blended;
              }
              if (rank > maxRank) maxRank = rank;
              if (tplFullAlt && sObj.fullVecAlt) {
                const fsAlt = vc.dotProduct(sObj.fullVecAlt, tplFullAlt);
                let rankAlt = fsAlt;
                if (mode === 'ritual' && fsAlt >= 0.08 && tplGradAlt && sObj.gradVecsAlt) {
                  const gsAlt = vc.dotProduct(sObj.gradVecsAlt[0], tplGradAlt);
                  const blendedAlt = 0.55 * fsAlt + 0.45 * gsAlt;
                  if (blendedAlt > rankAlt) rankAlt = blendedAlt;
                }
                if (rankAlt > maxRank) maxRank = rankAlt;
              }
            }
            if (maxRank >= 0.12) {
              shortlist.push({ tpl, maxFull: maxRank });
            }
          }

          shortlist.sort((a, b) => b.maxFull - a.maxFull);
          const fineLimit = mode === 'ritual' ? 64 : 24;
          const finePool = shortlist.length > fineLimit ? shortlist.slice(0, fineLimit) : shortlist;

          const scored = [];
          for (let f = 0; f < finePool.length; f++) {
            const tpl = finePool[f].tpl;
            const maskModes = dualRitualMasks
              ? [
                  {
                    fgOff: useFullMask ? tpl.fgFull : tpl.fgStd,
                    fgVec: useFullMask ? tpl.fgVecFull : tpl.fgVecStd,
                    fullVec: useFullMask ? tpl.fullVecFull : tpl.fullVecStd,
                    gradVec: useFullMask ? tpl.gradVecFull : tpl.gradVecStd,
                    colorSig: useFullMask ? tpl.colorSigFull : tpl.colorSigStd,
                    isAlt: false,
                  },
                  {
                    fgOff: useFullMask ? tpl.fgStd : tpl.fgFull,
                    fgVec: useFullMask ? tpl.fgVecStd : tpl.fgVecFull,
                    fullVec: useFullMask ? tpl.fullVecStd : tpl.fullVecFull,
                    gradVec: useFullMask ? tpl.gradVecStd : tpl.gradVecFull,
                    colorSig: useFullMask ? tpl.colorSigStd : tpl.colorSigFull,
                    isAlt: true,
                  },
                ]
              : [
                  {
                    fgOff: useQuadMask ? tpl.fgQuad : useFullMask ? tpl.fgFull : tpl.fgStd,
                    fgVec: useQuadMask ? tpl.fgVecQuad : useFullMask ? tpl.fgVecFull : tpl.fgVecStd,
                    fullVec: useQuadMask ? tpl.fullVecQuad : useFullMask ? tpl.fullVecFull : tpl.fullVecStd,
                    gradVec: useQuadMask ? tpl.gradVecQuad : useFullMask ? tpl.gradVecFull : tpl.gradVecStd,
                    colorSig: useQuadMask ? tpl.colorSigQuad : useFullMask ? tpl.colorSigFull : tpl.colorSigStd,
                    isAlt: false,
                  },
                ];

            let bestCand = null;
            for (let mIdx = 0; mIdx < maskModes.length; mIdx++) {
              const mm = maskModes[mIdx];
              for (let sIdx = 0; sIdx < samples.length; sIdx++) {
                const sample = samples[sIdx];
                const sFullVec = mm.isAlt ? sample.fullVecAlt : sample.fullVec;
                const sGradVecs = mm.isAlt ? sample.gradVecsAlt : sample.gradVecs;
                const sCoords = mm.isAlt ? sample.coordsAlt : sample.coords;
                const fullScore = vc.dotProduct(sFullVec, mm.fullVec);
                if (fullScore < 0.11) continue;
                let bestFg = fgCosineSim(sample.sd, mm.fgOff, mm.fgVec, 0);
                let bestShiftBytes = 0;
                if (bestFg >= 0.22 && !useQuadMask) {
                  for (let sh = 1; sh < FINE_SHIFT_SPECS.length; sh++) {
                    const sb = FINE_SHIFT_SPECS[sh][2];
                    const sfg = fgCosineSim(sample.sd, mm.fgOff, mm.fgVec, sb);
                    if (sfg > bestFg) {
                      bestFg = sfg;
                      bestShiftBytes = sb;
                    }
                  }
                }
                let bestGrad = vc.dotProduct(sGradVecs[0], mm.gradVec);
                if (!useQuadMask && bestFg >= 0.22) {
                  for (let sh = 1; sh < FINE_SHIFT_SPECS.length; sh++) {
                    let gv = sGradVecs[sh];
                    if (!gv) {
                      const spec = FINE_SHIFT_SPECS[sh];
                      gv = vc.buildNormalizedGradientVector(
                        sample.sd,
                        SQ_SIZE,
                        SQ_SIZE,
                        sCoords,
                        spec[0],
                        spec[1]
                      );
                      sGradVecs[sh] = gv;
                    }
                    const gs = vc.dotProduct(gv, mm.gradVec);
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
                    tplFgOffsets: mm.fgOff,
                    bestShiftBytes,
                    tplColorSig: mm.colorSig,
                  };
                }
              }
            }
            if (bestCand && bestCand.score > 0.20) {
              scored.push(bestCand);
            }
          }
          scored.sort((a, b) => b.score - a.score);
          return scored.slice(0, 4).map((c) => ({
            tpl: c.tpl,
            score: c.score,
            fgScore: c.fgScore,
            fullScore: c.fullScore,
            gradScore: c.gradScore,
            slotColorSig: vc.computeForegroundColorSignature(c.sampleSd, c.tplFgOffsets, c.bestShiftBytes),
            tplColorSig: c.tplColorSig,
          }));
        };

        // Dedicated 2x2 & 1x1 Unique filigree bucket priority in Ritual:
        // - 2x2 slots match pure 2x2 Unique Helmets/Gloves/Boots/Shields FIRST.
        // - 1x1 slots with PoE2 burnt-orange Unique corner filigree match pure 1x1 Uniques
        //   (Rings/Amulets/Jewels) FIRST — zero Currency/Rune/Essence/Omen clutter!
        let top4;
        if (mode === 'ritual' && box.isLarge2x2 && templates.square2x2.length > 0) {
          top4 = scoreSquarePool(templates.square2x2);
          if (!top4[0] || top4[0].score < 0.50) {
            const fallbackTop = scoreSquarePool(templates.square);
            if (fallbackTop[0] && (!top4[0] || fallbackTop[0].score > top4[0].score + 0.03)) {
              top4 = fallbackTop;
            }
          }
        } else if (
          mode === 'ritual' &&
          templates.square2x2.length > 0 &&
          (Number(box.wu) || 0) >= 1.32 &&
          (Number(box.hu) || 0) >= 1.32
        ) {
          top4 = scoreSquarePool([...templates.square2x2, ...templates.square]);
        } else if (
          mode === 'ritual' &&
          hasUniqueFiligree &&
          templates.squareUnique.length > 0
        ) {
          top4 = scoreSquarePool(templates.squareUnique);
          if (!top4[0] || top4[0].score < 0.52) {
            const fallbackTop = scoreSquarePool(templates.square);
            if (fallbackTop[0] && (!top4[0] || fallbackTop[0].score > top4[0].score + 0.03)) {
              top4 = fallbackTop;
            }
          }
        } else {
          top4 = scoreSquarePool(templates.square);
        }
        slotCandidates.push({ box, recognized, quantity, hasUniqueFiligree, top: top4 });
      }
    }

    // Special Tab consensus applies ONLY in Stash mode (Ritual windows are intentionally mixed!)
    let consensusTabId = null;
    if (mode !== 'ritual' && !detection.isGridStash && !detection.isQuadTab && slotCandidates.length >= 3) {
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
      const { box, recognized, quantity, hasUniqueFiligree, top } = slotCandidates[i];
      if (!top || top.length === 0) continue;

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
      const sameCategoryRunnerUp = Boolean(
        secondCandidate &&
          best.tpl.category &&
          secondCandidate.tpl.category === best.tpl.category
      );
      const isMultiCellUnique =
        box.shape === 'wide' ||
        box.shape === 'tall' ||
        box.shape === 'tallNarrow' ||
        box.shape === 'tall1x4' ||
        box.shape === 'tall2x3' ||
        box.shape === 'tall2x4' ||
        Boolean(box.isLarge2x2);
      const isUniqueCategory = Boolean(
        best.tpl.isUnique || String(best.tpl.category || '').toLowerCase().startsWith('unique')
      );
      const isChaseItem = Boolean(
        Array.isArray(best.tpl.entries) &&
          best.tpl.entries.some((e) => /^(headhunter|mageblood)$/i.test(String(e?.name || '').trim()))
      );
      const isRitualOmen = Boolean(mode === 'ritual' && best.tpl.isOmen);
      const isRitualUnique = Boolean(
        mode === 'ritual' && (isMultiCellUnique || isUniqueCategory)
      );

      const colorEval = vc.evaluateColorCompatibility(best.slotColorSig, best.tplColorSig, {
        mode,
        slotTint: box.slotTint || 'indigo',
        detectionPass,
        rawScore,
        gradScore: best.gradScore,
        matchesConsensusTab,
      });

      const gate = vc.evaluateTemplateMatchConfidence({
        mode,
        slotTint: box.slotTint || 'indigo',
        fgScore: best.fgScore,
        fullScore: best.fullScore,
        gradScore: best.gradScore,
        rawScore,
        rawMargin,
        chromaDist: colorEval.chromaDist,
        colorCompatible: colorEval.compatible,
        isSmallQuad: box.isSmallQuad,
        isTall: box.shape === 'tall',
        isMultiCellUnique,
        isRitualUnique,
        isRitualOmen,
        isUniqueCategory,
        isChaseItem,
        hasUniqueFiligree: Boolean(hasUniqueFiligree),
        hasDigits: Boolean(recognized.hasDigits),
        matchesConsensusTab,
        sameTabRunnerUp,
        sameCategoryRunnerUp,
        detectionPass,
      });
      if (!gate.accepted) continue;

      const strokes =
        box.shape !== 'square' || box.isLarge2x2
          ? 0
          : vc.detectBottomRightRomanStrokes(rgba, W, H, box);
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

      const matchedItem = {
        slotId: `local-slot-${idx}`,
        name: entry.name,
        category: entry.category,
        tabId: entry.tabId || 'stash',
        subTab: entry.subTab || 'Standard',
        shape: box.shape,
        slotTint: box.slotTint || 'indigo',
        isLarge2x2: Boolean(box.isLarge2x2),
        isSmallQuad: Boolean(box.isSmallQuad),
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
      };
      matchedItem.specialHighlight =
        typeof vc.classifySpecialItemHighlight === 'function'
          ? vc.classifySpecialItemHighlight(matchedItem, divRate)
          : null;

      matchedBoxes.push({
        x: box.x,
        y: box.y,
        w: box.w,
        h: box.h,
        shape: box.shape,
        isLarge2x2: Boolean(box.isLarge2x2),
        matchedIdx: idx,
      });
      matched.push(matchedItem);
    }

    // Align baselines on Stash rows (in Ritual, multi-cell Uniques have mixed heights 1x1..2x4 so keep exact slot edges!)
    if (mode !== 'ritual' && matchedBoxes.length > 0) {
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
          target.specialHighlight =
            typeof vc.classifySpecialItemHighlight === 'function'
              ? vc.classifySpecialItemHighlight(target, divRate)
              : null;
        }
      }
    }

    const classified =
      mode === 'ritual'
        ? { tabId: 'ritual', subTabKey: 'Ritual Altar' }
        : vc.classifyDetectedTab(matched, detection, activeTabId);
    const emptyGridKind =
      mode !== 'ritual' && matched.length === 0 ? vc.detectEmptyGridStashFromRgba(rgba, W, H) : null;

    return {
      ok: true,
      detectedTabId: matched.length === 0 && emptyGridKind ? 'stash' : classified.tabId,
      detectedSubTab:
        matched.length === 0 && emptyGridKind === 'quad'
          ? 'Quad 24×24'
          : matched.length === 0 && emptyGridKind === 'normal'
            ? 'Normal 12×12'
            : classified.subTabKey,
      isQuadTab: mode === 'ritual' ? false : matched.length === 0 ? emptyGridKind === 'quad' : detection.isQuadTab,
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
