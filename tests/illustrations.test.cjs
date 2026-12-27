const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');

// Rendering is debounced. Wait for the snow itself to change, not the temporary draft.
function surfaceHash(blank) {
  const c = document.querySelector('#surface');
  const pixels = new Uint32Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer);
  let hash = 0;
  for (const pixel of pixels) hash = (Math.imul(hash, 33) + pixel) | 0;
  return hash === blank ? null : hash;
}

async function check(browser) {
  const page = await browser.newPage({
    viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, offline: true,
  });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(pathToFileURL('dist/index.html').href);
  await page.waitForSelector('#loading', { state: 'hidden' });
  const tap = (q) => page.locator(q).tap();
  const selected = () => page.locator('#themes [data-theme][aria-pressed="true"]').getAttribute('data-theme');
  await tap('#clear');
  const blank = await page.evaluate(surfaceHash);
  const preview = async () => (await page.waitForFunction(surfaceHash, blank, { polling: 100 })).jsonValue();
  await tap('[data-tool="text"]');
  await page.fill('#message', '想你了\n天天开心');
  await tap('#illustrate');
  const themes = ['cat', 'bunny', 'snowman', 'moon', 'whale', 'flower'];
  const choices = await page.locator('#themes [data-theme]').evaluateAll((els) => els.map((e) => e.dataset.theme));
  assert.deepEqual(choices.sort(), [...themes].sort());
  const initial = await selected();
  assert(themes.includes(initial));
  await tap('#shuffleTheme');
  assert.notEqual(await selected(), initial, 'Shuffle must offer a different illustration');
  const fits = await page.locator('#compose, #themes').evaluateAll((els) => els.every((el) => {
    const box = el.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth;
  }));
  assert(fits, 'Illustration controls must fit a 320px phone');

  const drawings = new Set();
  for (const theme of themes) {
    await tap('[data-theme="' + theme + '"]');
    assert.equal(await selected(), theme);
    drawings.add(await preview());
  }
  assert.equal(drawings.size, themes.length, 'Each theme must leave a different mark in the snow');
  const chosen = await selected();
  await tap('#rescribe');
  assert.equal(await selected(), chosen);
  const rewritten = await preview();
  await tap('#illustrate');
  assert(await page.locator('#themes').isHidden());
  await tap('#illustrate');
  assert.equal(await selected(), chosen);
  assert.equal(await preview(), rewritten, 'Toggling a theme must reproduce the same drawing');
  await tap('#place');
  assert.equal(await page.evaluate(surfaceHash), rewritten);
  await tap('#undo');
  assert.equal(await page.evaluate(surfaceHash), blank);
  await tap('#redo');
  assert.equal(await page.evaluate(surfaceHash), rewritten);
  assert.deepEqual(errors, []);
  console.log('Six illustrations, shuffle, rewrite, toggle, undo / redo and phone layout OK');
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    await check(browser);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
