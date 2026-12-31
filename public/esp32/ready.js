// The ready-made clips. Each one is drawn by code in a 240 x 240 space, so they cost nothing to load and come in any
// colors. draw(c, t, p): t runs from 0 to 1 and must end where it began, p is one of the palettes.
export const PALETTES = [
  { name: 'Candy', bg: '#ff5fc4', ink: '#1d1140', a: '#fff06a', b: '#6ef3ff', c: '#ffffff' },
  { name: 'Acid', bg: '#1d1140', ink: '#08041a', a: '#b8ff2e', b: '#ff5fc4', c: '#2fe0ff' },
  { name: 'Ice', bg: '#bfe9ff', ink: '#12306b', a: '#3c7bff', b: '#ffffff', c: '#ff8ad1' },
  { name: 'Sunset', bg: '#3a0f5c', ink: '#1a0530', a: '#ff7a1a', b: '#ffd23f', c: '#ff3f6e' },
  { name: 'Terminal', bg: '#03180b', ink: '#010a04', a: '#39ff6a', b: '#c8ffd6', c: '#128a3c' },
  { name: 'Ink', bg: '#000000', ink: '#000000', a: '#ffffff', b: '#a9a9a9', c: '#5c5c5c' },
];
const TAU = Math.PI * 2, S = 240, { sin, cos, floor, abs, max, min, hypot, atan2 } = Math;
const MONO = 'ui-monospace, Menlo, Consolas, monospace';
const wave = (t, k = 1, shift = 0) => sin(TAU * (t * k + shift));
const rand = (n) => { const x = sin(n * 127.1 + 11.7) * 43758.5453; return x - floor(x); };
const fill = (c, color) => { c.fillStyle = color; c.fillRect(0, 0, S, S); };
function words(c, text, x, y, size, color, align = 'center', weight = 800) {
  c.font = `${weight} ${size}px ${MONO}`; c.textAlign = align; c.textBaseline = 'middle'; c.fillStyle = color; c.fillText(text, x, y);
}
const popped = (c, text, x, y, size, color, shade, d = 5) => { words(c, text, x + d, y + d, size, shade); words(c, text, x, y, size, color); };
function sprite(c, rows, colors, x, y, px) {
  rows.forEach((row, j) => [...row].forEach((ch, i) => { if (colors[ch]) { c.fillStyle = colors[ch]; c.fillRect(floor(x + i * px), floor(y + j * px), px, px); } }));
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function blend(stops, v) {   // v from 0 to 1 along a list of colors
  const at = min(0.9999, max(0, v)) * (stops.length - 1), i = floor(at), f = at - i;
  return stops[i].map((q, k) => q + (stops[i + 1][k] - q) * f);
}
// Pictures worked out dot by dot, on a coarse grid so they stay chunky.
const grid = Object.assign(document.createElement('canvas'), { width: 60, height: 60 }), gridCtx = grid.getContext('2d'), dots = gridCtx.createImageData(60, 60);
function pixels(c, color) {
  for (let y = 0, k = 0; y < 60; y++) for (let x = 0; x < 60; x++, k += 4) { const q = color((x - 29.5) / 30, (y - 29.5) / 30, x, y); dots.data[k] = q[0]; dots.data[k + 1] = q[1]; dots.data[k + 2] = q[2]; dots.data[k + 3] = 255; }
  gridCtx.putImageData(dots, 0, 0); c.imageSmoothingEnabled = false; c.drawImage(grid, 0, 0, S, S); c.imageSmoothingEnabled = true;
}
function checker(c, a, b, size, dx = 0, dy = 0) {
  fill(c, a); c.fillStyle = b; dx = ((dx % (size * 2)) + size * 2) % (size * 2); dy = ((dy % (size * 2)) + size * 2) % (size * 2);
  for (let y = -2; y * size < S; y++) for (let x = -2; x * size < S; x++) if ((x + y) & 1) c.fillRect(x * size + dx, y * size + dy, size, size);
}

// Flower parts: a filled shape with a dark edge, a line with a dark edge, and the flowers used more than once.
function shape(c, color, ink, edge, path) { c.beginPath(); path(); c.fillStyle = color; c.fill(); if (edge) { c.strokeStyle = ink; c.lineWidth = edge; c.lineJoin = 'round'; c.stroke(); } }
function outlined(c, color, ink, w, path) { c.lineCap = c.lineJoin = 'round'; for (const [q, k] of [[ink, w + 8], [color, w]]) { c.beginPath(); path(); c.strokeStyle = q; c.lineWidth = k; c.stroke(); } }
function tulip(c, x, y, k, lean, color, light, ink) {   // it stands at x and leans from the ground up
  const top = x + lean * 150;
  outlined(c, '#2f9e44', ink, 9 * k, () => { c.moveTo(x, 262); c.quadraticCurveTo(x, (y + 262) / 2, top, y + 24 * k); });
  for (const s of [-1, 1]) shape(c, '#37b24d', ink, 4, () => { c.moveTo(x, 256); c.quadraticCurveTo(x + s * 46 * k, 230, x + s * 40 * k + lean * 60, 256 - 92 * k); c.quadraticCurveTo(x + s * 6 * k, 212, x, 256); });
  c.save(); c.translate(top, y); c.rotate(lean * 1.4); c.scale(k, k);
  shape(c, color, ink, 5, () => { c.moveTo(-34, -34); c.quadraticCurveTo(-42, 10, -20, 29); c.quadraticCurveTo(0, 41, 20, 29); c.quadraticCurveTo(42, 10, 34, -34); c.lineTo(15, -14); c.lineTo(0, -44); c.lineTo(-15, -14); c.closePath(); });
  shape(c, light, ink, 4, () => { c.moveTo(0, -44); c.quadraticCurveTo(25, -8, 0, 33); c.quadraticCurveTo(-25, -8, 0, -44); }); c.restore();
}
function blossom(c, x, y, r, turn, ink) {
  c.save(); c.translate(x, y); c.rotate(turn);
  for (let i = 0; i < 5; i++) { c.rotate(TAU / 5); shape(c, i % 2 ? '#ffc4e1' : '#ffd6ea', ink, 3, () => { c.moveTo(0, 0); c.quadraticCurveTo(-r * 0.75, -r * 0.6, -r * 0.24, -r); c.lineTo(0, -r * 0.8); c.lineTo(r * 0.24, -r); c.quadraticCurveTo(r * 0.75, -r * 0.6, 0, 0); }); }
  for (let i = 0; i < 5; i++) { c.rotate(TAU / 5); c.fillStyle = '#ff4f9a'; c.fillRect(-1.5, -r * 0.5, 3, r * 0.4); } shape(c, '#ffe066', ink, 2.5, () => c.arc(0, 0, r * 0.17, 0, TAU)); c.restore();
}

const HEART = ['..aa...aa..', '.aaaa.aaaa.', 'awwaaaaaaaa', 'awaaaaaaaaa', 'aaaaaaaaaaa', '.aaaaaaaaa.', '..aaaaaaa..', '...aaaaa...', '....aaa....', '.....a.....'];
const CAT = ['a..........a', 'aa........aa', 'apa......apa', 'aaaaaaaaaaaa', 'aaaaaaaaaaaa', 'aaeaaaaaaeaa', 'aaeaaaaaaeaa', 'aaaaaaaaaaaa', 'aoaaannaaaoa', 'aaaanaanaaaa', '.aaaaaaaaaa.', '..aaaaaaaa..'];
const GHOST = ['....aaaa....', '..aaaaaaaa..', '.aaaaaaaaaa.', '.aaeeaaeeaa.', 'aaaeeaaeeaaa', 'aaaeeaaeeaaa', 'aaaaaaaaaaaa', 'aaoaammaaoaa', 'aaaaammaaaaa', 'aaaaaaaaaaaa', 'aaaaaaaaaaaa'];
const FEET = [['aa.aaa.aaa.a', 'a...a...a...'], ['aaa.aaa.aaaa', '.a...a...a..']];
const DUCK = ['....yyy.....', '...yyyyy....', '...yeyyyoo..', '...yyyyyoo..', '....yyy.....', 'y..yyyyyyy..', 'yyyyyywwyyy.', 'yyyyywwwyyy.', '.yyyyyyyyy..', '..yyyyyyy...'];
const BUG = ['.a......a.', '..a.aa.a..', '...eaae...', 'a.bbaabb.a', '.abwaabba.', '..bbaabb..', 'aabbaawbaa', '..bbaabb..', '.a.baab.a.', 'a...bb...a'];

export const GROUPS = ['all', 'cute', 'flowers', 'code', 'trippy', 'signs'];
export const READY = [
  { id: 'guy', name: 'Pink guy', group: 'cute', secs: 4.4, pal: 0, draw(c, t, p) {   // the one who lives on the keychain while it has no clips
    fill(c, p.bg); const line = rgb(p.bg).reduce((a, v) => a + v) < 230 ? p.a : p.ink, look = [0, 0, 1, 1, 0, -1, -1, 0][floor(t * 8) % 8] * 10, blink = t > 0.5 && t < 0.535;
    for (const x of [80, 160]) { if (blink) { c.fillStyle = line; c.fillRect(x - 27, 93, 54, 6); continue; } shape(c, '#ffffff', '', 0, () => c.arc(x, 96, 27, 0, TAU)); shape(c, p.ink, '', 0, () => c.arc(x + look, 96, 13, 0, TAU)); }
    c.strokeStyle = line; c.lineWidth = 6; c.lineCap = 'butt'; c.beginPath(); c.arc(120, 132, 24, 0.35, Math.PI - 0.35); c.stroke(); } },
  { id: 'heart', name: 'Heartbeat', group: 'cute', secs: 1.2, pal: 0, draw(c, t, p) {
    fill(c, p.bg); for (let i = 0; i < 16; i++) sprite(c, HEART, { a: p.a, w: p.a }, (i % 4) * 60 + ((floor(i / 4) % 2) * 30) - 20, ((floor(i / 4) * 60 + t * 60 + 60) % 300) - 40, 2);
    const beat = t < 0.15 ? sin(t / 0.15 * Math.PI) : t > 0.25 && t < 0.45 ? sin((t - 0.25) / 0.2 * Math.PI) * 0.6 : 0, px = 14 + beat * 3;
    sprite(c, HEART, { a: p.ink, w: p.ink }, 128 - px * 5.5, 128 - px * 5, Math.ceil(px)); sprite(c, HEART, { a: '#ff1f4b', w: '#ffffff' }, 120 - px * 5.5, 120 - px * 5, Math.ceil(px)); } },
  { id: 'cat', name: 'Cat', group: 'cute', secs: 2.4, pal: 2, draw(c, t, p) {
    checker(c, p.bg, p.b, 30, t * 60, t * 60); const blink = t > 0.44 && t < 0.5, bob = floor(abs(wave(t, 1)) * 2) * 5;
    sprite(c, CAT, { a: p.ink, p: '#ff8ad1', e: blink ? p.ink : p.a, n: '#ffffff', o: '#ff8ad1' }, 36, 34 + bob, 14);
    if (blink) { c.fillStyle = '#fff'; c.fillRect(64, 120 + bob, 14, 4); c.fillRect(162, 120 + bob, 14, 4); }
    if (t > 0.55 && t < 0.92) popped(c, 'meow', 176, 26, 30, '#ffffff', p.ink, 3); } },
  { id: 'ghost', name: 'Ghost', group: 'cute', secs: 1.6, pal: 1, draw(c, t, p) {
    fill(c, p.bg); for (let i = 0; i < 26; i++) { c.fillStyle = [p.a, p.b, p.c][i % 3]; const on = (i + floor(t * 4)) % 4; if (on) c.fillRect(floor(rand(i) * 58) * 4, floor(rand(i + 50) * 58) * 4, on === 1 ? 8 : 4, on === 1 ? 8 : 4); }
    const y = 30 + wave(t) * 10, m = { a: '#ffffff', e: p.ink, o: '#ff8ad1', m: p.ink }; sprite(c, [...GHOST, ...FEET[floor(t * 6) % 2]], m, 36, y, 14); } },
  { id: 'smiley', name: 'Acid smile', group: 'cute', secs: 2.4, pal: 0, draw(c, t, p) {
    fill(c, p.bg); c.fillStyle = p.b; for (let i = 0; i < 12; i++) { const a = (i + t * 2) * TAU / 12; c.beginPath(); c.moveTo(120, 120); c.arc(120, 120, 180, a, a + TAU / 24); c.fill(); }
    c.save(); c.translate(120, 120); c.rotate(wave(t) * 0.22); c.fillStyle = p.ink; c.beginPath(); c.arc(6, 7, 84, 0, TAU); c.fill(); c.fillStyle = '#ffe600'; c.strokeStyle = p.ink; c.lineWidth = 7; c.beginPath(); c.arc(0, 0, 82, 0, TAU); c.fill(); c.stroke();
    c.fillStyle = p.ink; c.beginPath(); c.ellipse(-26, -22, 10, 20, 0, 0, TAU); c.fill(); if (t > 0.6 && t < 0.72) c.fillRect(12, -26, 28, 7); else { c.beginPath(); c.ellipse(26, -22, 10, 20, 0, 0, TAU); c.fill(); } c.lineCap = 'round'; c.beginPath(); c.arc(0, 4, 50, 0.3, Math.PI - 0.3); c.stroke(); c.restore(); } },
  { id: 'cherry', name: 'Cherries', group: 'cute', secs: 1.4, pal: 2, draw(c, t, p) {
    fill(c, p.bg); c.fillStyle = p.b; for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) { c.beginPath(); c.arc(x * 48 + (y % 2) * 24, y * 56 + 14, 9, 0, TAU); c.fill(); }
    const s = wave(t) * 14; c.lineCap = 'round'; c.strokeStyle = '#1f7a34'; c.lineWidth = 9; for (const [x, y] of [[76, 162], [160, 176]]) { c.beginPath(); c.moveTo(138, 40); c.quadraticCurveTo(x + 24 + s / 2, 90, x + s, y - 36); c.stroke(); }
    c.fillStyle = '#36b04f'; c.beginPath(); c.ellipse(170, 44, 36, 16, 0.3 + s / 90, 0, TAU); c.fill();
    for (const [x, y] of [[76, 162], [160, 176]]) { c.fillStyle = '#7d0a24'; c.beginPath(); c.arc(x + s + 4, y + 5, 42, 0, TAU); c.fill(); c.fillStyle = '#ff1f4b'; c.beginPath(); c.arc(x + s, y, 40, 0, TAU); c.fill(); c.fillStyle = '#fff'; c.beginPath(); c.ellipse(x + s - 15, y - 16, 8, 12, 0.6, 0, TAU); c.fill(); } } },
  { id: 'duck', name: 'Duck', group: 'cute', secs: 2, pal: 2, draw(c, t, p) {
    fill(c, p.bg); const y = 44 + floor(wave(t, 2) * 2) * 4; sprite(c, DUCK, { y: '#ffd800', e: '#111', o: '#ff7a1a', w: '#ffb800' }, 38 + floor(wave(t) * 3) * 4, y, 14);
    for (let r = 0; r < 3; r++) { c.fillStyle = [p.a, p.c, p.ink][r]; for (let x = 0; x < 62; x++) { const top = 172 + r * 22 + floor(sin(TAU * (x / 30 + t * (r % 2 ? 1 : -1) + r * 0.3)) * 2) * 4; c.fillRect(x * 4, top, 4, S - top); } } } },

  { id: 'tulips', name: 'Tulips', group: 'flowers', secs: 3, pal: 2, draw(c, t, p) {
    fill(c, p.bg); c.fillStyle = p.b; for (const [x, y, r] of [[40, 44, 18], [62, 38, 23], [88, 46, 16], [176, 66, 15], [196, 60, 20], [218, 68, 13]]) { const u = ((x + t * 300) % 300) - 30; c.beginPath(); c.arc(u, y, r, 0, TAU); c.fill(); }
    for (const [x, y, k, q, l] of [[28, 128, 0.72, '#b061ff', '#d3a4ff'], [212, 122, 0.72, '#ff7a1a', '#ffb26b'], [76, 104, 0.86, '#ffd23f', '#fff0a3'], [170, 100, 0.86, '#ff5fa8', '#ffb3d6'], [122, 88, 1.12, '#ff2d55', '#ff8aa0']]) tulip(c, x, y, k, wave(t, 1, x / 420) * 0.17, q, l, p.ink); } },
  { id: 'daisy', name: 'Daisy', group: 'flowers', secs: 3, pal: 3, draw(c, t, p) {
    fill(c, p.bg); for (let r = 200; r > 0; r -= 40) { c.fillStyle = (r / 40) % 2 ? p.c : p.bg; c.beginPath(); c.arc(120, 120, r + ((t * 80) % 80) - 40, 0, TAU); if (r + ((t * 80) % 80) > 40) c.fill(); }
    c.save(); c.translate(120, 120); c.rotate(t * TAU / 8); for (let i = 0; i < 8; i++) { c.rotate(TAU / 8); c.fillStyle = '#fff'; c.strokeStyle = p.ink; c.lineWidth = 5; c.beginPath(); c.ellipse(0, -62, 27, 40, 0, 0, TAU); c.fill(); c.stroke(); } c.restore();
    c.fillStyle = p.b; c.strokeStyle = p.ink; c.lineWidth = 5; c.beginPath(); c.arc(120, 120, 42, 0, TAU); c.fill(); c.stroke(); c.fillStyle = p.ink; c.beginPath(); c.ellipse(106, 110, 5, 9, 0, 0, TAU); c.ellipse(134, 110, 5, 9, 0, 0, TAU); c.fill(); c.beginPath(); c.arc(120, 120, 21, 0.4, Math.PI - 0.4); c.stroke(); } },
  { id: 'rose', name: 'Rose', group: 'flowers', secs: 3, pal: 0, draw(c, t, p) {
    fill(c, p.bg); c.fillStyle = p.a; for (let i = 0; i < 9; i++) { const u = (rand(i) + t) % 1; c.save(); c.translate(rand(i + 30) * S + wave(t, 1, rand(i)) * 14, u * 290 - 25); c.rotate(TAU * (t + rand(i + 60))); c.beginPath(); c.ellipse(0, 0, 10, 6, 0, 0, TAU); c.fill(); c.restore(); }
    c.save(); c.translate(120, 250); c.rotate(wave(t) * 0.06); c.translate(0, -150);
    outlined(c, '#2f9e44', p.ink, 11, () => { c.moveTo(0, 50); c.quadraticCurveTo(-10, 110, 4, 170); }); for (const s of [-1, 1]) shape(c, '#37b24d', p.ink, 5, () => { c.moveTo(0, 116 + s * 8); c.quadraticCurveTo(s * 26, 72, s * 74, 84); c.quadraticCurveTo(s * 56, 126, 0, 116 + s * 8); });
    const puff = 1 + wave(t, 2) * 0.025; c.scale(puff, puff);
    [['#a30327', 50, 40, 7], ['#cf0f37', 36, 36, 6], ['#f0294f', 22, 31, 5], ['#ff5674', 10, 25, 4]].forEach(([q, out, r, n], k) => { for (let i = 0; i < n; i++) { const a = (i / n) * TAU + k * 0.5 + wave(t, 1, k * 0.1) * 0.05; shape(c, q, p.ink, 4, () => c.arc(cos(a) * out, sin(a) * out, r, 0, TAU)); } });
    c.strokeStyle = p.ink; c.lineWidth = 4; c.beginPath(); for (let i = 0; i < 46; i++) { const a = i / 46 * TAU * 2.1, r = 2 + i * 0.42; c.lineTo(cos(a) * r, sin(a) * r); } c.stroke(); c.restore(); } },
  { id: 'sunflower', name: 'Sunflower', group: 'flowers', secs: 4, pal: 2, draw(c, t, p) {
    fill(c, p.bg); c.fillStyle = p.b; for (let i = 0; i < 12; i++) { const a = (i + t * 2) * TAU / 12; c.beginPath(); c.moveTo(120, 108); c.arc(120, 108, 210, a, a + TAU / 24); c.fill(); }
    outlined(c, '#2f9e44', p.ink, 14, () => { c.moveTo(120, 150); c.lineTo(120, 260); }); for (const s of [-1, 1]) shape(c, '#37b24d', p.ink, 5, () => { c.moveTo(120, 232); c.quadraticCurveTo(120 + s * 26, 186, 120 + s * 84, 200); c.quadraticCurveTo(120 + s * 60, 240, 120, 232); });
    c.save(); c.translate(120, 108); c.rotate(wave(t) * 0.09); for (const [n, r, w, l, q, o] of [[14, 62, 15, 34, '#f08c00', 0.5], [14, 56, 14, 32, '#ffd43b', 0]]) for (let i = 0; i < n; i++) { c.save(); c.rotate((i + o) / n * TAU); shape(c, q, p.ink, 4, () => c.ellipse(0, -r, w, l, 0, 0, TAU)); c.restore(); }
    shape(c, '#5c2e0e', p.ink, 5, () => c.arc(0, 0, 44, 0, TAU)); for (let i = 1; i < 80; i++) { const a = i * 2.39996, r = 4.5 * Math.sqrt(i); c.fillStyle = i % 3 ? '#8f5423' : '#c98a3c'; c.fillRect(cos(a) * r - 2, sin(a) * r - 2, 4, 4); } c.restore();
    const a = t * TAU, x = 120 + cos(a) * 92, y = 96 + sin(a * 2) * 50, d = -sin(a) < 0 ? -1 : 1; c.save(); c.translate(x, y); c.scale(d, 1); c.fillStyle = '#ffffffcc'; for (const s of [-1, 1]) { c.beginPath(); c.ellipse(-2 + s * 5, -13, 6, 11 * (0.6 + 0.4 * abs(wave(t, 24))), s * 0.4, 0, TAU); c.fill(); }
    shape(c, '#ffd400', p.ink, 3, () => c.ellipse(0, 0, 15, 10, 0, 0, TAU)); c.fillStyle = p.ink; c.fillRect(-6, -9, 4, 18); c.fillRect(2, -9, 4, 18); c.beginPath(); c.arc(14, -1, 5, 0, TAU); c.fill(); c.restore(); } },
  { id: 'sakura', name: 'Cherry blossom', group: 'flowers', secs: 4, pal: 3, draw(c, t, p) {
    fill(c, p.bg); shape(c, '#fff3d6', '', 0, () => c.arc(176, 62, 40, 0, TAU));
    const sway = wave(t) * 4; outlined(c, '#6b3f2a', p.ink, 13, () => { c.moveTo(-10, 40); c.quadraticCurveTo(70, 50, 128, 104 + sway); }); outlined(c, '#6b3f2a', p.ink, 8, () => { c.moveTo(58, 56); c.quadraticCurveTo(110, 36, 150, 40 + sway); }); outlined(c, '#6b3f2a', p.ink, 7, () => { c.moveTo(34, 48); c.quadraticCurveTo(44, 96, 34, 132 + sway); });
    [[128, 106, 31], [152, 40, 25], [34, 134, 27], [76, 62, 29], [24, 40, 22]].forEach(([x, y, r], i) => blossom(c, x, y + (i ? sway * 0.8 : sway), r, i + wave(t, 1, i * 0.2) * 0.12, p.ink));
    for (let i = 0; i < 16; i++) { const u = (rand(i) + t * (1 + i % 2)) % 1; c.save(); c.translate(rand(i + 40) * 260 - 10 + u * 40 + sin(TAU * (u * 2 + rand(i))) * 12, u * 270 - 15); c.rotate(TAU * (t * (i % 2 ? 1 : -1) + rand(i + 9))); c.fillStyle = i % 3 ? '#ffb8da' : '#ff86c0'; c.beginPath(); c.ellipse(0, 0, 9, 5, 0, 0, TAU); c.fill(); c.restore(); } } },
  { id: 'lavender', name: 'Lavender', group: 'flowers', secs: 3, pal: 1, draw(c, t, p) {
    fill(c, p.bg); for (let i = 0; i < 22; i++) { c.globalAlpha = 0.35 + 0.65 * abs(wave(t, 1 + (i % 2), rand(i))); c.fillStyle = [p.a, p.b, p.c][i % 3]; c.fillRect(floor(rand(i + 3) * 58) * 4, floor(rand(i + 70) * 30) * 4, 4, 4); } c.globalAlpha = 1;
    [[14, 96], [226, 100], [62, 66], [178, 62], [38, 118], [204, 124], [98, 92], [146, 96], [120, 44]].forEach(([x, y], i) => { const lean = wave(t, 1, x / 300) * 13, at = (v) => [x + lean * (1 - v) ** 1.6, y + (250 - y) * v];
      outlined(c, '#3f9b5a', p.ink, 5, () => { c.moveTo(...at(0)); for (let v = 0.1; v <= 1.01; v += 0.1) c.lineTo(...at(v)); });
      for (let k = 9; k >= 0; k--) { const [u, w] = at(k * 0.052), r = 5.5 + min(k, 4) * 0.9; for (const s of [-1, 1]) shape(c, (k + i) % 2 ? '#8b5cf6' : '#b794ff', p.ink, 2.5, () => c.ellipse(u + s * r * 0.75, w, r, r * 0.8, s * 0.5, 0, TAU)); } }); } },

  { id: 'rain', name: 'Code rain', group: 'code', secs: 2.4, pal: 4, draw(c, t, p) {
    fill(c, p.bg); const set = [...'01{}<>/;=+*#$&アカサタナ']; for (let x = 0; x < 15; x++) { const turns = 1 + floor(rand(x) * 2), head = ((t * turns + rand(x + 9)) % 1) * 26; for (let k = 0; k < 11; k++) { const y = floor(head) - k; if (y < 0 || y > 14) continue; c.globalAlpha = k ? 1 - k / 11 : 1; words(c, set[floor(rand(x * 31 + y * 7) * set.length)], x * 16 + 8, y * 16 + 9, 16, k ? p.a : p.b); } } c.globalAlpha = 1; } },
  { id: 'hello', name: 'Hello world', group: 'code', secs: 3.6, pal: 1, draw(c, t, p) {
    fill(c, p.bg); c.fillStyle = p.b; c.fillRect(0, 0, S, 26); [p.a, p.c, '#fff'].forEach((q, i) => { c.fillStyle = q; c.fillRect(10 + i * 18, 8, 10, 10); });
    const say = 'hello world', n = t < 0.5 ? floor(t / 0.5 * 12) : t < 0.8 ? 11 : floor((1 - t) / 0.2 * 11); words(c, '$ print(', 14, 62, 26, p.c, 'left'); words(c, `"${say.slice(0, n)}"`, 14, 108, 27, p.a, 'left'); words(c, ')', 14, 152, 26, p.c, 'left');
    if (floor(t * 8) % 2) { c.fillStyle = '#fff'; c.fillRect(14, 182, 16, 30); } } },
  { id: 'loading', name: 'Loading', group: 'code', secs: 4, pal: 0, draw(c, t, p) {
    checker(c, p.bg, p.b, 24, t * 48, 0); const v = min(1, floor(t * 11) / 10); c.fillStyle = p.ink; c.fillRect(18, 58, 216, 136); c.fillStyle = '#fff'; c.fillRect(12, 50, 214, 134); c.lineWidth = 5; c.strokeStyle = p.ink; c.strokeRect(12, 50, 214, 134); c.fillStyle = p.ink; c.fillRect(12, 50, 214, 26); words(c, 'loading.exe', 22, 64, 16, '#fff', 'left');
    words(c, ['loading vibes', 'adding glitter', 'feeding the bug', 'almost cute'][min(3, floor(t * 4))], 119, 100, 19, p.ink); c.strokeRect(28, 122, 182, 34); for (let i = 0; i < floor(v * 10); i++) { c.fillStyle = i % 2 ? '#ff5fc4' : '#2fbdff'; c.fillRect(33 + i * 17.4, 127, 14, 24); } words(c, `${floor(v * 100)}%`, 119, 171, 17, p.ink); } },
  { id: 'oops', name: 'Error, error', group: 'code', secs: 2.4, pal: 2, draw(c, t, p) {
    fill(c, p.bg); const n = t < 0.8 ? 1 + floor(t / 0.8 * 7) : 7; for (let i = 0; i < n; i++) { const x = 6 + i * 13, y = 8 + i * 17; c.fillStyle = p.ink; c.fillRect(x + 4, y + 4, 144, 92); c.fillStyle = '#e8e3f4'; c.fillRect(x, y, 144, 92); c.lineWidth = 3; c.strokeStyle = p.ink; c.strokeRect(x, y, 144, 92); c.fillStyle = p.a; c.fillRect(x + 2, y + 2, 140, 20); words(c, 'Error', x + 8, y + 13, 14, '#fff', 'left'); words(c, 'x', x + 132, y + 12, 15, '#fff');
      words(c, 'too cute', x + 72, y + 42, 19, p.ink); c.fillStyle = '#fff'; c.fillRect(x + 48, y + 60, 48, 22); c.strokeRect(x + 48, y + 60, 48, 22); words(c, 'OK', x + 72, y + 72, 14, p.ink); } } },
  { id: 'forever', name: 'while(true)', group: 'code', secs: 4, pal: 1, draw(c, t, p) {
    fill(c, p.bg); const ring = (text, r, size, color, dir) => [...text].forEach((ch, i) => { const a = (i / text.length + t * dir / 2) * TAU; c.save(); c.translate(120 + cos(a) * r, 120 + sin(a) * r); c.rotate(a + Math.PI / 2); words(c, ch, 0, 0, size, color); c.restore(); });
    ring('while(true){ } while(true){ } ', 100, 24, p.a, 2); ring('i++; i++; i++; i++; ', 66, 19, p.b, -2); c.save(); c.translate(120, 120); c.rotate(t * TAU); c.strokeStyle = p.c; c.lineWidth = 11; c.beginPath(); c.arc(0, 0, 26, 0, TAU * 0.72); c.stroke(); c.restore(); } },
  { id: 'bug', name: 'It’s a feature', group: 'code', secs: 3.2, pal: 4, draw(c, t, p) {
    fill(c, p.bg); for (let i = 0; i < 9; i++) { let x = 34; words(c, String(i + 1), 14, 20 + i * 25, 14, p.c); for (let k = 0; k < 4; k++) { const w = 16 + rand(i * 5 + k) * 46; if (x + w > 232) break; c.fillStyle = [p.c, p.a, p.b][floor(rand(i * 9 + k) * 3)]; c.globalAlpha = 0.75; c.fillRect(x + (k ? 0 : (i % 3) * 12), 13 + i * 25, w, 12); x += w + 12 + (k ? 0 : (i % 3) * 12); } } c.globalAlpha = 1;
    const x = t * 340 - 90, y = 78 + wave(t, 2) * 26, px = 8; c.save(); c.translate(x + 40, y + 40); c.rotate(Math.PI / 2 + wave(t, 2, 0.25) * 0.3); const k = floor(t * 24) % 2; sprite(c, k ? BUG : [...BUG].reverse(), { a: '#111', b: '#ff1f4b', w: '#111', e: '#fff' }, -40, -40, px); c.restore(); } },
  { id: 'binary', name: 'Binary love', group: 'code', secs: 1.6, pal: 1, draw(c, t, p) {
    fill(c, p.bg); const k = 1 + max(0, wave(t, 2)) * 0.09; for (let y = 0; y < 15; y++) for (let x = 0; x < 20; x++) { const u = (x - 9.5) / 8.2 / k, v = -(y - 6.6) / 5.8 / k, inside = (u * u + v * v - 0.62) ** 3 - u * u * v * v * v < 0; words(c, rand(x * 13 + y * 7 + floor(t * 8) * (rand(x + y * 20) > 0.6)) > 0.5 ? '1' : '0', x * 12 + 6, y * 16 + 8, 16, inside ? p.b : p.c, 'center', inside ? 800 : 400); if (!inside) { c.globalAlpha = 0.72; c.fillStyle = p.bg; c.fillRect(x * 12, y * 16, 12, 16); c.globalAlpha = 1; } } } },
  { id: 'sleep', name: '404', group: 'code', secs: 1.6, pal: 5, draw(c, t, p) {
    fill(c, p.bg); const jump = [0, 0, 0, 7, -5, 0, 0, 0, 0, -8, 4, 0][floor(t * 12)], d = 3 + abs(jump); c.globalCompositeOperation = 'lighter'; words(c, '404', 120 - d + jump, 98, 108, '#ff0040'); words(c, '404', 120 + jump, 98, 108, '#00ff50'); words(c, '404', 120 + d + jump, 98, 108, '#2060ff'); c.globalCompositeOperation = 'source-over';
    words(c, 'sleep not found', 120, 180, 24, p.a); if (jump) { c.fillStyle = p.bg; c.fillRect(0, 76 + jump * 3, S, 6); } c.fillStyle = 'rgb(0 0 0 / .28)'; for (let y = 0; y < S; y += 6) c.fillRect(0, y, S, 2); } },

  { id: 'plasma', name: 'Plasma', group: 'trippy', secs: 3, pal: 0, draw(c, t, p) { const s = [p.bg, p.a, p.c, p.b, p.bg].map(rgb); pixels(c, (x, y) => blend(s, (sin(x * 3 + TAU * t) + sin(y * 4 - TAU * t) + sin((x + y) * 3 + TAU * t) + sin(hypot(x, y) * 7 - TAU * t) + 4) / 8)); } },
  { id: 'tunnel', name: 'Tunnel', group: 'trippy', secs: 1.6, pal: 1, draw(c, t, p) { const a = rgb(p.a), b = rgb(p.bg), z = rgb(p.b); pixels(c, (x, y) => { const r = hypot(x, y) + 0.02, u = floor((atan2(y, x) / TAU) * 12 + t * 2 + 12), v = floor(1.6 / r + t * 4), q = (u + v) & 1 ? (v & 2 ? a : z) : b, f = min(1, r * 2.2); return [q[0] * f, q[1] * f, q[2] * f]; }); } },
  { id: 'warp', name: 'Warp speed', group: 'trippy', secs: 2, pal: 5, draw(c, t, p) { fill(c, p.bg); c.lineCap = 'round'; for (let i = 0; i < 90; i++) { const a = rand(i) * TAU, z = (t + rand(i + 99)) % 1, r = z * z * 170, l = z * z * 26 + 1; c.strokeStyle = [p.a, p.a, p.b, p.c][i % 4]; c.lineWidth = 1 + z * 4; c.beginPath(); c.moveTo(120 + cos(a) * r, 120 + sin(a) * r); c.lineTo(120 + cos(a) * (r + l), 120 + sin(a) * (r + l)); c.stroke(); } } },
  { id: 'lava', name: 'Lava lamp', group: 'trippy', secs: 4, pal: 3, draw(c, t, p) { const bg = rgb(p.bg), a = rgb(p.a), b = rgb(p.b), z = rgb(p.c); const balls = [0, 1, 2, 3, 4, 5].map((i) => [wave(t, 1, i * 0.37) * 0.55, wave(t, i % 2 ? 1 : 2, i * 0.21) * 0.8, 0.075 + rand(i) * 0.05]); pixels(c, (x, y) => { let v = 0; for (const [u, w, r] of balls) v += r / ((x - u) ** 2 + (y - w) ** 2 + 0.01); return v > 2.2 ? b : v > 1.35 ? a : v > 1.05 ? z : bg; }); } },
  { id: 'rainbow', name: 'Rainbow', group: 'trippy', secs: 1.6, pal: 2, draw(c, t, p) { fill(c, p.bg); const cols = ['#ff2d55', '#ff8a1f', '#ffe100', '#2fd158', '#1fa2ff', '#9b51ff']; for (let i = 17; i >= 0; i--) { const r = 16 + ((i + t * 6) * 15); c.fillStyle = cols[(i + 600) % 6]; c.beginPath(); c.arc(120, 232, r, Math.PI, 0); c.fill(); } c.fillStyle = '#fff'; for (const [x, y, r] of [[26, 220, 26], [58, 228, 22], [0, 232, 26], [214, 220, 26], [182, 228, 22], [240, 232, 26]]) { c.beginPath(); c.arc(x, y + wave(t) * 3, r, 0, TAU); c.fill(); } } },
  { id: 'spiral', name: 'Hypno', group: 'trippy', secs: 1.6, pal: 5, draw(c, t, p) { const a = rgb(p.a), b = rgb(p.bg); pixels(c, (x, y) => (((atan2(y, x) / TAU) * 3 + hypot(x, y) * 3.2 - t + 9) % 1 > 0.5 ? a : b)); } },
  { id: 'kaleido', name: 'Kaleidoscope', group: 'trippy', secs: 4, pal: 0, draw(c, t, p) { const cols = [p.bg, p.a, p.b, p.c, p.ink].map(rgb); pixels(c, (x, y) => { const r = hypot(x, y), a = abs((((atan2(y, x) / TAU) * 8 + 16) % 2) - 1), v = sin(a * 5 + TAU * t) + sin(r * 9 - TAU * t) + sin((a + r) * 6 + TAU * t); return cols[floor((v + 3) / 6 * 4.99)]; }); } },
  { id: 'fire', name: 'Fire', group: 'trippy', secs: 1.6, pal: 3, draw(c, t, p) { const s = [p.bg, p.c, p.a, p.b, '#ffffff'].map(rgb); pixels(c, (x, y, px, py) => { const h = 1 - py / 60, n = sin(px * 0.33 + sin(TAU * t + py * 0.16)) + sin(px * 0.19 + 2 + TAU * t) + sin((py * 0.34) + TAU * t * 2 + px * 0.5) * 0.8 + sin(px * 0.71 - TAU * t * 2 + py * 0.2) * 0.5; return blend(s, floor((1.12 - h * 1.35 + n * 0.13) * 9) / 9); }); } },
  { id: 'bounce', name: 'Bouncing hi', group: 'trippy', secs: 5, pal: 1, draw(c, t, p) { fill(c, p.bg); const tri = (v) => abs(((v % 1) + 1) % 1 * 2 - 1), x = tri(t * 2) * 132, y = tri(t * 3 + 0.3) * 170, k = (floor(t * 4) + floor((t * 6 + 0.6))) % 4; c.fillStyle = [p.a, p.b, p.c, '#ffffff'][k]; c.beginPath(); c.ellipse(x + 54, y + 35, 53, 33, 0, 0, TAU); c.fill(); words(c, 'hi!', x + 54, y + 36, 42, p.ink); } },

  { id: 'open', name: 'Open', group: 'signs', secs: 2, pal: 3, draw(c, t, p) { fill(c, p.ink); c.fillStyle = p.bg; for (let y = 0; y < 8; y++) for (let x = 0; x < 6; x++) c.fillRect(x * 48 - (y % 2) * 24, y * 30, 44, 26); const on = !(t > 0.46 && t < 0.5) && !(t > 0.54 && t < 0.57); c.lineWidth = 7; c.shadowBlur = on ? 22 : 0; c.shadowColor = c.strokeStyle = on ? p.c : '#4b3a55'; c.beginPath(); c.roundRect(22, 62, 196, 112, 26); c.stroke(); c.shadowColor = on ? p.b : '#0000'; words(c, 'OPEN', 120, 121, 68, on ? p.b : '#5a4a60'); c.shadowBlur = 0; } },
  { id: 'air', name: 'On air', group: 'signs', secs: 1.4, pal: 5, draw(c, t, p) { fill(c, p.bg); const on = t < 0.6; c.fillStyle = on ? '#ff1530' : '#4a0a12'; c.strokeStyle = p.a; c.lineWidth = 6; c.beginPath(); c.roundRect(14, 66, 212, 108, 16); c.fill(); c.stroke(); words(c, 'ON AIR', 120, 122, 52, on ? '#ffffff' : '#9a5a62'); if (on) for (const s of [-1, 1]) for (let i = 1; i < 4; i++) { c.strokeStyle = '#ff1530'; c.beginPath(); c.arc(120, 120 + s * 48, 14 + i * 13, s > 0 ? 0.6 : Math.PI + 0.6, s > 0 ? Math.PI - 0.6 : TAU - 0.6); c.stroke(); } } },
  { id: 'battery', name: 'Low battery', group: 'signs', secs: 1.6, pal: 0, draw(c, t, p) { fill(c, p.bg); const px = (q, x, y, w, h) => { c.fillStyle = q; c.fillRect(x, y, w, h); }; px(p.ink, 28, 66, 168, 92); px(p.ink, 196, 92, 16, 40); px('#fff', 38, 76, 148, 72); if (t < 0.55) px('#ff1f4b', 46, 84, 26, 56); popped(c, 'need snack', 120, 192, 30, '#ffffff', p.ink, 3); } },
  { id: 'dnd', name: 'Do not disturb', group: 'signs', secs: 2, pal: 1, draw(c, t, p) { checker(c, p.bg, p.ink, 20, t * 40, t * 40); c.save(); c.translate(120, 120); c.rotate(wave(t) * 0.07); ['DO', 'NOT', 'DISTURB'].forEach((w, i) => popped(c, w, 0, [-66, -8, 56][i], [60, 72, 50][i], [p.a, p.b, p.c][i], '#000', 5)); c.restore(); } },
  { id: 'brb', name: 'BRB', group: 'signs', secs: 1.6, pal: 0, draw(c, t, p) { fill(c, p.a); c.fillStyle = p.bg; for (let i = -6; i < 12; i++) { c.beginPath(); const x = i * 40 + t * 80; c.moveTo(x, 0); c.lineTo(x + 20, 0); c.lineTo(x - 60, S); c.lineTo(x - 80, S); c.fill(); } [...'BRB'].forEach((ch, i) => popped(c, ch, 48 + i * 72, 118 - max(0, wave(t, 1, -i * 0.14)) * 34, 104, '#ffffff', p.ink, 7)); } },
  { id: 'eq', name: 'Now playing', group: 'signs', secs: 2, pal: 4, draw(c, t, p) { fill(c, p.bg); for (let i = 0; i < 9; i++) { const v = 3 + floor((wave(t, 1 + (i % 3), rand(i)) + wave(t, 2, rand(i + 20)) + 2) * 2.1); for (let k = 0; k < v; k++) { c.fillStyle = k > 8 ? p.c : k > 6 ? p.b : p.a; c.fillRect(14 + i * 24, 184 - k * 14, 19, 10); } } words(c, 'now playing', 120, 214, 24, p.b); } },
];

const FPS = 20;
export function makeReady(item, palette, screen) {
  const n = Math.round(item.secs * FPS);
  return Array.from({ length: n }, (_, i) => {
    const image = Object.assign(document.createElement('canvas'), { width: screen.w, height: screen.h });
    paintReady(image.getContext('2d'), item, i / n, palette);
    return { image, ms: 1000 / FPS };
  });
}
export function paintReady(c, item, t, palette) {
  const k = max(c.canvas.width, c.canvas.height) / S;
  c.setTransform(k, 0, 0, k, (c.canvas.width - S * k) / 2, (c.canvas.height - S * k) / 2);
  item.draw(c, t, palette);
}
