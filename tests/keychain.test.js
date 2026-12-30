import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/lib/keychain/app.js';
import { crc32, readClip } from '../src/lib/keychain/clip.js';
import { memoryCache } from '../src/lib/keychain/store.js';

function memory() { const m = new Map(); return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, Buffer.from(v)), del: async (k) => void m.delete(k) }; }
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
  const call = (method, path, { body, key = KEY, headers = {} } = {}) =>
    app(new Request('http://x' + path, { method, body, headers: { ...(key && { authorization: `Bearer ${key}` }), ...headers } }));
  const sync = (extra = {}) => call('POST', '/api/sync', { body: JSON.stringify({ w: 240, h: 240, round: true, ...extra }) });
  const upload = async (fill) => (await (await call('POST', '/api/upload', { body: clip(240, 240, 3, fill) })).json()).current;
  return { store, cache, clock, call, sync, upload };
}

test('crc32 matches the standard check value', () => assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926));

test('a new keychain registers, gets an upload, and is told to play it', async () => {
  const { call, sync } = setup();
  assert.deepEqual(await (await sync()).json(), { clip: null, play: null, favorite: null, rev: 0, clips: [], poll: 15 });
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
  assert.equal((await call('POST', '/api/upload', { body: Buffer.alloc(2 * 1024 * 1024 + 1) })).status, 400);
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
  await call('GET', '/api/state'); assert.equal((await (await sync()).json()).poll, 2);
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
    let left = 1; store.put = async (k, v) => { if (k.endsWith(broken) && left-- > 0) throw new Error('storage down'); return put(k, v); };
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
