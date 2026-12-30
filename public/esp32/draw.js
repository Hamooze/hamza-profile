// Finger drawing. Strokes are kept as points, so they can be undone and can wiggle: the same drawing is made three
// times with slightly shaky hands and played in a loop.
const TAU = Math.PI * 2;
export const PENS = ['#1d1140', '#ffffff', '#ff1f4b', '#ff5fc4', '#ff7a1a', '#ffe600', '#b8ff2e', '#12a150', '#2fe0ff', '#1f49ff', '#9b51ff', '#8a5a3c'];
export const TOOLS = [['pen', 'Pen'], ['rainbow', 'Rainbow'], ['stamp', 'Stamp'], ['erase', 'Eraser'], ['fill', 'Fill']];
export const STAMPS = ['♥', '★', '☺', '✿', '⚡', '☠', '♫', '☁'];
const shake = (n) => { const x = Math.sin(n * 78.233 + 4.1) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

export class Drawing {
  constructor(screen) { this.screen = screen; this.steps = []; this.back = '#fff8dc'; this.photo = null; this.layer = canvasOf(screen.w, screen.h); }
  get empty() { return !this.steps.length && !this.photo; }

  begin(tool, color, size, stamp, x, y) {
    const step = tool === 'fill' ? { tool, color } : { tool, color, size, stamp, points: [[x, y]] };
    this.steps.push(step);
    this.one(this.layer.getContext('2d'), step, this.steps.length - 1, 0);
  }
  // Only the newest bit is drawn while the finger moves, so it keeps up however long the line gets.
  move(x, y) {
    const s = this.steps.at(-1), last = s?.points?.at(-1);
    if (!last) return;
    const far = Math.hypot(x - last[0], y - last[1]);
    if (s.tool === 'stamp') { if (far < s.size * 3) return; } else if (far < 2) return;
    s.points.push([x, y]);
    this.one(this.layer.getContext('2d'), s, this.steps.length - 1, 0, s.points.length - 1);
  }
  undo() { if (this.steps.length) this.steps.pop(); else this.photo = null; this.redo(); }
  clear() { this.steps = []; this.photo = null; this.back = '#fff8dc'; this.redo(); }
  redo() { this.strokes(this.layer.getContext('2d'), 0); }

  strokes(c, hand) { c.clearRect(0, 0, c.canvas.width, c.canvas.height); this.steps.forEach((s, i) => this.one(c, s, i, hand)); }
  one(c, s, index, hand, from = 0) {
    if (s.tool === 'fill') return;
    const off = (i, k) => (hand ? shake(index * 53 + i * 7 + k * 131 + hand * 977) * 1.7 : 0);
    const p = s.points.map(([x, y], i) => [x + off(i, 0), y + off(i, 1)]);
    c.save(); c.lineCap = c.lineJoin = 'round'; c.lineWidth = s.size; c.strokeStyle = c.fillStyle = s.color;
    if (s.tool === 'erase') c.globalCompositeOperation = 'destination-out';
    if (s.tool === 'stamp') {
      c.font = `${s.size * 3 + 12}px "Apple Symbols", "Segoe UI Symbol", "Noto Sans Symbols 2", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      for (let i = from; i < p.length; i++) { c.save(); c.translate(...p[i]); c.rotate(shake(index * 9 + i) * 0.3 + (hand ? shake(hand * 31 + i) * 0.08 : 0)); c.fillText(s.stamp + '\uFE0E', 0, 0); c.restore(); }
    } else if (p.length === 1) { if (s.tool === 'rainbow') c.fillStyle = 'hsl(0 100% 58%)'; c.beginPath(); c.arc(...p[0], s.size / 2, 0, TAU); c.fill(); }
    else {
      let run = 0;
      for (let i = 1; i < p.length; i++) {
        const a = p[i - 1], b = p[i], before = p[i - 2] ?? a, start = [(before[0] + a[0]) / 2, (before[1] + a[1]) / 2], end = i === p.length - 1 ? b : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        run += Math.hypot(s.points[i][0] - s.points[i - 1][0], s.points[i][1] - s.points[i - 1][1]);
        if (i < from) continue;
        if (s.tool === 'rainbow') c.strokeStyle = `hsl(${Math.round(run * 1.6) % 360} 100% 58%)`;
        c.beginPath(); c.moveTo(...(i === 1 ? a : start)); c.quadraticCurveTo(...a, ...end); c.stroke();
      }
    }
    c.restore();
  }
  paint(c, layer = this.layer) {
    const { w, h } = this.screen;
    c.fillStyle = this.steps.findLast((s) => s.tool === 'fill')?.color ?? this.back; c.fillRect(0, 0, w, h);
    if (this.photo && !this.steps.some((s) => s.tool === 'fill')) c.drawImage(this.photo, 0, 0, w, h);
    c.drawImage(layer, 0, 0);
  }
  frames(wiggle) {
    return (wiggle && this.steps.some((s) => s.points) ? [1, 2, 3] : [0]).map((hand) => {
      const image = canvasOf(this.screen.w, this.screen.h), layer = canvasOf(this.screen.w, this.screen.h);
      this.strokes(layer.getContext('2d'), hand); this.paint(image.getContext('2d'), layer);
      return { image, ms: hand ? 130 : 1000 };
    });
  }
}
