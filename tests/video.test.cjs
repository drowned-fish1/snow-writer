const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const fs = require('node:fs');

async function check(browser) {
  const page = await browser.newPage({
    viewport: { width: 960, height: 637 },
    offline: true,
    acceptDownloads: true,
  });
  const errors = [];
  const downloads = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('download', (d) => downloads.push(d));
  await page.goto(pathToFileURL(process.argv[2] || 'dist/index.html').href);
  await page.waitForSelector('#loading', { state: 'hidden' });
  const click = (q) => page.locator(q).click({ timeout: 8000 });
  const hash = () =>
    page.locator('#surface').evaluate((canvas) => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let result = 0;
      for (const i of new Uint32Array(pixels.data.buffer)) result = (Math.imul(result, 33) + i) | 0;
      return result;
    });

  await click('#clear');
  assert(await page.locator('#record').isDisabled());
  await page.mouse.move(220, 300);
  await page.mouse.down();
  await page.mouse.move(740, 300, { steps: 20 });
  await page.mouse.up();
  const original = await hash();
  await click('#record');
  assert(await page.locator('#recordState').isVisible());
  assert(await page.locator('#pause').isHidden());
  assert(await page.locator('#pace').isHidden());
  await page.keyboard.press('Escape');
  assert.equal(await hash(), original, 'Cancel must restore the entire scene');
  assert.equal(downloads.length, 0);

  const ready = page.waitForEvent('download', { timeout: 14000 });
  await click('#record');
  const file = await ready;
  const name = file.suggestedFilename();
  assert.match(name, /\.(mp4|webm)$/);
  const output = 'output/playwright/video/';
  fs.mkdirSync(output, { recursive: true });
  const dest = output + 'recording.' + name.split('.').pop();
  await file.saveAs(dest);
  const bytes = fs.readFileSync(dest);
  const type = name.endsWith('.mp4') ? 'video/mp4' : 'video/webm';
  assert.equal(downloads.length, 1);
  assert(await page.locator('#transport').isHidden());
  assert.equal(await hash(), original, 'Export must leave the written snow intact');
  const frames = await page.evaluate(async (src) => {
    const movie = document.createElement('video');
    movie.src = src;
    movie.muted = true;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    const surface = document.querySelector('#surface');
    await movie.play();
    const w = (canvas.width = movie.videoWidth);
    const h = (canvas.height = movie.videoHeight);
    await new Promise((resolve, reject) => {
      movie.onended = resolve;
      movie.onerror = reject;
      setTimeout(() => reject(Error('Video did not decode')), 10000);
    });
    context.drawImage(movie, 0, 0);
    const pixels = context.getImageData(0, 0, w, h).data;
    let dark = 0;
    for (let i = 1; i < pixels.length; i += 4) if (pixels[i] < 125) dark++;
    return { w, h, expected: [surface.width & ~1, surface.height & ~1], dark, time: movie.currentTime };
  }, 'data:' + type + ';base64,' + bytes.toString('base64'));
  assert.deepEqual([frames.w, frames.h], frames.expected);
  assert(frames.time >= 0.9, 'Hold the final frame');
  assert(frames.dark > 300, 'The writing must be visible at the end of the recording');
  await click('#play');
  assert(await page.locator('#pause').isVisible());
  await click('#stop');
  for (const width of [320, 355, 375, 386, 390, 414, 680]) {
    await page.setViewportSize({ width, height: 844 });
    const fits = await page.evaluate(() => {
      const title = document.querySelector('#brand h1');
      const actions = document.querySelector('.actions').getBoundingClientRect();
      return title.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(title).lineHeight)) &&
        title.getBoundingClientRect().right < actions.left && actions.right <= innerWidth;
    });
    assert(fits, 'Title and video controls must fit on one line at ' + width + 'px');
  }
  assert.deepEqual(errors, []);
  console.log(type, frames.w, frames.h, frames.time.toFixed(2), 's, playback and cancel OK');
}

(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    await check(browser);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
