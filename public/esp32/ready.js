// The ready-made clips. Each one is drawn by code in a 240 x 240 space, so they cost nothing to load and come in any
// colors. draw(c, t, p): t runs from 0 to 1 and must end where it began, p is one of the palettes.
export const PALETTES = [
  { name: 'Candy', bg: '#ff5fc4', ink: '#1d1140', a: '#fff06a', b: '#6ef3ff', c: '#ffffff' },
  { name: 'Acid', bg: '#1d1140', ink: '#08041a', a: '#b8ff2e', b: '#ff5fc4', c: '#2fe0ff' },
  { name: 'Ice', bg: '#bfe9ff', ink: '#12306b', a: '#3c7bff', b: '#ffffff', c: '#ff8ad1' },
  { name: 'Sunset', bg: '#3a0f5c', ink: '#1a0530', a: '#ff7a1a', b: '#ffd23f', c: '#ff3f6e' },
  { name: 'Terminal', bg: '#03180b', ink: '#010a04', a: '#39ff6a', b: '#c8ffd6', c: '#128a3c' },
  { name: 'Ink', bg: '#000000', ink: '#000000', a: '#ffffff', b: '#a9a9a9', c: '#5c5c5c' },
  { name: 'Blush', bg: '#000000', ink: '#2b0b12', a: '#f2506e', b: '#f3e4bb', c: '#f58f88' },
  { name: 'Peony', bg: '#0d0410', ink: '#2b0b20', a: '#ff6fb0', b: '#b9a5ef', c: '#fff0c9' },
  { name: 'Lily', bg: '#03100b', ink: '#0a1d14', a: '#ffd3e2', b: '#9fd6b0', c: '#ff7fae' },
  { name: 'Bow', bg: '#ffdcea', ink: '#7a1f46', a: '#ff5f9c', b: '#ffffff', c: '#ffb3cf' },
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

// A filled shape, with an edge if it has one.
function shape(c, color, ink, edge, path) { c.beginPath(); path(); c.fillStyle = color; c.fill(); if (edge) { c.strokeStyle = ink; c.lineWidth = edge; c.lineJoin = 'round'; c.stroke(); } }
const mix = (a, b, v) => { const q = rgb(a), w = rgb(b); return `rgb(${q.map((n, i) => Math.round(n + (w[i] - n) * v)).join(' ')})`; };
function fade(c, x0, y0, x1, y1, ...stops) { const g = c.createLinearGradient(x0, y0, x1, y1); stops.forEach((q, i) => g.addColorStop(i / (stops.length - 1), q)); return g; }
const line = (c, color, w, path) => { c.lineCap = c.lineJoin = 'round'; c.strokeStyle = color; c.lineWidth = w; c.beginPath(); path(); c.stroke(); };

// Pictures made of nothing but characters, 40 across and 30 down. The picture is painted on a sheet first. Then every cell
// gets the character that pick() chooses for what is there, in the color it has there. A character is 5 x 7 dots: one base-32
// digit per row.
const sheet = Object.assign(document.createElement('canvas'), { width: S, height: S }), sheetCtx = sheet.getContext('2d', { willReadFrequently: true });
const COLS = 40, ROWS = 30, cells = Object.assign(document.createElement('canvas'), { width: COLS, height: ROWS }), cellCtx = cells.getContext('2d', { willReadFrequently: true });
const GLYPHS = Object.fromEntries('00000cc 0000c48 0cc0cc0 0cc0c48 000v000 00v0v00 044v440 04lel40 aavavaa op248j3 ehnlnge cik8lid 4fke5u4 11248gg gg84211 4444444 2488842 8422248 3448443 o44244o 248g842 8421248 ehjlphe 4c4444e 000000v 4480000 008l200 00e1fhf ggmphhu 00egghe 00ehvge 698s888 40c444e c44444e 00qllll 00mphhh 00ehhhe 00uhugg 00mpggg 00ege1u 88s8896 00hhhjd 00hhha4 00hhlla ggmphhh'
  .split(' ').map((g, i) => [".,:;-=+*#%@&$/\\|(){}<>01_'~abcefilmnoprstuvwh"[i], [...g].map((d) => parseInt(d, 32))]));
const page = sheetCtx.createImageData(S, S);
function type(ch, x, y, color) {   // color(k): the red, green and blue of dot k
  const rows = GLYPHS[ch]; if (!rows) return; x = Math.round(x); y = Math.round(y);
  for (let j = 0; j < 7; j++) for (let i = 0; i < 5; i++) if (rows[j] >> (4 - i) & 1 && x + i >= 0 && x + i < S && y + j >= 0 && y + j < S) { const k = ((y + j) * S + x + i) * 4; page.data.set(color(k), k); page.data[k + 3] = 255; }
}
function look(paint) {   // the color of every cell, four numbers each
  sheetCtx.clearRect(0, 0, S, S); sheetCtx.save(); paint(sheetCtx); sheetCtx.restore();
  cellCtx.clearRect(0, 0, COLS, ROWS); cellCtx.imageSmoothingQuality = 'high'; cellCtx.drawImage(sheet, 0, 0, COLS, ROWS); return cellCtx.getImageData(0, 0, COLS, ROWS).data;
}

function tulip(c, x, y, k, turn, open, q) {   // q: the colors from the tip of a petal to its foot, then the edge and the inside
  c.save(); c.translate(x, y); c.rotate(turn); c.scale(k * 1.06, k);
  const petal = (from, path) => shape(c, fade(c, 0, from, 0, 25, q.tip, q.light, q.main, q.main, q.deep), q.edge, 2.4, path);
  if (open) {   // the petals at the back, and the dark inside
    petal(-32, () => { c.moveTo(-15, 0); c.bezierCurveTo(-18, -16, -13, -23, -8, -24); c.quadraticCurveTo(-4, -21, -1, -27); c.quadraticCurveTo(4, -20, 9, -24); c.bezierCurveTo(14, -21, 18, -14, 15, 0); c.closePath(); });
    shape(c, fade(c, 0, -20, 0, 0, q.deep, q.inside), '', 0, () => { c.moveTo(-12, -10); c.quadraticCurveTo(-7, -19, 0, -17); c.quadraticCurveTo(8, -19, 12, -10); c.lineTo(5, 2); c.lineTo(-5, 2); c.closePath(); });
  } else petal(-34, () => { c.moveTo(-9, -8); c.quadraticCurveTo(-8, -22, -3, -26); c.quadraticCurveTo(1, -22, 5, -27); c.quadraticCurveTo(10, -20, 10, -8); c.closePath(); });
  const tip = open ? -20 : -23, cut = open ? 5 : 2;
  for (const s of [-1, 1]) {
    petal(-30, () => { c.moveTo(s, 24); c.bezierCurveTo(s * 20, 24, s * 24, -4, s * 14, tip); c.bezierCurveTo(s * 10, tip + 2, s * cut, -12, s * cut, -3); c.closePath(); });
    line(c, q.shine, 1.8, () => { c.moveTo(s * 13.5, tip + 4); c.bezierCurveTo(s * 19, -5, s * 18, 8, s * 11, 17); });
  }
  if (open) {
    petal(-22, () => { c.moveTo(0, 25); c.bezierCurveTo(-16, 21, -15, -2, -5, -11); c.quadraticCurveTo(-2, -8, 1, -12); c.bezierCurveTo(14, -3, 16, 21, 0, 25); });
    line(c, q.shine, 1.8, () => { c.moveTo(-6, -7); c.bezierCurveTo(-11, 1, -10, 10, -6, 17); }); line(c, q.shine, 1.3, () => { c.moveTo(4, -8); c.bezierCurveTo(10, 0, 10, 9, 6, 15); });
  } else {
    petal(-26, () => { c.moveTo(1, 25); c.bezierCurveTo(-13, 20, -13, -8, 0, -22); c.bezierCurveTo(14, -8, 15, 20, 1, 25); });
    line(c, q.shine, 1.8, () => { c.moveTo(-2, -17); c.bezierCurveTo(-9, -5, -8, 8, -4, 17); }); line(c, q.shine, 1.3, () => { c.moveTo(3, -17); c.bezierCurveTo(10, -4, 9, 8, 6, 14); });
  }
  line(c, q.deep, 1.3, () => { c.moveTo(1, open ? -4 : -12); c.quadraticCurveTo(-1, 6, 1, 20); });
  c.restore();
}
// A peony: rings of ruffled petals, each with a notch in its edge, closing in on a golden middle.
function peony(c, x, y, k, turn, open, q) {
  c.save(); c.translate(x, y); c.rotate(turn); c.scale(k, k * 0.95);
  const rings = open ? [[28, 7, 17], [20, 6, 15], [12.5, 5, 11.5]] : [[25, 6, 18], [17, 5, 15], [9, 3, 12]];
  rings.forEach(([far, n, w], j) => {
    for (let i = 0; i < n; i++) {
      c.save(); c.rotate((i / n) * TAU + j * 0.9); const y0 = -far, side = (s) => [s * w * 0.42, y0, s * w * 1.1, y0 + w * 0.1, s * w * 1.15, y0 + w * 1.25];
      shape(c, fade(c, 0, y0, 0, y0 + w * 1.9, q.tip, q.light, q.main, q.deep), q.edge, 1.5, () => { c.moveTo(0, y0 + w * 1.9); let [a, b, d, e, f, g] = side(-1); c.bezierCurveTo(f, g, d, e, a, b); c.quadraticCurveTo(-w * 0.12, y0 - w * 0.06, 0, y0 + w * 0.26); [a, b, d, e, f, g] = side(1); c.quadraticCurveTo(w * 0.12, y0 - w * 0.06, a, b); c.bezierCurveTo(d, e, f, g, 0, y0 + w * 1.9); });
      c.restore();
    }
  });
  if (open) { shape(c, q.inside, '', 0, () => c.arc(0, 0, 5.5, 0, TAU)); for (let i = 0; i < 9; i++) shape(c, i % 2 ? '#ffd45e' : '#ffab2e', '', 0, () => c.arc(cos(i * 2.4) * sin(i + 1) * 4.5, sin(i * 2.4) * 4.5, 1.7, 0, TAU)); }
  c.restore();
}
// A lily: six pointed petals with a stripe and freckles, and six long stamens. The closed ones are slim buds.
function lily(c, x, y, k, turn, open, q) {
  c.save(); c.translate(x, y); c.rotate(turn); c.scale(k, k);
  const petal = (a, far, w) => {
    c.save(); c.rotate(a); shape(c, fade(c, 0, 0, 0, -far, q.deep, q.light, q.tip, q.tip), q.edge, 2.4, () => { c.moveTo(0, 3); c.bezierCurveTo(-w, -far * 0.2, -w * 1.35, -far * 0.62, 0, -far); c.bezierCurveTo(w * 1.35, -far * 0.62, w, -far * 0.2, 0, 3); });
    line(c, q.stripe, 3.6, () => { c.moveTo(0, -5); c.quadraticCurveTo(1, -far * 0.5, 0, -far * 0.82); });
    for (const [u, v] of [[-3.6, 0.32], [3.8, 0.36], [-4.4, 0.47], [4.2, 0.52]]) shape(c, q.stripe, '', 0, () => c.arc(u, -far * v, 0.9, 0, TAU)); c.restore();
  };
  if (!open) { for (const s of [-1, 1, 0]) shape(c, fade(c, 0, -28, 0, 22, q.tip, q.light, q.deep), q.edge, 1.6, () => { c.moveTo(s * 2, 22); c.bezierCurveTo(s * 9 - 8, 12, s * 9 - 7, -14, s * 2, -28 + abs(s) * 4); c.bezierCurveTo(s * 9 + 7, -14, s * 9 + 8, 12, s * 2, 22); }); line(c, q.stripe, 2, () => { c.moveTo(0, 16); c.lineTo(0, -20); }); return c.restore(); }
  for (let i = 0; i < 3; i++) petal(TAU / 6 + (i * TAU) / 3, 33, 9.5);
  for (let i = 0; i < 3; i++) petal((i * TAU) / 3, 36, 12);
  for (let i = 0; i < 6; i++) { const a = (i * TAU) / 6 + 0.35, u = sin(a) * 15, v = -cos(a) * 15; line(c, '#d8f0a0', 1.4, () => { c.moveTo(0, 0); c.quadraticCurveTo(u * 0.4, v * 0.7, u, v); }); shape(c, '#c4561a', '#4a1a05', 0.8, () => c.ellipse(u, v, 3.8, 1.9, a, 0, TAU)); }
  c.restore();
}
const BUNCH = [[82, 46, 1.4, -0.2, 0], [127, 38, 1.45, 0.03, 1], [171, 50, 1.4, 0.26, 0], [54, 80, 1.3, -0.44, 1], [187, 84, 1.3, 0.46, 1], [100, 86, 1.5, -0.12, 1], [148, 88, 1.5, 0.16, 0]];
const TULIPS = { draw: tulip, bunch: BUNCH, code: 'while(love){tulips.bloom();}' };
const PEONIES = { draw: peony, flat: true, soft: true, code: 'while(love){peonies.bloom();}', bunch: [[122, 36, 1.12, 0.1, 0], [76, 50, 1.16, -0.3, 1], [172, 50, 1.18, 0.35, 1], [58, 88, 0.92, -0.4, 0], [190, 88, 0.9, 0.5, 0], [122, 86, 1.5, 0.15, 1]] };
const LILIES = { draw: lily, flat: true, pale: true, code: 'while(love){lilies.bloom();}', bunch: [[112, 24, 1.15, -0.08, 0], [202, 62, 1.1, 0.6, 0], [40, 70, 1.05, -0.6, 0], [164, 54, 1.28, 0.3, 1], [78, 60, 1.28, -0.3, 1], [124, 98, 1.42, 0.05, 1]] };
const BUDS = [[66, 44], [70, 50], [98, 22], [104, 17], [101, 70], [97, 76], [103, 80], [141, 20], [150, 62], [146, 67], [152, 72], [142, 74], [176, 40], [181, 36], [64, 40]];
function flowers(s, t, p, kind) {
  const white = '#ffffff', black = '#000000', paper = (v) => (v < 0 ? mix(p.b, black, -v) : mix(p.b, white, v)), ribbon = (v) => (v < 0 ? mix(p.c, black, -v) : mix(p.c, white, v));
  const q = { tip: mix(p.a, white, 0.75), light: mix(p.a, white, 0.35), main: p.a, deep: mix(p.a, black, 0.3), edge: mix(p.a, black, 0.82), inside: mix(p.a, black, 0.72), shine: mix(p.a, white, 0.66), stripe: mix(p.c, p.a, 0.25) };
  if (kind.soft) Object.assign(q, { tip: mix(p.a, white, 0.4), light: mix(p.a, black, 0.08), deep: mix(p.a, black, 0.55), edge: mix(p.a, black, 0.76) });
  if (kind.pale) Object.assign(q, { tip: mix(p.a, black, 0.16), light: mix(p.c, p.a, 0.5), deep: mix(p.c, black, 0.3), edge: mix(p.c, black, 0.82), stripe: mix(p.c, black, 0.12) });
  if (p.flat) for (const k in q) q[k] = p.a;   // only to tell petals from paper
  s.translate(120, 238); s.scale(0.96, 0.96); s.translate(-120, -239);
  // the sheet of paper behind
  shape(s, fade(s, 30, 30, 120, 150, paper(-0.18), paper(-0.25), paper(-0.55)), paper(-0.75), 1.6, () => { s.moveTo(40, 30); s.quadraticCurveTo(30, 34, 28, 50); s.lineTo(30, 82); s.lineTo(116, 160); s.lineTo(208, 62); s.lineTo(212, 28); s.closePath(); });
  // stems and leaves
  shape(s, '#0c2410', '', 0, () => { s.moveTo(58, 84); s.lineTo(116, 158); s.lineTo(182, 84); s.closePath(); });
  for (const [x, y] of kind.bunch) line(s, x % 4 ? '#3f8a3a' : '#2c6b2f', 3, () => { s.moveTo(x, y + 14); s.quadraticCurveTo((x + 116) / 2, y + 44, 116, 164); });
  for (const [x, y, w, g] of [[92, 104, -9, '#2f7a34'], [110, 100, 7, '#4f9c46'], [146, 106, 9, '#2f7a34'], [156, 98, 8, '#5aa94e'], [124, 110, -6, '#3b8a3c']]) shape(s, g, '#0a1d0c', 1.2, () => { s.moveTo(x, y); s.quadraticCurveTo((x + 116) / 2 + w, 128, 116, 164); s.quadraticCurveTo((x + 116) / 2 - w, 128, x, y); });
  const sway = (x, y, i) => wave(t, 1, x / 500 + i * 0.02) * (150 - y) * 0.016;
  kind.bunch.forEach(([x, y, k, turn, open], i) => {
    if (i === 3 || i === 5) for (const [j, [u, v]] of BUDS.entries()) if ((j < 8) === (i === 3)) shape(s, wave(t, 2, rand(j)) > 0.55 ? white : j % 3 ? '#f5e9a8' : q.tip, '#3a3512', 1, () => s.arc(u + sway(u, v, i), v, 2.5, 0, TAU));
    kind.draw(s, x + sway(x, y, i), y, k, turn + wave(t, 1, x / 500 + i * 0.02) * 0.022, open, q);
  });
  // the paper in front, its folds, and the two lines along its edge
  const lip = (d) => { s.moveTo(28, 74 + d); s.bezierCurveTo(48, 100 + d, 78, 126 + d, 100, 140 + d); s.quadraticCurveTo(114, 148 + d, 128, 138 + d); s.bezierCurveTo(152, 118 + d, 188, 96 + d, 210, 50 + d); };
  shape(s, fade(s, 40, 80, 190, 130, paper(-0.32), paper(-0.42), paper(-0.1), paper(0.08), paper(-0.25)), paper(-0.75), 1.6, () => { lip(0); s.lineTo(208, 72); s.quadraticCurveTo(176, 126, 138, 172); s.lineTo(94, 172); s.quadraticCurveTo(58, 128, 28, 84); s.closePath(); });
  for (const [x, y, v, w] of [[62, 118, -0.6, 2], [82, 136, -0.6, 2.4], [96, 146, 0.05, 2], [112, 150, -0.6, 2.6], [130, 146, 0.2, 2.4], [146, 134, -0.5, 1.6], [166, 118, 0.2, 2], [184, 98, -0.45, 1.6]]) line(s, paper(v), w, () => { s.moveTo(x, y); s.quadraticCurveTo((x + 116) / 2 + (x - 116) * 0.08, 156, 116 + (x - 116) * 0.24, 172); });
  line(s, paper(0.1), 5, () => lip(4)); line(s, paper(-0.8), 1.4, () => lip(1)); line(s, paper(-0.7), 1.2, () => lip(5)); line(s, paper(-0.8), 1.4, () => lip(8.5));
  // below the ribbon the paper opens again
  shape(s, fade(s, 78, 0, 152, 0, paper(-0.2), paper(0.15), paper(0.05), paper(-0.45)), paper(-0.75), 1.6, () => { s.moveTo(98, 170); s.quadraticCurveTo(80, 188, 82, 214); s.quadraticCurveTo(98, 226, 118, 226); s.quadraticCurveTo(140, 226, 152, 214); s.quadraticCurveTo(154, 188, 134, 170); s.closePath(); });
  for (const [x, v] of [[92, -0.4], [104, -0.25], [122, 0.3], [132, -0.45], [143, -0.6]]) line(s, paper(v), 1.8, () => { s.moveTo(116 + (x - 116) * 0.5, 178); s.quadraticCurveTo(x, 196, x, 220); });
  // the ribbon: two tails, two loops, one knot
  const flap = wave(t) * 2.4;
  shape(s, fade(s, 0, 172, 0, 236, ribbon(-0.3), p.c, ribbon(0.2)), ribbon(-0.75), 1.6, () => { s.moveTo(108, 172); s.quadraticCurveTo(94, 200, 66 + flap, 224); s.lineTo(80 + flap, 232); s.quadraticCurveTo(108, 206, 118, 178); s.closePath(); });
  shape(s, fade(s, 0, 172, 0, 238, ribbon(-0.3), p.c, ribbon(0.2)), ribbon(-0.75), 1.6, () => { s.moveTo(114, 174); s.quadraticCurveTo(122, 208, 140 + flap, 238); s.lineTo(155 + flap, 229); s.quadraticCurveTo(134, 200, 126, 172); s.closePath(); });
  for (const d of [-1, 1]) {
    const at = (x) => 116 + d * x;
    shape(s, fade(s, at(0), 160, at(48), 176, ribbon(-0.35), p.c, ribbon(0.25)), ribbon(-0.75), 1.6, () => { s.moveTo(at(2), 168); s.bezierCurveTo(at(18), 150, at(46), 150, at(48), 166); s.bezierCurveTo(at(50), 186, at(24), 188, at(2), 176); s.closePath(); });
    shape(s, mix(p.c, black, 0.78), '', 0, () => { s.moveTo(at(12), 170); s.bezierCurveTo(at(20), 161, at(36), 161, at(37), 168); s.bezierCurveTo(at(37), 177, at(22), 178, at(12), 171); });
    line(s, ribbon(0.45), 1.5, () => { s.moveTo(at(16), 159); s.bezierCurveTo(at(28), 154, at(41), 156, at(44), 164); });
  }
  shape(s, fade(s, 0, 162, 0, 182, ribbon(0.3), ribbon(-0.15)), ribbon(-0.75), 1.6, () => s.ellipse(116, 172, 8, 8.5, 0, 0, TAU));
}

// What each cell is made of, found once by painting the flowers in plain red, blue and purple: p petals, w paper, b ribbon, s stems.
const madeOf = (kind) => (kind.stuff ??= (() => { const d = look((s) => flowers(s, 0, { bg: '#000000', ink: '#000000', a: '#ff0000', b: '#0000ff', c: '#ff00ff', flat: kind.flat }, kind)); return Array.from({ length: COLS * ROWS }, (_, i) => { const [r, g, b] = d.subarray(i * 4); return g > r * 1.15 && g > b * 1.15 ? 's' : r > b * 1.7 ? 'p' : b > r * 1.7 ? 'w' : 'b'; }); })());
// The flowers stand there, are wiped, and are typed again after "> bloom();". Petals keep falling the whole time.
const SHADES = ':;+*%#@@', SAY = '> bloom();';
const bouquet = (kind) => (c, t, p) => {
  const CODE = kind.code, made = madeOf(kind), d = look((s) => flowers(s, t, p, kind)), full = sheetCtx.getImageData(0, 0, S, S).data; page.data.fill(0);
  const shown = t < 0.5 ? 2 : t < 0.58 ? 1 - (t - 0.5) / 0.08 : (t - 0.68) / 0.26, said = t < 0.5 ? 10 : t < 0.58 ? 0 : floor((t - 0.58) / 0.009);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const i = y * COLS + x, [r, g, b, a] = d.subarray(i * 4), turn = (y + x / COLS) / ROWS + (rand(i) - 0.5) * 0.07; if (a < 110 || turn > shown) continue;
    if (t > 0.58 && shown - turn < 0.035) { type(CODE[floor(rand(i + floor(t * 60)) * CODE.length)], x * 6, y * 8, () => [255, 255, 255]); continue; }   // just typed
    for (let v = 0; v < 8; v++) for (let u = 0; u < 6; u++) { const k = ((y * 8 + v) * S + x * 6 + u) * 4; if (full[k + 3] > 90) { for (let n = 0; n < 3; n++) page.data[k + n] = full[k + n] * 0.34; page.data[k + 3] = 255; } }
    const ch = made[i] === 's' ? (x < 17 ? '\\' : x > 21 ? '/' : '|') : made[i] === 'w' ? CODE[(x + y * 9) % CODE.length] : made[i] === 'b' ? '01'[(x + y) % 2] : SHADES[min(7, floor((r + g + b) / 765 * 11))];
    type(ch, x * 6, y * 8, (k) => (full[k + 3] > 90 ? [full[k] * 1.45 + 22, full[k + 1] * 1.45 + 22, full[k + 2] * 1.45 + 22] : [r, g, b]));
  }
  const soft = rgb(p.a).map((v) => v + (255 - v) * 0.55), pale = rgb(p.bg).reduce((a, v) => a + v) > 480 ? rgb(p.ink) : rgb(p.b);
  for (let i = 0; i < 12; i++) {   // each one falls a whole number of times, so the end meets the start
    const u = (rand(i + 3) + t * (1 + (i % 3 === 0))) % 1, side = i % 2 ? 1 : -1, x = 117 + side * (54 + rand(i + 40) * 58) + wave(u, 1, rand(i)) * 13, y = u * 256 - 10;
    if (x > 66 || y < 216) type("~',(~,')"[floor(t * 16 + i) % 8], x, y, () => (i % 3 ? soft : rgb(p.a)));
  }
  [...SAY].forEach((ch, i) => { if (i < said) type(ch, 5 + i * 6, 228, () => (i ? pale : rgb(p.c))); });
  if (floor(t * 10) % 2 || (t > 0.56 && t < 0.7)) for (let v = 0; v < 8; v++) for (let u = 0; u < 5; u++) page.data.set([...pale, 255], ((227 + v) * S + 5 + min(10, max(0, said)) * 6 + u) * 4);
  fill(c, p.bg); sheetCtx.putImageData(page, 0, 0); c.drawImage(sheet, 0, 0);
};

// A black cat in big square pixels, 40 x 40 of them. A firefly comes by, sits on its nose, and flies off again. Only the left
// half of the cat is written down, the right half mirrors it. Its eyes take the first color.
const PX = 40, block = Object.assign(document.createElement('canvas'), { width: PX, height: PX }), blockCtx = block.getContext('2d');
const mirrored = (rows) => rows.map((row) => row + [...row].reverse().join(''));
const CAT_HEAD = mirrored(['..HH.........', '..HkH........', '..HkkH.......', '..HpkkH......', '..HppkH......', '..HppqkHHHHHH', '..Hpqkkkhhhhh', '.Hkqkkkkkkkhk', '.Hkkkkkkkkkhk', 'Hkkkkkkkkkkkk', 'Hkkkkkkkkkkkk', 'Hkkkkkkkkkkkk',
  'Hkkkkkkkkkkkk', 'Hkkkkkkkkkkkk', 'Hkkkkkkkkkkkk', 'Hkkkkkkkkkkkn', 'Hkkkkkkkkkkkm', '.Hkkkkkkkkmmk', '.dHkkkkkkkkkk', '...dHkkkkkkkk', '.....ddHHHHHH']);
const CAT_BODY = mirrored(['.....Hkdddddd', '....Hkkkkdddd', '....Hkkkkkkkk', '...Hkkkkkkhkk', '...Hkkkkkkkhk', '..Hkkkkkkkkkh', '..Hkkkkkkkkkk', '..Hkkkkkkkkkk', '.Hkkkkdkkkkkk', '.Hkkkdkkkkkkk', '.Hkkkdkkkkkkd', '.Hkkkdkkkkkkd', '.HkkkdhhhhhHd', '.HkkHkkkkkkkd', '.HkkHkdkkdkkd', '..ddddddddddd']);
function blackCat(c, t, p) {
  const g = blockCtx, white = '#ffffff', box = (q, x, y, w = 1, h = 1) => { g.fillStyle = q; g.fillRect(Math.round(x), Math.round(y), w, h); };
  const fur = { k: '#15121e', d: '#08060d', h: '#2c2740', H: '#544c74', p: '#d0607f', q: '#8a3b56', n: '#ff8fa8', m: '#7c7399' };
  box(p.bg, 0, 0, PX, PX);
  for (let i = 0; i < 16; i++) { const x = (i % 2 ? 34 : 0) + floor(rand(i + 5) * 6), y = floor(rand(i + 31) * 35), on = (floor(t * 10) + i) % 5; if (on) box(i % 3 ? p.b : white, x, y); if (on === 2 && i % 4 === 0) { box(p.b, x - 1, y, 3, 1); box(p.b, x, y - 1, 1, 3); } }
  const moon = [0.8, 0.66, 0.52, 0.4].map((v, i) => mix(p.bg, i < 2 ? p.b : p.a, v));   // four colors, checkered where they meet
  for (let y = 0; y < 33; y++) for (let x = 0; x < 34; x++) if (hypot(x - 16.5, y - 16) < 16.3) box(moon[min(3, floor(y / 8.5 + ((x + y) % 2) * 0.45))], x + 2, y + 1);
  for (const [x, y, w, h] of [[31, 8, 2, 2], [4, 20, 2, 2], [18, 2, 3, 1], [32, 14, 1, 1], [5, 13, 1, 1]]) box(moon[3], x, y, w, h);
  box(mix(p.bg, white, 0.3), 0, 37, PX, 1); box(mix(p.bg, '#000000', 0.35), 0, 38, PX, 2); for (let x = 3; x < PX; x += 8) box(mix(p.bg, white, 0.12), x, 38, 1, 2);

  const nap = t > 0.4 && t < 0.62, u = t < 0.4 ? t / 0.4 : nap ? 1 : 1 - (t - 0.62) / 0.38, bob = floor(t * 6) % 2, k = u * u * (3 - 2 * u);
  const fx = nap ? 17.5 : t < 0.4 ? -4 + 21.5 * k : 45 - 27.5 * k, fy = nap ? 15 + bob : 4 + 11 * u ** 4 + wave(t, 5) * 1.6 * (1 - u ** 4);
  const eye = nap ? 0 : fx < 14 ? -1 : fx > 22 ? 1 : 0, blink = (t > 0.46 && t < 0.5) || (t > 0.54 && t < 0.58) || t > 0.95, flick = (t > 0.4 && t < 0.44) || (t > 0.62 && t < 0.66);
  for (const [q, w] of [[fur.H, 5], [fur.k, 3]]) for (let i = 0; i < 20; i++) box(q, 27 + min(i, 7) - (w - 3) / 2 + Math.round(wave(t, 1) * 2.4 * (max(0, i - 7) / 12) ** 1.5), 33 - max(0, i - 6) - (w - 3) / 2, w, w);
  sprite(g, CAT_BODY, fur, 5, 22, 1); sprite(g, flick ? ['', ...CAT_HEAD.slice(1).map((row, i) => (i < 3 ? row.slice(0, 13) + '.' + row.slice(13, 25) : row))] : CAT_HEAD, fur, 5, 1 + bob, 1);
  for (const side of [0, 1]) {
    const x = side ? 22 : 8, y = 10 + bob;
    if (blink) { box(p.a, x, y + 2); box(p.a, x + 5, y + 2); box(p.a, x + 1, y + 3, 4, 1); continue; }
    box(fur.d, x, y - 1, 6, 8); box(fur.d, x - 1, y, 8, 6); box(p.a, x + 1, y, 4, 6); box(p.a, x, y + 1, 6, 4); box(mix(p.a, '#000000', 0.28), x + 1, y, 4, 1); box(mix(p.a, '#ffe36b', 0.65), x + 1, y + 4, 4, 1); box(mix(p.a, '#ffe36b', 0.65), x + 1, y + 5, 4, 1);
    const at = x + 2 + (nap ? (side ? -1 : 1) : eye); box('#000000', at, y + 1, 2, 4); box(white, at, y + 1); if (!nap) box(white, at - 1, y + 1);
  }
  for (const [y, w] of [[15, 5], [17, 4]]) { box('#a79fc4', 6 - w, y + bob, w, 1); box('#a79fc4', 30, y + bob, w, 1); }
  if (floor(t * 30) % 3) { box(mix(p.b, white, 0.25), fx, fy - 1, 3, 3); } box(white, fx + 1, fy);
  c.imageSmoothingEnabled = false; c.drawImage(block, 0, 0, S, S); c.imageSmoothingEnabled = true;
}

// A small dragon with golden horns that breathes hearts.
function dragon(c, t, p) {
  const hide = '#3b3950', dark = '#14121f', lit = '#5b5878', gold = '#ffc64a', plate = '#ffe3b0', bob = wave(t, 2) * 2, flap = wave(t, 4);
  fill(c, p.bg); for (let i = 0; i < 22; i++) { const r = 1.2 + rand(i + 9) * 1.6 + wave(t, 1 + (i % 2), rand(i)) * 0.9; if (r > 0.4) shape(c, i % 3 ? '#ffffff' : p.b, '', 0, () => c.arc(rand(i) * 240, rand(i + 60) * 190, r, 0, TAU)); }
  shape(c, mix(p.bg, '#000000', 0.45), '', 0, () => c.ellipse(120, 224, 82, 11, 0, 0, TAU));
  const wag = wave(t, 2, 0.1) * 7, tail = () => { c.moveTo(146, 206); c.bezierCurveTo(196, 222, 222, 196, 204 + wag, 166); };
  line(c, dark, 27, tail); line(c, hide, 18, tail); shape(c, gold, dark, 4, () => { const x = 204 + wag, y = 168; c.moveTo(x - 15, y); c.lineTo(x - 3 + wag * 0.4, y - 28); c.lineTo(x + 13, y - 2); c.quadraticCurveTo(x, y + 7, x - 15, y); });
  for (const s of [-1, 1]) { c.save(); c.translate(120 + s * 32, 158 + bob); c.scale(s, 1); c.rotate(-0.12 + flap * 0.2);
    shape(c, p.c, dark, 4.5, () => { c.moveTo(0, 8); c.quadraticCurveTo(18, -46, 62, -48); c.quadraticCurveTo(54, -32, 62, -18); c.quadraticCurveTo(46, -20, 42, -2); c.quadraticCurveTo(28, -8, 20, 12); c.closePath(); });
    line(c, hide, 5, () => { c.moveTo(0, 6); c.quadraticCurveTo(18, -44, 60, -47); }); line(c, hide, 3, () => { c.moveTo(12, -12); c.lineTo(44, -6); }); c.restore(); }
  shape(c, hide, dark, 5, () => c.ellipse(120, 180 + bob * 0.5, 41, 42 + bob * 0.5, 0, 0, TAU));
  c.save(); c.beginPath(); c.ellipse(120, 186, 25, 33, 0, 0, TAU); c.fillStyle = plate; c.fill(); c.clip(); for (let y = 164; y < 222; y += 11) line(c, '#d9a765', 3, () => { c.moveTo(92, y); c.quadraticCurveTo(120, y + 8, 148, y); }); c.restore();
  for (const s of [-1, 1]) { shape(c, hide, dark, 5, () => c.ellipse(120 + s * 29, 216, 19, 11, 0, 0, TAU)); for (const d of [-9, 0, 9]) shape(c, gold, '', 0, () => c.arc(120 + s * 29 + d, 221, 3, 0, TAU)); shape(c, lit, dark, 4, () => c.ellipse(120 + s * 27, 172 + bob, 8, 14, s * 0.6, 0, TAU)); }
  const puff = t > 0.42 && t < 0.62 ? sin(((t - 0.42) / 0.2) * Math.PI) : 0;
  c.save(); c.translate(120, 94 + bob * 1.6 - puff * 4); c.rotate(wave(t) * 0.05);
  for (const s of [-1, 1]) { c.save(); c.scale(s, 1);
    shape(c, gold, dark, 4.5, () => { c.moveTo(18, -34); c.bezierCurveTo(22, -66, 50, -74, 62, -56); c.bezierCurveTo(50, -60, 42, -48, 42, -24); c.closePath(); }); line(c, '#c98a1e', 2.4, () => { c.moveTo(27, -46); c.lineTo(41, -38); c.moveTo(34, -58); c.lineTo(46, -50); });
    shape(c, p.c, dark, 4.5, () => { c.moveTo(50, -10); c.lineTo(78, -20 + flap * 3); c.lineTo(70, -4); c.lineTo(80, 8 + flap * 2); c.lineTo(50, 14); c.closePath(); }); c.restore(); }
  for (const [x, y, r] of [[-13, -43, 8], [0, -47, 11], [13, -43, 8]]) shape(c, gold, dark, 3.5, () => { c.moveTo(x - r * 0.8, y + r); c.lineTo(x, y - r); c.lineTo(x + r * 0.8, y + r); c.closePath(); });
  shape(c, hide, dark, 5, () => { c.moveTo(0, -42); c.bezierCurveTo(42, -42, 62, -18, 58, 8); c.bezierCurveTo(54, 36, 28, 44, 0, 44); c.bezierCurveTo(-28, 44, -54, 36, -58, 8); c.bezierCurveTo(-62, -18, -42, -42, 0, -42); });
  shape(c, lit, '', 0, () => c.ellipse(0, 24, 31, 17, 0, 0, TAU));
  const blink = (t > 0.2 && t < 0.24) || (t > 0.8 && t < 0.84) || puff > 0.55;
  for (const s of [-1, 1]) { if (blink) { line(c, p.b, 5, () => c.arc(s * 29, -2, 12, puff ? Math.PI + 0.3 : 0.3, puff ? TAU - 0.3 : Math.PI - 0.3)); } else { shape(c, '#ffffff', dark, 3, () => c.ellipse(s * 29, -4, 16, 18, 0, 0, TAU)); shape(c, p.a, '', 0, () => c.ellipse(s * 27, -2, 12, 14, 0, 0, TAU)); shape(c, dark, '', 0, () => c.ellipse(s * 26, -1, 7, 10, 0, 0, TAU)); shape(c, '#ffffff', '', 0, () => c.arc(s * 26 - 4, -7, 4, 0, TAU)); }
    shape(c, dark, '', 0, () => c.ellipse(s * 9, 15, 3, 2.2, 0, 0, TAU)); shape(c, '#ff7f9e88', '', 0, () => c.ellipse(s * 45, 18, 8, 5, 0, 0, TAU)); }
  if (puff > 0.15) shape(c, '#7c1f3c', dark, 3, () => c.ellipse(0, 28, 9 * puff, 9 * puff, 0, 0, TAU)); else { line(c, dark, 3.5, () => c.arc(0, 20, 13, 0.4, Math.PI - 0.4)); shape(c, '#ffffff', '', 0, () => { c.moveTo(5, 32); c.lineTo(12, 29); c.lineTo(10, 38); c.closePath(); }); }
  c.restore();
  for (let i = 0; i < 3; i++) { const u = (t - 0.46 - i * 0.09) / 0.36; if (u <= 0 || u >= 1) continue; const z = (i === 1 ? 4.4 : 3) * sin(min(1, u * 2.2) * Math.PI / 2) * (u > 0.75 ? (1 - u) * 4 : 1); sprite(c, HEART, { a: [p.a, '#ff3f6e', p.b][i], w: '#ffffff' }, 120 + (i - 1) * u * 66 + wave(u, 1) * 5 - z * 5.5, 118 - u * 104 - z * 5, max(1, z)); }
}

// A satin bow, and what it says.
const SCRIPT = "'Snell Roundhand', 'Savoye LET', 'Dancing Script', 'Segoe Script', 'Apple Chancery', cursive";
function girl(c, t, p) {
  checker(c, p.bg, mix(p.bg, p.b, 0.55), 20, 0, 0);
  for (let i = 0; i < 9; i++) { const u = (rand(i + 2) + t) % 1, z = 1 + (i % 2), x = (i % 2 ? 196 : 8) + rand(i + 20) * 30; c.globalAlpha = sin(u * Math.PI); sprite(c, HEART, { a: i % 3 ? p.c : p.a, w: '#ffffff' }, x + wave(u, 1) * 4, 240 - u * 260, z); } c.globalAlpha = 1;
  const edge = mix(p.a, '#000000', 0.55), deep = mix(p.a, '#000000', 0.25), lit = mix(p.a, '#ffffff', 0.45), sway = wave(t) * 5, puff = 1 + wave(t, 2) * 0.02;
  for (const s of [-1, 1]) shape(c, fade(c, 0, 84, 0, 150, deep, p.a, lit), edge, 4, () => { c.moveTo(120 + s * 4, 82); c.bezierCurveTo(120 + s * 20, 110, 120 + s * 30, 122, 120 + s * 46 + sway, 150); c.lineTo(120 + s * 27 + sway, 144); c.lineTo(120 + s * 16 + sway, 156); c.bezierCurveTo(120 + s * 12, 126, 120 - s * 2, 108, 120 - s * 4, 86); c.closePath(); });
  c.save(); c.translate(120, 74); c.rotate(wave(t) * 0.025); c.scale(puff, 2 - puff);
  for (const s of [-1, 1]) { c.save(); c.scale(s, 1);
    shape(c, fade(c, 0, 0, 88, 0, deep, p.a, lit, p.a), edge, 4.5, () => { c.moveTo(4, -7); c.bezierCurveTo(26, -50, 76, -60, 88, -38); c.bezierCurveTo(94, -14, 94, 16, 86, 34); c.bezierCurveTo(72, 52, 28, 38, 4, 9); c.closePath(); });
    shape(c, mix(p.a, '#000000', 0.42), '', 0, () => { c.moveTo(18, -4); c.bezierCurveTo(36, -26, 66, -34, 76, -22); c.bezierCurveTo(70, -8, 42, -2, 18, 2); c.closePath(); });
    for (const [x, y, u, v] of [[14, 8, 58, 26], [14, 3, 70, 10], [14, -12, 50, -40]]) line(c, deep, 2.4, () => { c.moveTo(x, y); c.quadraticCurveTo((x + u) / 2, (y + v) / 2 - 6, u, v); });
    line(c, '#ffffffcc', 3.4, () => { c.moveTo(34, -38); c.quadraticCurveTo(58, -50, 76, -40); }); c.restore(); }
  shape(c, fade(c, 0, -16, 0, 18, lit, p.a, deep), edge, 4.5, () => c.roundRect(-15, -17, 30, 35, 11)); line(c, deep, 2.2, () => { c.moveTo(-5, -9); c.lineTo(-4, 11); c.moveTo(5, -10); c.lineTo(5, 10); }); c.restore();
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
  [['i am just', 178, 40], ['a girl', 214, 46]].forEach(([w, y, size], i) => { c.font = `700 ${size}px ${SCRIPT}`; const at = y + wave(t, 1, i * 0.2) * 2; c.strokeStyle = p.b; c.lineWidth = 9; c.strokeText(w, 120, at); c.fillStyle = p.ink; c.fillText(w, 120, at); });
}

// One thing to do. Then another window, and another.
const THOUGHTS = [['new idea!!', 0.17, 92, 30, 'a'], ['snack?', 0.24, 8, 148, 'b'], ['learn the harp', 0.3, 66, 176, 'c'], ['ooh, shiny', 0.36, 6, 70, 'b'], ['why am i here', 0.41, 76, 112, 'a'], ['reply later', 0.45, 20, 196, 'b'], ['37 tabs open', 0.49, 40, 48, 'c'], ['drink water', 0.53, 92, 146, 'a'], ['wait, what', 0.57, 34, 98, 'b']];
function adhd(c, t, p) {
  checker(c, p.bg, mix(p.bg, '#000000', 0.18), 24);
  const pane = (x, y, w, h, title, color, grow = 1) => { c.save(); c.translate(x + w / 2, y + h / 2); c.scale(grow, grow); c.translate(-w / 2, -h / 2); c.fillStyle = p.ink; c.fillRect(5, 5, w, h); c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = color; c.fillRect(0, 0, w, 15); c.strokeStyle = p.ink; c.lineWidth = 3; c.strokeRect(0, 0, w, h); c.beginPath(); c.moveTo(0, 15); c.lineTo(w, 15); c.stroke(); words(c, title, 6, 8, 10, p.ink, 'left'); words(c, 'x', w - 8, 7, 12, p.ink); c.restore(); };
  const gone = t > 0.74, shake = t > 0.52 && t < 0.68 ? wave(t, 30) * 2.5 : 0, done = gone ? 0 : min(0.12, t * 0.8); c.save(); c.translate(shake, 0);
  pane(22, 74, 196, 88, 'focus.exe', p.a); words(c, gone ? (t < 0.94 ? '...what was i' : 'do 1 thing') : 'do 1 thing', 120, 108, 21, p.ink); if (gone && t < 0.94) words(c, 'doing?', 120, 132, 21, p.ink);
  else { c.strokeStyle = p.ink; c.lineWidth = 3; c.strokeRect(40, 130, 130, 16); c.fillStyle = p.b === '#ffffff' ? p.a : p.b; c.fillRect(42, 132, 126 * done, 12); words(c, `${floor(done * 100)}%`, 178, 139, 15, p.ink, 'left'); }
  THOUGHTS.forEach(([w, at, x, y, color], i) => { const shut = 0.69 + (THOUGHTS.length - i) * 0.005, u = (t - at) / 0.02; if (u < 0 || t > shut) return; const wide = w.length * 10 + 22; pane(x, y, wide, 42, '', p[color], min(1, 0.6 + u * 0.4) + (u > 1 && u < 2.4 ? 0.05 : 0)); words(c, w, x + wide / 2, y + 29, 16, p.ink); });
  c.restore();
  const u = (t - 0.3) / 0.42; if (u > 0 && u < 1) { const x = -24 + u * 290, y = 92 + sin(u * 11) * 46, f = 0.35 + abs(sin(t * 110)) * 0.75; for (const s of [-1, 1]) { shape(c, '#ff8a1f', '#2a0d00', 2.5, () => c.ellipse(x + s * 11 * f, y - 7, 11 * f, 13, s * 0.5, 0, TAU)); shape(c, '#ffd23f', '#2a0d00', 2.5, () => c.ellipse(x + s * 8 * f, y + 9, 8 * f, 8, 0, 0, TAU)); } line(c, '#2a0d00', 4, () => { c.moveTo(x, y - 11); c.lineTo(x, y + 13); }); }
}

// A sticker for trouble makers: words going round, and a wink in the middle.
function menace(c, t, p) {
  const dark = '#0e0c10', hot = p.a, say = 'CERTIFIED MENACE * '.repeat(2); fill(c, dark);
  c.save(); c.translate(120, 120); const teeth = 28;
  shape(c, hot, '', 0, () => { for (let i = 0; i <= teeth * 2; i++) { const a = (i / teeth / 2) * TAU + t * TAU / teeth * 2, r = i % 2 ? 110 : 118; c.lineTo(cos(a) * r, sin(a) * r); } c.closePath(); });
  c.strokeStyle = dark; c.lineWidth = 3; c.beginPath(); c.arc(0, 0, 104, 0, TAU); c.stroke(); shape(c, dark, '', 0, () => c.arc(0, 0, 74, 0, TAU));
  [...say].forEach((ch, i) => { c.save(); c.rotate((i / say.length + t / 2) * TAU); words(c, ch === '*' ? '★' : ch, 0, -89, 19, dark); c.restore(); });
  const tilt = wave(t, 2) * 0.1, wink = t > 0.3 && t < 0.72; c.rotate(tilt);
  for (const s of [-1, 1]) { shape(c, hot, '', 0, () => { c.moveTo(s * 20, -34); c.quadraticCurveTo(s * 28, -60, s * 46, -62); c.quadraticCurveTo(s * 50, -40, s * 42, -20); c.closePath(); }); line(c, '#ffffff', 6, () => { c.moveTo(s * 38, -25 - (s > 0 && !wink ? 5 : 0)); c.lineTo(s * 14, -17); }); }
  shape(c, '#ffffff', '', 0, () => c.ellipse(-24, 0, 9, 12, 0, 0, TAU)); shape(c, dark, '', 0, () => c.arc(-21, 2, 5, 0, TAU));
  if (wink) line(c, '#ffffff', 6, () => c.arc(24, 5, 11, Math.PI + 0.35, TAU - 0.35)); else { shape(c, '#ffffff', '', 0, () => c.ellipse(24, 0, 9, 12, 0, 0, TAU)); shape(c, dark, '', 0, () => c.arc(27, 2, 5, 0, TAU)); }
  line(c, hot, 7, () => { c.moveTo(-26, 26); c.quadraticCurveTo(4, 50, 32, 20); }); shape(c, '#ffffff', '', 0, () => { c.moveTo(12, 37); c.lineTo(22, 32); c.lineTo(20, 46); c.closePath(); });
  c.restore();
}

// Pictures from a file. They have to arrive before they can be painted.
const photo = (file) => Object.assign(new Image(), { src: new URL(`pics/${file}`, import.meta.url).href });
const picture = (c, pic, k = 1, x = 0, y = 0) => { if (pic.naturalWidth) { c.imageSmoothingQuality = 'high'; c.drawImage(pic, 120 - 120 * k + x, 120 - 120 * k + y, S * k, S * k); } };
const SCREAM = photo('scream.jpg'), RIDE = photo('ride.jpg');

const HEART = ['..aa...aa..', '.aaaa.aaaa.', 'awwaaaaaaaa', 'awaaaaaaaaa', 'aaaaaaaaaaa', '.aaaaaaaaa.', '..aaaaaaa..', '...aaaaa...', '....aaa....', '.....a.....'];
const CAT = ['a..........a', 'aa........aa', 'apa......apa', 'aaaaaaaaaaaa', 'aaaaaaaaaaaa', 'aaeaaaaaaeaa', 'aaeaaaaaaeaa', 'aaaaaaaaaaaa', 'aoaaannaaaoa', 'aaaanaanaaaa', '.aaaaaaaaaa.', '..aaaaaaaa..'];
const GHOST = ['....aaaa....', '..aaaaaaaa..', '.aaaaaaaaaa.', '.aaeeaaeeaa.', 'aaaeeaaeeaaa', 'aaaeeaaeeaaa', 'aaaaaaaaaaaa', 'aaoaammaaoaa', 'aaaaammaaaaa', 'aaaaaaaaaaaa', 'aaaaaaaaaaaa'];
const FEET = [['aa.aaa.aaa.a', 'a...a...a...'], ['aaa.aaa.aaaa', '.a...a...a..']];
const DUCK = ['....yyy.....', '...yyyyy....', '...yeyyyoo..', '...yyyyyoo..', '....yyy.....', 'y..yyyyyyy..', 'yyyyyywwyyy.', 'yyyyywwwyyy.', '.yyyyyyyyy..', '..yyyyyyy...'];
const BUG = ['.a......a.', '..a.aa.a..', '...eaae...', 'a.bbaabb.a', '.abwaabba.', '..bbaabb..', 'aabbaawbaa', '..bbaabb..', '.a.baab.a.', 'a...bb...a'];

export const GROUPS = ['all', 'cute', 'flowers', 'funny', 'code', 'trippy', 'signs'];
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
  { id: 'blackcat', name: 'Black cat', group: 'cute', secs: 5, fps: 12, pal: 3, draw: blackCat },
  { id: 'dragon', name: 'Baby dragon', group: 'cute', secs: 4, fps: 15, pal: 3, draw: dragon },
  { id: 'girl', name: 'Just a girl', group: 'cute', secs: 3, fps: 15, pal: 9, draw: girl },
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

  { id: 'bouquet', name: 'Tulip bouquet', group: 'flowers', secs: 6, fps: 12, pal: 6, draw: bouquet(TULIPS) },
  { id: 'peonies', name: 'Peony bouquet', group: 'flowers', secs: 6, fps: 12, pal: 7, draw: bouquet(PEONIES) },
  { id: 'lilies', name: 'Lily bouquet', group: 'flowers', secs: 6, fps: 12, pal: 8, draw: bouquet(LILIES) },
  { id: 'daisy', name: 'Daisy', group: 'flowers', secs: 3, pal: 3, draw(c, t, p) {
    fill(c, p.bg); for (let r = 200; r > 0; r -= 40) { c.fillStyle = (r / 40) % 2 ? p.c : p.bg; c.beginPath(); c.arc(120, 120, r + ((t * 80) % 80) - 40, 0, TAU); if (r + ((t * 80) % 80) > 40) c.fill(); }
    c.save(); c.translate(120, 120); c.rotate(t * TAU / 8); for (let i = 0; i < 8; i++) { c.rotate(TAU / 8); c.fillStyle = '#fff'; c.strokeStyle = p.ink; c.lineWidth = 5; c.beginPath(); c.ellipse(0, -62, 27, 40, 0, 0, TAU); c.fill(); c.stroke(); } c.restore();
    c.fillStyle = p.b; c.strokeStyle = p.ink; c.lineWidth = 5; c.beginPath(); c.arc(120, 120, 42, 0, TAU); c.fill(); c.stroke(); c.fillStyle = p.ink; c.beginPath(); c.ellipse(106, 110, 5, 9, 0, 0, TAU); c.ellipse(134, 110, 5, 9, 0, 0, TAU); c.fill(); c.beginPath(); c.arc(120, 120, 21, 0.4, Math.PI - 0.4); c.stroke(); } },

  { id: 'scream', name: 'Big scream', group: 'funny', secs: 2, fps: 15, pal: 0, pic: SCREAM, draw(c, t) {
    fill(c, '#ffffff'); const u = t > 0.35 && t < 0.9 ? sin(((t - 0.35) / 0.55) * Math.PI) : 0, n = floor(t * 30); picture(c, SCREAM, 1.02 + u * 0.16, (rand(n) - 0.5) * 9 * u, (rand(n + 50) - 0.5) * 9 * u - u * 2); } },
  { id: 'ride', name: 'Unicorn ride', group: 'funny', secs: 2, fps: 15, pal: 0, pic: RIDE, draw(c, t) {
    fill(c, '#000000'); picture(c, RIDE, 1.06, wave(t) * 4, -abs(wave(t, 1)) * 6 + 3); } },
  { id: 'adhd', name: 'ADHD mode', group: 'funny', secs: 7, fps: 15, pal: 0, draw: adhd },
  { id: 'menace', name: 'Menace', group: 'funny', secs: 4, fps: 15, pal: 3, draw: menace },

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

export function makeReady(item, palette, screen) {
  const fps = item.fps || 20, n = Math.round(item.secs * fps);   // fewer for the detailed ones, so they stay small
  return Array.from({ length: n }, (_, i) => {
    const image = Object.assign(document.createElement('canvas'), { width: screen.w, height: screen.h });
    paintReady(image.getContext('2d'), item, i / n, palette);
    return { image, ms: 1000 / fps };
  });
}
export function paintReady(c, item, t, palette) {
  const k = max(c.canvas.width, c.canvas.height) / S;
  c.setTransform(k, 0, 0, k, (c.canvas.width - S * k) / 2, (c.canvas.height - S * k) / 2);
  item.draw(c, t, palette);
}
