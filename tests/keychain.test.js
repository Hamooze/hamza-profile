import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createApp } from '../src/lib/keychain/app.js';
import { crc32, readClip } from '../src/lib/keychain/clip.js';
import { diskStore, memoryCache } from '../src/lib/keychain/store.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function memory() { const m = new Map(); const tag = (k) => (m.has(k) ? createHash('sha256').update(m.get(k)).digest('hex') : null);
  return { m, get: async (k) => (m.has(k) ? { body: m.get(k), tag: tag(k) } : null), put: async (k, v, was) => { if (was !== undefined && was !== tag(k)) return false; m.set(k, Buffer.from(v)); return true; }, del: async (k) => void m.delete(k) }; }
function clip(w = 240, h = 240, frames = 3, fill = 1) {
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(500, fill), Buffer.from([0xff, 0xd9])]);
  const head = Buffer.alloc(16 + frames * 8);
  head.write('KCL1'); head.writeUInt16LE(w, 4); head.writeUInt16LE(h, 6); head.writeUInt16LE(frames, 8);
  for (let i = 0; i < frames; i++) { head.writeUInt32LE(jpg.length, 16 + i * 8); head.writeUInt16LE(100, 20 + i * 8); }
  head.writeUInt32LE(head.length + jpg.length * frames, 12);
  return Buffer.concat([head, ...Array(frames).fill(jpg)]);
}
const KEY = 'aabbccddeeff.' + '0123456789abcdef'.repeat(2), BAD = 'aabbccddeeff.' + 'f'.repeat(32);
function setup() {
  const clock = { t: 1e12 }, cache = memoryCache(), store = memory(), app = createApp(store, { now: () => clock.t, cache });
  const call = (method, path, { body, key = KEY, headers = {}, slow } = {}) =>
    app(new Request('http://x' + path, { method, body, ...(slow && { duplex: 'half' }), headers: { ...(key && { authorization: `Bearer ${key}` }), ...headers } }));
  const sync = (extra = {}) => call('POST', '/api/sync', { body: JSON.stringify({ w: 240, h: 240, round: true, ...extra }) });
  const upload = async (fill) => (await (await call('POST', '/api/upload', { body: clip(240, 240, 3, fill) })).json()).current;
  return { store, cache, clock, call, sync, upload };
}

test('crc32 matches the standard check value', () => assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926));

test('a new keychain registers, gets an upload, and is told to play it', async () => {
  const { call, sync } = setup();
  assert.deepEqual(await (await sync()).json(), { clip: null, play: null, favorite: null, rev: 0, clips: [], order: [], poll: 15 });
  const c = clip(), up = await (await call('POST', '/api/upload?name=Cat', { body: c })).json();
  assert.equal(up.clips[0].name, 'Cat');
  const told = (await (await sync({ playing: 'x' })).json()).clip;
  assert.deepEqual(told, { id: up.current, size: c.length, crc: crc32(c) });
  assert.deepEqual(Buffer.from(await (await call('GET', '/api/clip?id=' + told.id)).arrayBuffer()), c);
});

test('a cut-off download resumes and rebuilds the same file', async () => {
  const { call, sync } = setup(); await sync();
  const c = clip(), { current } = await (await call('POST', '/api/upload', { body: c })).json();
  const a = await call('GET', '/api/clip?id=' + current, { headers: { range: 'bytes=0-599' } });
  const b = await call('GET', '/api/clip?id=' + current, { headers: { range: 'bytes=600-' } });
  assert.equal(a.status, 206); assert.equal(b.headers.get('content-range'), `bytes 600-${c.length - 1}/${c.length}`);
  assert.deepEqual(Buffer.concat([Buffer.from(await a.arrayBuffer()), Buffer.from(await b.arrayBuffer())]), c);
  assert.equal((await call('GET', '/api/clip?id=' + current, { headers: { range: `bytes=${c.length}-` } })).status, 416);
});

test('the wrong key, no key, and an unknown keychain are refused', async () => {
  const { call, sync } = setup();
  assert.equal((await call('GET', '/api/state')).status, 404);
  await sync();
  for (const [m, p] of [['GET', '/api/state'], ['POST', '/api/upload'], ['POST', '/api/sync'], ['GET', '/api/clip?id=x'], ['DELETE', '/api/clip?id=x'], ['POST', '/api/select?id=x'], ['POST', '/api/favorite?id=x']]) {
    const body = m === 'POST' ? 'x' : undefined;
    assert.equal((await call(m, p, { key: BAD, body })).status, 403, p);
    assert.equal((await call(m, p, { key: null, body })).status, 401, p);
  }
  assert.ok(!JSON.stringify(await (await call('GET', '/api/state')).json()).includes('key'));
});

test('the same clip is stored once; deleting removes the file', async () => {
  const { store, call, sync } = setup(); await sync();
  const { current } = await (await call('POST', '/api/upload', { body: clip() })).json();
  await call('POST', '/api/upload', { body: clip() });
  assert.equal(store.m.size, 3);   // device, library, one clip
  const s = await (await call('DELETE', '/api/clip?id=' + current)).json();
  assert.equal(s.clips.length, 0); assert.equal(s.current, null); assert.equal(store.m.size, 2);
  assert.equal((await sync()).status, 200);
});

test('damaged, oversized and wrong-size clips are refused', async () => {
  const { call, sync } = setup(); await sync();
  const c = clip();
  assert.equal((await call('POST', '/api/upload', { body: c.subarray(0, 900) })).status, 400);
  assert.equal((await call('POST', '/api/upload', { body: 'hello there, not a clip at all' })).status, 400);
  assert.equal((await call('POST', '/api/upload', { body: clip(128, 128) })).status, 409);
  assert.equal((await call('POST', '/api/upload', { body: Buffer.alloc(3 * 1024 * 1024 + 1) })).status, 400);
  const lies = Buffer.from(c); lies.writeUInt32LE(0xffffffff, 16);
  assert.throws(() => readClip(lies));
});

test('switching back to an older clip works', async () => {
  const { call, sync } = setup(); await sync();
  const a = (await (await call('POST', '/api/upload', { body: clip(240, 240, 3, 1) })).json()).current;
  await call('POST', '/api/upload', { body: clip(240, 240, 3, 2) });
  await call('POST', '/api/select?id=' + a);
  assert.equal((await (await sync()).json()).clip.id, a);
});

test('a check-in during an upload does not undo the upload', async () => {
  const { store, cache, call, sync } = setup(); await sync();
  const realGet = store.get; let release; const gate = new Promise((r) => (release = r));
  store.get = async (k) => { const v = await realGet(k); if (k.endsWith('library.json')) await gate; return v; };
  const slow = sync({ playing: 'abcdef0123456789' });
  store.get = realGet;
  const { current } = await (await call('POST', '/api/upload', { body: clip() })).json();
  release(); await slow;
  const s = await (await call('GET', '/api/state')).json();
  assert.equal(s.current, current); assert.equal(s.clips.length, 1); assert.equal(s.playing, 'abcdef0123456789');
  assert.equal((await (await sync()).json()).play, current, 'and the keychain is told about the new clip, not a stale one');
});

test('idle check-ins do not write to storage', async () => {
  const { store, sync } = setup(); await sync();
  let writes = 0; const put = store.put; store.put = (...a) => { writes++; return put(...a); };
  await sync(); await sync();
  assert.equal(writes, 0);
});

test('a keychain that is not on the list is refused and stores nothing', async () => {
  const store = memory(), app = createApp(store, { allow: (id) => id === '112233445566' });
  const sync = (key) => app(new Request('http://x/esp32/api/sync', { method: 'POST', body: '{}', headers: { authorization: `Bearer ${key}` } }));
  assert.equal((await sync(KEY)).status, 403); assert.equal(store.m.size, 0);
  assert.equal((await sync('112233445566.' + 'a'.repeat(32))).status, 200);
});

test('one favorite at a time, sent right after the playing clip', async () => {
  const { call, sync, upload } = setup(); await sync();
  const a = await upload(1), b = await upload(2), c = await upload(3);
  const fav = async (id) => (await (await call('POST', '/api/favorite?id=' + id)).json()).favorite;
  assert.equal(await fav(b), b); assert.equal(await fav(a), a);
  const told = await (await sync()).json();
  assert.equal(told.favorite, a); assert.deepEqual(told.clips.map((x) => x.id), [c, a, b]);
  assert.equal(await fav(a), null); await fav(a);
  assert.equal((await (await call('DELETE', '/api/clip?id=' + a)).json()).favorite, null);
  assert.equal((await call('POST', '/api/favorite?id=' + a)).status, 404);
});

test('switching on the keychain while offline sticks until someone chooses on the website', async () => {
  const { call, sync, upload } = setup(); await sync();
  const a = await upload(1), b = await upload(2), { rev } = await (await sync()).json();
  assert.equal((await (await sync({ pick: a, rev })).json()).play, a);
  assert.equal((await (await call('GET', '/api/state')).json()).current, a);
  await call('POST', '/api/favorite?id=' + b);
  assert.equal((await (await sync({ pick: a, rev })).json()).play, a, 'choosing a favorite does not switch the clip');
  await call('POST', '/api/select?id=' + b);
  assert.equal((await (await sync({ pick: a, rev })).json()).play, b, 'an old choice from the keychain does not win');
  assert.equal((await (await sync({ pick: 'f'.repeat(16), rev: rev + 1 })).json()).play, b, 'nor does a clip that is gone');
});

test('a day of check-ins stays far inside the free storage limits', async () => {
  const { store, clock, sync, upload } = setup(); await sync(); const id = await upload(1);
  let reads = 0, writes = 0; const { get, put } = store;
  store.get = (k) => { reads++; return get(k); }; store.put = (...a) => { writes++; return put(...a); };
  for (let t = 0; t < 86400; t += 15) { clock.t += 15000; await sync({ playing: id, have: [id] }); }
  assert.equal(reads, 0); assert.ok(writes <= 5, `${writes} writes`);
});

test('it still works when the cache forgets everything', async () => {
  const { store, clock, call, sync, upload } = setup(); await sync(); const id = await upload(1);
  const fresh = createApp(store, { now: () => clock.t });
  const r = await fresh(new Request('http://x/api/state', { headers: { authorization: `Bearer ${KEY}` } }));
  assert.equal((await r.json()).current, id);
});

test('the keychain looks more often while the page is open', async () => {
  const { clock, call, sync } = setup(); await sync();
  assert.equal((await (await sync()).json()).poll, 15);
  await call('GET', '/api/state'); assert.equal((await (await sync()).json()).poll, 1);
  clock.t += 61000; assert.equal((await (await sync()).json()).poll, 15);
});

test('a keychain with no clips yet does not read storage on every check-in either', async () => {
  const { store, sync, upload } = setup(); await sync(); await sync();
  let reads = 0; const { get } = store; store.get = (k) => { reads++; return get(k); };
  for (let i = 0; i < 50; i++) await sync();
  assert.equal(reads, 0);
  const id = await upload(1); assert.equal((await (await sync()).json()).play, id);
});

test('the keychain hears about a clip, and can download it, before storage has finished', async () => {
  const { store, call, sync } = setup(); await sync();
  const put = store.put; let finish; const gate = new Promise((r) => (finish = r)); store.put = async (...a) => { await gate; return put(...a); };
  const c = clip(), sending = call('POST', '/api/upload', { body: c }); await new Promise((r) => setTimeout(r, 20));
  const { play } = await (await sync()).json(); assert.ok(play);
  assert.deepEqual(Buffer.from(await (await call('GET', '/api/clip?id=' + play)).arrayBuffer()), c);
  // a second change made meanwhile builds on the first
  const starring = call('POST', '/api/favorite?id=' + play); await new Promise((r) => setTimeout(r, 20)); finish();
  assert.equal((await sending).status, 200); assert.equal((await starring).status, 200);
  const lib = JSON.parse(store.m.get('devices/aabbccddeeff/library.json')); assert.equal(lib.current, play); assert.equal(lib.favorite, play); assert.equal(lib.clips.length, 1);
});

test('when saving fails, the keychain is sent back to what it had', async () => {
  const { store, cache, call, sync, upload } = setup(); await sync(); const first = await upload(1), put = store.put, err = console.error; console.error = () => {};
  for (const broken of ['.kcl', 'library.json']) {
    let left = 1; store.put = async (k, ...x) => { if (k.endsWith(broken) && left-- > 0) throw new Error('storage down'); return put(k, ...x); };
    assert.equal((await call('POST', '/api/upload', { body: clip(240, 240, 3, 9) })).status, 500);
    assert.equal((await (await sync()).json()).play, first);
    const kept = JSON.parse(store.m.get('devices/aabbccddeeff/library.json')); assert.equal(kept.current, first); assert.equal(kept.clips.length, 1);
    assert.deepEqual(await cache.get('devices/aabbccddeeff/library.json'), kept);
  }
  console.error = err; store.put = put; assert.notEqual(await upload(9), first);
});

test('a clip another server is still saving says try again, not gone', async () => {
  const { store, cache, clock, sync, upload } = setup(); await sync(); const id = await upload(1); store.m.delete(`devices/aabbccddeeff/clips/${id}.kcl`);
  const other = createApp(store, { now: () => clock.t, cache }), get = () => other(new Request('http://x/api/clip?id=' + id, { headers: { authorization: `Bearer ${KEY}` } }));
  assert.equal((await get()).status, 503); clock.t += 61000; assert.equal((await get()).status, 404);
});

test('a cache that sometimes answers with the previous value never takes the keychain back', async () => {
  const { call, sync, cache, upload } = setup(); await sync(); const a = await upload(1), b = await upload(2);
  const { get, set } = cache, old = new Map(); let n = 0;
  cache.set = async (k, v, ttl) => { old.set(k, await get(k)); return set(k, v, ttl); };
  cache.get = async (k) => (n++ % 2 && old.has(k) ? old.get(k) : get(k));
  for (let i = 0; i < 12; i++) {
    const want = i % 2 ? b : a; await call('POST', '/api/select?id=' + want);
    for (let k = 0; k < 3; k++) assert.equal((await (await sync({ playing: want, have: [a, b] })).json()).play, want);
    for (let k = 0; k < 3; k++) assert.equal((await (await call('GET', '/api/state')).json()).playing, want);
  }
});

test('two servers: one that slept through a change catches up, even when the cache has forgotten it', async () => {
  const { store, clock, sync, call, upload } = setup(); await sync(); const a = await upload(1), b = await upload(2);
  let forget = false; const shared = memoryCache(), cache = { get: async (k) => (forget ? null : shared.get(k)), set: (...x) => shared.set(...x) };
  const server = () => { const app = createApp(store, { now: () => clock.t, cache }); return (m, p, body) => app(new Request('http://x' + p, { method: m, body, headers: { authorization: `Bearer ${KEY}` } })).then((r) => r.json()); };
  const one = server(), two = server(); assert.equal((await one('GET', '/api/state')).current, b);
  await two('POST', '/api/select?id=' + a); forget = true;
  assert.equal((await one('GET', '/api/state')).current, a); assert.equal((await one('POST', '/api/favorite?id=' + b)).current, a);
});

// Storage that takes a moment to answer, like the real one.
function slowly(store, ms = 5) { const { get, put } = store, wait = () => new Promise((r) => setTimeout(r, ms)); store.get = async (k) => { const v = await get(k); await wait(); return v; }; store.put = async (...a) => { await wait(); return put(...a); }; }

test('changes made at the same moment are all kept', async () => {
  const { store, cache, call, sync, upload } = setup(); await sync(); const a = await upload(1); slowly(store);
  const { get } = cache; cache.get = async (k) => { const v = await get(k); if (k.endsWith('device.json')) await new Promise((r) => setTimeout(r, 15)); return v; };   // answers do not come back in the order they were asked for
  const [b, c] = await Promise.all([upload(2), upload(3), call('POST', '/api/favorite?id=' + a)]);
  const s = await (await call('GET', '/api/state')).json(), saved = JSON.parse(store.m.get('devices/aabbccddeeff/library.json'));
  assert.deepEqual(s.clips.map((x) => x.id).sort(), [a, b, c].sort()); assert.equal(s.favorite, a);
  assert.deepEqual(saved.clips, s.clips); assert.equal(saved.favorite, a);
});

test('of two quick choices the last one wins, even if a slow upload is still arriving', async () => {
  const { store, call, sync, upload } = setup(); await sync(); const a = await upload(1), b = await upload(2); slowly(store);
  await Promise.all([call('POST', '/api/select?id=' + b), call('POST', '/api/select?id=' + a)]);
  assert.equal((await (await sync()).json()).play, a);
  let finish; const c = clip(240, 240, 3, 7), body = new ReadableStream({ async start(out) { out.enqueue(c.subarray(0, 900)); await new Promise((r) => (finish = r)); out.enqueue(c.subarray(900)); out.close(); } });
  const sending = call('POST', '/api/upload', { body, slow: true }); await new Promise((r) => setTimeout(r, 30));
  await call('POST', '/api/favorite?id=' + b); await call('DELETE', '/api/clip?id=' + a); finish();
  const s = await (await sending).json();
  assert.equal(s.favorite, b, 'the star given during the upload is kept'); assert.ok(!s.clips.some((x) => x.id === a), 'and the deleted clip stays deleted'); assert.equal(s.clips.length, 2);
});

test('every answer to the page carries a number that only goes up', async () => {
  const { call, sync, upload } = setup(); await sync(); const a = await upload(1); let last = (await (await call('GET', '/api/state')).json()).v; assert.ok(last > 0);
  for (const p of ['favorite', 'select', 'favorite']) { const { v } = await (await call('POST', `/api/${p}?id=${a}`)).json(); assert.ok(v > last); last = v; }
});

test('after a reset the keychain takes a new key, and the old code stops working', async () => {
  const { call, sync, store } = setup(); await sync({ playing: 'a'.repeat(16) }); const next = '9'.repeat(32), NEW = 'aabbccddeeff.' + next;
  assert.equal((await call('POST', '/api/key', { key: BAD, body: JSON.stringify({ key: next }) })).status, 403);
  for (const body of ['', '{}', '{"key":"short"}', '{"key":5}']) assert.equal((await call('POST', '/api/key', { body })).status, 400);
  assert.equal((await call('GET', '/api/state')).status, 200, 'a refused change leaves the old one working');
  assert.equal((await call('POST', '/api/key', { body: JSON.stringify({ key: next }) })).status, 200);
  assert.equal((await sync()).status, 403); assert.equal((await call('GET', '/api/state')).status, 403);
  const s = await call('GET', '/api/state', { key: NEW }); assert.equal(s.status, 200); assert.equal((await s.json()).playing, null);
  assert.equal((await call('POST', '/api/sync', { key: NEW, body: '{}' })).status, 200);
  assert.ok(!store.m.get('devices/aabbccddeeff/device.json').toString().includes(next), 'only its fingerprint is stored');
});

// Vercel runs several copies of the server at busy times. They share the storage and the cache, but not their memory.
function several(count, store, cache, clock) {
  const apps = Array.from({ length: count }, () => createApp(store, { now: () => clock.t, cache })); let n = 0;
  return (method, path, body) => apps[n++ % count](new Request('http://x' + path, { method, body, headers: { authorization: `Bearer ${KEY}` } }));
}
test('changes that reach different servers at the same moment are all kept', async () => {
  for (let round = 0; round < 6; round++) {
    const { store, cache, clock, sync, upload } = setup(); await sync(); const a = await upload(1), old = await upload(2);
    const { get, put } = store, wait = () => new Promise((r) => setTimeout(r, Math.random() * 12)); store.get = async (k) => { await wait(); const v = await get(k); await wait(); return v; }; store.put = async (...x) => { await wait(); const v = await put(...x); await wait(); return v; };
    const call = several(3, store, cache, clock);
    const answers = await Promise.all([call('POST', '/api/upload?name=x', clip(240, 240, 3, 10)), call('POST', '/api/upload?name=y', clip(240, 240, 3, 11)), call('POST', '/api/favorite?id=' + a), call('DELETE', '/api/clip?id=' + old), call('POST', '/api/upload?name=z', clip(240, 240, 3, 12))]);
    assert.deepEqual(answers.map((r) => r.status), [200, 200, 200, 200, 200]);
    const saved = JSON.parse(store.m.get('devices/aabbccddeeff/library.json')); assert.deepEqual(saved.clips.map((c) => c.name).sort(), ['Untitled', 'x', 'y', 'z'], `round ${round}`); assert.equal(saved.favorite, a);
    for (const c of saved.clips) assert.ok(store.m.has(`devices/aabbccddeeff/clips/${c.id}.kcl`), 'every clip in the list has its file');
    for (let i = 0; i < 3; i++) { const s = await (await call('GET', '/api/state')).json(); assert.equal(s.clips.length, 4); assert.equal(s.favorite, a); assert.equal(s.current, saved.current, 'every server says the same'); }
  }
});
test('of two quick taps that reach different servers, the later one wins', async () => {
  for (let round = 0; round < 12; round++) {
    const { store, cache, clock, sync, upload } = setup(); await sync(); const a = await upload(1), b = await upload(2);
    const { put } = store; store.put = async (...x) => { await new Promise((r) => setTimeout(r, Math.random() * 10)); return put(...x); };
    const call = several(2, store, cache, clock); await Promise.all([call('POST', `/api/select?id=${b}&at=1000`), call('POST', `/api/select?id=${a}&at=1200`)]);
    assert.equal((await (await sync()).json()).play, a, `round ${round}`); assert.equal((await (await call('POST', `/api/select?id=${b}&at=1300`)).json()).current, b, 'and the next tap still counts');
  }
});
test('a save whose answer got lost is not done twice', async () => {
  const { store, call, sync, upload } = setup(); await sync(); const a = await upload(1), { put } = store; let lose = 1;
  store.put = async (...x) => { const ok = await put(...x); return lose-- > 0 ? false : ok; };   // stored, but it looks as if someone else was quicker
  const s = await (await call('POST', '/api/favorite?id=' + a)).json(); assert.equal(s.favorite, a, 'the star is not taken off again');
});
test('a change that turns out to be impossible leaves nothing behind', async () => {
  const { store, cache, clock, sync, upload } = setup(); await sync(); const a = await upload(1), b = await upload(2), call = several(2, store, cache, clock), { put } = store; let first = true;
  store.put = async (...x) => { if (first && x[0].endsWith('library.json')) { first = false; assert.equal((await call('DELETE', '/api/clip?id=' + a)).status, 200); } return put(...x); };
  assert.equal((await call('POST', '/api/select?id=' + a)).status, 404, 'deleted by the other server just before');
  for (let i = 0; i < 2; i++) { const s = await (await call('GET', '/api/state')).json(); assert.equal(s.current, b); assert.deepEqual(s.clips.map((c) => c.id), [b]); }
});
test('the folder store only replaces what it was told to expect', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'keychain-test-')), s = diskStore(dir), b = (t) => Buffer.from(t);
  try {
    assert.equal(await s.get('x/y'), null); assert.equal(await s.put('x/y', b('1'), 'nope'), false); assert.equal(await s.put('x/y', b('1'), null), true); assert.equal(await s.put('x/y', b('2'), null), false);
    const { tag } = await s.get('x/y'); assert.equal(await s.put('x/y', b('2'), tag), true); assert.equal(await s.put('x/y', b('3'), tag), false); assert.equal((await s.get('x/y')).body.toString(), '2'); assert.equal(await s.put('x/y', b('4')), true);
  } finally { await rm(dir, { recursive: true }); }
});

// ---- four digits instead of a long code
const digits = (n) => ({ body: JSON.stringify({ code: n }), key: null });
const other = (code, k = 1) => String((Number(code) + k) % 10000).padStart(4, '0');

test('typing the four digits connects a phone with a key of its own, once', async () => {
  const { store, call, sync } = setup(); await sync();
  const { code, secs } = await (await call('POST', '/api/code', { body: '{}' })).json();
  assert.match(code, /^[0-9]{4}$/); assert.equal(secs, 60);
  const { key } = await (await call('POST', '/api/pair', digits(code))).json();
  assert.match(key, /^aabbccddeeff\.[a-f0-9]{32}$/); assert.notEqual(key, KEY);
  assert.equal((await call('GET', '/api/state', { key })).status, 200);
  assert.equal((await call('POST', '/api/upload', { key, body: clip() })).status, 200);
  assert.equal((await call('POST', '/api/pair', digits(code))).status, 404, 'a code works once');
  assert.equal((await call('GET', '/api/state')).status, 200, 'phones that scanned the old code stay connected');
  assert.ok(![...store.m.values()].some((v) => v.includes(key.slice(13))), 'the phone key itself is never stored');
});

test('a phone cannot act as the keychain', async () => {
  const { call, sync } = setup(); await sync();
  const { code } = await (await call('POST', '/api/code', { body: '{}' })).json(), { key } = await (await call('POST', '/api/pair', digits(code))).json();
  for (const p of ['/api/sync', '/api/code', '/api/key']) assert.equal((await call('POST', p, { key, body: JSON.stringify({ key: 'e'.repeat(32) }) })).status, 403, p);
  assert.equal((await call('POST', '/api/code', { key: BAD, body: '{}' })).status, 403);
  assert.equal((await call('POST', '/api/code', { key: null, body: '{}' })).status, 401);
});

test('five wrong guesses end a code, even when they all arrive at once on different servers', async () => {
  for (const together of [false, true]) {
    const clock = { t: 1e12 }, store = memory(), cache = memoryCache(), servers = Array.from({ length: 6 }, () => createApp(store, { now: () => clock.t, cache }));
    const ask = (n, path, body, key) => servers[n % 6](new Request('http://x' + path, { method: 'POST', body: JSON.stringify(body), headers: key ? { authorization: `Bearer ${key}` } : {} }));
    await ask(0, '/api/sync', { w: 240, h: 240 }, KEY);
    const { code } = await (await ask(0, '/api/code', {}, KEY)).json(), wrong = (i) => ask(i, '/api/pair', { code: other(code, i + 1) });
    let said;
    if (together) said = await Promise.all(Array.from({ length: 40 }, (_, i) => wrong(i)));
    else { said = []; for (let i = 0; i < 7; i++) said.push(await wrong(i)); }
    assert.equal(said.filter((r) => r.status === 403).length, 4, 'four times "tries left"');
    assert.equal(said.filter((r) => r.status === 200).length, 0);
    assert.equal((await ask(3, '/api/pair', { code })).status, 404, 'the right one comes too late');
    const again = await (await ask(1, '/api/code', {}, KEY)).json();
    assert.equal((await ask(2, '/api/pair', { code: again.code })).status, 200, 'a new code works');
  }
});

test('a code runs out, a new one replaces it, and nonsense is refused', async () => {
  const { call, sync, clock } = setup(); await sync();
  const get = async () => (await (await call('POST', '/api/code', { body: '{}' })).json()).code;
  const first = await get(); clock.t += 76000;
  assert.equal((await call('POST', '/api/pair', digits(first))).status, 404);
  const second = await get(); let third = await get(); while (third === second) third = await get();
  assert.equal((await call('POST', '/api/pair', digits(second))).status, 403);
  for (const bad of ['', '123', '12345', 'abcd', null, {}, '１２３４']) assert.equal((await call('POST', '/api/pair', digits(bad))).status, 400);
  assert.equal((await call('POST', '/api/pair', { key: null, body: 'null' })).status, 400);
  assert.equal((await call('POST', '/api/pair', digits(third))).status, 200);
});

test('guessing while no code is showing never reaches the storage', async () => {
  const { store, call, sync, clock } = setup(); await sync();
  const { code } = await (await call('POST', '/api/code', { body: '{}' })).json(); await call('POST', '/api/pair', digits(code)); clock.t += 1e6;
  let used = 0; const { get, put } = store; store.get = (k) => { used++; return get(k); }; store.put = (...a) => { used++; return put(...a); };
  for (let i = 0; i < 50; i++) assert.equal((await call('POST', '/api/pair', digits(other(code, i)))).status, 404);
  assert.equal(used, 0);
});

test('two keychains showing a code at once each get their own phone', async () => {
  const { call } = setup(), K2 = '001122334455.' + 'c'.repeat(32), body = JSON.stringify({ w: 240, h: 240 });
  for (const key of [KEY, K2]) await call('POST', '/api/sync', { key, body });
  const [a, b] = await Promise.all([KEY, K2].map(async (key) => (await (await call('POST', '/api/code', { key, body: '{}' })).json()).code));
  assert.notEqual(a, b);
  assert.ok((await (await call('POST', '/api/pair', digits(b))).json()).key.startsWith('001122334455.'));
  assert.ok((await (await call('POST', '/api/pair', digits(a))).json()).key.startsWith('aabbccddeeff.'));
});

test('the keychain hears that a phone connected, and a reset disconnects every phone', async () => {
  const { call, sync } = setup(); assert.equal((await (await sync()).json()).hi, undefined);
  const { code } = await (await call('POST', '/api/code', { body: '{}' })).json(), { key } = await (await call('POST', '/api/pair', digits(code))).json();
  const { hi, poll } = await (await sync()).json(); assert.ok(hi); assert.equal(poll, 1);
  await call('GET', '/api/state', { key }); await call('POST', '/api/upload', { key, body: clip() });
  assert.equal((await (await sync()).json()).hi, hi, 'and only once');
  const fresh = 'aabbccddeeff.' + 'd'.repeat(32);
  assert.equal((await call('POST', '/api/key', { body: JSON.stringify({ key: 'd'.repeat(32) }) })).status, 200);
  assert.equal((await call('GET', '/api/state', { key })).status, 403);
  assert.equal((await call('GET', '/api/state', { key: fresh })).status, 200);
});

test('a phone that just connected is let in by a server whose cache has not heard of it', async () => {
  const { store, call, sync } = setup(); await sync();
  const late = createApp(store, { cache: { ...memoryCache(), get: async (k) => (k.endsWith('phones.json') ? { phones: [], v: 0 } : null) } });
  const { code } = await (await call('POST', '/api/code', { body: '{}' })).json(), { key } = await (await call('POST', '/api/pair', digits(code))).json();
  assert.equal((await late(new Request('http://x/api/state', { headers: { authorization: `Bearer ${key}` } }))).status, 200);
});

// ---- the switches
test('previous and next follow the order on the page, whatever is playing', async () => {
  const { call, sync, upload } = setup(); await sync();
  const a = await upload(1), b = await upload(2), c = await upload(3); await call('POST', '/api/select?id=' + a); await call('POST', '/api/favorite?id=' + b);
  const said = await (await sync()).json();
  assert.deepEqual(said.order, [c, b, a]); assert.deepEqual((await (await call('GET', '/api/state')).json()).clips.map((x) => x.id), said.order);
  assert.deepEqual(said.clips.map((x) => x.id), [a, b, c], 'the playing one is still fetched first');
});

test('tapping through the clips all day does not write to storage', async () => {
  const { store, clock, call, sync, upload } = setup(); await sync(); const ids = [await upload(1), await upload(2), await upload(3)], { rev } = await (await sync()).json();
  let writes = 0; const { put } = store; store.put = (...a) => { writes++; return put(...a); };
  for (let i = 0; i < 500; i++) { clock.t += 3000; const id = ids[i % 3]; assert.equal((await (await sync({ pick: id, rev, playing: id })).json()).play, id); }
  assert.equal(writes, 0); assert.equal((await (await call('GET', '/api/state')).json()).current, ids[499 % 3]);
});

// ---- several devices that belong together
function family() {
  const clock = { t: 1e12 }, store = memory(), ids = ['aaaaaaaaaa01', 'aaaaaaaaaa02', null], keys = ids.map((id, i) => `${id}.${String(i + 1).repeat(32)}`);
  const devices = [['001', 'H Key chain', 'keychain'], ['002', 'M Key chain', 'keychain'], ['003', 'M Head clip', 'headclip']].map(([serial, name, kind], i) => ({ serial, name, kind, id: ids[i] }));
  const app = createApp(store, { now: () => clock.t, devices });
  const call = async (key, method, path, body) => { const r = await app(new Request('http://x' + path, { method, body, headers: key ? { authorization: `Bearer ${key}` } : {} })); return { status: r.status, ...(await r.json()) }; };
  const sync = (i, extra = {}) => call(keys[i], 'POST', '/api/sync', JSON.stringify({ w: 240, h: 240, ...extra }));
  const phone = async (i) => (await call(null, 'POST', '/api/pair', JSON.stringify({ code: (await call(keys[i], 'POST', '/api/code', '{}')).code }))).key;
  return { clock, keys, call, sync, phone };
}

test('each device hears its own serial number and name', async () => {
  const { sync } = family();
  const h = await sync(0), m = await sync(1);
  assert.deepEqual([h.serial, h.name, m.serial, m.name], ['001', 'H Key chain', '002', 'M Key chain']);
});

test('the list says which devices are live, offline or not set up', async () => {
  const { clock, call, sync, phone } = family(); await sync(0); await sync(1);
  const p = await phone(0), clipId = (await call(p, 'POST', '/api/upload?on=002&name=Cat', clip())).current;
  clock.t += 300000; await sync(1, { playing: clipId });
  const { mine, devices } = await call(p, 'GET', '/api/devices');
  assert.equal(mine, '001');
  assert.deepEqual(devices.map((d) => [d.serial, d.name, d.ready, clock.t - d.seen < 100000, d.playing]), [
    ['001', 'H Key chain', true, false, null], ['002', 'M Key chain', true, true, 'Cat'], ['003', 'M Head clip', false, false, null]]);
  assert.equal((await call(p, 'GET', '/api/devices?on=002')).mine, '001', 'it stays the one this phone connected to');
  assert.ok(!JSON.stringify(devices).includes('aaaaaaaaaa'), 'ids stay on the server');
});

test('a phone of one device can do everything on another, and only there', async () => {
  const { call, sync, phone } = family(); await sync(0); await sync(1);
  const p = await phone(0), a = (await call(p, 'POST', '/api/upload?on=002&name=A', clip(240, 240, 3, 1))).current, b = (await call(p, 'POST', '/api/upload?on=002&name=B', clip(240, 240, 3, 2))).current;
  assert.equal((await call(p, 'POST', `/api/select?on=002&id=${a}`)).current, a);
  assert.equal((await call(p, 'POST', `/api/favorite?on=002&id=${b}`)).favorite, b);
  assert.deepEqual((await call(p, 'DELETE', `/api/clip?on=002&id=${b}`)).clips.map((c) => c.name), ['A']);
  assert.equal((await sync(1)).play, a, 'the other one is told to play it');
  assert.deepEqual((await sync(0)).clips, [], 'its own one is left alone');
  assert.deepEqual((await call(p, 'GET', '/api/state')).clips, []);
});

test('devices off the list, not built or not online yet are refused', async () => {
  const { call, sync, phone } = family(); await sync(0); const p = await phone(0);
  const said = async (on) => { const r = await call(p, 'GET', `/api/state?on=${on}`); return [r.status, r.error]; };
  assert.deepEqual(await said('009'), [404, 'That device is not on the list.']);
  assert.deepEqual(await said('003'), [404, 'M Head clip is not set up yet.']);
  assert.deepEqual(await said('002'), [404, 'M Key chain has not been online yet.']);
  assert.equal((await call('aaaaaaaaaa01.' + 'f'.repeat(32), 'GET', '/api/state?on=001')).status, 403, 'a wrong key opens nothing');
  assert.equal((await call('bbbbbbbbbbbb.' + 'f'.repeat(32), 'GET', '/api/devices')).status, 404);
});

test('a keychain that is not on the list cannot reach the ones that are', async () => {
  const { call, sync } = family(); await sync(0);
  const stranger = 'bbbbbbbbbbbb.' + '7'.repeat(32); await call(stranger, 'POST', '/api/sync', '{}');
  assert.equal((await call(stranger, 'GET', '/api/state?on=001')).status, 404);
  assert.deepEqual((await call(stranger, 'GET', '/api/devices')).devices, []);
});

test('only the device itself can check in or ask for a code, whatever ?on says', async () => {
  const { call, sync, phone } = family(); await sync(0); await sync(1); const p = await phone(0);
  for (const path of ['/api/sync?on=002', '/api/code?on=002', '/api/key?on=002']) assert.equal((await call(p, 'POST', path, '{}')).status, 403, path);
});
