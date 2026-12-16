// Film looks. Each one is a set of numbers fed to the same pixel pipeline:
//   exposure, contrast  overall tone
//   gamma [r,g,b]       below 1 brightens that channel's midtones, above 1 darkens
//   sat                 0 = black and white, 1 = unchanged
//   shadow, high        colour added to dark / light areas (split toning, 0-255 scale)
//   fade [lo,hi]        where pure black and pure white end up (lifted blacks = faded print)
//   vignette, glow      0-1
//   grain               default position of the Grain slider, 0-100
const FILMS = [
  { id: 'none', name: 'No film', exposure: 1, contrast: 1, gamma: [1, 1, 1], sat: 1, shadow: [0, 0, 0], high: [0, 0, 0], fade: [0, 1], vignette: 0, glow: 0, grain: 0 },
  { id: 'instant', name: 'Instant', exposure: 1.14, contrast: 1, gamma: [0.94, 0.97, 1.04], sat: 0.82, shadow: [4, 14, 20], high: [12, 6, -16], fade: [0.06, 0.99], vignette: 0.28, glow: 0.22, grain: 18 },
  { id: 'gold', name: 'Gold 200', exposure: 1.05, contrast: 1.06, gamma: [0.88, 0.97, 1.14], sat: 1.14, shadow: [10, 2, -8], high: [12, 5, -18], fade: [0.03, 0.99], vignette: 0.2, glow: 0.12, grain: 28 },
  { id: 'faded', name: 'Faded 70s', exposure: 1.18, contrast: 0.86, gamma: [0.9, 1, 1.02], sat: 0.66, shadow: [26, 8, 16], high: [10, 2, -22], fade: [0.13, 0.94], vignette: 0.18, glow: 0.2, grain: 28 },
  { id: 'chrome', name: 'Cool chrome', exposure: 1.02, contrast: 1.16, gamma: [1.06, 0.98, 0.92], sat: 0.84, shadow: [-8, 4, 16], high: [-4, 3, 5], fade: [0.03, 0.98], vignette: 0.24, glow: 0.05, grain: 18 },
  { id: 'night', name: 'Night 800', exposure: 1.1, contrast: 1.1, gamma: [0.96, 1.02, 0.9], sat: 1.02, shadow: [-6, 12, 26], high: [20, -2, -4], fade: [0.05, 0.97], vignette: 0.4, glow: 0.4, grain: 52 },
  { id: 'cross', name: 'Cross', exposure: 1.06, contrast: 1.3, gamma: [0.98, 0.9, 1.16], sat: 1.22, shadow: [-10, 4, 34], high: [10, 16, -32], fade: [0.02, 0.98], vignette: 0.42, glow: 0.08, grain: 30 },
  { id: 'booth', name: 'Booth B&W', exposure: 1.12, contrast: 1.3, gamma: [0.96, 0.96, 0.96], sat: 0, shadow: [0, 1, 4], high: [3, 1, -3], fade: [0.04, 0.98], vignette: 0.3, glow: 0.14, grain: 46 },
  { id: 'sepia', name: 'Sepia', exposure: 1.06, contrast: 1.02, gamma: [0.95, 0.95, 0.95], sat: 0, shadow: [24, 8, -8], high: [14, 2, -32], fade: [0.08, 0.95], vignette: 0.36, glow: 0.16, grain: 36 },
];

// One repeating tile of slightly clumped noise, seeded so preview and export match.
const NOISE_SIZE = 256;
const NOISE = (() => {
  let s = 1234567;
  const rand = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = new Float32Array(NOISE_SIZE * NOISE_SIZE);
  for (let i = 0; i < out.length; i++) out[i] = rand() + rand() + rand() - 1.5;
  return out;
})();

/**
 * Develops a canvas in place.
 * scale = canvas pixels per export pixel, so grain has the same size in preview and export.
 */
function developFilm(canvas, film, { strength = 1, grain = 0, scale = 1, seed = 0 } = {}) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  if (film.glow && strength) {
    const small = document.createElement('canvas');
    small.width = 28; // fixed, so the glow spreads equally in preview and export
    small.height = Math.max(2, Math.round(small.width * h / w));
    const sctx = small.getContext('2d');
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(canvas, 0, 0, small.width, small.height);
    // Keep only the highlights so the glow doesn't wash out shadows.
    sctx.globalCompositeOperation = 'multiply';
    sctx.drawImage(small, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = film.glow * strength;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, 0, 0, w, h);
    ctx.restore();
  }

  const isPlain = film.id === 'none' || strength === 0;
  if (isPlain && !grain) return;

  const lut = film.gamma.map((g) => {
    const t = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      let v = Math.pow(Math.min(1, (i / 255) * film.exposure), g);
      v = Math.min(1, Math.max(0, (v - 0.5) * film.contrast + 0.5));
      t[i] = 255 * (film.fade[0] + v * (film.fade[1] - film.fade[0]));
    }
    return t;
  });
  const [lr, lg, lb] = lut, sh = film.shadow, hi = film.high, sat = film.sat;
  const grainAmt = (grain / 100) * 62;
  const step = 1 / (scale * 2.2);
  const offset = (seed * 97) % NOISE_SIZE;
  const image = ctx.getImageData(0, 0, w, h);
  const d = image.data;

  for (let y = 0, i = 0; y < h; y++) {
    const ny = (y / h - 0.5) * 2;
    const row = ((Math.floor(y * step) + offset) % NOISE_SIZE) * NOISE_SIZE;
    for (let x = 0; x < w; x++, i += 4) {
      const r0 = d[i], g0 = d[i + 1], b0 = d[i + 2];
      let r = r0, g = g0, b = b0;
      if (!isPlain) {
        r = lr[r0]; g = lg[g0]; b = lb[b0];
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const k = l / 255, j = 1 - k;
        r = l + (r - l) * sat + sh[0] * j + hi[0] * k;
        g = l + (g - l) * sat + sh[1] * j + hi[1] * k;
        b = l + (b - l) * sat + sh[2] * j + hi[2] * k;
        if (film.vignette) {
          const nx = (x / w - 0.5) * 2;
          const q = (nx * nx + ny * ny) / 2;
          const v = 1 - film.vignette * q * q;
          r *= v; g *= v; b *= v;
        }
        r = r0 + (r - r0) * strength;
        g = g0 + (g - g0) * strength;
        b = b0 + (b - b0) * strength;
      }
      if (grainAmt) {
        const lum = (r + g + b) / 765;
        // Grain is strongest in midtones, like real emulsion.
        const n = NOISE[row + ((Math.floor(x * step) + offset) % NOISE_SIZE)] * grainAmt * (0.35 + 2.6 * lum * (1 - lum));
        r += n; g += n; b += n;
      }
      d[i] = r; d[i + 1] = g; d[i + 2] = b; // Uint8Clamped handles the range
    }
  }
  ctx.putImageData(image, 0, 0);
}
