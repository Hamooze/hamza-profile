import type { Cache, Store } from "./store";

export type Device = { serial: string; name: string; kind: string; id: string | null };

export function createApp(
  store: Store,
  options?: { now?: () => number; allow?: (id: string) => boolean; devices?: Device[]; cache?: Cache }
): (request: Request) => Promise<Response>;
