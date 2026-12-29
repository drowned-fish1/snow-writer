// A coat of wind-blown snow, measured relative to the surrounding snowpack.
// We store excess snowfall caught by trenches. Away from them the reference
// surface rises with the flakes, except where a hard, bare patch shows through.
(() => {
  function random(x, y, seed) {
    let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  function patch(x, y, seed) {
    const a = Math.floor(x), b = Math.floor(y);
    const dx = x - a, dy = y - b;
    const top = (1 - dx) * random(a, b, seed) + dx * random(a + 1, b, seed);
    const bottom = (1 - dx) * random(a, b + 1, seed) + dx * random(a + 1, b + 1, seed);
    return top + dy * (bottom - top);
  }

  function coat(snow, seed) {
    const { w, h, unit: s, data, pen } = snow;
    const { height, drift, chop, supported } = data;
    const { depth, packed, heaps } = pen.powder;
    // The unchanged copy is shared with cached revisions. Only a patchy
    // surface needs a different underlying snow thickness after each pass.
    const fresh = data.patchy ? height.slice() : null;
    const gaps = snow.work[0];
    const reach = Math.max(1, Math.round(3.4 * s));
    const scale = supported ? s : 3.3 * s;
    let left = w, top = h, right = 0, bottom = 0;
    for (let i = 0; i < gaps.length; i++) gaps[i] = depth[i] - heaps[i];
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        const bare = fresh && height[i] < 1.92 * s;
        if (!depth[i] && !heaps[i] && !bare) continue;
        left = Math.min(left, x);
        right = Math.max(right, x + 1);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y + 1);

        const u = x / s, v = y / s;
        const band = patch((u + v * 0.24) / 26, v / 15, seed);
        const clump = patch((u - v * 0.24) / 5.3, v / 3.88, seed ^ 524377);
        const crystals = 0.79 * clump + 0.21 * random(x, y, seed ^ 3559);
        const catchment = Math.max(0, crystals + 0.89 * band - 0.872 + drift[i] * 0.001);
        const powder = 0.018 + 0.081 * band + 4.85 * catchment * catchment;
        if (bare) {
          const exposed = Math.min(1, (1.92 - height[i] / s) * 1.35);
          fresh[i] += exposed * s * Math.min(1.18, powder * 0.89);
        }
        const gap = gaps[i];
        if (gap > 0) {
          // A sheltered edge collects more snow than the middle of a wide
          // furrow. Read neighbours from the snapshot to avoid sweep bias.
          const west = gaps[x >= reach ? i - reach : i];
          const north = gaps[y >= reach ? i - w * reach : i];
          const shelter = Math.min(1, Math.max(0, gap - west * 0.68 - north * 0.32) / scale);
          const amount = scale * powder * (0.92 + 0.5 * shelter + 0.09 * chop[i] / 100);
          const remaining = Math.max(0, gap - amount);
          // Leave some refill loose so the next stroke pushes it aside.
          const free = Math.min(0.55 * remaining, 0.7 * heaps[i] + 0.65 * amount);
          packed[i] *= remaining / gap;
          depth[i] = remaining + free;
          heaps[i] = free;
        } else {
          // Wind erodes exposed ridges as the surrounding surface catches up.
          const crest = Math.max(0, -gap * 0.85 - scale * (0.11 + 0.22 * (1 - band)));
          heaps[i] = crest;
          depth[i] = packed[i] = 0;
        }
      }
    }
    if (fresh) snow.setBed(fresh);
    return right ? [left, top, right, bottom] : null;
  }

  window.settleSnow = function (snow, seeds) {
    const hasMask = snow.pen.stencil;
    snow.bakeImpressions();
    let bounds = null;
    for (const seed of seeds) {
      const rect = coat(snow, seed);
      if (!bounds) bounds = rect;
    }
    return hasMask || snow.data.patchy ? null : bounds;
  };
})();
