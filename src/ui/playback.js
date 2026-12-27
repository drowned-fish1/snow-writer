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
        m.start = time + 80;
        time = m.start + 75;
      }
    }
    return { list, duration: time + 380 };
  }
  function run(v, t) {
    const snow = v.snow,
      powder = snow.pen.powder;
    let full = false;
    while (v.index < v.list.length) {
      const m = v.list[v.index];
      if (t < m.start) break;
      if (m.action) {
        v.paint(snow.pen, m.action);
        full = true;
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
    powder.dirty = null;
    $('progress').value = Math.min(1, t / v.duration);
  }
  function tick(now) {
    const v = video;
    if (!v || v.paused) return;
    const dt = v.stamp ? Math.min(85, now - v.stamp) : 0;
    v.stamp = now;
    v.elapsed += dt * speed;
    run(v, v.elapsed);
    if (v.elapsed >= v.duration) stop(true);
    else pending = requestAnimationFrame(tick);
  }
  function start(snow, actions, paint, restore) {
    if (video || !actions.length) return;
    const track = compile(actions, paint);
    video = { ...track, snow, paint, restore, index: 0, elapsed: 0, paused: false, stamp: 0 };
    document.body.classList.add('playback');
    $('transport').hidden = false;
    $('progress').value = 0;
    $('pause').classList.remove('paused');
    $('pause').setAttribute('aria-label', '暂停');
    snow.clear();
    snow.render();
    pending = requestAnimationFrame(tick);
  }
  function stop(complete = false) {
    if (!video) return;
    cancelAnimationFrame(pending);
    const v = video;
    video = null;
    $('transport').hidden = true;
    document.body.classList.remove('playback');
    if (!complete) v.restore();
  }
  function pause() {
    if (!video) return;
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
    get playing() {
      return !!video;
    },
  };
})();
