// The whole server: one function from Request to Response, so it runs on Vercel or plain Node.
import { createHash, timingSafeEqual } from 'node:crypto';
import { readClip, crc32, MAX_CLIP } from './clip.js';

const MAX_LIBRARY = 24;
const SEEN_EVERY = 5 * 60 * 1000;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (status, error) => json({ error }, status);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// allow(id) decides which keychains may use this website at all, so strangers cannot fill up its storage.
export function createApp(store, { now = Date.now, allow = () => true } = {}) {
  // Two files per keychain, each with one writer: the keychain writes device.json and the website writes
  // library.json. A check-in that lands in the middle of an upload can then never undo it.
  const deviceKey = (id) => `devices/${id}/device.json`;
  const libraryKey = (id) => `devices/${id}/library.json`;
  const clipKey = (id, clip) => `devices/${id}/clips/${clip}.kcl`;
  const read = async (key) => { const b = await store.get(key); return b && JSON.parse(b.toString()); };
  const write = (key, v) => store.put(key, Buffer.from(JSON.stringify(v)));
  const save = (id, d) => write(libraryKey(id), { clips: d.clips, current: d.current });
  const view = (d) => ({ screen: d.dev.screen, seen: d.dev.seen, playing: d.dev.playing, current: d.current, clips: d.clips });

  // Every request carries the keychain's id and its secret key (from the QR code on its screen).
  async function auth(req, create) {
    const [, id, key] = /^Bearer ([a-f0-9]{12})\.([a-f0-9]{32})$/.exec(req.headers.get('authorization') ?? '') ?? [];
    if (!id) return { error: fail(401, 'Scan the code on your keychain to connect it.') };
    if (!allow(id)) return { error: fail(403, 'This keychain is not set up on this website.') };
    const [dev, lib] = await Promise.all([read(deviceKey(id)), read(libraryKey(id))]);
    if (dev && !same(dev.key, sha(key))) return { error: fail(403, 'That code does not match this keychain.') };
    if (!dev && !create) return { error: fail(404, 'This keychain has not been online yet. Turn on your hotspot, then try again.') };
    return { id, d: { dev: dev ?? { key: sha(key), playing: null, seen: 0, screen: null }, ...(lib ?? { clips: [], current: null }) } };
  }

  const routes = {
    // The keychain calls this whenever it finds the hotspot.
    'POST /api/sync': async (req) => {
      const { id, d, error } = await auth(req, true);
      if (error) return error;
      const b = await req.json().catch(() => ({}));
      const w = b.w | 0, h = b.h | 0;
      const dev = {
        key: d.dev.key,
        screen: w > 0 && h > 0 && w <= 480 && h <= 480 ? { w, h, round: !!b.round } : d.dev.screen,
        playing: typeof b.playing === 'string' && b.playing ? b.playing.slice(0, 16) : null,
        seen: now(),
      };
      // Storage plans count writes, so "last seen" alone is only saved every few minutes.
      const changed = JSON.stringify({ ...dev, seen: 0 }) !== JSON.stringify({ ...d.dev, seen: 0 });
      if (changed || dev.seen - d.dev.seen > SEEN_EVERY) await write(deviceKey(id), dev);
      const c = d.clips.find((c) => c.id === d.current);
      return json({ clip: c ? { id: c.id, size: c.size, crc: c.crc } : null });
    },

    'GET /api/state': async (req) => {
      const { d, error } = await auth(req);
      return error ?? json(view(d));
    },

    'POST /api/upload': async (req, url) => {
      const { id, d, error } = await auth(req);
      if (error) return error;
      if (Number(req.headers.get('content-length')) > MAX_CLIP) return fail(413, 'This clip is too big for the keychain.');
      const buf = Buffer.from(await req.arrayBuffer());
      let info;
      try { info = readClip(buf); } catch (e) { return fail(400, e.message); }
      if (d.dev.screen && (info.w !== d.dev.screen.w || info.h !== d.dev.screen.h)) return fail(409, 'This clip was made for a different screen. Reload the page and try again.');
      const clip = sha(buf).slice(0, 16);   // named by content, so the same clip is only ever stored once
      const name = (url.searchParams.get('name') ?? '').replace(/[\x00-\x1f]/g, '').slice(0, 60) || 'Untitled';
      if (!d.clips.some((c) => c.id === clip)) {
        if (d.clips.length >= MAX_LIBRARY) return fail(409, `You can keep ${MAX_LIBRARY} clips. Delete one to add another.`);
        await store.put(clipKey(id, clip), buf);
        d.clips.unshift({ id: clip, name, size: buf.length, crc: crc32(buf), frames: info.frames, ms: info.ms, added: now() });
      }
      d.current = clip;
      await save(id, d);
      return json(view(d));
    },

    'POST /api/select': async (req, url) => {
      const { id, d, error } = await auth(req);
      if (error) return error;
      const clip = url.searchParams.get('id');
      if (!d.clips.some((c) => c.id === clip)) return fail(404, 'That clip is gone.');
      d.current = clip;
      await save(id, d);
      return json(view(d));
    },

    'DELETE /api/clip': async (req, url) => {
      const { id, d, error } = await auth(req);
      if (error) return error;
      const clip = url.searchParams.get('id');
      if (!d.clips.some((c) => c.id === clip)) return fail(404, 'That clip is gone.');
      d.clips = d.clips.filter((c) => c.id !== clip);
      if (d.current === clip) d.current = null;   // the keychain keeps playing its own copy
      await save(id, d);
      await store.del(clipKey(id, clip));
      return json(view(d));
    },

    // Supports ranges, so a download cut off by the hotspot carries on where it stopped.
    'GET /api/clip': async (req, url) => {
      const { id, d, error } = await auth(req);
      if (error) return error;
      const clip = url.searchParams.get('id');
      if (!d.clips.some((c) => c.id === clip)) return fail(404, 'That clip is gone.');
      const buf = await store.get(clipKey(id, clip));
      if (!buf) return fail(404, 'That clip is gone.');
      const headers = { 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=31536000, immutable' };
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') ?? '');
      if (!range) return new Response(buf, { headers: { ...headers, 'content-length': String(buf.length) } });
      const from = Number(range[1]), to = Math.min(range[2] ? Number(range[2]) : Infinity, buf.length - 1);
      if (from > to) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${buf.length}` } });
      return new Response(buf.subarray(from, to + 1), {
        status: 206, headers: { ...headers, 'content-length': String(to - from + 1), 'content-range': `bytes ${from}-${to}/${buf.length}` },
      });
    },
  };

  return async (req) => {
    const url = new URL(req.url);
    const path = url.pathname.slice(Math.max(0, url.pathname.lastIndexOf('/api/')));   // works under any folder, like /esp32
    const run = routes[`${req.method} ${path}`];
    if (!run) return fail(404, 'Not found.');
    try { return await run(req, url); } catch (e) { console.error(e); return fail(500, 'Something went wrong on the server. Try again.'); }
  };
}
