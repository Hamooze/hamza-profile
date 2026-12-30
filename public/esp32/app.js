import { openMedia, makeClip, paint, readClip } from './media.js';

const $ = (id) => document.getElementById(id);
const canvas = $('screen'), ctx = canvas.getContext('2d', { alpha: false });
let screen = { w: 240, h: 240, round: true };
let state = null, media = null, file = null, playing = null, crop = { zoom: 1, x: 0, y: 0, fit: false };

// ---- which keychain: the code on its screen opens this page with "#id.key"
const CODE = /^#?([a-f0-9]{12}\.[a-f0-9]{32})$/;
const fromLink = CODE.exec(location.hash);
if (fromLink) { localStorage.setItem('keychain', fromLink[1]); history.replaceState(null, '', location.pathname); }
let key = localStorage.getItem('keychain');
addEventListener('hashchange', () => { if (CODE.test(location.hash)) location.reload(); });

async function api(method, path, body, headers = {}) {
  let r;
  try { r = await fetch(path, { method, body, headers: { authorization: `Bearer ${key}`, ...headers } }); }
  catch { throw new Error('No internet right now. Check your connection and try again.'); }
  if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => ({}))).error ?? 'Something went wrong. Try again.'), { status: r.status });
  return r;
}

// ---- status line
function say(title, detail = '', bad = false) {
  const b = document.createElement('b'); b.textContent = title;
  $('status').replaceChildren(...(title ? [b] : []), detail);
  $('status').classList.toggle('bad', bad);
}
const oops = (e) => say('', e.message, true);
function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 2 ? 'just now' : m < 60 ? `${m} minutes ago` : m < 120 ? 'an hour ago' : m < 2880 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`;
}
function describe() {
  if (!state) return;
  const c = state.clips.find((c) => c.id === state.current);
  if (!c) return say('Your keychain is connected', 'Add something for it to play.');
  if (state.playing === c.id) return say(c.name, 'Playing on your keychain');
  say(c.name, `Waiting for your keychain. Turn on your hotspot and press its button to get it now. It was last online ${ago(state.seen)}.`);
}

// ---- the preview plays like the real screen does
let frame = 0, due = 0;
function show(p) { playing = p; frame = 0; due = 0; draw(); }
function draw() {
  if (!playing?.length) { ctx.fillStyle = '#050b0d'; ctx.fillRect(0, 0, screen.w, screen.h); return; }
  const f = playing[frame];
  if (media) paint(ctx, f.image, screen, crop); else ctx.drawImage(f.image, 0, 0, screen.w, screen.h);
}
requestAnimationFrame(function tick(t) {
  if (playing?.length > 1 && t >= due) { frame = (frame + 1) % playing.length; draw(); due = Math.max(due, t - 200) + playing[frame].ms; }
  requestAnimationFrame(tick);
});
function setScreen(s) {
  if (s) screen = s;
  canvas.width = screen.w; canvas.height = screen.h;
  $('case').classList.toggle('round', !!screen.round); $('clips').classList.toggle('round', !!screen.round);
  draw();
}

const bitmaps = (frames) => Promise.all(frames.map(async (f) => ({ ms: f.ms, image: await createImageBitmap(new Blob([f.jpeg], { type: 'image/jpeg' })) })));
let shown = null;
async function showCurrent() {
  if (media) return;
  if (!state?.current) { shown = null; return show(null); }
  if (shown === state.current) return;
  const id = shown = state.current;
  try {
    const bytes = new Uint8Array(await (await api('GET', `api/clip?id=${id}`)).arrayBuffer());
    const frames = await bitmaps((await readClip(bytes)).frames);
    if (!media && shown === id) show(frames);
  } catch (e) { shown = null; oops(e); }
}

// ---- library
function thumb(c, el) {
  api('GET', `api/clip?id=${c.id}`, undefined, { range: 'bytes=0-65535' }).then(async (r) => {
    const { w, h, frames } = await readClip(new Uint8Array(await r.arrayBuffer()), 1);
    if (!frames.length) return;
    el.width = w; el.height = h;
    el.getContext('2d').drawImage((await bitmaps(frames))[0].image, 0, 0);
  }).catch(() => {});
}
const thumbs = new Map();
function render() {
  $('connect').hidden = !!key || !!media || trying; $('home').hidden = !!media || (!key && !trying); $('edit').hidden = !media;
  $('case').classList.toggle('editing', !!media);
  $('library').hidden = !!media || !state?.clips.length;
  $('clips').replaceChildren(...(state?.clips ?? []).map((c) => {
    const li = document.createElement('li'), play = document.createElement('button'), text = document.createElement('span');
    const name = document.createElement('b'), note = document.createElement('small'), remove = document.createElement('button');
    if (!thumbs.has(c.id)) { const el = document.createElement('canvas'); thumbs.set(c.id, el); thumb(c, el); }
    name.textContent = c.name;
    const length = c.frames > 1 ? `${(c.ms / 1000).toFixed(1)} seconds` : 'Photo';
    note.textContent = c.id === state.playing ? 'On your keychain now' : c.id === state.current ? 'Next up' : length;
    text.append(name, note);
    play.className = 'play'; play.append(thumbs.get(c.id), text); play.setAttribute('aria-label', `Play ${c.name}`);
    if (c.id === state.current) play.setAttribute('aria-current', 'true');
    play.onclick = () => act(() => api('POST', `api/select?id=${c.id}`));
    remove.className = 'remove'; remove.textContent = 'Delete'; remove.setAttribute('aria-label', `Delete ${c.name}`);
    remove.onclick = () => {
      if (remove.classList.contains('sure')) return act(() => api('DELETE', `api/clip?id=${c.id}`));
      remove.classList.add('sure'); remove.textContent = 'Delete?';
      setTimeout(() => { remove.classList.remove('sure'); remove.textContent = 'Delete'; }, 3000);
    };
    li.append(play, remove);
    return li;
  }));
}
async function update(r) { state = await r.json(); setScreen(state.screen); render(); describe(); showCurrent(); watch(); }
async function act(run) { try { await update(await run()); } catch (e) { oops(e); } }

// While something is on its way, look every few seconds for up to three minutes. Otherwise leave the server alone.
let timer, watchUntil = 0;
function watch(restart = true) {
  clearTimeout(timer);
  if (restart) watchUntil = Date.now() + 180000;
  if (!state?.current || state.current === state.playing || Date.now() > watchUntil) return;
  timer = setTimeout(async () => {
    if (document.hidden) return;
    try { state = await (await api('GET', 'api/state')).json(); if (!media) { render(); describe(); } } catch {}
    watch(false);
  }, 6000);
}
const refresh = () => act(() => api('GET', 'api/state'));
document.addEventListener('visibilitychange', () => { if (!document.hidden && key && !media) refresh(); });

// ---- choosing and framing
let trying = false, job = 0;
$('tryIt').onclick = () => { trying = true; render(); say('', 'Pick something to see how it will look.'); };
async function open(start = 0) {
  const mine = ++job;
  $('send').disabled = true;
  say('Opening…');
  try {
    const m = await openMedia(file, screen, { start, onProgress: (p) => { if (mine === job) say('Opening…', `${Math.round(p * 100)}%`); } });
    if (mine !== job) return;
    media = m;
    $('startRow').hidden = !(m.kind === 'video' && m.length > 1.5);
    if (m.kind === 'video') { $('start').max = Math.max(0, m.length - 1).toFixed(1); $('start').value = m.start; $('startOut').textContent = `${m.start.toFixed(1)} s`; }
    const s = m.frames.reduce((a, f) => a + f.ms, 0) / 1000;
    say(file.name, m.frames.length > 1 ? `${s.toFixed(1)} seconds` : 'Photo');
    render(); show(m.frames);
  } catch (e) { if (mine === job) { if (!media) close(); oops(e); } }
  finally { if (mine === job) $('send').disabled = false; }
}
function close() { job++; media = null; file = null; $('file').value = ''; shown = null; show(null); render(); showCurrent(); }
$('file').onchange = () => { file = $('file').files[0]; if (!file) return; crop = { zoom: 1, x: 0, y: 0, fit: false }; $('zoom').value = 1; $('fit').checked = false; open(); };
$('cancel').onclick = () => { close(); if (state) describe(); else say(''); };
$('zoom').oninput = () => { crop.zoom = Number($('zoom').value); draw(); };
$('fit').onchange = () => { crop.fit = $('fit').checked; crop.x = crop.y = 0; draw(); };
$('start').oninput = () => { $('startOut').textContent = `${Number($('start').value).toFixed(1)} s`; };
$('start').onchange = () => open(Number($('start').value));

const clamp = (v) => Math.max(-1, Math.min(1, v));
function slide(dx, dy) {
  const im = playing[frame].image, k = (crop.fit ? Math.min : Math.max)(screen.w / im.width, screen.h / im.height) * crop.zoom;
  const ox = Math.abs(im.width * k - screen.w) / 2, oy = Math.abs(im.height * k - screen.h) / 2;
  if (ox > 0.5) crop.x = clamp(crop.x + dx / ox);
  if (oy > 0.5) crop.y = clamp(crop.y + dy / oy);
  draw();
}
const fingers = new Map(); let spread = 0;
canvas.onpointerdown = (e) => { if (!media) return; canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, e); spread = 0; };
canvas.onpointerup = canvas.onpointercancel = (e) => { fingers.delete(e.pointerId); spread = 0; };
canvas.onpointermove = (e) => {
  const was = fingers.get(e.pointerId); if (!media || !was) return;
  const scale = screen.w / canvas.clientWidth;
  fingers.set(e.pointerId, e);
  if (fingers.size === 1) return slide((e.clientX - was.clientX) * scale, (e.clientY - was.clientY) * scale);
  const [a, b] = [...fingers.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  if (spread) { crop.zoom = Math.max(1, Math.min(4, crop.zoom * (d / spread))); $('zoom').value = crop.zoom; draw(); }
  spread = d;
};
canvas.onkeydown = (e) => {
  const d = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
  if (media && d) { e.preventDefault(); slide(...d); }
};

// ---- sending
$('send').onclick = async () => {
  if (!key) return say('', 'Connect your keychain first: press its button and scan the code with your camera.', true);
  const locked = [$('send'), $('cancel'), $('zoom'), $('fit'), $('start')];
  locked.forEach((el) => (el.disabled = true));
  try {
    say('Getting it ready…');
    const clip = await makeClip(media, screen, { ...crop }, (p) => say('Getting it ready…', `${Math.round(p * 100)}%`));
    say('Sending…', `${(clip.length / 1048576).toFixed(1)} MB`);
    const r = await api('POST', `api/upload?name=${encodeURIComponent(file.name.replace(/\.\w{2,5}$/, ''))}`, clip, { 'content-type': 'application/octet-stream' });
    close(); await update(r);
  } catch (e) { oops(e); } finally { locked.forEach((el) => (el.disabled = false)); }
};

setScreen(); render();
if (key) { say('Finding your keychain…'); api('GET', 'api/state').then(update).catch((e) => {
  if (e.status === 401 || e.status === 403) { localStorage.removeItem('keychain'); key = null; render(); }
  oops(e);
}); }
