import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/lib/keychain/app.js';
import { crc32, readClip } from '../src/lib/keychain/clip.js';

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
  const store = memory(), app = createApp(store, { now: () => 1000 });
  const call = (method, path, { body, key = KEY, headers = {} } = {}) =>
    app(new Request('http://x' + path, { method, body, headers: { ...(key && { authorization: `Bearer ${key}` }), ...headers } }));
  const sync = (extra = {}) => call('POST', '/api/sync', { body: JSON.stringify({ w: 240, h: 240, round: true, ...extra }) });
  return { store, call, sync };
}

test('crc32 matches the standard check value', () => assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926));

test('a new keychain registers, gets an upload, and is told to play it', async () => {
  const { call, sync } = setup();
  assert.deepEqual(await (await sync()).json(), { clip: null });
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
  for (const [m, p] of [['GET', '/api/state'], ['POST', '/api/upload'], ['POST', '/api/sync'], ['GET', '/api/clip?id=x'], ['DELETE', '/api/clip?id=x'], ['POST', '/api/select?id=x']]) {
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
  const { store, call, sync } = setup(); await sync();
  const realGet = store.get; let release; const gate = new Promise((r) => (release = r));
  store.get = async (k) => { const v = await realGet(k); if (k.endsWith('library.json')) await gate; return v; };
  const slow = sync({ playing: 'something-new' });
  store.get = realGet;
  const { current } = await (await call('POST', '/api/upload', { body: clip() })).json();
  release(); await slow;
  const s = await (await call('GET', '/api/state')).json();
  assert.equal(s.current, current); assert.equal(s.clips.length, 1); assert.equal(s.playing, 'something-new'.slice(0, 16));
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
