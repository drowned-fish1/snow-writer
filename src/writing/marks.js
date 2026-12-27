(() => {
  const TAU = Math.PI * 2;
  const r = (deg) => (deg * Math.PI) / 180;
  function path(ctx, d, width) {
    if (width) {
      const m = ctx.getTransform();
      SnowFinger.script(ctx, d, width, Math.round(1765 + m.b * 137), true);
      return;
    }
    ctx.stencil = true;
    ctx.fill(new Path2D(d));
  }

  // An impression left by one paw. Individual toes have distinct angles.
  function paw(ctx) {
    ctx.save();
    ctx.translate(-50, -50);
    path(
      ctx,
      'M15 74 C14 65 24 61 31 53 C36 47 37 38 50 38 C61 37 64 47 69 53 C76 61 87 65 86 76 C85 87 77 92 66 89 C57 86 46 84 35 89 C24 94 15 87 15 74',
    );
    for (const [x, y, a, rx, ry] of [
      [12, 42, -24, 9, 14],
      [35, 22, -11, 10, 15],
      [62, 19, 11, 10, 16],
      [86, 37, 25, 9, 14],
    ]) {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, r(a), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
  function stamp(ctx, name, x, y, size, angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(r(angle));
    ctx.scale(size / 100, size / 100);
    if (name === 'paw') paw(ctx);
    else {
      ctx.translate(-50, -50);
      const shape = snowDoodle(name);
      if (shape)
        SnowFinger.script(ctx, shape, name === 'swirl' ? 5 : 6.8, 1257 + Math.round(angle * 100), true);
      if (name === 'heart') SnowFinger.script(ctx, snowGlyph('♡'), 10, 1729 + Math.round(angle * 100));
      if (name === 'smile') {
        path(
          ctx,
          'M48 7 C102 3 110 85 56 92 C-7 100 -10 9 51 7 M34 33 L33 43 M64 31 L63 41 M27 59 Q50 86 74 57',
          7,
        );
      }
      if (name === 'star')
        path(
          ctx,
          'M50 5 Q57 18 64 34 Q81 35 95 37 Q81 52 72 58 L77 88 Q64 83 50 74 L23 89 L28 59 L5 37 L37 33 Q43 16 50 5',
          8,
        );
      if (name === 'moon')
        path(
          ctx,
          'M65 9 C32 41 62 75 93 64 C68 116 0 88 10 42 C14 21 39 3 65 9 M81 21 L81 43 M70 32 L92 32',
          8,
        );
      if (name === 'sun')
        path(
          ctx,
          'M50 22 C84 20 89 76 50 77 C12 78 14 22 50 22 M50 1 L50 10 M50 89 L50 99 M1 50 L10 50 M90 50 L99 50 M14 14 L21 21 M79 78 L86 85 M14 85 L21 78 M79 21 L86 14',
          7,
        );
    }
    ctx.restore();
  }

  // Handwriting follows the original single strokes or traced font skeletons.
  function glyph(ctx, char, style, width, seed) {
    ctx.save();
    const d = snowGlyph(char);
    const paths = (style === 'free' || char === '♡') && (d || traceSnowGlyph(char));
    if (paths) {
      const diameter = d ? width : width * (paths.length > 10 ? 0.77 : 0.88);
      SnowFinger.script(ctx, paths, diameter, seed, !d);
    } else {
      ctx.stencil = true;
      const font =
        style === 'ink'
          ? '"STXingkai","华文行楷","STKaiti","KaiTi","Kaiti SC",cursive'
          : style === 'print'
            ? '"Microsoft YaHei","PingFang SC",sans-serif'
            : '"KaiTi","STKaiti","Kaiti SC","FangSong","Microsoft YaHei",sans-serif';
      ctx.font = '94px ' + font;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'center';
      const met = ctx.measureText(char);
      const base = 50 + (met.actualBoundingBoxAscent - met.actualBoundingBoxDescent) / 2;
      ctx.fillText(char, 50, base, 96);
      ctx.lineWidth = style === 'print' ? 0.4 : style === 'ink' ? 0.95 : Math.max(0.65, width * 0.3);
      ctx.strokeText(char, 50, base, 96);
    }
    ctx.restore();
  }
  function letter(ctx, x, y, angle, scaleX, scaleY, shear, char, style, width, seed) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(r(angle));
    ctx.transform(scaleX, 0, shear, scaleY, 0, 0);
    ctx.translate(-50, -50);
    glyph(ctx, char, style, width, seed);
    ctx.restore();
  }
  function greeting(ctx, w, h) {
    const mobile = w / h < 0.88;
    ctx.save();
    ctx.translate(w * 0.497, h * (mobile ? 0.46 : 0.463));
    const scale = mobile ? Math.min(w / 375, h / 493) : Math.min(w / 497, h / 355);
    ctx.scale(scale, scale);
    ctx.rotate(r(-3));
    if (mobile) ctx.translate(2, -19);
    const x = -104;
    letter(ctx, x, 4, -3, 1.056, 0.99, -0.06, '想', 'free', 6.65, 529);
    letter(ctx, x + 111, -4, 3, 1.05, 1.065, -0.087, '你', 'free', 6.7, 831);
    letter(ctx, x + 210, 2, 5, 0.96, 0.975, -0.06, '了', 'free', 6.8, 912);
    stamp(ctx, 'heart', mobile ? 95 : 139, mobile ? 86 : 72, 59, 16);
    ctx.restore();
  }

  function textLines(text, columns) {
    return text
      .replace(/[\uFE0F\uFE0E]/gu, '')
      .replace(/[♥❤💕💗💖💙🤍]/gu, '♡')
      .split('\n')
      .flatMap((line) => {
        const chars = Array.from(line);
        const num = Math.max(1, Math.ceil(chars.length / columns)),
          step = Math.ceil(chars.length / num);
        return Array.from({ length: num }, (_, i) =>
          Array.from(
            chars
              .slice(i * step, (i + 1) * step)
              .join('')
              .trim(),
          ),
        );
      });
  }
  function textSize(w, h, lines, scale) {
    const rowLength = Math.max(1, ...lines.map((x) => x.reduce((a, c) => a + advance(c), 0))) / 100;
    return (
      (Math.min(
        (w * 0.82) / (rowLength + 0.15),
        (h * 0.57) / (lines.length * 1.18),
        Math.min(w * 0.35, h * 0.34),
      ) *
        scale) /
      100
    );
  }
  function advance(c) {
    return /[a-zA-Z0-9]/.test(c) ? (snowGlyph(c) ? 84 : 72) : c === ' ' ? 51 : 104;
  }
  // Red stores the amount by which to narrow and lower the snow banks.
  // Tiny strokes need proportionately small clumps to stay readable.
  function contact(ctx, scale) {
    const value = Math.round(255 * Math.max(0, Math.min(0.76, 1 - scale)));
    ctx.strokeStyle = ctx.fillStyle = 'rgb(' + value + ',0,0)';
  }
  function layout(w, h, action) {
    const { text, size, tilt, x, y } = action;
    const useNarrow = w / h < 0.8 && !text.includes('\n') && Array.from(text).length > 12;
    const lines = textLines(text, useNarrow ? 6 : 8);
    if (action.illustrate) {
      const scale = (Math.min(w / 720, h / 480) * size) / 85;
      const cos = Math.abs(Math.cos(r(tilt + 2))),
        sin = Math.abs(Math.sin(r(tilt + 2)));
      const dx = (cos * 372 + sin * 204) * scale,
        dy = (sin * 372 + cos * 204) * scale;
      return { lines, px: scale, bounds: [w * x - dx, h * y - dy, w * x + dx, h * y + dy] };
    }
    const px = textSize(w, h, lines, size) / 100;
    const halfWidth =
      ((Math.max(...lines.map((row) => row.reduce((n, c) => n + advance(c), 0))) + 54) * px) / 2;
    const halfHeight = ((lines.length * 118 + 32) * px) / 2;
    const co = Math.abs(Math.cos(r(tilt))),
      si = Math.abs(Math.sin(r(tilt)));
    const rx = halfWidth * co + halfHeight * si,
      ry = halfWidth * si + halfHeight * co;
    return { lines, px, bounds: [w * x - rx, h * y - ry, w * x + rx, h * y + ry] };
  }
  // Freehand illustration around the user's own one- or two-line message.
  // All of these paths go through the same contact solver as a live gesture.
  function illustrated(ctx, w, h, action, unit, lines, scale) {
    const { x, y, style, seed, tilt } = action,
      rand = snowRandom(seed);
    const jitter = () => rand() - 0.5;
    ctx.save();
    ctx.translate(w * x, h * y);
    ctx.rotate(r(tilt + 2));
    ctx.scale(scale, scale);
    ctx.translate(-360, -240);
    const n = lines.length;
    for (let row = 0; row < n; row++) {
      const top = n === 2 && row === 0;
      const chars = lines[row];
      const slots = chars.map((ch) => advance(ch) / 104);
      const len = slots.reduce((a, b) => a + b, 0);
      const spacing = Math.min(top ? 86 : 77, (top ? 285 : 316) / len, 195 / n);
      const xc = top ? 308 : 335;
      let left = -len * spacing * 0.5;
      const yc = n === 1 ? 233 : n === 2 ? (top ? 180 : 283) : 230 + ((row - (n - 1) * 0.5) * 195) / n;
      for (let j = 0; j < chars.length; j++) {
        const ch = chars[j],
          dx = left + slots[j] * spacing * 0.5;
        left += slots[j] * spacing;
        if (!ch.trim()) continue;
        const size = spacing / 100;
        const pitch = top ? -0.224 : -0.14;
        // Keep the upper row light enough for complex names. The last
        // stroke of the lower row usually sweeps up as the wrist turns.
        const strokeCount = snowGlyph(ch)?.split('M').length - 1 || 0;
        const width = top ? 3.66 : strokeCount > 11 ? 4.68 : 6.18;
        const aspect = ch === '魏' ? 1.094 : ch === '重' ? 0.824 : top ? 0.995 : 1.029;
        const lean = style === 'print' ? 0 : 1;
        contact(ctx, (size * scale) / (1.84 * unit));
        letter(
          ctx,
          xc + dx + jitter() * 5,
          yc + dx * pitch + dx * dx * 0.00019 + jitter() * 6,
          (-8 + dx * 0.041 + jitter() * 4) * lean,
          size * (aspect + (top ? 0 : jitter() * 0.076)),
          size * (top ? 1.035 : 0.929) * (1 + jitter() * 0.084),
          -0.049 * lean,
          ch,
          style,
          width + jitter() * 0.42,
          (rand() * 4294967296) >>> 0,
        );
      }
    }
    const ornaments = [
      ['kisses', 109, 122, 89, 34, 4.74],
      ['babyghost', 12, 237, 133, 93, 3.2],
      ['impcat', 473, 106, 198, 159, 4.02],
      ['sunnysmile', 160, 300, 94, 126, 3.4],
      ['curlarrow', 363, 337, 233, 70, 3.36],
    ];
    for (const [motif, x0, y0, rw, rh, line] of ornaments) {
      ctx.save();
      ctx.translate(x0 + jitter() * 4, y0 + jitter() * 4);
      ctx.scale(rw / 100, rh / 100);
      SnowFinger.script(
        ctx,
        snowDoodle(motif),
        (line * 100) / Math.sqrt(rw * rh),
        (rand() * 4294967296) >>> 0,
        true,
      );
      const accents = snowDoodle(motif + 'Eyes');
      if (accents) SnowFinger.script(ctx, accents, (6.9 * 100) / Math.sqrt(rw * rh), seed ^ 8071, true);
      ctx.restore();
    }
    ctx.restore();
  }
  function message(ctx, w, h, action, unit) {
    const { style, tilt, x, y, seed } = action;
    const random = snowRandom(seed);
    const { lines, px } = layout(w, h, action);
    if (action.illustrate) return illustrated(ctx, w, h, action, unit, lines, px);
    const jitter = style === 'print' ? 0 : style === 'ink' ? 0.4 : 1;
    ctx.save();
    contact(ctx, px / (1.84 * unit));
    ctx.translate(w * x, h * y);
    ctx.rotate(r(tilt));
    ctx.scale(px, px);
    for (let i = 0; i < lines.length; i++) {
      const row = lines[i];
      let a = -row.reduce((n, char) => n + advance(char), 0) / 2;
      for (const char of row) {
        const c = advance(char);
        if (char.trim()) {
          letter(
            ctx,
            a + c * 0.5 + (random() - 0.5) * 7 * jitter,
            (i - (lines.length - 1) * 0.5) * 118 + (random() - 0.5) * 18 * jitter,
            (random() - 0.5) * 15 * jitter,
            1 + (random() - 0.5) * 0.155 * jitter,
            1 + (random() - 0.5) * 0.225 * jitter,
            (-0.065 + (random() - 0.5) * 0.135) * jitter,
            char,
            style,
            ((snowGlyph(char)?.split('M').length || 0) > 13 ? 5.04 : 6.42) + (random() - 0.5) * 0.84,
            (random() * 4294967296) >>> 0,
          );
        }
        a += c;
      }
    }
    ctx.restore();
  }

  // All commands keep the viewport in which they were made. Preserve the
  // aspect ratio of each gesture across resizes and high resolution exports.
  function drawCommand(ctx, w, h, unit, a, from = 0) {
    ctx.save();
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.fillStyle = ctx.strokeStyle = 'black';
    if (a.kind === 'demo') {
      greeting(ctx, w, h);
    } else if (a.kind === 'clear') {
      ctx.clearRect(0, 0, w, h);
      ctx.powder?.clear();
      ctx.stencil = false;
    } else if (a.kind === 'text') {
      message(ctx, w, h, a, unit);
    } else {
      const scale = Math.min(w / a.w, h / a.h);
      ctx.translate((w - scale * a.w) / 2, (h - scale * a.h) / 2);
      ctx.scale(scale, scale);
      contact(ctx, (a.size * scale) / (unit * (a.kind === 'stamp' ? 121 : 14)));
      if (a.kind === 'stamp') stamp(ctx, a.name, a.x, a.y, a.size, a.angle);
      else if (a.kind === 'pen') {
        SnowFinger.draw(ctx, a.points, a.size, from, !!a.finished);
      } else {
        ctx.powder?.erase(ctx, a.points, a.size, from);
        ctx.globalCompositeOperation = 'destination-out';
        const p = a.points;
        if (!from) {
          ctx.beginPath();
          ctx.arc(p[0][0], p[0][1], a.size * p[0][2] * 0.5, 0, TAU);
          ctx.fill();
        }
        for (let i = Math.max(1, from); i < p.length; i++) {
          const [x0, y0, f0] = p[i - 1],
            [x1, y1, f1] = p[i];
          ctx.beginPath();
          ctx.lineWidth = a.size * (f1 + f0) * 0.5;
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }
  window.drawSnowMark = drawCommand;
  window.snowTextLayout = layout;
})();
