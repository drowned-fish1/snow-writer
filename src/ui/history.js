// Gesture lists remain the authoritative history. Keep a bounded set of hot
// revisions so backing up one or two steps doesn't rerun all the physics.
(() => {
  const keys = ['depth', 'heaps', 'packed'];
  class SnowHistory {
    constructor(snow) {
      this.snow = snow;
      this.revisions = new Map();
      this.lights = new Map();
      this.limit = snow.w * snow.h > 1100000 ? 2 : 3;
    }
    remember(key) {
      const { revisions, snow } = this;
      const known = revisions.get(key);
      if (known) return known;
      const { pen, camera, w, h } = snow;
      // Recycle old buffers to avoid a large allocation on every pointerdown.
      let frame;
      if (revisions.size >= this.limit) {
        const oldest = revisions.keys().next().value;
        frame = revisions.get(oldest);
        revisions.delete(oldest);
        frame.color.set(camera.color);
        frame.z.set(camera.z);
        for (const k of keys) frame[k].set(pen.powder[k]);
      } else {
        frame = { color: camera.color.slice(), z: camera.z.slice() };
        for (const k of keys) frame[k] = pen.powder[k].slice();
      }
      Object.assign(frame, {
        light: snow.light,
        shadows: snow.shadows,
        shade: snow.data.shade,
        outflow: pen.powder.outflow,
        height: snow.data.height,
      });
      frame.mask = pen.stencil ? pen.getImageData(0, 0, w, h) : null;
      revisions.set(key, frame);
      return frame;
    }
    restore(key) {
      const frame = this.revisions.get(key);
      if (!frame) return false;
      const snow = this.snow,
        { camera, pen } = snow;
      snow.clear();
      snow.setBed(frame.height);
      for (const k of keys) pen.powder[k].set(frame[k]);
      pen.powder.outflow = frame.outflow;
      if (frame.mask) {
        pen.putImageData(frame.mask, 0, 0);
        pen.stencil = true;
      }
      if (frame.light === snow.light && frame.shadows === snow.shadows && frame.shade === snow.data.shade) {
        camera.color.set(frame.color);
        camera.z.set(frame.z);
        camera.paint();
      } else snow.render();
      return true;
    }
    changeLight(next) {
      const { lights, snow } = this,
        camera = snow.camera;
      lights.set(snow.light, { color: camera.color.slice(), back: camera.back });
      snow.light = next;
      const cached = lights.get(next);
      camera.back = cached?.back || null;
      if (cached) {
        camera.color.set(cached.color);
        camera.paint();
        lights.delete(next);
      } else snow.render();
    }
    invalidateLighting() {
      this.lights.clear();
      this.snow.camera.back = null;
    }
  }
  window.SnowHistory = SnowHistory;
})();
