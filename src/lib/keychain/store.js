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

export function blobStore() {
  const sdk = import('@vercel/blob');
  return {
    async get(key) {
      const r = await (await sdk).get(key, { access: 'private', useCache: false });
      return r?.stream ? Buffer.from(await new Response(r.stream).arrayBuffer()) : null;
    },
    async put(key, body) {
      await (await sdk).put(key, body, {
        access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/octet-stream',
      });
    },
    async del(key) { await (await sdk).del(key); },
  };
}
