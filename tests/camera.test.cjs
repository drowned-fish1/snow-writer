// Browser-level regression tests for the actual multi-file offline release.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const dir = 'output/playwright/camera/';
fs.mkdirSync(dir, { recursive: true });

async function test(browser) {
  const p = await browser.newPage({
    viewport: { width: 1200, height: 800 },
    offline: true,
    acceptDownloads: true,
  });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('requestfailed', (r) => errors.push(r.url()));
  await p.goto(pathToFileURL(process.argv[2] || 'dist/index.html').href);
  const click = (q) => p.locator(q).click({ timeout: 8000 });
  await p.waitForSelector('#loading', { state: 'hidden' });
  assert((await p.locator('script[src]').count()) >= 10, 'The release must load separate source assets');
  const hash = () =>
    p.locator('#surface').evaluate((c) => {
      const pix = new Uint32Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer);
      let h = 0;
      for (let j = 0; j < pix.length; j++) h = (Math.imul(31, h) + pix[j]) | 0;
      return h;
    });
  const top = await hash();
  await click('#camera');
  const versions = new Set([top]);
  for (const angle of ['low', 'left', 'right']) {
    await click('[data-angle="' + angle + '"]');
    versions.add(await hash());
  }
  assert.equal(versions.size, 4);
  await click('#resetView');
  assert.equal(await hash(), top);
  for (const [name, value] of [
    ['pitch', 37],
    ['yaw', 19],
  ]) {
    await p.locator('#' + name).evaluate((s, v) => {
      s.value = v;
      s.dispatchEvent(new Event('input'));
    }, value);
    assert.equal(await p.textContent('#' + name + 'Value'), value + '°');
  }
  const custom = await hash();
  assert(!versions.has(custom));
  await click('#camera');
  await click('#clear');
  const blank = await hash();
  const xy = [468, 318];
  // Compare an actual pen location with its inverse transform, independent
  // of the project's own projection code.
  const down = async () => {
    await p.mouse.move(...xy);
    await p.mouse.down();
    await p.waitForTimeout(280);
    await p.mouse.up();
  };
  await down();
  const ink = await hash();
  assert.notEqual(ink, blank);
  const mark = () =>
    p.locator('#surface').evaluate((c) => {
      const pix = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let x = 0,
        y = 0,
        total = 0;
      for (let i = 0; i < pix.length; i += 4) {
        const t = Math.max(0, 130 - pix[i + 1]);
        x += t * ((i / 4) % c.width);
        y += t * Math.floor(i / 4 / c.width);
        total += t;
      }
      return [((x / total) * c.clientWidth) / c.width, ((y / total) * c.clientHeight) / c.height];
    });
  const hit = await mark();
  assert(Math.hypot(hit[0] - xy[0], hit[1] - xy[1]) < 6, 'Touch must land under the cursor');
  await click('#undo');
  assert.equal(await hash(), blank);
  await click('#redo');
  assert.equal(await hash(), ink);
  await click('#camera');
  await click('#resetView');
  const original = await mark();
  assert(Math.hypot(original[0] - hit[0], original[1] - hit[1]) > 16);
  await click('#camera');
  await click('[data-tool=erase]');
  await p.mouse.click(...original);
  await click('#camera');
  await click('[data-angle=left]');
  await click('#camera');
  await click('#undo');
  const projected = await hash();
  await click('#play');
  await p.waitForSelector('#transport', { state: 'hidden', timeout: 12000 });
  assert.equal(await hash(), projected, 'Projected replay must reproduce the same relief');
  const point = await mark();
  const dl = p.waitForEvent('download', { timeout: 16000 });
  await click('#save');
  await (await dl).saveAs(dir + 'left.png');
  const photo = fs.readFileSync(dir + 'left.png');
  assert.equal(photo.readUInt32BE(16), 2220);
  assert.equal(photo.readUInt32BE(20), 1480);
  const location = await p.evaluate(async (base64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + base64;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: 1200, height: 800 }),
      ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, 1200, 800);
    const a = ctx.getImageData(0, 0, 1200, 800).data;
    let x = 0,
      y = 0,
      n = 0;
    for (let i = 0; i < a.length; i += 4)
      if (a[i + 1] < 130) {
        x += (i / 4) % 1200;
        y += Math.floor(i / 4800);
        n++;
      }
    return [x / n, y / n];
  }, photo.toString('base64'));
  assert(
    Math.hypot(location[0] - point[0], location[1] - point[1]) < 5,
    'PNG location must match angled preview',
  );
  await p.setViewportSize({ width: 320, height: 676 });
  await p.waitForTimeout(1550);
  await click('#camera');
  await click('[data-angle=right]');
  await p.locator('#angles').evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
  const fits = await p.locator('#angles').evaluate((e) => {
    const b = e.getBoundingClientRect();
    return (
      b.left >= 0 &&
      b.right <= innerWidth &&
      b.top >= 0 &&
      b.bottom <= innerHeight &&
      e.scrollWidth <= e.clientWidth
    );
  });
  await p.screenshot({ path: dir + 'phone.png' });
  if (!fits)
    console.log(
      await p
        .locator('#angles')
        .evaluate((e) => [
          e.getBoundingClientRect().toJSON(),
          e.scrollWidth,
          e.clientWidth,
          innerWidth,
          innerHeight,
        ]),
    );
  assert(fits, 'View controls must fit a small phone');
  assert.deepEqual(errors, []);
  console.log(
    'Offline project, four views, reset, custom angles, pointer, undo, replay, high-res angled export and phone OK',
  );
}
(async () => {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    await test(b);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
