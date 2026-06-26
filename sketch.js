let trackNames = [
  'Across the Stars Love Theme Star Wars Episode 2.mp3',
  'Crow Sound Effect.mp3',
  'F1 2000 Ferrari F1-2000 Onboard Engine Sounds.mp3',
  'Immanuel Wilkins Quartet Go Head Get Down Performance.mp3',
  "Upswingin' Whiplash (2014).mp3",
  'Whiplash Finale (Caravan) (Part 2) Whiplash (2014) 1080p HD.mp3',
  'test_intricate.wav',
  'test_sweep.wav'
];

let currentSound = null;
let playBtn;
let selector;
let isPlaying = false;
let statusText = '';

const FFT_SIZE = 256;
const HOP_SIZE = 512;
const DIM = 64;

let allFrames = [];
let allProjected = [];
let allCentroids = [];

let mean = [];
let pc1 = [];
let pc2 = [];
let eigval1 = 0;
let eigval2 = 0;
let axisRange = 1;
let centroidMin = Infinity;
let centroidMax = -Infinity;
let totalFrames = 0;

let bgGraphics = null;
let ready = false;
let autoStartTrack = null;

function preload() {
  let params = new URLSearchParams(window.location.search);
  let t = params.get('track');
  if (t !== null) {
    let idx = parseInt(t);
    if (!isNaN(idx) && idx >= 0 && idx < trackNames.length) {
      autoStartTrack = trackNames[idx];
    } else {
      for (let name of trackNames) {
        if (name.toLowerCase().includes(t.toLowerCase())) {
          autoStartTrack = name;
          break;
        }
      }
      if (!autoStartTrack && trackNames.includes(t)) {
        autoStartTrack = t;
      }
    }
  }
}

function setup() {
  createCanvas(windowWidth, windowHeight);

  selector = createSelect();
  selector.position(20, 20);
  selector.style('font-family', 'monospace');
  selector.style('font-size', '13px');
  selector.style('padding', '6px 10px');
  selector.style('background', 'rgba(0,0,0,0.6)');
  selector.style('color', '#fff');
  selector.style('border', '1px solid rgba(60,60,80,0.5)');
  selector.style('border-radius', '4px');
  selector.style('outline', 'none');
  selector.option('-- select a track --', '');
  for (let name of trackNames) {
    let label = name.replace(/\.(mp3|wav)$/, '').replace(/_/g, ' ');
    selector.option(label, name);
  }
  selector.changed(() => selectTrack(selector.value()));

  playBtn = createButton('▶');
  playBtn.position(20, 54);
  playBtn.style('font-family', 'monospace');
  playBtn.style('font-size', '13px');
  playBtn.style('padding', '6px 14px');
  playBtn.style('background', 'rgba(0,0,0,0.6)');
  playBtn.style('color', '#aaa');
  playBtn.style('border', '1px solid rgba(60,60,80,0.5)');
  playBtn.style('border-radius', '4px');
  playBtn.style('outline', 'none');
  playBtn.style('cursor', 'pointer');
  playBtn.attribute('disabled', '');
  playBtn.mousePressed(togglePlay);

  if (autoStartTrack) {
    selectTrack(autoStartTrack);
  }
}

function selectTrack(name) {
  if (currentSound) {
    currentSound.stop();
    currentSound = null;
  }
  isPlaying = false;
  ready = false;
  bgGraphics = null;
  allFrames = [];
  allProjected = [];
  allCentroids = [];
  centroidMin = Infinity;
  centroidMax = -Infinity;
  statusText = 'Loading...';
  playBtn.html('⏳');
  playBtn.style('opacity', '0.5');
  playBtn.attribute('disabled', '');

  selector.value(name);

  if (sounds && sounds[name]) {
    currentSound = sounds[name];
    startPrecompute();
    return;
  }

  currentSound = loadSound('assets/' + name, () => {
    if (!sounds) sounds = {};
    sounds[name] = currentSound;
    startPrecompute();
  });
}

function hannWindow(n) {
  let w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    w[i] = 0.5 * (1 - cos(TWO_PI * i / (n - 1)));
  }
  return w;
}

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

function computeSTFT(samples, fftSize, hopSize) {
  let win = hannWindow(fftSize);
  let numFrames = floor((samples.length - fftSize) / hopSize) + 1;
  let frames = [];
  for (let f = 0; f < numFrames; f++) {
    let off = f * hopSize;
    let real = new Float64Array(fftSize);
    let imag = new Float64Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
      real[i] = (samples[off + i] || 0) * win[i];
    }
    fft(real, imag);
    let mag = new Float64Array(fftSize / 2 + 1);
    for (let i = 0; i <= fftSize / 2; i++) {
      mag[i] = sqrt(real[i] * real[i] + imag[i] * imag[i]);
    }
    frames.push(mag);
  }
  return frames;
}

function stftCentroid(mag) {
  let w = 0, t = 0;
  for (let i = 0; i < mag.length; i++) {
    w += i * mag[i];
    t += mag[i];
  }
  if (t < 1e-6) return 0;
  return w / t / (mag.length - 1);
}

function downscale(mag, dim) {
  let r = new Float64Array(dim);
  let bs = mag.length / dim;
  for (let i = 0; i < mag.length; i++) {
    r[floor(i / bs)] += mag[i] / bs;
  }
  return r;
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

function computeMean(data) {
  let d = data[0].length;
  let m = new Float64Array(d);
  let inv = 1 / data.length;
  for (let r = 0; r < data.length; r++) {
    let row = data[r];
    for (let i = 0; i < d; i++) m[i] += row[i] * inv;
  }
  return m;
}

function powerIteration(data, m, v, numIters) {
  let n = data.length;
  let d = data[0].length;
  let temp = new Float64Array(n);
  for (let iter = 0; iter < numIters; iter++) {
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

function batchPCA(frames) {
  if (frames.length < 2) return;
  statusText = 'Computing PCA (' + frames.length + ' frames)...';

  let m = computeMean(frames);
  let d = frames[0].length;

  let v1 = new Float64Array(d);
  for (let i = 0; i < d; i++) v1[i] = random(-1, 1);
  normalize(v1);
  eigval1 = powerIteration(frames, m, v1, 15);
  pc1 = Array.from(v1);

  let proj = new Float64Array(frames.length);
  for (let i = 0; i < frames.length; i++) {
    let row = frames[i];
    let s = 0;
    for (let j = 0; j < d; j++) s += (row[j] - m[j]) * pc1[j];
    proj[i] = s;
  }

  let v2 = new Float64Array(d);
  for (let i = 0; i < d; i++) v2[i] = random(-1, 1);
  normalize(v2);

  for (let iter = 0; iter < 15; iter++) {
    let temp = new Float64Array(frames.length);
    for (let i = 0; i < frames.length; i++) {
      let row = frames[i];
      let s = 0;
      for (let j = 0; j < d; j++) s += ((row[j] - m[j]) - proj[i] * pc1[j]) * v2[j];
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
    let pd = dot(pc1, v2);
    for (let j = 0; j < d; j++) v2[j] -= pd * pc1[j];
    normalize(v2);
  }
  pc2 = Array.from(v2);

  let e2 = 0;
  for (let i = 0; i < frames.length; i++) {
    let row = frames[i];
    let s = 0;
    for (let j = 0; j < d; j++) s += (row[j] - m[j]) * pc2[j];
    e2 += s * s;
  }
  eigval2 = sqrt(e2 / frames.length);
  mean = Array.from(m);
}

function project(frame) {
  let s1 = 0, s2 = 0;
  for (let j = 0; j < frame.length; j++) {
    let c = frame[j] - mean[j];
    s1 += c * pc1[j];
    s2 += c * pc2[j];
  }
  return { s1, s2 };
}

function startPrecompute() {
  let buf = currentSound.buffer;
  if (!buf) {
    statusText = 'Error: no audio buffer';
    return;
  }
  statusText = 'Analyzing audio...';
  let samples = buf.getChannelData(0);

  setTimeout(() => {
    try {
      let stftFrames = computeSTFT(samples, FFT_SIZE, HOP_SIZE);
      allFrames = stftFrames.map(f => downscale(f, DIM));
      allCentroids = stftFrames.map(f => stftCentroid(f));

      let posC = allCentroids.filter(c => c > 0);
      if (posC.length > 0) {
        centroidMin = Math.min(...posC);
        centroidMax = Math.max(...posC);
      }
      if (centroidMin === centroidMax) {
        centroidMin = centroidMin * 0.9 || 0;
        centroidMax = centroidMax * 1.1 || 1;
      }

      batchPCA(allFrames);

      allProjected = allFrames.map(f => project(f));
      let s1s = allProjected.map(p => p.s1);
      let s2s = allProjected.map(p => p.s2);
      let r1 = max(abs(Math.min(...s1s)), abs(Math.max(...s1s)));
      let r2 = max(abs(Math.min(...s2s)), abs(Math.max(...s2s)));
      axisRange = max(r1, r2, 0.01) * 1.15;

      totalFrames = allProjected.length;
      buildBackground();
      ready = true;
      playBtn.html('▶');
      playBtn.style('opacity', '1');
      playBtn.removeAttribute('disabled');
      statusText = totalFrames + ' frames · press ▶ to play';
    } catch (e) {
      statusText = 'Error: ' + e.message;
    }
  }, 50);
}

function buildBackground() {
  bgGraphics = createGraphics(width, height);
  bgGraphics.colorMode(HSB, 360, 100, 100, 100);

  let cx = width / 2;
  let cy = height / 2;
  let plotSize = min(width, height) * 0.7;
  let scale = plotSize * 0.5 / axisRange;

  bgGraphics.background(10, 10, 18);

  bgGraphics.stroke(0, 0, 100, 6);
  bgGraphics.strokeWeight(0.5);
  let step = axisRange * 0.2;
  for (let g = -axisRange; g <= axisRange; g += step) {
    bgGraphics.line(cx + g * scale, cy - axisRange * scale, cx + g * scale, cy + axisRange * scale);
    bgGraphics.line(cx - axisRange * scale, cy + g * scale, cx + axisRange * scale, cy + g * scale);
  }

  let decimate = max(1, floor(allProjected.length / 15000));
  for (let i = 0; i < allProjected.length; i += decimate) {
    let p = allProjected[i];
    let x = cx + p.s1 * scale;
    let y = cy + p.s2 * scale;
    if (x < 0 || x > width || y < 0 || y > height) continue;
    let c = allCentroids[i] || 0;
    let t = map(c, centroidMin, centroidMax, 0, 1);
    t = constrain(t, 0, 1);
    let h = lerp(10, 260, t);
    bgGraphics.stroke(h, 70, 60, 12);
    bgGraphics.strokeWeight(1.5);
    bgGraphics.point(x, y);
  }

  bgGraphics.stroke(0, 0, 100, 8);
  bgGraphics.strokeWeight(1);
  bgGraphics.line(cx - plotSize * 0.5, cy, cx + plotSize * 0.5, cy);
  bgGraphics.line(cx, cy - plotSize * 0.5, cx, cy + plotSize * 0.5);

  bgGraphics.fill(0, 0, 100, 25);
  bgGraphics.noStroke();
  bgGraphics.textFont('monospace');
  bgGraphics.textSize(11);
  bgGraphics.textAlign(LEFT, TOP);
  let v1pct = eigval1 + eigval2 > 0 ? eigval1 / (eigval1 + eigval2) * 100 : 0;
  let v2pct = eigval1 + eigval2 > 0 ? eigval2 / (eigval1 + eigval2) * 100 : 0;
  bgGraphics.text('PC1 (' + nf(v1pct, 0, 1) + '%)', cx + 6, cy + 4);
  bgGraphics.textAlign(RIGHT, BOTTOM);
  bgGraphics.text('PC2 (' + nf(v2pct, 0, 1) + '%)', cx - 4, cy - 6);
}

function draw() {
  if (bgGraphics) {
    image(bgGraphics, 0, 0);
  } else {
    background(10, 10, 18);
  }

  if (!ready) {
    drawStatus();
    return;
  }

  if (isPlaying && currentSound) {
    let dur = currentSound.duration();
    let ct = currentSound.currentTime();
    if (dur > 0) {
      let idx = floor(ct / dur * totalFrames);
      idx = constrain(idx, 0, totalFrames - 1);

      let cx = width / 2;
      let cy = height / 2;
      let plotSize = min(width, height) * 0.7;
      let scale = plotSize * 0.5 / axisRange;

      push();
      colorMode(HSB, 360, 100, 100, 100);

      let trailStart = max(0, idx - 300);
      for (let i = trailStart + 1; i <= idx; i++) {
        let t = (i - trailStart) / (idx - trailStart || 1);
        let cp = allCentroids[i] || 0;
        let ctVal = map(cp, centroidMin, centroidMax, 0, 1);
        ctVal = constrain(ctVal, 0, 1);
        let h = lerp(10, 260, ctVal);
        let x1 = cx + allProjected[i - 1].s1 * scale;
        let y1 = cy + allProjected[i - 1].s2 * scale;
        let x2 = cx + allProjected[i].s1 * scale;
        let y2 = cy + allProjected[i].s2 * scale;
        stroke(h, 75, 90, t * 60);
        strokeWeight(t * 2.5 + 0.5);
        line(x1, y1, x2, y2);
      }

      let cur = allProjected[idx];
      let cxVal = allCentroids[idx] || 0;
      let cT = map(cxVal, centroidMin, centroidMax, 0, 1);
      cT = constrain(cT, 0, 1);
      let ch = lerp(10, 260, cT);
      let px = cx + cur.s1 * scale;
      let py = cy + cur.s2 * scale;
      noStroke();
      fill(ch, 80, 100, 12);
      ellipse(px, py, 32);
      fill(ch, 80, 100, 45);
      ellipse(px, py, 14);
      fill(0, 0, 100, 80);
      ellipse(px, py, 4);
      pop();
    }
  }

  drawHUD();
}

function drawStatus() {
  fill(255, 50);
  noStroke();
  textAlign(CENTER, CENTER);
  textSize(14);
  textFont('monospace');
  text(statusText, width / 2, height / 2);

  fill(255, 30);
  textSize(11);
  textAlign(CENTER, TOP);
  text('Use ?track=N (index) or ?track=name in URL', width / 2, height / 2 + 30);
}

function drawHUD() {
  if (!currentSound) return;
  noStroke();
  fill(255, 50);
  textAlign(LEFT, BOTTOM);
  textSize(12);
  textFont('monospace');

  let label = (currentSound.file || 'Unknown').replace(/\.(mp3|wav)$/, '').replace(/_/g, ' ');
  text(label, 20, height - 20);

  let progress = 0;
  if (currentSound && currentSound.duration()) {
    progress = currentSound.currentTime() / currentSound.duration();
  }
  noFill();
  stroke(255, 30);
  strokeWeight(1);
  let bw = 200, bh = 3;
  rect(20, height - 32, bw, bh);
  noStroke();
  fill(180, 140, 255, 70);
  rect(20, height - 32, bw * progress, bh);

  textAlign(LEFT, TOP);
  fill(255, 30);
  textSize(11);
  text(statusText, 20, 85);

  if (totalFrames > 0) {
    let idx = 0;
    if (isPlaying && currentSound && currentSound.duration() > 0) {
      idx = floor(currentSound.currentTime() / currentSound.duration() * totalFrames);
    }
    fill(255, 30);
    textSize(11);
    text('frame ' + idx + ' / ' + totalFrames, 20, 103);
  }
}

function togglePlay() {
  if (!ready || !currentSound) return;
  if (isPlaying) {
    currentSound.pause();
    playBtn.html('▶');
    isPlaying = false;
  } else {
    currentSound.play();
    playBtn.html('⏸');
    isPlaying = true;
  }
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  if (ready) {
    buildBackground();
  }
}

let sounds = {};
