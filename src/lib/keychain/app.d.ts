import type { Store } from "./store";

export function createApp(
  store: Store,
  options?: { now?: () => number; allow?: (id: string) => boolean }
): (request: Request) => Promise<Response>;
