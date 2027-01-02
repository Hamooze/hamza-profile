import { openMedia, makeClip, paint, readClip } from './media.js?v=7';
import { GROUPS, PALETTES, READY, makeReady, paintReady } from './ready.js?v=7';   // browsers keep files for hours, so raise v (and app.js in index.html) when the art changes
import { BACKS, FONTS, INKS, MOVES, makeText } from './text.js';
import { Drawing, PENS, STAMPS, TOOLS } from './draw.js';
import { forgetEverything, sure } from './shared.js';

const $ = (id) => document.getElementById(id);
const canvas = $('screen'), ctx = canvas.getContext('2d', { alpha: false });
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const make = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };
let screen = { w: 240, h: 240, round: false };
let state = null, media = null, playing = null, crop = { zoom: 1, x: 0, y: 0, fit: false };
let tab = 'ready', looking = false, joining = false, busy = false;

// ---- which keychain: typing its four digits gives this phone a key. A link that ends in "#id.key" works too.
const CODE = /^#?([a-f0-9]{12}\.[a-f0-9]{32})$/;
const fromLink = CODE.exec(location.hash);
if (fromLink) {
  if (localStorage.getItem('keychain') !== fromLink[1]) forgetEverything();
  localStorage.setItem('keychain', fromLink[1]); history.replaceState(null, '', location.pathname);
}
let key = localStorage.getItem('keychain');
addEventListener('hashchange', () => { if (CODE.test(location.hash)) location.reload(); });
addEventListener('pageshow', (e) => { if (e.persisted && localStorage.getItem('keychain') !== key) location.reload(); });   // back from Controls, where Quit is

// ---- the devices that belong together. The page is about one of them at a time: "on", or the one this phone connected to.
const saved = (name) => { try { return JSON.parse(localStorage.getItem(name)); } catch { return null; } };
const save = (name, v) => { try { localStorage.setItem(name, JSON.stringify(v)); } catch {} };
let on = localStorage.getItem('keychain.on'), group = saved('keychain.devices') ?? { mine: null, devices: [] };
const device = () => group.devices.find((t) => t.serial === (on ?? group.mine));
const itsName = () => device()?.name ?? 'your keychain';
function goHome() { on = null; localStorage.removeItem('keychain.on'); }   // back to the device this phone connected to
const stateName = () => `keychain.state.${on ?? group.mine ?? ''}`;

async function api(method, path, body, headers = {}) {
  let r;
  if (on) path += `${path.includes('?') ? '&' : '?'}on=${on}`;
  try { r = await fetch(path, { method, body, headers: { authorization: `Bearer ${key}`, ...headers } }); }
  catch { throw new Error('No internet on this phone right now. Your keychain keeps playing what it has.'); }
  if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => ({}))).error ?? 'Something went wrong. Try again.'), { status: r.status });
  return r;
}

// ---- clips are kept on this phone once seen, so opening the page or switching never waits for a download
const mem = new Map();
const shelf = globalThis.caches ? caches.open('keychain').catch(() => null) : Promise.resolve(null);
async function keep(name, bytes) { mem.set(name, bytes); try { await (await shelf)?.put(`/esp32/kept/${name}`, new Response(bytes)); } catch {} }
async function kept(name) {
  if (mem.has(name)) return mem.get(name);
  const r = await (await shelf)?.match(`/esp32/kept/${name}`).catch(() => null);
  if (!r) return null;
  const bytes = new Uint8Array(await r.arrayBuffer()); mem.set(name, bytes); return bytes;
}
async function getClip(id) {
  const have = await kept(id); if (have) return have;
  const bytes = new Uint8Array(await (await api('GET', `api/clip?id=${id}`)).arrayBuffer());
  keep(id, bytes); return bytes;
}
async function drop(id) { for (const n of [id, `${id}.jpg`]) { mem.delete(n); (await shelf)?.delete(`/esp32/kept/${n}`); } }

// ---- the line under the keychain
function say(text, bad = false) { $('said').textContent = text; $('status').classList.toggle('bad', bad); }
const oops = (e) => say(e.message, true);
const live = (seen) => Date.now() - seen < 100000;
const isOnline = () => !!state && live(state.seen);
function describe() {
  if (!state) return say(key ? `Finding ${itsName()}…` : 'Connect your keychain, or look around first.');
  const c = state.clips.find((c) => c.id === state.current);
  const on = device() ? ` on ${itsName()}` : '', to = device() ? ` to ${itsName()}` : '';
  if (!c) return say(`Pick something to play${on}.`);
  if (state.playing === c.id) return say(isOnline() ? `Playing ${c.name}${on}` : `${device() ? `${itsName()} is offline` : 'Offline'}, still playing ${c.name}`);
  if (isOnline()) return say(state.have?.includes(c.id) ? `Switching to ${c.name}${on}…` : `Sending ${c.name}${to}…`);
  say(`${c.name} is next${on}. Turn on its hotspot.`);
}

// ---- the preview plays like the real screen does
let frame = 0, due = 0;
function show(p) { playing = p; frame = 0; due = 0; paintNow(); }
function paintNow() {
  if (tab === 'draw' && media?.kind === 'drawing' && pen) return drawing.paint(ctx);
  if (!playing?.length) { ctx.fillStyle = '#050b0d'; ctx.fillRect(0, 0, screen.w, screen.h); return; }
  const f = playing[Math.min(frame, playing.length - 1)];
  if (media?.crop) paint(ctx, f.image, screen, crop); else ctx.drawImage(f.image, 0, 0, screen.w, screen.h);
}
requestAnimationFrame(function tick(t) {
  if (playing?.length > 1 && t >= due) { frame = (frame + 1) % playing.length; paintNow(); due = Math.max(due, t - 200) + playing[frame].ms; }
  shopTick(t); requestAnimationFrame(tick);
});
function setScreen(s) {
  const other = s && (s.w !== screen.w || s.h !== screen.h || s.round !== screen.round);
  if (other) { screen = s; drawing = new Drawing(screen); if (media && !busy) close(); }   // what was being made has the wrong size now
  if (canvas.width !== screen.w || canvas.height !== screen.h) { canvas.width = screen.w; canvas.height = screen.h; }
  $('case').classList.toggle('round', !!screen.round); $('clips').classList.toggle('round', !!screen.round);
  paintNow();
}

const bitmaps = (frames) => Promise.all(frames.map(async (f) => ({ ms: f.ms, image: await createImageBitmap(new Blob([f.jpeg], { type: 'image/jpeg' })) })));
let shown = null;
async function showCurrent() {
  if (media) return;
  const id = state?.current;
  if (!id && !state) {   // nothing connected: show off a little
    if (shown === 'demo') return;
    shown = 'demo'; const r = READY.find((r) => r.id === 'guy'); return show(calm ? makeReady(r, PALETTES[r.pal], screen).slice(0, 1) : makeReady(r, PALETTES[r.pal], screen));
  }
  if (!id) { shown = null; return show(null); }
  if (shown === id) return;
  shown = id;
  try {
    const frames = await bitmaps((await readClip(await getClip(id))).frames);
    if (!media && shown === id) show(frames);
  } catch (e) { if (shown === id) shown = null; if (navigator.onLine) oops(e); }
}

// ---- the folder of clips
async function thumb(c, el) {
  try {
    let jpg = await kept(`${c.id}.jpg`);
    if (!jpg) {
      const whole = await kept(c.id), bytes = whole ?? new Uint8Array(await (await api('GET', `api/clip?id=${c.id}`, undefined, { range: 'bytes=0-65535' })).arrayBuffer());
      jpg = (await readClip(bytes, 1)).frames[0]?.jpeg.slice(); if (!jpg) return;
      keep(`${c.id}.jpg`, jpg);
    }
    const [f] = await bitmaps([{ jpeg: jpg, ms: 0 }]);
    el.width = f.image.width; el.height = f.image.height; el.getContext('2d').drawImage(f.image, 0, 0);
  } catch {}
}
let listed = '';
function showDevices() {
  $('devices').hidden = !key || group.devices.length < 2;
  $('libraryName').textContent = device() ? `Clips on ${itsName()}` : 'My clips'; $('send').textContent = `Put it on ${device() ? itsName() : 'my keychain'}`;
  $('chain').toggleAttribute('hidden', device()?.kind === 'headclip');
  const rows = group.devices.map((t) => {
    const here = t === device(), mine = here && state && state.seen >= t.seen, seen = mine ? state.seen : t.seen, playing = mine ? state.clips.find((c) => c.id === state.playing)?.name : t.playing;
    return { ...t, here, on: t.ready && live(seen), how: !t.ready ? 'Not set up yet' : !live(seen) ? 'Offline' : playing ? `Live, playing ${playing}` : 'Live' };
  });
  const now = JSON.stringify(rows.map((t) => [t.serial, t.name, t.here, t.on, t.how]));
  if (now === listed) return;   // so whoever is moving through the list with a keyboard keeps their place
  listed = now;
  $('deviceList').replaceChildren(...rows.map((t) => {
    const b = make('button', { type: 'button', disabled: !t.ready, onclick: () => openDevice(t.serial) },
      make('i', { className: `dot${t.on ? ' on' : ''}` }), make('span', {}, make('b', { textContent: t.name }), make('small', { textContent: t.how })), make('small', { className: 'serial', textContent: t.serial }));
    if (t.here) b.setAttribute('aria-current', 'true');
    return make('li', {}, b);
  }));
}
let deviceTimer;
async function findDevices() {
  clearTimeout(deviceTimer);
  if (!key) return;
  const mine = key;
  try { const g = await (await api('GET', 'api/devices')).json(); if (mine !== key) return; group = g; save('keychain.devices', g); showDevices();
    if (on && !g.devices.some((t) => t.serial === on && t.ready)) openDevice(g.mine);   // it was taken off the list
    if (!media && !busy && !state) describe(); } catch {}
  if (!document.hidden) deviceTimer = setTimeout(findDevices, 20000);
}
function openDevice(serial) {
  if (busy || serial === (on ?? group.mine)) return;
  turn++; clearTimeout(timer);
  if (serial === group.mine) goHome(); else { on = serial; localStorage.setItem('keychain.on', serial); }
  newest = 0; hurryUntil = 0; shown = null; showAll = false; state = saved(stateName());
  if (!media) show(null);
  if (state) setScreen(state.screen);
  render(); if (!media) { describe(); showCurrent(); }
  refresh(); scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
}
const thumbs = new Map(), FEW = 3;
let showAll = false;
$('more').onclick = () => { showAll = !showAll; render(); };
function render() {
  const inside = !!key || looking;
  $('connect').hidden = inside && (!!key || !joining); $('maker').hidden = !inside; $('library').hidden = !state?.clips.length || (tab === 'draw' && media?.kind === 'drawing');
  $('sendbar').hidden = !media;
  $('case').classList.toggle('editing', !!media?.crop); $('case').classList.toggle('drawing', tab === 'draw' && media?.kind === 'drawing');
  document.body.classList.toggle('sketch', tab === 'draw' && media?.kind === 'drawing' && !busy);
  for (const t of ['ready', 'text', 'draw', 'upload']) { $(t).hidden = t !== tab; $(`tab-${t}`).setAttribute('aria-selected', t === tab); $(`tab-${t}`).tabIndex = t === tab ? 0 : -1; }
  $('frameIt').hidden = !media?.crop; $('scribble').hidden = media?.kind !== 'image'; $('pick').textContent = media?.crop ? 'Choose another' : 'Choose a GIF, photo or video';
  $('paletteRow').hidden = !(media && item && tab === 'ready');
  showDevices(); $('dot').hidden = !state; $('dot').classList.toggle('on', !!isOnline());
  // A few at a time, so making something new is never far down. The chosen and starred ones always show.
  const every = state?.clips ?? [], top = (c) => c.id === state.current || c.id === state.favorite, first = new Set([...every.filter(top), ...every.filter((c) => !top(c))].slice(0, FEW));
  $('more').hidden = every.length <= FEW; $('more').textContent = showAll ? 'Show fewer' : `Show all ${every.length}`;
  $('clips').replaceChildren(...every.filter((c) => showAll || first.has(c)).map((c) => {
    if (!thumbs.has(c.id)) { const el = make('canvas'); thumbs.set(c.id, el); thumb(c, el); }
    const secs = Math.max(1, Math.round(c.ms / 1000)), starred = c.id === state.favorite;
    const where = c.id === state.playing ? 'Playing' : c.id === state.current ? 'Up next' : c.frames > 1 ? `${secs} second${secs > 1 ? 's' : ''}` : 'Picture';
    const play = make('button', { className: 'play', onclick: () => choose(c.id) }, thumbs.get(c.id), make('span', {}, make('b', { textContent: c.name }), make('small', { textContent: where })));
    play.setAttribute('aria-label', `Play ${c.name}, ${where}`); if (c.id === state.current) play.setAttribute('aria-current', 'true');
    const star = make('button', { className: 'icon star', textContent: starred ? '★' : '☆', onclick: () => favorite(c.id) });
    star.setAttribute('aria-label', `Favorite ${c.name}`); star.setAttribute('aria-pressed', starred);
    const remove = make('button', { className: 'icon remove', textContent: '✕' }); remove.setAttribute('aria-label', `Delete ${c.name}`);
    sure(remove, 'Delete?', () => act(async () => { const r = await api('DELETE', `api/clip?id=${c.id}`); drop(c.id); thumbs.delete(c.id); return r; }));
    return make('li', { className: c.id === state.current ? 'on' : '' }, play, star, remove);
  }));
}
// Changes show at once and are put back if the website says no. Only the newest answer counts.
let turn = 0, newest = 0;
function accept(s) {
  if (s.v < newest) return watch();   // answers can arrive out of order
  newest = s.v ?? 0;
  state = s; save(stateName(), s);
  setScreen(s.screen); render(); if (!media && !busy) describe(); showCurrent(); watch();
}
async function act(run, guess) {
  const mine = ++turn, before = state;
  if (guess) { state = { ...state, ...guess }; render(); describe(); showCurrent(); }
  try { const s = await (await run()).json(); if (mine === turn) accept(s); return true; }
  catch (e) { if (mine === turn) { if (guess) { state = before; render(); showCurrent(); } oops(e); } return false; }
}
function choose(id) { if (media) close(); act(() => api('POST', `api/select?id=${id}&at=${Date.now()}`), { current: id }); scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' }); }
const favorite = (id) => act(() => api('POST', `api/favorite?id=${id}`), { favorite: state.favorite === id ? null : id });

// Looks often while a clip is on its way, and now and then otherwise. That also tells the keychain someone is here.
let timer, hurryUntil = 0;
function watch() {
  clearTimeout(timer);
  if (!key) return;
  const waiting = state?.current && state.current !== state.playing;
  if (!waiting) hurryUntil = 0; else if (!hurryUntil) hurryUntil = Date.now() + 180000;
  timer = setTimeout(async () => {
    if (document.hidden) return;
    const mine = turn;
    try { const s = await (await api('GET', 'api/state')).json(); if (mine === turn) return accept(s); } catch {}
    watch();
  }, waiting && Date.now() < hurryUntil ? 1500 : 20000);
}
const refresh = () => act(() => api('GET', 'api/state'));
document.addEventListener('visibilitychange', () => { if (!document.hidden && key && !busy) { refresh(); findDevices(); } });
addEventListener('online', () => { if (key && !busy) refresh(); });

// ---- choices are rows of little buttons where one is pressed
function chips(box, list, look, picked, start = 0) {
  const all = list.map((v, i) => {
    const b = make('button', { type: 'button', className: 'chip' }); look(b, v);
    b.onclick = () => { all.forEach((x) => x.setAttribute('aria-pressed', x === b)); picked(v, i); };
    b.setAttribute('aria-pressed', i === start); return b;
  });
  box.replaceChildren(...all); return all;
}
const named = (b, v) => { b.textContent = v.name; };
const swatch = (color, name) => (b) => { b.classList.add('swatch'); b.setAttribute('aria-label', name); b.append(make('i', { style: `background:${color}` })); };

// ---- ready-made
let item = null, palette = null, stalls = [];
const inView = new IntersectionObserver((all) => all.forEach((e) => { e.target.seen = e.isIntersecting; }));
function shop(group) {
  inView.disconnect();
  stalls = READY.filter((r) => group === 'all' || r.group === group).map((r) => {
    const el = make('canvas', { width: 120, height: 120 }), b = make('button', { type: 'button' }, el, make('span', { textContent: r.name }));
    b.setAttribute('aria-pressed', r === item);
    b.onclick = () => { if (item !== r) palette = PALETTES[r.pal]; item = r; stalls.forEach((s) => s.b.setAttribute('aria-pressed', s.b === b)); colors(); showReady(); scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' }); };
    inView.observe(el); const first = () => paintReady(el.getContext('2d'), r, 0.3, PALETTES[r.pal]); first(); r.pic?.decode().then(first, () => {});
    return { r, el, b };
  });
  $('shop').replaceChildren(...stalls.map((s) => make('li', {}, s.b)));
}
let nextStall = 0;
function shopTick(t) {   // a few of the visible ones per frame, so a phone stays cool
  if (calm || tab !== 'ready' || $('maker').hidden || media) return;
  for (let n = 0, looked = 0; n < 3 && looked < stalls.length; looked++) {
    const s = stalls[nextStall++ % stalls.length]; if (!s.el.seen) continue;
    paintReady(s.el.getContext('2d'), s.r, (t / 1000 / s.r.secs) % 1, PALETTES[s.r.pal]); n++;
  }
}
function colors() {
  chips($('palettes'), PALETTES, (b, p) => { b.classList.add('swatch'); b.setAttribute('aria-label', p.name); b.append(make('i', { style: `background:linear-gradient(90deg,${p.bg} 0 34%,${p.a} 34% 67%,${p.b} 67%)` })); }, (p) => { palette = p; showReady(); }, PALETTES.indexOf(palette));
}
function showReady() {
  const r = item; if (r.pic && !r.pic.complete) return r.pic.decode().then(() => { if (item === r) showReady(); }, () => say('That picture did not load. Try again.'));
  media = { kind: 'art', name: item.name, frames: makeReady(item, palette, screen) };
  say(item.name); render(); show(media.frames);
}

// ---- text
const style = { text: '', font: FONTS[0], move: MOVES[2], ink: INKS[0][1], back: BACKS[0], speed: 3 };
let textJob;
function typed(wait = 0) {
  clearTimeout(textJob);
  textJob = setTimeout(() => {
    if (tab !== 'text') return;
    $('speedRow').hidden = style.move.id === 'still';
    const frames = makeText({ ...style, move: style.move.id }, screen);
    if (!frames) { media = null; render(); shown = null; showCurrent(); return say('Type something below.'); }
    const at = media?.kind === 'art' ? frame % frames.length : 0;
    media = { kind: 'art', name: style.text.trim().replace(/\s+/g, ' ').slice(0, 30), frames };
    say(media.name);
    render(); show(frames); frame = at;
  }, wait);
}
$('words').oninput = () => { style.text = $('words').value; typed(150); };
$('speed').oninput = () => { style.speed = Number($('speed').value); typed(80); };
chips($('fonts'), FONTS, named, (v) => { style.font = v; typed(); });
chips($('moves'), MOVES, named, (v) => { style.move = v; typed(); }, 2);
chips($('inks'), INKS, (b, [n, c]) => swatch(c, n)(b), ([, c]) => { style.ink = c; typed(); });
chips($('backs'), BACKS, (b, v) => {
  const el = make('canvas', { width: 38, height: 38 }), c = el.getContext('2d'); c.scale(38 / 240, 38 / 240); v.paint(c, 0);
  b.classList.add('swatch'); b.setAttribute('aria-label', v.name); b.append(el);
}, (v) => { style.back = v; typed(); });

// ---- draw
let drawing = new Drawing(screen), pen = null, tool = 'pen', color = PENS[0], stamp = STAMPS[0];
function drawn() { media = { kind: 'drawing', name: 'Doodle', frames: drawing.frames($('wiggle').checked) }; render(); show(media.frames); }
function startDrawing() { drawn(); say('Draw on the screen with your finger.'); }
chips($('tools'), TOOLS, (b, [, n]) => { b.textContent = n; }, ([t]) => { tool = t; $('stampRow').hidden = t !== 'stamp'; });
chips($('stamps'), STAMPS, (b, s) => { b.textContent = s + '\uFE0E'; b.classList.add('stamp'); }, (s) => { stamp = s; });
chips($('pens'), PENS, (b, c) => swatch(c, c)(b), (c) => { color = c; });
$('pens').querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-label', ['Dark purple', 'White', 'Red', 'Pink', 'Orange', 'Yellow', 'Lime', 'Green', 'Light blue', 'Blue', 'Purple', 'Brown'][i]));
$('wiggle').onchange = drawn;
$('undo').onclick = () => { drawing.undo(); drawn(); };
sure($('wipe'), 'Clear all?', () => { drawing.clear(); drawn(); });
$('scribble').onclick = () => {
  const photo = make('canvas', { width: screen.w, height: screen.h }); paint(photo.getContext('2d'), media.frames[0].image, screen, crop);
  drawing.clear(); drawing.photo = photo; openTab('draw');
};

// ---- upload
let job = 0, file = null;
async function open(start = 0) {
  const mine = ++job;
  busy = $('send').disabled = true; say('Opening it…');
  try {
    const m = await openMedia(file, screen, { start, onProgress: (p) => { if (mine === job) say(`Opening it… ${Math.round(p * 100)}%`); } });
    if (mine !== job) return;
    media = { ...m, crop: true, name: file.name.replace(/\.\w{2,5}$/, '') };
    $('startRow').hidden = !(m.kind === 'video' && m.length > 1.5);
    if (m.kind === 'video') { $('start').max = Math.max(0, m.length - 1).toFixed(1); $('start').value = m.start; $('startOut').textContent = `${m.start.toFixed(1)} s`; }
    say('Drag the picture to move it.');
    render(); show(m.frames);
  } catch (e) { if (mine === job) { if (!media) close(); oops(e); } }
  finally { if (mine === job) busy = $('send').disabled = false; }
}
$('file').onchange = () => { file = $('file').files[0]; $('file').value = ''; if (!file) return; crop = { zoom: 1, x: 0, y: 0, fit: false }; $('zoom').value = 1; $('fit').checked = false; open(); };
$('zoom').oninput = () => { crop.zoom = Number($('zoom').value); paintNow(); };
$('fit').onchange = () => { crop.fit = $('fit').checked; crop.x = crop.y = 0; paintNow(); };
$('start').oninput = () => { $('startOut').textContent = `${Number($('start').value).toFixed(1)} s`; };
$('start').onchange = () => open(Number($('start').value));

// ---- tabs
function openTab(name) {
  if (busy) return;
  job++; tab = name; media = null; item = null; shown = null; clearTimeout(textJob);
  stalls.forEach((s) => s.b.setAttribute('aria-pressed', false));
  if (name === 'text') return typed();
  if (name === 'draw') return startDrawing();
  show(null); render(); showCurrent(); if (state || !looking) describe(); else say('Pick something to see how it looks.');
}
function close() { openTab(tab === 'draw' || tab === 'text' ? 'ready' : tab); }
const tabs = [...document.querySelectorAll('[role=tab]')];
tabs.forEach((b, i) => {
  b.onclick = () => openTab(b.id.slice(4));
  b.onkeydown = (e) => { const to = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (to) { const n = tabs[(i + to + tabs.length) % tabs.length]; n.focus(); n.click(); } };
});
$('cancel').onclick = close;
$('tryIt').onclick = () => { looking = true; joining = false; openTab('ready'); };

// ---- connecting with the four digits
let checking = false;
async function connect() {
  const code = $('code').value;
  if (checking) return;
  if (code.length !== 4) { $('code').focus(); return say('The code has 4 digits.', true); }
  checking = $('code').disabled = $('join').disabled = true; say('Checking…');
  try {
    const { key: mine } = await (await api('POST', 'api/pair', JSON.stringify({ code }))).json();
    forgetEverything(); localStorage.setItem('keychain', key = mine); state = null; newest = 0; on = null; group = { mine: null, devices: [] }; joining = looking = false;
    $('code').value = ''; $('code').blur(); say('Got it! Finding your clips…');
    await findDevices();
    if (await refresh() && media) say('Connected! Now you can send this one.');
    render(); scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
  } catch (e) { $('code').value = ''; oops(e); }
  finally { checking = $('code').disabled = $('join').disabled = false; if (!key) $('code').focus(); }
}
$('codeForm').onsubmit = (e) => { e.preventDefault(); connect(); };
$('code').oninput = () => { const v = $('code').value.replace(/[^0-9]/g, '').slice(0, 4); if (v !== $('code').value) $('code').value = v; if (v.length === 4) connect(); };

// ---- fingers on the preview: they draw, or move the picture
const at = (e) => { const r = canvas.getBoundingClientRect(), b = canvas.clientLeft, k = screen.w / canvas.clientWidth; return [(e.clientX - r.left - b) * k, (e.clientY - r.top - b) * k]; };
const clamp = (v) => Math.max(-1, Math.min(1, v));
function slide(dx, dy) {
  const im = playing[frame].image, k = (crop.fit ? Math.min : Math.max)(screen.w / im.width, screen.h / im.height) * crop.zoom;
  const ox = Math.abs(im.width * k - screen.w) / 2, oy = Math.abs(im.height * k - screen.h) / 2;
  if (ox > 0.5) crop.x = clamp(crop.x + dx / ox);
  if (oy > 0.5) crop.y = clamp(crop.y + dy / oy);
  paintNow();
}
const fingers = new Map(); let spread = 0;
canvas.onpointerdown = (e) => {
  if (busy) return;
  if (media?.kind === 'drawing') { if (pen !== null) return; pen = e.pointerId; canvas.setPointerCapture(e.pointerId); playing = null; drawing.begin(tool, color, Number($('size').value), stamp, ...at(e)); return paintNow(); }
  if (!media?.crop) return;
  canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, e); spread = 0;
};
canvas.onpointerup = canvas.onpointercancel = (e) => { if (pen === e.pointerId) { pen = null; return startDrawing(); } fingers.delete(e.pointerId); spread = 0; };
canvas.onpointermove = (e) => {
  if (pen === e.pointerId) { for (const p of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) drawing.move(...at(p)); return paintNow(); }
  const was = fingers.get(e.pointerId); if (!media?.crop || !was) return;
  const scale = screen.w / canvas.clientWidth;
  fingers.set(e.pointerId, e);
  if (fingers.size === 1) return slide((e.clientX - was.clientX) * scale, (e.clientY - was.clientY) * scale);
  const [a, b] = [...fingers.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  if (spread) { crop.zoom = Math.max(1, Math.min(4, crop.zoom * (d / spread))); $('zoom').value = crop.zoom; paintNow(); }
  spread = d;
};
canvas.onkeydown = (e) => {
  const d = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
  if (media?.crop && d) { e.preventDefault(); slide(...d); }
};

// ---- sending
$('send').onclick = async () => {
  if (!key) { joining = true; render(); $('connect').scrollIntoView({ block: 'center' }); return say('Connect your keychain first.', true); }
  if (media.kind === 'drawing' && drawing.empty && !drawing.steps.length) return say('Draw something first.', true);
  const name = media.name, from = media, controls = [...document.querySelectorAll('#maker button, #maker input, #maker textarea, #sendbar button')];
  busy = true; render(); controls.forEach((el) => (el.disabled = true));
  try {
    say('Getting it ready…');
    const clip = await makeClip(media, screen, media.crop ? { ...crop } : { zoom: 1, x: 0, y: 0, fit: false }, (p) => say(`Getting it ready… ${Math.round(p * 100)}%`));
    say(`Sending ${name}…`);
    turn++;
    const s = await (await api('POST', `api/upload?name=${encodeURIComponent(name)}`, clip, { 'content-type': 'application/octet-stream' })).json();
    keep(s.current, clip); busy = false; if (from.kind === 'drawing') drawing = new Drawing(screen);
    close(); accept(s); scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
  } catch (e) { busy = false; render(); oops(e); } finally { busy = false; controls.forEach((el) => (el.disabled = false)); }
};

chips($('groups'), GROUPS, (b, g) => { b.textContent = g[0].toUpperCase() + g.slice(1); }, shop); shop('all');
setScreen(); render(); describe();
if (!key) showCurrent(); else {
  state = saved(stateName());
  findDevices();
  if (state) { setScreen(state.screen); render(); describe(); showCurrent(); } else describe();
  const mine = turn;
  api('GET', 'api/state').then((r) => r.json()).then((s) => { if (mine === turn) accept(s); }).catch((e) => {
    if (mine !== turn) return;
    if (e.status === 401 || e.status === 403) { forgetEverything(); key = null; state = null; render(); shown = null; showCurrent(); }
    oops(e); watch();
  });
}
