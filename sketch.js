// ─────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────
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

let melBands = 48;
let hopSize = 512;
let sounds = {};

// ─────────────────────────────────────────────
// UI STATE
// ─────────────────────────────────────────────
let selector, melInput, hopInput, applyBtn, playBtn;
let currentSound = null;
let currentFileName = '';
let isPlaying = false;
let statusText = '';
let needsReset = false;

// ─────────────────────────────────────────────
// LAYOUT
// ─────────────────────────────────────────────
let L = {};

function computeLayout() {
  let pad = 10;
  let ctrlH = 76;
  let cw = width, ch = height;
  let availW = cw - pad * 3;
  let availH = ch - ctrlH - pad * 3;
  let pw = availW / 2;
  let ph = availH / 2;

  L = {
    pad, ctrlH,
    p: [
      { x: pad, y: ctrlH + pad, w: pw, h: ph, label: '2D Latent Space' },
      { x: pad + pw + pad, y: ctrlH + pad, w: pw, h: ph, label: '3D Latent Space' },
      { x: pad, y: ctrlH + pad + ph + pad, w: pw, h: ph, label: 'Waveform + Freq' },
      { x: pad + pw + pad, y: ctrlH + pad + ph + pad, w: pw, h: ph, label: 'Spectral Centroid' }
    ]
  };
}

// ─────────────────────────────────────────────
// PRE-COMPUTED DATA
// ─────────────────────────────────────────────
let P = {
  wavePts: [],
  melSpec: [],
  centroids: [],
  centroidMin: 0, centroidMax: 1,
  mean: [], pc1: [], pc2: [],
  projected: [],
  s1Min: 0, s1Max: 0, s2Min: 0, s2Max: 0,
  maxMelEnergy: 0,
  totalFrames: 0,
  duration: 0,
  melFilters: null,
  bg2D: null,
  specImg: null,
  centroidBg: null,
  waveBg: null
};

// ─────────────────────────────────────────────
// P5 LIFECYCLE
// ─────────────────────────────────────────────
function preload() {
}

function setup() {
  createCanvas(windowWidth, windowHeight);
  computeLayout();
  createUI();
}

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

// ─────────────────────────────────────────────
// UI
// ─────────────────────────────────────────────
function createUI() {
  let ys = 14;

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

  let lx = 240;
  let spacing = 160;

  fill(255, 60);
  noStroke();
  textFont('monospace');
  textSize(11);
  textAlign(LEFT, CENTER);
  text('Mel bands', lx, ys + 14);
  melInput = createInput(String(melBands));
  melInput.position(lx, ys + 24);
  melInput.style('width', '50px');
  melInput.style('font-family', 'monospace');
  melInput.style('font-size', '12px');
  melInput.style('padding', '3px 6px');
  melInput.style('background', 'rgba(0,0,0,0.6)');
  melInput.style('color', '#ddd');
  melInput.style('border', '1px solid rgba(80,80,120,0.5)');
  melInput.style('border-radius', '3px');
  melInput.style('outline', 'none');

  text('Hop size', lx + spacing, ys + 14);
  hopInput = createInput(String(hopSize));
  hopInput.position(lx + spacing, ys + 24);
  hopInput.style('width', '60px');
  hopInput.style('font-family', 'monospace');
  hopInput.style('font-size', '12px');
  hopInput.style('padding', '3px 6px');
  hopInput.style('background', 'rgba(0,0,0,0.6)');
  hopInput.style('color', '#ddd');
  hopInput.style('border', '1px solid rgba(80,80,120,0.5)');
  hopInput.style('border-radius', '3px');
  hopInput.style('outline', 'none');

  applyBtn = createButton('Apply');
  applyBtn.position(lx + spacing * 2, ys + 24);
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
    let m = parseInt(melInput.value());
    let h = parseInt(hopInput.value());
    if (m && h && m >= 8 && m <= 128 && h >= 64 && h <= 4096) {
      melBands = m;
      hopSize = h;
      if (currentSound) {
        loadTrack(currentFileName);
      }
    }
  });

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

function drawControls() {
  noStroke();
  fill(12, 12, 22);
  rect(0, 0, width, L.ctrlH);
}

// ─────────────────────────────────────────────
// LOADING
// ─────────────────────────────────────────────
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
  let mags = [];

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

function stepPCA() {
  if (P.totalFrames < 2) { statusText = 'Not enough frames'; return; }
  let d = P.melSpec[0].length;
  let frames = P.melSpec;

  let m = new Float64Array(d);
  let inv = 1 / frames.length;
  for (let r = 0; r < frames.length; r++) {
    let row = frames[r];
    for (let i = 0; i < d; i++) m[i] += row[i] * inv;
  }

  let v1 = new Float64Array(d);
  for (let i = 0; i < d; i++) v1[i] = random(-1, 1);
  normalize(v1);
  let ev1 = powerIter(frames, m, v1, 20);
  let pc1a = Array.from(v1);

  let proj = new Float64Array(frames.length);
  for (let i = 0; i < frames.length; i++) {
    let row = frames[i];
    let s = 0;
    for (let j = 0; j < d; j++) s += (row[j] - m[j]) * pc1a[j];
    proj[i] = s;
  }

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

// ─────────────────────────────────────────────
// STATIC RENDERING (once)
// ─────────────────────────────────────────────
let rotX3D = -0.4, rotY3D = 0.6;
let dragX = 0, dragY = 0, isDragging = false;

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

function panelRect(i) {
  return L.p[i];
}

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

  // grid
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

  // scatter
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

  // axes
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
      img.pixels[idx] = rgb[0];
      img.pixels[idx + 1] = rgb[1];
      img.pixels[idx + 2] = rgb[2];
      img.pixels[idx + 3] = 255;
    }
  }
  img.updatePixels();
  P.specImg = img;
}

function renderCentroidBG() {
  let p = panelRect(3);
  let g = createGraphics(p.w, p.h);
  g.colorMode(HSB, 360, 100, 100, 100);
  g.background(12, 12, 24);

  let cMin = P.centroidMin, cMax = P.centroidMax;
  let cRange = cMax - cMin || 1;
  let cxPad = 40, cyPad = 30;
  let plotW = p.w - cxPad * 2, plotH = p.h - cyPad * 2;

  // grid
  g.stroke(0, 0, 100, 5);
  g.strokeWeight(0.5);
  for (let gi = 0; gi <= 4; gi++) {
    let x = cxPad + (gi / 4) * plotW;
    let y = cyPad + (gi / 4) * plotH;
    g.line(x, cyPad, x, cyPad + plotH);
    g.line(cxPad, y, cxPad + plotW, y);
  }

  // axes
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

  // centroid line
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

// ─────────────────────────────────────────────
// DRAW PANELS (dynamic per frame)
// ─────────────────────────────────────────────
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

function drawPanelCenter(i, msg) {
  let p = L.p[i];
  fill(255, 30);
  noStroke();
  textAlign(CENTER, CENTER);
  textSize(12);
  textFont('monospace');
  text(msg, p.x + p.w / 2, p.y + p.h / 2);
}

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

  // trail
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

  // current dot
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

  let rx = rotX3D + dragY * 0.005;
  let ry = rotY3D + dragX * 0.005;
  let cosX = cos(rx), sinX = sin(rx);
  let cosY = cos(ry), sinY = sin(ry);

  function r3d(x, y, z) {
    let y1 = y * cosX - z * sinX;
    let z1 = y * sinX + z * cosX;
    let x2 = x * cosY + z1 * sinY;
    let z2 = -x * sinY + z1 * cosY;
    return { sx: x2, sy: y1, depth: z2 };
  }

  // decimated scatter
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

  // trail in 3D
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

  // current dot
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

  // axes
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

function drawWaveSpec(idx) {
  let p = L.p[2];
  let hw = floor(p.w / 2);

  // waveform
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

  // spectrogram
  if (P.specImg) {
    image(P.specImg, p.x + hw, p.y);
    if (idx >= 0) {
      let sx = p.x + hw + (idx / P.totalFrames) * hw;
      let h = centroidHue(P.centroids[idx]);
      push();
      colorMode(HSB, 360, 100, 100, 100);
      noStroke();
      fill(0, 0, 100, 50);
      rect(sx - 1, p.y + 10, 2, p.h - 20);
      pop();
    }
  }
}

function drawCentroid(idx) {
  let p = L.p[3];
  if (P.centroidBg) image(P.centroidBg, p.x, p.y);

  if (idx < 0) return;

  let cMin = P.centroidMin, cMax = P.centroidMax;
  let cRange = cMax - cMin || 1;
  let cxPad = 40, cyPad = 30;
  let plotW = p.w - cxPad * 2, plotH = p.h - cyPad * 2;

  // current position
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

function drawHUD() {
  if (!currentSound || !P.totalFrames) return;
  noStroke();
  fill(255, 30);
  textAlign(LEFT, BOTTOM);
  textSize(10);
  textFont('monospace');

  let lbl = currentFileName.replace(/\.(mp3|wav)$/, '').replace(/_/g, ' ');
  text(lbl, 14, height - 6);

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

  if (statusText) {
    textAlign(RIGHT, BOTTOM);
    fill(255, 20);
    textSize(10);
    text(statusText, width - 14, height - 18);
  }
}

function drawLoading() {
  fill(255, 40);
  noStroke();
  textAlign(CENTER, CENTER);
  textSize(13);
  textFont('monospace');
  text(statusText, width / 2, height / 2);
}

// ─────────────────────────────────────────────
// COLOR
// ─────────────────────────────────────────────
function centroidHue(c) {
  let t = map(c, P.centroidMin, P.centroidMax, 0, 1);
  t = constrain(t, 0, 1);
  return lerp(15, 280, t);
}

function hsb2rgb(h, s, b) {
  let h2 = h / 60;
  let ci = b * s / 10000;
  let xi = ci * (1 - abs(h2 % 2 - 1));
  let mi = b / 100 - ci;
  let r, g, bl;
  if (h2 < 1) { r = ci; g = xi; bl = 0; }
  else if (h2 < 2) { r = xi; g = ci; bl = 0; }
  else if (h2 < 3) { r = 0; g = ci; bl = xi; }
  else if (h2 < 4) { r = 0; g = xi; bl = ci; }
  else if (h2 < 5) { r = xi; g = 0; bl = ci; }
  else { r = ci; g = 0; bl = xi; }
  return [
    floor((r + mi) * 255),
    floor((g + mi) * 255),
    floor((bl + mi) * 255)
  ];
}

// ─────────────────────────────────────────────
// MATH HELPERS
// ─────────────────────────────────────────────
function fft(real, imag) {
  let n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tr = real[i]; real[i] = real[j]; real[j] = tr;
      let ti = imag[i]; imag[i] = imag[j]; imag[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    let half = len >> 1;
    let wRe = cos(-TWO_PI / len);
    let wIm = sin(-TWO_PI / len);
    for (let i = 0; i < n; i += len) {
      let cRe = 1, cIm = 0;
      for (let j = 0; j < half; j++) {
        let uRe = real[i + j];
        let uIm = imag[i + j];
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

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function normalize(v) {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = sqrt(n);
  if (n < 1e-10) return;
  let inv = 1 / n;
  for (let i = 0; i < v.length; i++) v[i] *= inv;
}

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

// ─────────────────────────────────────────────
// INTERACTION
// ─────────────────────────────────────────────
function mousePressed() {
  let p3 = L.p[1];
  if (mouseX >= p3.x && mouseX <= p3.x + p3.w && mouseY >= p3.y && mouseY <= p3.y + p3.h) {
    isDragging = true;
    dragX = 0; dragY = 0;
  }
}

function mouseDragged() {
  if (isDragging) {
    dragX += mouseX - pmouseX;
    dragY += mouseY - pmouseY;
  }
}

function mouseReleased() {
  if (isDragging) {
    rotX3D += dragY * 0.005;
    rotY3D += dragX * 0.005;
    dragX = 0; dragY = 0;
    isDragging = false;
  }
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  computeLayout();
  if (P.totalFrames) {
    renderAll();
  }
}
