/* Render a wool glove once per light. Local Y runs from the pad towards
   the wrist. The joint profiles below are transverse sections, in units
   where one finger is roughly 100 wide. */
(() => {
  const { sin, cos, max, min, sqrt, abs, floor, asin } = Math;
  const sat = (v) => min(1, max(0, v));
  const ease = (x) => ((x = sat(x)), x * x * (3 - 2 * x));
  const cache = new Map();
  const W = 566,
    H = 968,
    X = 163,
    Y = 148;
  const layer = () => Object.assign(document.createElement('canvas'), { width: W, height: H });
  function render(light) {
    let state = 173982;
    const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
    const grid = Float32Array.from({ length: 16384 }, () => rand() * 2 - 1);
    function n(u, v) {
      const x = floor(u),
        y = floor(v),
        a = u - x,
        b = v - y;
      const l = x & 127,
        r = (x + 1) & 127,
        t = (y & 127) << 7,
        j = ((y + 1) & 127) << 7;
      return (
        ((1 - a) * grid[t + l] + a * grid[t + r]) * (1 - b) + ((1 - a) * grid[j + l] + a * grid[j + r]) * b
      );
    }
    const surf = layer(),
      g = surf.getContext('2d'),
      frame = g.createImageData(W, H);
    const z = new Float32Array(W * H),
      fabric = new Float32Array(W * H);
    const cloth = new Uint8Array(W * H);
    // y, central x, horizontal radius, height of silhouette, radius in z
    function section(rows, id) {
      let row = 1;
      for (let y = rows[0][0]; y <= rows[rows.length - 1][0]; y++) {
        if (y > rows[row][0]) row++;
        const lo = rows[row - 1],
          hi = rows[row],
          pre = rows[max(0, row - 2)],
          post = rows[min(row + 1, rows.length - 1)];
        const length = hi[0] - lo[0],
          t = (y - lo[0]) / length;
        const interp = (k) =>
          lo[k] +
          (hi[k] - lo[k]) * ease(t) +
          length *
            t *
            (1 - t) *
            (((1 - t) * (hi[k] - pre[k])) / (hi[0] - pre[0]) - (t * (post[k] - lo[k])) / (post[0] - lo[0]));
        const x0 = interp(1),
          r = interp(2),
          base = interp(3),
          peak = interp(4);

        const stretch = id === 1 ? 1.0 : id === 7 ? 0.87 : 0.98;
        for (let x = floor(x0 - r - 5); x < x0 + r + 6; x++) {
          const i = (Y + y) * W + X + x;
          const fuzz = n(x * 0.31, y * 0.36) + n(x * 0.08, y * 0.065) * 1.8 + rand() * 0.84;
          const f = (x - x0) / (r + fuzz);
          if (abs(f) >= 1 || r < 1) continue;
          const curve = sqrt(1 - f * f),
            h = base + peak * curve;
          if (h < z[i]) continue;
          const u =
            (asin(f) * min(r, 77) +
              (x - x0) * max(0, 1 - 77 / r) +
              1.58 * n(x / 23, y / 27) +
              0.59 * fuzz +
              sin(y * 0.035) * 1.16) /
            12.2;
          const v =
            (y * stretch +
              curve * min(23, peak * 0.21) +
              1.82 * n(x / 18, y / 23) +
              0.54 * fuzz +
              (id === 1 ? sin(y * 0.059) * 1.9 : 0)) /
            9.5;
          const knit = u - floor(u) - 0.5,
            twist = v + abs(knit) * 1.46 + u * 0.025;
          const ridge = 0.5 + 0.5 * cos(6.283 * twist);
          const yarn = 0.5 + 0.5 * cos(12.566 * knit + 3.142);
          const nap = rand() + rand() * 0.53 - 0.77;
          const texture = 0.82 * ridge + 0.65 * yarn + 0.27 * n(x * 0.28, y * 0.33) + nap * 0.34;
          let val = h + texture * 1.85 + fuzz * 0.69 + 1.8 * n(x / 31, y / 26);
          if (id === 7) val += sin(u * 3.5) * 2.6 + 1.85 * sin(y * 0.37 + 0.21 * u);
          if (id === 6) val += 4.5 * cos(0.058 * x - 0.005 * y) + 3.7 * sin(0.048 * y + f);
          if (id === 1) {
            const crease = min(abs(y - 81 + curve * 8 + f * 6), abs(y - 171 + curve * 7 + f * 7));
            val -= max(0, 6 - crease * 0.67) * 0.58;
          }
          z[i] = val;
          cloth[i] = id;
          const bounce = 1 - 0.25 * f * f - 0.11 * f;
          fabric[i] = (0.58 + texture * 0.62 + nap * 0.31 + n(u * 1.9, v * 2.2) * 0.19) * bounce;
        }
      }
    }
    section(
      [
        [154, -94, 2, 18, 3],
        [164, -95, 25, 23, 32],
        [188, -94, 39, 28, 47],
        [234, -82, 45, 35, 52],
        [285, -60, 49, 40, 57],
        [345, -28, 53, 39, 57],
        [411, 22, 48, 41, 34],
        [446, 49, 1, 24, 2],
      ],
      2,
    );
    section(
      [
        [132, 86, 1, 20, 2],
        [144, 86, 33, 22, 29],
        [163, 87, 47, 28, 50],
        [212, 91, 56, 38, 72],
        [245, 95, 54, 40, 66],
        [288, 103, 57, 47, 65],
        [354, 125, 42, 47, 51],
        [395, 136, 3, 40, 5],
      ],
      3,
    );
    section(
      [
        [191, 181, 2, 15, 1],
        [201, 179, 34, 19, 32],
        [225, 185, 51, 35, 53],
        [252, 187, 54, 38, 65],
        [289, 188, 56, 38, 63],
        [344, 191, 53, 40, 52],
        [396, 190, 1, 35, 2],
      ],
      4,
    );
    section(
      [
        [258, 266, 3, 15, 4],
        [270, 267, 34, 27, 33],
        [299, 266, 48, 34, 53],
        [335, 261, 50, 35, 52],
        [383, 248, 48, 32, 45],
        [429, 223, 8, 30, 14],
      ],
      5,
    );
    section(
      [
        [217, 111, 7, 46, 13],
        [257, 112, 112, 43, 50],
        [304, 119, 161, 41, 68],
        [354, 122, 183, 39, 73],
        [417, 129, 178, 37, 76],
        [500, 134, 156, 35, 79],
        [579, 127, 138, 39, 66],
        [655, 125, 143, 41, 58],
        [759, 119, 156, 44, 65],
      ],
      6,
    );
    section(
      [
        [-96, 0, 2, 21, 3],
        [-91, -1, 22, 29, 21],
        [-77, -2, 37, 32, 34],
        [-53, -2, 46, 36, 46],
        [-24, 1, 48, 37, 48],
        [21, 3, 46, 39, 47],
        [48, 3, 51, 41, 51],
        [129, 2, 48, 43, 52],
        [167, -1, 54, 46, 56],
        [246, -3, 54, 47, 57],
        [284, 7, 63, 50, 65],
        [341, 22, 58, 40, 52],
        [387, 49, 39, 35, 33],
        [411, 84, 3, 34, 4],
      ],
      1,
    );
    section(
      [
        [519, 133, 13, 43, 13],
        [540, 132, 113, 39, 74],
        [563, 132, 153, 40, 89],
        [599, 129, 158, 29, 85],
        [637, 125, 147, 34, 76],
        [676, 103, 155, 39, 80],
        [758, 92, 157, 39, 80],
      ],
      7,
    );
    const blue = light === 'blue',
      warm = light === 'sunset';
    const img = frame.data;
    const sunX = blue ? 0.84 : warm ? -0.47 : -0.23,
      sunY = blue ? -0.22 : warm ? -0.68 : -0.7;
    for (let p = W + 1; p < W * H - W - 1; p++) {
      if (!cloth[p]) continue;
      const x = (p % W) - X,
        y = ((p / W) | 0) - Y;
      const dx = (z[p - 1] - z[p + 1]) * 0.5,
        dy = (z[p - W] - z[p + W]) * 0.5;
      const ndl = sat((dx * sunX + dy * sunY + 0.61) / sqrt(dx * dx + dy * dy + 1));
      const facing = sat(z[p] / 82),
        f = fabric[p];
      const d = cloth[p] === 7 ? 0.81 : 1;
      const occlusion = 1 - 0.41 * sat((max(z[p + 13], z[p - 14], z[p - W * 15]) - z[p] - 6) / 23);
      const diffuse = (0.23 + facing * 0.32 + ndl * 0.77) * occlusion * f * d;
      const spec = max(0, f - 1.22) * 53;
      let r = 57 * diffuse + spec,
        g = 73 * diffuse + spec,
        b = 87 * diffuse + spec;
      if (cloth[p] === 1) {
        const snow = sat(1 - (y + 96) / 69) * 0.33 + sat((48 - z[p]) / 36) * 0.34;
        const ice = n(x / 5, y / 5) * 0.29 + n(x * 0.43, y * 0.49) * 0.2 + rand() * 0.39 + snow;
        if (ice > 0.7 || (rand() < 0.037 && y < 18)) {
          const v = 0.37 + rand() * 0.54 + ndl * 0.37;
          r = 207 * v;
          g = 228 * v;
          b = 247 * v;
        }
      }
      img[p * 4] = r * (blue ? 0.74 : warm ? 1.27 : 1);
      img[p * 4 + 1] = g * (blue ? 0.83 : warm ? 1.04 : 1);
      img[p * 4 + 2] = b * (blue ? 0.93 : warm ? 0.84 : 1);
      img[p * 4 + 3] = 255;
    }
    g.putImageData(frame, 0, 0);
    g.lineWidth = 0.75;
    for (let i = 0; i < 6400; i++) {
      const x = floor(rand() * W),
        y = floor(rand() * H);
      const p = y * W + x;
      if (!cloth[p]) continue;
      const rim = !cloth[p + 7] || !cloth[p - 7];
      const a = rand() * 6.283,
        l = 3 + rand() * (rim ? 12 : 6);
      g.strokeStyle = rand() < 0.52 ? 'rgba(170,184,199,.37)' : 'rgba(21,33,54,.46)';
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(
        x + cos(a + 0.6) * l * 0.71,
        y + sin(a + 0.6) * l * 0.71,
        x + cos(a) * l,
        y + sin(a) * l,
      );
      g.stroke();
    }
    const finished = layer(),
      ctx = finished.getContext('2d');
    for (let j = 0; j < 3; j++) {
      const a = layer(),
        c = a.getContext('2d');
      c.filter = 'blur(' + [0.21, 0.84, 2.2][j] + 'px)';
      c.drawImage(surf, 0, 0);
      const fade = c.createLinearGradient(0, Y + 21, 0, Y + 680);
      const stops = [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 1],
      ][j];
      [0, 0.19, 0.54, 1].forEach((t, i) => fade.addColorStop(t, 'rgba(0,0,0,' + stops[i] + ')'));
      c.globalCompositeOperation = 'destination-in';
      c.fillStyle = fade;
      c.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(a, 0, 0);
    }
    const shadow = layer(),
      s = shadow.getContext('2d');
    s.filter = 'blur(27px)';
    s.drawImage(finished, 0, 0);
    s.globalCompositeOperation = 'source-in';
    s.fillStyle = 'rgba(28,51,79,.54)';
    s.fillRect(0, 0, W, H);
    // Folds in the thicker jacket sleeve, drawn at a lower spatial resolution
    // because they sit in the near, out-of-focus part of the image.
    const shell = () => Object.assign(document.createElement('canvas'), { width: 408, height: 492 });
    const coat = shell(),
      k = coat.getContext('2d'),
      pixels = k.createImageData(408, 492),
      out = pixels.data;
    const dz = new Float32Array(408 * 492);
    for (let i = 408; i < dz.length - 408; i++) {
      const x = (i % 408) - 204,
        y = (i / 408) | 0;
      const w =
        87 +
        ease((y - 31) / 37) * 28 +
        ease((y - 61) / 67) * 20 +
        34 * ease(y / 416) +
        n(x / 62, y / 36) * 10;
      const f = (x + 22 * ease(y / 377) + sin(y * 0.04) * 6) / w;
      if (abs(f) >= 1) continue;
      const flank = sqrt(1 - f * f);
      const v = y - 27 + flank * 19 + n(x / 25, y / 48) * 4 + f * 9;
      if (v < 0) continue;
      const seam = v + 3 * n(x / 26, y / 19);
      const longitudinal =
        (n((x + sin(y * 0.038) * 7) / 10, y / 83) * 7 + n(x / 23, y / 64) * 10) * max(0.2, 1 - y / 185);
      let height = 39 + flank * 87;
      height += sin(seam * 0.25) * 7 * sat(1 - y / 95) + longitudinal;
      height += 10 * n(x / 68, y / 19) + n(x / 46, y / 6) * 2;
      height -= max(0, 10 - abs(seam - 26) * 2);
      height -= max(0, 22 - abs(seam - 158 + 31 * f) * 1.6);
      dz[i] = height;
    }
    for (let i = 408; i < dz.length - 408; i++) {
      if (!dz[i]) continue;
      const dx = (dz[i - 1] - dz[i + 1]) * 0.5,
        dy = (dz[i - 408] - dz[i + 408]) * 0.5;
      const diffuse = sat((sunX * dx + sunY * dy + 0.78) / sqrt(1 + dx * dx + dy * dy));
      const color = 0.24 + diffuse * 0.66 + rand() * 0.17 + dz[i] * 0.0023;
      out[i * 4] = 32 * color * (warm ? 1.32 : blue ? 0.8 : 1);
      out[i * 4 + 1] = 41 * color;
      out[i * 4 + 2] = 55 * color * (warm ? 0.9 : 1);
      out[i * 4 + 3] = 255;
    }
    k.putImageData(pixels, 0, 0);
    const sleeve = shell(),
      bb = sleeve.getContext('2d');
    bb.filter = 'blur(1.8px)';
    bb.drawImage(coat, 0, 0);
    const sleeveShadow = shell(),
      ss = sleeveShadow.getContext('2d');
    ss.filter = 'blur(10px)';
    ss.drawImage(coat, 0, 0);
    ss.globalCompositeOperation = 'source-in';
    ss.fillStyle = 'rgba(15,26,41,.53)';
    ss.fillRect(0, 0, 408, 492);
    return { finished, shadow, sleeve, sleeveShadow };
  }
  window.paintFingertip = (ctx, x, y, r, roll = 0, load = 1, light = 'day') => {
    if (!cache.has(light)) cache.set(light, render(light));
    const { finished, shadow, sleeve, sleeveShadow } = cache.get(light);
    const amount = sat(load / 1.45),
      lifted = 1 - sat(load * 2.1);
    const scale = max(30, min(65, 3.17 * r)) / 100;
    ctx.save();
    ctx.translate(x, y);
    const wrist = sat((x * ctx.getTransform().a) / ctx.canvas.width);
    ctx.rotate(-0.85 + wrist * 0.52 + roll * 0.11);
    ctx.scale(scale * (0.975 + 0.064 * amount), scale * (1 - 0.035 * amount));
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha *= 0.84 - lifted * 0.32;
    ctx.drawImage(
      shadow,
      -X + (light === 'blue' ? -47 : light === 'sunset' ? 42 : 10),
      -Y + 92 + lifted * 18,
    );
    ctx.globalAlpha /= 0.84 - lifted * 0.32;
    const tip = ctx.createRadialGradient(0, 0, 10, 0, 0, 71);
    tip.addColorStop(0, 'rgba(20,35,56,' + (0.57 - lifted * 0.44) + ')');
    tip.addColorStop(1, 'rgba(20,35,56,0)');
    ctx.fillStyle = tip;
    ctx.fillRect(-72, -72, 144, 144);
    ctx.drawImage(finished, -X, -Y + 64 - 3 * lifted);
    // Continue the sleeve beyond the frame by reflecting the quilted
    // fabric between matching rows. A long, straight cropped texture
    // would otherwise create a visible seam on landscape displays.
    const m = ctx.getTransform();
    const reach = Math.hypot(ctx.canvas.width, ctx.canvas.height) / Math.hypot(m.c, m.d) + 408;
    function forearm(image, offset) {
      ctx.drawImage(image, 0, 0, 408, 466, -283 + offset, 665, 816, 932);
      let start = 1596,
        flip = true;
      while (start < reach) {
        const stretch = 520 + 0.17 * start;
        ctx.save();
        ctx.translate(-283 + offset, start + (flip ? stretch : 0));
        if (flip) ctx.scale(1, -1);
        ctx.drawImage(image, 0, 212, 408, 254, 0, 0, 816, stretch);
        ctx.restore();
        start += stretch - 1;
        flip = !flip;
      }
    }
    forearm(sleeveShadow, light === 'blue' ? -62 : light === 'sunset' ? 54 : -11);
    forearm(sleeve, 0);
    ctx.restore();
  };
})();
