const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

// Deterministic checks on a pair of otherwise identical shallow and deep cuts.
function physicalChecks() {
  const w = 300, h = 90, n = w * h;
  function simulate(seed) {
    const depth = new Float32Array(n);
    const heaps = new Float32Array(n);
    const packed = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) depth[y * w + x] = x % 50 < 20 ? 0.18 : 2.7;
    }
    const data = {
      height: new Float32Array(n).fill(2.7), supported: true,
      drift: new Int8Array(n), chop: new Int8Array(n),
    };
    const snow = {
      w, h, unit: 1, data, work: [new Float32Array(n)], bakeImpressions() {},
      pen: { powder: { depth, packed, heaps } },
    };
    settleSnow(snow, [seed]);
    let shallow = 0, deep = 0, variation = 0, free = 0;
    for (let i = 0; i < n; i++) {
      const gap = depth[i] - heaps[i];
      const thin = i % 50 < 20;
      if (!(gap >= 0 && gap <= (thin ? 0.181 : 2.701))) throw Error('Invalid depression');
      if (thin && gap < 0.001) shallow++;
      if (!thin && gap < 0.001) deep++;
      if (!thin && gap < 1.55) variation++;
      if (heaps[i] > 0) free++;
    }
    return [shallow, deep, variation, free];
  }
  return [simulate(12721), simulate(12721), simulate(9102)];
}

async function check(browser) {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 }, offline: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(pathToFileURL('dist/index.html').href);
  await page.waitForSelector('#loading', { state: 'hidden' });
  const click = (q) => page.locator(q).click({ timeout: 7000 });
  const [a, b, c] = await page.evaluate(physicalChecks);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert(a[0] > 2000 && a[1] < 100 && a[2] > 100 && a[3] > 5000, JSON.stringify(a));

  const pixels = (id = 'surface') => page.locator('#' + id).evaluate((el) => {
    const data = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
    let hash = 0;
    for (const color of new Uint32Array(data.buffer)) hash = Math.imul(hash, 31) ^ color;
    return hash;
  });
  const first = await pixels();
  assert.equal(await pixels('weather'), 0);
  await click('#environment');
  await click('[data-weather="heavy"]');
  const flakes = await pixels('weather');
  await page.waitForTimeout(150);
  assert.notEqual(flakes, await pixels('weather'));
  assert.equal(first, await pixels());
  assert(!await page.isChecked('#autoSnow'));
  await click('#settle');
  const fresh = await pixels();
  assert.notEqual(fresh, first);
  await click('#undo');
  assert.equal(await pixels(), first);
  await click('#redo');
  assert.equal(await pixels(), fresh);
  await click('#environment');
  await click('[data-cover="deep"]');
  await click('[data-cover="thin"]');
  assert.equal(await pixels(), fresh, 'Regenerating the bed must replay identical deposits');
  await click('[data-weather="off"]');
  assert.equal(await pixels('weather'), 0);
  await click('#environment');

  // A stencil is converted to relief before burial, then remains editable.
  await click('#clear');
  await click('[data-tool="stamp"]');
  await click('[data-stamp="paw"]');
  await page.mouse.click(370, 260);
  await click('#environment');
  await click('[data-cover="patchy"]');
  const stamped = await pixels();
  await click('#settle');
  const buried = await pixels();
  assert.notEqual(buried, stamped);
  await click('#undo');
  assert.equal(await pixels(), stamped);
  await click('#redo');
  assert.equal(await pixels(), buried);
  await click('#play');
  await page.waitForSelector('#transport', { state: 'hidden', timeout: 10000 });
  assert.equal(await pixels(), buried);

  // Trigger two idle intervals without sleeping or speeding up the renderer.
  await page.evaluate(() => {
    const set = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 5500 || ms === 12000) {
        window.nextCoat = fn;
        return 0;
      }
      return set(fn, ms, ...args);
    };
  });
  await click('#environment');
  await click('#autoSnow');
  assert.equal(await page.getAttribute('[data-weather="light"]', 'aria-pressed'), 'true');
  await page.evaluate(() => window.nextCoat());
  const once = await pixels();
  await page.evaluate(() => window.nextCoat());
  const twice = await pixels();
  assert.notEqual(once, twice);
  await click('#undo');
  assert(!await page.isChecked('#autoSnow'));
  assert.equal(await pixels(), buried, 'One undo reverses consecutive automatic coats');
  await click('#redo');
  assert.equal(await pixels(), twice);
  assert.deepEqual(errors, []);
  console.log('Wind drift, loose refill, particle animation, impressions, replay and reversible snowfall OK');
}

(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try { await check(browser); } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
