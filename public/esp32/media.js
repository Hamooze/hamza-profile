// Turns whatever the person picked into small frames, then into a clip the keychain can play.
import { openGif } from './gif.js';

const MB = 1024 * 1024;
export const MAX_FILE = 10 * MB;   // what can be picked. It is made small here on the phone and never sent whole.
export const MAX_CLIP = 3 * MB;    // the most the keychain can take, because it holds the old clip and the new one at once
export const MAX_SECONDS = 15;
const VIDEO_FPS = 15, MAX_FRAMES = 300;

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const pause = () => new Promise((r) => setTimeout(r));

// Frames are kept just big enough to zoom into, so a long GIF does not fill the phone's memory.
function shrink(source, w, h, target) {
  const k = Math.min(1, (target * 1.6) / Math.min(w, h));
  const c = canvasOf(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return c;
}

export async function openMedia(file, screen, { start = 0, onProgress = () => {} } = {}) {
  if (file.size > MAX_FILE) throw new Error('That file is too big. Pick one under 10 MB.');
  const target = Math.max(screen.w, screen.h);
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (String.fromCharCode(...head) === 'GIF8') {
    const gif = openGif(await file.arrayBuffer());
    const every = Math.ceil(gif.count / MAX_FRAMES), frames = [];
    let i = 0, last = performance.now();
    for (const f of gif.frames()) {
      if (i % every === 0) frames.push({ image: shrink(f.canvas, gif.w, gif.h, target), ms: f.delay });
      else frames.at(-1).ms += f.delay;
      i++;
      if (performance.now() - last > 40) { onProgress(i / gif.count); await pause(); last = performance.now(); }
    }
    return { kind: 'gif', frames };
  }
  if (file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name)) return openVideo(file, target, start, onProgress);

  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { kind: 'image', frames: [{ image: shrink(img, img.naturalWidth, img.naturalHeight, target), ms: 1000 }] };
  } catch {
    throw new Error('This file can’t be opened here. Try a GIF, a photo, or a short video.');
  } finally { URL.revokeObjectURL(url); }
}

async function openVideo(file, target, start, onProgress) {
  const url = URL.createObjectURL(file);
  const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' });
  const event = (name) => new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error('This video took too long to open. Try a shorter one.')), 15000);
    v.addEventListener(name, () => { clearTimeout(timer); ok(); }, { once: true });
    v.addEventListener('error', () => { clearTimeout(timer); no(new Error('This video can’t be opened here. Try an MP4 or a GIF.')); }, { once: true });
  });
  try {
    const ready = event('loadeddata');
    v.src = url; v.load();
    await ready;
    const length = Number.isFinite(v.duration) ? v.duration : MAX_SECONDS;
    const from = Math.min(start, Math.max(0, length - 0.5)), span = Math.min(MAX_SECONDS, length - from);
    const n = Math.max(1, Math.floor(span * VIDEO_FPS)), frames = [];
    for (let i = 0; i < n; i++) {
      const t = from + i / VIDEO_FPS;
      if (Math.abs(v.currentTime - t) > 0.001) { const sought = event('seeked'); v.currentTime = t; await sought; }
      frames.push({ image: shrink(v, v.videoWidth, v.videoHeight, target), ms: Math.round(1000 / VIDEO_FPS) });
      onProgress((i + 1) / n);
    }
    return { kind: 'video', frames, length, start: from };
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}

// crop = { zoom >= 1, x, y } where x and y slide the picture between -1 and 1. "fit" shows all of it.
export function paint(ctx, image, screen, crop) {
  const { w, h } = screen;
  const k = (crop.fit ? Math.min(w / image.width, h / image.height) : Math.max(w / image.width, h / image.height)) * crop.zoom;
  const iw = image.width * k, ih = image.height * k;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, (w - iw) / 2 + (crop.x * Math.abs(iw - w)) / 2, (h - ih) / 2 + (crop.y * Math.abs(ih - h)) / 2, iw, ih);
}

const jpeg = (canvas, q) => new Promise((r) => canvas.toBlob(async (b) => r(new Uint8Array(await b.arrayBuffer())), 'image/jpeg', q));

export async function makeClip(media, screen, crop, onProgress = () => {}) {
  const c = canvasOf(screen.w, screen.h), ctx = c.getContext('2d', { alpha: false });
  // Better than this looks no different on a screen this small, but takes half as long again to send. Best quality first, as
  // long as three clips like it fit on the keychain. Then a little less quality, and only then every second or third frame.
  const tries = [[media.kind === 'art' ? 0.76 : 0.74, 1, 2 * MB], [0.62, 1], [0.5, 1], [0.62, 2], [0.5, 2], [0.5, 3], [0.35, 4]];
  for (const [q, every, most = MAX_CLIP] of tries) {
    const parts = [], times = [];
    let size = 16, over = false;
    for (let i = 0; i < media.frames.length; i++) {
      const f = media.frames[i];
      if (i % every) { times[times.length - 1] += f.ms; continue; }
      paint(ctx, f.image, screen, crop);
      if (screen.round) { // the corners are never seen, so do not spend bytes on them
        ctx.globalCompositeOperation = 'destination-in';
        ctx.beginPath(); ctx.arc(screen.w / 2, screen.h / 2, Math.min(screen.w, screen.h) / 2 + 1, 0, 7); ctx.fill();
        ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, screen.w, screen.h);
        ctx.globalCompositeOperation = 'source-over';
      }
      const j = await jpeg(c, q);
      const prev = parts.at(-1);
      if (prev && prev.length === j.length && prev.every((v, n) => v === j[n])) { times[times.length - 1] += f.ms; continue; }
      parts.push(j); times.push(f.ms); size += 8 + j.length;
      onProgress((i + 1) / media.frames.length);
      if (size > most) { over = true; break; }
    }
    if (over) continue;
    const out = new Uint8Array(size), dv = new DataView(out.buffer);
    out.set([75, 67, 76, 49]);
    dv.setUint16(4, screen.w, true); dv.setUint16(6, screen.h, true); dv.setUint16(8, parts.length, true); dv.setUint32(12, size, true);
    let at = 16 + parts.length * 8;
    parts.forEach((p, i) => {
      dv.setUint32(16 + i * 8, p.length, true); dv.setUint16(20 + i * 8, Math.min(65535, times[i]), true);
      out.set(p, at); at += p.length;
    });
    return out;
  }
  throw new Error('This is too long to fit on the keychain. Pick a shorter one.');
}

// Reads a clip back so the page can show what the keychain is playing. Works on just the first part of a file too.
export async function readClip(bytes, limit = Infinity) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint16(8, true), frames = [];
  let at = 16 + n * 8;
  for (let i = 0; i < n && frames.length < limit; i++) {
    const len = dv.getUint32(16 + i * 8, true);
    if (at + len > bytes.length) break;
    frames.push({ jpeg: bytes.subarray(at, at + len), ms: dv.getUint16(20 + i * 8, true) });
    at += len;
  }
  return { w: dv.getUint16(4, true), h: dv.getUint16(6, true), frames };
}
