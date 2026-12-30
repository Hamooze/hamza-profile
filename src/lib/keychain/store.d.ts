export type Store = {
  get(key: string): Promise<{ body: Buffer; tag: string } | null>;
  put(key: string, body: Buffer, tag?: string | null): Promise<boolean>;
  del(key: string): Promise<void>;
};

export type Cache = {
  get(key: string): Promise<any>;
  set(key: string, value: unknown, ttl?: number): Promise<void>;
};

export function memoryCache(): Cache;
export function runtimeCache(): Cache;
export function diskStore(root: string): Store;
export function blobStore(token?: string): Store;
