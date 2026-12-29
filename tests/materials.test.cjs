const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

async function check(browser) {
  const page = await browser.newPage({
    viewport: { width: 375, height: 740 },
    hasTouch: true,
    isMobile: true,
    offline: true,
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(7000);
  await page.addInitScript(() => {
    let seed = 9321;
    Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  });
  await page.goto(pathToFileURL(process.argv[2] || 'dist/index.html').href);
  await page.waitForSelector('#loading', { state: 'hidden' });
  const tap = (q) => page.locator(q).tap();
  const selected = () => page.getAttribute('[data-material][aria-pressed="true"]', 'data-material');
  assert.equal(await selected(), 'natural');
  await tap('#clear');
  await tap('#camera');
  await tap('[data-angle="left"]');
  await tap('#camera');

  // Draw once in a tilted view, varying stylus pressure without relying on
  // frame timing. Each material should recompute this same stroke in place.
  const session = await page.context().newCDPSession(page);
  for (let i = 0; i <= 19; i++) {
    await session.send('Input.dispatchMouseEvent', {
      type: i === 0 ? 'mousePressed' : i === 19 ? 'mouseReleased' : 'mouseMoved',
      x: 61 + 14 * Math.min(i, 18),
      y: 370,
      force: i < 6 ? 0.27 : 0.84,
      pointerType: 'pen',
      button: 'left',
      buttons: i === 19 ? 0 : 1,
    });
  }
  await tap('#environment');
  assert(await page.locator('#scene').evaluate((el) => el.scrollWidth <= el.clientWidth));

  // Compare the stroke, not just the average brightness of the background.
  const read = () => page.locator('#surface').evaluate((c) => {
    const data = c.getContext('2d').getImageData(0, c.height / 2 - 24, c.width, 48).data;
    const row = new Uint8Array(data.length / 4);
    for (let i = 0; i < row.length; i++) row[i] = data[i * 4 + 1];
    return Array.from(row);
  });
  const changed = (a, b) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 25 ? 1 : 0), 0);
  const hints = new Set();
  const samples = new Map();
  for (const material of ['natural', 'powder', 'frozen', 'wet']) {
    if (material !== 'natural') await tap('[data-material="' + material + '"]');
    assert.equal(await selected(), material);
    assert.equal(await page.inputValue('#yaw'), '-24');
    assert.equal(await page.getAttribute('[data-cover="thin"]', 'aria-pressed'), 'true');
    const hint = await page.innerText('#materialHint');
    assert(hint.trim() && !hints.has(hint), 'Each material has its own writing hint');
    hints.add(hint);
    const pixels = await read();
    assert(pixels.filter((v) => v < 140).length > 150, 'Missing stroke on ' + material);
    for (const [name, other] of samples) {
      assert(changed(pixels, other) > 300, name + ' and ' + material + ' should leave visibly different tracks');
    }
    samples.set(material, pixels);
  }
  await tap('#settle');
  const buried = await read();
  assert(changed(buried, samples.get('wet')) > 10);
  await tap('[data-material="natural"]');
  await tap('#undo');
  assert.deepEqual(await read(), samples.get('natural'), 'Undo removes the coat on the selected material');
  await tap('#redo');
  await tap('#environment');
  await tap('[data-material="wet"]');
  assert.deepEqual(await read(), buried, 'Switching back restores both pen pressure and deposition');
  assert.deepEqual(errors, []);
  console.log('Mobile snow materials, stylus pressure, angled redraw and reversible deposits OK');
}

(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try { await check(browser); } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
