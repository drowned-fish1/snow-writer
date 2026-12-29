// Re-light the current physical surface at photo resolution. Do not replay
// gestures: a different simulation grid would move the broken snow again.
(() => {
  const pixelBudget = 3840000;
  const yieldUI = () => new Promise((resolve) => setTimeout(resolve, 0));

  // Map pixel centres, replicating the outside edge instead of wrapping rows.
  function axis(from, to) {
    const left = new Uint32Array(to),
      right = new Uint32Array(to),
      mix = new Float32Array(to);
    for (let i = 0; i < to; i++) {
      const u = Math.max(0, Math.min(from - 1, ((i + 0.5) * from) / to - 0.5));
      left[i] = Math.floor(u);
      right[i] = Math.min(from - 1, left[i] + 1);
      mix[i] = u - left[i];
    }
    return { left, right, mix };
  }

  window.exportSnowPhoto = async function exportSnowPhoto(snow, longEdge = 2220) {
    const { w, h, unit, light, shadows, pen } = snow;
    const { pitch, yaw } = snow.camera;
    const longest = Math.max(w, h),
      shortest = Math.min(w, h);
    if (!shortest || !Number.isFinite(longEdge) || longEdge < 1) throw new RangeError('无效的照片尺寸');
    const edge = Math.floor(Math.min(longEdge, pixelBudget, Math.sqrt((pixelBudget * longest) / shortest)));
    const scale = edge / longest;
    const side = Math.max(1, Math.min(Math.round(shortest * scale), Math.floor(pixelBudget / edge)));
    const W = w >= h ? edge : side,
      H = w >= h ? side : edge;
    const X = axis(w, W),
      Y = axis(h, H);

    // Capture mutable state before the first yield. The bed layers are immutable;
    // a change of scene or shadows replaces the corresponding array reference.
    const bed = { ...snow.data };
    if (!bed.shade) bed.shade = new Uint8Array(w * h);
    const depth = pen.powder.depth.slice(),
      heaps = pen.powder.heaps.slice();
    const stencil = pen.stencil;
    let mask;
    if (stencil) {
      mask = document.createElement('canvas');
      mask.width = W;
      mask.height = H;
      const ctx = mask.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'low'; // bilinear, preserving premultiplied mask alpha
      ctx.drawImage(pen.canvas, 0, 0, W, H);
    }
    await yieldUI();

    let lastYield = performance.now();
    async function interpolate(src, dst, factor = 1, grain = false) {
      if (W === w && H === h) {
        dst.set(src);
        return;
      }
      const integer = dst.BYTES_PER_ELEMENT === 1;
      // New subpixel grain affects albedo only, never the height or the incision.
      const strength = grain ? Math.min(32, Math.max(0, scale - 1) * 52) : 0;
      let state = 173651,
        k = 0;
      for (let y = 0; y < H; y++) {
        const top = Y.left[y] * w,
          bottom = Y.right[y] * w,
          fy = Y.mix[y];
        for (let x = 0; x < W; x++, k++) {
          const a = X.left[x],
            b = X.right[x],
            fx = X.mix[x];
          const p = src[top + a],
            q = src[bottom + a];
          const u = p + fx * (src[top + b] - p);
          const v = q + fx * (src[bottom + b] - q);
          let value = (u + fy * (v - u)) * factor;
          if (strength) {
            state = (Math.imul(1664525, state) + 1013904223) >>> 0;
            value = Math.max(0, Math.min(255, value + (state / 4294967296 - 0.5) * strength));
          }
          dst[k] = integer ? Math.round(value) : value;
        }
        if ((y & 63) === 63 && performance.now() - lastYield > 24) {
          await yieldUI();
          lastYield = performance.now();
        }
      }
    }

    const data = { supported: bed.supported, baseTone: bed.baseTone, material: bed.material };
    for (const name of ['height', 'grain', 'drift', 'crumb', 'chop', 'texture', 'substrate', 'shade']) {
      const src = bed[name];
      data[name] = new src.constructor(W * H);
      await interpolate(src, data[name], name === 'height' ? scale : 1, name === 'grain');
    }
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const photo = new Snow(canvas, unit * scale, 1, 'thin', 1, data);
    await interpolate(depth, photo.pen.powder.depth, scale);
    await interpolate(heaps, photo.pen.powder.heaps, scale);
    photo.pen.stencil = stencil;
    if (mask) {
      photo.pen.drawImage(mask, 0, 0);
      mask.width = 0;
    }
    photo.light = light;
    photo.shadows = shadows;
    // Use the renderer's existing padded dirty-region support. Yield between
    // strips so the live editor can accept input throughout a large export.
    const rows = Math.max(128, Math.floor(390000 / W));
    for (const blank of pitch || yaw ? [true, false] : [false]) {
      for (let y = 0; y < H; y += rows) {
        await yieldUI();
        photo.render([0, y, W, Math.min(H, y + rows)], blank);
      }
    }
    await yieldUI();
    photo.camera.set(pitch, yaw);
    return canvas;
  };
})();
