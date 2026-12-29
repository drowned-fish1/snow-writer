// Record the target motion, not a movie of the finished canvas. Each playback
// runs the same coupled fingertip/snow solve as interactive writing.
(() => {
  const $ = (id) => document.getElementById(id);
  let video = null,
    pending = 0,
    speed = 1;
  const last = (a) => a[a.length - 1];
  function compile(actions, paint) {
    const recorder = document.createElement('canvas').getContext('2d');
    const list = [];
    let lifts = [];
    recorder.powder = {
      stroke(ctx, points, width) {
        lifts.push(SnowFinger.project(ctx, points, width));
      },
      erase() {},
      clear() {},
    };
    for (const a of actions) {
      // Settling changes the current snow, so replay it at its place in
      // the sequence instead of trying to trace it on a blank canvas.
      if (a.kind === 'settle') {
        for (const seed of a.seeds) list.push({ action: { kind: 'settle', seeds: [seed] } });
        continue;
      }
      recorder.stencil = false;
      lifts = [];
      paint(recorder, a);
      if (recorder.stencil || !lifts.length) list.push({ action: a });
      else list.push(...lifts);
    }
    let time = 0;
    for (let i = 0; i < list.length; i++) {
      const m = list[i],
        a = m.targets;
      if (a) {
        const prev = list[i - 1]?.targets;
        const from = prev ? last(prev) : a[0];
        const dist = Math.hypot(a[0][0] - from[0], a[0][1] - from[1]) / m.radius;
        m.start = time + (prev ? Math.min(330, 89 + dist * 8) : 132);
        time = m.start + Math.max(55, last(a)[4] - a[0][4]);
        m.cursor = 0;
      } else {
        const layer = m.action.kind === 'settle';
        m.start = time + (layer ? 640 : 80);
        time = m.start + (layer ? 410 : 75);
      }
    }
    return { list, duration: time + 380 };
  }
  function copySurface(snow, target) {
    if (!target) {
      const layer = document.createElement('canvas');
      layer.width = snow.w;
      layer.height = snow.h;
      target = layer.getContext('2d', { alpha: false });
    }
    target.drawImage(snow.canvas, 0, 0);
    return target;
  }
  function run(v, t) {
    const snow = v.snow,
      powder = snow.pen.powder;
    let full = false;
    if (v.fadeUntil && t >= v.fadeUntil) {
      snow.ctx.drawImage(v.after.canvas, 0, 0);
      v.fadeUntil = 0;
    }
    while (v.index < v.list.length) {
      const m = v.list[v.index];
      if (t < m.start) break;
      if (m.action) {
        const settling = m.action.kind === 'settle';
        if (settling) v.before = copySurface(snow, v.before);
        const bounds = v.paint(snow.pen, m.action);
        if (settling) {
          snow.render(bounds);
          v.after = copySurface(snow, v.after);
          v.fadeUntil = m.end;
        } else full = true;
        v.index++;
        continue;
      }
      const pts = m.targets,
        first = m.cursor;
      while (m.cursor < pts.length && pts[m.cursor][4] - pts[0][4] <= t - m.start) m.cursor++;
      const end = m.cursor === pts.length;
      if (m.cursor > first)
        powder.feed({ radius: m.radius, targets: pts.slice(first, m.cursor) }, first === 0, end);
      if (!end) break;
      v.index++;
    }
    if (full) snow.render();
    else if (powder.dirty) snow.render(powder.dirty);
    if (v.fadeUntil) {
      const alpha = Math.min(1, (v.fadeUntil - t) / 410);
      snow.ctx.drawImage(v.after.canvas, 0, 0);
      snow.ctx.save();
      snow.ctx.globalAlpha = alpha;
      snow.ctx.drawImage(v.before.canvas, 0, 0);
      snow.ctx.restore();
    }
    powder.dirty = null;
    $('progress').value = Math.min(1, t / v.duration);
  }
  function tick(now) {
    const v = video;
    if (!v || v.paused) return;
    const dt = v.stamp ? Math.min(85, now - v.stamp) : 0;
    v.stamp = now;
    v.elapsed += dt * (v.capture ? 2 : speed);
    try {
      run(v, v.elapsed);
      if (v.capture) {
        v.capture.draw(now);
        if (v.elapsed >= v.duration) {
          $('recordState').textContent = '正在保存';
          v.capture.finish();
          return;
        }
      } else if (v.elapsed >= v.duration) return stop(true);
    } catch (error) {
      if (!v.capture) throw error;
      return v.failure();
    }
    pending = requestAnimationFrame(tick);
  }
  function recordingControls(record) {
    $('recordState').hidden = !record;
    $('pause').hidden = $('pace').hidden = record;
    const label = record ? '取消录制' : '退出回放';
    $('stop').title = label + ' (Esc)';
    $('stop').setAttribute('aria-label', label);
  }
  function start(snow, actions, paint, restore, options = {}) {
    if (video || !actions.length) return;
    const { record = false, notify = () => {} } = options;
    if (record && !SnowRecorder.supported) return notify('此浏览器不支持录制视频');
    const track = compile(actions, paint);
    const v = { ...track, snow, paint, restore, index: 0, elapsed: 0, paused: false, stamp: 0, record, notify };
    video = v;
    document.body.classList.add('playback');
    $('transport').hidden = false;
    $('progress').value = 0;
    $('pause').classList.remove('paused');
    $('pause').setAttribute('aria-label', '暂停');
    snow.clear();
    snow.render();
    if (record) {
      const done = (format) => {
        if (video !== v) return;
        stop(true);
        notify('已生成 ' + format + ' 视频');
      };
      v.failure = () => {
        if (video !== v) return;
        stop(false);
        notify('录制失败，请重试或更换浏览器', 3000);
      };
      try {
        recordingControls(true);
        $('recordState').textContent = '正在录制';
        v.duration += 2000; // one more second on the final frame at 2×
        v.capture = new SnowRecorder(snow.canvas, done, v.failure);
        v.capture.draw(performance.now());
      } catch {
        return v.failure();
      }
    }
    pending = requestAnimationFrame(tick);
  }
  function stop(complete = false) {
    if (!video) return;
    cancelAnimationFrame(pending);
    const v = video;
    video = null;
    if (v.record) {
      recordingControls(false);
      v.capture?.dispose();
      if (!complete) v.notify('已取消录制');
    }
    $('transport').hidden = true;
    document.body.classList.remove('playback');
    if (!complete) v.restore();
  }
  function pause() {
    if (!video || video.capture) return;
    video.paused = !video.paused;
    $('pause').classList.toggle('paused', video.paused);
    $('pause').setAttribute('aria-label', video.paused ? '继续' : '暂停');
    if (video.paused) cancelAnimationFrame(pending);
    else {
      video.stamp = 0;
      pending = requestAnimationFrame(tick);
    }
  }
  $('pause').onclick = pause;
  $('stop').onclick = () => stop(false);
  $('pace').onclick = () => {
    speed = speed === 1 ? 0.5 : speed === 0.5 ? 2 : 1;
    $('pace').textContent = speed + '×';
  };
  window.snowPlayback = {
    start,
    stop,
    pause,
    get canRecord() {
      return SnowRecorder.supported;
    },
    get recording() {
      return !!video?.capture;
    },
    get playing() {
      return !!video;
    },
  };
})();
