// Print layouts, in export pixels. The thick bottom lip is what makes it read as an instant print.
const LAYOUTS = [
  { id: 'classic', count: 1, name: 'Square', cols: 1, rows: 1, w: 1240, h: 1240, side: 84, top: 92, lip: 350, gap: 0 },
  { id: 'wide', count: 1, name: 'Wide', cols: 1, rows: 1, w: 1640, h: 1030, side: 90, top: 92, lip: 320, gap: 0 },
  { id: 'strip', count: 4, name: 'Strip', cols: 1, rows: 4, w: 760, h: 570, side: 52, top: 56, lip: 250, gap: 34 },
  { id: 'quad', count: 4, name: 'Grid', cols: 2, rows: 2, w: 740, h: 900, side: 72, top: 76, lip: 300, gap: 38 },
  { id: 'six', count: 6, name: 'Tall', cols: 2, rows: 3, w: 760, h: 620, side: 68, top: 72, lip: 290, gap: 36 },
  { id: 'six-wide', count: 6, name: 'Wide', cols: 3, rows: 2, w: 600, h: 760, side: 72, top: 76, lip: 280, gap: 36 },
  { id: 'double', count: 8, name: 'Double strip', cols: 2, rows: 4, w: 760, h: 570, side: 56, top: 60, lip: 270, gap: 34 },
  { id: 'eight-wide', count: 8, name: 'Wide', cols: 4, rows: 2, w: 540, h: 700, side: 68, top: 72, lip: 270, gap: 34 },
];

const PAPERS = [
  { id: 'white', name: 'White', base: '#fbfbf8', ink: '#26282b' },
  { id: 'black', name: 'Black', base: '#17181a', ink: '#f4f3ee' },
  { id: 'butter', name: 'Butter', base: '#ffe08a', ink: '#4a3200' },
  { id: 'pink', name: 'Pink', base: '#f9b9c8', ink: '#5c1029' },
  { id: 'sky', name: 'Sky', base: '#a9d2ee', ink: '#0d3350' },
  { id: 'red', name: 'Red', base: '#d6372c', ink: '#fff3e6' },
  { id: 'check', name: 'Checkerboard', base: '#fbfbf8', alt: '#17181a', pattern: 'check', ink: '#17181a' },
  { id: 'gingham', name: 'Gingham', base: '#ffffff', alt: 'rgba(46,125,84,.42)', pattern: 'gingham', ink: '#123d27' },
];

function layoutSize(l) {
  return {
    width: l.side * 2 + l.cols * l.w + (l.cols - 1) * l.gap,
    height: l.top + l.rows * l.h + (l.rows - 1) * l.gap + l.lip,
  };
}

function layoutSlots(l) {
  return Array.from({ length: l.count }, (_, i) => ({
    x: l.side + (i % l.cols) * (l.w + l.gap),
    y: l.top + Math.floor(i / l.cols) * (l.h + l.gap),
    w: l.w,
    h: l.h,
  }));
}

function drawPaper(ctx, paper, W, H) {
  ctx.fillStyle = paper.base;
  ctx.fillRect(0, 0, W, H);
  if (!paper.pattern) return;
  ctx.fillStyle = paper.alt;
  // Whole number of cells across, so the pattern meets both edges cleanly.
  const n = Math.round(W / 46 / 2) * 2, c = W / n;
  if (paper.pattern === 'check') {
    for (let y = 0; y * c < H; y++)
      for (let x = y % 2; x < n; x += 2) ctx.fillRect(x * c, y * c, c, c);
  } else {
    for (let x = 0; x < n; x += 2) ctx.fillRect(x * c, 0, c, H);
    for (let y = 0; y * c < H; y += 2) ctx.fillRect(0, y * c, W, c);
  }
}

const CAPTION_FONT = '"Segoe Print", "Bradley Hand", "Marker Felt", "Comic Neue", "Leelawadee UI", cursive';

function drawCaption(ctx, text, paper, l, W, H) {
  if (!text) return;
  const maxW = W - l.side * 2 - (paper.pattern ? 80 : 0);
  let size = l.lip * 0.34;
  ctx.font = `${size}px ${CAPTION_FONT}`;
  const width = ctx.measureText(text).width;
  if (width > maxW) size *= maxW / width;
  ctx.font = `${size}px ${CAPTION_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const y = H - l.lip / 2;
  if (paper.pattern) {
    // Patterned paper gets a plain label so the writing stays readable.
    const lw = Math.min(width, maxW) + 80, lh = l.lip * 0.56;
    ctx.fillStyle = paper.base;
    ctx.fillRect((W - lw) / 2, y - lh / 2, lw, lh);
  }
  ctx.fillStyle = paper.ink;
  ctx.fillText(text, W / 2, y);
}

// Flare from a different edge on each shot: warm on colour film, white on black-and-white.
function drawLightLeak(ctx, s, index, mono) {
  const spots = [[1.02, 0.2], [-0.02, 0.75], [0.8, 1.04], [0.15, -0.04]];
  const [fx, fy] = spots[index % spots.length];
  const r = Math.max(s.w, s.h) * 0.72;
  const x = s.x + s.w * fx, y = s.y + s.h * fy;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  const stops = mono
    ? ['rgba(255,252,244,.9)', 'rgba(250,244,232,.5)', 'rgba(240,232,216,.16)', 'rgba(240,232,216,0)']
    : ['rgba(255,196,92,.95)', 'rgba(255,104,38,.62)', 'rgba(206,28,46,.22)', 'rgba(160,0,40,0)'];
  [0, 0.28, 0.62, 1].forEach((at, i) => g.addColorStop(at, stops[i]));
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = g;
  ctx.fillRect(s.x, s.y, s.w, s.h);
  ctx.restore();
}

// Seven-segment date, as burned in by a compact camera's date back.
const SEGMENTS = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
function drawDateStamp(ctx, isoDate, s) {
  if (!isoDate) return;
  const [y, m, d] = isoDate.split('-');
  const text = `'${y.slice(-2)} ${m} ${d}`;
  const h = Math.min(s.w, s.h) * 0.062, w = h * 0.54, adv = w * 1.5;
  const lines = { a: [0, 0, 1, 0], b: [1, 0, 1, 0.5], c: [1, 0.5, 1, 1], d: [0, 1, 1, 1], e: [0, 0.5, 0, 1], f: [0, 0, 0, 0.5], g: [0, 0.5, 1, 0.5] };
  const widths = [...text].map((c) => (c === ' ' ? adv * 0.7 : c === "'" ? adv * 0.45 : adv));
  let x = s.x + s.w - h * 0.9 - widths.reduce((a, b) => a + b, 0);
  const top = s.y + s.h - h * 2.1;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.beginPath();
  [...text].forEach((c, i) => {
    if (c === "'") { ctx.moveTo(x + w * 0.2, top); ctx.lineTo(x + w * 0.2, top + h * 0.2); }
    for (const k of SEGMENTS[c] || '') {
      const [x1, y1, x2, y2] = lines[k];
      const ix = (x2 - x1) * w * 0.14, iy = (y2 - y1) * h * 0.14;
      ctx.moveTo(x + x1 * w + ix, top + y1 * h + iy);
      ctx.lineTo(x + x2 * w - ix, top + y2 * h - iy);
    }
    x += widths[i];
  });
  ctx.strokeStyle = 'rgba(255,70,10,.38)';
  ctx.lineWidth = h * 0.3;
  ctx.stroke();
  ctx.strokeStyle = '#ffb04a';
  ctx.lineWidth = h * 0.12;
  ctx.stroke();
  ctx.restore();
}
