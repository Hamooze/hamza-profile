// Two places to keep clips: a folder (any server) or Vercel Blob (when its token is set).
//   get(key)             { body, tag }, or null. The tag is different after every change.
//   put(key, body)       stores it, whatever was there
//   put(key, body, tag)  only if it still has that tag (null: only if there is nothing yet). False if it does not.
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export function diskStore(root) {
  const at = (key) => join(root, key);
  return {
    async get(key) {
      try { const body = await readFile(at(key)); return { body, tag: createHash('sha256').update(body).digest('hex') }; } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    },
    async put(key, body, tag) {
      if (tag !== undefined && ((await this.get(key))?.tag ?? null) !== tag) return false;   // enough for the one server that uses a folder
      await mkdir(dirname(at(key)), { recursive: true });
      const tmp = `${at(key)}.${randomUUID()}.tmp`;
      await writeFile(tmp, body);
      await rename(tmp, at(key));
      return true;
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
      return r?.stream ? { body: Buffer.from(await new Response(r.stream).arrayBuffer()), tag: r.blob.etag.replace(/^W\//, '') } : null;
    },
    async put(key, body, tag) {
      const { put, BlobPreconditionFailedError } = await sdk;
      try {
        await put(key, body, {
          access: 'private', allowOverwrite: tag !== null, ...(tag && { ifMatch: tag }), addRandomSuffix: false, contentType: 'application/octet-stream', token,
        });
        return true;
      } catch (e) {
        if (tag === undefined) throw e;
        if (e instanceof BlobPreconditionFailedError || ((await this.get(key))?.tag ?? null) !== tag) return false;
        throw e;
      }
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
