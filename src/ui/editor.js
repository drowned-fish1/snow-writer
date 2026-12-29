(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const all = (selector) => [...document.querySelectorAll(selector)];
  const listen = (id, event, fn) => $(id).addEventListener(event, fn);
  const surface = $('surface'),
    draft = $('draft'),
    cursor = $('cursor');
  const undoStack = [{ kind: 'demo' }],
    redoStack = [];
  const settings = {
    pen: [6, 52, 14, '笔触大小'],
    erase: [20, 150, 66, '橡皮大小'],
    stamp: [44, 236, 118, '图案大小'],
  };
  const rollScene = () => Math.floor(Math.random() * 4294967296);
  const views = { top: [0, 0], low: [41, 0], left: [32, -24], right: [32, 24] };
  let pitch = 0,
    yaw = 0,
    cache;
  let tool = 'pen',
    stamp = 'heart',
    light = 'day',
    weather = 'off',
    cover = 'thin',
    material = 'natural',
    seed = rollScene(),
    shadowSeed = rollScene(),
    selector = null;
  let snow,
    W,
    H,
    w,
    h,
    s,
    ratio,
    stroke = null,
    pointer = null,
    drag = null,
    frame = 0,
    done = 0;
  let snowTimer, fade;
  let noteTimer,
    resizeTimer,
    previewTimer,
    previewBase,
    previewApplied = false,
    editing;
  const previewCtx = draft.getContext('2d');
  const cursorCtx = cursor.getContext('2d');
  const last = (arr) => arr[arr.length - 1];
  const isEmpty = () => undoStack.length === 0 || last(undoStack).kind === 'clear';
  const onlyDemo = () => undoStack.length === 1 && undoStack[0].kind === 'demo';
  // Store the actual pressure history alongside the path. The next replay
  // must be independent of the browser's frame rate or the current tool.
  function coordinates(e) {
    if (!snow.camera.active) return [e.clientX, e.clientY];
    const [x, y] = snow.camera.unproject((e.clientX * W) / w, (e.clientY * H) / h);
    // Pointer capture can keep sending samples beyond the viewport. Bound
    // these continuations before the tilted horizon becomes singular.
    return [Math.max(-80, Math.min(w + 80, (x * w) / W)), Math.max(-80, Math.min(h + 80, (y * h) / H))];
  }
  function sample(a, e) {
    const [x, y] = coordinates(e);
    const time = e.timeStamp;
    const prev = last(a.points);
    const measured =
      e.pressure > 0 && (e.pointerType === 'pen' || (e.pointerType === 'touch' && e.pressure !== 0.5));
    const dx = prev ? x - prev[0] : 0,
      dy = prev ? y - prev[1] : 0;
    const length = Math.hypot(dx, dy);
    if (a.kind === 'erase') {
      if (!prev || length > 0.45) a.points.push([x, y, 1]);
      return;
    }
    if (!prev) {
      a.points.push([x, y, measured ? 0.13 + 1.34 * e.pressure : 0.36, a.lean, time]);
      a.sensor = measured;
      return;
    }
    const elapsed = Math.max(1, time - prev[4]);
    if (length < 0.4 && elapsed < 55 && !(measured && Math.abs(prev[2] - 0.13 - 1.34 * e.pressure) > 0.09))
      return;
    const pixelsPerMs = length / elapsed / Math.max(0.6, Math.min(w / 1050, h / 680));
    const blend = 1 - Math.exp(-elapsed / 29);
    a.speed = a.speed === undefined ? pixelsPerMs : a.speed + blend * (pixelsPerMs - a.speed);
    const ux = length ? dx / length : a.ux || 0,
      uy = length ? dy / length : a.uy || 0;
    const turn = a.ux === undefined ? 0 : 1 - (ux * a.ux + uy * a.uy);
    const lateral = a.ux === undefined ? 0 : ux * a.uy - uy * a.ux;
    a.ux = ux;
    a.uy = uy;
    a.travel += length;
    const pause = Math.min(0.19, Math.max(0, (elapsed - 55) * 0.0012));
    const target = measured
      ? 0.105 + 1.24 * e.pressure
      : 0.39 + 0.679 / (1 + Math.pow(a.speed / 0.43, 1.46)) + Math.min(0.21, turn * 0.41) + pause;
    const gain = measured ? 0.84 : 1 - Math.exp(-length / (a.size * 0.57) - Math.min(120, elapsed) / 65);
    const force = Math.max(0.13, Math.min(1.42, prev[2] + gain * (target - prev[2])));
    const tilt = measured && e.tiltX ? e.tiltX / 80 : a.lean + 0.17 * ux - 0.13 * uy + 0.19 * lateral;
    const roll = prev[3] + (tilt - prev[3]) * (1 - Math.exp(-elapsed / 95));
    a.points.push([x, y, force, roll, time]);
    a.sensor ||= measured;
  }
  let holdTimer;
  function settle(a, step = 0) {
    clearTimeout(holdTimer);
    if (!a || a.kind !== 'pen' || a.sensor || step === 3) return;
    holdTimer = setTimeout(() => {
      if (a !== stroke || a.sensor) return;
      const [x, y, p, roll] = last(a.points);
      a.speed = (a.speed || 0) * 0.15;
      a.points.push([x, y, p + (1.39 - p) * 0.5, roll, performance.now()]);
      if (!frame) frame = requestAnimationFrame(paintStroke);
      settle(a, step + 1);
    }, [99, 143, 222][step]);
  }
  function lift(a) {
    const [x, y, p, roll, t] = last(a.points);
    if (!a.sensor && a.travel < 1) a.points.push([x, y, Math.max(p, 0.78), roll, t + 20]);
    // Release the force, and let inertia determine where the pad disengages.
    a.points.push([x, y, 0, roll, last(a.points)[4] + 18]);
    a.finished = true;
  }
  const isQuiet = () => document.body.classList.contains('quiet');

  function notify(msg, time = 1800) {
    clearTimeout(noteTimer);
    $('status').textContent = msg;
    $('status').classList.add('show');
    noteTimer = setTimeout(() => $('status').classList.remove('show'), time);
  }
  function refresh() {
    $('play').disabled = !!editing || isEmpty();
    $('record').disabled = $('play').disabled;
    $('settle').disabled = isEmpty();
    $('undo').disabled = !!editing || !undoStack.length;
    $('redo').disabled = !!editing || !redoStack.length;
    $('clear').disabled = !!editing || isEmpty();
    $('focus').disabled = !!editing;
    $('place').disabled = !editing?.text?.trim();
  }
  function history(action) {
    cache.lights.clear();
    if (onlyDemo()) undoStack[0].view = { W, H, zoom: 1, board: [W, H] };
    // A shared coordinate system keeps new marks registered with old ones
    // when the screen rotates. Grow the frame only for ink outside it.
    const prior = last(undoStack);
    let [bw, bh] = (!action.replace && prior?.view?.board) || [W, H];
    const zoom = Math.min(W / bw, H / bh);
    if (action.kind !== 'clear') {
      const include = (x, y, pad) => {
        bw = Math.max(bw, Math.min(W, (Math.abs(x - W / 2) + pad) * 2) / zoom);
        bh = Math.max(bh, Math.min(H, (Math.abs(y - H / 2) + pad) * 2) / zoom);
      };
      if (action.kind === 'text') {
        const [x0, y0, x1, y1] = snowTextLayout(W, H, action).bounds;
        include(x0, y0, 0);
        include(x1, y1, 0);
      } else if (action.kind === 'pen') {
        for (const [x, y] of action.points) include(x * ratio, y * ratio, action.size * ratio * 0.5);
      } else if (action.kind === 'stamp')
        include(action.x * ratio, action.y * ratio, action.size * ratio * 0.6);
      action.view = { W, H, zoom, board: [bw, bh] };
    }
    undoStack.push(action);
    redoStack.length = 0;
    refresh();
    scheduleSnow();
  }
  function maskCommand(pen, action, from) {
    if (action.kind === 'settle') return settleSnow(snow, action.seeds);
    if (action.replace) {
      if (pen === snow.pen) snow.clear();
      else pen.clearRect(0, 0, W, H);
    }
    if (action.view && !onlyDemo()) {
      const [bw, bh] = last(undoStack).view.board;
      const k = Math.min(W / bw, H / bh) / action.view.zoom;
      pen.save();
      pen.translate((W - action.view.W * k) / 2, (H - action.view.H * k) / 2);
      pen.scale(k, k);
      drawSnowMark(pen, action.view.W, action.view.H, s / k, action, from);
      pen.restore();
    } else drawSnowMark(pen, W, H, s, action, from);
  }
  function rebuildMask() {
    snow.clear();
    let start = undoStack.length;
    while (start > 0) {
      const a = undoStack[--start];
      if (a.kind === 'clear' || a.replace) break;
    }
    for (let i = start; i < undoStack.length; i++) maskCommand(snow.pen, undoStack[i]);
  }
  function replay() {
    rebuildMask();
    snow.render();
    refresh();
  }
  function playWriting(record = false) {
    if (!snow || stroke || editing || isEmpty() || snowPlayback.playing) return;
    closePanel();
    hideCursor();
    let i = undoStack.length;
    while (i > 0) {
      const a = undoStack[--i];
      if (a.kind === 'clear') {
        i++;
        break;
      }
      if (a.replace) break;
    }
    snowPlayback.start(snow, undoStack.slice(i), maskCommand, replay, { record, notify });
  }
  function redraw() {
    snow = new Snow(surface, s, seed, cover, shadowSeed);
    snow.data.material = material;
    cache = new SnowHistory(snow);
    snow.light = light;
    snow.shadows = $('shadows').checked;
    snow.camera.configure(pitch, yaw);
    draft.style.transform = snow.camera.transform(w, h);
    replay();
  }
  function init() {
    fade?.cancel();
    if (snowPlayback.playing) {
      if (snowPlayback.recording) notify('画面尺寸改变，已取消录制', 2300);
      snowPlayback.stop(true);
    }
    clearTimeout(previewTimer);
    if (stroke) finishStroke();
    hideCursor();
    w = surface.clientWidth;
    h = surface.clientHeight;
    if (!w || !h) return;
    // Simulate at an interactive resolution. Re-shade the same height field
    // at photo resolution only when the user asks for a PNG.
    const small = Math.min(w, h) < 600;
    const edge = Math.max(small ? 1260 : 1440, Math.min(1750, Math.max(w, h) * devicePixelRatio));
    ratio = Math.min(Math.sqrt(1480000 / (w * h)), edge / Math.max(w, h));
    W = Math.round(w * ratio);
    H = Math.round(h * ratio);
    s = Math.max(Math.min(W / 1330, H / 790), Math.min(W / 720, H / 1350));
    for (const layer of [surface, draft]) {
      layer.width = W;
      layer.height = H;
    }
    if (!snow && w < 600) {
      settings.pen[2] = 11;
      settings.erase[2] = 42;
      settings.stamp[2] = 74;
      updateRange();
    }
    redraw();
    if (editing) {
      if (!editing.moved) editing.y = defaultY();
      setBase();
      updatePreview();
    }
    $('loading').hidden = true;
    document.querySelector('main').inert = false;
  }
  function undo() {
    if (stroke || editing || !undoStack.length) return;
    closePanel();
    if (last(undoStack).kind === 'settle') stopAccumulation();
    cache.remember(last(undoStack));
    redoStack.push(undoStack.pop());
    cache.lights.clear();
    if (!cache.restore(last(undoStack))) replay();
    else refresh();
  }
  function redo() {
    if (stroke || editing || !redoStack.length) return;
    closePanel();
    cache.remember(last(undoStack));
    undoStack.push(redoStack.pop());
    cache.lights.clear();
    if (!cache.restore(last(undoStack))) replay();
    else refresh();
    scheduleSnow();
  }

  function closePanel() {
    if (selector) $(selector).hidden = true;
    if (editing) endEdit(false);
    selector = null;
    $('environment').setAttribute('aria-expanded', 'false');
    $('camera').setAttribute('aria-expanded', 'false');
  }
  function panel(id) {
    const current = selector;
    closePanel();
    if (id !== current) {
      selector = id;
      $(id).hidden = false;
      $('environment').setAttribute('aria-expanded', String(id === 'scene'));
      $('camera').setAttribute('aria-expanded', String(id === 'angles'));
    }
  }
  function rangeFill(input) {
    const n = ((input.value - input.min) / (input.max - input.min)) * 100;
    input.style.setProperty('--fill', n + '%');
  }
  function updateRange() {
    const [min, max, value, label] = settings[tool];
    Object.assign($('width'), { min, max, value });
    $('width-label').textContent = label;
    $('value').textContent = value + ' px';
    rangeFill($('width'));
  }
  function selectTool(name) {
    if (stroke) return;
    if (name === 'text') {
      beginEdit();
      return;
    }
    if (name === 'stamp') panel('stamps');
    else closePanel();
    tool = name;
    for (const b of all('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === name));
    updateRange();
  }
  function press(selector, button) {
    for (const b of all(selector)) b.setAttribute('aria-pressed', String(b === button));
  }
  function hideCursor() {
    cursor.style.display = 'none';
  }
  function cursorAt(e) {
    if (editing || e.pointerType === 'touch' || !snow) {
      hideCursor();
      return;
    }
    const size = settings[tool][2],
      side = Math.ceil(size * 1.45 + 12);
    if (cursor.width !== side * 2) {
      cursor.width = cursor.height = side * 2;
      cursor.style.width = cursor.style.height = side + 'px';
    }
    let orbit = '';
    if (snow.camera.active) {
      const [x, y] = coordinates(e);
      if (x < 0 || x >= w || y < 0 || y >= h) {
        hideCursor();
        return;
      }
      // Transform the brush outline by the local Jacobian at the contact point.
      const a = (x * W) / w,
        b = (y * H) / h,
        c = snow.camera;
      const p = c.project(a, b),
        q = c.project(a + 1, b),
        r = c.project(a, b + 1);
      orbit = ' matrix(' + [q.x - p.x, q.y - p.y, r.x - p.x, r.y - p.y, 0, 0].join(',') + ')';
    }
    cursor.style.display = 'block';
    cursor.style.transform =
      'translate3d(' + (e.clientX - side / 2) + 'px,' + (e.clientY - side / 2) + 'px,0)' + orbit;
    const ctx = cursorCtx;
    ctx.clearRect(0, 0, side * 2, side * 2);
    if (tool === 'stamp') {
      drawSnowMark(ctx, side * 2, side * 2, 1, {
        kind: 'stamp',
        w: side,
        h: side,
        x: side / 2,
        y: side / 2,
        size,
        angle: 0,
        name: stamp,
      });
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = '#274c728f';
      ctx.fillRect(0, 0, side * 2, side * 2);
      ctx.globalCompositeOperation = 'source-over';
    } else {
      ctx.beginPath();
      const contact = stroke?.kind === 'pen' ? snow.pen.powder.hand?.contactScale : undefined;
      const scale = Math.max(0.24, contact ?? 1);
      ctx.arc(side, side, size * scale, 0, Math.PI * 2);
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#fff9';
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#26476fd6';
      ctx.stroke();
      ctx.fillStyle = tool === 'erase' ? '#fff7' : '#3b649626';
      ctx.fill();
    }
  }

  function paintStroke() {
    frame = 0;
    const a = stroke;
    if (!a || done === a.points.length) return;
    let x0 = w,
      y0 = h,
      x1 = 0,
      y1 = 0;
    for (let i = Math.max(0, done - 1); i < a.points.length; i++) {
      const [x, y] = a.points[i];
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    maskCommand(snow.pen, a, done);
    done = a.points.length;
    const pad = a.size * 0.8 + 1;
    const bed = snow.pen.powder;
    snow.render(bed.dirty || [x0 - pad, y0 - pad, x1 + pad, y1 + pad].map((v) => v * ratio));
    if (pointer && a.kind === 'pen' && !a.finished) cursorAt(pointer);
  }
  function finishStroke() {
    if (!stroke) return;
    clearTimeout(holdTimer);
    cancelAnimationFrame(frame);
    if (stroke.kind === 'pen') lift(stroke);
    paintStroke();
    history(stroke);
    stroke = null;
    pointer = null;
  }
  function pointerDown(e) {
    if (!snow || !e.isPrimary || e.button !== 0 || stroke || drag) return;
    if (editing) {
      $('message').blur();
      if (!editing.text) return;
      const [x, y] = coordinates(e);
      drag = { x, y, ox: editing.x, oy: editing.y };
      surface.setPointerCapture(e.pointerId);
      return;
    }
    if (selector && selector !== 'stamps') {
      closePanel();
      return;
    }
    closePanel();
    if (tool === 'erase' && isEmpty()) return;
    const [mx, my] = coordinates(e);
    if (mx < 0 || my < 0 || mx >= w || my >= h) {
      notify('这里超出了书写区，可切换俯视继续写', 1500);
      return;
    }
    cache.remember(last(undoStack));
    const size = settings[tool][2];
    if (tool === 'stamp') {
      const action = {
        kind: 'stamp',
        name: stamp,
        w,
        h,
        x: mx,
        y: my,
        size,
        angle: (Math.random() - 0.5) * 15,
      };
      history(action);
      maskCommand(snow.pen, action);
      const { x, y } = action,
        k = size * 0.85;
      snow.render([x - k, y - k, x + k, y + k].map((z) => z * ratio));
      return;
    }
    surface.setPointerCapture(e.pointerId);
    pointer = e;
    stroke = {
      kind: tool,
      size,
      w,
      h,
      points: [],
      travel: 0,
      lean: 0.19,
    };
    sample(stroke, e);
    settle(stroke);
    done = 0;
    paintStroke();
  }
  function pointerMove(e) {
    if (!e.isPrimary) return;
    if (stroke?.kind === 'pen') pointer = e;
    else cursorAt(e);
    if (drag) {
      const [mx, my] = coordinates(e);
      if (drag.x === mx && drag.y === my && !drag.shifted) return;
      drag.shifted = true;
      editing.moved = true;
      editing.x = Math.min(0.95, Math.max(0.05, drag.ox + (mx - drag.x) / w));
      editing.y = Math.min(0.95, Math.max(0.05, drag.oy + (my - drag.y) / h));
      updatePreview(true);
      return;
    }
    if (!stroke) return;
    const batch = e.getCoalescedEvents?.() || [];
    for (const event of batch.length ? batch : [e]) {
      sample(stroke, event);
    }
    settle(stroke);
    if (!frame) frame = requestAnimationFrame(paintStroke);
  }
  function pointerEnd(e) {
    if (!e.isPrimary) return;
    if (drag) {
      const { shifted } = drag;
      drag = null;
      if (shifted) updatePreview();
      return;
    }
    if (stroke && e.type === 'pointerup') {
      const p = last(stroke.points);
      const [x, y] = coordinates(e);
      if (Math.hypot(x - p[0], y - p[1]) > 1) sample(stroke, e);
    }
    finishStroke();
    if (e.type === 'pointerup') cursorAt(e);
  }

  function setBase() {
    previewApplied = false;
    cache.remember(last(undoStack));
    if (editing.replace) {
      snow.clear();
      snow.render();
    }
    previewBase = editing.replace ? Symbol('fresh sheet') : last(undoStack);
    cache.remember(previewBase);
  }
  function defaultY() {
    if (editing?.illustrate) return 0.5;
    return h < 490 ? 0.275 : h < 650 ? 0.34 : 0.43;
  }
  function positionForm() {
    const vp = window.visualViewport;
    const visible = vp ? Math.floor(vp.height) : window.innerHeight;
    const inset = vp ? Math.max(0, window.innerHeight - visible - vp.offsetTop) : 0;
    document.body.classList.toggle('composing', !!editing);
    document.body.classList.toggle('short-edit', !!editing && visible < 490);
    document.body.style.setProperty('--keyboard', inset + 'px');
  }
  const themes = all('[data-theme]');
  function chooseTheme(button) {
    if (!button) {
      const alternatives = themes.filter((b) => b.dataset.theme !== editing.theme);
      button = alternatives[Math.floor(Math.random() * alternatives.length)];
    }
    editing.theme = button.dataset.theme;
    press('[data-theme]', button);
  }
  function beginEdit() {
    if (editing) return;
    panel('compose');
    hideCursor();
    $('dock').hidden = true;
    surface.classList.add('drag');
    editing = {
      kind: 'text',
      style: 'free',
      text: '',
      size: h < 490 ? 69 : 85,
      tilt: -2,
      x: 0.5,
      y: defaultY(),
      seed: Date.now() >>> 0,
      replace: undoStack[0]?.kind === 'demo' && undoStack.every((a) => a.kind === 'demo' || a.kind === 'settle'),
    };
    $('message').value = '';
    $('illustrate').setAttribute('aria-pressed', 'false');
    $('themes').hidden = true;
    $('message').placeholder = '写一句想说的话，拖动雪面调整位置…';
    $('rescribe').disabled = true;
    $('tilt').value = editing.tilt;
    $('size').value = editing.size;
    rangeFill($('tilt'));
    rangeFill($('size'));
    press('[data-style]', document.querySelector('[data-style="free"]'));
    refresh();
    positionForm();
    $('message').focus();
    setBase();
  }
  function restoreBase() {
    if (previewApplied) {
      cache.restore(previewBase);
      previewApplied = false;
    }
  }
  function renderPreview() {
    clearTimeout(previewTimer);
    if (!editing || !editing.text || previewApplied) return;
    maskCommand(snow.pen, editing);
    snow.render(snowTextLayout(W, H, editing).bounds);
    previewCtx.clearRect(0, 0, W, H);
    previewApplied = true;
  }
  function updatePreview(moving = false) {
    clearTimeout(previewTimer);
    restoreBase();
    previewCtx.clearRect(0, 0, W, H);
    if (!editing?.text) return;
    maskCommand(previewCtx, editing);
    previewCtx.globalCompositeOperation = 'source-in';
    previewCtx.fillStyle = '#365579';
    previewCtx.fillRect(0, 0, W, H);
    previewCtx.globalCompositeOperation = 'source-over';
    if (!moving) previewTimer = setTimeout(renderPreview, 215);
  }
  function textChange() {
    const text = $('message')
      .value.trim()
      .replace(/\n{3,}/g, '\n\n');
    editing.text = text;
    $('rescribe').disabled = !text || editing.style !== 'free';
    editing.size = Number($('size').value);
    editing.tilt = Number($('tilt').value);
    refresh();
    updatePreview();
  }
  function endEdit(accept) {
    if (!editing) return;
    clearTimeout(previewTimer);
    drag = null;
    if (accept) {
      renderPreview();
      history(editing);
    } else {
      restoreBase();
      if (editing.replace && !cache.restore(last(undoStack))) replay();
    }
    previewCtx.clearRect(0, 0, W, H);
    if (editing.replace) cache.revisions.delete(previewBase);
    editing = null;
    previewBase = null;
    surface.classList.remove('drag');
    $('dock').hidden = false;
    $('compose').hidden = true;
    selector = null;
    refresh();
    positionForm();
  }
  function focusView() {
    if (editing) return;
    closePanel();
    document.body.classList.toggle('quiet');
    $('focus').title = (isQuiet() ? '显示工具' : '隐藏工具') + ' (F)';
    $('focus').setAttribute('aria-label', isQuiet() ? '显示工具' : '隐藏工具');
    if (isQuiet()) notify('按 Esc 或点右下角恢复工具', 1400);
  }

  async function save() {
    if (!snow || $('save').disabled) return;
    if (editing) renderPreview();
    else closePanel();
    if (stroke) finishStroke();
    $('save').disabled = true;
    try {
      notify('正在生成高清图片…', 6500);
      const addFlakes = snowWeather.exposure();
      const photo = await exportSnowPhoto(snow);
      addFlakes(photo);
      const blob = await new Promise((resolve) => photo.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('PNG encoding failed');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = '雪地写字-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.png';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 45000);
      notify('已生成图片  ·  ' + photo.width + ' × ' + photo.height);
    } catch (error) {
      console.error(error);
      notify('保存失败，请重试');
    } finally {
      $('save').disabled = false;
    }
  }
  for (const b of all('[data-tool]')) b.onclick = () => selectTool(b.dataset.tool);
  for (const b of all('[data-stamp]'))
    b.onclick = () => {
      stamp = b.dataset.stamp;
      press('[data-stamp]', b);
      closePanel();
      notify('点击雪面留下' + b.textContent.trim(), 1100);
    };
  press('[data-stamp]', document.querySelector('[data-stamp="heart"]'));
  for (const b of all('[data-style]'))
    b.onclick = () => {
      editing.style = b.dataset.style;
      press('[data-style]', b);
      textChange();
    };
  for (const b of all('[data-light]'))
    b.onclick = () => {
      if (light === b.dataset.light) return;
      light = b.dataset.light;
      snowWeather.set(weather, light);
      press('[data-light]', b);
      cache.changeLight(light);
    };
  for (const b of all('.close')) b.onclick = closePanel;
  for (const input of all('input[type=range]')) input.addEventListener('input', () => rangeFill(input));
  listen('message', 'input', textChange);
  for (const button of themes) {
    button.onclick = () => {
      chooseTheme(button);
      updatePreview();
    };
  }
  listen('shuffleTheme', 'click', () => {
    chooseTheme();
    updatePreview();
  });
  listen('illustrate', 'click', () => {
    if (!editing) return;
    editing.illustrate = !editing.illustrate;
    $('themes').hidden = !editing.illustrate;
    if (editing.illustrate && !editing.theme) chooseTheme();
    $('illustrate').setAttribute('aria-pressed', String(editing.illustrate));
    $('message').placeholder = editing.illustrate
      ? '第一行写名字，第二行写祝福…'
      : '写一句想说的话，拖动雪面调整位置…';
    if (!editing.moved) editing.y = defaultY();
    if (!editing.text) $('message').focus();
    updatePreview();
  });
  listen('rescribe', 'click', () => {
    editing.seed = (editing.seed + 0x9e3779b9) >>> 0;
    updatePreview();
  });
  listen('size', 'input', textChange);
  listen('tilt', 'input', textChange);
  listen('compose', 'submit', (e) => {
    e.preventDefault();
    if (editing?.text) {
      endEdit(true);
      selectTool('pen');
    }
  });
  listen('focus', 'click', focusView);
  listen('environment', 'click', () => panel('scene'));
  // Falling flakes and accumulation are independent. Changes made while the
  // user is away from the canvas never destroy an undo or redo boundary.
  function scheduleSnow() {
    clearTimeout(snowTimer);
    if (!$('autoSnow').checked || document.hidden || isEmpty()) return;
    snowTimer = setTimeout(() => {
      if (stroke || editing || document.hidden || snowPlayback.playing || $('save').disabled ||
          redoStack.length || selector === 'angles') return scheduleSnow();
      addSnow(true);
    }, weather === 'heavy' ? 5500 : 12000);
  }
  function stopAccumulation() {
    $('autoSnow').checked = false;
    clearTimeout(snowTimer);
  }
  function changeWeather(next) {
    weather = next;
    snowWeather.set(weather, light);
    press('[data-weather]', document.querySelector('[data-weather="' + weather + '"]'));
    if (weather === 'off') stopAccumulation();
    else scheduleSnow();
  }
  function addSnow(automatic) {
    if (!snow || isEmpty() || stroke || editing || snowPlayback.playing) return;
    const prev = last(undoStack);
    const merge = automatic && prev.automatic;
    const seed = rollScene();
    const action = { kind: 'settle', seeds: merge ? prev.seeds.concat(seed) : [seed], automatic };
    if (!merge) cache.remember(prev);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // Crossfade only the presentation. Writing, exports and history use the
      // newly settled physical bed from the first frame.
      const before = document.createElement('canvas');
      before.width = W;
      before.height = H;
      before.setAttribute('aria-hidden', 'true');
      before.getContext('2d').drawImage(surface, 0, 0);
      surface.after(before);
      const animation = fade = before.animate([{ opacity: 1 }, { opacity: 0 }], automatic ? 2150 : 690);
      animation.onfinish = animation.oncancel = () => {
        before.remove();
        if (fade === animation) fade = null;
      };
    }
    const bounds = settleSnow(snow, [seed]);
    if (merge) {
      // Consecutive idle deposits are a single, reversible change.
      cache.lights.clear();
      action.view = prev.view;
      undoStack[undoStack.length - 1] = action;
      scheduleSnow();
    } else history(action);
    snow.render(bounds);
    if (automatic && action.seeds.length >= 12) {
      stopAccumulation();
      notify('积雪已暂停，可撤销恢复笔迹');
    }
  }
  document.addEventListener('pointerdown', () => fade?.cancel(), true);
  document.addEventListener('keydown', () => fade?.cancel(), true);
  document.addEventListener('visibilitychange', scheduleSnow);
  for (const b of all('[data-weather]')) b.onclick = () => changeWeather(b.dataset.weather);
  listen('settle', 'click', () => addSnow(false));
  listen('autoSnow', 'change', () => {
    if ($('autoSnow').checked && weather === 'off') changeWeather('light');
    scheduleSnow();
    if ($('autoSnow').checked) notify('停笔后新雪会逐层覆盖，撤销可恢复', 2300);
  });
  listen('camera', 'click', () => panel('angles'));
  function setView(p, y) {
    pitch = p;
    yaw = y;
    $('pitch').value = p;
    $('yaw').value = y;
    $('pitchValue').textContent = p + '°';
    $('yawValue').textContent = y + '°';
    rangeFill($('pitch'));
    rangeFill($('yaw'));
    for (const button of all('[data-angle]')) {
      const [a, b] = views[button.dataset.angle];
      button.setAttribute('aria-pressed', String(p === a && y === b));
    }
    snow.camera.set(p, y);
    draft.style.transform = snow.camera.transform(w, h);
    hideCursor();
  }
  for (const b of all('[data-angle]')) b.onclick = () => setView(...views[b.dataset.angle]);
  for (const id of ['pitch', 'yaw']) listen(id, 'input', () => setView(+$('pitch').value, +$('yaw').value));
  listen('resetView', 'click', () => setView(0, 0));
  listen('shadows', 'change', () => {
    cache.invalidateLighting();
    snow.shadows = $('shadows').checked;
    snow.render();
  });
  listen('relight', 'click', () => {
    cache.invalidateLighting();
    shadowSeed = rollScene();
    snow.shadows = $('shadows').checked = true;
    snow.setShadows(shadowSeed);
    snow.render();
  });
  const materialHints = {
    natural: $('materialHint').textContent,
    powder: '轻划也能陷进去，沟边的松雪会滑落',
    wet: '拖动稍有阻力，转弯抬手容易粘成团',
    frozen: '快划留浅痕，慢写或重压划破硬壳',
  };
  for (const b of all('[data-material]'))
    b.onclick = () => {
      if (material === b.dataset.material || stroke || editing || snowPlayback.playing) return;
      material = b.dataset.material;
      press('[data-material]', b);
      $('materialHint').textContent = materialHints[material];
      // Retain the same terrain, shadows and gesture history. Re-solve each
      // contact against the selected material, including any buried strokes.
      snow.data.material = material;
      cache = new SnowHistory(snow);
      snow.camera.back = null;
      replay();
      scheduleSnow();
    };
  for (const b of all('[data-cover]'))
    b.onclick = () => {
      if (cover === b.dataset.cover) return;
      cover = b.dataset.cover;
      press('[data-cover]', b);
      redraw();
    };
  listen('shuffle', 'click', () => {
    seed = rollScene();
    redraw();
  });
  listen('width', 'input', () => {
    settings[tool][2] = +$('width').value;
    $('value').textContent = $('width').value + ' px';
  });
  listen('undo', 'click', undo);
  listen('play', 'click', () => playWriting());
  $('record').hidden = !snowPlayback.canRecord;
  listen('record', 'click', () => playWriting(true));
  listen('redo', 'click', redo);
  listen('save', 'click', save);
  listen('clear', 'click', () => {
    if (stroke || editing || isEmpty()) return;
    closePanel();
    cache.remember(last(undoStack));
    history({ kind: 'clear' });
    replay();
    if (tool === 'erase') selectTool('pen');
    notify('已清空，可以撤销', 1300);
  });
  listen('surface', 'pointerdown', pointerDown);
  listen('surface', 'pointermove', pointerMove);
  listen('surface', 'pointerleave', hideCursor);
  for (const e of ['pointerup', 'pointercancel', 'lostpointercapture']) listen('surface', e, pointerEnd);
  listen('surface', 'contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (!snow || e.isComposing || e.repeat || e.altKey) return;
    const key = e.key.toLowerCase(),
      mod = e.ctrlKey || e.metaKey;
    if (snowPlayback.playing) {
      if (key === 'escape' || key === 'r') snowPlayback.stop();
      else if (key === ' ') {
        e.preventDefault();
        snowPlayback.pause();
      } else if (mod && key === 's') {
        e.preventDefault();
        snowPlayback.stop();
        save();
      }
      return;
    }
    if (key === 'escape') {
      if (isQuiet()) focusView();
      else closePanel();
    } else if (mod && key === 's') {
      e.preventDefault();
      save();
    } else if (editing) {
      if (mod && key === 'enter') {
        e.preventDefault();
        $('place').click();
      }
    } else if (mod && key === 'z') {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
    } else if (mod && key === 'y') {
      e.preventDefault();
      redo();
    } else if (!mod && key === 'r') playWriting();
    else if (!mod && key === 'f') focusView();
    else if (!mod && key === 'v' && !isQuiet()) panel('angles');
    else if (!mod && !isQuiet()) {
      const name = { b: 'pen', t: 'text', p: 'stamp', e: 'erase' }[key];
      if (name) {
        e.preventDefault();
        selectTool(name);
      }
    }
  });
  window.visualViewport?.addEventListener('resize', positionForm);
  window.addEventListener('resize', () => {
    hideCursor();
    positionForm();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (w !== surface.clientWidth || h !== surface.clientHeight) init();
    }, 180);
  });
  document.querySelector('main').inert = true;
  updateRange();
  refresh();
  requestAnimationFrame(() => requestAnimationFrame(init));
})();
