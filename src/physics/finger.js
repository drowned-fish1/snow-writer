// The stylus or planned stroke specifies where the hand is TRYING to go.
// Positions, loads and times are stored; the moving pad and the bed are solved
// together again on replay. Lengths are backing-store pixels, time is seconds.
(() => {
  const clamp = (x, l, h) => Math.max(l, Math.min(x, h));
  const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  // Response of the moving contact patch. Values are relative to the
  // reference pad, not calibrated mechanical coefficients. A wet pad drags
  // an increasing load, while fine powder slips around both flanks.
  const response = {
    natural: { width: 1, spring: 135, damping: 1.79, follow: 0.42, shear: 1, slope: 1, roughness: 1 },
    powder: { width: 1.18, spring: 166, damping: 1.7, follow: 0.68, shear: 0.42, slope: 0.45, roughness: 0.8 },
    wet: { width: 1, spring: 94, damping: 1.93, follow: 0.23, shear: 2.5, slope: 1.41, roughness: 0.74 },
    frozen: { width: 0.8, spring: 104, damping: 1.79, follow: 0.42, shear: 2.1, slope: 1, roughness: 1.65 },
  };
  // Wind and thaw affect a patch much larger than a single grain. Interpolate
  // in bed coordinates so all strokes encounter the same changes in adhesion.
  function bondAt(a, b, seed) {
    let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ seed;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function coverAt(x, y, seed) {
    const u = (x + 0.39 * y) / 47,
      v = (y - 0.39 * x) / 34;
    const a = Math.floor(u),
      b = Math.floor(v);
    const tx = ease(u - a),
      ty = ease(v - b);
    const top = bondAt(a, b, seed) * (1 - tx) + bondAt(a + 1, b, seed) * tx;
    const bottom = bondAt(a, b + 1, seed) * (1 - tx) + bondAt(a + 1, b + 1, seed) * tx;
    return top + ty * (bottom - top);
  }
  function project(ctx, points, width, from = 0) {
    const m = ctx.getTransform();
    const radius = width * 0.5 * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
    const targets = [];
    for (let j = from; j < points.length; j++) {
      const [x, y, load, roll, t] = points[j];
      targets.push([m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f, load, roll || 0, t]);
    }
    return { radius, targets };
  }

  class Powder {
    constructor(w, h, unit, data) {
      this.w = w;
      this.h = h;
      this.unit = unit;
      this.field = data;
      this.bondSeed = (data.grain[0] << 16) ^ (data.grain[1] << 8) ^ data.grain[2];
      // All three columns are in length units. depth is the permanent drop of
      // the intact bed, packed is the pore space lost, heaps is mobile snow.
      this.depth = new Float32Array(w * h);
      this.packed = new Float32Array(w * h);
      this.heaps = new Float32Array(w * h);
      this.outflow = 0;
      this.packets = new Float32Array(4096);
      this.fragment = new Float32Array(1024);
      this.hand = null;
      this.dirty = null;
    }
    clear() {
      this.depth.fill(0);
      this.packed.fill(0);
      this.heaps.fill(0);
      this.dirty = null;
      this.hand = null;
      this.outflow = 0;
    }
    include(x, y, reach) {
      if (!this.dirty) this.dirty = [x - reach, y - reach, x + reach, y + reach];
      else {
        const b = this.dirty;
        b[0] = Math.min(b[0], x - reach);
        b[1] = Math.min(b[1], y - reach);
        b[2] = Math.max(b[2], x + reach);
        b[3] = Math.max(b[3], y + reach);
      }
    }

    // A fragment has a finite volume, an irregular fracture surface and a
    // preferred direction of shear. Normalize before clipping to the bed, so
    // the part that slides over an edge is accounted for as outflow.
    deposit(x, y, vx, vy, radius, amount, stretch) {
      if (amount <= 0) return;
      const { w, h, heaps, field } = this;
      const shard = field.material === 'frozen';
      const size = Math.ceil(radius * Math.max(stretch, 1) * 1.32);
      const side = 2 * size + 1;
      if (this.fragment.length < side * side) this.fragment = new Float32Array(side * side);
      const shape = this.fragment;
      const left = Math.floor(x) - size,
        top = Math.floor(y) - size;
      const inv = 1 / radius;
      let total = 0,
        k = 0;
      for (let row = 0; row < side; row++) {
        const b = top + row,
          dy = (b + 0.5 - y) * inv;
        for (let col = 0; col < side; col++, k++) {
          const a = left + col,
            dx = (a + 0.5 - x) * inv,
            i = b * w + a;
          const u = (dx * vx + dy * vy) / stretch,
            v = dy * vx - dx * vy;
          let d = 1 - u * u - v * v;
          // A chip of crust retains its faces instead of rounding as it rolls.
          if (shard)
            d = 1 - Math.max(Math.abs(u + 0.24 * v), Math.abs(v - 0.21 * u), 0.74 * Math.abs(u - v));
          if (d > -0.53 && a >= 0 && b >= 0 && a < w && b < h) {
            const irregularity = clamp(
              field.chop[i] * 0.0056 + field.crumb[i] * 0.0043 + (field.grain[i] / 255 - 0.5) * 0.31,
              -0.53,
              0.53,
            );
            d += irregularity * (shard ? 0.4 : 1);
          }
          shape[k] = d > 0 ? (shard ? 0.57 + 0.43 * d : Math.sqrt(d) * (0.71 + 0.29 * d)) : 0;
          total += shape[k];
        }
      }
      this.include(x, y, size + 3);
      if (!total) {
        const a = Math.floor(x),
          b = Math.floor(y);
        if (a >= 0 && b >= 0 && a < w && b < h) heaps[b * w + a] += amount;
        else this.outflow += amount;
        return;
      }
      const factor = amount / total;
      k = 0;
      for (let row = 0; row < side; row++) {
        const b = top + row;
        for (let col = 0; col < side; col++, k++) {
          if (!shape[k]) continue;
          const a = left + col,
            mass = shape[k] * factor;
          if (a < 0 || b < 0 || a >= w || b >= h) this.outflow += mass;
          else heaps[b * w + a] += mass;
        }
      }
    }

    // A portion of the ploughed layer sticks together at the leading edge.
    // It breaks off on turns, when the load grows too large, or on release.
    // A fragment retains some of the incoming momentum when the pad turns.
    shed(f, final, turn = 0) {
      const mass = f.carried;
      if (mass <= 0) return;
      const { w, h, field, unit } = this;
      const lag = final ? 0.12 : 0.36;
      const x = f.x + lag * (f.centroidX / mass - f.x),
        y = f.y + lag * (f.centroidY / mass - f.y);
      const len = Math.hypot(f.dirX, f.dirY);
      const ux = len > 1e-5 ? f.dirX / len : Math.cos(f.roll * 2),
        uy = len > 1e-5 ? f.dirY / len : Math.sin(f.roll * 2);
      const at = (a, b) => clamp(Math.floor(b), 0, h - 1) * w + clamp(Math.floor(a), 0, w - 1);
      const i = at(x, y);
      const noise = field.grain[i] / 255;
      const radius = f.contactWidth / mass;
      const bias = f.roll * 0.71 - 1.3 * turn + 0.005 * field.drift[i] + 0.002 * field.chop[i];
      const side = bias + noise < 0.5 ? -1 : 1;
      const nx = -uy * side,
        ny = ux * side;
      const j = at(x + nx * radius * 1.4, y + ny * radius * 1.4);
      const lateral = field.grain[j] / 255;
      const slump = ease(
        0.27 +
          0.74 * lateral -
          0.006 * field.chop[j] +
          (0.22 * this.depth[j]) / (field.supported ? field.height[j] + 0.2 * unit : f.r),
      );
      let spread = 1.78 + 0.87 * noise;
      if (field.material === 'frozen') spread = 0.76 + noise * 0.5;
      if (field.material === 'wet') spread = 0.84 + noise * 0.4;
      if (field.material === 'powder') spread = 3.7 + noise;
      const size = Math.max(1.05 * unit, Math.cbrt(mass * spread));
      const offset = radius * (1.28 - 0.31 * slump) + size * (0.31 + 0.47 * noise);
      const shift = final ? radius * (0.58 + 0.61 * lateral) : radius * (0.28 - 0.69 * lateral);
      const mainX = x + nx * offset + ux * shift,
        mainY = y + ny * offset + uy * shift;
      // Test the two flanks of the swept strip. If a previously cut trench
      // runs into it, the bank loses support at the intersection. Part of
      // the same carried mass can slide across the freshly cleared floor.
      let supportLoss = 0,
        fallX = 0,
        fallY = 0,
        fallSide = 0;
      for (let dir = -1; dir <= 1; dir += 2) {
        for (let t = -1.25; t <= 1.25; t += 0.5) {
          const cx = x + t * radius * ux,
            cy = y + t * radius * uy;
          const probe = at(cx + dir * nx * radius * 1.55, cy + dir * ny * radius * 1.55);
          const layer = field.supported ? field.height[probe] + 0.13 * unit : f.r;
          const lack = (this.depth[probe] - 0.62 * this.heaps[probe]) / layer - 0.08 * Math.abs(t);
          if (lack > supportLoss) {
            supportLoss = lack;
            fallX = cx;
            fallY = cy;
            fallSide = dir;
          }
        }
      }
      const collapse = ease((supportLoss - 0.45) / 0.37);
      const inner = 0.055 * ease((slump - 0.87) / 0.13) * (1 - collapse);
      const slide = collapse * (0.11 + 0.12 * lateral);
      const split = field.material === 'wet' ? 0.065 + 0.13 * lateral : 0.11 + 0.25 * lateral;
      const chip = field.material === 'wet' ? 0.038 : 0.055 + 0.085 * noise;
      this.deposit(
        mainX,
        mainY,
        ux,
        uy,
        size,
        mass * (1 - split - inner - slide - chip),
        1.09 + noise * 0.69,
      );
      this.deposit(
        mainX + ux * size * (0.6 + lateral) - nx * size * 0.33,
        mainY + uy * size * (0.6 + lateral) - ny * size * 0.33,
        nx,
        ny,
        size * (0.46 + 0.21 * noise),
        mass * split,
        1.22,
      );
      this.deposit(
        mainX - ux * size * (0.77 + noise) + nx * size * (lateral - 0.27),
        mainY - uy * size * (0.77 + noise) + ny * size * (lateral - 0.27),
        ux,
        uy,
        size * 0.41,
        mass * chip,
        1.18 + 0.6 * lateral,
      );
      // Part of the unsupported lip breaks off the bank. The rest stays
      // above the cut. Both are mobile if another finger stroke crosses.
      const toe = radius * (1.48 - 0.92 * slump);
      this.deposit(
        x + nx * toe - ux * 0.55 * radius,
        y + ny * toe - uy * 0.55 * radius,
        nx,
        ny,
        Math.max(0.93 * unit, size * (0.112 + 0.218 * slump)),
        mass * inner,
        1.29,
      );
      if (slide > 0) {
        const len = radius * (0.08 + 0.61 * noise) * fallSide;
        const flake = Math.max(0.94 * unit, Math.cbrt(mass * slide * 0.66));
        this.deposit(fallX + nx * len, fallY + ny * len, nx, ny, flake, mass * slide * 0.77, 1.61);
        this.deposit(
          fallX + nx * len * 0.26 + ux * flake,
          fallY + ny * len * 0.26 + uy * flake,
          ux,
          uy,
          flake * 0.58,
          mass * slide * 0.23,
          1.26,
        );
      }
      f.carried = f.centroidX = f.centroidY = f.dirX = f.dirY = f.contactWidth = 0;
      f.sweep = 0;
    }

    // Mobile material only. If a pile is too steep, transfer the excess to
    // its downhill neighbours, including a previous trench. Never level the
    // compacted floor. Alternate sweep direction to avoid a preferred slope.
    relax(x, y, reach, passes, spacing = 1) {
      const { w, h, depth, heaps } = this;
      const { height, chop } = this.field;
      const slope = (response[this.field.material] || response.natural).slope;
      const left = Math.max(spacing, Math.floor(x - reach)),
        right = Math.min(w - 1 - spacing, Math.ceil(x + reach));
      const top = Math.max(spacing, Math.floor(y - reach)),
        bottom = Math.min(h - 1 - spacing, Math.ceil(y + reach));
      const dy = spacing * w;
      for (let p = 0; p < passes; p++) {
        const rev = (p + this.iteration) & 1,
          step = rev ? -1 : 1;
        for (let row = top; row <= bottom; row++) {
          const v = rev ? bottom + top - row : row;
          let i = v * w + (rev ? right : left);
          for (let u = left; u <= right; u++, i += step) {
            const free = heaps[i];
            if (free < 0.025) continue;
            const z = height[i] + free - depth[i];
            const cohesion = this.field.supported ? clamp(0.43 + 0.007 * chop[i], 0.04, 0.83) : 0;
            const limit = spacing * slope * (0.78 + chop[i] * 0.004 + cohesion) + Math.min(0.35, free * 0.026);
            const diff = z - limit;
            const a = Math.max(0, diff - height[i - spacing] - heaps[i - spacing] + depth[i - spacing]);
            const b = Math.max(0, diff - height[i + spacing] - heaps[i + spacing] + depth[i + spacing]);
            const c = Math.max(0, diff - height[i - dy] - heaps[i - dy] + depth[i - dy]);
            const d = Math.max(0, diff - height[i + dy] - heaps[i + dy] + depth[i + dy]);
            const excess = a + b + c + d;
            if (excess < 0.001) continue;
            const amount = Math.min(free, excess * (spacing === 1 ? 0.218 : 0.142));
            const q = amount / excess;
            heaps[i] -= amount;
            heaps[i - spacing] += a * q;
            heaps[i + spacing] += b * q;
            heaps[i - dy] += c * q;
            heaps[i + dy] += d * q;
          }
        }
      }
    }

    // A tilted, compliant ellipsoid moving through a crushable layer. Contact
    // is unilateral. The surface can resist the tip, but it cannot pull on it.
    contact(f, final = false) {
      const { w, h, unit, heaps, depth, packed } = this;
      const { height, drift, crumb, chop, supported, material } = this.field;
      const frozen = material === 'frozen', wet = material === 'wet', powder = material === 'powder';
      const pad = response[material] || response.natural;
      const { x, y, r, sink, roll } = f;
      const sx = x - f.lastX,
        sy = y - f.lastY,
        length = Math.hypot(sx, sy);
      const pushed = Math.min(1, length / (0.135 * r));
      const ux = sx / (length || 1),
        uy = sy / (length || 1);
      const R = r * (0.978 + 0.095 * clamp(sink / r, 0, 1.35)) * pad.width;
      // The soft shoulder of a real fingertip presses the upper grains over
      // a wider area than the portion of the pad that reaches the support.
      let skirt = supported ? 1 + Math.min(2.44, 0.86 + (5.9 * unit) / R) : 1;
      if (frozen) skirt = 1.34;
      if (wet) skirt = Math.min(2.06, skirt);
      const stride = R * Math.max(1.38, skirt * 1.2) + 1;
      const u0 = Math.max(0, Math.floor(x - stride)),
        u1 = Math.min(w, Math.ceil(x + stride));
      const v0 = Math.max(0, Math.floor(y - stride)),
        v1 = Math.min(h, Math.ceil(y + stride));
      const bx = clamp(Math.round(x), 0, w - 1),
        by = clamp(Math.round(y), 0, h - 1);
      const mid = by * w + bx;
      const local = height[mid];
      const gap = local - f.datum;
      f.datum += gap * Math.min(1, length / (r * 1.35) + 0.04);
      const base = f.datum - sink;
      const inv = 1 / R;
      const cap = clamp(((local - base) * inv) / 1.03, 0, 1);
      const lip = supported ? Math.sqrt(cap * (2 - cap)) : 1;
      // The editor can show the current contact size, even when a stationary
      // pointer pushes through the crust without sending another move event.
      f.contactScale = (R / r) * Math.sqrt(cap * (2 - cap));
      const zone = coverAt(x / unit, y / unit, this.bondSeed);
      const localBond = ease((zone - 0.33 + drift[mid] * 0.0015 + chop[mid] * 0.00065) / 0.325);
      const cohesion = wet ? 0.58 + 0.42 * localBond : powder ? 0.18 * localBond : localBond;
      let bonding = supported ? 0.27 + 0.66 * Math.sqrt(cohesion) : 0.12 + 0.3 * cohesion;
      if (frozen) bonding = 0.77 + 0.2 * cohesion;
      if (powder) bonding = 0.04 + 0.11 * localBond;
      if (wet) bonding = 0.79 + 0.19 * localBond;
      // Test the undisturbed leading edge before the pad erases the evidence
      // of an older furrow. An unsupported front can break well below capacity.
      const ahead = clamp(Math.floor(y + uy * R), 0, h - 1) * w + clamp(Math.floor(x + ux * R), 0, w - 1);
      const crossing = depth[ahead] - heaps[ahead] > (supported ? 0.64 * height[ahead] : 0.55 * r);
      let pickup = 0;
      const tilt = 0.29 + 0.4 * roll,
        co = Math.cos(tilt),
        si = Math.sin(tilt);
      const speed = Math.hypot(f.vx, f.vy);
      const carry = pushed * ((supported ? 0.52 : 0.12) + (0.14 * speed) / (speed + 27 * r));
      const lift = clamp(sink / r, 0, 1);
      const area = 1 / (Math.PI * r * r);
      const capacity = (u1 - u0) * (v1 - v0) * 3;
      if (capacity > this.packets.length) this.packets = new Float32Array(capacity);
      const packets = this.packets;
      let write = 0;
      const preload = Math.min(0.28, heaps[mid] * inv * 0.19);
      let forceX = 0,
        forceY = 0,
        resistance = 0,
        contactArea = 0;
      this.include(x, y, Math.max(stride, 2.55 * r) + 7);
      for (let v = v0; v < v1; v++) {
        const dy = (v + 0.5 - y) * inv;
        for (let u = u0, i = v * w + u; u < u1; u++, i++) {
          const dx = (u + 0.5 - x) * inv;
          const along = dx * si + dy * co,
            across = dx * co - dy * si;
          const n2 = across * across + along * along * 0.775;
          if (supported && lift > 0 && n2 < skirt * skirt && height[i] > 0 && (!frozen || f.broken)) {
            const compaction = clamp(
              0.22 + 0.0014 * chop[i] + 0.0012 * drift[i] - 0.039 * along,
              0.055,
              0.408,
            );
            // Away from the rigid stop, the flank drags the upper crust
            // sideways while compressing the powder directly underneath.
            const flake = pushed * ease(n2 * 0.76) * cohesion * clamp(0.232 + 0.0018 * chop[i], 0, 0.37);
            const target = height[i] * (compaction * 0.5 + flake) * lift * ease(1 - n2 / (skirt * skirt));
            if (depth[i] < target) {
              const displaced = ((target - depth[i]) * flake) / (compaction * 0.5 + flake);
              packed[i] += target - depth[i] - displaced;
              pickup += displaced;
              depth[i] = target;
            }
          }
          if (n2 > 1.37) continue;
          // Uneven yield at the boundary, with a smoother compressed floor.
          const resistanceNoise = drift[i] * 0.00154 + chop[i] * 0.00232 + crumb[i] * 0.00071;
          const radial = n2 * (1 + resistanceNoise * (0.32 + 0.98 * n2) * pad.roughness);
          if (radial >= 1) continue;
          const rawFloor =
            base +
            R * (1.03 * (1 - Math.sqrt(1 - radial)) + 0.086 * roll * across) +
            unit * (chop[i] * 0.0045 + crumb[i] * 0.0021);
          // On a thin covering the finger flattens against the rigid support.
          // Clusters trapped in the contact patch can crumble on a later pass.
          let floor = rawFloor;
          if (supported) {
            const stick = crumb[i] * 0.0063 + chop[i] * 0.0083 + drift[i] * 0.0036;
            // A dusting of dry grains at the bottom survives a light pass.
            // Greater pressure or another stroke clears this film.
            const residue = powder
              ? unit * Math.max(0, 0.65 + 0.27 * stick - 0.36 * f.load - 0.067 * packed[i] / unit)
              : unit * Math.max(0, stick - 0.24 - 0.21 * f.load - (0.115 * packed[i]) / unit);
            floor = Math.max(rawFloor, residue);
          }
          const snowTop = height[i] - depth[i] + heaps[i];
          const overlap = snowTop - floor;
          if (overlap <= 0) continue;

          const loose = Math.min(heaps[i], overlap);
          const intact = overlap - loose;
          const hard = packed[i] / (packed[i] + (supported ? 0.29 * unit : 0.58 * r));
          // Dry powder closes its pores under load. A bonded crust fractures
          // instead, sending much more of the same cut to the leading edge.
          const fracture = clamp(
            0.47 + 0.18 * hard + 0.15 * carry - resistanceNoise * 0.52 + 0.047 * along,
            0.2,
            0.83,
          );
          let crush = supported ? 0.985 - 1.04 * cohesion * fracture : 0.92 - 0.69 * cohesion * fracture;
          // Harder patches separate in plates. In weaker patches the crust
          // crumbles in place and leaves little material along the edge.
          if (frozen) crush = f.broken ? 0.88 - localBond * (0.35 + 0.35 * fracture) : 0.88;
          if (powder) crush = 0.91 - 0.18 * fracture;
          if (wet) crush = 0.56 - (0.18 + 0.29 * localBond) * fracture;
          const crushed = crush * intact;
          const squeezed = loose * (0.046 + 0.12 * (1 - cohesion));
          const stuck = bonding * (intact - crushed + 0.74 * (loose - squeezed));
          const moving = intact - crushed + loose - squeezed - stuck;
          pickup += stuck;
          depth[i] += intact;
          packed[i] += crushed + squeezed;
          heaps[i] -= loose;

          // Normal force and lateral shear feed back into the next step.
          const stress = (intact * (0.95 + hard) + loose * 0.34) / r;
          forceX += stress * dx;
          forceY += stress * dy;
          resistance += stress;
          contactArea += 1 + hard * 0.44;
          if (moving <= 0) continue;
          // Move this exact packet to the edge of the contact patch. It can
          // be caught by the next step and pushed on, or spill to either side.
          const side = dy * ux - dx * uy;
          const slide =
            (0.15 * roll +
              0.95 * resistanceNoise +
              side * 0.49 +
              0.18 * Math.sign(side) +
              (supported ? 0.55 * roll + 0.0039 * drift[mid] : 0)) *
            pushed;
          let tx = dx + ux * carry - uy * slide,
            ty = dy + uy * carry + ux * slide;
          if (tx * tx + ty * ty < 1e-7) {
            tx = 0.74;
            ty = 0.66;
          }
          const lateral = tx * co - ty * si,
            longitudinal = tx * si + ty * co;
          const reach =
            (R *
              ((supported ? Math.max(0.48, lip) + 0.12 : 1.09) +
                (supported ? Math.min(0.32, (1.32 * unit) / R) : 0) +
                0.155 * lift +
                0.29 * chop[i] * 0.01 +
                0.215 * drift[i] * 0.01 +
                preload +
                0.175 * crumb[i] * 0.01 +
                0.106 * (this.field.grain[i] / 255 - 0.5))) /
            Math.sqrt(lateral * lateral + 0.775 * longitudinal * longitudinal);
          // Small groups of adjacent grains in the yield zone break off and
          // travel together, piling up on the leading side of the finger.
          let px = x + tx * reach - 0.5,
            py = y + ty * reach - 0.5;
          if (supported) {
            const deflect = clamp((0.0071 * chop[mid] + 0.0046 * drift[mid]) * 0.83, -0.55, 0.53) * R;
            const shear = clamp(0.008 * drift[mid] + 0.009 * chop[mid], -0.58, 0.58) * R;
            px += ux * deflect - uy * shear;
            py += uy * deflect + ux * shear;
          }
          packets[write++] = px;
          packets[write++] = py;
          packets[write++] = moving;
        }
      }
      // Deposit only after the sweep. Doing it inline would allow material
      // landing ahead of the scanline to be pushed twice in the same step.
      for (let q = 0; q < write; q += 3) {
        const px = packets[q],
          py = packets[q + 1],
          moving = packets[q + 2];
        const ix = Math.floor(px),
          iy = Math.floor(py);
        if (ix < 1 || iy < 1 || ix + 2 >= w || iy + 2 >= h) {
          this.outflow += moving;
        } else {
          const dest = iy * w + ix,
            fx = px - ix,
            fy = py - iy;
          heaps[dest] += moving * (1 - fx) * (1 - fy);
          heaps[dest + 1] += moving * fx * (1 - fy);
          heaps[dest + w] += moving * (1 - fx) * fy;
          heaps[dest + w + 1] += moving * fx * fy;
        }
      }
      f.reaction = clamp((resistance * 1.55 + contactArea * 0.117) * area, 0, 0.43);
      f.dragX = clamp(forceX * area * 1.27, -0.25, 0.25);
      f.dragY = clamp(forceY * area * 1.27, -0.25, 0.25);
      f.lastX = x;
      f.lastY = y;
      f.lastZ = sink;
      f.accum += length;
      if (pickup > 0 || f.carried > 0) {
        const len = Math.hypot(f.dirX, f.dirY);
        const turn = len && length ? (f.dirX * uy - f.dirY * ux) / len : 0;
        const corner = len && length && ux * f.dirX + uy * f.dirY < 0.68 * len;
        if (pickup > 0) {
          if (f.carried === 0) {
            const scale = supported ? unit : 0.37 * r;
            const strength = bondAt(Math.floor(x / unit), Math.floor(y / unit), this.bondSeed);
            f.release = r * r * scale * (4.6 + 13.8 * strength);
            f.runout = r * (4.3 + 5.8 * strength);
            if (frozen) {
              f.release *= 0.18 + 0.22 * localBond;
              f.runout *= 0.35 + 0.29 * localBond;
            } else if (wet) {
              f.release *= 1.48;
              f.runout *= 1.57;
            } else if (powder) {
              f.release *= 0.14;
              f.runout *= 0.24;
            }
          }
          f.carried += pickup;
          f.centroidX += x * pickup;
          f.centroidY += y * pickup;
          f.dirX += ux * pickup;
          f.dirY += uy * pickup;
          f.contactWidth += R * Math.max(0.48, lip) * pickup;
        }
        // Even a lightly loaded fragment weathers away with sliding distance.
        // Use its initial bond strength instead of a fixed spacing along a line.
        f.sweep += length;
        if (
          final ||
          f.carried > f.release * (0.53 + 0.61 * cohesion) ||
          (f.sweep > 0.53 * r && (corner || (crossing && !f.crossing))) ||
          f.sweep > f.runout
        )
          this.shed(f, final, turn);
        f.crossing = crossing;
      }
      if (final || f.accum > 0.62 * r) {
        const spacing = Math.round(r * 0.18);
        if (spacing > 1) this.relax(x, y, 2.26 * r + 3, final ? 4 : 2, spacing);
        this.relax(x, y, 2.22 * r + 3, final ? 6 : 2);
        this.iteration++;
        f.accum = 0;
      }
    }

    begin(radius, first) {
      const [x, y, load, roll, t] = first;
      const r = Math.max(1, radius);
      this.iteration = 0;
      const idx = clamp(Math.floor(y), 0, this.h - 1) * this.w + clamp(Math.floor(x), 0, this.w - 1);
      this.hand = {
        r,
        x,
        y,
        lastX: x,
        lastY: y,
        lastZ: -0.14 * r,
        datum: this.field.height[idx],
        sink: -0.14 * r,
        vx: 0,
        vy: 0,
        vz: 0,
        roll,
        accum: 0,
        carried: 0,
        centroidX: 0,
        centroidY: 0,
        dirX: 0,
        dirY: 0,
        contactWidth: 0,
        sweep: 0,
        release: 0,
        runout: 0,
        crossing: false,
        broken: false,
        dragX: 0,
        dragY: 0,
        reaction: 0,
        load,
        target: [x, y, load, roll, t],
      };
      if (load > 0) this.advance(first, 0.029);
    }

    // Probe ahead of the pad so the scratch under the finger cannot break
    // its own crust on the next step. Older scratches weaken a second pass.
    crust(f, load, speed, pull) {
      const { w, h, unit, field } = this;
      const lead = (1.06 * f.r) / Math.max(speed, f.r);
      const x = clamp(Math.floor(f.x + lead * f.vx), 0, w - 1);
      const y = clamp(Math.floor(f.y + lead * f.vy), 0, h - 1);
      const i = x + w * y;
      const layer = field.supported ? field.height[i] + 0.15 * unit : f.r;
      const damage = ease((this.depth[i] - this.heaps[i]) / (0.28 * layer));
      const bond = coverAt(2.6 * x / unit, 2.6 * y / unit, this.bondSeed);
      const yieldLoad = 0.436 + 0.16 * bond + 0.00077 * field.chop[i] - 0.29 * damage;
      const push = load - 0.5 * pull - 0.12 * f.reaction;
      // A propagating fracture requires less force than the initial break.
      f.broken = push > yieldLoad - (f.broken ? 0.115 : 0);
      if (!f.broken) {
        const skin = field.supported ? Math.min(f.datum, f.r * 0.68) : f.r * 0.44;
        return skin * clamp(0.86 * push - 0.048, -0.13, 0.44);
      }
      if (!field.supported) return f.r * (push * 0.95 - 0.14);
      return f.datum * clamp(1.93 * push, 0, 1) + f.r * clamp(0.41 * push - 0.162, -0.1, 0.38);
    }

    // Damped spring attached to the hand in all three axes. Limit both the
    // time step and the travel per step so even a very fast swipe is swept.
    advance(target, seconds) {
      const f = this.hand,
        r = f.r;
      const [x0, y0, p0, a0] = f.target;
      const [x, y, p, a] = target;
      const { material, supported } = this.field;
      const pad = response[material] || response.natural;
      const frozen = material === 'frozen', wet = material === 'wet', powder = material === 'powder';
      const len = Math.hypot(x - x0, y - y0);
      const dt = Math.max(len / (r * 175), clamp(seconds || 0, 0.001, 0.15));
      const count = Math.max(1, Math.ceil(dt / 0.0038), Math.ceil(len / (r * 0.22)));
      const h = dt / count,
        vxTarget = (x - x0) / dt,
        vyTarget = (y - y0) / dt;
      for (let j = 1; j <= count; j++) {
        const u = j / count;
        const fx = x0 + (x - x0) * u,
          fy = y0 + (y - y0) * u,
          load = p0 + (p - p0) * u;
        f.roll += (a0 + (a - a0) * u - f.roll) * Math.min(1, 48 * h);
        const burden = wet && f.release ? Math.min(1, f.carried / f.release) : 0;
        const k = frozen && f.broken ? 145 : pad.spring - 16 * burden,
          damp = pad.damping * k;
        const shear = pad.shear * r;
        const ax = (fx - f.x - f.dragX * shear) * k * k - damp * (f.vx - pad.follow * vxTarget);
        const ay = (fy - f.y - f.dragY * shear) * k * k - damp * (f.vy - pad.follow * vyTarget);
        f.vx += ax * h;
        f.vy += ay * h;
        const speed = Math.hypot(f.vx, f.vy);
        const pull = Math.min(0.215, speed / (r * 420));
        let demand = r * (load * 1.22 - 0.068 - f.reaction - pull * 0.74);
        if (frozen) demand = this.crust(f, load, speed, pull);
        else if (powder) {
          const push = load - 0.23 * f.reaction - 0.18 * pull;
          demand = supported
            ? f.datum * clamp(push * 2.12, 0, 1) + r * clamp(0.51 * push - 0.133, -0.18, 0.56)
            : r * (1.53 * push - 0.03);
        } else if (wet) {
          const push = load - 0.69 * f.reaction - 0.65 * pull - 0.045 * burden;
          demand = supported
            ? f.datum * clamp(push * 1.47, 0, 1) + r * clamp(0.55 * push - 0.204, -0.036, 0.49)
            : r * (1.09 * push - 0.05);
        } else if (supported) {
          // First cross the porous layer, then turn vertical overtravel into
          // pad compression. Only the soft tip can deform below the datum.
          const push = load - f.reaction * 0.66 - pull * 0.47;
          const compression = push < 0.5 ? 0.28 * push - 0.075 : 0.46 * push - 0.165;
          demand = f.datum * clamp(push * 1.62, 0, 1) + r * clamp(compression, -0.25, 0.58);
        }
        const az = 115 * 115 * (demand - f.sink) - 192 * f.vz;
        f.vz += az * h;
        f.sink = clamp(f.sink + h * f.vz, -0.38 * r, this.field.supported ? f.datum + 0.58 * r : 1.33 * r);
        const dx = h * f.vx,
          dy = h * f.vy;
        const parts = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (r * 0.215)));
        for (let n = 0; n < parts; n++) {
          f.x += dx / parts;
          f.y += dy / parts;
          f.load = load;
          if (Math.hypot(f.lastX - f.x, f.lastY - f.y) > 0.19 * r || Math.abs(f.sink - f.lastZ) > 0.108 * r)
            this.contact(f);
        }
      }
      f.target = target;
    }
    feed({ targets, radius }, first, finished) {
      if (!targets.length) return;
      if (first) this.begin(radius, targets[0]);
      const f = this.hand;
      for (let j = first ? 1 : 0; j < targets.length; j++) {
        const b = targets[j];
        this.advance(b, (b[4] - f.target[4]) * 0.001);
      }
      if (finished) {
        const [x, y, p, roll, t] = f.target;
        this.advance([x, y, 0, roll, t + 33], 0.033);
        this.contact(f, true);
      }
    }
    stroke(ctx, points, width, from, done) {
      this.feed(project(ctx, points, width, from), from === 0, done);
    }
    erase(ctx, points, width, from) {
      const m = ctx.getTransform(),
        r = width * 0.5 * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
      const { w, h, depth, heaps, packed } = this;
      const pixel = ([x, y]) => [x * m.a + y * m.c + m.e, x * m.b + y * m.d + m.f];
      let [x, y] = pixel(points[Math.max(0, from - 1)]);
      for (let j = from; j < points.length; j++) {
        const [bx, by] = pixel(points[j]),
          dx = bx - x,
          dy = by - y;
        const norm = 1 / (dx * dx + dy * dy || 1);
        const span = r + Math.min(9 * this.unit, r * 0.35);
        const u0 = Math.max(0, Math.floor(Math.min(x, bx) - span)),
          u1 = Math.min(w, Math.ceil(Math.max(x, bx) + span));
        const v0 = Math.max(0, Math.floor(Math.min(y, by) - span)),
          v1 = Math.min(h, Math.ceil(Math.max(y, by) + span));
        for (let v = v0; v < v1; v++) {
          let i = v * w + u0;
          for (let u = u0; u < u1; u++, i++) {
            const X = u + 0.5 - x,
              Y = v + 0.5 - y;
            const t = clamp((dx * X + dy * Y) * norm, 0, 1);
            const d2 = (X - t * dx) ** 2 + (Y - t * dy) ** 2;
            if (d2 < span * span) heaps[i] = 0;
            if (d2 < r * r) {
              const k = ease((d2 / (r * r) - 0.69) / 0.31);
              depth[i] *= k;
              packed[i] = 0;
            }
          }
        }
        x = bx;
        y = by;
      }
    }
  }

  function draw(ctx, points, width, from = 0, done = true) {
    if (ctx.powder) {
      ctx.powder.stroke(ctx, points, width, from, done);
    } else {
      // Lightweight silhouette while a text block is being positioned.
      if (points.length === 1) {
        ctx.beginPath();
        ctx.arc(...points[0].slice(0, 2), width * 0.46, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let j = 1; j < points.length; j++) {
        const a = points[j - 1],
          b = points[j];
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.lineWidth = width * (0.26 + 0.87 * Math.sqrt((a[2] + b[2]) * 0.5));
        ctx.stroke();
      }
    }
  }

  function script(ctx, source, width, seed, subtle = false) {
    for (const targets of planWriting(source, width, seed, subtle)) draw(ctx, targets, width);
  }
  window.SnowFinger = { Powder, draw, script, project };
})();
