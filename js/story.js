// 9:16 image for Stories, Reels and TikTok, with the print placed on a background.
const STORY = {
  w: 1080, h: 1920,
  // Kept clear of the print: the apps draw their own buttons and text here.
  top: 250, bottom: 320, side: 90,
};
const BACKDROPS = [
  { id: 'blur', name: 'Blurred photo' },
  { id: 'curtain', name: 'Curtain' },
  { id: 'black', name: 'Black', color: '#17181a' },
  { id: 'butter', name: 'Butter', color: '#ffe08a' },
  { id: 'pink', name: 'Pink', color: '#f9b9c8' },
];
const story = { backdrop: BACKDROPS[0], tilt: true, print: null, photo: null, file: null, job: 0 };

function drawBackdrop(ctx) {
  const { w, h } = STORY, { id, color } = story.backdrop;
  if (color) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
  } else if (id === 'curtain') {
    const pleat = 135;
    for (let x = 0; x < w; x += pleat) {
      const g = ctx.createLinearGradient(x, 0, x + pleat, 0);
      [[0, '#0b473f'], [0.3, '#14695d'], [0.46, '#1a7567'], [0.7, '#11594f'], [0.92, '#0a423a'], [1, '#0b473f']]
        .forEach(([at, c]) => g.addColorStop(at, c));
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, pleat + 1, h);
    }
  } else {
    // Blur by shrinking, then growing in steps. ctx.filter isn't available in every browser.
    let from = story.photo;
    let crop = cropRect({ source: from, zoom: 1, cx: 0.5, cy: 0.5 }, w, h);
    for (const size of [216, 54, 18, 54, 216]) {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = Math.round((size * h) / w);
      const cctx = c.getContext('2d');
      cctx.imageSmoothingQuality = 'high';
      cctx.drawImage(from, ...crop, 0, 0, c.width, c.height);
      from = c;
      crop = [0, 0, c.width, c.height];
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(from, 0, 0, w, h);
    ctx.fillStyle = 'rgba(0,0,0,.22)';
    ctx.fillRect(0, 0, w, h);
  }
}

function drawStory(canvas) {
  const { w, h, top, bottom, side } = STORY, { print } = story;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  drawBackdrop(ctx);

  // A single strip would leave the story half empty, so it comes as a pair, like a real booth.
  const copies = print.height > print.width * 2.4 ? 2 : 1;
  const gap = copies === 2 ? 56 : 0;
  const angles = !story.tilt ? [0, 0] : copies === 2 ? [-3, 2.5] : [-3];
  const safeW = w - side * 2, safeH = h - top - bottom;
  // Tilting needs extra room; 5% covers 3 degrees at these shapes.
  const k = Math.min((safeW - gap) / (print.width * copies), safeH / print.height) * (story.tilt ? 0.95 : 1);
  const pw = print.width * k, ph = print.height * k;
  const total = pw * copies + gap;
  ctx.imageSmoothingQuality = 'high';
  for (let i = 0; i < copies; i++) {
    ctx.save();
    ctx.translate((w - total) / 2 + pw / 2 + i * (pw + gap), top + safeH / 2);
    ctx.rotate((angles[i] * Math.PI) / 180);
    ctx.shadowColor = 'rgba(0,0,0,.45)';
    ctx.shadowBlur = 48;
    ctx.shadowOffsetY = 22;
    ctx.drawImage(print, -pw / 2, -ph / 2, pw, ph);
    ctx.restore();
  }
}

// The file is made ahead of time: browsers only allow sharing straight from a tap.
async function refreshStory() {
  const job = ++story.job;
  story.file = null;
  $('storySave').disabled = $('storyShare').disabled = true;
  const canvas = $('storyPreview');
  await wait(30); // let the dialog or the tapped option appear first
  if (job !== story.job) return;
  drawStory(canvas);
  const blob = encodeCanvas(canvas, 'image/jpeg', 0.93);
  if (!blob) {
    $('storyError').textContent = "The story couldn't be made. Close some other tabs and try again.";
    return;
  }
  story.file = new File([blob], `instant-booth-story-${Date.now()}.jpg`, { type: 'image/jpeg' });
  $('storySave').disabled = $('storyShare').disabled = false;
  $('storyShare').hidden = !navigator.canShare?.({ files: [story.file] });
  $('storyNote').textContent = $('storyShare').hidden ? 'Sized 9:16 for Stories, Reels and TikTok.' : 'Share it, or pick Save Image to keep it in Photos.';
}

function openStory() {
  story.print = document.createElement('canvas');
  renderPrint(story.print, 1, false);
  const i = state.shots.findIndex(Boolean);
  story.photo = developShot(state.shots[i], layoutSlots(state.layout)[i], 0.5, i, false);
  $('storyError').textContent = '';
  $('story').showModal();
  refreshStory();
}

radioTiles($('backdrops'), 'backdrop', 'Background', BACKDROPS, (b) => b === story.backdrop,
  (b) => [b.name], (b) => { story.backdrop = b; refreshStory(); });

$('makeStory').addEventListener('click', openStory);
$('storyTilt').addEventListener('change', (e) => { story.tilt = e.target.checked; refreshStory(); });
$('storyClose').addEventListener('click', () => $('story').close());
$('story').addEventListener('close', () => {
  story.job++;
  story.print = story.photo = story.file = null;
});
$('storySave').addEventListener('click', () => {
  downloadFile(story.file, story.file.name);
  $('status').textContent = 'Story sent to your downloads';
  $('story').close();
});
$('storyShare').addEventListener('click', async () => {
  $('storyError').textContent = '';
  try {
    await navigator.share({ files: [story.file] });
  } catch (err) {
    // AbortError just means the share sheet was dismissed.
    if (err.name !== 'AbortError') $('storyError').textContent = "Sharing didn't work here. Save the image, then post it from your gallery.";
  }
});
