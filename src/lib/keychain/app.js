// The whole server: one function from Request to Response, so it runs on Vercel or plain Node.
import { createHash, timingSafeEqual } from 'node:crypto';
import { readClip, crc32, MAX_CLIP } from './clip.js';
import { memoryCache } from './store.js';

const MAX_LIBRARY = 24;
const SEEN_CACHED = 60 * 1000;            // how exact "last online" is
const SEEN_STORED = 6 * 60 * 60 * 1000;   // storage plans allow few writes, so it is only saved for good now and then
const PAGE_OPEN = 60 * 1000;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (status, error) => json({ error }, status);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const GONE = 'That clip is gone.';

// allow(id) decides which keychains may use this website at all, so strangers cannot fill up its storage.
// The store is slow, limited and permanent. The cache is quick and may forget anything at any time.
export function createApp(store, { now = Date.now, allow = () => true, cache = memoryCache() } = {}) {
  // Two files per keychain, each with one writer: the keychain writes device.json and the website writes
  // library.json. A check-in that lands in the middle of an upload can then never undo it.
  const deviceKey = (id) => `devices/${id}/device.json`;
  const libraryKey = (id) => `devices/${id}/library.json`;
  const pageKey = (id) => `devices/${id}/page-open`;
  const clipKey = (id, clip) => `devices/${id}/clips/${clip}.kcl`;

  // The shared cache can hand back the previous value for a moment after a change, so the newest one seen here is
  // kept too, and an older one never replaces it. The library counts its changes (v); a check-in has its time.
  const newest = new Map(), age = (v) => v?.v ?? v?.seen ?? 0;
  function latest(key, ...seen) {
    let v = newest.get(key) ?? null;
    for (const s of seen) if (s && !s.none && (!v || age(s) >= age(v))) v = s;
    if (v) newest.set(key, v);
    return v && structuredClone(v);
  }
  const announce = (key, v) => { latest(key, structuredClone(v)); return cache.set(key, v); };
  const stored = async (key) => { const b = await store.get(key); return b ? JSON.parse(b.toString()) : null; };
  async function read(key, fresh = false) {
    if (fresh) return latest(key, ...(await Promise.all([stored(key), cache.get(key)])));   // a change is in the cache a moment before it is stored
    const hit = await cache.get(key);
    if (hit) return latest(key, hit);
    const v = await stored(key);
    // Someone may have saved a newer one while we were reading. The time limit covers the last sliver of that.
    const newer = await cache.get(key);
    if (newer) return latest(key, v, newer);
    const best = latest(key, v);
    await cache.set(key, best ?? { none: true }, 3600);   // "nothing there" is worth remembering too
    return best;
  }
  // The last few clips stay in memory: a new one is usually fetched by the keychain seconds after it is sent.
  const recent = new Map();
  function remember(key, buf) {
    recent.delete(key); recent.set(key, buf);
    if (recent.size > 6) recent.delete(recent.keys().next().value);
    return buf;
  }
  async function readClipFile(key) {
    const buf = recent.get(key) ?? (await store.get(key));
    return buf && remember(key, buf);
  }
  async function write(key, v) { await store.put(key, Buffer.from(JSON.stringify(v))); await announce(key, v); }
  // Saves of the same file wait for each other, so an older one can never land last.
  const saving = new Map();
  function save(key, v) {
    const job = (saving.get(key) ?? Promise.resolve()).catch(() => {}).then(() => store.put(key, Buffer.from(JSON.stringify(v))));
    const done = () => { if (saving.get(key) === job) saving.delete(key); };
    saving.set(key, job); job.then(done, done);
    return job;
  }

  // What should be playing. The keychain can switch by itself while offline (d.dev.pick). That counts until
  // someone chooses on the website, which raises the library's number.
  const current = (d) => {
    const p = d.dev.pick;
    return p && p.rev === d.lib.rev && d.lib.clips.some((c) => c.id === p.id) ? p.id : d.lib.current;
  };
  const view = (d) => ({
    screen: d.dev.screen, seen: d.dev.seen, playing: d.dev.playing, have: d.dev.have ?? [],
    current: current(d), favorite: d.lib.favorite, clips: d.lib.clips,
  });

  // Every request carries the keychain's id and its secret key (from the QR code on its screen).
  // Changes to the library start from the newest copy there is, so no change is lost.
  async function auth(req, { create = false, fresh = false } = {}) {
    const [, id, key] = /^Bearer ([a-f0-9]{12})\.([a-f0-9]{32})$/.exec(req.headers.get('authorization') ?? '') ?? [];
    if (!id) return { error: fail(401, 'Scan the code on your keychain to connect it.') };
    if (!allow(id)) return { error: fail(403, 'This keychain is not set up on this website.') };
    const [dev, lib] = await Promise.all([read(deviceKey(id)), read(libraryKey(id), fresh)]);
    if (dev && !same(dev.key, sha(key))) return { error: fail(403, 'That code does not match this keychain.') };
    if (!dev && !create) return { error: fail(404, 'This keychain has not been online yet. Turn on your hotspot, then try again.') };
    return {
      id,
      d: {
        dev: dev ?? { key: sha(key), playing: null, seen: 0, screen: null },
        lib: { clips: [], current: null, favorite: null, rev: 0, ...lib },
      },
    };
  }

  // The website's side of a change: read, change, tell the keychain, and save. Storage takes a second or more, so the
  // keychain hears first and can start its download meanwhile. If saving fails, everything is put back.
  const change = (edit) => async (req, url) => {
    const { id, d, error } = await auth(req, { fresh: true });
    if (error) return error;
    const key = libraryKey(id), before = structuredClone(d.lib), files = [];
    const refused = await edit({ id, d, lib: d.lib, req, url, clip: url.searchParams.get('id'), also: (job) => files.push(job) });
    if (refused) return refused;
    d.lib.v = (before.v ?? 0) + 1;
    await Promise.all([announce(key, d.lib), cache.set(pageKey(id), now(), 120)]);
    const saved = save(key, d.lib);
    const failed = (await Promise.allSettled([saved, ...files.map((job) => job(saved))])).find((r) => r.status === 'rejected');
    if (failed) {
      const back = { ...before, v: d.lib.v + 1, rev: d.lib.rev + 1 };
      await announce(key, back); await save(key, back).catch(() => {});
      throw failed.reason;
    }
    return json(view(d));
  };
  const play = (lib, clip) => { lib.current = clip; lib.rev++; };

  const routes = {
    // The keychain calls this every few seconds while it is on the hotspot.
    'POST /api/sync': async (req) => {
      const { id, d, error } = await auth(req, { create: true });
      if (error) return error;
      const [b, open] = await Promise.all([req.json().catch(() => ({})), cache.get(pageKey(id))]);
      const w = b.w | 0, h = b.h | 0, isClip = (v) => typeof v === 'string' && /^[a-f0-9]{16}$/.test(v);
      const was = d.dev;
      const dev = d.dev = {
        ...was,
        screen: w > 0 && h > 0 && w <= 480 && h <= 480 ? { w, h, round: !!b.round } : was.screen,
        playing: isClip(b.playing) ? b.playing : null,
        have: Array.isArray(b.have) ? b.have.filter(isClip).slice(0, MAX_LIBRARY) : was.have ?? [],
        pick: isClip(b.pick) && Number.isInteger(b.rev) ? { id: b.pick, rev: b.rev } : was.pick ?? null,
        seen: now(),
      };
      const lasting = (v) => JSON.stringify([v.key, v.screen, v.pick]);
      const passing = (v) => JSON.stringify([v.playing, v.have]);
      const stored = was.stored ?? 0;
      if (!stored || lasting(dev) !== lasting(was) || dev.seen - stored > SEEN_STORED) { dev.stored = dev.seen; await write(deviceKey(id), dev); }
      else if (passing(dev) !== passing(was) || dev.seen - was.seen > SEEN_CACHED) await announce(deviceKey(id), dev);

      const on = current(d), { clips, favorite, rev } = d.lib;
      const rank = (c) => (c.id === on ? 0 : c.id === favorite ? 1 : 2);
      const list = [...clips].sort((a, z) => rank(a) - rank(z)).map(({ id, size, crc }) => ({ id, size, crc }));
      return json({
        clip: list.find((c) => c.id === on) ?? null,   // for keychains that have not been updated yet
        play: on, favorite, rev, clips: list, poll: open && now() - open < PAGE_OPEN ? 2 : 15,
      });
    },

    'GET /api/state': async (req) => {
      const { id, d, error } = await auth(req);
      if (error) return error;
      const open = await cache.get(pageKey(id));
      if (!open || now() - open > PAGE_OPEN / 3) await cache.set(pageKey(id), now(), 120);   // tells the keychain to look more often
      return json(view(d));
    },

    'POST /api/upload': change(async ({ id, d, lib, req, url, also }) => {
      if (Number(req.headers.get('content-length')) > MAX_CLIP) return fail(413, 'This clip is too big for the keychain.');
      const buf = Buffer.from(await req.arrayBuffer());
      let info;
      try { info = readClip(buf); } catch (e) { return fail(400, e.message); }
      if (d.dev.screen && (info.w !== d.dev.screen.w || info.h !== d.dev.screen.h)) return fail(409, 'This clip was made for a different screen. Reload the page and try again.');
      const clip = sha(buf).slice(0, 16);   // named by content, so the same clip is only ever stored once
      const name = (url.searchParams.get('name') ?? '').replace(/[\x00-\x1f]/g, '').slice(0, 60) || 'Untitled';
      if (!lib.clips.some((c) => c.id === clip)) {
        if (lib.clips.length >= MAX_LIBRARY) return fail(409, `You can keep ${MAX_LIBRARY} clips. Delete one to add another.`);
        remember(clipKey(id, clip), buf);
        also(() => store.put(clipKey(id, clip), buf));
        lib.clips.unshift({ id: clip, name, size: buf.length, crc: crc32(buf), frames: info.frames, ms: info.ms, added: now() });
      }
      play(lib, clip);
    }),

    'POST /api/select': change(({ lib, clip }) => {
      if (!lib.clips.some((c) => c.id === clip)) return fail(404, GONE);
      play(lib, clip);
    }),

    // One favorite at a time. Asking for the same one again clears it.
    'POST /api/favorite': change(({ lib, clip }) => {
      if (!lib.clips.some((c) => c.id === clip)) return fail(404, GONE);
      lib.favorite = lib.favorite === clip ? null : clip;
    }),

    'DELETE /api/clip': change(({ id, d, lib, clip, also }) => {
      if (!lib.clips.some((c) => c.id === clip)) return fail(404, GONE);
      const playing = current(d) === clip;
      lib.clips = lib.clips.filter((c) => c.id !== clip);
      if (lib.favorite === clip) lib.favorite = null;
      if (playing) play(lib, null);   // the keychain keeps playing its own copy
      else if (lib.current === clip) lib.current = null;
      recent.delete(clipKey(id, clip));
      also((saved) => saved.then(() => store.del(clipKey(id, clip))));
    }),

    // Supports ranges, so a download cut off by the hotspot carries on where it stopped.
    'GET /api/clip': async (req, url) => {
      const { id, d, error } = await auth(req);
      if (error) return error;
      const clip = url.searchParams.get('id');
      const known = d.lib.clips.find((c) => c.id === clip);
      if (!known) return fail(404, GONE);
      const buf = await readClipFile(clipKey(id, clip));
      if (!buf) return now() - known.added < 60000 ? fail(503, 'This clip is still being saved. Try again in a moment.') : fail(404, GONE);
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
    const url = new URL(req.url), began = performance.now();
    const path = url.pathname.slice(Math.max(0, url.pathname.lastIndexOf('/api/')));   // works under any folder, like /esp32
    const run = routes[`${req.method} ${path}`];
    if (!run) return fail(404, 'Not found.');
    try {
      const r = await run(req, url);
      r.headers.set('server-timing', `app;dur=${(performance.now() - began).toFixed(1)}`);
      return r;
    } catch (e) { console.error(e); return fail(500, 'Something went wrong on the server. Try again.'); }
  };
}
