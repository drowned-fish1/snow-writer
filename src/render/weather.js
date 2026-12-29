// Falling flakes live in front of the lens. Never modify the snow height field
// or re-render the ground. One clock serves the preview, stills and recordings.
(() => {
  const layer = document.getElementById('weather');
  const context = layer.getContext('2d');
  const colors = { day: [254, 254, 255], sunset: [255, 249, 235], blue: [228, 240, 255] };
  let mode = 'off', light = 'day', sprites, flakes;
  let frame = 0, elapsed = 0, since = 0, shown = 0;

  // A small group of crystals, with the sharpest edge facing the light.
  // Near the lens the same group merges into a diffuse, asymmetrical blur.
  function sprite(variant, blurred, rgb) {
    const size = 36;
    const tile = document.createElement('canvas');
    tile.width = tile.height = size;
    const ctx = tile.getContext('2d');
    const pixels = ctx.createImageData(size, size);
    const data = pixels.data;
    for (let i = 0; i < size * size; i++) {
      const x = ((i % size) + 0.5) / size * 2 - 1;
      const y = (Math.floor(i / size) + 0.5) / size * 2 - 1;
      const a = Math.atan2(y, x);
      const outline = 1 + 0.16 * Math.cos(3 * a + variant) + 0.09 * Math.sin(5 * a - variant * 3);
      const rr = (x * x + y * y) / (outline * outline);
      const density = blurred
        ? Math.exp(-4.7 * (x * x + y * y) - 0.85 * rr)
        : Math.exp(-17 * rr * rr);
      const shade = blurred ? 0 : Math.max(0, x * 0.6 + y) * 25;
      for (let k = 0; k < 3; k++) data[i * 4 + k] = rgb[k] - shade;
      data[i * 4 + 3] = density * 255;
    }
    ctx.putImageData(pixels, 0, 0);
    return tile;
  }

  // Keep all trajectories analytic. A late or skipped frame only changes
  // the time sample, never the path of any later flake.
  function makeFlakes() {
    let seed = 123934;
    function rand() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    return Array.from({ length: 260 }, (_, i) => {
      const z = rand() ** 1.35;
      const near = z > 0.79;
      return {
        x: rand(), y: rand(), phase: rand() * Math.PI * 2,
        speed: (52 + z * z * 201) * (0.78 + rand() * 0.48),
        drift: 0.12 + rand() * 0.35, flutter: 1 + 1.3 * rand(),
        width: (3 + z * 5.8 + (near ? 14 : 0)) * (0.81 + rand() * 0.54),
        length: 1 + rand() * 0.55 + (i % 7 === 2 && !near ? 0.85 : 0),
        opacity: (near ? 0.29 : 0.42) + rand() * (near ? 0.2 : 0.43),
        texture: (near ? 4 : 0) + (i % 4),
      };
    });
  }

  function draw(ctx, width, height, tMs = shown, intensity = mode, brushes = sprites) {
    if (intensity === 'off' || width <= 0 || height <= 0) return;
    flakes ??= makeFlakes();
    if (!brushes) brushes = sprites = Array.from({ length: 8 }, (_, i) => sprite(i % 4, i >= 4, colors[light]));
    const t = tMs / 1000;
    const scale = Math.hypot(width, height) / 1442;
    const aspect = Math.min(width, height) / Math.max(width, height);
    const count = Math.round((intensity === 'heavy' ? flakes.length : 81) * Math.min(1, 2.2 * aspect));
    const margin = 28 * scale;
    const span = width + 2 * margin;
    const drop = height + 2 * margin;
    const gust = Math.sin(0.69 * t) * 0.52 + Math.sin(0.32 * t + 4) * 0.62;
    const wind = Math.cos(0.69 * t) * 0.36 + Math.cos(0.32 * t + 4) * 0.20;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    for (let i = 0; i < count; i++) {
      const f = flakes[i];
      const phase = t * f.flutter + f.phase;
      const v = f.speed * scale;
      const flutter = 0.16 * Math.sin(phase);
      const dx = v * (f.drift * t + gust + flutter);
      const dy = v * (t + 0.05 * Math.cos(phase));
      const x = ((f.x * span + dx) % span + span) % span - margin;
      const y = ((f.y * drop + dy) % drop + drop) % drop - margin;
      const w = f.width * scale;
      const slope = wind + f.drift + 0.16 * f.flutter * Math.cos(phase);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-Math.atan(slope));
      ctx.globalAlpha = f.opacity * (0.91 + 0.09 * Math.cos(phase));
      ctx.drawImage(brushes[f.texture], -w / 2, -w * f.length / 2, w, w * f.length);
      ctx.restore();
    }
    ctx.restore();
  }

  function paint(t) {
    shown = t;
    context.clearRect(0, 0, layer.width, layer.height);
    draw(context, layer.width, layer.height);
  }
  function tick(now) {
    const t = elapsed + Math.max(0, now - since);
    if (t - shown >= 25) paint(t);
    frame = requestAnimationFrame(tick);
  }
  function resize() {
    if (mode === 'off' || document.hidden) return;
    const w = layer.clientWidth || innerWidth;
    const h = layer.clientHeight || innerHeight;
    const scale = Math.min(devicePixelRatio, 1.6, Math.sqrt(1800000 / (w * h)));
    layer.width = Math.round(w * scale);
    layer.height = Math.round(h * scale);
    paint(shown);
  }
  function sync() {
    if (mode === 'off' || document.hidden) {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      elapsed = shown;
      if (mode === 'off') layer.width = layer.height = 1;
    } else if (!frame) {
      since = performance.now();
      resize();
      frame = requestAnimationFrame(tick);
    } else {
      paint(shown);
    }
  }
  function set(next, lighting = light) {
    if (next !== 'heavy' && next !== 'light') next = 'off';
    if (next === mode && light === lighting) return;
    if (lighting !== light) {
      sprites = null;
      light = lighting;
    }
    mode = next;
    sync();
  }
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', sync);
  // Keep the exposure time and lighting fixed through a multi-frame PNG export.
  function exposure() {
    const time = shown, intensity = mode, brushes = sprites;
    return (photo) => draw(photo.getContext('2d'), photo.width, photo.height, time, intensity, brushes);
  }
  window.snowWeather = { set, draw, exposure };
})();
