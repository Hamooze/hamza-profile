import type { Cache, Store } from "./store";

export function createApp(
  store: Store,
  options?: { now?: () => number; allow?: (id: string) => boolean; cache?: Cache }
): (request: Request) => Promise<Response>;
