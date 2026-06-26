/**
 * Sonosphere — p5.js Audio Latent-Space Visualizer
 *
 * Loads an audio track, computes an offline STFT → mel spectrogram → PCA,
 * then renders a four-panel dashboard.  The 3D latent-space projection
 * is the primary visual element; smaller side panels show the 2D projection,
 * waveform + mel spectrogram, and spectral-centroid plot.
 *
 * All heavy DSP and PCA run once during track loading.  The draw loop
 * reads only pre-computed arrays, keeping animation responsive.
 */

// ============================================================
//  CONFIGURATION
// ============================================================

/** Audio track filenames (relative to assets/) */
const trackNames = [
  'Across the Stars Love Theme Star Wars Episode 2.mp3',
  'Crow Sound Effect.mp3',
  'F1 2000 Ferrari F1-2000 Onboard Engine Sounds.mp3',
  'Immanuel Wilkins Quartet Go Head Get Down Performance.mp3',
  "Upswingin' Whiplash (2014).mp3",
  'Whiplash Finale (Caravan) (Part 2) Whiplash (2014) 1080p HD.mp3',
  'test_intricate.wav',
  'test_sweep.wav'
];

/** Number of mel-scale filterbank bands (8–128) */
let melBands = 48;

/** STFT hop size in samples (64–4096) */
let hopSize = 512;

/** In-memory cache of loaded SoundFile objects, keyed by filename */
let sounds = {};

// ============================================================
//  UI STATE
// ============================================================

/** Track-selection dropdown */
let selector;
/** Mel-bands slider */
let melSlider;
/** Hop-size slider */
let hopSlider;
/** Slider-value label (mel bands) */
let melLabel;
/** Slider-value label (hop size) */
let hopLabel;
/** Apply / re-process button */
let applyBtn;
/** Play / pause button */
let playBtn;
/** Currently loaded SoundFile (null until a track is chosen) */
let currentSound = null;
/** Filename of the loaded track (used for display & re-processing) */
let currentFileName = '';
/** Whether the audio is currently playing */
let isPlaying = false;
/** Short status message shown in the bottom-right HUD */
let statusText = '';
/** When true, draw() renders a loading overlay instead of panels */
let needsReset = false;

// ============================================================
//  PANEL LAYOUT
// ============================================================

/** Layout dimensions computed by computeLayout() */
let L = {};

/**
 * Compute panel positions based on the current canvas size.
 *
 *  ┌──────────────────────────────┬─────────────┐
 *  │          Controls            │   Controls   │
 *  ├──────────────────────────────┼─────────────┤
 *  │                              │ 2D Latent    │
 *  │      3D Latent Space         ├─────────────┤
 *  │       (main, ~65%)           │ Wave + Spec  │
 *  │                              ├─────────────┤
 *  │                              │ Centroid     │
 *  └──────────────────────────────┴─────────────┘
 */
function computeLayout() {
  let pad = 10;
  let ctrlH = 76;
  let cw = width, ch = height;
  let availW = cw - pad * 3;
  let availH = ch - ctrlH - pad * 3;

  let leftW = availW * 0.65;
  let rightW = availW * 0.35;
  let smallH = (availH - pad * 2) / 3;

  L = {
    pad, ctrlH,
    p: [
      // 0 — 2D latent (top-right)
      { x: pad + leftW + pad, y: ctrlH + pad,       w: rightW, h: smallH, label: '2D Latent' },
      // 1 — 3D latent (left column, main)
      { x: pad,                y: ctrlH + pad,       w: leftW,  h: availH, label: '3D Latent Space' },
      // 2 — waveform + spectrogram (middle-right)
      { x: pad + leftW + pad, y: ctrlH + pad + smallH + pad, w: rightW, h: smallH, label: 'Waveform + Freq' },
      // 3 — spectral centroid (bottom-right)
      { x: pad + leftW + pad, y: ctrlH + pad + (smallH + pad) * 2, w: rightW, h: smallH, label: 'Centroid' }
    ]
  };
}

// ============================================================
//  PRE-COMPUTED DATA  (populated during processing)
// ============================================================

/** Container for all data computed once per track load. */
let P = {
  wavePts: [],        // decimated waveform samples (Float64Array)
  melSpec: [],        // array of Float64Array – one per frame, length = melBands
  centroids: [],      // spectral centroid per frame (Float64Array)
  centroidMin: 0,     // running minimum centroid value
  centroidMax: 1,     // running maximum centroid value
  mean: [],           // mean of mel frames (length = melBands)
  pc1: [],            // first principal component vector
  pc2: [],            // second principal component vector
  eigval1: 0,         // eigenvalue for PC1
  eigval2: 0,         // eigenvalue for PC2
  projected: [],      // array of {s1, s2} — 2D projection of each frame
  s1Min: 0, s1Max: 0,// PC1 range (with padding)
  s2Min: 0, s2Max: 0,// PC2 range (with padding)
  maxMelEnergy: 0,    // global peak mel energy (for rendering)
  totalFrames: 0,     // number of STFT frames
  duration: 0,        // audio duration in seconds
  melFilters: null,   // triangular mel filterbank
  bg2D: null,         // pre-rendered 2D scatter background (p5.Graphics)
  specImg: null,      // pre-rendered mel spectrogram (p5.Image)
  centroidBg: null,   // pre-rendered centroid plot (p5.Graphics)
  waveBg: null        // pre-rendered waveform (p5.Graphics)
};

// 3D rotation state
let rotX3D = -0.4, rotY3D = 0.6;
let dragX = 0, dragY = 0, isDragging = false;

// ============================================================
//  P5 LIFECYCLE
// ============================================================

/** p5 preload — currently unused. */
function preload() {}

/**
 * p5 setup — create canvas, compute layout, build UI.
 * Called once on page load.
 */
function setup() {
  createCanvas(windowWidth, windowHeight);
  computeLayout();
  createUI();
}

/**
 * Main draw loop — runs every frame.
 * Shows a loading screen while processing, then renders all panels
 * and the HUD.  Updates the playhead position when audio is playing.
 */
function draw() {
  background(8, 8, 16);

  if (needsReset) {
    drawLoading();
    return;
  }

  drawPanels();

  if (!P.totalFrames) {
    drawPanelCenter(0, 'Load a track');
    drawPanelCenter(1, 'Load a track');
    drawPanelCenter(2, 'Load a track');
    drawPanelCenter(3, 'Load a track');
    return;
  }

  // Compute current frame index from audio playback position
  let idx = -1;
  if (isPlaying && currentSound && currentSound.duration() > 0) {
    idx = floor(currentSound.currentTime() / currentSound.duration() * P.totalFrames);
    idx = constrain(idx, 0, P.totalFrames - 1);
  }

  draw2DLatent(idx);
  draw3DLatent(idx);
  drawWaveSpec(idx);
  drawCentroid(idx);
  drawHUD();
}

// ============================================================
//  COLOR HELPERS
// ============================================================

/**
 * Map a spectral centroid value to a hue angle.
 *
 * @param {number} c – centroid value (0–1 normalized)
 * @returns {number} hue in [15, 280] (warm red → cool purple)
 */
function centroidHue(c) {
  let t = map(c, P.centroidMin, P.centroidMax, 0, 1);
  t = constrain(t, 0, 1);
  return lerp(15, 280, t);
}

/**
 * Convert HSB → RGB without creating a p5.Color object.
 * Used during pixel-array spectrogram rendering for performance.
 *
 * @param {number} h – hue (0–360)
 * @param {number} s – saturation (0–100)
 * @param {number} b – brightness (0–100)
 * @returns {number[]} [r, g, b] each 0–255
 */
function hsb2rgb(h, s, b) {
  let h2 = h / 60;
  let ci = b * s / 10000;
  let xi = ci * (1 - abs(h2 % 2 - 1));
  let mi = b / 100 - ci;
  let r, g, bl;
  if (h2 < 1)      { r = ci; g = xi; bl = 0; }
  else if (h2 < 2) { r = xi; g = ci; bl = 0; }
  else if (h2 < 3) { r = 0;  g = ci; bl = xi; }
  else if (h2 < 4) { r = 0;  g = xi; bl = ci; }
  else if (h2 < 5) { r = xi; g = 0;  bl = ci; }
  else             { r = ci; g = 0;  bl = xi; }
  return [
    floor((r + mi) * 255),
    floor((g + mi) * 255),
    floor((bl + mi) * 255)
  ];
}

// ============================================================
//  MATH HELPERS  (FFT, mel filterbank, linear algebra)
// ============================================================

/**
 * In-place radix-2 FFT (Cooley–Tukey).  Modifies both arrays.
 *
 * @param {Float64Array} real – real components (in: samples, out: real coeffs)
 * @param {Float64Array} imag – imaginary components (in: zeros, out: imag coeffs)
 */
function fft(real, imag) {
  let n = real.length;
  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tr = real[i]; real[i] = real[j]; real[j] = tr;
      let ti = imag[i]; imag[i] = imag[j]; imag[j] = ti;
    }
  }
  // Butterfly stages
  for (let len = 2; len <= n; len <<= 1) {
    let half = len >> 1;
    let wRe = cos(-TWO_PI / len);
    let wIm = sin(-TWO_PI / len);
    for (let i = 0; i < n; i += len) {
      let cRe = 1, cIm = 0;
      for (let j = 0; j < half; j++) {
        let uRe = real[i + j], uIm = imag[i + j];
        let vRe = real[i + j + half] * cRe - imag[i + j + half] * cIm;
        let vIm = real[i + j + half] * cIm + imag[i + j + half] * cRe;
        real[i + j] = uRe + vRe;
        imag[i + j] = uIm + vIm;
        real[i + j + half] = uRe - vRe;
        imag[i + j + half] = uIm - vIm;
        let tRe = cRe * wRe - cIm * wIm;
        cIm = cRe * wIm + cIm * wRe;
        cRe = tRe;
      }
    }
  }
}

/**
 * Build a mel-scale triangular filterbank.
 * Filters are equally spaced in mel frequency
 * (mel = 2595 * log10(1 + f / 700)).
 *
 * @param {number} numBands – number of mel bands
 * @param {number} fftSize – FFT size (power of 2)
 * @param {number} sr – sample rate in Hz
 * @returns {Float64Array[]} array of numBands filter vectors
 */
function melFilterbank(numBands, fftSize, sr) {
  let nyq = sr / 2;
  let loMel = 0;
  let hiMel = 2595 * log(1 + nyq / 700) / log(10);
  let bins = fftSize / 2 + 1;
  let melPts = [];
  for (let i = 0; i <= numBands + 1; i++) {
    let mel = loMel + (hiMel - loMel) * i / (numBands + 1);
    let hz = 700 * (pow(10, mel / 2595) - 1);
    melPts.push(hz / nyq * (fftSize / 2));
  }
  let filters = [];
  for (let i = 0; i < numBands; i++) {
    let f = new Float64Array(bins);
    let st = floor(melPts[i]);
    let ct = floor(melPts[i + 1]);
    let en = floor(melPts[i + 2]);
    for (let j = st; j < ct; j++) f[j] = (j - melPts[i]) / (melPts[i + 1] - melPts[i]);
    for (let j = ct; j <= en; j++) f[j] = (melPts[i + 2] - j) / (melPts[i + 2] - melPts[i + 1]);
    filters.push(f);
  }
  return filters;
}

/** Dot product of two vectors. */
function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** Normalize a vector in place (L2 norm). */
function normalize(v) {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = sqrt(n);
  if (n < 1e-10) return;
  let inv = 1 / n;
  for (let i = 0; i < v.length; i++) v[i] *= inv;
}

/**
 * Power iteration to find the dominant eigenvector/eigenvalue
 * of the covariance matrix of `data`.
 *
 * @param {Float64Array[]} data – rows are observations
 * @param {Float64Array} m – mean vector (length = d)
 * @param {Float64Array} v – initial vector (length = d)
 * @param {number} iters – number of iterations
 * @returns {number} eigenvalue
 */
function powerIter(data, m, v, iters) {
  let n = data.length, d = data[0].length;
  let temp = new Float64Array(n);
  for (let iter = 0; iter < iters; iter++) {
    for (let i = 0; i < n; i++) {
      let row = data[i];
      let s = 0;
      for (let j = 0; j < d; j++) s += (row[j] - m[j]) * v[j];
      temp[i] = s;
    }
    let sumTemp = 0;
    for (let i = 0; i < n; i++) sumTemp += temp[i];
    let invN = 1 / n;
    for (let j = 0; j < d; j++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += data[i][j] * temp[i];
      v[j] = (s - m[j] * sumTemp) * invN;
    }
    normalize(v);
  }
  let e = 0;
  for (let i = 0; i < n; i++) e += temp[i] * temp[i];
  return sqrt(e / n);
}

// ============================================================
//  AUDIO PROCESSING PIPELINE  (STFT → mel → centroids → PCA)
// ============================================================

/**
 * Kick off the full processing pipeline for the given track.
 * Reads from currentSound.buffer, runs STFT, mel filterbank,
 * centroid extraction, waveform decimation, and PCA sequentially
 * (each step chained via setTimeout to keep the UI responsive).
 */
function startProcess() {
  let buf = currentSound.buffer;
  if (!buf) { statusText = 'No audio buffer'; return; }

  statusText = 'STFT...';
  let samples = buf.getChannelData(0);
  P.duration = buf.duration;

  setTimeout(() => {
    try {
      let fftSize = max(256, 1 << ceil(Math.log2(melBands * 6)));
      if (fftSize > 4096) fftSize = 4096;

      stepSTFT(samples, fftSize);
    } catch (e) {
      statusText = 'Error: ' + e.message;
      console.error(e);
    }
  }, 30);
}

/**
 * Step 1 — compute STFT magnitude spectra for all frames.
 * Uses a Hann window and custom radix-2 FFT.
 */
function stepSTFT(samples, fftSize) {
  let halfFft = fftSize / 2;
  let numFrames = floor((samples.length - fftSize) / hopSize) + 1;
  if (numFrames < 2) { statusText = 'Audio too short'; return; }

  statusText = 'FFT (' + numFrames + ' frames, ' + fftSize + '-pt)...';
  let win = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    win[i] = 0.5 * (1 - cos(TWO_PI * i / (fftSize - 1)));
  }

  let rawSpec = [];
  for (let f = 0; f < numFrames; f++) {
    let off = f * hopSize;
    let real = new Float64Array(fftSize);
    let imag = new Float64Array(fftSize);
    for (let i = 0; i < fftSize && off + i < samples.length; i++) {
      real[i] = samples[off + i] * win[i];
    }
    fft(real, imag);
    let mag = new Float64Array(halfFft + 1);
    for (let i = 0; i <= halfFft; i++) {
      mag[i] = sqrt(real[i] * real[i] + imag[i] * imag[i]);
    }
    rawSpec.push(mag);
  }

  statusText = 'Mel filterbank (' + melBands + ' bands)...';
  setTimeout(() => stepMel(rawSpec, fftSize, numFrames), 30);
}

/**
 * Step 2 — apply the mel filterbank to each raw spectrum.
 */
function stepMel(rawSpec, fftSize, numFrames) {
  let sr = currentSound.buffer.sampleRate;
  let filters = melFilterbank(melBands, fftSize, sr);
  P.melFilters = filters;

  let melFrames = [];
  let maxE = 0;
  for (let f = 0; f < rawSpec.length; f++) {
    let bands = new Float64Array(melBands);
    for (let b = 0; b < melBands; b++) {
      let sum = 0;
      let ft = filters[b];
      let mg = rawSpec[f];
      for (let i = 0; i < mg.length; i++) sum += mg[i] * ft[i];
      bands[b] = sum;
      if (sum > maxE) maxE = sum;
    }
    melFrames.push(bands);
  }
  P.melSpec = melFrames;
  P.maxMelEnergy = maxE || 1;
  P.totalFrames = numFrames;

  statusText = 'Centroids...';
  setTimeout(() => stepCentroids(melFrames), 30);
}

/**
 * Step 3 — compute spectral centroid per frame.
 * Centroid = weighted mean of frequency bin index.
 */
function stepCentroids(melFrames) {
  let cents = new Float64Array(melFrames.length);
  let cMin = Infinity, cMax = -Infinity;
  for (let i = 0; i < melFrames.length; i++) {
    let w = 0, t = 0;
    let row = melFrames[i];
    for (let b = 0; b < row.length; b++) {
      w += b * row[b];
      t += row[b];
    }
    let c = t > 1e-8 ? w / t / (row.length - 1) : 0;
    cents[i] = c;
    if (c > 0) { if (c < cMin) cMin = c; if (c > cMax) cMax = c; }
  }
  P.centroids = cents;
  if (cMin === Infinity) { cMin = 0; cMax = 1; }
  if (cMin === cMax) { cMin *= 0.9; cMax = cMax * 1.1 || 1; }
  P.centroidMin = cMin;
  P.centroidMax = cMax;

  statusText = 'Waveform...';
  setTimeout(() => stepWaveform(), 30);
}

/**
 * Step 4 — decimate the raw waveform for display.
 */
function stepWaveform() {
  let buf = currentSound.buffer;
  let samples = buf.getChannelData(0);
  let numPts = min(5000, samples.length);
  let pts = new Float64Array(numPts);
  let step = samples.length / numPts;
  for (let i = 0; i < numPts; i++) {
    let idx = floor(i * step);
    pts[i] = samples[idx] || 0;
  }
  P.wavePts = pts;

  statusText = 'PCA (' + P.totalFrames + ' frames)...';
  setTimeout(stepPCA, 30);
}

/**
 * Step 5 — batch PCA via power iteration (2 components).
 * Computes mean, PC1, PC2, then projects all frames.
 */
function stepPCA() {
  if (P.totalFrames < 2) { statusText = 'Not enough frames'; return; }
  let d = P.melSpec[0].length;
  let frames = P.melSpec;

  // Mean
  let m = new Float64Array(d);
  let inv = 1 / frames.length;
  for (let r = 0; r < frames.length; r++) {
    let row = frames[r];
    for (let i = 0; i < d; i++) m[i] += row[i] * inv;
  }

  // PC1 via power iteration
  let v1 = new Float64Array(d);
  for (let i = 0; i < d; i++) v1[i] = random(-1, 1);
  normalize(v1);
  let ev1 = powerIter(frames, m, v1, 20);
  let pc1a = Array.from(v1);

  // Project onto PC1 for deflation
  let proj = new Float64Array(frames.length);
  for (let i = 0; i < frames.length; i++) {
    let row = frames[i];
    let s = 0;
    for (let j = 0; j < d; j++) s += (row[j] - m[j]) * pc1a[j];
    proj[i] = s;
  }

  // PC2 via deflated power iteration
  let v2 = new Float64Array(d);
  for (let i = 0; i < d; i++) v2[i] = random(-1, 1);
  normalize(v2);
  for (let iter = 0; iter < 20; iter++) {
    let temp = new Float64Array(frames.length);
    for (let i = 0; i < frames.length; i++) {
      let row = frames[i];
      let s = 0;
      for (let j = 0; j < d; j++) s += ((row[j] - m[j]) - proj[i] * pc1a[j]) * v2[j];
      temp[i] = s;
    }
    let sumTemp = 0;
    for (let i = 0; i < frames.length; i++) sumTemp += temp[i];
    let invN = 1 / frames.length;
    for (let j = 0; j < d; j++) {
      let s = 0;
      for (let i = 0; i < frames.length; i++) s += (frames[i][j] - m[j]) * temp[i];
      v2[j] = (s - m[j] * sumTemp) * invN;
    }
    let pd = dot(pc1a, v2);
    for (let j = 0; j < d; j++) v2[j] -= pd * pc1a[j];
    normalize(v2);
  }
  let pc2a = Array.from(v2);

  // Eigenvalue
  let e2 = 0;
  for (let i = 0; i < frames.length; i++) {
    let row = frames[i];
    let s = 0;
    for (let j = 0; j < d; j++) s += (row[j] - m[j]) * pc2a[j];
    e2 += s * s;
  }
  let ev2 = sqrt(e2 / frames.length);

  P.mean = Array.from(m);
  P.pc1 = pc1a;
  P.pc2 = pc2a;
  P.eigval1 = ev1;
  P.eigval2 = ev2;

  // Project all frames onto both PCs
  let projAll = [];
  let s1mn = Infinity, s1mx = -Infinity, s2mn = Infinity, s2mx = -Infinity;
  for (let i = 0; i < frames.length; i++) {
    let row = frames[i];
    let s1 = 0, s2 = 0;
    for (let j = 0; j < d; j++) {
      let c = row[j] - m[j];
      s1 += c * pc1a[j];
      s2 += c * pc2a[j];
    }
    projAll.push({ s1, s2 });
    if (s1 < s1mn) s1mn = s1;
    if (s1 > s1mx) s1mx = s1;
    if (s2 < s2mn) s2mn = s2;
    if (s2 > s2mx) s2mx = s2;
  }
  P.projected = projAll;
  let pad = 0.15;
  let d1 = (s1mx - s1mn) || 1;
  P.s1Min = s1mn - d1 * pad;
  P.s1Max = s1mx + d1 * pad;
  let d2 = (s2mx - s2mn) || 1;
  P.s2Min = s2mn - d2 * pad;
  P.s2Max = s2mx + d2 * pad;

  statusText = 'Rendering...';
  setTimeout(renderAll, 50);
}

// ============================================================
//  STATIC RENDERING  (runs once after PCA, creates offscreen buffers)
// ============================================================

/**
 * Pre-render all static panel backgrounds after processing completes.
 * Creates offscreen p5.Graphics and p5.Image buffers so the draw loop
 * only composites them.
 */
function renderAll() {
  render2DBG();
  renderWaveBG();
  renderSpecImage();
  renderCentroidBG();

  statusText = P.totalFrames + ' frames  ▶ to play';
  playBtn.html('▶');
  playBtn.style('color', '#ddd');
  playBtn.removeAttribute('disabled');
  needsReset = false;
}

/** Retrieve a panel layout rect by index. */
function panelRect(i) {
  return L.p[i];
}

/** Pre-render the 2D latent-space scatter plot (PC1 × PC2). */
function render2DBG() {
  let p = panelRect(0);
  let cx = p.x + p.w / 2, cy = p.y + p.h / 2;
  let sz = min(p.w, p.h) * 0.75;
  let r1 = max(abs(P.s1Min), abs(P.s1Max));
  let r2 = max(abs(P.s2Min), abs(P.s2Max));
  let range = max(r1, r2, 0.01);
  let sc = sz * 0.5 / range;

  let g = createGraphics(p.w, p.h);
  g.colorMode(HSB, 360, 100, 100, 100);
  g.background(12, 12, 24);

  // Grid
  g.stroke(0, 0, 100, 5);
  g.strokeWeight(0.5);
  for (let gv = -range; gv <= range; gv += range * 0.25) {
    let x1 = gv * sc + p.w / 2;
    let y1 = -range * sc + p.h / 2;
    let x2 = gv * sc + p.w / 2;
    let y2 = range * sc + p.h / 2;
    g.line(x1, y1, x2, y2);
    g.line(-range * sc + p.w / 2, gv * sc + p.h / 2, range * sc + p.w / 2, gv * sc + p.h / 2);
  }

  // Scatter points colored by spectral centroid
  let dec = max(1, floor(P.totalFrames / 12000));
  for (let i = 0; i < P.totalFrames; i += dec) {
    let pt = P.projected[i];
    let x = pt.s1 * sc + p.w / 2;
    let y = pt.s2 * sc + p.h / 2;
    if (x < 0 || x > p.w || y < 0 || y > p.h) continue;
    let h = centroidHue(P.centroids[i]);
    g.stroke(h, 65, 55, 10);
    g.strokeWeight(1.2);
    g.point(x, y);
  }

  // Axes
  g.stroke(0, 0, 100, 10);
  g.strokeWeight(1);
  g.line(p.w / 2 - sz * 0.48, p.h / 2, p.w / 2 + sz * 0.48, p.h / 2);
  g.line(p.w / 2, p.h / 2 - sz * 0.48, p.w / 2, p.h / 2 + sz * 0.48);

  g.fill(0, 0, 100, 22);
  g.noStroke();
  g.textFont('monospace');
  g.textSize(9);
  g.textAlign(LEFT, TOP);
  let v1 = P.eigval1 + P.eigval2 > 0 ? (P.eigval1 / (P.eigval1 + P.eigval2) * 100) : 0;
  let v2 = P.eigval1 + P.eigval2 > 0 ? (P.eigval2 / (P.eigval1 + P.eigval2) * 100) : 0;
  g.text('PC1 ' + nf(v1, 0, 1) + '%', p.w / 2 + 5, p.h / 2 + 4);
  g.textAlign(RIGHT, BOTTOM);
  g.text('PC2 ' + nf(v2, 0, 1) + '%', p.w / 2 - 4, p.h / 2 - 5);
  P.bg2D = g;
}

/** Pre-render the waveform display (left half of panel 2). */
function renderWaveBG() {
  let p = panelRect(2);
  let hw = floor(p.w / 2);
  let g = createGraphics(hw, p.h);
  g.background(12, 12, 24);
  g.noFill();
  g.stroke(0, 0, 100, 12);
  g.strokeWeight(0.5);

  let midY = p.h / 2;
  let ampScale = p.h * 0.4;
  g.beginShape();
  for (let i = 0; i < P.wavePts.length; i++) {
    let x = (i / P.wavePts.length) * hw;
    let y = midY + P.wavePts[i] * ampScale;
    g.vertex(x, y);
  }
  g.endShape();
  P.waveBg = g;
}

/**
 * Pre-render the mel spectrogram as a p5.Image pixel array.
 * Each pixel's brightness encodes the energy in that mel band;
 * hue is derived from the frame's spectral centroid.
 */
function renderSpecImage() {
  let p = panelRect(2);
  let hw = floor(p.w / 2);
  let img = createImage(hw, p.h);
  img.loadPixels();

  let numBands = melBands;
  let maxE = P.maxMelEnergy;

  for (let x = 0; x < hw; x++) {
    let fi = floor(x / hw * P.totalFrames);
    fi = constrain(fi, 0, P.totalFrames - 1);
    let h = centroidHue(P.centroids[fi]);

    for (let y = 0; y < p.h; y++) {
      let bi = floor(y / p.h * numBands);
      bi = constrain(bi, 0, numBands - 1);
      let energy = P.melSpec[fi][bi];
      let b = constrain(pow(energy / maxE, 0.4) * 100, 0, 100);

      let rgb = hsb2rgb(h, 70, b);
      let idx = (y * hw + x) * 4;
      img.pixels[idx]     = rgb[0];
      img.pixels[idx + 1] = rgb[1];
      img.pixels[idx + 2] = rgb[2];
      img.pixels[idx + 3] = 255;
    }
  }
  img.updatePixels();
  P.specImg = img;
}

/** Pre-render the spectral centroid time-series plot. */
function renderCentroidBG() {
  let p = panelRect(3);
  let g = createGraphics(p.w, p.h);
  g.colorMode(HSB, 360, 100, 100, 100);
  g.background(12, 12, 24);

  let cMin = P.centroidMin, cMax = P.centroidMax;
  let cRange = cMax - cMin || 1;
  let cxPad = 40, cyPad = 30;
  let plotW = p.w - cxPad * 2, plotH = p.h - cyPad * 2;

  // Grid
  g.stroke(0, 0, 100, 5);
  g.strokeWeight(0.5);
  for (let gi = 0; gi <= 4; gi++) {
    let x = cxPad + (gi / 4) * plotW;
    let y = cyPad + (gi / 4) * plotH;
    g.line(x, cyPad, x, cyPad + plotH);
    g.line(cxPad, y, cxPad + plotW, y);
  }

  // Axes
  g.stroke(0, 0, 100, 10);
  g.strokeWeight(1);
  g.line(cxPad, cyPad + plotH, cxPad + plotW, cyPad + plotH);
  g.line(cxPad, cyPad, cxPad, cyPad + plotH);

  g.fill(0, 0, 100, 15);
  g.noStroke();
  g.textFont('monospace');
  g.textSize(8);
  g.textAlign(LEFT, BOTTOM);
  g.text('0', cxPad, cyPad + plotH + 12);
  g.textAlign(RIGHT, BOTTOM);
  g.text(nf(P.duration, 0, 1) + 's', cxPad + plotW, cyPad + plotH + 12);
  g.textAlign(LEFT, TOP);
  g.text(nf(cMax, 0, 2), cxPad + 2, cyPad + 2);
  g.textAlign(LEFT, BOTTOM);
  g.text(nf(cMin, 0, 2), cxPad + 2, cyPad + plotH - 2);

  // Colored line
  for (let i = 1; i < P.totalFrames; i++) {
    let x1 = cxPad + ((i - 1) / (P.totalFrames - 1)) * plotW;
    let y1 = cyPad + plotH - ((P.centroids[i - 1] - cMin) / cRange) * plotH;
    let x2 = cxPad + (i / (P.totalFrames - 1)) * plotW;
    let y2 = cyPad + plotH - ((P.centroids[i] - cMin) / cRange) * plotH;
    let h = centroidHue(P.centroids[i]);
    g.stroke(h, 65, 70, 30);
    g.strokeWeight(1.2);
    g.line(x1, y1, x2, y2);

    if (i % max(1, floor(P.totalFrames / 300)) === 0) {
      let h2 = centroidHue(P.centroids[i]);
      g.stroke(h2, 65, 50, 8);
      g.strokeWeight(2);
      g.point(x2, y2);
    }
  }
  P.centroidBg = g;
}

// ============================================================
//  DYNAMIC PANEL DRAWING  (runs every frame, overlays on static bg)
// ============================================================

/** Draw panel backgrounds and borders for all four panels. */
function drawPanels() {
  drawControls();
  for (let i = 0; i < 4; i++) {
    let p = L.p[i];
    noStroke();
    fill(12, 12, 24);
    rect(p.x, p.y, p.w, p.h, 4);
    stroke(0, 0, 100, 6);
    strokeWeight(1);
    noFill();
    rect(p.x, p.y, p.w, p.h, 4);
    noStroke();
    fill(0, 0, 100, 18);
    textFont('monospace');
    textSize(10);
    textAlign(LEFT, TOP);
    text(p.label, p.x + 8, p.y + 6);
  }
}

/** Draw a centered text placeholder in a panel (used before data loads). */
function drawPanelCenter(i, msg) {
  let p = L.p[i];
  fill(255, 30);
  noStroke();
  textAlign(CENTER, CENTER);
  textSize(12);
  textFont('monospace');
  text(msg, p.x + p.w / 2, p.y + p.h / 2);
}

/** Draw the 2D latent-space panel with playhead trail and current dot. */
function draw2DLatent(idx) {
  let p = L.p[0];
  if (P.bg2D) image(P.bg2D, p.x, p.y);

  if (idx < 0 || !P.projected.length) return;

  let sz = min(p.w, p.h) * 0.75;
  let r1 = max(abs(P.s1Min), abs(P.s1Max));
  let r2 = max(abs(P.s2Min), abs(P.s2Max));
  let range = max(r1, r2, 0.01);
  let sc = sz * 0.5 / range;
  let cx = p.x + p.w / 2, cy = p.y + p.h / 2;

  push();
  colorMode(HSB, 360, 100, 100, 100);

  // Fading trail (last 200 frames)
  let trailStart = max(0, idx - 200);
  for (let i = trailStart + 1; i <= idx; i++) {
    let t = (i - trailStart) / max(idx - trailStart, 1);
    let pt0 = P.projected[i - 1], pt1 = P.projected[i];
    let x1 = pt0.s1 * sc + cx, y1 = pt0.s2 * sc + cy;
    let x2 = pt1.s1 * sc + cx, y2 = pt1.s2 * sc + cy;
    let h = centroidHue(P.centroids[i]);
    stroke(h, 70, 85, t * 55);
    strokeWeight(t * 2 + 0.5);
    line(x1, y1, x2, y2);
  }

  // Current-position dot
  if (idx >= 0 && idx < P.projected.length) {
    let pt = P.projected[idx];
    let x = pt.s1 * sc + cx, y = pt.s2 * sc + cy;
    let h = centroidHue(P.centroids[idx]);
    noStroke();
    fill(h, 70, 100, 12);
    ellipse(x, y, 28);
    fill(h, 70, 100, 45);
    ellipse(x, y, 12);
    fill(0, 0, 100, 80);
    ellipse(x, y, 4);
  }
  pop();
}

/**
 * Draw the 3D latent-space panel — the main visual element.
 * Uses a pseudo-3D rotation (yaw × pitch) and perspective divide
 * to project (PC1, PC2, time) → screen space.
 * Supports mouse-drag rotation.
 */
function draw3DLatent(idx) {
  let p = L.p[1];
  if (!P.projected.length) return;

  let sz = min(p.w, p.h) * 0.7;
  let r1 = max(abs(P.s1Min), abs(P.s1Max));
  let r2 = max(abs(P.s2Min), abs(P.s2Max));
  let range = max(r1, r2, 0.01);
  let sc = sz * 0.5 / range;
  let cx = p.x + p.w / 2, cy = p.y + p.h / 2;

  let tRange = P.totalFrames;
  let tScale = sz * 0.6 / tRange;

  push();
  colorMode(HSB, 360, 100, 100, 100);

  // Apply accumulated rotation + current drag deltas
  let rx = rotX3D + dragY * 0.005;
  let ry = rotY3D + dragX * 0.005;
  let cosX = cos(rx), sinX = sin(rx);
  let cosY = cos(ry), sinY = sin(ry);

  /** Rotate a 3D point by (ry, rx) and return projected coords + depth. */
  function r3d(x, y, z) {
    let y1 = y * cosX - z * sinX;
    let z1 = y * sinX + z * cosX;
    let x2 = x * cosY + z1 * sinY;
    let z2 = -x * sinY + z1 * cosY;
    return { sx: x2, sy: y1, depth: z2 };
  }

  // Decimated scatter (~8000 points for performance)
  let dec = max(1, floor(P.totalFrames / 8000));
  for (let i = 0; i < P.totalFrames; i += dec) {
    let pt = P.projected[i];
    let r = r3d(pt.s1 * sc, pt.s2 * sc, i * tScale);
    let scrX = cx + r.sx, scrY = cy + r.sy;
    if (scrX < p.x || scrX > p.x + p.w || scrY < p.y || scrY > p.y + p.h) continue;
    let h = centroidHue(P.centroids[i]);
    let depthFade = constrain(1 / (1 + abs(r.depth) * 0.02), 0.3, 1);
    stroke(h, 60, 40 * depthFade, 8 * depthFade);
    strokeWeight(1.2 * depthFade);
    point(scrX, scrY);
  }

  // 3D trail (last 200 frames)
  let trailStart = max(0, idx - 200);
  for (let i = trailStart + 1; i <= idx; i++) {
    let t = (i - trailStart) / max(idx - trailStart, 1);
    let pt0 = P.projected[i - 1], pt1 = P.projected[i];
    let r0 = r3d(pt0.s1 * sc, pt0.s2 * sc, (i - 1) * tScale);
    let r1 = r3d(pt1.s1 * sc, pt1.s2 * sc, i * tScale);
    let x1 = cx + r0.sx, y1 = cy + r0.sy;
    let x2 = cx + r1.sx, y2 = cy + r1.sy;
    let h = centroidHue(P.centroids[i]);
    stroke(h, 70, 85, t * 50);
    strokeWeight(t * 1.8 + 0.3);
    line(x1, y1, x2, y2);
  }

  // Current-position dot
  if (idx >= 0 && idx < P.projected.length) {
    let pt = P.projected[idx];
    let r = r3d(pt.s1 * sc, pt.s2 * sc, idx * tScale);
    let x = cx + r.sx, y = cy + r.sy;
    let h = centroidHue(P.centroids[idx]);
    let s = constrain(20 / (1 + abs(r.depth) * 0.01), 8, 30);
    noStroke();
    fill(h, 70, 100, 10);
    ellipse(x, y, s * 1.8);
    fill(h, 70, 100, 40);
    ellipse(x, y, s * 0.7);
    fill(0, 0, 100, 75);
    ellipse(x, y, s * 0.25);
  }

  // Axis indicators
  let aLen = sz * 0.45;
  let a1 = r3d(aLen, 0, 0);
  let a2 = r3d(0, aLen, 0);
  let a3 = r3d(0, 0, aLen);
  stroke(0, 0, 100, 18);
  strokeWeight(1);
  line(cx, cy, cx + a1.sx, cy + a1.sy);
  line(cx, cy, cx + a2.sx, cy + a2.sy);
  line(cx, cy, cx + a3.sx, cy + a3.sy);

  fill(0, 0, 100, 20);
  noStroke();
  textFont('monospace');
  textSize(8);
  textAlign(LEFT, TOP);
  text('PC1', cx + a1.sx + 3, cy + a1.sy);
  text('PC2', cx + a2.sx + 3, cy + a2.sy);
  text('time', cx + a3.sx + 3, cy + a3.sy);
  pop();
}

/**
 * Draw the waveform (left half) + mel spectrogram (right half)
 * with playhead lines.
 */
function drawWaveSpec(idx) {
  let p = L.p[2];
  let hw = floor(p.w / 2);

  // Waveform (left half)
  if (P.waveBg) {
    image(P.waveBg, p.x, p.y);
    if (idx >= 0) {
      let wx = p.x + (idx / P.totalFrames) * hw;
      let h = centroidHue(P.centroids[idx]);
      push();
      colorMode(HSB, 360, 100, 100, 100);
      noStroke();
      fill(h, 70, 100, 40);
      rect(wx - 1, p.y + 10, 2, p.h - 20);
      pop();
    }
  }

  // Spectrogram (right half)
  if (P.specImg) {
    image(P.specImg, p.x + hw, p.y);
    if (idx >= 0) {
      let sx = p.x + hw + (idx / P.totalFrames) * hw;
      push();
      colorMode(HSB, 360, 100, 100, 100);
      noStroke();
      fill(0, 0, 100, 50);
      rect(sx - 1, p.y + 10, 2, p.h - 20);
      pop();
    }
  }
}

/** Draw the spectral-centroid time-series panel with playhead dot. */
function drawCentroid(idx) {
  let p = L.p[3];
  if (P.centroidBg) image(P.centroidBg, p.x, p.y);

  if (idx < 0) return;

  let cMin = P.centroidMin, cMax = P.centroidMax;
  let cRange = cMax - cMin || 1;
  let cxPad = 40, cyPad = 30;
  let plotW = p.w - cxPad * 2, plotH = p.h - cyPad * 2;

  let cx2 = p.x + cxPad + (idx / max(P.totalFrames - 1, 1)) * plotW;
  let cy2 = p.y + cyPad + plotH - ((P.centroids[idx] - cMin) / cRange) * plotH;

  let h = centroidHue(P.centroids[idx]);
  push();
  colorMode(HSB, 360, 100, 100, 100);
  noStroke();
  fill(h, 70, 100, 15);
  ellipse(cx2, cy2, 24);
  fill(h, 70, 100, 50);
  ellipse(cx2, cy2, 10);
  fill(0, 0, 100, 80);
  ellipse(cx2, cy2, 3);
  pop();
}

/** Draw the loading overlay while a track is being processed. */
function drawLoading() {
  fill(255, 40);
  noStroke();
  textAlign(CENTER, CENTER);
  textSize(13);
  textFont('monospace');
  text(statusText, width / 2, height / 2);
}

/**
 * Draw the heads-up display: track name (bottom-left) and
 * progress bar + status text (bottom-right).
 */
function drawHUD() {
  if (!currentSound || !P.totalFrames) return;
  noStroke();
  fill(255, 30);
  textAlign(LEFT, BOTTOM);
  textSize(10);
  textFont('monospace');

  let lbl = currentFileName.replace(/\.(mp3|wav)$/, '').replace(/_/g, ' ');
  text(lbl, 14, height - 6);

  // Progress bar
  let progress = 0;
  if (currentSound && currentSound.duration() > 0) {
    progress = currentSound.currentTime() / currentSound.duration();
  }
  let bw = 120, bh = 2;
  let bx = width - bw - 14;
  let by = height - 12;
  noFill();
  stroke(255, 20);
  strokeWeight(1);
  rect(bx, by, bw, bh);
  noStroke();
  fill(180, 140, 255, 50);
  rect(bx, by, bw * progress, bh);

  // Status text
  if (statusText) {
    textAlign(RIGHT, BOTTOM);
    fill(255, 20);
    textSize(10);
    text(statusText, width - 14, height - 18);
  }
}

// ============================================================
//  UI CREATION
// ============================================================

/**
 * Create all UI elements: track selector, mel-bands slider,
 * hop-size slider, apply button, play/pause button.
 */
function createUI() {
  let ys = 14;

  // --- Track selector ---
  selector = createSelect();
  selector.position(14, ys);
  selector.style('font-family', 'monospace');
  selector.style('font-size', '12px');
  selector.style('padding', '5px 8px');
  selector.style('background', 'rgba(0,0,0,0.6)');
  selector.style('color', '#ddd');
  selector.style('border', '1px solid rgba(80,80,120,0.5)');
  selector.style('border-radius', '3px');
  selector.style('outline', 'none');
  selector.option('-- select track --', '');
  for (let n of trackNames) {
    let lbl = n.replace(/\.(mp3|wav)$/, '').replace(/_/g, ' ');
    selector.option(lbl, n);
  }
  selector.changed(() => { if (selector.value()) loadTrack(selector.value()); });

  // --- Mel bands slider ---
  let slx = 230;
  let sp = 185;

  let melLabelHdr = createSpan('Mel bands');
  melLabelHdr.position(slx, ys - 2);
  melLabelHdr.style('font-family', 'monospace');
  melLabelHdr.style('font-size', '11px');
  melLabelHdr.style('color', 'rgba(255,255,255,0.6)');

  melSlider = createSlider(8, 128, melBands, 1);
  melSlider.position(slx, ys + 16);
  melSlider.style('width', '120px');
  melSlider.style('background', 'transparent');

  melLabel = createSpan(String(melBands));
  melLabel.position(slx + 126, ys + 10);
  melLabel.style('font-family', 'monospace');
  melLabel.style('font-size', '11px');
  melLabel.style('color', '#aaa');

  melSlider.input(() => {
    melLabel.html(String(melSlider.value()));
  });

  // --- Hop size slider ---
  let hopLabelHdr = createSpan('Hop size');
  hopLabelHdr.position(slx + sp, ys - 2);
  hopLabelHdr.style('font-family', 'monospace');
  hopLabelHdr.style('font-size', '11px');
  hopLabelHdr.style('color', 'rgba(255,255,255,0.6)');

  hopSlider = createSlider(64, 4096, hopSize, 16);
  hopSlider.position(slx + sp, ys + 16);
  hopSlider.style('width', '120px');
  hopSlider.style('background', 'transparent');

  hopLabel = createSpan(String(hopSize));
  hopLabel.position(slx + sp + 126, ys + 10);
  hopLabel.style('font-family', 'monospace');
  hopLabel.style('font-size', '11px');
  hopLabel.style('color', '#aaa');

  hopSlider.input(() => {
    hopLabel.html(String(hopSlider.value()));
  });

  // --- Apply button ---
  applyBtn = createButton('Apply');
  applyBtn.position(slx + sp * 2, ys + 14);
  applyBtn.style('font-family', 'monospace');
  applyBtn.style('font-size', '12px');
  applyBtn.style('padding', '4px 12px');
  applyBtn.style('background', 'rgba(60,60,100,0.6)');
  applyBtn.style('color', '#ddd');
  applyBtn.style('border', '1px solid rgba(80,80,120,0.5)');
  applyBtn.style('border-radius', '3px');
  applyBtn.style('cursor', 'pointer');
  applyBtn.style('outline', 'none');
  applyBtn.mousePressed(() => {
    let m = melSlider.value();
    let h = hopSlider.value();
    melBands = m;
    hopSize = h;
    if (currentSound) {
      loadTrack(currentFileName);
    }
  });

  // --- Play / pause button ---
  playBtn = createButton('▶');
  playBtn.position(14, ys + 30);
  playBtn.style('font-family', 'monospace');
  playBtn.style('font-size', '13px');
  playBtn.style('padding', '4px 14px');
  playBtn.style('background', 'rgba(0,0,0,0.6)');
  playBtn.style('color', '#888');
  playBtn.style('border', '1px solid rgba(80,80,120,0.5)');
  playBtn.style('border-radius', '3px');
  playBtn.style('cursor', 'pointer');
  playBtn.style('outline', 'none');
  playBtn.attribute('disabled', '');
  playBtn.mousePressed(togglePlay);
}

/** Draw the control-bar background. */
function drawControls() {
  noStroke();
  fill(12, 12, 22);
  rect(0, 0, width, L.ctrlH);
}

// ============================================================
//  PLAYBACK
// ============================================================

/** Toggle audio play/pause and update the button icon. */
function togglePlay() {
  if (!currentSound || !P.totalFrames) return;
  if (isPlaying) {
    currentSound.pause();
    playBtn.html('▶');
  } else {
    currentSound.play();
    playBtn.html('⏸');
  }
  isPlaying = !isPlaying;
}

// ============================================================
//  TRACK LOADING
// ============================================================

/**
 * Load an audio track and start the processing pipeline.
 *
 * @param {string} name – filename of the track (relative to assets/)
 */
function loadTrack(name) {
  if (currentSound) { currentSound.stop(); currentSound = null; }
  currentFileName = name;
  selector.value(name);
  isPlaying = false;
  P = { wavePts: [], melSpec: [], centroids: [], projected: [], totalFrames: 0 };
  P.centroidMin = 0; P.centroidMax = 1;
  needsReset = false;
  statusText = 'Loading...';
  playBtn.html('⏳');
  playBtn.style('color', '#888');
  playBtn.attribute('disabled', '');

  if (sounds[name]) {
    currentSound = sounds[name];
    setTimeout(startProcess, 50);
    return;
  }

  currentSound = loadSound('assets/' + name, () => {
    sounds[name] = currentSound;
    setTimeout(startProcess, 50);
  });
}

// ============================================================
//  INTERACTION  (mouse drag for 3D rotation, window resize)
// ============================================================

/** Start a 3D-rotation drag if the mouse press is inside the 3D panel. */
function mousePressed() {
  let p3 = L.p[1];
  if (mouseX >= p3.x && mouseX <= p3.x + p3.w && mouseY >= p3.y && mouseY <= p3.y + p3.h) {
    isDragging = true;
    dragX = 0; dragY = 0;
  }
}

/** Accumulate mouse delta during a 3D drag. */
function mouseDragged() {
  if (isDragging) {
    dragX += mouseX - pmouseX;
    dragY += mouseY - pmouseY;
  }
}

/** Commit the drag deltas to the rotation angles. */
function mouseReleased() {
  if (isDragging) {
    rotX3D += dragY * 0.005;
    rotY3D += dragX * 0.005;
    dragX = 0; dragY = 0;
    isDragging = false;
  }
}

/** Recalculate layout and re-render static buffers on window resize. */
function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  computeLayout();
  if (P.totalFrames) {
    renderAll();
  }
}
