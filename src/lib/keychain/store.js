// Two places to keep clips: a folder (any server) or Vercel Blob (when its token is set).
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function diskStore(root) {
  const at = (key) => join(root, key);
  return {
    async get(key) {
      try { return await readFile(at(key)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    },
    async put(key, body) {
      await mkdir(dirname(at(key)), { recursive: true });
      const tmp = `${at(key)}.${randomUUID()}.tmp`;
      await writeFile(tmp, body);
      await rename(tmp, at(key));
    },
    async del(key) { await rm(at(key), { force: true }); },
  };
}

// Without a token of its own it uses the project's BLOB_READ_WRITE_TOKEN.
export function blobStore(token) {
  const sdk = import('@vercel/blob');
  return {
    async get(key) {
      const r = await (await sdk).get(key, { access: 'private', useCache: false, token });
      return r?.stream ? Buffer.from(await new Response(r.stream).arrayBuffer()) : null;
    },
    async put(key, body) {
      await (await sdk).put(key, body, {
        access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/octet-stream', token,
      });
    },
    async del(key) { await (await sdk).del(key, { token }); },
  };
}

// A quick, forgetful place for small answers. This one lives in memory; on Vercel, runtimeCache is shared by
// every copy of the server in the region.
export function memoryCache() {
  const m = new Map();
  return {
    async get(key) { const v = m.get(key); return v === undefined ? null : structuredClone(v); },
    async set(key, v) { m.set(key, structuredClone(v)); },
  };
}

export function runtimeCache() {
  const sdk = import('@vercel/functions');
  const cache = async () => (await sdk).getCache({ namespace: 'keychain' });
  // A broken cache must only ever make things slower.
  return {
    async get(key) { try { return (await (await cache()).get(key)) ?? null; } catch (e) { console.error(e); return null; } },
    async set(key, v, ttl = 86400) { try { await (await cache()).set(key, v, { ttl }); } catch (e) { console.error(e); } },
  };
}
