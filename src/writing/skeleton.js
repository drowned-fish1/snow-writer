// Convert a locally rendered character into center lines for the finger brush.
// No SVG font parser or remote font files are needed.
(() => {
  'use strict';
  const N = 176,
    em = 148;
  const cache = new Map();
  const pen = Object.assign(document.createElement('canvas'), { width: N, height: N }).getContext('2d', {
    willReadFrequently: true,
  });
  const around = [-N, -N + 1, 1, N + 1, N, N - 1, -1, -N - 1];
  // Two subiterations of Zhang-Suen thinning. Each bit describes a neighbor,
  // clockwise from north. Deleting only simple boundary points preserves holes.
  const remove = Uint8Array.from({ length: 256 }, (_, mask) => {
    const p = around.map((_, i) => (mask >> i) & 1);
    const count = p.reduce((a, b) => a + b, 0);
    if (count < 2 || count > 6 || p.filter((v, i) => !v && p[(i + 1) & 7]).length !== 1) return 0;
    return (!(p[2] && p[4] && (p[0] || p[6])) ? 1 : 0) | (!(p[0] && p[6] && (p[2] || p[4])) ? 2 : 0);
  });
  function thin(pixels) {
    const ink = new Uint8Array(N * N),
      active = [],
      pending = [];
    for (let i = N + 1; i < ink.length - N - 1; i++) {
      if (pixels[i * 4 + 3] > 108 && i % N !== 0 && i % N !== N - 1) {
        active.push(i);
        ink[i] = 1;
      }
    }
    if (!active.length || active.length > N * N * 0.65) return null;
    let changes;
    do {
      changes = 0;
      for (const pass of [1, 2]) {
        for (const i of active) {
          if (!ink[i]) continue;
          const bits =
            ink[i - N] |
            (ink[i - N + 1] << 1) |
            (ink[i + 1] << 2) |
            (ink[i + N + 1] << 3) |
            (ink[i + N] << 4) |
            (ink[i + N - 1] << 5) |
            (ink[i - 1] << 6) |
            (ink[i - N - 1] << 7);
          if (remove[bits] & pass) pending.push(i);
        }
        for (const i of pending) ink[i] = 0;
        changes += pending.length;
        pending.length = 0;
      }
    } while (changes);
    return { ink, vertices: active.filter((i) => ink[i]) };
  }

  const x = (i) => i % N,
    y = (i) => Math.floor(i / N);
  const distance = (i, j) => Math.hypot(x(j) - x(i), y(j) - y(i));

  function trace({ ink, vertices }) {
    const links = new Map();
    for (const i of vertices) {
      // Don't take a diagonal shortcut if an orthogonal route already exists.
      const neighbors = [];
      for (let k = 0; k < 8; k++) {
        const j = i + around[k];
        if (ink[j] && (!(k & 1) || (!ink[i + around[k - 1]] && !ink[i + around[(k + 1) & 7]])))
          neighbors.push(j);
      }
      links.set(i, neighbors);
    }
    const used = new Set(),
      edges = [];
    function walk(i) {
      const neighbors = links.get(i);
      if (!neighbors.length) {
        edges.push([i]);
        return;
      }
      for (let j of neighbors) {
        if (used.has(i * N * N + j)) continue;
        const edge = [i];
        let prev = i;
        while (!used.has(prev * N * N + j)) {
          used.add(prev * N * N + j);
          used.add(j * N * N + prev);
          edge.push(j);
          const next = links.get(j);
          if (next.length !== 2 || j === i) break;
          const k = next[0] === prev ? next[1] : next[0];
          prev = j;
          j = k;
        }
        const a = links.get(i).length,
          b = links.get(edge.at(-1)).length;
        if (((a === 1 && b > 2) || (a > 2 && b === 1)) && edge.length < 7) continue;
        edges.push(edge);
      }
    }
    for (const i of vertices) if (links.get(i).length !== 2) walk(i);
    for (const i of vertices) if (links.get(i).length === 2) walk(i);

    // Match opposed tangents across a branch so crossing strokes keep their
    // direction. Endpoints of the same small junction can be several pixels apart.
    const ends = [],
      candidates = [];
    for (const edge of edges) {
      if (edge.length < 3) continue;
      const pair = [];
      for (const reverse of [false, true]) {
        const k = Math.min(10, edge.length - 1);
        const a = reverse ? edge.at(-1) : edge[0],
          b = reverse ? edge.at(-1 - k) : edge[k];
        const d = distance(a, b) || 1;
        const end = { edge, a, reverse, dx: (x(b) - x(a)) / d, dy: (y(b) - y(a)) / d };
        pair.push(end);
        if (links.get(a).length < 3) continue;
        for (const other of ends) {
          if (other.edge === edge) continue;
          const gap = distance(a, other.a);
          if (gap > 6) continue;
          const score = -end.dx * other.dx - end.dy * other.dy - gap * 0.065;
          if (score > 0.22) candidates.push({ end, other, score });
        }
        ends.push(end);
      }
      pair[0].far = pair[1];
      pair[1].far = pair[0];
      edge.tips = pair;
    }
    for (const { end, other } of candidates.sort((a, b) => b.score - a.score)) {
      if (end.next || other.next) continue;
      end.next = other;
      other.next = end;
    }
    const paths = [];
    for (const edge of edges) {
      if (!edge.tips) {
        if (edge.length === 1 || links.get(edge[0]).length === 1) paths.push(edge);
        continue;
      }
      let tip = edge.tips.find((t) => !t.next);
      if (tip) join(tip);
    }
    for (const edge of edges) if (edge.tips) join(edge.tips[0]);
    function join(tip) {
      const path = [];
      while (tip && !tip.edge.used) {
        tip.edge.used = true;
        path.push(...(tip.reverse ? tip.edge.slice().reverse() : tip.edge));
        tip = tip.far.next;
      }
      if (path.length) paths.push(path);
    }
    return paths;
  }

  // Fit a lightly smoothed path through the staircase of skeleton pixels.
  // Keep the most significant bends and leave dense brush sampling to the caller.
  function clean(ids) {
    const points = ids.map((id, i) => {
      const radius = Math.min(i, ids.length - 1 - i, 3);
      let u = 0,
        v = 0;
      for (let k = i - radius; k <= i + radius; k++) {
        u += x(ids[k]);
        v += y(ids[k]);
      }
      return [u / (2 * radius + 1), v / (2 * radius + 1)];
    });
    const path = [points[0]];
    function simplify(a, b) {
      const [u, v] = points[a],
        dx = points[b][0] - u,
        dy = points[b][1] - v;
      let best = -1,
        limit = 0.95;
      for (let i = a + 1; i < b; i++) {
        const x = points[i][0] - u,
          y = points[i][1] - v;
        const f = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
        const d = (x - dx * f) ** 2 + (y - dy * f) ** 2;
        if (d > limit) {
          best = i;
          limit = d;
        }
      }
      if (best < 0) path.push(points[b]);
      else {
        simplify(a, best);
        simplify(best, b);
      }
    }
    if (points.length > 1) simplify(0, points.length - 1);
    else path.push([points[0][0] + 1.25, points[0][1] + 1.75]);
    const dx = path.at(-1)[0] - path[0][0],
      dy = path.at(-1)[1] - path[0][1];
    if ((Math.abs(dy) > 0.6 * Math.abs(dx) ? dy : dx) < 0) path.reverse();
    return path;
  }

  function raster(char) {
    pen.clearRect(0, 0, N, N);
    pen.font = em + 'px "KaiTi","STKaiti","Kaiti SC","FangSong","Microsoft YaHei",sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'alphabetic';
    const m = pen.measureText(char);
    const center = N / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    pen.fillText(char, N / 2, center, em);
    return { pixels: pen.getImageData(0, 0, N, N).data, width: m.width };
  }
  let missing;
  function extract(char) {
    // A fallback font's missing-character box must not be traced as handwriting.
    if (!missing) missing = raster('\uffff');
    const { pixels, width } = raster(char);
    if (width === missing.width) {
      let same = true;
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i] !== missing.pixels[i]) {
          same = false;
          break;
        }
      }
      if (same) return null;
    }
    const skeleton = thin(pixels);
    if (!skeleton) return null;
    const paths = trace(skeleton).map(clean);
    if (!paths.length) return null;
    const coords = paths.flat();
    const xs = coords.map((p) => p[0]),
      ys = coords.map((p) => p[1]);
    const left = Math.min(...xs),
      top = Math.min(...ys),
      right = Math.max(...xs),
      bottom = Math.max(...ys);
    const latin = /^[\x00-\x7f]$/.test(char);
    const scale = Math.min(latin ? 0.74 : 0.84, 86 / Math.max(right - left, bottom - top, 1));
    const cx = (left + right) * 0.5,
      cy = (top + bottom) * 0.5;
    for (const path of paths)
      for (const p of path) {
        p[0] = 50 + (p[0] - cx) * scale;
        p[1] = 50 + (p[1] - cy) * scale;
      }
    return paths.sort((a, b) => a[0][1] - b[0][1] + (a[0][0] - b[0][0]) * 0.5);
  }
  window.traceSnowGlyph = (char) => {
    if (
      typeof char !== 'string' ||
      !char.trim() ||
      Array.from(char).length !== 1 ||
      /\p{Emoji_Presentation}/u.test(char)
    )
      return null;
    if (cache.has(char)) return cache.get(char);
    const lines = extract(char);
    if (cache.size >= 512) cache.delete(cache.keys().next().value);
    cache.set(char, lines);
    return lines;
  };
})();
