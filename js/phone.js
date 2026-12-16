// Phone layout: bottom tabs, pinch to zoom, and a save sheet that goes through the system share menu.

/* ---------- Tabs ---------- */

const booth = document.querySelector('.booth');
const tabs = [...document.querySelectorAll('[data-tab]')];

function showTab(name) {
  booth.dataset.panel = name;
  tabs.forEach((t) => t.setAttribute('aria-pressed', t.dataset.tab === name));
  document.querySelector('.panel').scrollTop = 0;
}
tabs.forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
showTab('photos');

// Keep the chosen film in view in the sideways list.
$('films').addEventListener('change', (e) => {
  if (PHONE.matches) e.target.closest('.tile').scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
});

// iOS shifts the page up for the keyboard and doesn't always put it back.
for (const id of ['caption', 'date']) {
  $(id).addEventListener('blur', () => setTimeout(() => scrollTo(0, 0), 50));
}
$('caption').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });

/* ---------- Pinch to zoom ---------- */

// Tracked on the whole bay, because in an 8-photo frame two fingers don't fit inside one photo.
const fingers = new Map();
const spread = () => {
  const [a, b] = [...fingers.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
};
$('dropArea').addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse') return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const shot = state.shots[state.selected];
  if (fingers.size === 2 && shot) gesture.pinch = { start: Math.max(20, spread()), zoom: shot.zoom };
}, true);
$('dropArea').addEventListener('pointermove', (e) => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (gesture.pinch && fingers.size === 2) setZoom((gesture.pinch.zoom * spread()) / gesture.pinch.start);
}, true);
for (const type of ['pointerup', 'pointercancel']) {
  addEventListener(type, (e) => {
    fingers.delete(e.pointerId);
    if (fingers.size < 2) gesture.pinch = null;
  }, true);
}
// Safari's own page zoom would fight with ours.
$('dropArea').addEventListener('gesturestart', (e) => e.preventDefault());

/* ---------- Save sheet ---------- */

const sheet = { file: null, job: 0 };

// Made as the sheet opens: the share menu only opens straight from a tap, with no waiting in between.
async function openSheet() {
  const job = ++sheet.job;
  select(-1);
  sheet.file = null;
  $('sheetSave').disabled = true;
  $('sheetNote').textContent = 'Developing your print';
  $('sheet').showModal();
  await wait(50);
  try {
    const blob = await exportBlob();
    if (job !== sheet.job) return;
    sheet.file = new File([blob], `instant-booth-${state.layout.count}-${Date.now()}.png`, { type: 'image/png' });
    const canShare = !!navigator.canShare?.({ files: [sheet.file] });
    sheet.share = canShare;
    $('sheetSave').textContent = canShare ? 'Save or share' : 'Save print';
    $('sheetNote').textContent = canShare ? 'Pick Save Image to keep it in Photos' : 'The print goes to your downloads';
    $('sheetSave').disabled = false;
  } catch (err) {
    console.error(err);
    if (job === sheet.job) $('sheetNote').textContent = "The print couldn't be made. Close some other tabs and try again.";
  }
}

$('openSheet').addEventListener('click', openSheet);
$('sheetSave').addEventListener('click', async () => {
  if (sheet.share) {
    try {
      await navigator.share({ files: [sheet.file] });
    } catch (err) {
      if (err.name === 'AbortError') return; // closed the share menu; leave the sheet open
      sheet.share = false;
      $('sheetSave').textContent = 'Save print';
      $('sheetNote').textContent = "Sharing didn't work here. Save the print to your downloads instead.";
      return;
    }
  } else {
    downloadFile(sheet.file, sheet.file.name);
  }
  $('sheet').close();
  playEject();
});
$('sheetStory').addEventListener('click', () => { $('sheet').close(); openStory(); });
$('sheetPrinter').addEventListener('click', () => { $('sheet').close(); sendToPrinter(); });
$('sheetCancel').addEventListener('click', () => $('sheet').close());
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) $('sheet').close(); }); // tap outside
$('sheet').addEventListener('close', () => { sheet.job++; });
