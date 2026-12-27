// Perspective camera over a height field. The canonical image and depth buffer
// stay in snow coordinates, independent of the current viewing direction.
(() => {
  const rad = Math.PI / 180;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  function fold(x, width) {
    const t = Math.abs(x) % (2 * width);
    return t > width ? 2 * width - t : t;
  }
  // Blend two packed RGB pixels with 8-bit fixed-point weights.
  function mix(a, b, f) {
    const g = 256 - f;
    return (
      ((((a & 0xff00ff) * g + (b & 0xff00ff) * f) >>> 8) & 0xff00ff) |
      ((((a & 0xff00) * g + (b & 0xff00) * f) >>> 8) & 0xff00)
    );
  }
  class Camera {
    constructor(snow) {
      this.snow = snow;
      this.w = snow.w;
      this.h = snow.h;
      this.flat = snow.ctx.createImageData(this.w, this.h);
      this.color = new Uint32Array(this.flat.data.buffer);
      this.z = new Float32Array(this.w * this.h);
      this.configure(0, 0);
    }
    configure(pitch, yaw) {
      this.pitch = pitch;
      this.yaw = yaw;
      this.active = !!(pitch || yaw);
      this.c = Math.cos(yaw * rad);
      this.s = Math.sin(yaw * rad);
      this.t = Math.sin(pitch * rad);
      this.u = Math.cos(pitch * rad);
      this.f = Math.max(this.w, this.h) * 1.72;
      // Leave some space around the nearest corners as they swing forward.
      this.zoom = 1 - 0.047 * this.t - 0.111 * Math.abs(this.s);
    }
    set(pitch, yaw) {
      if (this.pitch === pitch && this.yaw === yaw) return;
      this.configure(pitch, yaw);
      this.paint();
    }
    project(x, y, z = 0) {
      const { w, h, c, s, u, t, f, zoom } = this;
      x -= w * 0.5;
      y -= h * 0.5;
      const a = c * x - s * y,
        b = s * x + c * y;
      const scale = zoom / (1 - (b * t + z * u) / f);
      return { x: w * 0.5 + a * scale, y: h * 0.5 + (b * u - z * t) * scale, scale };
    }
    unproject(x, y) {
      const { w, h, c, s, u, t, f, zoom } = this;
      const b = (y - h * 0.5) / (zoom * u + ((y - h * 0.5) * t) / f);
      const a = ((x - w * 0.5) * (1 - (b * t) / f)) / zoom;
      return [w * 0.5 + c * a + s * b, h * 0.5 - s * a + c * b];
    }
    // Fast preview for text dragging, before the contact solver runs.
    transform(cssWidth, cssHeight) {
      if (!this.active) return '';
      const { c, s, u, t, f, zoom, w } = this,
        D = (f * cssWidth) / w;
      return (
        'matrix3d(' +
        [
          zoom * c,
          zoom * s * u,
          0,
          (-s * t) / D,
          -zoom * s,
          zoom * c * u,
          0,
          (-c * t) / D,
          0,
          0,
          1,
          0,
          0,
          0,
          0,
          1,
        ].join(',') +
        ')'
      );
    }
    record(image, x0, y0, crop, heights, left, top, stride, blank) {
      const [x, y, width, height] = crop,
        W = this.w;
      const source = new Uint32Array(image.data.buffer);
      if (blank) {
        if (width === W && height === this.h) this.back = source;
        else {
          this.back ||= new Uint32Array(W * this.h);
          for (let b = y; b < y + height; b++) {
            const from = (b - y0) * image.width + x - x0;
            this.back.set(source.subarray(from, from + width), b * W + x);
          }
        }
        return;
      }
      const base = this.snow.data.supported ? this.snow.unit * 2.7 : 0;
      for (let b = y; b < y + height; b++) {
        const src = (b - y0) * image.width + x - x0;
        const dest = b * W + x,
          local = (b - top) * stride + x - left;
        this.color.set(source.subarray(src, src + width), dest);
        for (let a = 0; a < width; a++) this.z[dest + a] = (heights[local + a] - base) * 0.69;
      }
      this.paint(crop);
    }
    paint(crop) {
      const { snow, w, h, c, s, u, t, f, zoom, color, z } = this;
      const ctx = snow.ctx;
      if (!this.active) {
        ctx.putImageData(this.flat, 0, 0, ...(crop || [0, 0, w, h]));
        return;
      }
      if (!this.back) snow.render(null, true);
      let left = 0,
        top = 0,
        right = w,
        bottom = h;
      if (crop) {
        // Enclose the rotated dirty rectangle including displaced ridges.
        const [x, y, r, b] = crop;
        const corners = [
          this.project(x, y),
          this.project(x + r, y),
          this.project(x, y + b),
          this.project(x + r, y + b),
        ];
        const margin = Math.ceil(42 * snow.unit + 5);
        left = clamp(Math.floor(Math.min(...corners.map((p) => p.x))) - margin, 0, w);
        right = clamp(Math.ceil(Math.max(...corners.map((p) => p.x))) + margin, 0, w);
        top = clamp(Math.floor(Math.min(...corners.map((p) => p.y))) - margin, 0, h);
        bottom = clamp(Math.ceil(Math.max(...corners.map((p) => p.y))) + margin, 0, h);
      }
      if (right <= left || bottom <= top) return;
      const img = ctx.createImageData(right - left, bottom - top),
        out = new Uint32Array(img.data.buffer);
      const hw = w / 2,
        hh = h / 2,
        back = this.back;
      let o = 0;
      for (let y = top; y < bottom; y++) {
        const v = y + 0.5 - hh,
          inv = 1 / (zoom * u + (v * t) / f);
        const b = v * inv,
          db = (zoom * t - (v * u) / f) * inv;
        const ax = (1 - (b * t) / f) / zoom,
          dax = -(u + t * db) / (zoom * f);
        for (let x = left; x < right; x++, o++) {
          const a = (x + 0.5 - hw) * ax,
            da = (x + 0.5 - hw) * dax;
          const bx = hw - 0.5 + c * a + s * b,
            by = hh - 0.5 - s * a + c * b;
          let px = bx,
            py = by,
            src = color;
          if (bx < 0 || bx >= w - 1 || by < 0 || by >= h - 1) {
            // Extend only untouched snow. No duplicate or mirrored lettering.
            src = back;
            const ex = Math.max(-bx, bx - w + 1, 0),
              ey = Math.max(-by, by - h + 1, 0);
            px = fold(bx + 0.56 * ey - 0.12 * ex, w - 1);
            py = fold(by - 0.63 * ex + 0.19 * ey, h - 1);
          } else {
            // Intersect the pixel ray with the groove and the nearer lip.
            // A protruding bank can hide a point on the deeper floor.
            const dx = c * da + s * db,
              dy = -s * da + c * db;
            let high = z[(by | 0) * w + (bx | 0)];
            const tx = bx + dx * high,
              ty = by + dy * high;
            if (tx >= 0 && tx < w && ty >= 0 && ty < h) {
              const h1 = z[(ty | 0) * w + (tx | 0)];
              high = h1 > high ? h1 : 0.65 * high + 0.35 * h1;
            }
            px = clamp(bx + dx * high, 0, w - 1.001);
            py = clamp(by + dy * high, 0, h - 1.001);
          }
          const ix = Math.min(w - 2, px | 0),
            iy = Math.min(h - 2, py | 0);
          const i = iy * w + ix,
            fx = ((px - ix) * 256) | 0,
            fy = ((py - iy) * 256) | 0;
          out[o] = 0xff000000 | mix(mix(src[i], src[i + 1], fx), mix(src[i + w], src[i + w + 1], fx), fy);
        }
      }
      ctx.putImageData(img, left, top);
    }
  }
  window.SnowCamera = Camera;
})();
