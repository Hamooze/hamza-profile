export type Store = {
  get(key: string): Promise<Buffer | null>;
  put(key: string, body: Buffer): Promise<void>;
  del(key: string): Promise<void>;
};

export function diskStore(root: string): Store;
export function blobStore(): Store;
