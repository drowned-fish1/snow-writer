// Run with node tests/physics.test.cjs. A flat, noise-free bed isolates the solver
// from the visual effects and makes each gesture reproducible without Chrome.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/physics/finger.js'), 'utf8'), {
  window,
  Math,
});
const { Powder } = window.SnowFinger;
const W = 400,
  H = 260,
  N = W * H,
  R = 12;
const bed = () =>
  new Powder(W, H, 1, {
    height: new Float32Array(N),
    drift: new Int8Array(N),
    chop: new Int8Array(N),
    crumb: new Int8Array(N),
    grain: new Uint8Array(N).fill(128),
  });
const sum = (a) => a.reduce((x, y) => x + y, 0);
const line = (x0, y0, x1, y1, load, duration = 550) => {
  const targets = [[x0, y0, 0, 0, 0]];
  const n = Math.ceil(duration / 8);
  for (let j = 0; j <= n; j++) {
    const t = j / n;
    targets.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, load, 0, 30 + t * duration]);
  }
  targets.push([x1, y1, 0, 0, 60 + duration]);
  return { targets, radius: R };
};
function run(gesture) {
  const snow = bed();
  snow.feed(gesture, true, true);
  return snow;
}
function balance(snow, label, open = false) {
  const drop = sum(snow.depth),
    free = sum(snow.heaps),
    pores = sum(snow.packed);
  // One unit of free snow on this grid is measured at its original density.
  const residual = Math.abs(drop - free - pores - snow.outflow);
  const ratio = residual / Math.max(1, drop);
  let peak = 0,
    ridgeX,
    ridgeY,
    highestSlope = 0;
  for (let i = 0; i < N; i++) {
    const h = snow.heaps[i] - snow.depth[i];
    assert(snow.depth[i] >= 0 && snow.heaps[i] >= 0 && snow.packed[i] >= 0, 'Invalid snow column');
    if (h > peak) {
      peak = h;
      ridgeX = i % W;
      ridgeY = Math.floor(i / W);
    }
    if (snow.heaps[i] > 0) {
      for (const step of [1, -1, W, -W]) {
        const j = i + step;
        if (j < 0 || j >= N || (Math.abs(step) === 1 && Math.floor(i / W) !== Math.floor(j / W))) continue;
        highestSlope = Math.max(highestSlope, h - snow.heaps[j] + snow.depth[j]);
      }
    }
  }
  console.log(label, {
    drop: +drop.toFixed(1),
    free: +free.toFixed(1),
    packed: +pores.toFixed(1),
    outflow: +snow.outflow.toFixed(1),
    relativeResidual: ratio.toExponential(2),
    peak: +peak.toFixed(2),
    ridgeX,
    ridgeY,
    highestSlope: +highestSlope.toFixed(2),
  });
  assert(ratio < 1e-5, 'Snow budget drift exceeds Float32 tolerance');
  if (!open) assert.equal(snow.outflow, 0, 'Interior strokes should not leave the bed');
}

const horizontal = line(68, 130, 332, 130, 0.92);
const forward = run(horizontal),
  reverse = run(line(332, 130, 68, 130, 0.92));
balance(forward, 'forward');
balance(reverse, 'reverse');
let difference = 0;
for (let i = 0; i < N; i++) difference += Math.abs(forward.heaps[i] - reverse.heaps[i]);
const changed = difference / (sum(forward.heaps) + sum(reverse.heaps));
console.log('Direction-dependent fraction of pile volume', changed.toFixed(4));
assert(changed > 0, 'Reversing the gesture should change redistribution');

const streamed = bed();
let cursor = 0;
for (const count of [1, 3, 11, 2, 9, 6, horizontal.targets.length]) {
  const targets = horizontal.targets.slice(cursor, cursor + count);
  streamed.feed({ targets, radius: R }, cursor === 0, cursor + targets.length === horizontal.targets.length);
  cursor += targets.length;
}
for (const key of ['depth', 'heaps', 'packed']) assert.deepEqual(streamed[key], forward[key], key);
console.log('Streamed and one-shot strokes agree bit for bit.');

const beforeDepth = forward.depth.slice(),
  beforeHeaps = forward.heaps.slice();
forward.feed(line(200, 48, 200, 212, 0.81, 390), true, true);
balance(forward, 'crossing');
let filled = 0,
  excavated = 0;
for (let i = 0; i < N; i++) {
  const oldFloor = beforeHeaps[i] - beforeDepth[i],
    newFloor = forward.heaps[i] - forward.depth[i];
  if (oldFloor < 0) filled += Math.max(0, Math.min(0, newFloor) - oldFloor);
  if (oldFloor > 0) excavated += Math.max(0, oldFloor - Math.max(0, newFloor));
}
console.log('Old trench refill and old bank removal', filled.toFixed(1), excavated.toFixed(1));
assert(filled > 0 && excavated > 0, 'A crossing should both fill the old cut and break its banks');

const light = run(line(68, 130, 332, 130, 0.31)),
  heavy = run(line(68, 130, 332, 130, 1.15));
function section(snow) {
  let depth = 0,
    width = 0;
  for (let x = 140; x < 260; x++) {
    for (let y = 0; y < H; y++) {
      const i = y * W + x;
      const cut = snow.depth[i] - snow.heaps[i];
      if (cut > 0) width++;
      if (y === 130) depth += cut;
    }
  }
  return { depth: +(depth / 120).toFixed(2), width: +(width / 120).toFixed(2) };
}
const a = section(light),
  b = section(heavy);
console.log('Mean light and heavy cross-sections', a, b);
assert(b.depth > a.depth && b.width > a.width && a.depth > 0);
balance(heavy, 'heavy');
const hovering = run(line(68, 130, 332, 130, 0));
assert.equal(
  sum(hovering.depth) + sum(hovering.heaps),
  0,
  'An unpressed fingertip should leave the flat bed untouched',
);
const oldDepth = section(streamed).depth;
streamed.feed(horizontal, true, true);
const newDepth = section(streamed).depth;
console.log('Center depth before and after retracing', oldDepth, newDepth);
assert(newDepth >= oldDepth, 'Retracing must not raise the compacted center');
balance(streamed, 'second pass');
balance(run({ ...line(68, 130, 332, 130, 1.35), radius: R * 2 }), 'large contact');
const boundary = run(line(210, 100, 398, 100, 1.1));
balance(boundary, 'boundary', true);
assert(boundary.outflow > 0);

// A dark support must stay rigid, whatever the applied load. Increasing
// pressure can clear the interface and spread the pad, never gouge the base.
const crust = () => {
  const snow = bed();
  snow.field.supported = true;
  for (let i = 0; i < N; i++) snow.field.height[i] = 2.7 + 0.46 * Math.sin((i % W) * 0.04);
  return snow;
};
const brushed = crust(),
  scraped = crust();
brushed.feed(line(68, 130, 332, 130, 0.26), true, true);
scraped.feed(line(68, 130, 332, 130, 1.12), true, true);
function exposed(snow) {
  let cells = 0;
  for (let i = 0; i < N; i++) {
    const remaining = snow.field.height[i] - snow.depth[i] + snow.heaps[i];
    assert(remaining >= -0.00001, 'The pad penetrated the support');
    if (remaining < 0.16) cells++;
  }
  return cells;
}
const faint = exposed(brushed),
  bare = exposed(scraped);
assert(section(brushed).depth > 0 && section(scraped).depth > section(brushed).depth);
assert(faint < bare * 0.2 && bare > 1000);
const originalHeaps = scraped.heaps.slice();
scraped.feed(line(178, 42, 178, 215, 0.79), true, true);
exposed(scraped);
let recovered = 0;
for (let i = 124 * W; i < 136 * W; i++) {
  if (i % W > 156 && i % W < 200) recovered += Math.max(0, scraped.heaps[i] - originalHeaps[i]);
}
assert(recovered > 1, 'No displaced snow entered the bare track');
console.log('Thin layer exposed cells and refill volume', faint, bare, recovered.toFixed(1));
balance(scraped, 'thin layer');

// While a stroke is in progress, part of the displaced snow rides on the
// contact front. Completed strokes must release it back into the grid.
const held = crust(),
  continuous = crust();
for (let i = 0; i < N; i++) {
  const g = Math.imul(i, 2654435761) >>> 24;
  held.field.grain[i] = continuous.field.grain[i] = g;
}
continuous.feed(horizontal, true, true);
let biggest = 0;
for (let j = 0; j < horizontal.targets.length; j += 5) {
  const slice = horizontal.targets.slice(j, j + 5);
  held.feed({ radius: R, targets: slice }, j === 0, j + 5 >= horizontal.targets.length);
  const carried = held.hand.carried;
  biggest = Math.max(biggest, carried);
  const drop = sum(held.depth);
  const accounted = sum(held.heaps) + sum(held.packed) + held.outflow + carried;
  assert(Math.abs(drop - accounted) < 1e-5 * Math.max(1, drop), 'Loose fragments lost during movement');
}
assert(biggest > 0 && held.hand.carried === 0, 'Picked up snow must be shed at lift-off');
for (const name of ['heaps', 'packed', 'depth']) assert.deepEqual(held[name], continuous[name]);
balance(held, 'carried snow after lift-off');
const volumes = [];
for (let x = 95; x < 300; x++) {
  let column = 0;
  for (let y = 85; y < 176; y++) if (Math.abs(y - 130) > R) column += held.heaps[y * W + x];
  volumes.push(column);
}
assert(Math.max(...volumes) > 2 * Math.min(...volumes), 'The swept lip unexpectedly formed a uniform ridge');
const outside = crust();
outside.feed(line(190, 222, 400, 256, 1.1), true, true);
assert(outside.outflow > 0);
balance(outside, 'fragments crossing the boundary', true);
held.clear();
assert.equal(held.hand, null);
assert.equal(sum(held.heaps) + sum(held.depth) + sum(held.packed), 0);
console.log('Fragment pickup, release, balance during replay, uneven banks and clearing OK');

// Inspect entire fingertip-wide stretches, rather than isolated pixels.
// No changes to pressure, snow thickness or lateral motion can explain the
// contrast here. Ignore the stationary contacts at the two ends of the line.
for (const scale of [1, 5 / 3]) {
  const w = Math.round(840 * scale),
    h = Math.round(144 * scale);
  const n = w * h,
    radius = R * scale;
  const snow = new Powder(w, h, scale, {
    supported: true,
    height: new Float32Array(n).fill(2.7 * scale),
    drift: new Int8Array(n),
    chop: new Int8Array(n),
    crumb: new Int8Array(n),
    grain: new Uint8Array(n).fill(128),
  });
  const gesture = line(6 * radius, h / 2, w - 6 * radius, h / 2, 0.94, 1350);
  snow.feed({ radius, targets: gesture.targets }, true, true);
  const sections = [];
  for (let x0 = 8 * radius; x0 < w - 8 * radius; x0 += radius) {
    let peak = 0,
      loose = 0,
      cut = 0;
    for (let x = x0; x < x0 + radius; x++) {
      for (let i = x; i < n; i += w) {
        peak = Math.max(peak, (snow.heaps[i] - snow.depth[i]) / scale);
        loose += snow.heaps[i];
        cut += snow.depth[i];
      }
    }
    sections.push({ peak, fraction: loose / cut });
  }
  const clean = sections.filter((s) => s.peak < 0.55 && s.fraction < 0.06).length;
  const piled = sections.filter((s) => s.peak > 2 && s.fraction > 0.45).length;
  console.log('Scale, sections, clean and piled', scale, sections.length, clean, piled);
  assert(clean >= 0.15 * sections.length, 'Continuous ridge along a straight stroke');
  assert(piled >= 0.1 * sections.length, 'Snow was flattened instead of collecting in clumps');
  const drop = sum(snow.depth);
  assert(Math.abs(drop - sum(snow.heaps) - sum(snow.packed) - snow.outflow) < 1e-5 * drop);
}

// Hold load, path and backing resolution fixed. Measure the physical
// response before any lighting is applied, even on a fully flat bed.
function materialStroke(material, load, supported = true) {
  const snow = bed();
  Object.assign(snow.field, { supported, material });
  if (supported) snow.field.height.fill(2.7);
  const path = { ...line(68, 130, 332, 130, load), radius: 6 };
  const half = Math.floor(path.targets.length / 2);
  snow.feed({ ...path, targets: path.targets.slice(0, half) }, true, false);
  const lag = path.targets[half - 1][0] - snow.hand.x;
  snow.feed({ ...path, targets: path.targets.slice(half) }, false, true);
  const one = section(snow);
  let peak = 0, exposed = 0;
  for (let i = 0; i < N; i++) {
    const rise = snow.heaps[i] - snow.depth[i];
    peak = Math.max(peak, rise);
    if (rise < -2.1) exposed++;
  }
  const fraction = sum(snow.heaps) / sum(snow.depth);
  const retained = sum(snow.depth) - sum(snow.heaps) - sum(snow.packed) - snow.outflow;
  assert(Math.abs(retained) < 1e-5 * sum(snow.depth), material + ' mass balance');
  snow.feed(path, true, true);
  return { ...one, peak, fraction, exposed, lag, retraced: section(snow).depth };
}

const softCut = materialStroke('powder', 0.45);
const stickyCut = materialStroke('wet', 0.45);
const scratch = materialStroke('frozen', 0.45);
const broken = materialStroke('frozen', 0.94);
assert(softCut.depth > 2 * stickyCut.depth && softCut.width > stickyCut.width);
assert(stickyCut.peak > 1.6 * softCut.peak && stickyCut.fraction > 2 * softCut.fraction);
assert(stickyCut.lag > softCut.lag + 3, 'Sticky snow should drag behind a moving input');
assert(scratch.depth > 0 && scratch.depth < 0.5 * scratch.retraced, 'Retracing breaks through the scratch');
assert(scratch.exposed === 0 && broken.exposed > 500, 'Only a strong pass reaches the base of the crust');
for (const material of ['powder', 'wet', 'frozen']) {
  const deep = materialStroke(material, 0.94, false);
  assert(deep.depth > 2.7, 'Deep snow should not stop at the thin support');
}
console.log('Powder slip, wet adhesion, fracture, retracing and mass balance OK');
