// Motor targets only. Each stroke has its own clock, including touchdown and
// release. The contact solver, not this planner, determines the imprint.
(() => {
  const range = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const cache = new Map();

  function split(source) {
    if (Array.isArray(source)) return source;
    if (!source) return [];
    if (!cache.has(source)) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const paths = source
        .trim()
        .split(/(?=M)/)
        .filter(Boolean)
        .map((d) => {
          svg.setAttribute('d', d);
          const length = svg.getTotalLength();
          const n = Math.max(3, Math.ceil(length / 1.25));
          return Array.from({ length: n + 1 }, (_, i) => {
            const { x, y } = svg.getPointAtLength((length * i) / n);
            return [x, y];
          });
        });
      if (cache.size >= 180) cache.delete(cache.keys().next().value);
      cache.set(source, paths);
    }
    return cache.get(source);
  }

  // The same hand reaches nearby targets with similar position errors.
  // A smooth field shared by all pen lifts keeps stroke joins together.
  function reach(noise) {
    const field = Array.from({ length: 36 }, noise);
    const blend = (a, b, c, d, t) =>
      ((1 - t) ** 3 * a +
        (3 * t * t * t - 6 * t * t + 4) * b +
        (1 + 3 * t + 3 * t * t - 3 * t * t * t) * c +
        t ** 3 * d) /
      6;
    return (x, y) => {
      const u = range((x + 10) / 40, 0, 3),
        v = range((y + 10) / 40, 0, 3);
      const col = Math.min(2, Math.floor(u)),
        line = Math.min(2, Math.floor(v));
      const k = col + 6 * line;
      const row = (i) => blend(field[i], field[i + 1], field[i + 2], field[i + 3], u - col);
      return blend(row(k), row(k + 6), row(k + 12), row(k + 18), v - line);
    };
  }

  // Uniform arc length sampling for both sparse glyph skeletons and curves.
  function resample(input) {
    let length = 0;
    const distances = [0];
    for (let i = 1; i < input.length; i++) {
      length += distance(input[i - 1], input[i]);
      distances.push(length);
    }
    if (length < 0.001) return { points: [input[0], input[0]], length: 0.001 };
    const n = Math.max(8, Math.ceil(length / 1.55));
    let k = 1;
    const points = Array.from({ length: n + 1 }, (_, i) => {
      const target = (i * length) / n;
      while (k < input.length - 1 && distances[k] <= target) k++;
      const t = (target - distances[k - 1]) / (distances[k] - distances[k - 1] || 1);
      const a = input[k - 1],
        b = input[k];
      return [mix(a[0], b[0], t), mix(a[1], b[1], t)];
    });
    return { points, length };
  }

  // Irregularly spaced corrections of the wrist and supporting arm, with
  // continuous velocity at each correction. No periodic path modulation.
  function drift(length, step, noise) {
    const knots = [0],
      offsets = [noise()];
    while (knots.at(-1) < length) {
      knots.push(knots.at(-1) + step * (1 + 0.37 * noise()));
      offsets.push(noise());
    }
    let i = 0;
    return (s) => {
      while (i + 2 < knots.length && s > knots[i + 1]) i++;
      const t = (s - knots[i]) / (knots[i + 1] - knots[i]);
      return mix(offsets[i], offsets[i + 1], t * t * (3 - 2 * t));
    };
  }
  function direction(a, b) {
    const d = distance(a, b) || 1;
    return [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
  }

  window.planWriting = function planWriting(source, width, seed, subtle = false) {
    const raw = split(source).filter((a) => a?.length);
    let state = seed >>> 0;
    function noise() {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 2147483648 - 1;
    }
    const reachX = reach(noise),
      reachY = reach(noise);
    const room = (subtle ? 0.66 : 1.18) * Math.min(1.18, width / 7.2);
    // A small tip concentrates the same load over a smaller area.
    const precision = range((5.1 - width) / 1.8, 0, 1);
    const weight = 0.882 + 0.137 * precision + noise() * 0.084,
      grip = 0.4 * noise(),
      pace = 1 + 0.085 * noise();
    let roll = grip;
    return raw.map((input, index) => {
      const { points, length } = resample(input);
      const n = points.length - 1,
        ds = length / n;
      const span = Math.max(1, Math.min(Math.round((width * 0.83) / ds), Math.ceil(n / 3)));
      const bendX = drift(length, 4 * width, noise),
        bendY = drift(length, 4 * width, noise);
      const biasX = noise(),
        biasY = noise();
      const path = points.map(([x, y], i) => {
        const s = i * ds;
        const a = points[Math.max(0, i - 1)],
          b = points[Math.min(n, i + 1)];
        const smooth = i && i < n ? (subtle ? 0.32 : 0.16) : 0;
        return [
          x + smooth * (a[0] + b[0] - 2 * x) + room * (reachX(x, y) * 5.4 + biasX * 0.65 + bendX(s) * 1.45),
          y + smooth * (a[1] + b[1] - 2 * y) + room * (reachY(x, y) * 5.4 + biasY * 0.65 + bendY(s) * 1.45),
        ];
      });

      // Limit speed through changes of direction. The forward and backward
      // passes let the finger brake before a bend, then accelerate again.
      const speed = new Float32Array(n + 1),
        bend = new Float32Array(n + 1);
      const approach = 0.29 + 0.18 * noise(),
        departure = 0.48 + 0.36 * noise();
      for (let i = 0; i <= n; i++) {
        const a = direction(path[Math.max(0, i - span)], path[i]);
        const b = direction(path[i], path[Math.min(n, i + span)]);
        const corner = i && i < n ? range((1 - a[0] * b[0] - a[1] * b[1]) * 0.5, 0, 1) : 0;
        bend[i] = corner;
        speed[i] = 1 / Math.sqrt(1 + corner * 20);
      }
      speed[0] = approach;
      speed[n] = departure;
      for (let i = 1; i <= n; i++)
        speed[i] = Math.min(speed[i], Math.sqrt(speed[i - 1] ** 2 + ds / (width * 1.8)));
      for (let i = n - 1; i >= 0; i--)
        speed[i] = Math.min(speed[i], Math.sqrt(speed[i + 1] ** 2 + ds / (width * 2.1)));
      const times = [0];
      for (let i = 1; i <= n; i++) times.push(times[i - 1] + (2 * ds) / (speed[i - 1] + speed[i]));
      const complexity = Math.min(0.22, 0.22 * (times[n] / length - 1));
      const duration = (91 + 2.98 * length) * (1 + complexity) * pace * (1 + noise() * 0.092);
      const land = 18 + noise() * 8,
        lift = 22 + noise() * 10;
      const travel = Math.max(46, duration - land - lift);
      const depth = drift(length, 5.7 * width, noise);
      const force = weight + 0.1 * noise();
      const shift = grip + 0.21 * noise();
      const endFast = range((departure - 0.13) / 0.7, 0, 1);
      const strike = 0.63 + 0.26 * noise(),
        release = 0.82 - 0.51 * endFast + 0.08 * noise();
      const seq = path.map(([x, y], i) => {
        const elapsed = (times[i] * travel) / times[n];
        const travelLeft = travel - elapsed;
        const desired = shift + (x - y) * 0.0029;
        const dt = i ? ((times[i] - times[i - 1]) * travel) / times[n] : land;
        roll = mix(roll, desired, 1 - Math.exp(-dt / 113));
        const aim = force + depth(i * ds) * 0.177 + 0.12 * (0.8 - speed[i]) + 0.115 * bend[i];
        const engage = mix(strike, aim, range(elapsed / (land * 1.35), 0, 1));
        const load = mix(release, engage, range(travelLeft / (lift * (0.3 + endFast)), 0, 1));
        return [x, y, range(load, 0.18, 1.32), range(roll, -1, 1), land + elapsed];
      });
      const p = seq[0],
        q = seq[n];
      const start = direction(path[0], path[span]),
        end = direction(path[n - span], path[n]);
      const previous = raw[index - 1]?.at(-1),
        next = raw[index + 1]?.[0];
      const incoming = previous ? direction(previous, p) : start;
      const outgoing = next ? direction(q, next) : end;
      const before = width * (0.1 + 0.42 * approach),
        after = width * (0.11 + 0.65 * endFast);
      seq.unshift([
        p[0] - before * (0.7 * start[0] + 0.3 * incoming[0]),
        p[1] - before * (0.7 * start[1] + 0.3 * incoming[1]),
        0,
        p[3],
        0,
      ]);
      seq.push([
        q[0] + after * (0.73 * end[0] + 0.27 * outgoing[0]),
        q[1] + after * (0.73 * end[1] + 0.27 * outgoing[1]),
        0,
        q[3],
        land + travel + lift,
      ]);
      return seq;
    });
  };
})();
