let trackNames = [];
let sounds = {};
let currentSound = null;
let fft;
let selector;
let playBtn;
let isPlaying = false;
let currentIndex = -1;

const DIM = 64;
const HIST_LEN = 400;
let history = [];
let historyIdx = 0;
let historyCount = 0;

let mean = new Array(DIM).fill(0);
let pc1 = new Array(DIM).fill(0);
let pc2 = new Array(DIM).fill(0);
let eigval1 = 0;
let eigval2 = 0;
let prevPc1 = null;

let trail = [];
const MAX_TRAIL = 400;

let recomputeCounter = 0;
const RECOMPUTE_INTERVAL = 10;

let scoreMin1 = -1, scoreMax1 = 1;
let scoreMin2 = -1, scoreMax2 = 1;

let allProjected = [];

let smoothS1 = 0, smoothS2 = 0;

let centroidMin = Infinity, centroidMax = -Infinity;

function preload() {
  trackNames = [
    'Across the Stars Love Theme Star Wars Episode 2.mp3',
    'Crow Sound Effect.mp3',
    'F1 2000 Ferrari F1-2000 Onboard Engine Sounds.mp3',
    'Immanuel Wilkins Quartet Go Head Get Down Performance.mp3',
    "Upswingin' Whiplash (2014).mp3",
    'Whiplash Finale (Caravan) (Part 2) Whiplash (2014) 1080p HD.mp3',
    'test_intricate.wav',
    'test_sweep.wav'
  ];
}

function setup() {
  createCanvas(windowWidth, windowHeight);
  fft = new p5.FFT(0.85, 128);

  selector = createSelect();
  selector.position(20, 20);
  selector.style('font-family', 'monospace');
  selector.style('font-size', '13px');
  selector.style('padding', '6px 10px');
  selector.style('background', 'rgba(0,0,0,0.6)');
  selector.style('color', '#fff');
  selector.style('border', '1px solid rgba(180,140,255,0.3)');
  selector.style('border-radius', '4px');
  selector.style('outline', 'none');
  selector.option('-- select a track --', '');
  for (let name of trackNames) {
    let label = name.replace(/\.(mp3|wav)$/, '').replace(/_/g, ' ');
    selector.option(label, name);
  }
  selector.changed(selectTrack);

  playBtn = createButton('▶');
  playBtn.position(20, 54);
  playBtn.style('font-family', 'monospace');
  playBtn.style('font-size', '13px');
  playBtn.style('padding', '6px 14px');
  playBtn.style('background', 'rgba(0,0,0,0.6)');
  playBtn.style('color', '#fff');
  playBtn.style('border', '1px solid rgba(180,140,255,0.3)');
  playBtn.style('border-radius', '4px');
  playBtn.style('outline', 'none');
  playBtn.style('cursor', 'pointer');
  playBtn.mousePressed(togglePlay);
}

function downscaleSpectrum(raw, targetDim) {
  let result = new Array(targetDim).fill(0);
  let binSize = raw.length / targetDim;
  for (let i = 0; i < raw.length; i++) {
    let idx = floor(i / binSize);
    result[idx] += raw[i] / binSize;
  }
  return result;
}

function computeSpectralCentroid(rawSpec) {
  let weightedSum = 0;
  let totalMag = 0;
  for (let i = 0; i < rawSpec.length; i++) {
    let mag = rawSpec[i];
    weightedSum += i * mag;
    totalMag += mag;
  }
  if (totalMag < 1) return 0;
  return weightedSum / totalMag / (rawSpec.length - 1);
}

function addFrame(frame) {
  if (history.length < HIST_LEN) {
    history.push(frame.slice());
  } else {
    history[historyIdx] = frame.slice();
  }
  historyIdx = (historyIdx + 1) % HIST_LEN;
  historyCount = min(historyCount + 1, HIST_LEN);
}

function computeMean(data) {
  let m = new Array(data[0].length).fill(0);
  for (let row of data) {
    for (let i = 0; i < row.length; i++) {
      m[i] += row[i];
    }
  }
  for (let i = 0; i < m.length; i++) {
    m[i] /= data.length;
  }
  return m;
}

function centerData(data, mean) {
  return data.map(row => {
    let c = new Array(row.length);
    for (let i = 0; i < row.length; i++) {
      c[i] = row[i] - mean[i];
    }
    return c;
  });
}

function matVecMul(X, v) {
  let result = new Array(X.length).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let j = 0; j < v.length; j++) {
      result[i] += X[i][j] * v[j];
    }
  }
  return result;
}

function vecMatMul(v, X) {
  let result = new Array(X[0].length).fill(0);
  for (let j = 0; j < X[0].length; j++) {
    for (let i = 0; i < X.length; i++) {
      result[j] += v[i] * X[i][j];
    }
  }
  return result;
}

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function normalize(v) {
  let n = sqrt(dot(v, v));
  if (n < 1e-10) return v.map(() => 0);
  return v.map(x => x / n);
}

function powerIteration(X, numIters) {
  let d = X[0].length;
  let v = new Array(d);
  for (let i = 0; i < d; i++) v[i] = random(-1, 1);
  v = normalize(v);

  let eigval = 0;
  for (let iter = 0; iter < numIters; iter++) {
    let temp = matVecMul(X, v);
    let v_new = vecMatMul(temp, X);
    let scale = 1 / X.length;
    for (let i = 0; i < v_new.length; i++) v_new[i] *= scale;
    eigval = sqrt(dot(v_new, v_new));
    v = normalize(v_new);
  }
  return { eigenvector: v, eigenvalue: eigval };
}

function deflate(X, v) {
  return X.map(row => {
    let proj = dot(row, v);
    let r = new Array(row.length);
    for (let i = 0; i < row.length; i++) {
      r[i] = row[i] - proj * v[i];
    }
    return r;
  });
}

function flipSign(v, ref) {
  if (!ref) return v.slice();
  if (dot(v, ref) < 0) return v.map(x => -x);
  return v.slice();
}

function computePCA(data) {
  if (data.length < 2) return;

  let m = computeMean(data);
  let centered = centerData(data, m);

  let pc1Result = powerIteration(centered, 20);
  let newPc1 = pc1Result.eigenvector;
  eigval1 = pc1Result.eigenvalue;

  newPc1 = flipSign(newPc1, prevPc1);
  prevPc1 = newPc1;
  pc1 = newPc1;

  let deflated = deflate(centered, pc1);
  let pc2Result = powerIteration(deflated, 20);
  pc2 = pc2Result.eigenvector;
  eigval2 = pc2Result.eigenvalue;

  mean = m;
}

function project(frame) {
  let c = new Array(frame.length);
  for (let i = 0; i < frame.length; i++) {
    c[i] = frame[i] - mean[i];
  }
  return { s1: dot(c, pc1), s2: dot(c, pc2) };
}

function centroidColor(c) {
  let t = map(c, centroidMin, centroidMax, 0, 1);
  t = constrain(t, 0, 1);
  let h = lerp(10, 260, t);
  let s = 70 + t * 20;
  let b = 85 + t * 15;
  return { h, s, b };
}

function draw() {
  background(10, 10, 18);

  if (!currentSound || !isPlaying) {
    drawIdleMessage();
    return;
  }

  let rawSpec = fft.analyze();
  let frame = downscaleSpectrum(rawSpec, DIM);
  addFrame(frame);

  let centroid = computeSpectralCentroid(rawSpec);
  if (centroid > 0) {
    if (centroid < centroidMin) centroidMin = centroid;
    if (centroid > centroidMax) centroidMax = centroid;
  }

  recomputeCounter++;
  if (recomputeCounter >= RECOMPUTE_INTERVAL && historyCount >= DIM) {
    computePCA(history);
    recomputeCounter = 0;

    allProjected = history.map(f => project(f));
    let s1s = allProjected.map(p => p.s1);
    let s2s = allProjected.map(p => p.s2);
    let pad = 0.1;
    let m1 = Math.min(...s1s);
    let M1 = Math.max(...s1s);
    let d1 = (M1 - m1) || 1;
    scoreMin1 = m1 - d1 * pad;
    scoreMax1 = M1 + d1 * pad;
    let m2 = Math.min(...s2s);
    let M2 = Math.max(...s2s);
    let d2 = (M2 - m2) || 1;
    scoreMin2 = m2 - d2 * pad;
    scoreMax2 = M2 + d2 * pad;
  }

  if (historyCount >= DIM && eigval1 > 0) {
    let raw = project(frame);
    smoothS1 = lerp(smoothS1, raw.s1, 0.18);
    smoothS2 = lerp(smoothS2, raw.s2, 0.18);

    trail.push({ s1: smoothS1, s2: smoothS2, centroid });
    if (trail.length > MAX_TRAIL) trail.shift();

    drawPCAView({ s1: smoothS1, s2: smoothS2 }, centroid);
  }

  drawInfo(centroid);
}

function drawIdleMessage() {
  fill(255, 40);
  noStroke();
  textAlign(CENTER, CENTER);
  textSize(14);
  textFont('monospace');
  text('Select a track to begin', width / 2, height / 2);
}

function drawPCAView(current, currentCentroid) {
  let cx = width / 2;
  let cy = height / 2;
  let plotSize = min(width, height) * 0.72;

  let range1 = max(abs(scoreMin1), abs(scoreMax1));
  let range2 = max(abs(scoreMin2), abs(scoreMax2));
  let range = max(range1, range2, 0.01);

  function toScreen(s1, s2) {
    return {
      x: cx + (s1 / range) * plotSize * 0.5,
      y: cy + (s2 / range) * plotSize * 0.5
    };
  }

  push();
  colorMode(HSB, 360, 100, 100, 100);

  let varTotal = eigval1 + eigval2;
  let var1Pct = varTotal > 0 ? (eigval1 / varTotal * 100) : 0;
  let var2Pct = varTotal > 0 ? (eigval2 / varTotal * 100) : 0;

  let origin = toScreen(0, 0);
  let gridExtent = range * 1.15;

  noFill();
  stroke(255, 6);
  strokeWeight(0.5);
  let step = range / 5;
  for (let g = -gridExtent; g <= gridExtent; g += step) {
    let p = toScreen(g, -gridExtent);
    let q = toScreen(g, gridExtent);
    line(p.x, p.y, q.x, q.y);
    p = toScreen(-gridExtent, g);
    q = toScreen(gridExtent, g);
    line(p.x, p.y, q.x, q.y);
  }

  noStroke();
  for (let p of allProjected) {
    let sp = toScreen(p.s1, p.s2);
    fill(220, 30, 50, 10);
    ellipse(sp.x, sp.y, 3);
  }

  for (let i = 1; i < trail.length; i++) {
    let t = i / trail.length;
    let alpha = t * 70;
    let c = centroidColor(trail[i].centroid);
    let p1 = toScreen(trail[i - 1].s1, trail[i - 1].s2);
    let p2 = toScreen(trail[i].s1, trail[i].s2);
    stroke(c.h, c.s, c.b, alpha);
    strokeWeight(1.2 + t * 2);
    line(p1.x, p1.y, p2.x, p2.y);
  }

  let sp = toScreen(current.s1, current.s2);
  let curCol = centroidColor(currentCentroid);
  noStroke();
  fill(curCol.h, curCol.s, curCol.b, 15);
  ellipse(sp.x, sp.y, 36);
  fill(curCol.h, curCol.s, curCol.b, 50);
  ellipse(sp.x, sp.y, 16);
  fill(0, 0, 100, 85);
  ellipse(sp.x, sp.y, 5);

  stroke(0, 0, 100, 15);
  strokeWeight(1);
  line(origin.x - plotSize * 0.53, origin.y, origin.x + plotSize * 0.53, origin.y);
  line(origin.x, origin.y - plotSize * 0.53, origin.x, origin.y + plotSize * 0.53);

  fill(0, 0, 100, 40);
  noStroke();
  textFont('monospace');
  textSize(11);
  textAlign(LEFT, TOP);
  text('PC1 (' + nf(var1Pct, 0, 1) + '%)', origin.x + 6, origin.y + 4);
  textAlign(RIGHT, BOTTOM);
  text('PC2 (' + nf(var2Pct, 0, 1) + '%)', origin.x - 4, origin.y - 6);

  pop();
}

function drawInfo(centroid) {
  if (!currentSound) return;
  colorMode(RGB, 255);
  noStroke();
  fill(255, 60);
  textAlign(LEFT, BOTTOM);
  textSize(12);
  textFont('monospace');

  let label = currentSound.file || 'Unknown';
  label = label.replace(/\.(mp3|wav)$/, '').replace(/_/g, ' ');
  text(label, 20, height - 20);

  let progress = 0;
  if (currentSound && currentSound.duration()) {
    progress = currentSound.currentTime() / currentSound.duration();
  }
  noFill();
  stroke(255, 40);
  strokeWeight(1);
  let barWidth = 200;
  let barHeight = 3;
  let bx = 20;
  let by = height - 32;
  rect(bx, by, barWidth, barHeight);
  noStroke();
  fill(180, 140, 255, 80);
  rect(bx, by, barWidth * progress, barHeight);

  textAlign(LEFT, TOP);
  fill(255, 35);
  textSize(11);
  let bufText = 'Buffer: ' + historyCount + '/' + HIST_LEN;
  if (historyCount >= DIM) {
    bufText += ' | PCA active';
  } else {
    bufText += ' | buffering... (' + DIM + ' needed)';
  }
  text(bufText, 20, 85);

  if (centroid !== undefined && centroid > 0) {
    fill(255, 40);
    textSize(11);
    text('Spectral centroid: ' + nf(centroid, 1, 3), 20, 103);
  }
}

function togglePlay() {
  if (currentSound) {
    if (isPlaying) {
      currentSound.pause();
      playBtn.html('▶');
      isPlaying = false;
    } else {
      currentSound.play();
      playBtn.html('⏸');
      isPlaying = true;
    }
  } else if (currentIndex >= 0) {
    selectTrack();
  }
}

function selectTrack() {
  let selected = selector.value();
  if (!selected) return;

  if (currentSound) {
    currentSound.stop();
    currentSound = null;
  }

  history = [];
  historyIdx = 0;
  historyCount = 0;
  trail = [];
  allProjected = [];
  mean = new Array(DIM).fill(0);
  pc1 = new Array(DIM).fill(0);
  pc2 = new Array(DIM).fill(0);
  eigval1 = 0;
  eigval2 = 0;
  prevPc1 = null;
  smoothS1 = 0;
  smoothS2 = 0;
  centroidMin = Infinity;
  centroidMax = -Infinity;

  let alreadyLoaded = sounds[selected];
  if (alreadyLoaded) {
    currentSound = alreadyLoaded;
    currentSound.play();
    playBtn.html('⏸');
    isPlaying = true;
    currentIndex = trackNames.indexOf(selected);
    return;
  }

  selector.style('opacity', '0.5');
  playBtn.html('⏳');
  playBtn.style('opacity', '0.5');

  currentSound = loadSound('assets/' + selected, () => {
    sounds[selected] = currentSound;
    currentSound.play();
    playBtn.html('⏸');
    isPlaying = true;
    currentIndex = trackNames.indexOf(selected);
    selector.style('opacity', '1');
    playBtn.style('opacity', '1');
  });
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}
