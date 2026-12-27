// Positions use a 720 x 480 writing area. Each motif is a set of fingertip
// paths, placed around a clear band for the text. Rotation is about its centre.
(() => {
  const frames = {
    cat: [
      ['kisses', 109, 122, 89, 34, 4.74],
      ['babyghost', 12, 237, 133, 93, 3.2],
      ['impcat', 481, 106, 198, 159, 4.02],
      ['sunnysmile', 160, 307, 94, 126, 3.4],
      ['curlarrow', 363, 337, 233, 70, 3.36],
    ],
    bunny: [
      ['bunny', 516, 75, 152, 170, 4, 9],
      ['carrot', 60, 226, 82, 89, 4.2, -10],
      ['blossom', 118, 124, 55, 52, 3.6],
      ['splash', 460, 75, 46, 40, 3.6, -22],
      ['swirl', 236, 331, 282, 121, 3.7, -5],
      ['blossom', 555, 305, 72, 68, 3.8, 13],
    ],
    snowman: [
      ['pine', 50, 193, 101, 143, 4.3, -7],
      ['pine', 116, 267, 61, 89, 3.8, 9],
      ['spark', 182, 109, 34, 39, 4.4, 9],
      ['snowman', 513, 153, 169, 222, 4.1, 7],
      ['star', 551, 79, 50, 49, 3.6, -8],
      ['spark', 650, 136, 29, 30, 3.5, 13],
      ['spark', 421, 354, 28, 34, 3.8, -14],
    ],
    moon: [
      ['moon', 514, 75, 112, 122, 4, -13],
      ['spark', 635, 194, 34, 41, 4, -4],
      ['star', 91, 115, 75, 74, 4.2, -13],
      ['spark', 49, 208, 31, 35, 3.4, 6],
      ['cloud', 67, 299, 139, 82, 3.8, 3],
      ['star', 581, 268, 48, 46, 3.7, 7],
      ['cloud', 428, 331, 132, 81, 4.2, -6],
    ],
    whale: [
      ['cloud', 110, 117, 118, 71, 3.8, -9],
      ['splash', 435, 86, 51, 42, 3.6, 27],
      ['whale', 497, 228, 191, 141, 4.3, -10],
      ['wave', 441, 370, 179, 46, 3.7, -4],
      ['wave', 65, 331, 130, 38, 3.8, -8],
      ['spark', 553, 150, 31, 38, 3.4, 10],
    ],
    flower: [
      ['blossom', 81, 239, 91, 92, 4.3, -14],
      ['leafsprig', 116, 322, 110, 72, 3.8, 71],
      ['petal', 52, 182, 27, 41, 3.7, -27],
      ['petal', 151, 125, 30, 43, 3.6, 11],
      ['blossom', 525, 96, 109, 103, 4.5, 6],
      ['leafsprig', 530, 209, 124, 73, 3.8, 11],
      ['blossom', 487, 318, 64, 62, 3.9, 3],
      ['petal', 417, 362, 28, 40, 3.3, 26],
    ],
  };

  window.snowIllustration = function (ctx, theme, seed) {
    // Keep the picture stable while typing, dragging and replaying.
    const random = snowRandom(seed ^ 0x83b51e2d);
    const vary = (amount) => (random() - 0.5) * 2 * amount;
    for (const [key, x, y, w, h, width, angle = 0] of frames[theme] || frames.cat) {
      const scale = 1 + vary(0.052);
      const diameter = 100 / (Math.sqrt(w * h) * scale);
      ctx.save();
      ctx.translate(x + w / 2 + vary(5), y + h / 2 + vary(5));
      ctx.rotate(((angle + vary(4.5)) * Math.PI) / 180);
      ctx.scale((w * scale) / 100, (h * scale) / 100);
      ctx.translate(-50, -50);
      const strokeSeed = Math.floor(random() * 4294967296);
      SnowFinger.script(ctx, snowDoodle(key), width * diameter, strokeSeed, true);
      const eyes = snowDoodle(key + 'Eyes');
      if (eyes) SnowFinger.script(ctx, eyes, 6.9 * diameter, strokeSeed ^ 8071, true);
      ctx.restore();
    }
  };
})();
