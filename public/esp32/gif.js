// Reads an animated GIF. Written here because iPhones do not all have a built-in way to get at the frames.
// Returns { w, h, count, frames() } where frames() draws each finished frame onto one shared canvas.
export function openGif(buffer) {
  const b = new Uint8Array(buffer);
  if (String.fromCharCode(...b.subarray(0, 4)) !== 'GIF8') throw new Error('not a gif');
  const u16 = (i) => b[i] | (b[i + 1] << 8);
  const w = u16(6), h = u16(8);
  let at = 13, global = null;
  if (b[10] & 0x80) { const n = 3 << ((b[10] & 7) + 1); global = b.subarray(at, at + n); at += n; }

  const list = [];
  let ctl = { delay: 100, clear: -1, dispose: 0 };
  const skip = () => { while (at < b.length && b[at]) at += b[at] + 1; at++; };
  while (at < b.length) {
    const kind = b[at++];
    if (kind === 0x21) {
      if (b[at++] === 0xf9) {
        const f = b[at + 1], d = u16(at + 2) * 10;
        ctl = { delay: d < 20 ? 100 : d, clear: f & 1 ? b[at + 4] : -1, dispose: (f >> 2) & 7 };
      }
      skip();
    } else if (kind === 0x2c) {
      const f = { ...ctl, x: u16(at), y: u16(at + 2), w: u16(at + 4), h: u16(at + 6), lace: b[at + 8] & 0x40, colors: global };
      const flags = b[at + 8]; at += 9;
      if (flags & 0x80) { const n = 3 << ((flags & 7) + 1); f.colors = b.subarray(at, at + n); at += n; }
      f.min = b[at++]; f.from = at; skip();
      if (f.w && f.h && f.colors) list.push(f);
      ctl = { delay: 100, clear: -1, dispose: 0 };
    } else break;
  }
  if (!list.length) throw new Error('no frames');

  function pixels(f) {
    const out = new Uint8Array(f.w * f.h), prefix = new Uint16Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
    const clear = 1 << f.min, end = clear + 1;
    for (let i = 0; i < clear; i++) suffix[i] = i;
    let bits = f.min + 1, next = clear + 2, prev = -1, first = 0, acc = 0, have = 0, n = 0, p = f.from, left = b[p++];
    while (n < out.length) {
      while (have < bits) {
        if (!left) { left = b[p++]; if (!left) return out; }
        if (p >= b.length) return out;
        acc |= b[p++] << have; have += 8; left--;
      }
      let code = acc & ((1 << bits) - 1); acc >>>= bits; have -= bits;
      if (code === clear) { bits = f.min + 1; next = clear + 2; prev = -1; continue; }
      if (code === end) break;
      if (code > next || (code === next && prev < 0)) return out;
      const now = code; let top = 0;
      if (code === next) { stack[top++] = first; code = prev; }
      while (code >= clear) { stack[top++] = suffix[code]; code = prefix[code]; }
      first = suffix[code]; stack[top++] = first;
      while (top && n < out.length) out[n++] = stack[--top];
      if (prev >= 0 && next < 4096) { prefix[next] = prev; suffix[next++] = first; if (next === 1 << bits && bits < 12) bits++; }
      prev = now;
    }
    return out;
  }

  function* frames() {
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    for (const f of list) {
      const under = f.dispose === 3 ? ctx.getImageData(0, 0, w, h) : null;
      const img = ctx.getImageData(f.x, f.y, f.w, f.h), px = pixels(f);
      const rows = [];
      if (f.lace) for (const [s, d] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = s; y < f.h; y += d) rows.push(y);
      for (let y = 0; y < f.h; y++) {
        let o = (f.lace ? rows[y] : y) * f.w * 4;
        for (let x = 0; x < f.w; x++, o += 4) {
          const c = px[y * f.w + x];
          if (c === f.clear) continue;
          img.data[o] = f.colors[c * 3]; img.data[o + 1] = f.colors[c * 3 + 1]; img.data[o + 2] = f.colors[c * 3 + 2]; img.data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, f.x, f.y);
      yield { canvas, delay: f.delay };
      if (f.dispose === 2) ctx.clearRect(f.x, f.y, f.w, f.h);
      else if (under) ctx.putImageData(under, 0, 0);
    }
  }
  return { w, h, count: list.length, frames };
}
