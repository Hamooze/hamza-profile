// The whole server: one function from Request to Response, so it runs on Vercel or plain Node.
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { readClip, crc32, MAX_CLIP } from './clip.js';
import { memoryCache } from './store.js';

const MAX_LIBRARY = 24;
const SEEN_CACHED = 60 * 1000;            // how exact "last online" is
const SEEN_STORED = 6 * 60 * 60 * 1000;   // storage plans allow few writes, so it is only saved for good now and then
const PAGE_OPEN = 60 * 1000;
const CODE_SHOWN = 60;                    // seconds the keychain shows its four digits
const CODE_LASTS = 75 * 1000;             // a little longer, for whoever types the last one just in time
const GUESSES = 5;                        // four digits are easy to try out, so a code dies after this many wrong ones
const MAX_PHONES = 12;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (status, error) => json({ error }, status);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const GONE = 'That clip is gone.';
const NO_CODE = 'That code has run out. Hold switch 2 on your keychain for a new one.';
const EMPTY = { clips: [], current: null, favorite: null, rev: 0, v: 0 };   // a library with nothing in it yet

// allow(id) decides which keychains may use this website at all, so strangers cannot fill up its storage.
// devices are the ones that belong together, as { serial, name, kind, id }. A phone connected to one of them may open
// every other one too, with ?on=serial. One without an id is on the list but not built yet.
// The store is slow, limited and permanent. The cache is quick and may forget anything at any time.
export function createApp(store, { now = Date.now, allow = () => true, devices = [], cache = memoryCache() } = {}) {
  // Two files per keychain, each with one writer: the keychain writes device.json and the website writes
  // library.json. A check-in that lands in the middle of an upload can then never undo it.
  const deviceKey = (id) => `devices/${id}/device.json`;
  const libraryKey = (id) => `devices/${id}/library.json`;
  const phonesKey = (id) => `devices/${id}/phones.json`;
  const CODES = 'codes.json';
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
  const pack = (v) => Buffer.from(JSON.stringify(v));
  const stored = async (key) => { const f = await store.get(key); return f && { value: JSON.parse(f.body.toString()), tag: f.tag }; };
  async function read(key) {
    const hit = await cache.get(key);
    if (hit) return latest(key, hit);
    const v = (await stored(key))?.value;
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
    const buf = recent.get(key) ?? (await store.get(key))?.body;
    return buf && remember(key, buf);
  }
  async function write(key, v) { await store.put(key, pack(v)); await announce(key, v); }

  // What should be playing. The keychain can switch by itself while offline (d.dev.pick). That counts until
  // someone chooses on the website, which raises the library's number.
  const current = (d) => {
    const p = d.dev.pick;
    return p && p.rev === d.lib.rev && d.lib.clips.some((c) => c.id === p.id) ? p.id : d.lib.current;
  };
  const view = (d) => ({
    screen: d.dev.screen, seen: d.dev.seen, playing: d.dev.playing, have: d.dev.have ?? [],
    current: current(d), favorite: d.lib.favorite, clips: d.lib.clips, v: d.lib.v ?? 0,
  });

  // Someone has the page open, so the keychain looks more often. hi changes when a new phone connects.
  const opened = (v) => v?.at ?? v ?? 0;
  const here = (id, open) => cache.set(pageKey(id), { at: now(), hi: open?.hi }, 120);

  // A phone that typed the four digits has a key of its own. Before one is turned away the stored list is asked too,
  // because the shared cache may not have heard of a new phone yet.
  async function isPhone(id, hash) {
    const on = (v) => !!v?.phones?.some((p) => same(p.key, hash));
    return on(await read(phonesKey(id))) || on((await stored(phonesKey(id)))?.value);
  }

  // Every request carries the keychain's id and a secret key: the keychain's own, or that of a phone connected to it.
  // own: only for the keychain itself. home: always about the device this phone is connected to, whatever ?on says.
  async function auth(req, { create = false, own = false, home = own } = {}) {
    const [, id, key] = /^Bearer ([a-f0-9]{12})\.([a-f0-9]{32})$/.exec(req.headers.get('authorization') ?? '') ?? [];
    if (!id) return { error: fail(401, 'Type the code from your keychain to connect it.') };
    if (!allow(id)) return { error: fail(403, 'This keychain is not set up on this website.') };
    const [dev, lib] = await Promise.all([read(deviceKey(id)), read(libraryKey(id))]);
    if (dev && !same(dev.key, sha(key))) {
      if (!(await isPhone(id, sha(key)))) return { error: fail(403, 'This phone is not connected to that keychain any more. Hold switch 2 on it for a new code.') };
      if (own) return { error: fail(403, 'Only the keychain itself can do that.') };
    }
    const other = home ? null : new URL(req.url).searchParams.get('on');
    if (other !== null) {
      const to = devices.some((t) => t.id === id) && devices.find((t) => t.serial === other);
      if (!to) return { error: fail(404, 'That device is not on the list.') };
      if (!to.id) return { error: fail(404, `${to.name} is not set up yet.`) };
      if (to.id !== id) {
        const [dev, lib] = await Promise.all([read(deviceKey(to.id)), read(libraryKey(to.id))]);
        return dev ? { id: to.id, d: { dev, lib: { ...EMPTY, ...lib } } } : { error: fail(404, `${to.name} has not been online yet.`) };
      }
    }
    if (!dev && !create) return { error: fail(404, 'This keychain has not been online yet. Turn on its hotspot, then try again.') };
    return {
      id,
      d: {
        dev: dev ?? { key: sha(key), playing: null, seen: 0, screen: null },
        lib: { ...EMPTY, ...lib },
      },
    };
  }

  // Changes to the same library take turns, so quick taps are handled in the order they came.
  const turns = new Map();
  function inTurn(who, run) {
    const job = (turns.get(who) ?? Promise.resolve()).catch(() => {}).then(run);
    const done = () => { if (turns.get(who) === job) turns.delete(who); };
    turns.set(who, job); job.then(done, done);
    return job;
  }
  // For the small files that any server may change. edit() gets what is stored, and is asked again if another server was
  // quicker. Its answer only counts once the change is stored, so nobody gets more guesses by asking everywhere at once.
  const revise = (key, empty, edit) => inTurn(key, async () => {
    for (let tries = 1; tries <= 12; tries++) {
      const file = await stored(key), v = { ...structuredClone(empty), ...file?.value }, was = JSON.stringify(v), answer = edit(v);
      if (JSON.stringify(v) === was) { await cache.set(key, v); return answer; }
      v.v = (v.v ?? 0) + 1;
      if (await store.put(key, pack(v), file?.tag ?? null)) { await announce(key, v); return answer; }
      await new Promise((r) => setTimeout(r, Math.random() * 50 * tries));
    }
    throw new Error('Too many changes at once.');
  });

  // Turns only work inside one server, and at busy times there are several. So a change always starts from the stored
  // library, and is only stored if that is still the same one. If another server was quicker, it starts again from what
  // that one left. The keychain hears before it is stored, because storage takes a second or more.
  async function commit(id, edit) {
    const key = libraryKey(id), mark = randomUUID(); let old, lib, told = false;
    const back = () => ({ ...old, v: lib.v + 1, rev: lib.rev + 1 });
    for (let tries = 1; ; tries++) {
      const [file, heard] = await Promise.all([stored(key), cache.get(key)]);
      if (file && file.value.by === mark) { await announce(key, lib); return { old, lib }; }   // it was stored, only the answer got lost
      const top = { ...EMPTY, ...latest(key, file?.value, heard) }, tried = lib;
      old = { ...EMPTY, ...file?.value }; lib = structuredClone(old);
      const no = edit(lib);
      if (no) { if (told) { lib = { ...top, v: Math.max(top.v, tried.v) }; await announce(key, back()); } return { no }; }
      lib.by = mark; lib.v = Math.max(old.v, top.v) + 1;
      if (lib.rev !== old.rev) lib.rev = Math.max(old.rev, top.rev) + 1;
      if (top.v <= old.v) { await announce(key, lib); told = true; }   // not while another server is in the middle of a change
      const kept = await store.put(key, pack(lib), file?.tag ?? null).catch(async (e) => {
        await store.put(key, pack(back()), file?.tag ?? null).catch(() => {}); await announce(key, back()); throw e;
      });
      if (kept) { await announce(key, lib); return { old, lib }; }
      if (tries === 12) { await announce(key, back()); throw new Error('Too many changes at once.'); }
      await new Promise((r) => setTimeout(r, Math.random() * 50 * tries));
    }
  }
  // The website's side of a change. edit() may run more than once, so it only touches the library it is given.
  // meanwhile(job) is for a file that is stored alongside, after(run) for what has to wait until the change is safe.
  const change = (edit) => async (req, url) => {
    const on = url.searchParams.get('on'), mine = /^Bearer ([a-f0-9]{12})\./.exec(req.headers.get('authorization') ?? '')?.[1] ?? '';
    const who = (on && devices.find((t) => t.serial === on)?.id) || mine, files = new Set(); let then = [];
    const r = await inTurn(who, async () => {
      const a = await auth(req);
      if (a.error) return { no: a.error };
      const { id, d: { dev } } = a, clip = url.searchParams.get('id');
      const meanwhile = (job) => { job.catch(() => {}); files.add(job); }, after = (run) => then.push(run);
      const [made] = await Promise.all([
        commit(id, (lib) => { then = []; return edit({ id, d: { dev, lib }, lib, url, clip, meanwhile, after }); }),
        cache.get(pageKey(id)).then((open) => here(id, open)),
      ]);
      return { id, dev, ...made };
    });
    if (r.no) return r.no;
    try { await Promise.all(files); } catch (e) { await inTurn(who, () => undo(r)); throw e; }
    await Promise.all(then.map((run) => run().catch((e) => console.error(e))));   // a leftover file does no harm
    return json(view({ dev: r.dev, lib: r.lib }));
  };
  // The clip itself could not be stored: takes it off the list again, and leaves alone what others changed since.
  const undo = ({ id, old, lib: mine }) => commit(id, (lib) => {
    const added = new Set(mine.clips.map((c) => c.id)); old.clips.forEach((c) => added.delete(c.id));
    lib.clips = lib.clips.filter((c) => !added.has(c.id));
    const kept = (clip, was) => (!added.has(clip) ? clip : lib.clips.some((c) => c.id === was) ? was : null);
    lib.current = kept(lib.current, old.current); lib.favorite = kept(lib.favorite, old.favorite); lib.rev++;
  });
  const play = (lib, clip) => { lib.current = clip; lib.rev++; };
  const add = (buf, info, saving) => ({ id, d, lib, url, meanwhile }) => {
    if (d.dev.screen && (info.w !== d.dev.screen.w || info.h !== d.dev.screen.h)) return fail(409, 'This clip was made for a different screen. Reload the page and try again.');
    const clip = sha(buf).slice(0, 16);   // named by content, so the same clip is only ever stored once
    const name = (url.searchParams.get('name') ?? '').replace(/[\x00-\x1f]/g, '').slice(0, 60) || 'Untitled';
    if (!lib.clips.some((c) => c.id === clip)) {
      if (lib.clips.length >= MAX_LIBRARY) return fail(409, `You can keep ${MAX_LIBRARY} clips. Delete one to add another.`);
      remember(clipKey(id, clip), buf);
      meanwhile(saving.job ??= store.put(clipKey(id, clip), buf));   // once, however many tries the list takes
      lib.clips.unshift({ id: clip, name, size: buf.length, crc: crc32(buf), frames: info.frames, ms: info.ms, added: now() });
    }
    play(lib, clip);
  };

  const routes = {
    // The keychain calls this every few seconds while it is on the hotspot.
    'POST /api/sync': async (req) => {
      const { id, d, error } = await auth(req, { create: true, own: true });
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
      const lasting = (v) => JSON.stringify([v.key, v.screen]);
      const passing = (v) => JSON.stringify([v.playing, v.have, v.pick]);   // it repeats its pick every time, so that needs no storage
      const stored = was.stored ?? 0;
      if (!stored || lasting(dev) !== lasting(was) || dev.seen - stored > SEEN_STORED) { dev.stored = dev.seen; await write(deviceKey(id), dev); }
      else if (passing(dev) !== passing(was) || dev.seen - was.seen > SEEN_CACHED) await announce(deviceKey(id), dev);

      const on = current(d), { clips, favorite, rev } = d.lib;
      const rank = (c) => (c.id === on ? 0 : c.id === favorite ? 1 : 2);
      const list = [...clips].sort((a, z) => rank(a) - rank(z)).map(({ id, size, crc }) => ({ id, size, crc }));
      const { serial, name } = devices.find((t) => t.id === id) ?? {};
      return json({
        serial, name,
        clip: list.find((c) => c.id === on) ?? null,   // for keychains that have not been updated yet
        play: on, favorite, rev, clips: list, order: clips.map((c) => c.id), poll: now() - opened(open) < PAGE_OPEN ? 1 : 15, hi: open?.hi,
      });
    },

    // The keychain asks for four digits to show on its screen. Typing them into the page connects a phone.
    'POST /api/code': async (req) => {
      const { id, error } = await auth(req, { own: true });
      if (error) return error;
      const code = await revise(CODES, { live: [] }, (v) => {
        v.live = v.live.filter((c) => c.until > now() && c.id !== id);
        let code; do code = String(randomInt(10000)).padStart(4, '0'); while (v.live.some((c) => c.code === code));
        v.live.push({ id, code, until: now() + CODE_LASTS, left: GUESSES });
        return code;
      });
      return json({ code, secs: CODE_SHOWN });
    },

    // Anyone can ask this, so while no keychain shows a code it never gets as far as the storage. A code works once.
    'POST /api/pair': async (req) => {
      const code = String((await req.json().catch(() => null))?.code ?? '');
      if (!/^[0-9]{4}$/.test(code)) return fail(400, 'The code has 4 digits.');
      const heard = await cache.get(CODES);
      if (heard && !heard.live?.some((c) => c.until > now())) return fail(404, NO_CODE);
      const { id, left } = await revise(CODES, { live: [] }, (v) => {
        v.live = v.live.filter((c) => c.until > now());
        const hit = v.live.find((c) => c.code === code);
        if (hit) v.live = v.live.filter((c) => c !== hit);
        else { v.live.forEach((c) => c.left--); v.live = v.live.filter((c) => c.left > 0); }
        return { id: hit?.id, left: Math.max(0, ...v.live.map((c) => c.left)) };
      });
      if (!id) return left ? fail(403, `That is not the code on your keychain. ${left} ${left === 1 ? 'try' : 'tries'} left.`) : fail(404, NO_CODE);
      const key = randomBytes(16).toString('hex');
      await revise(phonesKey(id), { phones: [] }, (v) => { v.phones = [{ key: sha(key), added: now() }, ...v.phones].slice(0, MAX_PHONES); });
      await cache.set(pageKey(id), { at: now(), hi: now() }, 120);
      return json({ key: `${id}.${key}` });
    },

    // After a reset the keychain picks a new secret key, and every phone has to connect again.
    'POST /api/key': async (req) => {
      const { id, d, error } = await auth(req, { own: true });
      if (error) return error;
      const { key } = await req.json().catch(() => ({}));
      if (!/^[a-f0-9]{32}$/.test(key ?? '')) return fail(400, 'That is not a key.');
      await revise(phonesKey(id), { phones: [] }, (v) => { v.phones = []; });
      await write(deviceKey(id), { ...d.dev, key: sha(key), playing: null, have: [], pick: null, seen: now(), stored: now() });
      return json({});
    },

    // Every device that belongs with this one, and whether it is live.
    'GET /api/devices': async (req) => {
      const { id, error } = await auth(req, { home: true });
      if (error) return error;
      const mine = devices.find((t) => t.id === id);
      if (!mine) return json({ mine: null, devices: [] });
      return json({ mine: mine.serial, devices: await Promise.all(devices.map(async ({ serial, name, kind, id }) => {
        const [dev, lib] = id ? await Promise.all([read(deviceKey(id)), read(libraryKey(id))]) : [];
        return { serial, name, kind, ready: !!dev, seen: dev?.seen ?? 0, playing: lib?.clips?.find((c) => c.id === dev?.playing)?.name ?? null };
      })) });
    },

    'GET /api/state': async (req) => {
      const { id, d, error } = await auth(req);
      if (error) return error;
      const open = await cache.get(pageKey(id));
      if (now() - opened(open) > PAGE_OPEN / 3) await here(id, open);   // tells the keychain to look more often
      return json(view(d));
    },

    // The clip arrives in full first. That can take a phone many seconds, and nobody else should wait for it.
    'POST /api/upload': async (req, url) => {
      const { error } = await auth(req);
      if (error) return error;
      if (Number(req.headers.get('content-length')) > MAX_CLIP) return fail(413, 'This clip is too big for the keychain.');
      const buf = Buffer.from(await req.arrayBuffer());
      let info;
      try { info = readClip(buf); } catch (e) { return fail(400, e.message); }
      return change(add(buf, info, {}))(req, url);
    },

    // Two quick taps can reach two servers in the wrong order, so the page says when each one was.
    'POST /api/select': change(({ lib, url, clip }) => {
      if (!lib.clips.some((c) => c.id === clip)) return fail(404, GONE);
      const at = Number(url.searchParams.get('at')) || 0, later = (lib.chosen ?? 0) - at;
      if (at && later > 0 && later < 5000) return;
      lib.chosen = at;
      play(lib, clip);
    }),

    // One favorite at a time. Asking for the same one again clears it.
    'POST /api/favorite': change(({ lib, clip }) => {
      if (!lib.clips.some((c) => c.id === clip)) return fail(404, GONE);
      lib.favorite = lib.favorite === clip ? null : clip;
    }),

    'DELETE /api/clip': change(({ id, d, lib, clip, after }) => {
      if (!lib.clips.some((c) => c.id === clip)) return fail(404, GONE);
      const playing = current(d) === clip;
      lib.clips = lib.clips.filter((c) => c.id !== clip);
      if (lib.favorite === clip) lib.favorite = null;
      if (playing) play(lib, null);   // the keychain keeps playing its own copy
      else if (lib.current === clip) lib.current = null;
      recent.delete(clipKey(id, clip));
      after(async () => {   // unless it was sent again meanwhile
        const [file, heard] = await Promise.all([stored(libraryKey(id)), cache.get(libraryKey(id))]);
        if (!latest(libraryKey(id), file?.value, heard).clips.some((c) => c.id === clip)) await store.del(clipKey(id, clip));
      });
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
