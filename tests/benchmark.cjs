// npm run benchmark or node tests/benchmark.cjs path/to/index.html label
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const [entry = 'index.html', label = 'new'] = process.argv.slice(2);
assert(entry && /^[a-z0-9_-]+$/i.test(label || ''), 'Expected: bench.cjs <index.html> <label>');
const viewport = { width: 1200, height: 800 };
const output = path.resolve(__dirname, '../output/benchmark');
fs.mkdirSync(output, { recursive: true });
const file = (name) => path.join(output, name + '.json');
const round = (x) => Math.round(x * 100) / 100;
function stats(list) {
  const sorted = [...list].sort((a, b) => a - b),
    n = list.length;
  if (!n) return { n };
  const p = (pct) => {
    const k = (n - 1) * pct;
    return round(sorted[Math.floor(k)] + (sorted[Math.ceil(k)] - sorted[Math.floor(k)]) * (k % 1));
  };
  return { n, mean: round(list.reduce((a, b) => a + b, 0) / n), median: p(0.5), p95: p(0.95), max: p(1) };
}

function measure() {
  // Same two scene seeds as the visual references. No synthetic clock.
  const random = Math.random;
  let count = 0;
  Math.random = () => {
    if (++count === 2) Math.random = random;
    return (count === 1 ? 617 : 732541) / 4294967296;
  };
  const now = () => performance.now();
  const data = (window.bench = { renders: [], clicks: [], moves: [] });
  const afterFrame = (cb) => requestAnimationFrame(() => requestAnimationFrame(() => cb(now())));
  let active,
    pending = [];
  const loaded = new MutationObserver(() => {
    if (!document.querySelector('#loading')?.hidden) return;
    data.loading = now();
    loaded.disconnect();
    afterFrame((t) => {
      data.ready = t;
    });
  });
  loaded.observe(document, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  Object.defineProperty(window, 'Snow', {
    configurable: true,
    set(Snow) {
      Object.defineProperty(window, 'Snow', {
        value: Snow,
        configurable: true,
        writable: true,
        enumerable: true,
      });
      const render = Snow.prototype.render;
      Snow.prototype.render = function (...args) {
        const start = now();
        const result = render.apply(this, args);
        const end = now();
        data.renders.push({ start, end, partial: !!args[0], elapsed: end - start });
        for (const sample of pending) {
          sample.toRender = end - sample.start;
          sample.render = end - start;
        }
        pending = [];
        return result;
      };
    },
  });
  document.addEventListener(
    'click',
    (e) => {
      const b = e.target.closest('[data-light],#undo,#redo');
      if (!b) return;
      active = { name: b.dataset.light || b.id, start: now(), index: data.renders.length };
      data.clicks.push(active);
    },
    true,
  );
  window.addEventListener('click', () => {
    if (!active) return;
    const c = active;
    active = null;
    c.handler = now() - c.start;
    afterFrame((t) => {
      c.frame = t - c.start;
      c.render = data.renders.slice(c.index).reduce((sum, r) => sum + r.elapsed, 0);
    });
  });
  const measurements = new WeakMap();
  document.addEventListener(
    'pointermove',
    (e) => {
      if (e.target.id !== 'surface' || !(e.buttons & 1)) return;
      const sample = { start: now(), stamp: e.timeStamp };
      data.moves.push(sample);
      pending.push(sample);
      measurements.set(e, sample);
    },
    true,
  );
  window.addEventListener('pointermove', (e) => {
    const sample = measurements.get(e);
    if (!sample) return;
    // Enqueued after the application's own animation callback (incl. glove).
    requestAnimationFrame(() => {
      sample.toDraw = now() - sample.start;
      requestAnimationFrame(() => {
        sample.frame = now() - sample.start;
      });
    });
  });
}

async function run(browser) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, offline: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.setDefaultTimeout(12000);
  await page.addInitScript(measure);
  await page.goto(pathToFileURL(path.resolve(entry)).href);
  await page.waitForFunction(() => window.bench.ready);
  const click = (selector) => page.locator(selector).click();
  async function action(selector) {
    await click(selector);
    await page.waitForFunction(() => window.bench.clicks.at(-1)?.frame > 0);
  }
  await click('#environment');
  for (let i = 0; i < 2; i++)
    for (const k of ['sunset', 'blue', 'day']) {
      await action('[data-light="' + k + '"]');
      assert.equal(await page.locator('[data-light="' + k + '"]').getAttribute('aria-pressed'), 'true');
    }
  await click('#environment');
  const settle = () =>
    page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
  // Two real drags across the default scene. Keep the glove at its default setting.
  for (const y of [240, 555]) {
    await page.mouse.move(290, y);
    await page.mouse.down();
    for (let i = 1; i <= 32; i++)
      await page.mouse.move(290 + 19 * i, y + Math.round(44 * Math.sin(i * 0.23)));
    await settle();
    await page.mouse.up();
    await settle();
  }
  // Both states retain the same original scene, with one or two extra strokes.
  for (let i = 0; i < 3; i++) {
    await action('#undo');
    await action('#redo');
  }
  const raw = await page.evaluate(() => {
    const c = document.querySelector('#surface');
    return {
      ...window.bench,
      canvas: [c.width, c.height],
      glove: document.querySelector('#showHand').checked,
      total: performance.now(),
    };
  });
  assert.deepEqual(errors, []);
  assert.equal(raw.clicks.length, 12);
  assert(raw.moves.length > 0 && raw.renders.length > 0);
  const summary = {
    loading: stats([raw.loading]),
    readyFrame: stats([raw.ready]),
    initialRender: stats(raw.renders.filter((r) => r.start < raw.loading).map((r) => r.elapsed)),
  };
  for (const key of ['light', 'undo', 'redo']) {
    const list = raw.clicks.filter((c) =>
      key === 'light' ? ['sunset', 'blue', 'day'].includes(c.name) : key === c.name,
    );
    for (const metric of ['handler', 'render', 'frame'])
      summary[key + '.' + metric] = stats(list.map((c) => c[metric]));
  }
  for (const metric of ['render', 'toRender', 'toDraw', 'frame'])
    summary['move.' + metric] = stats(raw.moves.map((m) => m[metric]).filter(Number.isFinite));
  const report = { entry, label, chrome: browser.version(), viewport, summary, raw };
  fs.writeFileSync(
    file(label),
    JSON.stringify(report, (k, v) => (typeof v === 'number' ? round(v) : v), 2),
  );
  const prev =
    label !== 'old' && fs.existsSync(file('old'))
      ? JSON.parse(fs.readFileSync(file('old'), 'utf8')).summary
      : null;
  const table = {};
  for (const [key, row] of Object.entries(summary)) {
    const base = prev?.[key]?.median;
    table[key] = base ? { ...row, old: base, 'delta%': round(100 * (row.median / base - 1)) } : row;
  }
  console.log(label, 'ms', raw.canvas, 'glove', raw.glove, 'duration', round(raw.total / 1000), 's');
  console.table(table);
  console.log(
    'light handlers',
    raw.clicks
      .slice(0, 6)
      .map((c) => c.name + ' ' + round(c.handler))
      .join(', '),
  );
  console.log('log', file(label));
}
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
