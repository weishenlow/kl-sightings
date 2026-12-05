// Runs in the witness's browser on the "Report a sighting" page.
// 1. Finds faces in the photo (or a still frame of a video) and pixelates them.
// 2. Lets the witness drag extra boxes over anything else that should be hidden.
// 3. Uploads the untouched original (kept private as evidence) plus the blurred copy
//    (the only version other people ever see; it has no GPS/EXIF data).
import { FaceDetector, FilesetResolver } from '/vendor/mediapipe/vision_bundle.mjs';
import exifr from '/vendor/exifr/lite.esm.mjs';

const $ = (id) => document.getElementById(id);
const form = $('postForm');
const fileInput = $('file');
const canvas = $('canvas');
const ctx = canvas.getContext('2d');
const status = $('blurStatus');
const submitBtn = $('submitBtn');
const MAX_SIDE = 1600;

let source = null;      // ImageBitmap / canvas of the (downscaled) picture
let autoBoxes = [];     // faces found automatically
let manualBoxes = [];   // boxes the witness drew
let ready = false;

let detectorPromise = null;
function getDetector() {
  detectorPromise ??= FilesetResolver.forVisionTasks('/vendor/mediapipe/wasm')
    .then((fs) => FaceDetector.createFromOptions(fs, {
      baseOptions: { modelAssetPath: '/models/blaze_face_short_range.tflite' },
      runningMode: 'IMAGE',
      minDetectionConfidence: 0.35,
    }));
  return detectorPromise;
}

// The face model works best on close-up faces, so we also scan the picture in
// overlapping tiles to catch smaller faces further away.
function findFaces(detector, img) {
  const W = img.width; const H = img.height;
  const boxes = [];
  const regions = [[0, 0, W, H]];
  const tw = W * 0.6; const th = H * 0.6;
  for (const x of [0, W - tw]) for (const y of [0, H - th]) regions.push([x, y, tw, th]);
  regions.push([W * 0.2, H * 0.2, tw, th]);
  const tile = document.createElement('canvas');
  for (const [x, y, w, h] of regions) {
    tile.width = Math.round(w); tile.height = Math.round(h);
    tile.getContext('2d').drawImage(img, x, y, w, h, 0, 0, tile.width, tile.height);
    for (const d of detector.detect(tile).detections) {
      const b = d.boundingBox;
      boxes.push({ x: x + b.originX, y: y + b.originY, w: b.width, h: b.height });
    }
  }
  return boxes;
}

function pixelate(box) {
  // Grow the box a little so hair/edges are covered too.
  const pad = 0.3;
  const x = Math.max(0, box.x - box.w * pad);
  const y = Math.max(0, box.y - box.h * pad);
  const w = Math.min(canvas.width - x, box.w * (1 + 2 * pad));
  const h = Math.min(canvas.height - y, box.h * (1 + 2 * pad));
  if (w < 2 || h < 2) return;
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(w / Math.max(8, w / 6)));
  small.height = Math.max(1, Math.round(h / Math.max(8, w / 6)));
  small.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, small.width, small.height);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, small.width, small.height, x, y, w, h);
  ctx.imageSmoothingEnabled = true;
}

function redraw(preview) {
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  [...autoBoxes, ...manualBoxes].forEach(pixelate);
  if (preview) {
    ctx.strokeStyle = '#ffcc00'; ctx.lineWidth = Math.max(2, canvas.width / 400);
    ctx.strokeRect(preview.x, preview.y, preview.w, preview.h);
  }
}

async function loadSource(file) {
  if (file.type.startsWith('image/')) {
    return createImageBitmap(file, { imageOrientation: 'from-image' });
  }
  // Video: grab a still frame to show in search results.
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  video.src = URL.createObjectURL(file);
  await new Promise((ok, bad) => { video.onloadeddata = ok; video.onerror = () => bad(new Error('Cannot read this video')); });
  video.currentTime = Math.min(1, (video.duration || 2) / 2);
  await new Promise((ok) => { video.onseeked = ok; });
  const c = document.createElement('canvas');
  c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0);
  URL.revokeObjectURL(video.src);
  return c;
}

function toLocalInput(d) {
  const kl = new Date(d.getTime() + 8 * 3600e3);
  return kl.toISOString().slice(0, 16);
}

fileInput.addEventListener('change', async () => {
  ready = false; autoBoxes = []; manualBoxes = [];
  const file = fileInput.files[0];
  if (!file) return;
  $('preview').hidden = false;
  status.textContent = 'Looking for faces to blur…';
  submitBtn.disabled = true;

  // Pre-fill the time from the camera's own timestamp when there is one.
  let when = null;
  try {
    const ex = await exifr.parse(file, ['DateTimeOriginal', 'CreateDate']);
    when = ex?.DateTimeOriginal || ex?.CreateDate || null;
  } catch { /* not every file has EXIF */ }
  const occurred = $('occurredAt');
  if (when instanceof Date && !isNaN(when)) {
    occurred.value = toLocalInput(when);
    $('exifNote').textContent = 'Time filled in from your camera. Change it if it is wrong.';
  } else if (!occurred.value) {
    occurred.value = toLocalInput(new Date(file.lastModified || Date.now()));
    $('exifNote').textContent = 'Please check this time is when you saw it.';
  }

  try {
    const img = await loadSource(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    source = img;
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const detector = await getDetector();
    const scaled = document.createElement('canvas');
    scaled.width = canvas.width; scaled.height = canvas.height;
    scaled.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    autoBoxes = findFaces(detector, scaled);
    redraw();
    status.textContent = autoBoxes.length
      ? `Blurred ${autoBoxes.length} face area(s). Check the picture below.`
      : 'No faces found. Check the picture below and drag a box over any face we missed.';
    if (file.type.startsWith('video/')) {
      status.textContent += ' For videos, only this blurred still is shown to others.';
    }
    ready = true;
    submitBtn.disabled = false;
  } catch (err) {
    console.error(err);
    status.textContent = 'Sorry, we could not blur this file, so it cannot be posted. Try a JPG photo or an MP4 video.';
  }
});

// Drag to add a blur box (works with mouse and touch).
let start = null;
const toCanvas = (e) => {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (canvas.width / r.width), y: (e.clientY - r.top) * (canvas.height / r.height) };
};
const boxFrom = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
canvas.addEventListener('pointerdown', (e) => { if (!ready) return; start = toCanvas(e); canvas.setPointerCapture(e.pointerId); e.preventDefault(); });
canvas.addEventListener('pointermove', (e) => { if (start) redraw(boxFrom(start, toCanvas(e))); });
canvas.addEventListener('pointerup', (e) => {
  if (!start) return;
  const b = boxFrom(start, toCanvas(e));
  start = null;
  if (b.w > 8 && b.h > 8) {
    // Manual boxes are not padded, so pre-shrink to undo the padding in pixelate().
    manualBoxes.push({ x: b.x + b.w * 0.1875, y: b.y + b.h * 0.1875, w: b.w / 1.6, h: b.h / 1.6 });
  }
  redraw();
});
$('undoBox').addEventListener('click', () => { manualBoxes.pop(); if (ready) redraw(); });

$('category').addEventListener('change', (e) => { $('urgent').hidden = e.target.value !== 'violence'; });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!form.reportValidity()) return;
  if (!ready) { status.textContent = 'Please wait until the blurred preview appears.'; return; }
  submitBtn.disabled = true;
  submitBtn.textContent = 'Uploading…';
  redraw();
  const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.85));
  const data = new FormData(form);
  data.set('faces_blurred', String(autoBoxes.length + manualBoxes.length));
  data.append('blurred', blob, 'blurred.jpg');
  try {
    const res = await fetch(form.action, { method: 'POST', body: data });
    if (res.redirected) { location.href = res.url; return; }
    const html = await res.text();
    document.open(); document.write(html); document.close();
  } catch {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Post sighting';
    status.textContent = 'Upload failed. Check your internet connection and try again.';
  }
});
