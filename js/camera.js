// Live booth: countdown, flash, several takes, then pick the best ones.
const camera = {
  dialog: $('camera'),
  video: $('cameraVideo'),
  view: $('cameraView'),
  stream: null,
  session: 0, // bumped to cancel whatever is still waiting (countdown, permission prompt, draw loop)
  deviceId: null,
  facing: 'user',
  takes: [],
  picks: [], // indexes into takes, in the order they will fill the frame
  targets: [], // frame positions this session will fill
};

// Phones list every lens as its own camera, so there we flip between front and back instead.
const TOUCH = matchMedia('(pointer: coarse)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const takesFor = (need) => (need <= 2 ? 4 : need <= 6 ? 8 : 10);
const plural = (n) => `${n} ${n === 1 ? 'photo' : 'photos'}`;

function cameraPhase(phase) {
  camera.dialog.dataset.phase = phase; // starting | live | shooting | picking | failed
  $('cameraStart').disabled = phase === 'starting';
}

function openCamera() {
  const frames = visibleShots();
  const empty = frames.flatMap((s, i) => (s ? [] : [i]));
  // Keep photos already loaded and fill the gaps; a full frame is shot again from scratch.
  camera.targets = empty.length ? empty : frames.map((_, i) => i);
  camera.replacing = !empty.length;
  const { w, h } = state.layout, k = 640 / Math.max(w, h);
  camera.view.width = Math.round(w * k);
  camera.view.height = Math.round(h * k);
  camera.view.style.setProperty('--ratio', w / h);
  camera.dialog.showModal();
  startStream();
}

function stopStream() {
  camera.session++;
  camera.stream?.getTracks().forEach((t) => t.stop());
  camera.stream = null;
  camera.video.srcObject = null;
  $('countdown').textContent = '';
}

const CAMERA_ERRORS = {
  NotAllowedError: 'Camera access is blocked. Allow the camera for this page in your browser, then try again.',
  NotFoundError: 'No camera found. Connect one, or close this and choose photos instead.',
  NotReadableError: 'Another app is using the camera. Close it, then try again.',
};

async function startStream() {
  stopStream();
  const session = camera.session;
  camera.takes = [];
  camera.picks = [];
  $('takes').replaceChildren();
  cameraPhase('starting');
  $('cameraStatus').textContent = 'Waiting for the camera';
  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error(), { friendly: 'The camera only works when the booth is opened over https or from localhost.' });
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        width: { ideal: 1920 }, height: { ideal: 1080 },
        ...(camera.deviceId ? { deviceId: { exact: camera.deviceId } } : { facingMode: camera.facing }),
      },
    });
    if (session !== camera.session) return stream.getTracks().forEach((t) => t.stop());
    camera.stream = stream;
    const track = stream.getVideoTracks()[0];
    const settings = track.getSettings();
    camera.deviceId = TOUCH ? null : settings.deviceId || null;
    $('mirror').checked = (settings.facingMode || camera.facing) !== 'environment';
    track.addEventListener('ended', () => {
      if (session === camera.session) cameraFailed('The camera was disconnected. Reconnect it, then try again.');
    });
    camera.video.srcObject = stream;
    await camera.video.play();
    const inputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    if (session !== camera.session) return;
    camera.inputs = inputs;
    $('switchCamera').hidden = inputs.length < 2;
    cameraPhase('live');
    const need = camera.targets.length;
    $('cameraStatus').textContent = `${takesFor(need)} shots, then pick ${need === 1 ? 'the best one' : `your best ${need}`}`;
    drawLive(session);
  } catch (err) {
    if (session !== camera.session) return;
    cameraFailed(err.friendly || CAMERA_ERRORS[err.name] || "The camera didn't start. Check it's connected, then try again.");
  }
}

function cameraFailed(text) {
  stopStream();
  camera.deviceId = null; // the remembered camera may be the one that is gone
  cameraPhase('failed');
  $('cameraStatus').textContent = text;
}

// Full camera frame, flipped if mirroring is on.
function grabFrame() {
  const v = camera.video, c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  const ctx = c.getContext('2d');
  if ($('mirror').checked) { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
  ctx.drawImage(v, 0, 0);
  return c;
}

// The viewfinder shows the chosen film and the exact crop of the frame.
let liveTick = 0, lastDraw = 0;
function drawLive(session) {
  if (session !== camera.session) return;
  const v = camera.video, c = camera.view;
  const t = performance.now();
  if (v.videoWidth && t - lastDraw > 30) { // about 30 frames a second, to spare the battery
    lastDraw = t;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const crop = cropRect({ source: { width: v.videoWidth, height: v.videoHeight }, zoom: 1, cx: 0.5, cy: 0.5 }, c.width, c.height);
    ctx.save();
    if ($('mirror').checked) { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
    ctx.drawImage(v, ...crop, 0, 0, c.width, c.height);
    ctx.restore();
    developFilm(c, state.film, { strength: state.strength / 100, grain: state.grain, scale: c.width / state.layout.w, seed: liveTick++ });
  }
  requestAnimationFrame(() => drawLive(session));
}

function thumbnail(shot) {
  const { w, h } = state.layout, c = document.createElement('canvas');
  c.width = Math.round(w * 0.4);
  c.height = Math.round(h * 0.4);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(shot.source, ...cropRect(shot, w, h), 0, 0, c.width, c.height);
  developFilm(c, state.film, { strength: state.strength / 100, grain: state.grain, scale: 0.4 });
  return c;
}

async function shoot() {
  const session = camera.session;
  const total = takesFor(camera.targets.length);
  const seconds = +document.querySelector('[name=timer]:checked').value;
  cameraPhase('shooting');
  $('cameraStop').focus();
  for (let n = 1; n <= total; n++) {
    $('cameraStatus').textContent = `Shot ${n} of ${total}`;
    for (let s = seconds; s > 0; s--) {
      $('countdown').textContent = s;
      await wait(1000);
      if (session !== camera.session) return;
    }
    $('countdown').textContent = '';
    const flash = $('flash');
    flash.classList.add('on'); // the white screen also lights the face, so capture while it is lit
    await wait(200);
    if (session !== camera.session) { flash.classList.remove('on'); return; }
    const shot = { id: ++sourceId, source: grabFrame(), zoom: 1, cx: 0.5, cy: 0.5 };
    flash.classList.remove('on');
    camera.takes.push(shot);
    addTake(shot, camera.takes.length - 1);
    await wait(700);
    if (session !== camera.session) return;
  }
  pickPhase();
}

function addTake(shot, i) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'take';
  b.disabled = true; // until the picking phase
  const badge = document.createElement('span');
  badge.className = 'badge';
  b.append(thumbnail(shot), badge);
  b.addEventListener('click', () => {
    const at = camera.picks.indexOf(i);
    if (at >= 0) camera.picks.splice(at, 1);
    else if (camera.targets.length === 1) camera.picks = [i];
    else camera.picks.push(i);
    updatePicks();
  });
  $('takes').append(b);
  b.scrollIntoView({ block: 'nearest', inline: 'end' });
}

function pickPhase() {
  stopStream();
  cameraPhase('picking');
  updatePicks();
  $('takes').firstElementChild?.focus();
}

function updatePicks() {
  const need = camera.targets.length, picked = camera.picks.length;
  [...$('takes').children].forEach((b, i) => {
    const order = camera.picks.indexOf(i) + 1;
    b.setAttribute('aria-pressed', order > 0);
    b.setAttribute('aria-label', order ? `Shot ${i + 1}, picked as number ${order}` : `Shot ${i + 1}`);
    b.querySelector('.badge').textContent = order || '';
    b.disabled = !order && picked === need && need > 1;
  });
  $('cameraStatus').textContent = picked < need
    ? (picked ? `Pick ${need - picked} more` : `Pick ${plural(need)}${need > 1 ? ' in the order you want' : ''}`)
    : camera.replacing ? 'These replace the photos in your frame' : 'Looking good';
  $('usePicks').disabled = !picked;
  $('usePicks').textContent = picked ? `Use ${plural(picked)}` : 'Use photos';
}

$('useCamera').addEventListener('click', openCamera);
$('cameraStart').addEventListener('click', () => (camera.dialog.dataset.phase === 'failed' ? startStream() : shoot()));
$('cameraStop').addEventListener('click', () => {
  if (camera.takes.length) return pickPhase();
  startStream();
});
$('retake').addEventListener('click', startStream);
$('switchCamera').addEventListener('click', () => {
  if (TOUCH) {
    camera.facing = camera.facing === 'user' ? 'environment' : 'user';
    return startStream();
  }
  const ids = camera.inputs.map((d) => d.deviceId);
  camera.deviceId = ids[(ids.indexOf(camera.deviceId) + 1) % ids.length];
  startStream();
});
$('usePicks').addEventListener('click', () => {
  camera.picks.forEach((take, n) => { state.shots[camera.targets[n]] = camera.takes[take]; });
  state.selected = -1;
  showError('');
  camera.dialog.close();
  update();
});
$('cameraClose').addEventListener('click', () => camera.dialog.close());
// iOS freezes the camera when you switch apps, which would leave black shots.
let resumeCamera = false;
document.addEventListener('visibilitychange', () => {
  const { phase } = camera.dialog.dataset;
  if (document.hidden && camera.dialog.open && (phase === 'live' || phase === 'shooting')) {
    if (camera.takes.length) return pickPhase();
    stopStream();
    resumeCamera = true;
  } else if (!document.hidden && resumeCamera) {
    resumeCamera = false;
    if (camera.dialog.open) startStream();
  }
});
// Runs for every way out, Escape included, so the camera light never stays on.
camera.dialog.addEventListener('close', () => {
  stopStream();
  camera.takes = [];
  $('takes').replaceChildren();
});
