// The mask records the contact area. All heights, displacements and lighting are
// computed in image space so the same code also works offline without WebGL.
(() => {
  const clamp = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
  const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  function rng(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  // Low resolution projection of soft shadows from outside the frame.
  // Two independent outlines with different penumbrae break the light at
  // the edges. The random field is independent of the ice and snow below.
  function projectedShade(W, H, seed) {
    const rand = rng(seed);
    const grid = Float32Array.from({ length: 65536 }, () => rand() * 2 - 1);
    const noise = makeNoise(grid);
    const angle = rand() * Math.PI * 2;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const sweep = 0.14 + 0.17 * rand(),
      margin = 0.14 + 0.12 * rand();
    const strength = 0.57 + 0.33 * rand(),
      spread = 0.19 + 0.16 * rand();
    const w = Math.max(12, Math.ceil(W / 8)),
      h = Math.max(12, Math.ceil(H / 8));
    const scratch = new Float32Array((w + 1) * (h + 1));
    for (let y = 0; y <= h; y++)
      for (let x = 0; x <= w; x++) {
        const u = x / w - 0.5,
          v = y / h - 0.5;
        const a = u * c + v * s,
          b = v * c - u * s;
        const wide = noise(a * 3.2 + 4, b * 2.9 + 1);
        const wisp = noise(7.2 * a + 9, 11 * b + 8);
        const detail = noise(12 * a + 15, 22 * b + 5) + 0.38 * noise(31 * a, 42 * b);
        const first = smooth(
          (a - sweep + 0.15 * wide + 0.078 * wisp + 0.021 * detail + 0.36 * b * b) / spread,
        );
        const second = smooth(
          (0.58 * b - 0.84 * a - margin + 0.124 * noise(a * 4, b * 5) + 0.05 * wisp + 0.009 * detail) / 0.39,
        );
        scratch[y * (w + 1) + x] = 255 * strength * Math.min(1, first + 0.74 * second);
      }
    const mask = new Uint8Array(W * H);
    for (let y = 0, i = 0; y < H; y++) {
      const fy = (y * h) / H,
        iy = Math.floor(fy),
        ty = fy - iy;
      for (let x = 0; x < W; x++, i++) {
        const fx = (x * w) / W,
          ix = Math.floor(fx),
          tx = fx - ix,
          j = iy * (w + 1) + ix;
        mask[i] =
          (scratch[j] * (1 - tx) + scratch[j + 1] * tx) * (1 - ty) +
          (scratch[j + w + 1] * (1 - tx) + scratch[j + w + 2] * tx) * ty;
      }
    }
    return mask;
  }
  function makeNoise(grid) {
    function noise(x, y) {
      const ix = Math.floor(x),
        iy = Math.floor(y);
      const dx = x - ix,
        dy = y - iy,
        u = dx * dx * (3 - 2 * dx),
        v = dy * dy * (3 - 2 * dy);
      const l = ix & 255,
        r = (ix + 1) & 255,
        a = (iy & 255) << 8,
        b = ((iy + 1) & 255) << 8;
      return (
        (grid[l + a] * (1 - u) + grid[r + a] * u) * (1 - v) + (grid[l + b] * (1 - u) + grid[r + b] * u) * v
      );
    }
    return noise;
  }
  function field(W, H, s, seed, cover) {
    const rand = rng(seed);
    const grid = Float32Array.from({ length: 65536 }, () => rand() * 2 - 1);
    const noise = makeNoise(grid);
    const n = W * H;
    const supported = cover !== 'deep',
      patchy = cover === 'patchy';
    // A few short, unrelated passes leave broken tracks in the compacted
    // patches. There is no common centre or radial coordinate in this field.
    const reverse = grid[274] > 0.57,
      mirror = grid[261] > 0.03;
    const angle = grid[244] * 0.25,
      second = grid[280] * 0.52 - 0.38;
    const reach = 0.16 + 0.061 * grid[411],
      flank = 0.102 + 0.037 * grid[431];
    const lip = 0.033 + 0.026 * grid[952],
      sweepStrength = 1.14 + 0.34 * grid[42];
    const passSlope = 0.086 + 0.083 * grid[764],
      loss = 0.42 + 0.13 * grid[546];
    const baseTone = grid[936] * 4;
    const texture = new Uint8Array(n),
      substrate = new Int8Array(n);
    const height = new Float32Array(n),
      grain = new Uint8Array(n);
    const drift = new Int8Array(n),
      crumb = new Int8Array(n),
      chop = new Int8Array(n);
    let k = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++, k++) {
        const X = x / s,
          Y = y / s,
          a = X * 0.86 + Y * 0.51,
          b = Y * 0.86 - X * 0.51;
        const long = noise(a / 165, b / 103);
        const mid = noise((X + Y * 0.18) / 53, Y / 39);
        const short = noise(a / 16, b / 13.5);
        const lumps = noise((X + 0.36 * Y) / 5.9, (Y - 0.36 * X) / 5.2);
        const coarse = noise(b / 2.27, a / 2.52);
        const fine = noise((X - Y * 0.34) / 1.21, (X * 0.34 + Y) / 1.08);
        const g = rand();
        grain[k] = g * 256;
        const cluster = short * 0.4 + mid * 0.3 + lumps * 0.4;
        // Smooth, swept patches alternate with small drifts of loose powder.
        // Vary roughness over centimetres rather than adding a uniform grain.
        const wind = noise((X + 0.42 * Y) / 115 + 47, (Y - 0.31 * X) / 63 + 5);
        const fluffy = smooth((0.65 * wind + 0.51 * mid + 0.37 * long + 0.18 * short + 0.4) / 0.99);
        const zone = supported ? 0.66 + 0.44 * smooth((y / H - 0.086) / 0.39) + 0.163 * mid : 1;
        const rough = (0.48 + 1.14 * fluffy) * (0.91 + 0.38 * cluster) * zone;
        texture[k] = Math.min(255, rough * 112);
        // Large areas of damp and dry substrate can be seen in the furrows.
        substrate[k] = Math.round(noise(X / 201 - 15, Y / 140 + 77) * 77 + wind * 21 + mid * 18);
        const pits = Math.max(0, coarse * 0.77 + fine * 0.41 + lumps * 0.47 - 0.61);
        if (supported) {
          const U = mirror ? 1 - x / W : x / W,
            V = reverse ? 1 - y / H : y / H;
          const local = Y + angle * X + 2.3 * long + 0.51 * mid + 0.17 * lumps;
          const cross = X + second * Y + 2.15 * wind + 0.37 * short;
          const patches = smooth((wind - 0.42 * mid + 0.33 * long + 0.19) / 1.07);
          const passes =
            sweepStrength *
            (patches * (0.147 * noise(X / 62 + 38, local / 1.75) + 0.095 * noise(X / 91, local / 4.4)) +
              smooth(0.22 - long + 0.27 * mid) *
                (0.11 * noise(Y / 51, cross / 2.15) + 0.053 * noise(Y / 82 + 14, cross / 7.5)));
          const pack = noise(a / 81 + 22, b / 69);
          const crystals =
            rough * (0.087 * lumps + 0.072 * coarse + 0.051 * fine + 0.119 * (g - 0.5) - 0.256 * pits);
          const ambient =
            2.71 + 0.259 * long + 0.132 * mid + 0.103 * short + 0.208 * pack + passes + 0.85 * crystals;
          const flaws = Math.max(0, 0.64 * short + 0.35 * mid + 0.73 * lumps + 0.52 * coarse - 1.3);
          const edge = V - 0.017 * mid - 0.022 * pack - 0.035 * long - 0.017 * U * grid[542];
          // Leftover snow clings to the side of a cleared patch. Flat snow
          // and the boundary use the same physical layer, so even an isolated
          // chunk can be moved on a later pass.
          const shoulder = smooth((lip - edge + 0.006 * short) / 0.058) * smooth(0.79 + wind - 0.18 * mid);
          const rim = shoulder * (1.38 + 0.73 * short + 0.51 * lumps + 0.31 * pack);
          let thickness = ambient + rim - 1.91 * flaws;
          if (patchy) {
            // The adjoining sheet has also been swept. Let a shallow layer
            // transmit some of the substrate away from the obvious gap.
            const worn = 0.39 + 0.24 * V + 0.32 * smooth((V - 0.7) / 0.3);
            thickness -= worn * (1 + 0.22 * short - 0.19 * wind);
            // An exposed corner has bare substrate, a sparse fringe of
            // separate grains and lumps, then a mostly intact snow sheet.
            // Choose occupancy first so the transition contains both values
            // instead of a single slowly varying grey height.
            const boundary = U / reach + V / flank + 0.25 * long + 0.17 * mid + 0.087 * short;
            const lateral = V + passSlope * U - 0.046 * long - 0.024 * mid - 0.009 * short;
            const scar = 1 - smooth(Math.abs(lateral - 0.12) / (0.083 + 0.032 * wind));
            const flankLoss = scar * smooth(1.16 - U * 1.04) * (0.956 + 0.34 * pack + 0.34 * short);
            const gap = 1 - smooth((boundary - 0.15) / 1.96);
            const wear = Math.max(gap, flankLoss * loss, smooth((0.075 - edge) * 9) * 0.33);
            if (wear > 0.001) {
              const crystals = coarse * 0.41 + fine * 0.29 + (g - 0.5) * 0.69 + lumps * 0.3 + short * 0.12;
              const chance = clamp(1.37 * wear + 0.12 * pack);
              const clump = smooth((0.84 - chance + crystals) / 0.5);
              const skin = Math.max(0, 1 - 1.12 * wear + 0.29 * crystals);
              const broken =
                Math.max(0, ambient + rim * 0.5 - 1.38 * flaws) *
                (clump * (0.37 + 0.63 * skin) + (1 - clump) * 0.17 * skin);
              const mix = smooth(wear / 0.49);
              thickness += mix * (broken - thickness);
              if (chance > 0.75 && crystals > 0.55) thickness += 0.43;
              texture[k] = Math.min(255, texture[k] + wear * 72);
            }
          }
          height[k] = s * Math.max(0, thickness);
        } else
          height[k] =
            s *
            (long * 4.3 +
              mid * 1.17 +
              short * 0.42 +
              rough * (lumps * 0.113 + coarse * 0.07 + fine * 0.041 + (g - 0.5) * 0.066 - pits * 0.31));
        drift[k] = Math.max(
          -127,
          Math.min(127, (noise(a / 29 + 74, b / 23) - 0.16 * mid + 0.45 * short) * 84),
        );
        crumb[k] = Math.max(
          -127,
          Math.min(127, (coarse * 0.5 + fine * 0.22 + lumps * 0.36 + (g - 0.5) * 0.32) * 101),
        );
        chop[k] = Math.max(-127, Math.min(127, (short * 0.48 + lumps * 0.58 + coarse * 0.25) * 96));
      }
    }
    if (supported) {
      // Granular fragments detached from the top of an earlier sweep.
      // Store them in the snow itself so a finger can plough through them.
      function fragment(x, y, rise, r) {
        const x0 = Math.max(0, Math.floor(x - 1.35 * r)),
          x1 = Math.min(W - 1, Math.ceil(x + 1.35 * r));
        const y0 = Math.max(0, Math.floor(y - r)),
          y1 = Math.min(H - 1, Math.ceil(y + r));
        for (let v = y0; v <= y1; v++)
          for (let u = x0; u <= x1; u++) {
            const i = v * W + u;
            const q =
              1 -
              ((u - x) ** 2 * 0.72 + (v - y) ** 2 * 1.16) / (r * r) +
              crumb[i] * 0.0021 +
              chop[i] * 0.0038;
            if (q > 0) height[i] += rise * smooth(q);
          }
      }
      const clumps = 24 + Math.round(35 * rand());
      for (let j = 0; j < clumps; j++) {
        const x = rand() * W,
          y = rand() * H;
        const nearEdge = y / H < 0.21 || x / W < 0.14 || x / W > 0.86 || y / H > 0.84;
        const r = s * (0.76 + Math.pow(rand(), 3) * (nearEdge ? 13 : 3.6));
        fragment(x, y, 0.42 * r, r);
        for (let t = 0; t < 12; t++) {
          const a = 6.283 * rand(),
            d = (0.37 + rand() ** 2 * 1.96) * r;
          const size = (0.13 + 0.29 * rand()) * r;
          fragment(x + d * Math.cos(a), y + d * Math.sin(a), 0.51 * size, size);
        }
      }
    }
    return { height, grain, drift, crumb, chop, supported, texture, substrate, baseTone, patchy };
  }

  // Unsigned distance to the opposite side of the binary mask. The small
  // 3x3 chamfer sweep can run just in the area changed by a pointer event.
  function distance(alpha, w, h, d) {
    const count = w * h;
    for (let i = 0; i < count; i++) {
      const a = alpha[i * 4 + 3];
      d[i] = a === 0 || a === 255 ? 1024 : Math.abs(a / 255 - 0.5);
    }
    for (let pass = 0; pass < 2; pass++) {
      const step = pass === 0 ? 1 : -1,
        row = w * step;
      let k = pass === 0 ? 0 : count - 1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++, k += step) {
          let v = d[k];
          const side = alpha[k * 4 + 3] > 127;
          let closest = k;
          if (x) {
            const a = alpha[(k - step) * 4 + 3] > 127 !== side ? 0.5 : d[k - step] + 1;
            if (a < v) {
              v = a;
              closest = k - step;
            }
          }
          if (y) {
            const b = alpha[(k - row) * 4 + 3] > 127 !== side ? 0.5 : d[k - row] + 1;
            if (b < v) {
              v = b;
              closest = k - row;
            }
            if (x && d[k - row - step] + 1.4142 < v) {
              closest = k - row - step;
              v = d[closest] + 1.4142;
            }
            if (x + 1 < w && d[k - row + step] + 1.4142 < v) {
              closest = k - row + step;
              v = d[closest] + 1.4142;
            }
          }
          if (!side && closest !== k) alpha[k * 4] = alpha[closest * 4];
          d[k] = v;
        }
      }
    }
    for (let i = 0; i < count; i++) if (alpha[i * 4 + 3] > 127) d[i] = -d[i];
    return d;
  }

  // Sky and directional contributions in display-referred units. In the
  // evening the direct beam is warm, while surfaces in shade still see sky.
  const lightData = {
    day: { sky: [176, 189, 216], sun: [29, 27, 23], vec: [0.61, 0.79], rise: 0.79 },
    sunset: { sky: [146, 161, 192], sun: [111, 71, 13], vec: [0.89, 0.456], rise: 0.285 },
    blue: { sky: [104, 132, 178], sun: [91, 74, 47], vec: [-0.78, 0.626], rise: 0.71 },
  };

  // A short diffusion approximation for the light *inside* the snow layer.
  // Exchange flux between covered cells before mixing with the dark substrate.
  // A cleared cell cannot send or pick up scattered light. The optical edge
  // stays tied to the finger even when the incident light is very soft.
  function diffuseLight(beam, z, tmp, w, h, s, supported) {
    const strength = supported ? 0.234 : 0.243;
    const absorb = 1 / (1.48 * s);
    const n = w * h;
    for (const r of [1, Math.max(1, Math.round(s)), Math.max(1, Math.round(s * 1.85))]) {
      const row = r * w;
      for (let y = 0; y < h; y++) {
        const end = (y + 1) * w;
        for (let i = y * w; i < end; i++) {
          const a = i < end - w + r ? i : i - r,
            b = i + r >= end ? i : i + r;
          const mean = beam[i];
          if (supported) {
            const local = Math.min(1, z[i] * absorb);
            tmp[i] =
              mean +
              strength *
                ((beam[a] - mean) * Math.min(local, z[a] * absorb) +
                  (beam[b] - mean) * Math.min(local, z[b] * absorb));
          } else tmp[i] = mean + strength * (beam[a] + beam[b] - mean * 2);
        }
      }
      for (let i = 0; i < n; i++) {
        const a = i < row ? i : i - row,
          b = i + row >= n ? i : i + row;
        const mean = tmp[i];
        if (supported) {
          const local = Math.min(1, z[i] * absorb);
          beam[i] =
            mean +
            strength *
              ((tmp[a] - mean) * Math.min(local, z[a] * absorb) +
                (tmp[b] - mean) * Math.min(local, z[b] * absorb));
        } else beam[i] = mean + strength * (tmp[a] + tmp[b] - mean * 2);
      }
    }
  }
  class Snow {
    constructor(canvas, unit, seed, cover = 'thin', shadowSeed = seed, data = null) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.mask = document.createElement('canvas');
      this.w = this.mask.width = canvas.width;
      this.h = this.mask.height = canvas.height;
      this.pen = this.mask.getContext('2d', { willReadFrequently: true });
      this.unit = unit;
      this.data = data || field(this.w, this.h, unit, seed, cover);
      this.originalHeight = this.data.height;
      this.pen.powder = new SnowFinger.Powder(this.w, this.h, unit, this.data);
      this.work = Array.from({ length: 4 }, () => new Float32Array(this.w * this.h));
      this.light = 'day';
      this.shadows = true;
      this.camera = new SnowCamera(this);
      if (!data) this.setShadows(shadowSeed);
    }
    setShadows(seed) {
      this.data.shade = projectedShade(this.w, this.h, seed);
      this.camera.back = null;
    }

    clear() {
      this.setBed(this.originalHeight);
      this.pen.clearRect(0, 0, this.w, this.h);
      this.pen.powder.clear();
      this.pen.stencil = false;
    }
    // The same height calculation serves both lighting and snowfall. Convert
    // stamped shapes to movable powder just before the first coat settles.
    bakeImpressions() {
      if (!this.pen.stencil) return;
      this.shape(0, 0, this.w, this.h, false);
      const [distance, z] = this.work;
      const { depth, heaps } = this.pen.powder;
      for (let i = 0; i < depth.length; i++) {
        if (distance[i] > 19 * this.unit) continue;
        const offset = this.data.height[i] - z[i];
        depth[i] = Math.max(0, offset);
        heaps[i] = Math.max(0, -offset);
      }
      this.pen.clearRect(0, 0, this.w, this.h);
      this.pen.stencil = false;
    }
    setBed(height) {
      if (height === this.data.height) return;
      this.data.height = height;
      this.camera.back = null;
    }
    shape(left, top, w, h, blank) {
      const { w: W, h: H, unit: s } = this;
      const alpha = !blank && this.pen.stencil ? this.pen.getImageData(left, top, w, h).data : null;
      const [d, z, cut] = this.work;
      if (alpha) distance(alpha, w, h, d);
      else d.fill(1024, 0, w * h);
      // A single read-only zero buffer is sufficient for a clean background.
      const empty = blank ? new Uint8Array(W * H) : null;
      const pressed = empty || this.pen.powder.depth,
        heaps = empty || this.pen.powder.heaps;
      const { height, drift, crumb, chop, supported, material } = this.data;
      // Template impressions have no trajectory. Vary the width and the
      // breakup of the pressed edge, keeping the same underlying silhouette.
      const powder = material === 'powder', wet = material === 'wet', frozen = material === 'frozen';
      const spread = powder ? 1.29 : frozen ? 0.74 : wet ? 0.95 : 1;
      const bank = powder ? 0.54 : wet ? 1.48 : frozen ? 0.83 : 1;
      for (let y = 0; y < h; y++) {
        let k = y * w,
          i = (y + top) * W + left;
        for (let x = 0; x < w; x++, i++, k++) {
          const offset = pressed[i] - heaps[i];
          const indent = Math.max(0, offset),
            ridge = Math.max(0, -offset);
          if (supported) {
            // A hard stop prevents removal of material below the support.
            let surface = height[i] - offset;
            if (d[k] < 19 * s) {
              const local = s * spread * Math.max(0.24, 1 - alpha[k * 4] / 255);
              const q = d[k] / local + drift[i] * 0.006 + chop[i] * 0.009 + crumb[i] * (frozen ? 0.013 : 0.007);
              if (q < 1) surface = Math.min(surface, height[i] * smooth((q + 1.45) / 2.45));
              else
                surface +=
                  bank * local * (1 - smooth(Math.abs(q - 3) / 4.8)) * (0.95 + chop[i] * 0.009 + crumb[i] * 0.004);
            }
            z[k] = Math.max(0, surface);
            cut[k] = clamp((height[i] - z[k]) / (height[i] + 0.08 * s));
            if (indent > 0 || ridge > 0) d[k] = 0;
            continue;
          }
          if (d[k] > 19 * s) {
            if (indent > 0) {
              const fraction = indent / (indent + 7.5 * s);
              const scour = crumb[i] * 0.002 + chop[i] * 0.0034;
              z[k] = height[i] - indent + fraction * s * scour;
              cut[k] = Math.min(1.19, fraction * 1.56);
              d[k] = 0;
            } else {
              // Broken powder has a different optical surface from packed snow.
              const frost = Math.min(1.7 * s, ridge * 0.67) * (crumb[i] * 0.0024 + chop[i] * 0.005);
              z[k] = height[i] + ridge + frost;
              cut[k] = 0;
              if (ridge > 0) d[k] = 0;
            }
            continue;
          }
          const slow = drift[i] / 100,
            chunks = chop[i] / 100,
            grit = crumb[i] / 100;
          // Compacted core, steep finger wall and a broken-up bank of snow.
          const local = s * spread * Math.max(0.24, 1 - alpha[k * 4] / 255);
          const u = d[k] / local + slow * 1.56 + chunks * 0.93 + grit * 0.73;
          const pit = 1 - smooth((u + 7.5) / 8.4);
          const rim = 1 - smooth(Math.abs(u - 2.05 - chunks * 0.65) / (5.4 + chunks * 1.9));
          const debris = Math.max(0, 1 - Math.abs(u - 4.6) / 12.5);
          const bits = debris * Math.max(0, grit * 0.74 + chunks * 0.73 - 0.26);
          const pressure = 1 + 0.18 * slow + 0.085 * chunks;
          const value = -8.9 * pit * pressure + bank * (rim * (1.9 + chunks * 1.37 + grit * 0.97) + bits * 6.0);
          cut[k] = pit;
          z[k] = height[i] + local * (value + pit * (grit * 0.65 + chunks * 0.49));
          if (indent > 0) {
            z[k] = Math.min(z[k], height[i] - indent);
            cut[k] = Math.max(pit, Math.min(1.19, (1.56 * indent) / (indent + 5.65 * s)));
          } else if (pit === 0) z[k] = Math.max(z[k], height[i] + ridge);
        }
      }
      return heaps;
    }
    render(bounds, blank = false) {
      if (!blank) this.pen.powder.dirty = null;
      const W = this.w,
        H = this.h,
        s = this.unit;
      // Extra border for the distance transform and shadow rays.
      const pad = Math.ceil(36 * s + 3),
        outer = Math.ceil(39 * s + 3);
      let x0 = 0,
        y0 = 0,
        x1 = W,
        y1 = H;
      if (bounds) {
        x0 = Math.max(0, Math.floor(bounds[0] - pad));
        y0 = Math.max(0, Math.floor(bounds[1] - pad));
        x1 = Math.min(W, Math.ceil(bounds[2] + pad));
        y1 = Math.min(H, Math.ceil(bounds[3] + pad));
      }
      if (x1 <= x0 || y1 <= y0) return;
      const left = Math.max(0, x0 - outer),
        top = Math.max(0, y0 - outer);
      const w = Math.min(W, x1 + outer) - left,
        h = Math.min(H, y1 + outer) - top;
      const heaps = this.shape(left, top, w, h, blank);
      const [d, z, cut, tmp] = this.work;
      const {
        height,
        grain,
        drift,
        crumb,
        chop,
        shade: projected,
        supported,
        texture,
        substrate,
        material,
      } = this.data;
      const powder = material === 'powder', wet = material === 'wet', frozen = material === 'frozen';
      const rounding = frozen ? 0.42 : wet ? 0.87 : powder ? 1.14 : 1;
      const extinction = powder ? 1.3 : wet ? 0.74 : frozen ? 0.89 : 1;

      // Fresh powder crumbles into small rounded facets. Relax only disturbed
      // cells. The undisturbed field and the shaft of each trench stay sharp.
      for (let y = 1; y < h - 1; y++) {
        let pixel = (top + y) * W + left + 1;
        for (let k = y * w + 1, end = k + w - 2; k < end; k++, pixel++) {
          if (d[k] > 5 * s) continue;
          const f = (z[k - 1] + z[k + 1] + z[k - w] + z[k + w] - 4 * z[k]) * 0.125;
          const g = (z[k - w - 1] + z[k - w + 1] + z[k + w - 1] + z[k + w + 1] - 4 * z[k]) * 0.059;
          // A cleared spot stays clear. The higher, loose material around
          // the cut has room to settle and round off.
          const crumble = supported ? Math.min(1, heaps[pixel] / s) : 0;
          d[k] = z[k] + (f + g) * rounding * (0.9 - (supported ? 0.83 : 0.37) * cut[k]) * (1 - 0.51 * crumble) - 1024;
        }
      }
      for (let y = 1; y < h - 1; y++) {
        for (let k = y * w + 1, end = k + w - 2; k < end; k++) {
          if (d[k] < -512) z[k] = d[k] + 1024;
        }
      }
      const { sky, sun, vec, rise } = lightData[this.light];
      const [vx, vy] = vec;
      const blur = H >= 12 ? Math.max(1, Math.round(s * 0.65)) : 0;
      // At interactive resolution a full one-pixel blur would erase small
      // clumps. Scale the optical filter with the sampling interval.
      const tap = Math.min(0.22, (powder ? 0.168 : frozen ? 0.102 : 0.13) * s);
      const center = 1 - 2 * tap;
      const crop = [x0, y0, x1 - x0, y1 - y0];
      x0 = Math.max(0, x0 - blur);
      y0 = Math.max(0, y0 - blur);
      x1 = Math.min(W, x1 + blur);
      y1 = Math.min(H, y1 + blur);
      const image = this.ctx.createImageData(x1 - x0, y1 - y0);
      const pix = image.data;
      const sunset = this.light === 'sunset',
        blue = this.light === 'blue';
      const useShadow = this.shadows;
      const ray = (sunset ? [1.8, 3.6, 6, 9, 13, 18, 23, 27] : [2, 4, 7, 11, 16]).map((t) => {
        const x = Math.round(vx * t * s),
          y = Math.round(vy * t * s);
        return [x + y * w, x, y, Math.max(1, Math.sqrt(x * x + y * y))];
      });
      const soft = sunset ? 0.225 : blue ? 0.76 : 0.95;
      // First compute how much of the bright part of the sky reaches the
      // surface. A bank casts a long shadow on the far side under low sun.
      // d is now free for reuse after the stencil and height passes.
      for (let y = 0; y < h; y++) {
        for (let x = 0, k = y * w; x < w; x++, k++) {
          const base = z[k];
          const dx = (z[x === w - 1 ? k : k + 1] - z[x ? k - 1 : k]) * 0.5;
          const dy = (z[y === h - 1 ? k : k + w] - z[y ? k - w : k]) * 0.5;
          const flux = (rise + dx * vx + dy * vy) / (rise * Math.sqrt(1 + dx * dx + dy * dy));
          let block = 0;
          for (let j = 0; j < ray.length; j++) {
            const t = ray[j];
            if (x < t[1] || x - t[1] >= w || y < t[2]) break;
            block = Math.max(block, (z[k - t[0]] - base - 0.13 * s) / t[3]);
          }
          const vis = smooth((rise + soft - block) / (2 * soft));
          const incidence = flux < 1 ? Math.max(0, flux) : 1 + (flux - 1) * (sunset ? 0.24 : 0.33);
          d[k] = (sunset ? 0.054 : 0.235) + (sunset ? 0.946 : 0.765) * vis * incidence;
        }
      }
      diffuseLight(d, z, tmp, w, h, s, supported);

      // Smooth only the positive relief for the broad shadow that a clump
      // casts on neighbouring powder. Use the actual height above the bed,
      // so a piece down in a groove can't cast a shadow outside it.
      if (supported) {
        const r = Math.max(1, Math.round(1.12 * s));
        tmp.fill(0, 0, w * h);
        for (let y = 0; y < h; y++) {
          let i = (top + y) * W + left;
          for (let x = 0, k = y * w; x < w; x++, k++, i++) {
            if (heaps[i] <= 0) continue;
            const protrusion = clamp((z[k] - height[i]) / (1.45 * s));
            if (protrusion <= 0) continue;
            const a = k - Math.min(x, r),
              b = k + Math.min(w - 1 - x, r);
            const up = Math.min(y, r) * w,
              down = Math.min(h - 1 - y, r) * w;
            const q = 0.0625 * protrusion;
            tmp[k] += 4 * q;
            tmp[a] += 2 * q;
            tmp[b] += 2 * q;
            tmp[k - up] += 2 * q;
            tmp[k + down] += 2 * q;
            tmp[a - up] += q;
            tmp[b - up] += q;
            tmp[a + down] += q;
            tmp[b + down] += q;
          }
        }
      }
      const stepX = Math.round(2.4 * s * vx),
        stepY = Math.round(2.4 * s * vy);
      const step = stepX + w * stepY;
      const borderX = Math.abs(stepX) * 2,
        borderY = stepY * 2;

      const near = Math.max(1, Math.round(3.4 * s)),
        far = Math.max(1, Math.round(8.6 * s));
      let o = 0;
      for (let y = y0; y < y1; y++) {
        const v = y / H - 0.5,
          Y = y - top;
        const y0n = Math.min(Y, near) * w,
          y1n = Math.min(h - 1 - Y, near) * w;
        const y0f = Math.min(Y, far) * w,
          y1f = Math.min(h - 1 - Y, far) * w;
        let k = Y * w + x0 - left,
          i = y * W + x0;
        for (let x = x0; x < x1; x++, k++, i++) {
          const u = x / W - 0.5,
            X = x - left;
          const base = z[k],
            depth = cut[k];
          const loose = Math.min(1, heaps[i] / s);
          const mound = supported ? smooth(heaps[i] / (s * 1.12)) : 0;
          const rough = texture[i] / 112;
          const bare = supported ? 1 - smooth((height[i] / s - 0.14) / 1.15) : 0;
          const groundVariation = substrate[i] / 100;
          const shadeFactor = useShadow
            ? (projected[blue ? y * W + W - 1 - x : i] / 255) * (sunset || blue ? 1 : 0.57)
            : 0;
          // Sky occlusion uses the neighbourhood, not each crystal's normal.
          // The near field sets contact, the longer reach sees banks beyond it.
          const l = z[k - Math.min(X, near)] - base,
            r = z[k + Math.min(w - 1 - X, near)] - base;
          const a = z[k - y0n] - base,
            b = z[k + y1n] - base;
          const sides = (Math.max(0, l) + Math.max(0, r) + Math.max(0, a) + Math.max(0, b)) / near;
          const rim =
            (Math.max(0, z[k - y0f] - base) +
              Math.max(0, z[k + y1f] - base) +
              Math.max(0, z[k - Math.min(far, X)] - base) +
              Math.max(0, z[k + Math.min(far, w - 1 - X)] - base)) /
            far;
          const basin = 0.56 * sides + 0.44 * rim;
          const shade = basin / (basin + 3.25);
          const openSky =
            1 -
            (supported ? 0.36 : 0.33) * shade -
            (supported ? 0.135 : 0.182) * depth -
            (sunset ? 0.043 : 0.069) * shadeFactor;
          let ambient = 1 - 0.066 * u * u + 0.066 * v * v - 0.016 * v + drift[i] * 0.000125;
          let source = 1;
          if (sunset) {
            // The low sun enters from the upper left through a broad gap.
            // In shadow only the cool sky contributes to the surface tint.
            const bank = v - 0.37 * u - 0.09 * u * u;
            source = (0.28 + 0.72 * (1 - smooth((bank + 0.052) / 0.5))) * (0.963 - 0.109 * u - 0.06 * v);
            ambient *= 0.99 - 0.058 * u - 0.039 * v;
          } else if (blue) {
            // After sunset a wide band of brighter sky, not a point light,
            // lifts the upper right of the frame. Only weak local relief remains.
            const glow = smooth(0.57 + 0.57 * u - 0.67 * v);
            source = 0.28 + 0.64 * glow;
            ambient *= 0.94 + 0.101 * glow - 0.068 * v;
          } else {
            source = 1 - 0.051 * (u + v);
            ambient *= 0.991 + 0.041 * smooth((-v - 0.04) / 0.42);
          }
          const facing = ((r - l) * vx + (b - a) * vy) / (near * 2);
          const skylight =
            ambient * openSky + Math.max(-0.048, Math.min(0.032, facing * (sunset ? 0.015 : 0.079)));
          const key =
            source *
            (1 - shadeFactor * (sunset ? 0.73 : blue ? 0.42 : 0.49)) *
            ((sunset ? 0.18 : blue ? 0.39 : 0.16) + (sunset ? 0.82 : blue ? 0.61 : 0.84) * d[k]) *
            (1 - depth * 0.58);
          const g = grain[i] / 255 - 0.5;
          const grit = crumb[i] * 0.01;
          const scuffed = supported ? clamp(5 * depth + loose * 0.74) * (1 - depth) : 0;
          const textureStrength =
            rough * (1 - 0.7 * depth) + loose * (supported ? 0.37 : 0.87) + scuffed * 0.37;
          const detail =
            (g * 13 + grit * 5.7) * textureStrength +
            g * 4.5 +
            scuffed * (g * 8 + grit * 5 + chop[i] * 0.065);
          let t = 0,
            albedo = detail;
          if (supported) {
            // The optical column comes from the actual bed, including fallen
            // clumps. A bare pixel has no residual powder to light up.
            const q = base / s;
            const optical = q * extinction * Math.max(0.56, 1 + 0.1 * grit * textureStrength + 0.027 * loose);
            t = 1 / (1 + optical * (1.75 + 1.7 * optical));
            // Squeezing a final thin film into the substrate increases
            // transmission. Do not apply that response to untouched snow.
            t += smooth((depth - 0.23) / 0.56) * t * (1 - t) * (t - 0.32) * (1 - mound) * 0.82;
            // Bright high points on the lips are lit by a wide sky. Material
            // at the foot of a pile is shadowed, including inside a stroke.
            albedo *= 1 - 0.61 * mound;
            albedo += Math.min(0.7, q - 2.6) * 3.9 + smooth((q - 3.5) * 0.63) * 2.5 + loose * 1.4;
            if (X >= borderX && X < w - borderX && Y >= borderY && Y < h - borderY) {
              const rise = tmp[k + step] - tmp[k - step];
              const lip = Math.max(0, 0.59 * tmp[k - step] + 0.41 * tmp[k - 2 * step] - tmp[k]);
              albedo += (sunset ? 0.62 : blue ? 0.77 : 1) * (11.3 * rise - 16.4 * lip + 2.7 * tmp[k]);
            }
          }
          // A dry surface scatters broadly. On slush and crust a small part
          // of the sky reflects in the facets facing the light. Derive this
          // from slopes in the displaced surface, including the banks.
          let sheen = 0;
          if (powder) {
            albedo += 4.8 - detail * 0.39 + loose * 3.5 + depth * 6.4;
          } else if (wet || frozen) {
            const dx = (z[X + 1 < w ? k + 1 : k] - z[X ? k - 1 : k]) * 0.5;
            const dy = (z[Y + 1 < h ? k + w : k] - z[Y ? k - w : k]) * 0.5;
            const slope = dx * vx + dy * vy;
            const cross = dx * vy - dy * vx;
            const target = sunset ? 0.69 : 0.41;
            const miss = (slope - target) ** 2 + cross * cross;
            const micro = clamp(0.49 + 0.004 * chop[i] + 0.29 * grit + 0.32 * g);
            const reflected = source * (1 - shadeFactor) * (0.25 + 0.75 * d[k]);
            if (wet) {
              // Capillary water darkens compressed patches. On the cleared
              // bed a narrow sheen survives even where no powder is left.
              albedo += -3.1 - detail * 0.29 - 9 * depth + chop[i] * 0.042 - rough * 1.4;
              sheen = reflected * (micro * 52 / (1 + 23 * miss) ** 2 + t * (3 + 6 * micro));
            } else {
              albedo += -1.8 - detail * 0.54 + 0.039 * drift[i] + 1.7 * loose;
              const chips = clamp(0.13 + depth + loose);
              sheen = reflected * (0.4 + chips) * (34 + 66 * micro) / (1 + 62 * miss) ** 2;
            }
          }
          const weight = 1 - t;
          // The same sky and sun illuminate the exposed, darker support.
          const floor =
            (39 +
              this.data.baseTone +
              groundVariation * 15 +
              drift[i] * 0.17 +
              chop[i] * 0.145 +
              g * 16 +
              depth * (5 + drift[i] * 0.08 + chop[i] * 0.12 + grit * 9)) *
            (ambient * (1 - 0.34 * shade - 0.17 * shadeFactor)) *
            (1 - 0.28 * bare - 0.156 * depth);
          const glint = source * (1 - 0.94 * shadeFactor) * (0.26 + 0.74 * d[k]) * (1 - 0.58 * bare);
          pix[o++] =
            weight * (sky[0] * skylight + sun[0] * key + albedo) + sheen +
            t * (floor * (blue ? 0.75 : 0.97) + glint * (sunset ? 28 : blue ? 11 : 10));
          pix[o++] =
            weight * (sky[1] * skylight + sun[1] * key + albedo) + sheen * (sunset ? 0.8 : 1) +
            t * (floor * (blue ? 1.06 : 1.19) + glint * (sunset ? 16 : blue ? 14 : 11));
          pix[o++] =
            weight * (sky[2] * skylight + sun[2] * key + albedo) + sheen * (sunset ? 0.57 : 1) +
            t * (floor * (sunset ? 1.42 : 1.73 - 0.27 * bare) + glint * (sunset ? 8 : blue ? 17 : 13));
          pix[o++] = 255;
        }
      }
      if (blur) {
        // A modest point spread function across the lens, including the
        // broken edge of the exposed substrate. Pad partial redraws so a
        // sequence of short gestures is identical to rendering once.
        const cols = x1 - x0,
          rows = y1 - y0,
          jump = cols * 4;
        for (let row = 0; row < rows; row++) {
          const start = row * jump,
            end = start + jump;
          d.set(pix.subarray(start, end), 0);
          for (let at = 0; at < jump; at += 4) {
            const l = at >= 4 * blur ? at - 4 * blur : at,
              r = at + 4 * blur < jump ? at + 4 * blur : at;
            for (let c = 0; c < 3; c++)
              pix[start + at + c] = d[at + c] * center + (d[l + c] + d[r + c]) * tap;
          }
        }
        // Use row buffers for a linear, cache-friendly vertical pass.
        for (let y = 0; y < rows; y++) {
          const slot = (y % (blur + 1)) * jump,
            old = ((y - blur) % (blur + 1)) * jump;
          for (let i = 0; i < jump; i++) {
            const at = y * jump + i;
            d[slot + i] = pix[at];
            const upper = y < blur ? pix[at] : d[old + i],
              lower = y + blur < rows ? pix[at + blur * jump] : pix[at];
            pix[at] = center * pix[at] + tap * (upper + lower);
          }
        }
      }
      this.camera.record(image, x0, y0, crop, z, left, top, w, blank);
    }
  }
  window.Snow = Snow;
  Snow.lighting = lightData;
  window.snowRandom = rng;
})();
