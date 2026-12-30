// Turns words into clip frames.
const TAU = Math.PI * 2, FPS = 20;
export const FONTS = [
  { id: 'code', name: 'Code', css: '800 SIZEpx ui-monospace, Menlo, Consolas, monospace' },
  { id: 'pixel', name: 'Pixel', css: '800 SIZEpx ui-monospace, Menlo, Consolas, monospace', chunky: true },
  { id: 'fat', name: 'Fat', css: '900 SIZEpx Impact, "Arial Black", "Roboto Condensed", sans-serif' },
  { id: 'round', name: 'Bubble', css: '800 SIZEpx ui-rounded, "Arial Rounded MT Bold", "Nunito", sans-serif' },
  { id: 'fancy', name: 'Fancy', css: '700 SIZEpx "Snell Roundhand", "Brush Script MT", "Dancing Script", cursive' },
];
export const MOVES = [
  { id: 'still', name: 'Still' }, { id: 'scroll', name: 'Scroll' }, { id: 'wave', name: 'Wave' }, { id: 'rainbow', name: 'Rainbow' },
  { id: 'type', name: 'Type' }, { id: 'blink', name: 'Blink' }, { id: 'glitch', name: 'Glitch' },
];
export const INKS = [['Lime', '#b8ff2e'], ['White', '#ffffff'], ['Pink', '#ff5fc4'], ['Yellow', '#ffe600'], ['Blue', '#2fe0ff'], ['Orange', '#ff7a1a'], ['Red', '#ff1f4b'], ['Dark', '#1d1140']];
const plain = (color) => (c) => { c.fillStyle = color; c.fillRect(0, 0, 240, 240); };
// Backgrounds are painted in a 240 x 240 space. t goes from 0 to 1 over the clip, for the ones that move.
export const BACKS = [
  { name: 'Dark', dark: true, paint: plain('#1d1140') }, { name: 'Black', dark: true, paint: plain('#000000') }, { name: 'Pink', paint: plain('#ff5fc4') }, { name: 'Yellow', paint: plain('#ffe600') },
  { name: 'Blue', paint: plain('#2fbdff') }, { name: 'White', paint: plain('#ffffff') },
  { name: 'Checkers', dark: true, paint(c, t) { plain('#5b2be0')(c); c.fillStyle = '#3d17ab'; const d = (t * 60) % 60; for (let y = -2; y < 9; y++) for (let x = -2; x < 9; x++) if ((x + y) & 1) c.fillRect(x * 30 + d, y * 30 + d, 30, 30); } },
  { name: 'Sunburst', paint(c, t) { plain('#ff7a1a')(c); c.fillStyle = '#ffd23f'; for (let i = 0; i < 12; i++) { const a = (i + t) * TAU / 12; c.beginPath(); c.moveTo(120, 120); c.arc(120, 120, 180, a, a + TAU / 24); c.fill(); } } },
  { name: 'Stars', dark: true, paint(c, t) { plain('#0a0530')(c); for (let i = 0; i < 36; i++) { const r = Math.abs(Math.sin(i * 91.7) * 9999) % 1, s = Math.abs(Math.sin(i * 37.3) * 9999) % 1, on = Math.sin(TAU * (t + r)) > -0.3; c.fillStyle = ['#ff5fc4', '#ffe600', '#2fe0ff', '#fff'][i % 4]; if (on) c.fillRect(Math.floor(r * 58) * 4, Math.floor(s * 58) * 4, i % 3 ? 4 : 8, i % 3 ? 4 : 8); } } },
  { name: 'Grid', dark: true, paint(c, t) { plain('#1a0530')(c); c.fillStyle = '#ff2fa8'; for (let i = 0; i < 10; i++) c.fillRect(0, ((i + t) * 24) % 240, 240, 2); for (let i = 0; i < 11; i++) c.fillRect(i * 24, 0, 2, 240); } },
];

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const letters = (s) => (Intl.Segmenter ? [...new Intl.Segmenter().segment(s)].map((g) => g.segment) : [...s]);
const measurer = canvasOf(1, 1).getContext('2d');
const setFont = (c, font, size) => { c.font = font.css.replace('SIZE', size); };

function wrap(c, text, width) {
  const lines = [];
  for (const row of text.split('\n')) {
    let line = '';
    for (const word of row.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (c.measureText(next).width <= width) { line = next; continue; }
      if (line) lines.push(line);
      line = '';
      for (const ch of letters(word)) { if (line && c.measureText(line + ch).width > width) { lines.push(line); line = ''; } line += ch; }
    }
    lines.push(line);
  }
  while (lines.length > 1 && !lines.at(-1)) lines.pop();
  return lines;
}
// The biggest size that fits without breaking a word, unless the word would have to be tiny.
function fit(text, font, w, h) {
  let best = null;
  for (let size = 130; size >= 12; size -= 2) {
    setFont(measurer, font, size);
    const longest = Math.max(...text.split(/\s+/).map((s) => measurer.measureText(s).width));
    if (longest > w && size > 26) continue;
    const lines = wrap(measurer, text, w);
    best = { size, lines };
    if (lines.length * size * 1.12 <= h) return best;
  }
  return best;
}

export function makeText({ text, font, move, ink, back, speed }, screen) {
  text = text.trim();
  if (!text) return null;
  const side = Math.max(screen.w, screen.h), k = side / 240, room = screen.round ? 168 : 212;
  const shade = back.dark ? (['#ff5fc4', '#ff1f4b', '#ff7a1a'].includes(ink) ? '#2fe0ff' : ink === '#1d1140' ? '#ffffff' : '#ff2fa8') : ink === '#1d1140' ? '#ffffff' : '#1d1140';
  const layer = canvasOf(240, 240), lc = layer.getContext('2d'), small = canvasOf(80, 80), sc = small.getContext('2d', { willReadFrequently: true });
  const oneLine = move === 'scroll', { size, lines } = oneLine ? { size: font.id === 'fat' ? 150 : 120, lines: [text.replace(/\s+/g, ' ')] } : fit(text, font, room, room);
  setFont(lc, font, size); lc.textBaseline = 'middle'; lc.textAlign = 'left';
  const glyphs = [], step = size * 1.12; let n = 0;
  lines.forEach((line, row) => {
    const width = lc.measureText(line).width; let before = '';
    for (const ch of letters(line)) { glyphs.push({ ch, x: (oneLine ? 0 : 120 - width / 2) + lc.measureText(before).width, y: 120 + (row - (lines.length - 1) / 2) * step, i: n++ }); before += ch; }
  });
  const length = oneLine ? lc.measureText(lines[0]).width : 0;
  const put = (g, dx, dy, color) => { lc.fillStyle = color; lc.fillText(g.ch, g.x + dx, g.y + dy); };
  const drop = Math.max(2, Math.min(7, size / 13));

  function frame(t, paintGlyphs) {
    const image = canvasOf(screen.w, screen.h), c = image.getContext('2d');
    c.setTransform(k, 0, 0, k, (screen.w - side) / 2, (screen.h - side) / 2);
    back.paint(c, t);
    lc.clearRect(0, 0, 240, 240); paintGlyphs();
    if (font.chunky) {   // shrink, make every dot fully on or off, and blow it up again
      sc.clearRect(0, 0, 80, 80); sc.drawImage(layer, 0, 0, 80, 80);
      const d = sc.getImageData(0, 0, 80, 80); for (let i = 3; i < d.data.length; i += 4) d.data[i] = d.data[i] > 110 ? 255 : 0; sc.putImageData(d, 0, 0);
      c.imageSmoothingEnabled = false; c.drawImage(small, 0, 0, 240, 240);
    } else c.drawImage(layer, 0, 0);
    return image;
  }
  const both = (g, dx = 0, dy = 0, color = ink) => { put(g, dx + drop, dy + drop, shade); return () => put(g, dx, dy, color); };
  const all = (at = () => [0, 0, ink], some = glyphs) => some.map((g) => both(g, ...at(g))).forEach((top) => top());
  const loop = (count, ms, paint) => Array.from({ length: count }, (_, i) => ({ ms, image: frame(i / count, () => paint(i / count, i)) }));
  const secs = [4, 3, 2, 1.4, 1][speed - 1], count = Math.round(secs * FPS);

  if (move === 'scroll') {
    const way = length + 260, px = [4, 6, 8, 11, 15][speed - 1], frames = Math.min(220, Math.max(10, Math.round(way / px)));
    return loop(frames, 1000 / FPS, (t) => all(() => [250 - t * way, 0, ink]));
  }
  if (move === 'wave') return loop(count, 1000 / FPS, (t) => all((g) => [0, Math.sin(TAU * (t - g.i / 9)) * Math.min(20, size / 4), ink]));
  if (move === 'rainbow') return loop(count, 1000 / FPS, (t) => all((g) => [0, 0, `hsl(${Math.round((g.i / Math.max(6, glyphs.length) - t + 1) * 360) % 360} 100% ${back.dark ? 64 : 48}%)`]));
  if (move === 'blink') { const [on, off] = loop(2, 0, (t, i) => i || all()); return [{ ...on, ms: secs * 300 }, { ...off, ms: secs * 180 }]; }
  if (move === 'type') {
    const ms = [260, 190, 130, 90, 60][speed - 1];
    return Array.from({ length: n + 1 }, (_, i) => ({ ms: i === n ? 1400 : ms, image: frame(0, () => { all(undefined, glyphs.slice(0, i)); const g = glyphs[Math.min(i, n - 1)]; if (i < n) { lc.fillStyle = ink; lc.fillRect(g.x, g.y - size * 0.4, size * 0.5, size * 0.8); } }) }));
  }
  if (move === 'glitch') {
    const jumps = [0, 0, 0, 0, 9, -7, 0, 0, 0, 4, -11, 0];
    return loop(12, secs * 45, (t, i) => {
      const j = jumps[i]; lc.globalCompositeOperation = back.dark ? 'lighter' : 'source-over';
      if (back.dark) { glyphs.forEach((g) => { put(g, j - 4 - Math.abs(j) / 2, 0, '#ff0050'); put(g, j, 0, '#00ff66'); put(g, j + 4 + Math.abs(j) / 2, 0, '#3a50ff'); }); } else { glyphs.forEach((g) => put(g, j - 5, 0, '#00c8ff')); glyphs.forEach((g) => put(g, j + 5, 0, '#ff0050')); glyphs.forEach((g) => put(g, j, 0, '#1d1140')); }
      lc.globalCompositeOperation = 'source-over'; if (j) lc.clearRect(0, 90 + j * 5, 240, 7);
    });
  }
  return [{ ms: 1000, image: frame(0, () => all()) }];
}
