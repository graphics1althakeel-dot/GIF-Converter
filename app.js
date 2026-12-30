// Banner GIF Studio (1MB Max)
// 100% client-side, zero backend, MIT-licensed gifenc

const MAX_BYTES = 1024 * 1024; // Strictly under 1024 KB (1,048,576 bytes)
const GIFENC_CDNS = [
  "https://cdn.jsdelivr.net/npm/gifenc@1.0.3/+esm",
  "https://unpkg.com/gifenc@1.0.3/dist/gifenc.esm.js"
];
const GIFUCT_CDNS = [
  "https://cdn.jsdelivr.net/npm/gifuct-js@2.1.2/+esm",
  "https://unpkg.com/gifuct-js@2.1.2/+esm"
];

const PRESETS = {
  original: { label: "Original", type: "original" },
  "1:1": { label: "1:1", w: 720, h: 720 },
  "4:3": { label: "4:3", w: 800, h: 600 },
  "3:4": { label: "3:4", w: 600, h: 800 },
  "1:2": { label: "1:2", w: 450, h: 900 },
  "4:5": { label: "4:5", w: 640, h: 800 },
  "9:16": { label: "9:16", w: 540, h: 960 },
  "16:9": { label: "16:9", w: 960, h: 540 },
  "900x250": { label: "900 × 250", w: 900, h: 250 },
  "2400x500": { label: "2400 × 500", w: 2400, h: 500 },
  "2400x550": { label: "2400 × 550", w: 2400, h: 550 },
  "1000x800": { label: "1000 × 800", w: 1000, h: 800 },
  custom: { label: "Custom", type: "custom" }
};

// Optimization ladders prioritize quality first, stepping FPS (15->6),
// colors (256->32), and scale factor down so output stays strictly < 1024 KB.
function buildCompressionLadder(priority) {
  const scalesFull = [1.0, 0.85, 0.72, 0.6, 0.5, 0.42, 0.34, 0.27, 0.22, 0.17];
  const tiers = [];

  if (priority === "sharpness") {
    // Keep resolution higher longer, trading FPS and palette earlier
    const scaleConfigs = [
      { scale: 1.0, fps: [12, 10, 8, 6], colors: [256, 128, 64, 32] },
      { scale: 0.85, fps: [12, 10, 8, 6], colors: [128, 64, 32] },
      { scale: 0.72, fps: [10, 8, 6], colors: [128, 64, 32] },
      { scale: 0.6, fps: [10, 8, 6], colors: [64, 32] },
      { scale: 0.5, fps: [8, 6], colors: [64, 32] },
      { scale: 0.42, fps: [8, 6], colors: [48, 32] },
      { scale: 0.34, fps: [6], colors: [48, 32] },
      { scale: 0.27, fps: [6], colors: [32] },
      { scale: 0.22, fps: [6], colors: [32] },
      { scale: 0.17, fps: [6], colors: [32] }
    ];
    for (const cfg of scaleConfigs) {
      for (const fps of cfg.fps) {
        for (const colors of cfg.colors) {
          tiers.push({ fps, colors, scale: cfg.scale });
        }
      }
    }
    // Bonus top tier for very short clips
    tiers.unshift({ fps: 15, colors: 256, scale: 1.0 });
  } else if (priority === "motion") {
    // Keep FPS smoother longer, trading palette and scale earlier
    for (const fps of [15, 12, 10, 8, 6]) {
      for (const scale of scalesFull) {
        const paletteSteps = scale >= 0.72 ? [128, 64, 32] : [64, 32];
        if (fps === 15 && scale === 1.0) paletteSteps.unshift(256);
        for (const colors of paletteSteps) {
          tiers.push({ fps, colors, scale });
        }
      }
    }
  } else {
    // Balanced (default): smooth ramp across FPS, palette, and scale
    const balanced = [
      { fps: 15, colors: 256, scale: 1.0 },
      { fps: 15, colors: 128, scale: 1.0 },
      { fps: 12, colors: 128, scale: 1.0 },
      { fps: 12, colors: 64, scale: 1.0 },
      { fps: 12, colors: 128, scale: 0.85 },
      { fps: 10, colors: 128, scale: 0.85 },
      { fps: 10, colors: 64, scale: 0.85 },
      { fps: 10, colors: 96, scale: 0.72 },
      { fps: 10, colors: 64, scale: 0.72 },
      { fps: 8, colors: 64, scale: 0.72 },
      { fps: 8, colors: 64, scale: 0.6 },
      { fps: 8, colors: 48, scale: 0.6 },
      { fps: 8, colors: 32, scale: 0.6 },
      { fps: 6, colors: 64, scale: 0.6 },
      { fps: 6, colors: 48, scale: 0.5 },
      { fps: 6, colors: 32, scale: 0.5 },
      { fps: 6, colors: 32, scale: 0.42 },
      { fps: 6, colors: 32, scale: 0.34 },
      { fps: 6, colors: 32, scale: 0.27 },
      { fps: 6, colors: 32, scale: 0.22 },
      { fps: 6, colors: 32, scale: 0.17 }
    ];
    return balanced;
  }

  return deduplicateTiers(tiers);
}

function deduplicateTiers(list) {
  const seen = new Set();
  const out = [];
  for (const t of list) {
    const key = `${t.fps}-${t.colors}-${t.scale}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out;
}

// Application state
const state = {
  gifenc: null,
  gifuct: null,
  sourceType: "video", // "video" | "gif"
  videoFile: null,
  videoUrl: null,
  videoWidth: 0,
  videoHeight: 0,
  duration: 0,
  gifSourceFrames: [], // [{ canvas, startSec, endSec, durationMs }]
  isStaticGif: false,
  currentGifTime: 0,
  loadToken: 0,

  trimStart: 0,
  trimEnd: 0,
  isPlayingTrim: false,
  rafId: null,

  preset: "original",
  fitMode: "contain",
  bgColor: "#000000",
  customWidth: 1200,
  customHeight: 400,
  loopMode: "infinite",
  priority: "balanced",

  filenameManual: false,
  isEncoding: false,
  cancelRequested: false,

  outputUrl: null,
  outputBlob: null,
  outputMeta: null, // { width, height, targetW, targetH, scale, fps, colors, bytes, frameCount, indexedFrames, delays, palette }
};

// DOM references
const $ = (id) => document.getElementById(id);

const els = {
  engineStatus: $("engineStatus"),
  dropzone: $("dropzone"),
  fileInput: $("fileInput"),
  browseBtn: $("browseBtn"),
  uploadLoading: $("uploadLoading"),
  uploadError: $("uploadError"),

  stageCard: $("stageCard"),
  tabSource: $("tabSource"),
  tabOutput: $("tabOutput"),
  outputReadyDot: $("outputReadyDot"),
  replaceVideoBtn: $("replaceVideoBtn"),

  sourceViewportWrap: $("sourceViewportWrap"),
  framingStage: $("framingStage"),
  previewCanvas: $("previewCanvas"),
  framingBadge: $("framingBadge"),
  sourceVideo: $("sourceVideo"),

  outputViewportWrap: $("outputViewportWrap"),
  gifPreviewBox: $("gifPreviewBox"),
  gifPreviewImg: $("gifPreviewImg"),
  previewBackdropGroup: $("previewBackdropGroup"),
  replayGifBtn: $("replayGifBtn"),

  sourceFileName: $("sourceFileName"),
  sourceDims: $("sourceDims"),
  sourceDuration: $("sourceDuration"),
  sourceSize: $("sourceSize"),

  playTrimBtn: $("playTrimBtn"),
  playIcon: $("playIcon"),
  playTrimLabel: $("playTrimLabel"),
  trimDurationPill: $("trimDurationPill"),
  durationHint: $("durationHint"),
  trimStartInput: $("trimStartInput"),
  trimEndInput: $("trimEndInput"),
  trimStartRange: $("trimStartRange"),
  trimEndRange: $("trimEndRange"),
  timelineSelected: $("timelineSelected"),
  timelinePlayhead: $("timelinePlayhead"),
  tickStart: $("tickStart"),
  tickMid: $("tickMid"),
  tickEnd: $("tickEnd"),

  progressCard: $("progressCard"),
  progressTitle: $("progressTitle"),
  progressDetail: $("progressDetail"),
  progressBarFill: $("progressBarFill"),
  attemptLog: $("attemptLog"),
  cancelEncodeBtn: $("cancelEncodeBtn"),

  targetDimsPill: $("targetDimsPill"),
  ratioPresets: $("ratioPresets"),
  bannerPresets: $("bannerPresets"),
  useCustomBtn: $("useCustomBtn"),
  customWidth: $("customWidth"),
  customHeight: $("customHeight"),
  fitModeToggle: $("fitModeToggle"),
  bgFillRow: $("bgFillRow"),
  bgFillLabel: $("bgFillLabel"),
  bgColorPicker: $("bgColorPicker"),

  loopModeToggle: $("loopModeToggle"),
  priorityToggle: $("priorityToggle"),
  generateBtn: $("generateBtn"),
  generateBtnText: $("generateBtnText"),

  fileSizeBadge: $("fileSizeBadge"),
  statDims: $("statDims"),
  statFps: $("statFps"),
  statColors: $("statColors"),
  statScale: $("statScale"),
  budgetPercent: $("budgetPercent"),
  budgetFill: $("budgetFill"),
  outputWarning: $("outputWarning"),
  filenameInput: $("filenameInput"),
  filenamePreview: $("filenamePreview"),
  downloadBtn: $("downloadBtn")
};

// Utilities
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function formatTime(sec) {
  if (!Number.isFinite(sec)) return "0.0s";
  return `${sec.toFixed(sec >= 10 ? 1 : 2)}s`;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function toKebabCase(str) {
  const withoutExt = String(str || "").replace(/\.[^/.]+$/, "");
  const normalized = withoutExt
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  return normalized || "banner-gif";
}

function nextFrame() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function setEngineStatus(kind, text) {
  els.engineStatus.classList.remove("loading", "error");
  if (kind) els.engineStatus.classList.add(kind);
  els.engineStatus.querySelector("span:last-child").textContent = text;
}

async function loadGifenc() {
  if (state.gifenc) return state.gifenc;
  setEngineStatus("loading", "Loading gifenc…");
  let lastErr = null;
  for (const url of GIFENC_CDNS) {
    try {
      const mod = await import(url);
      if (mod && mod.GIFEncoder && mod.quantize && mod.applyPalette) {
        state.gifenc = mod;
        setEngineStatus("", "Encoder ready");
        return mod;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  setEngineStatus("error", "Encoder unavailable");
  throw new Error(
    `Could not load the open-source gifenc library (${lastErr?.message || "network error"}). Please check your internet connection and reload.`
  );
}

async function loadGifuct() {
  if (state.gifuct) return state.gifuct;
  let lastErr = null;
  for (const url of GIFUCT_CDNS) {
    try {
      const mod = await import(url);
      if (mod && mod.parseGIF && mod.decompressFrames) {
        state.gifuct = mod;
        return mod;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(
    `Could not load the open-source gifuct-js GIF decoder (${lastErr?.message || "network error"}).`
  );
}

function hasGifHeader(buffer) {
  if (!buffer || buffer.byteLength < 6) return false;
  const b = new Uint8Array(buffer, 0, 6);
  const sig = String.fromCharCode(b[0], b[1], b[2], b[3], b[4], b[5]);
  return sig === "GIF87a" || sig === "GIF89a";
}

function computeGifStorageDims(gifWidth, gifHeight, frameCount) {
  const maxGifCacheBytes = 160 * 1024 * 1024; // ~160 MB decoded frame cap
  let storeScale = 1.0;
  if (gifWidth * gifHeight * 4 * frameCount > maxGifCacheBytes) {
    storeScale = clamp(
      Math.sqrt(maxGifCacheBytes / (gifWidth * gifHeight * 4 * frameCount)),
      0.25,
      1.0
    );
  }
  return {
    storeW: Math.max(16, Math.round(gifWidth * storeScale)),
    storeH: Math.max(16, Math.round(gifHeight * storeScale))
  };
}

async function decodeGifWithImageDecoder(buffer, onProgress) {
  if (typeof window.ImageDecoder !== "function") return null;
  const supported = await window.ImageDecoder.isTypeSupported("image/gif");
  if (!supported) return null;

  const decoder = new window.ImageDecoder({
    data: buffer.slice(0),
    type: "image/gif"
  });

  try {
    await decoder.completed;
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    const frameCount = Math.max(1, track?.frameCount || 1);

    const firstDecoded = await decoder.decode({ frameIndex: 0 });
    const firstImg = firstDecoded.image;
    const gifWidth = firstImg.displayWidth || firstImg.codedWidth;
    const gifHeight = firstImg.displayHeight || firstImg.codedHeight;
    if (!gifWidth || !gifHeight) {
      firstImg.close();
      return null;
    }

    const { storeW, storeH } = computeGifStorageDims(gifWidth, gifHeight, frameCount);
    const frames = [];
    let cursorSec = 0;

    for (let i = 0; i < frameCount; i++) {
      const decoded = i === 0 ? firstDecoded : await decoder.decode({ frameIndex: i });
      const vf = decoded.image;
      const rawMs = vf.duration ? Math.round(vf.duration / 1000) : 100;
      const durationMs = rawMs >= 20 ? rawMs : 100;

      const c = document.createElement("canvas");
      c.width = storeW;
      c.height = storeH;
      const ctx = c.getContext("2d", { alpha: true });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.clearRect(0, 0, storeW, storeH);
      ctx.drawImage(vf, 0, 0, storeW, storeH);
      vf.close();

      const startSec = cursorSec;
      const endSec = startSec + durationMs / 1000;
      cursorSec = endSec;
      frames.push({ canvas: c, startSec, endSec, durationMs });

      if (onProgress && (i % 8 === 0 || i === frameCount - 1)) {
        onProgress(i + 1, frameCount);
        await nextFrame();
      }
    }

    return { width: gifWidth, height: gifHeight, frames };
  } finally {
    try {
      decoder.close();
    } catch {
      // Ignore decoder cleanup errors
    }
  }
}

async function decodeGifWithGifuct(buffer, onProgress) {
  const { parseGIF, decompressFrames } = await loadGifuct();
  const parsed = parseGIF(buffer);
  const rawFrames = decompressFrames(parsed, true);
  if (!rawFrames || rawFrames.length === 0) {
    throw new Error("No frames found inside this GIF file.");
  }

  const gifWidth = parsed?.lsd?.width || rawFrames[0]?.dims?.width || 0;
  const gifHeight = parsed?.lsd?.height || rawFrames[0]?.dims?.height || 0;
  if (!gifWidth || !gifHeight) {
    throw new Error("Invalid GIF dimensions.");
  }

  const { storeW, storeH } = computeGifStorageDims(gifWidth, gifHeight, rawFrames.length);
  const compCanvas = document.createElement("canvas");
  compCanvas.width = gifWidth;
  compCanvas.height = gifHeight;
  const compCtx = compCanvas.getContext("2d", { alpha: true, willReadFrequently: true });

  const patchCanvas = document.createElement("canvas");
  const patchCtx = patchCanvas.getContext("2d", { alpha: true });

  let prevDisposal = 0;
  let prevDims = null;
  let restoreImageData = null;
  let cursorSec = 0;
  const frames = [];

  for (let i = 0; i < rawFrames.length; i++) {
    const rf = rawFrames[i];
    const dims = rf.dims || { left: 0, top: 0, width: gifWidth, height: gifHeight };

    if (prevDisposal === 2 && prevDims) {
      compCtx.clearRect(prevDims.left, prevDims.top, prevDims.width, prevDims.height);
    } else if (prevDisposal === 3 && restoreImageData) {
      compCtx.putImageData(restoreImageData, 0, 0);
    }

    if (rf.disposalType === 3) {
      restoreImageData = compCtx.getImageData(0, 0, gifWidth, gifHeight);
    } else {
      restoreImageData = null;
    }

    if (rf.patch && dims.width > 0 && dims.height > 0) {
      if (patchCanvas.width !== dims.width || patchCanvas.height !== dims.height) {
        patchCanvas.width = dims.width;
        patchCanvas.height = dims.height;
      }
      const patchData = new ImageData(
        new Uint8ClampedArray(rf.patch.buffer, rf.patch.byteOffset, rf.patch.byteLength),
        dims.width,
        dims.height
      );
      patchCtx.putImageData(patchData, 0, 0);
      compCtx.drawImage(patchCanvas, dims.left, dims.top);
    }

    const rawMs = typeof rf.delay === "number" ? Math.round(rf.delay) : 100;
    const durationMs = rawMs >= 20 ? rawMs : 100;

    const c = document.createElement("canvas");
    c.width = storeW;
    c.height = storeH;
    const ctx = c.getContext("2d", { alpha: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, storeW, storeH);
    ctx.drawImage(compCanvas, 0, 0, storeW, storeH);

    const startSec = cursorSec;
    const endSec = startSec + durationMs / 1000;
    cursorSec = endSec;
    frames.push({ canvas: c, startSec, endSec, durationMs });

    prevDisposal = rf.disposalType || 0;
    prevDims = dims;

    if (onProgress && (i % 8 === 0 || i === rawFrames.length - 1)) {
      onProgress(i + 1, rawFrames.length);
      await nextFrame();
    }
  }

  return { width: gifWidth, height: gifHeight, frames };
}

async function decodeGifFile(file, onProgress) {
  const buffer = await file.arrayBuffer();
  if (!hasGifHeader(buffer)) {
    throw new Error("Invalid GIF file header. Please upload a valid .gif file.");
  }

  let decoded = null;
  try {
    decoded = await decodeGifWithImageDecoder(buffer, onProgress);
  } catch {
    decoded = null;
  }
  if (!decoded || !decoded.frames || decoded.frames.length === 0) {
    decoded = await decodeGifWithGifuct(buffer, onProgress);
  }

  const isStatic = decoded.frames.length === 1;
  let totalDurationSec = decoded.frames[decoded.frames.length - 1].endSec;
  if (isStatic || totalDurationSec < 0.2) {
    totalDurationSec = Math.max(1.0, totalDurationSec);
    if (isStatic) {
      decoded.frames[0].startSec = 0;
      decoded.frames[0].endSec = totalDurationSec;
    }
  }

  return {
    width: decoded.width,
    height: decoded.height,
    frames: decoded.frames,
    totalDurationSec,
    isStatic
  };
}

function findGifFrameAtTime(timeSec) {
  const frames = state.gifSourceFrames;
  if (!frames || frames.length === 0) return null;
  if (frames.length === 1 || timeSec <= frames[0].endSec) return frames[0];
  const last = frames[frames.length - 1];
  if (timeSec >= last.startSec) return last;

  let lo = 0;
  let hi = frames.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const f = frames[mid];
    if (timeSec < f.startSec) {
      hi = mid - 1;
    } else if (timeSec >= f.endSec) {
      lo = mid + 1;
    } else {
      return f;
    }
  }
  return frames[Math.min(frames.length - 1, Math.max(0, lo))];
}

// Dimensions & Framing
function getTargetDimensions() {
  const preset = PRESETS[state.preset] || PRESETS.original;
  if (preset.type === "original") {
    if (!state.videoWidth || !state.videoHeight) return { w: 800, h: 450 };
    // Keep source aspect ratio; cap largest edge at 1200px for sensible GIF baseline
    const maxEdge = 1200;
    const scale = Math.min(1, maxEdge / Math.max(state.videoWidth, state.videoHeight));
    return {
      w: Math.max(16, Math.round(state.videoWidth * scale)),
      h: Math.max(16, Math.round(state.videoHeight * scale))
    };
  }
  if (preset.type === "custom") {
    return {
      w: clamp(Math.round(Number(state.customWidth) || 800), 32, 3840),
      h: clamp(Math.round(Number(state.customHeight) || 400), 32, 3840)
    };
  }
  return { w: preset.w, h: preset.h };
}

function getScaledDimensions(targetW, targetH, scale) {
  const w = Math.max(32, Math.round((targetW * scale) / 2) * 2);
  const h = Math.max(32, Math.round((targetH * scale) / 2) * 2);
  return { w, h };
}

function drawFramedSource(ctx, sourceEl, sw, sh, dw, dh, fitMode, bgColor) {
  if (!sourceEl || !sw || !sh) return;

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, dw, dh);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (fitMode === "cover") {
    const scale = Math.max(dw / sw, dh / sh);
    const renderW = sw * scale;
    const renderH = sh * scale;
    const dx = (dw - renderW) / 2;
    const dy = (dh - renderH) / 2;
    ctx.drawImage(sourceEl, dx, dy, renderW, renderH);
  } else {
    // Fit / Contain — never cuts off logos or text
    const scale = Math.min(dw / sw, dh / sh);
    const renderW = sw * scale;
    const renderH = sh * scale;
    const dx = (dw - renderW) / 2;
    const dy = (dh - renderH) / 2;
    ctx.drawImage(sourceEl, dx, dy, renderW, renderH);
  }
}

function drawCurrentSourceToCanvas(ctx, dw, dh, fitMode, bgColor) {
  if (state.sourceType === "gif") {
    const frame = findGifFrameAtTime(state.currentGifTime);
    if (!frame) return;
    drawFramedSource(
      ctx,
      frame.canvas,
      frame.canvas.width,
      frame.canvas.height,
      dw,
      dh,
      fitMode,
      bgColor
    );
  } else {
    drawFramedSource(
      ctx,
      els.sourceVideo,
      els.sourceVideo.videoWidth,
      els.sourceVideo.videoHeight,
      dw,
      dh,
      fitMode,
      bgColor
    );
  }
}

function renderSourcePreview() {
  const { w, h } = getTargetDimensions();
  els.targetDimsPill.textContent = `${w} × ${h} px`;

  const presetLabel = PRESETS[state.preset]?.label || "Custom";
  const fitLabel = state.fitMode === "contain" ? "Fit" : "Crop";
  els.framingBadge.textContent = `${presetLabel} · ${w}×${h} · ${fitLabel}`;

  // Show fill color selector for Fit/Contain or GIFs (which may contain transparency)
  const showFillRow = state.fitMode === "contain" || state.sourceType === "gif";
  els.bgFillRow.classList.toggle("hidden", !showFillRow);
  if (els.bgFillLabel) {
    els.bgFillLabel.textContent = state.sourceType === "gif" ? "Background / Fill" : "Letterbox Fill";
  }

  if (!state.videoWidth || !state.videoHeight) return;

  // Keep live preview canvas sharp yet lightweight
  const maxPreviewEdge = 960;
  const pScale = Math.min(1, maxPreviewEdge / Math.max(w, h));
  const cw = Math.max(16, Math.round(w * pScale));
  const ch = Math.max(16, Math.round(h * pScale));

  const canvas = els.previewCanvas;
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  const ctx = canvas.getContext("2d", { alpha: false });
  drawCurrentSourceToCanvas(ctx, cw, ch, state.fitMode, state.bgColor);
}

// Filename management
function updateAutoFilename() {
  if (state.filenameManual) return;
  const base = state.videoFile ? toKebabCase(state.videoFile.name) : "banner-gif";
  const presetSlug =
    state.preset === "original"
      ? "original"
      : state.preset === "custom"
        ? `${state.customWidth}x${state.customHeight}`
        : toKebabCase(state.preset);
  els.filenameInput.value = toKebabCase(`${base}-${presetSlug}`);
  updateFilenamePreview();
}

function updateFilenamePreview() {
  const clean = toKebabCase(els.filenameInput.value);
  els.filenamePreview.textContent = `${clean}.gif`;
  return `${clean}.gif`;
}

// Media loading (Video + GIF)
function setUploadLoading(msg) {
  if (!els.uploadLoading) return;
  if (msg) {
    els.uploadLoading.textContent = msg;
    els.uploadLoading.classList.remove("hidden");
  } else {
    els.uploadLoading.textContent = "";
    els.uploadLoading.classList.add("hidden");
  }
}

function showUploadError(msg) {
  setUploadLoading("");
  els.uploadError.textContent = msg;
  els.uploadError.classList.remove("hidden");
}

function clearUploadError() {
  els.uploadError.textContent = "";
  els.uploadError.classList.add("hidden");
}

function isGifFile(file) {
  if (!file) return false;
  const name = (file.name || "").toLowerCase();
  const type = (file.type || "").toLowerCase();
  return name.endsWith(".gif") || type === "image/gif";
}

function isSupportedVideo(file) {
  if (!file) return false;
  const name = (file.name || "").toLowerCase();
  const type = (file.type || "").toLowerCase();
  return (
    name.endsWith(".mp4") ||
    name.endsWith(".webm") ||
    name.endsWith(".mov") ||
    type === "video/mp4" ||
    type === "video/webm" ||
    type === "video/quicktime"
  );
}

function applyLoadedSourceMeta(file, width, height, dur, durationLabel) {
  state.videoFile = file;
  state.videoWidth = width;
  state.videoHeight = height;
  state.duration = dur;

  // Default trim: full clip up to 5 seconds (or full GIF if <= 6s)
  const defaultCap = state.sourceType === "gif" ? 6 : 5;
  state.trimStart = 0;
  state.trimEnd = dur <= defaultCap ? dur : Math.min(dur, Math.max(0.5, 5));
  state.filenameManual = false;

  els.sourceFileName.textContent = file.name;
  els.sourceDims.textContent = `${width}×${height}`;
  els.sourceDuration.textContent = durationLabel || formatTime(dur);
  els.sourceSize.textContent = formatBytes(file.size);

  const step = dur > 30 ? 0.1 : 0.05;
  els.trimStartRange.min = "0";
  els.trimStartRange.max = String(dur);
  els.trimStartRange.step = String(step);
  els.trimEndRange.min = "0";
  els.trimEndRange.max = String(dur);
  els.trimEndRange.step = String(step);

  els.tickStart.textContent = "0.0s";
  els.tickMid.textContent = formatTime(dur / 2);
  els.tickEnd.textContent = formatTime(dur);

  syncTrimUI();
  updateAutoFilename();

  els.dropzone.classList.add("hidden");
  els.stageCard.classList.remove("hidden");
  els.progressCard.classList.add("hidden");
  els.generateBtn.disabled = false;
  switchTab("source");
}

async function handleGifFile(file, token) {
  setUploadLoading("Decoding GIF frames…");
  setEngineStatus("loading", "Decoding GIF…");

  try {
    const decoded = await decodeGifFile(file, (done, total) => {
      if (token !== state.loadToken) return;
      setUploadLoading(`Decoding GIF frames (${done}/${total})…`);
    });
    if (token !== state.loadToken) return;

    state.sourceType = "gif";
    state.gifSourceFrames = decoded.frames;
    state.isStaticGif = decoded.isStatic;
    state.currentGifTime = 0;
    els.sourceVideo.removeAttribute("src");

    const frameBadge = decoded.isStatic
      ? "Static GIF (1 frame)"
      : `${formatTime(decoded.totalDurationSec)} (${decoded.frames.length}f)`;

    applyLoadedSourceMeta(file, decoded.width, decoded.height, decoded.totalDurationSec, frameBadge);
    setUploadLoading("");
    setEngineStatus("", state.gifenc ? "Encoder ready" : "Ready");
    renderSourcePreview();
    updatePlayhead();
  } catch (err) {
    if (token !== state.loadToken) return;
    setEngineStatus("", state.gifenc ? "Encoder ready" : "Ready");
    showUploadError(err?.message || "Could not decode this GIF file. Please try another GIF or video clip.");
  }
}

function handleFile(file) {
  if (!file) return;
  clearUploadError();

  const gifInput = isGifFile(file);
  if (!gifInput && !isSupportedVideo(file)) {
    showUploadError("Unsupported format. Please upload an MP4, WebM, MOV, or GIF file.");
    return;
  }

  const token = ++state.loadToken;
  stopTrimPreview();
  if (state.videoUrl) {
    URL.revokeObjectURL(state.videoUrl);
    state.videoUrl = null;
  }
  state.gifSourceFrames = [];
  state.isStaticGif = false;
  state.currentGifTime = 0;
  resetOutputState();

  if (gifInput) {
    handleGifFile(file, token);
    return;
  }

  setUploadLoading("");
  const url = URL.createObjectURL(file);
  const video = els.sourceVideo;

  const onLoaded = async () => {
    cleanup();
    if (token !== state.loadToken) {
      URL.revokeObjectURL(url);
      return;
    }
    const dur = video.duration;
    if (!Number.isFinite(dur) || dur <= 0 || !video.videoWidth || !video.videoHeight) {
      URL.revokeObjectURL(url);
      showUploadError("Could not read this video's frames or duration. Try an H.264 MP4, WebM, or GIF file.");
      return;
    }

    state.sourceType = "video";
    state.videoUrl = url;
    applyLoadedSourceMeta(file, video.videoWidth, video.videoHeight, dur, formatTime(dur));

    try {
      await seekVideo(video, state.trimStart);
    } catch {
      // Ignore initial seek fallback
    }
    renderSourcePreview();
  };

  const onError = () => {
    cleanup();
    URL.revokeObjectURL(url);
    if (token !== state.loadToken) return;
    showUploadError("Your browser couldn't decode this clip (for example, HEVC/ProRes MOV). Convert to H.264 MP4, WebM, or GIF and try again.");
  };

  const cleanup = () => {
    video.removeEventListener("loadeddata", onLoaded);
    video.removeEventListener("error", onError);
  };

  video.addEventListener("loadeddata", onLoaded);
  video.addEventListener("error", onError);
  video.src = url;
  video.load();
}

// Trim UI & playback
function syncTrimUI() {
  const dur = state.duration || 1;
  const minGap = Math.min(0.2, dur);

  state.trimStart = clamp(state.trimStart, 0, Math.max(0, dur - minGap));
  state.trimEnd = clamp(state.trimEnd, state.trimStart + minGap, dur);

  els.trimStartRange.value = String(state.trimStart);
  els.trimEndRange.value = String(state.trimEnd);
  els.trimStartInput.value = state.trimStart.toFixed(1);
  els.trimEndInput.value = state.trimEnd.toFixed(1);
  els.trimStartInput.max = String(dur.toFixed(1));
  els.trimEndInput.max = String(dur.toFixed(1));

  const leftPct = (state.trimStart / dur) * 100;
  const rightPct = (state.trimEnd / dur) * 100;
  els.timelineSelected.style.left = `${leftPct}%`;
  els.timelineSelected.style.width = `${Math.max(1, rightPct - leftPct)}%`;

  const selectedDur = Math.max(0, state.trimEnd - state.trimStart);
  els.trimDurationPill.textContent = `${selectedDur.toFixed(1)}s selected`;
  els.durationHint.classList.toggle("hidden", selectedDur <= 8);
}

function getCurrentSourceTime() {
  return state.sourceType === "gif" ? state.currentGifTime : els.sourceVideo.currentTime;
}

async function seekSource(timeSec) {
  if (state.sourceType === "gif") {
    state.currentGifTime = clamp(timeSec, 0, Math.max(0, state.duration));
    return;
  }
  await seekVideo(els.sourceVideo, timeSec);
}

function updatePlayhead() {
  if (!state.duration) return;
  const pct = clamp((getCurrentSourceTime() / state.duration) * 100, 0, 100);
  els.timelinePlayhead.style.left = `${pct}%`;
}

function stopTrimPreview() {
  state.isPlayingTrim = false;
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  if (state.sourceType === "video") {
    els.sourceVideo.pause();
  }
  els.playTrimLabel.textContent = "Preview Trim";
  els.playIcon.innerHTML = `<polygon points="6 4 20 12 6 20 6 4"></polygon>`;
  els.timelinePlayhead.classList.remove("active");
}

async function toggleTrimPreview() {
  if (!state.duration) return;
  if (state.isPlayingTrim) {
    stopTrimPreview();
    return;
  }

  switchTab("source");
  const curTime = getCurrentSourceTime();
  if (curTime < state.trimStart || curTime >= state.trimEnd - 0.05) {
    await seekSource(state.trimStart);
  }

  state.isPlayingTrim = true;
  els.playTrimLabel.textContent = "Stop";
  els.playIcon.innerHTML = `<rect x="6" y="5" width="4" height="14" rx="1"></rect><rect x="14" y="5" width="4" height="14" rx="1"></rect>`;
  els.timelinePlayhead.classList.add("active");

  if (state.sourceType === "gif") {
    let lastTs = performance.now();
    const tickGif = (now) => {
      if (!state.isPlayingTrim) return;
      const dt = Math.max(0, (now - lastTs) / 1000);
      lastTs = now;
      state.currentGifTime += dt;

      if (state.currentGifTime >= state.trimEnd) {
        if (state.loopMode === "infinite") {
          const span = Math.max(0.05, state.trimEnd - state.trimStart);
          state.currentGifTime = state.trimStart + ((state.currentGifTime - state.trimStart) % span);
        } else {
          stopTrimPreview();
          state.currentGifTime = state.trimEnd;
          renderSourcePreview();
          updatePlayhead();
          return;
        }
      }
      renderSourcePreview();
      updatePlayhead();
      state.rafId = requestAnimationFrame(tickGif);
    };
    state.rafId = requestAnimationFrame(tickGif);
    return;
  }

  const video = els.sourceVideo;
  try {
    await video.play();
  } catch {
    stopTrimPreview();
    return;
  }

  const tick = () => {
    if (!state.isPlayingTrim) return;
    if (video.currentTime >= state.trimEnd) {
      if (state.loopMode === "infinite") {
        video.currentTime = state.trimStart;
      } else {
        stopTrimPreview();
        video.currentTime = state.trimEnd;
        renderSourcePreview();
        updatePlayhead();
        return;
      }
    }
    renderSourcePreview();
    updatePlayhead();
    state.rafId = requestAnimationFrame(tick);
  };
  state.rafId = requestAnimationFrame(tick);
}

function seekVideo(video, timeSec) {
  const clamped = clamp(timeSec, 0, Math.max(0, (video.duration || 0) - 0.001));
  if (Math.abs(video.currentTime - clamped) < 0.005 && video.readyState >= 2) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onErr);
      resolve();
    };
    const onSeeked = () => done();
    const onErr = (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onErr);
      reject(e);
    };
    const timer = setTimeout(done, 1500);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("error", onErr);
    video.currentTime = clamped;
  });
}

// Tabs
function switchTab(tab) {
  const showSource = tab === "source";
  els.tabSource.classList.toggle("active", showSource);
  els.tabSource.setAttribute("aria-selected", String(showSource));
  els.tabOutput.classList.toggle("active", !showSource);
  els.tabOutput.setAttribute("aria-selected", String(!showSource));
  els.sourceViewportWrap.classList.toggle("hidden", !showSource);
  els.outputViewportWrap.classList.toggle("hidden", showSource);
  if (!showSource && state.isPlayingTrim) {
    stopTrimPreview();
  }
}

// Output state helpers
function resetOutputState() {
  if (state.outputUrl) {
    URL.revokeObjectURL(state.outputUrl);
    state.outputUrl = null;
  }
  state.outputBlob = null;
  state.outputMeta = null;

  els.tabOutput.disabled = true;
  els.outputReadyDot.classList.add("hidden");
  els.downloadBtn.disabled = true;
  els.gifPreviewImg.removeAttribute("src");

  els.fileSizeBadge.textContent = "No GIF yet";
  els.fileSizeBadge.className = "size-badge badge-idle";
  els.statDims.textContent = "—";
  els.statFps.textContent = "—";
  els.statColors.textContent = "—";
  els.statScale.textContent = "—";
  els.budgetPercent.textContent = "0%";
  els.budgetFill.style.width = "0%";
  els.budgetFill.style.backgroundColor = "var(--accent)";
  els.outputWarning.classList.add("hidden");
  els.outputWarning.classList.remove("danger");
  els.outputWarning.textContent = "";
}

function appendLog(text, valueText, statusClass = "") {
  const li = document.createElement("li");
  if (statusClass) li.className = statusClass;
  const left = document.createElement("span");
  left.textContent = text;
  const right = document.createElement("strong");
  right.textContent = valueText;
  li.append(left, right);
  els.attemptLog.appendChild(li);
  els.attemptLog.scrollTop = els.attemptLog.scrollHeight;
}

// Core GIF Encoding Helpers
function computeFrameDelays(frameCount, fps) {
  // GIF stores delays in centiseconds (10ms ticks).
  // Computing cumulative rounded ticks keeps total duration exact.
  const delays = new Array(frameCount);
  let prevTick = 0;
  for (let i = 0; i < frameCount; i++) {
    const nextTick = Math.round(((i + 1) * 100) / fps);
    const ticks = Math.max(2, nextTick - prevTick);
    delays[i] = ticks * 10;
    prevTick = nextTick;
  }
  return delays;
}

function buildSharedPaletteSample(frameRgbas, maxSamplePixels = 160000) {
  const count = frameRgbas.length;
  const sampleIndices = [];
  const sampleCount = Math.min(6, count);
  for (let i = 0; i < sampleCount; i++) {
    const idx = Math.floor((i * (count - 1)) / Math.max(1, sampleCount - 1));
    if (!sampleIndices.includes(idx)) sampleIndices.push(idx);
  }

  const perFramePx = Math.floor(maxSamplePixels / Math.max(1, sampleIndices.length));
  const chunks = [];
  let totalBytes = 0;

  for (const idx of sampleIndices) {
    const rgba = frameRgbas[idx];
    const totalPx = rgba.length / 4;
    const stride = Math.max(1, Math.floor(totalPx / perFramePx));
    const sampledLen = Math.ceil(totalPx / stride) * 4;
    const buf = new Uint8Array(sampledLen);
    let out = 0;
    for (let p = 0; p < totalPx; p += stride) {
      const o = p * 4;
      buf[out++] = rgba[o];
      buf[out++] = rgba[o + 1];
      buf[out++] = rgba[o + 2];
      buf[out++] = 255;
    }
    const sliced = buf.subarray(0, out);
    chunks.push(sliced);
    totalBytes += sliced.byteLength;
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return merged;
}

function encodeIndexedFramesToBytes(gifenc, indexedFrames, width, height, palette, delays, loopMode) {
  const gif = gifenc.GIFEncoder();
  const repeat = loopMode === "infinite" ? 0 : -1;
  for (let i = 0; i < indexedFrames.length; i++) {
    const opts = {
      delay: delays[i],
      dispose: 1
    };
    if (i === 0) {
      opts.palette = palette;
      opts.repeat = repeat;
    }
    gif.writeFrame(indexedFrames[i], width, height, opts);
  }
  gif.finish();
  return gif.bytes();
}

function createTimestampGrid(start, end, fps, forceSingleFrame = false) {
  if (forceSingleFrame) return [start];
  const duration = Math.max(0.1, end - start);
  const frameCount = Math.max(2, Math.min(240, Math.round(duration * fps)));
  const times = new Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    const frac = frameCount === 1 ? 0 : i / frameCount;
    times[i] = clamp(start + frac * duration, start, Math.max(start, end - 0.01));
  }
  return times;
}

async function captureFramesForTimestamps(timestamps, targetW, targetH, fitMode, bgColor, onProgress) {
  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });

  const frames = [];
  for (let i = 0; i < timestamps.length; i++) {
    if (state.cancelRequested) throw new Error("CANCELLED");

    if (state.sourceType === "gif") {
      const gf = findGifFrameAtTime(timestamps[i]);
      if (gf) {
        drawFramedSource(
          ctx,
          gf.canvas,
          gf.canvas.width,
          gf.canvas.height,
          targetW,
          targetH,
          fitMode,
          bgColor
        );
      }
    } else {
      await seekVideo(els.sourceVideo, timestamps[i]);
      drawFramedSource(
        ctx,
        els.sourceVideo,
        els.sourceVideo.videoWidth,
        els.sourceVideo.videoHeight,
        targetW,
        targetH,
        fitMode,
        bgColor
      );
    }

    const frameCanvas = document.createElement("canvas");
    frameCanvas.width = targetW;
    frameCanvas.height = targetH;
    frameCanvas.getContext("2d", { alpha: false }).drawImage(canvas, 0, 0);
    frames.push(frameCanvas);

    const yieldStep = state.sourceType === "gif" ? 8 : 2;
    if (onProgress && (i % yieldStep === 0 || i === timestamps.length - 1)) {
      onProgress((i + 1) / timestamps.length);
      await nextFrame();
    }
  }
  return frames;
}

function resizeCanvasFrames(sourceFrames, w, h, bgColor) {
  const out = new Array(sourceFrames.length);
  const tmp = document.createElement("canvas");
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext("2d", { alpha: false, willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  for (let i = 0; i < sourceFrames.length; i++) {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(sourceFrames[i], 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    out[i] = img.data;
  }
  return out;
}

async function encodeCandidateFromCache(gifenc, baseFrames, baseFps, tier, targetW, targetH, bgColor, loopMode, trimStart, trimEnd) {
  const { w, h } = getScaledDimensions(targetW, targetH, tier.scale);
  const duration = Math.max(0.1, trimEnd - trimStart);
  const singleFrame = baseFrames.length === 1;
  const frameCount = singleFrame ? 1 : Math.max(2, Math.round(duration * tier.fps));

  const pickedFrames = new Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    const frac = frameCount === 1 ? 0 : i / frameCount;
    const srcIdx = Math.min(baseFrames.length - 1, Math.round(frac * (baseFrames.length - 1)));
    pickedFrames[i] = baseFrames[srcIdx];
  }

  const rgbaFrames = resizeCanvasFrames(pickedFrames, w, h, bgColor);
  const sampleBuf = buildSharedPaletteSample(rgbaFrames);
  const palette = gifenc.quantize(sampleBuf, tier.colors);
  const delays = computeFrameDelays(frameCount, tier.fps);

  const indexedFrames = new Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    if (state.cancelRequested) throw new Error("CANCELLED");
    indexedFrames[i] = gifenc.applyPalette(rgbaFrames[i], palette);
    if (i % 6 === 0) await nextFrame();
  }

  const bytes = encodeIndexedFramesToBytes(gifenc, indexedFrames, w, h, palette, delays, loopMode);
  return {
    width: w,
    height: h,
    targetW,
    targetH,
    scale: tier.scale,
    fps: tier.fps,
    colors: tier.colors,
    frameCount,
    palette,
    delays,
    indexedFrames,
    bytes,
    byteLength: bytes.byteLength
  };
}

// Re-wrap already encoded indexed frames when loop mode toggles (instant!)
function applyLoopModeToCurrentOutput() {
  if (!state.outputMeta || !state.gifenc) return;
  const m = state.outputMeta;
  const bytes = encodeIndexedFramesToBytes(
    state.gifenc,
    m.indexedFrames,
    m.width,
    m.height,
    m.palette,
    m.delays,
    state.loopMode
  );
  m.bytes = bytes;
  m.byteLength = bytes.byteLength;
  setOutputBlob(bytes, m);
}

function setOutputBlob(bytes, meta) {
  if (state.outputUrl) URL.revokeObjectURL(state.outputUrl);
  const blob = new Blob([bytes], { type: "image/gif" });
  const url = URL.createObjectURL(blob);
  state.outputBlob = blob;
  state.outputUrl = url;
  state.outputMeta = meta;

  els.gifPreviewImg.src = url;
  els.tabOutput.disabled = false;
  els.outputReadyDot.classList.remove("hidden");
  els.downloadBtn.disabled = false;

  const size = meta.byteLength;
  const underLimit = size < MAX_BYTES;
  const pct = (size / MAX_BYTES) * 100;

  els.statDims.textContent = `${meta.width} × ${meta.height}`;
  els.statFps.textContent = meta.frameCount === 1 ? "Static (1f)" : `${meta.fps} fps`;
  els.statColors.textContent = `${meta.colors} colors`;
  els.statScale.textContent = `${Math.round(meta.scale * 100)}%`;

  els.budgetPercent.textContent = `${pct.toFixed(1)}%`;
  els.budgetFill.style.width = `${Math.min(100, pct)}%`;

  els.outputWarning.classList.add("hidden");
  els.outputWarning.classList.remove("danger");
  els.outputWarning.textContent = "";

  if (underLimit) {
    els.fileSizeBadge.textContent = `✓ ${formatBytes(size)}`;
    els.fileSizeBadge.className = "size-badge badge-ok";
    els.budgetFill.style.backgroundColor = pct > 92 ? "var(--warn)" : "var(--accent)";

    // Friendly advisory if heavy compression was required
    if (meta.scale < 0.45 || (meta.fps <= 6 && meta.colors <= 32 && meta.scale < 0.65)) {
      els.outputWarning.classList.remove("hidden");
      els.outputWarning.textContent =
        "Under 1 MB achieved with heavy compression. Trimming the clip shorter will preserve higher resolution and smoother motion.";
    }
  } else {
    els.fileSizeBadge.textContent = `⚠ ${formatBytes(size)}`;
    els.fileSizeBadge.className = "size-badge badge-over";
    els.budgetFill.style.backgroundColor = "var(--danger)";

    const clipDur = Math.max(0.1, state.trimEnd - state.trimStart);
    const suggestedSec = Math.max(0.5, (clipDur * (MAX_BYTES * 0.85)) / size);
    els.outputWarning.classList.remove("hidden");
    els.outputWarning.classList.add("danger");
    els.outputWarning.textContent =
      `Clip is too long to compress cleanly under 1 MB (even at 6 fps, 32 colors, ${Math.round(meta.scale * 100)}% scale). Try trimming to under ~${suggestedSec.toFixed(1)}s and generate again.`;
  }
}

// Main Strict <1MB Compression Loop
async function generateGif() {
  if (!state.videoFile || state.isEncoding) return;
  stopTrimPreview();

  state.isEncoding = true;
  state.cancelRequested = false;
  els.generateBtn.disabled = true;
  els.generateBtnText.textContent = "Compressing…";
  els.progressCard.classList.remove("hidden");
  els.cancelEncodeBtn.classList.remove("hidden");
  els.attemptLog.innerHTML = "";
  els.progressBarFill.style.width = "4%";
  els.progressTitle.textContent = "Optimizing GIF strictly under 1 MB…";
  els.progressDetail.textContent = "Loading open-source encoder…";

  try {
    const gifenc = await loadGifenc();
    const { w: targetW, h: targetH } = getTargetDimensions();
    const trimStart = state.trimStart;
    const trimEnd = state.trimEnd;
    const trimDur = Math.max(0.1, trimEnd - trimStart);

    // Determine safe capture resolution for our reusable frame cache
    // Keep RAM safe even for 2400x550 banners & long clips
    const isSingleStaticGif = state.sourceType === "gif" && state.isStaticGif;
    let sourceMaxFps = 15;
    if (state.sourceType === "gif" && !isSingleStaticGif && state.gifSourceFrames.length > 1) {
      const visibleFrames = state.gifSourceFrames.filter(
        (f) => f.endSec > trimStart && f.startSec < trimEnd
      ).length;
      const estimatedGifFps = Math.ceil(Math.max(2, visibleFrames) / trimDur);
      sourceMaxFps = clamp(estimatedGifFps, 2, 15);
    }
    const baseFps = sourceMaxFps;
    const maxFrames = isSingleStaticGif
      ? 1
      : Math.min(180, Math.max(2, Math.round(trimDur * baseFps)));
    const effectiveCaptureFps = maxFrames / trimDur;
    const rawPixelsPerFrame = targetW * targetH;
    const maxTotalBytes = 150 * 1024 * 1024; // ~150 MB cache cap
    let cacheScale = 1.0;
    if (rawPixelsPerFrame * 4 * maxFrames > maxTotalBytes) {
      cacheScale = Math.sqrt(maxTotalBytes / (rawPixelsPerFrame * 4 * maxFrames));
      cacheScale = clamp(cacheScale, 0.28, 1.0);
    }
    const { w: capW, h: capH } = getScaledDimensions(targetW, targetH, cacheScale);

    els.progressDetail.textContent = `Extracting ${maxFrames} frame${maxFrames === 1 ? "" : "s"} (${capW}×${capH} base cache)…`;
    const timestamps = createTimestampGrid(trimStart, trimEnd, effectiveCaptureFps, isSingleStaticGif);
    const baseFrames = await captureFramesForTimestamps(
      timestamps,
      capW,
      capH,
      state.fitMode,
      state.bgColor,
      (ratio) => {
        els.progressBarFill.style.width = `${Math.round(5 + ratio * 35)}%`;
      }
    );

    if (cacheScale < 1.0) {
      appendLog(
        `Large clip cached at ${Math.round(cacheScale * 100)}% (${capW}×${capH})`,
        `${baseFrames.length} frames`,
        "probe"
      );
    }

    const ladder = buildCompressionLadder(state.priority);
    let bestUnder = null;
    let smallestSeen = null;

    // Fast probe to skip tiers that are obviously far over 1 MB (> 2.4x budget)
    let skipUntilScale = null;
    let skipUntilFps = null;
    const seenTierKeys = new Set();

    for (let i = 0; i < ladder.length; i++) {
      if (state.cancelRequested) throw new Error("CANCELLED");
      const rawTier = ladder[i];
      const tier = {
        ...rawTier,
        // Avoid inflating FPS higher than source GIF's native FPS or upscaling past cache
        fps: Math.min(rawTier.fps, sourceMaxFps),
        scale: Math.min(rawTier.scale, cacheScale)
      };

      const { w: tw, h: th } = getScaledDimensions(targetW, targetH, tier.scale);
      const effectiveTierFps = isSingleStaticGif ? 1 : tier.fps;
      const tierKey = `${tw}x${th}-${effectiveTierFps}-${tier.colors}`;
      if (seenTierKeys.has(tierKey)) {
        continue;
      }
      if (skipUntilScale !== null && tier.scale > skipUntilScale && tier.fps >= (skipUntilFps || 0)) {
        continue;
      }
      seenTierKeys.add(tierKey);

      els.progressDetail.textContent = `Testing ${tw}×${th} · ${tier.fps} fps · ${tier.colors} colors…`;
      const progressPct = 40 + ((i + 1) / ladder.length) * 58;
      els.progressBarFill.style.width = `${Math.min(98, Math.round(progressPct))}%`;
      await nextFrame();

      const result = await encodeCandidateFromCache(
        gifenc,
        baseFrames,
        effectiveCaptureFps,
        tier,
        targetW,
        targetH,
        state.bgColor,
        state.loopMode,
        trimStart,
        trimEnd
      );

      if (!smallestSeen || result.byteLength < smallestSeen.byteLength) {
        smallestSeen = result;
      }

      const label = `${result.width}×${result.height} · ${result.fps} fps · ${result.colors}c · ${Math.round(result.scale * 100)}%`;

      if (result.byteLength < MAX_BYTES) {
        bestUnder = result;
        appendLog(label, `✓ ${formatBytes(result.byteLength)}`, "pass");
        break;
      } else {
        appendLog(label, `${formatBytes(result.byteLength)} (over)`, "over");

        // Smart jump if dramatically oversized (> 2.4 MB) to keep compression fast
        const ratioOver = result.byteLength / MAX_BYTES;
        if (ratioOver > 2.4 && i < ladder.length - 4) {
          // Estimate a scale reduction that brings size closer to 1 MB
          const targetJumpScale = clamp(result.scale / Math.sqrt(ratioOver * 0.72), 0.17, result.scale * 0.86);
          skipUntilScale = targetJumpScale;
          skipUntilFps = result.fps;
        } else {
          skipUntilScale = null;
          skipUntilFps = null;
        }
      }
    }

    const finalResult = bestUnder || smallestSeen;
    if (!finalResult) throw new Error("No frames could be encoded.");

    setOutputBlob(finalResult.bytes, finalResult);
    switchTab("output");

    els.progressBarFill.style.width = "100%";
    if (bestUnder) {
      els.progressTitle.textContent = `Done — ${formatBytes(bestUnder.byteLength)} (strictly under 1 MB)`;
      els.progressDetail.textContent = `${bestUnder.width}×${bestUnder.height} · ${bestUnder.fps} fps · ${bestUnder.colors} colors · ${bestUnder.frameCount} frames`;
    } else {
      els.progressTitle.textContent = "Finished — Clip exceeded 1 MB even at minimum settings";
      els.progressDetail.textContent = `Smallest attempt: ${formatBytes(finalResult.byteLength)}. Trim the clip shorter for a clean < 1 MB banner.`;
    }
  } catch (err) {
    if (err && err.message === "CANCELLED") {
      els.progressTitle.textContent = "Compression cancelled";
      els.progressDetail.textContent = "Adjust trim range or preset and click Generate GIF.";
    } else {
      els.progressTitle.textContent = "Encoding error";
      els.progressDetail.textContent = err?.message || "Something went wrong while generating the GIF.";
    }
  } finally {
    state.isEncoding = false;
    state.cancelRequested = false;
    els.generateBtn.disabled = !state.videoFile;
    els.generateBtnText.textContent = "Generate GIF (< 1 MB)";
    els.cancelEncodeBtn.classList.add("hidden");
  }
}

// Event Wiring
function bindPresetButtons() {
  const allPresetButtons = document.querySelectorAll("[data-preset]");
  allPresetButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const preset = btn.getAttribute("data-preset");
      state.preset = preset;

      allPresetButtons.forEach((b) => b.classList.toggle("active", b.getAttribute("data-preset") === preset));
      updateAutoFilename();
      renderSourcePreview();
    });
  });

  const onCustomDimChange = () => {
    state.customWidth = clamp(Math.round(Number(els.customWidth.value) || 32), 32, 3840);
    state.customHeight = clamp(Math.round(Number(els.customHeight.value) || 32), 32, 3840);
    state.preset = "custom";
    document.querySelectorAll("[data-preset]").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-preset") === "custom");
    });
    updateAutoFilename();
    renderSourcePreview();
  };

  els.customWidth.addEventListener("input", onCustomDimChange);
  els.customHeight.addEventListener("input", onCustomDimChange);
}

function bindToggles() {
  // Fit / Contain vs Crop / Fill
  els.fitModeToggle.querySelectorAll("[data-fit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fit = btn.getAttribute("data-fit");
      state.fitMode = fit;
      els.fitModeToggle.querySelectorAll("[data-fit]").forEach((b) => {
        const active = b.getAttribute("data-fit") === fit;
        b.classList.toggle("active", active);
        b.setAttribute("aria-checked", String(active));
      });
      renderSourcePreview();
    });
  });

  // Letterbox background swatches & picker
  const dots = document.querySelectorAll(".color-dot");
  dots.forEach((dot) => {
    dot.addEventListener("click", () => {
      const color = dot.getAttribute("data-color");
      state.bgColor = color;
      els.bgColorPicker.value = color;
      dots.forEach((d) => d.classList.toggle("active", d === dot));
      renderSourcePreview();
    });
  });

  els.bgColorPicker.addEventListener("input", (e) => {
    state.bgColor = e.target.value;
    dots.forEach((d) => d.classList.remove("active"));
    renderSourcePreview();
  });

  // Loop Mode (Infinite Loop / Play Once)
  els.loopModeToggle.querySelectorAll("[data-loop]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const loop = btn.getAttribute("data-loop");
      state.loopMode = loop;
      els.loopModeToggle.querySelectorAll("[data-loop]").forEach((b) => {
        const active = b.getAttribute("data-loop") === loop;
        b.classList.toggle("active", active);
        b.setAttribute("aria-checked", String(active));
      });
      // Immediately update the generated GIF bytes so preview & export stay in sync
      if (state.outputMeta) {
        applyLoopModeToCurrentOutput();
      }
    });
  });

  // Compression priority
  els.priorityToggle.querySelectorAll("[data-priority]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const prio = btn.getAttribute("data-priority");
      state.priority = prio;
      els.priorityToggle.querySelectorAll("[data-priority]").forEach((b) => {
        const active = b.getAttribute("data-priority") === prio;
        b.classList.toggle("active", active);
        b.setAttribute("aria-checked", String(active));
      });
    });
  });

  // Preview backdrop toggle
  els.previewBackdropGroup.querySelectorAll("[data-backdrop]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const bd = btn.getAttribute("data-backdrop");
      els.previewBackdropGroup.querySelectorAll("[data-backdrop]").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      els.gifPreviewBox.classList.remove("backdrop-dark", "backdrop-light", "backdrop-checker");
      els.gifPreviewBox.classList.add(`backdrop-${bd}`);
    });
  });

  // Replay GIF (especially helpful when Play Once is active)
  els.replayGifBtn.addEventListener("click", () => {
    if (!state.outputBlob) return;
    if (state.outputUrl) URL.revokeObjectURL(state.outputUrl);
    state.outputUrl = URL.createObjectURL(state.outputBlob);
    els.gifPreviewImg.src = state.outputUrl;
  });
}

function bindUpload() {
  const triggerPick = () => els.fileInput.click();
  els.browseBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    triggerPick();
  });
  els.dropzone.addEventListener("click", triggerPick);
  els.dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      triggerPick();
    }
  });
  els.replaceVideoBtn.addEventListener("click", triggerPick);

  els.fileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = "";
  });

  ["dragenter", "dragover"].forEach((evt) => {
    els.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropzone.classList.add("dragover");
    });
  });
  ["dragleave", "drop"].forEach((evt) => {
    els.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropzone.classList.remove("dragover");
    });
  });
  els.dropzone.addEventListener("drop", (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  });

  // Also allow dropping a replacement clip directly onto the active stage
  els.stageCard.addEventListener("dragover", (e) => e.preventDefault());
  els.stageCard.addEventListener("drop", (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  });
}

function bindTrimControls() {
  let seekDebounce = null;
  const previewAt = (t) => {
    if (state.isPlayingTrim) stopTrimPreview();
    switchTab("source");
    if (state.sourceType === "gif") {
      state.currentGifTime = clamp(t, 0, Math.max(0, state.duration));
      renderSourcePreview();
      updatePlayhead();
      return;
    }
    clearTimeout(seekDebounce);
    seekDebounce = setTimeout(async () => {
      await seekSource(t);
      renderSourcePreview();
      updatePlayhead();
    }, 30);
  };

  els.trimStartRange.addEventListener("input", () => {
    state.trimStart = parseFloat(els.trimStartRange.value);
    syncTrimUI();
    previewAt(state.trimStart);
  });

  els.trimEndRange.addEventListener("input", () => {
    state.trimEnd = parseFloat(els.trimEndRange.value);
    syncTrimUI();
    previewAt(Math.max(state.trimStart, state.trimEnd - 0.05));
  });

  els.trimStartInput.addEventListener("change", () => {
    state.trimStart = parseFloat(els.trimStartInput.value) || 0;
    syncTrimUI();
    previewAt(state.trimStart);
  });

  els.trimEndInput.addEventListener("change", () => {
    state.trimEnd = parseFloat(els.trimEndInput.value) || state.duration;
    syncTrimUI();
    previewAt(Math.max(state.trimStart, state.trimEnd - 0.05));
  });

  els.playTrimBtn.addEventListener("click", toggleTrimPreview);
}

function bindActions() {
  els.tabSource.addEventListener("click", () => switchTab("source"));
  els.tabOutput.addEventListener("click", () => {
    if (!els.tabOutput.disabled) switchTab("output");
  });

  els.generateBtn.addEventListener("click", generateGif);
  els.cancelEncodeBtn.addEventListener("click", () => {
    state.cancelRequested = true;
  });

  els.filenameInput.addEventListener("input", () => {
    state.filenameManual = true;
    updateFilenamePreview();
  });

  els.filenameInput.addEventListener("blur", () => {
    els.filenameInput.value = toKebabCase(els.filenameInput.value);
    updateFilenamePreview();
  });

  els.downloadBtn.addEventListener("click", () => {
    if (!state.outputBlob) return;
    const filename = updateFilenamePreview();
    const url = URL.createObjectURL(state.outputBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

// Initialize
function init() {
  bindUpload();
  bindPresetButtons();
  bindToggles();
  bindTrimControls();
  bindActions();
  updateFilenamePreview();
  renderSourcePreview();

  // Warm up gifenc in the background
  loadGifenc().catch(() => {
    // Status badge already updated; will retry on Generate click
  });
}

init();
