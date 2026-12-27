// End-to-end checks on the offline app. Uses the installed Chrome browser.
// All comparisons read back the visible snow canvas, not the application state.
const { chromium } = require('playwright');
const { strict: assert } = require('node:assert');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const out = 'output/playwright/';
fs.mkdirSync(out, { recursive: true });
async function check(browser) {
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('request', (request) => {
    if (request.url().startsWith('http')) errors.push('unexpected network access');
  });
  await page.goto(pathToFileURL('index.html').href);
  await page.waitForSelector('#loading', { state: 'hidden' });
  const click = (selector) => page.locator(selector).click({ timeout: 5000 });
  const shot = (name) => page.screenshot({ path: out + name + '.png' });
  const draw = async (x, y, x1, y1) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x1, y1, { steps: 22 });
    await page.mouse.up();
  };
  const hash = () =>
    page.locator('#surface').evaluate((c) => {
      const pixels = new Uint32Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer);
      let id = 0;
      for (let i = 0; i < pixels.length; i++) id = (Math.imul(id, 33) + pixels[i]) | 0;
      return id;
    });
  const exportImage = async (name) => {
    const dl = page.waitForEvent('download', { timeout: 8000 });
    await click('#save');
    const file = await dl;
    await file.saveAs(out + name + '.png');
    const buf = fs.readFileSync(out + name + '.png');
    assert.equal(buf.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert(Math.max(buf.readUInt32BE(16), buf.readUInt32BE(20)) >= 1950);
    assert(file.suggestedFilename().endsWith('.png'));
  };
  await shot('desktop');
  const start = await hash();
  // Exercise the transport against the visible scene and hand overlay.
  // The solver must reconstruct the exact picture with or without the hand.
  const progress = () => page.locator('#progress').evaluate((bar) => bar.value);
  const handVisible = () =>
    page.locator('#fingertip').evaluate((canvas) => {
      const context = canvas.getContext('2d');
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) return true;
      return false;
    });
  await click('#play');
  await page.waitForSelector('#transport', { state: 'visible' });
  await page.waitForFunction(() => document.querySelector('#progress').value > 0.04);
  await click('#pause');
  const paused = await progress();
  assert(paused > 0 && paused < 1);
  assert.equal(await page.locator('#pause').getAttribute('aria-label'), '继续');
  const partial = await hash();
  assert.notEqual(partial, start);
  assert(await handVisible());
  await click('#showGlove');
  assert.equal(await handVisible(), false);
  await click('#showGlove');
  assert(await handVisible());
  assert.equal(await progress(), paused, 'Pausing freezes playback through overlay changes');
  assert.equal(await hash(), partial, 'Changing the overlay must not disturb the snow');
  await click('#pace');
  assert.equal(await page.textContent('#pace'), '0.5×');
  await click('#pause');
  await page.waitForFunction((p) => document.querySelector('#progress').value > p, paused);
  await click('#stop');
  assert(await page.locator('#transport').isHidden());
  assert.equal(await handVisible(), false);
  assert.equal(await hash(), start, 'Stopping must restore the original surface');
  await click('#play');
  await click('#pace');
  assert.equal(await page.textContent('#pace'), '2×');
  await page.waitForSelector('#transport', { state: 'hidden', timeout: 45000 });
  assert.equal(await progress(), 1);
  assert.equal(await handVisible(), false);
  assert.equal(await hash(), start, 'The last frame must match the original surface');
  console.log('Playback, pause, glove, speed, stop and completion OK');
  await click('#clear');
  const blank = await hash();
  assert.notEqual(start, blank);
  await page.keyboard.press('Control+z');
  assert.equal(await hash(), start);
  await click('#redo');
  assert.equal(await hash(), blank);
  // Exercise the real pointer event path with an explicit light-heavy-light
  // stylus pass. Sample darkened pixels in the middle of each section.
  const session = await page.context().newCDPSession(page);
  const penEvent = (type, x, force) =>
    session.send('Input.dispatchMouseEvent', {
      type,
      x,
      y: 400,
      pointerType: 'pen',
      force,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
    });
  const crossSections = () =>
    page.locator('#surface').evaluate((c) => {
      const ctx = c.getContext('2d');
      return [0.3, 0.5, 0.7].map((frac) => {
        const source = ctx.getImageData(
          Math.round(frac * c.width) - 18,
          Math.round(0.5 * c.height) - 40,
          36,
          80,
        ).data;
        return Array.from(source.filter((_, i) => i % 4 === 0));
      });
    });
  const unmarked = await crossSections();
  for (let x = 290; x <= 990; x += 25)
    await penEvent(x === 290 ? 'mousePressed' : 'mouseMoved', x, x >= 540 && x <= 740 ? 0.9 : 0.13);
  await penEvent('mouseReleased', 990, 0);
  const lines = await crossSections();
  const widths = lines.map((values, i) => values.filter((v, j) => unmarked[i][j] - v > 65).length);
  assert(widths[1] > Math.max(widths[0], widths[2]) * 1.7, 'Light contact must leave a narrower cut');
  console.log('Stylus pressure OK');
  await click('#undo');
  assert.equal(await hash(), blank);
  await draw(390, 240, 755, 425);
  const line = await hash();
  assert.notEqual(line, blank);
  await click('#undo');
  assert.equal(await hash(), blank);
  await click('#redo');
  const redone = await hash();
  assert.notEqual(redone, blank);
  assert.equal(line, redone, 'Incremental drawing and full stroke replay must agree');
  console.log('Handwriting and undo / redo OK');
  await click('[data-tool="erase"]');
  await draw(350, 220, 785, 440);
  assert.equal(await hash(), blank);
  await click('#undo');
  assert.equal(await hash(), redone);
  await click('#clear');
  await page.mouse.click(640, 240);
  assert.notEqual(await hash(), blank);
  await page.setViewportSize({ width: 640, height: 800 });
  await page.waitForTimeout(1700);
  await click('[data-tool="erase"]');
  await page.mouse.click(320, 320);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(1700);
  assert.equal(await hash(), blank, 'Eraser stays aligned through portrait and landscape rotation');
  console.log('Resize and eraser OK');
  await click('[data-tool="text"]');
  await page.fill('#message', '见字如面');
  await page.waitForTimeout(580);
  const text = await hash();
  assert.notEqual(text, blank);
  await click('#rescribe');
  await page.waitForTimeout(580);
  assert.notEqual(await hash(), text, 'New handwriting must change the gesture');
  assert.equal(await page.inputValue('#message'), '见字如面');
  await draw(610, 320, 610, 369);
  await click('#place');
  const placed = await hash();
  assert.notEqual(text, placed);
  await click('#undo');
  assert.equal(await hash(), blank);
  await click('#redo');
  assert.equal(await hash(), placed);
  await click('#undo');
  await click('[data-tool="text"]');
  await page.fill('#message', '想你了\n天天开心');
  await click('#illustrate');
  assert.equal(await page.locator('#illustrate').getAttribute('aria-pressed'), 'true');
  await page.waitForTimeout(650);
  const illustrated = await hash();
  assert.notEqual(illustrated, blank);
  await page.mouse.move(310, 220);
  await page.mouse.down();
  assert.equal(await page.locator('#compose').evaluate((el) => getComputedStyle(el).opacity), '0');
  await page.mouse.up();
  assert.equal(await hash(), illustrated, 'Holding on the snow reveals the whole preview without moving it');
  await click('#place');
  assert.equal(await hash(), illustrated, 'The illustrated preview must agree with the committed drawing');
  await click('#undo');
  assert.equal(await hash(), blank);
  await click('#redo');
  assert.equal(await hash(), illustrated);
  console.log('Two-line illustrated text, preview and undo / redo OK');
  await click('[data-tool="stamp"]');
  await click('[data-stamp="heart"]');
  await page.mouse.click(998, 521);
  const stamped = await hash();
  assert.notEqual(stamped, placed);
  await click('#environment');
  await click('[data-cover="patchy"]');
  const patchy = await hash();
  await click('[data-cover="deep"]');
  const deep = await hash();
  assert.notEqual(patchy, stamped);
  assert.notEqual(deep, patchy);
  await click('[data-cover="thin"]');
  assert.equal(await hash(), stamped, 'Changing snow depth and back must preserve all gestures');
  await click('[data-light="sunset"]');
  const sunset = await hash();
  assert.notEqual(sunset, stamped);
  await exportImage('sunset');
  await click('#environment');
  await click('[data-light="blue"]');
  const blue = await hash();
  assert.notEqual(blue, sunset);
  assert.equal(await page.locator('#branch, #spruce').count(), 0);
  await click('#shadows');
  const unshaded = await hash();
  assert.notEqual(unshaded, blue);
  await click('#relight');
  assert.equal(await page.isChecked('#shadows'), true);
  const relit = await hash();
  assert.notEqual(relit, blue);
  assert.notEqual(relit, unshaded);
  await click('#shadows');
  assert.equal(await hash(), unshaded, 'A new environment shadow must not alter the underlying snow');
  await click('#shuffle');
  assert.notEqual(await hash(), unshaded);
  await page.keyboard.press('Escape');
  await click('#focus');
  assert(await page.locator('#dock').isHidden());
  await page.keyboard.press('Escape');
  assert(await page.locator('#dock').isVisible());
  console.log('Text, placement, stamp, lighting, scenery, clean view and PNG OK');
  await page.close();
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  phone.on('pageerror', (err) => errors.push(err.message));
  await phone.goto(pathToFileURL('index.html').href);
  await phone.waitForSelector('#loading', { state: 'hidden' });
  await phone.screenshot({ path: out + 'phone.png' });
  await phone.tap('[data-tool="text"]');
  await phone.fill('#message', '阿哲和小雨\n一起看雪');
  await phone.tap('[data-style="ink"]');
  await phone.tap('#place');
  await phone.tap('[data-tool="stamp"]');
  await phone.tap('[data-stamp="paw"]');
  await phone.tap('#surface', { position: { x: 300, y: 508 } });
  await phone.tap('#environment');
  await phone.tap('[data-light="blue"]');
  await phone.tap('#environment');
  await phone.waitForTimeout(1100);
  await phone.screenshot({ path: out + 'phone-blue.png' });
  await phone.setViewportSize({ width: 320, height: 640 });
  await phone.waitForTimeout(850);
  await phone.tap('[data-tool="text"]');
  await phone.fill('#message', '阿哲和小雨\n一起看雪');
  await phone.tap('#illustrate');
  await phone.waitForTimeout(650);
  const fits = await phone.locator('#compose').evaluate((panel) => {
    const box = panel.getBoundingClientRect();
    return (
      box.left >= 0 &&
      box.right <= innerWidth &&
      box.bottom <= innerHeight &&
      panel.scrollWidth <= panel.clientWidth
    );
  });
  assert(fits, 'The narrow phone must fit the new composition controls');
  await phone.screenshot({ path: out + 'phone-compose.png' });
  await phone.tap('#place');
  assert.deepEqual(errors, []);
  console.log('Touch, arbitrary Chinese names and night scene OK. No runtime errors');
}
(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    await check(browser);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
