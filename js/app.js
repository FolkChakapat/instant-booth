const $ = (id) => document.getElementById(id);
const COUNTS = [1, 4, 6, 8];
const MAX_SHOTS = 8;
const PHONE = matchMedia('(max-width: 860px) and (orientation: portrait)'); // same condition as styles.css
// Longest edge kept in memory per photo. iPhones cap total canvas memory, and prints need at most 1640.
const MAX_SOURCE = matchMedia('(pointer: coarse)').matches ? 1800 : 2400;

const pad2 = (n) => String(n).padStart(2, '0');
const now = new Date();
const state = {
  layout: LAYOUTS.find((l) => l.id === 'strip'),
  paper: PAPERS[0],
  film: FILMS.find((f) => f.id === 'instant'),
  strength: 100,
  grain: 0, // set from the film at startup
  leak: false,
  stamp: false,
  date: `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`,
  caption: '',
  // Always 8 places. Photos past the current count are kept, so switching 8 -> 4 -> 8 loses nothing.
  shots: Array(MAX_SHOTS).fill(null), // { id, source: canvas, zoom, cx, cy }
  selected: -1,
};
let fileTarget = -1; // slot the file picker was opened for, -1 = first empty ones
let sourceId = 0;
const gesture = { pinch: null }; // set by phone.js while two fingers are down

const visibleShots = () => state.shots.slice(0, state.layout.count);

/* ---------- Rendering ---------- */

// Visible part of the source photo for a slot. Also clamps the pan so no gap can show.
function cropRect(shot, w, h) {
  const { width: iw, height: ih } = shot.source;
  const s = Math.max(w / iw, h / ih) * shot.zoom;
  const sw = w / s, sh = h / s;
  shot.cx = Math.min(1 - sw / iw / 2, Math.max(sw / iw / 2, shot.cx));
  shot.cy = Math.min(1 - sh / ih / 2, Math.max(sh / ih / 2, shot.cy));
  return [shot.cx * iw - sw / 2, shot.cy * ih - sh / 2, sw, sh];
}

const previewCache = []; // last developed canvas per slot

function developShot(shot, slot, scale, index, useCache) {
  const crop = cropRect(shot, slot.w, slot.h);
  const key = [shot.id, ...crop, slot.w, slot.h, scale, state.film.id, state.strength, state.grain].join();
  if (useCache && previewCache[index]?.key === key) return previewCache[index].canvas;

  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(slot.w * scale));
  c.height = Math.max(1, Math.round(slot.h * scale));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(shot.source, ...crop, 0, 0, c.width, c.height);
  developFilm(c, state.film, { strength: state.strength / 100, grain: state.grain, scale, seed: index });
  if (useCache) previewCache[index] = { key, canvas: c };
  return c;
}

function renderPrint(canvas, scale, useCache) {
  const l = state.layout, { width: W, height: H } = layoutSize(l);
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / W, canvas.height / H);
  drawPaper(ctx, state.paper, W, H);

  const slots = layoutSlots(l);
  slots.forEach((s, i) => {
    const shot = state.shots[i];
    if (shot) {
      ctx.drawImage(developShot(shot, s, scale, i, useCache), s.x, s.y, s.w, s.h);
      if (state.leak) drawLightLeak(ctx, s, i, state.film.sat === 0 && state.strength > 50);
    } else {
      ctx.fillStyle = '#26312f';
      ctx.fillRect(s.x, s.y, s.w, s.h);
    }
    // Hairline where the picture sinks into the paper.
    ctx.strokeStyle = 'rgba(0,0,0,.28)';
    ctx.lineWidth = 3;
    ctx.strokeRect(s.x, s.y, s.w, s.h);
  });
  // Once per print, on the last shot.
  if (state.stamp) drawDateStamp(ctx, state.date, slots[slots.length - 1]);
  drawCaption(ctx, state.caption.trim(), state.paper, l, W, H);
}

let frame = 0;
let previewScale = 0.4;
function schedule() {
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; renderPrint($('preview'), previewScale, true); });
}

function fitPaper() {
  const area = $('dropArea').getBoundingClientRect();
  const { width: W, height: H } = layoutSize(state.layout);
  const pad = Math.min(32, area.width * 0.05);
  const k = Math.min((area.width - pad * 2) / W, (area.height - pad * 2) / H);
  if (k <= 0) return;
  const paper = $('paper').style;
  paper.width = `${W * k}px`;
  paper.height = `${H * k}px`;
  paper.setProperty('--eject', `${-(area.height + H * k) / 2}px`);
  previewScale = Math.min(1, k * Math.min(2, devicePixelRatio || 1));
  schedule();
}

/* ---------- Film thumbnails ---------- */

// Stand-in scene so films can be compared before any photo is loaded.
const sampleShot = (() => {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 240;
  const x = c.getContext('2d');
  const sky = x.createLinearGradient(0, 0, 0, 160);
  sky.addColorStop(0, '#4d8fc9'); sky.addColorStop(1, '#f3d9b8');
  x.fillStyle = sky; x.fillRect(0, 0, 320, 240);
  x.fillStyle = '#fff3cf'; x.beginPath(); x.arc(226, 88, 26, 0, 7); x.fill();
  x.fillStyle = '#5f8f68'; x.beginPath(); x.ellipse(70, 220, 190, 88, 0, 0, 7); x.fill();
  x.fillStyle = '#2f5d4a'; x.beginPath(); x.ellipse(270, 246, 180, 76, 0, 0, 7); x.fill();
  x.fillStyle = '#c9402f'; x.fillRect(92, 132, 46, 40);
  x.fillStyle = '#5b2a22'; x.beginPath(); x.moveTo(84, 134); x.lineTo(115, 106); x.lineTo(146, 134); x.fill();
  return { source: c, zoom: 1, cx: 0.5, cy: 0.5 };
})();

let thumbSource = null;
function renderThumbs() {
  const shot = state.shots[state.selected] || visibleShots().find(Boolean) || sampleShot;
  if (shot.source === thumbSource) return;
  thumbSource = shot.source;
  // Shrink once, then develop nine small copies.
  const base = document.createElement('canvas');
  base.width = 220; base.height = 165;
  const bctx = base.getContext('2d');
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(shot.source, ...cropRect({ ...shot, zoom: 1 }, 220, 165), 0, 0, 220, 165);
  for (const film of FILMS) {
    const c = $(`thumb-${film.id}`);
    c.width = 220; c.height = 165;
    c.getContext('2d', { willReadFrequently: true }).drawImage(base, 0, 0);
    developFilm(c, film, { grain: film.grain, scale: 0.4 });
  }
}

/* ---------- Interface ---------- */

function radioTiles(host, name, label, items, checked, content, onPick) {
  host.setAttribute('role', 'radiogroup');
  host.setAttribute('aria-label', label);
  host.replaceChildren(...items.map((item) => {
    const tile = document.createElement('label');
    tile.className = 'tile';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = name;
    input.checked = checked(item);
    input.addEventListener('change', () => onPick(item));
    tile.append(...content(item, input, tile), input);
    return tile;
  }));
}

function layoutIcon(l) {
  const { width, height } = layoutSize(l), m = Math.max(width, height);
  const rects = layoutSlots(l).map((s) => `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="#3d4d4a"/>`).join('');
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="${(width - m) / 2} ${(height - m) / 2} ${m} ${m}" aria-hidden="true" overflow="visible"><rect width="${width}" height="${height}" fill="#fff" stroke="#3d4d4a" stroke-width="${m / 46}"/>${rects}</svg>`;
  return t.content.firstChild;
}

function buildLayouts() {
  radioTiles($('layouts'), 'layout', 'Frame shape', LAYOUTS.filter((l) => l.count === state.layout.count),
    (l) => l === state.layout, (l) => [layoutIcon(l), l.name], setLayout);
}

function setLayout(l) {
  state.layout = l;
  if (state.selected >= l.count) state.selected = -1;
  fitPaper();
  update();
}

const slotButtons = Array.from({ length: MAX_SHOTS }, (_, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  $('slots').append(b);
  bindSlot(b, i);
  return b;
});

// Sync everything that isn't the print canvas with state.
function update() {
  const l = state.layout, size = layoutSize(l), slots = layoutSlots(l);
  slotButtons.forEach((b, i) => {
    const s = slots[i];
    b.hidden = !s;
    if (!s) return;
    const shot = state.shots[i];
    Object.assign(b.style, {
      left: `${(s.x / size.width) * 100}%`, top: `${(s.y / size.height) * 100}%`,
      width: `${(s.w / size.width) * 100}%`, height: `${(s.h / size.height) * 100}%`,
    });
    b.className = `slot ${shot ? 'filled' : 'empty'}${i === state.selected ? ' selected' : ''}`;
    b.innerHTML = shot ? '' : '<span class="plus" aria-hidden="true">+</span>Add';
    b.setAttribute('aria-label', shot ? `Photo ${i + 1}. Arrow keys move the crop.` : `Add photo ${i + 1}`);
    if (shot) b.setAttribute('aria-pressed', i === state.selected);
    else b.removeAttribute('aria-pressed');
  });

  const filled = visibleShots().filter(Boolean).length;
  const spare = state.shots.slice(l.count).filter(Boolean).length;
  let status = PHONE.matches ? 'Ready. Tap a photo to crop it' : 'Ready to print';
  if (!filled) status = l.count === 1 ? 'Add a photo to start' : `Add ${l.count} photos to start`;
  else if (filled < l.count) status = `${filled} of ${l.count} photos loaded`;
  else if (spare) status = `Ready. ${spare} more kept for a bigger frame`;
  $('status').textContent = status;
  $('repeat').hidden = !filled || filled === l.count;
  setOutputDisabled(!filled);

  const shot = state.shots[state.selected];
  document.querySelector('.booth').classList.toggle('editing', !!shot);
  $('toolsControls').hidden = !shot;
  $('toolsHint').hidden = !!shot;
  $('toolsHint').textContent = filled
    ? 'Select a photo to crop, zoom or move it'
    : 'Photos stay on this device. Nothing is uploaded to a server.';
  if (shot) {
    $('zoom').value = shot.zoom;
    document.querySelector('[data-tool=earlier]').disabled = state.selected === 0;
    document.querySelector('[data-tool=later]').disabled = state.selected === l.count - 1;
  }
  renderThumbs();
  schedule();
}

function select(i) {
  if (state.selected === i) return;
  state.selected = i;
  update();
}

function bindSlot(b, i) {
  let drag = null;
  const pan = (dx, dy) => {
    const shot = state.shots[i];
    const r = b.getBoundingClientRect();
    const [, , sw, sh] = cropRect(shot, r.width, r.height);
    shot.cx -= (dx / r.width) * (sw / shot.source.width);
    shot.cy -= (dy / r.height) * (sh / shot.source.height);
    schedule(); // rendering clamps the new position
  };
  b.addEventListener('click', () => (state.shots[i] ? select(i) : openPicker(i)));
  b.addEventListener('pointerdown', (e) => {
    if (!state.shots[i] || e.button) return;
    // On touch, an unselected photo must still let the page scroll; a tap selects it first.
    if (e.pointerType !== 'mouse' && state.selected !== i) return;
    select(i);
    if (drag) return; // second finger of a pinch
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    b.setPointerCapture(e.pointerId);
  });
  b.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId || !state.shots[i]) return;
    if (!gesture.pinch) pan(e.clientX - drag.x, e.clientY - drag.y);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  for (const t of ['pointerup', 'pointercancel']) b.addEventListener(t, (e) => { if (drag?.id === e.pointerId) drag = null; });
  b.addEventListener('wheel', (e) => {
    if (state.selected !== i || !state.shots[i]) return;
    e.preventDefault();
    setZoom(state.shots[i].zoom * Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });
  b.addEventListener('keydown', (e) => {
    if (!state.shots[i]) return;
    const d = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
    if (d) {
      e.preventDefault();
      pan(...d);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      state.selected = i;
      tools.remove();
    }
  });
}

function setZoom(z) {
  const shot = state.shots[state.selected];
  if (!shot) return;
  shot.zoom = Math.min(4, Math.max(1, z));
  $('zoom').value = shot.zoom;
  schedule();
}

function swapWith(j) {
  const i = state.selected;
  [state.shots[i], state.shots[j]] = [state.shots[j], state.shots[i]];
  select(j);
}

const tools = {
  done: () => select(-1),
  earlier: () => swapWith(state.selected - 1),
  later: () => swapWith(state.selected + 1),
  replace: () => openPicker(state.selected),
  remove: () => {
    const i = state.selected;
    state.shots[i] = null;
    select(-1);
    slotButtons[i].focus();
  },
  rotate: () => {
    const shot = state.shots[state.selected], src = shot.source;
    const c = document.createElement('canvas');
    c.width = src.height; c.height = src.width;
    const ctx = c.getContext('2d');
    ctx.translate(c.width, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(src, 0, 0);
    // New object, because a repeated photo may share this source.
    state.shots[state.selected] = { id: ++sourceId, source: c, zoom: shot.zoom, cx: 1 - shot.cy, cy: shot.cx };
    update();
  },
};

/* ---------- Loading photos ---------- */

function openPicker(slot) {
  fileTarget = slot;
  $('file').value = '';
  $('file').click();
}

async function loadShot(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_SOURCE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; // transparent PNGs land on white, not black
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return { id: ++sourceId, source: c, zoom: 1, cx: 0.5, cy: 0.5 };
}

async function addFiles(files, start = -1) {
  if (!files.length) return;
  showError('');
  $('status').textContent = 'Loading photos';
  const failed = [], shots = [];
  let skipped = 0;
  for (const f of files) {
    if (shots.length === MAX_SHOTS) { skipped++; continue; }
    try { shots.push(await loadShot(f)); } catch { failed.push(f.name); }
  }
  // The first photo goes where the user pointed; the rest fill empty frames in order.
  if (start >= 0 && shots.length) state.shots[start] = shots.shift();
  for (const shot of shots) {
    const i = state.shots.indexOf(null);
    if (i < 0) skipped++;
    else state.shots[i] = shot;
  }
  const problems = [];
  if (failed.length) problems.push(`Couldn't open ${failed.join(', ')}. Use a JPG, PNG or WebP file.`);
  if (skipped) problems.push(`The booth holds ${MAX_SHOTS} photos, so ${skipped} ${skipped === 1 ? 'was' : 'were'} left out. Remove a photo to make room.`);
  showError(problems.join(' '));
  update();
}

function showError(text) {
  const span = document.createElement('span'), close = document.createElement('button');
  span.textContent = text;
  close.type = 'button';
  close.textContent = 'Dismiss';
  close.addEventListener('click', () => showError(''));
  $('error').replaceChildren(...(text ? [span, close] : []));
  $('error').hidden = !text;
}

/* ---------- Output ---------- */

function setOutputDisabled(off) {
  for (const id of ['save', 'makeStory', 'toPrinter', 'openSheet']) $(id).disabled = off;
}

function downloadFile(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// canvas.toBlob waits for the browser to be idle, which can take seconds. This encodes right away.
function encodeCanvas(canvas, type, quality) {
  const [head, data] = canvas.toDataURL(type, quality).split(',');
  if (!data || !head.includes(type)) return null; // out of memory gives an empty "data:,"
  return new Blob([Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))], { type });
}

async function exportBlob() {
  const c = document.createElement('canvas');
  renderPrint(c, 1, false);
  const blob = encodeCanvas(c, 'image/png');
  c.width = c.height = 0; // Safari is slow to release canvas memory by itself
  if (!blob) throw new Error('export failed');
  return blob;
}

async function withExport(action) {
  setOutputDisabled(true);
  $('status').textContent = 'Developing';
  await new Promise((r) => setTimeout(r, 30)); // let the display repaint before the heavy work
  let message = '';
  try {
    message = await action(await exportBlob());
    showError('');
  } catch (err) {
    console.error(err);
    showError("The print couldn't be made. Close some other tabs and try again.");
  }
  update();
  if (message) $('status').textContent = message;
}

let ejectTimer = 0;
function playEject() {
  const paper = $('paper');
  paper.classList.remove('ejecting');
  void paper.offsetWidth; // restart the animation
  paper.classList.add('ejecting');
  clearTimeout(ejectTimer);
  ejectTimer = setTimeout(() => paper.classList.remove('ejecting'), 3300);
}

const save = () => withExport(async (blob) => {
  downloadFile(blob, `instant-booth-${state.layout.count}-${Date.now()}.png`);

  state.selected = -1;
  playEject();
  return 'Print sent to your downloads';
});

const sendToPrinter = () => withExport(async (blob) => {
  const img = $('printImage');
  if (img.src) URL.revokeObjectURL(img.src);
  img.src = URL.createObjectURL(blob);
  await img.decode();
  window.print();
});

/* ---------- Wiring ---------- */

radioTiles($('counts'), 'count', 'Number of photos', COUNTS, (n) => n === state.layout.count,
  (n, input) => { input.setAttribute('aria-label', n === 1 ? '1 photo' : `${n} photos`); return [String(n)]; },
  (n) => { setLayout(LAYOUTS.find((l) => l.count === n)); buildLayouts(); });

radioTiles($('papers'), 'paper', 'Paper', PAPERS, (p) => p === state.paper,
  (p, input, tile) => {
    input.setAttribute('aria-label', p.name);
    tile.title = p.name;
    tile.style.background = {
      check: `repeating-conic-gradient(${p.alt} 0 25%, ${p.base} 0 50%) 50%/12px 12px`,
      gingham: `repeating-linear-gradient(${p.alt} 0 6px, transparent 0 12px), repeating-linear-gradient(90deg, ${p.alt} 0 6px, transparent 0 12px), ${p.base}`,
    }[p.pattern] || p.base;
    return [];
  },
  (p) => { state.paper = p; schedule(); });

radioTiles($('films'), 'film', 'Film', FILMS, (f) => f === state.film,
  (f) => {
    const c = document.createElement('canvas');
    c.id = `thumb-${f.id}`;
    c.setAttribute('aria-hidden', 'true');
    const s = document.createElement('span');
    s.textContent = f.name;
    return [c, s];
  },
  (f) => { state.film = f; setGrain(f.grain); $('strength').disabled = f.id === 'none'; schedule(); });

function setGrain(v) {
  state.grain = v;
  $('grain').value = v;
  document.querySelector('output[for=grain]').textContent = v;
}

$('grain').addEventListener('input', (e) => { setGrain(+e.target.value); schedule(); });
$('strength').addEventListener('input', (e) => {
  state.strength = +e.target.value;
  document.querySelector('output[for=strength]').textContent = e.target.value;
  schedule();
});
$('leak').addEventListener('change', (e) => { state.leak = e.target.checked; schedule(); });
$('stamp').addEventListener('change', (e) => { state.stamp = e.target.checked; $('date').hidden = !state.stamp; schedule(); });
$('date').addEventListener('input', (e) => { state.date = e.target.value; schedule(); });
$('caption').addEventListener('input', (e) => { state.caption = e.target.value; schedule(); });
$('zoom').addEventListener('input', (e) => setZoom(+e.target.value));
$('addPhotos').addEventListener('click', () => openPicker(-1));
$('file').addEventListener('change', (e) => addFiles([...e.target.files], fileTarget));
$('repeat').addEventListener('click', () => {
  const have = visibleShots().filter(Boolean);
  for (let i = 0, k = 0; i < state.layout.count; i++) {
    if (!state.shots[i]) state.shots[i] = { ...have[k++ % have.length] };
  }
  update();
});
document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => tools[b.dataset.tool]()));
$('save').addEventListener('click', save);
$('toPrinter').addEventListener('click', sendToPrinter);
$('dropArea').addEventListener('click', (e) => { if (!e.target.closest('.slot')) select(-1); });

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  dragDepth++;
  $('dropArea').classList.add('over');
});
addEventListener('dragleave', (e) => {
  if (!hasFiles(e) || --dragDepth > 0) return;
  dragDepth = 0;
  $('dropArea').classList.remove('over');
});
addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $('dropArea').classList.remove('over');
  addFiles([...e.dataTransfer.files]);
});

$('date').value = state.date;
setGrain(state.film.grain);
buildLayouts();
PHONE.addEventListener('change', update);
new ResizeObserver(fitPaper).observe($('dropArea'));
update();
