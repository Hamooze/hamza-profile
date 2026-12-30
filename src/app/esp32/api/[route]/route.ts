import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "@/lib/keychain/app";
import { blobStore, diskStore, memoryCache, runtimeCache } from "@/lib/keychain/store";

// The keychain screen's backend. The page itself is in public/esp32.
// KEYCHAIN_IDS lists the keychains allowed to use it, separated by commas.
// KEYCHAIN_BLOB_TOKEN is for the clip store in Mumbai, next to where this runs (see vercel.json).
const onVercel = Boolean(process.env.VERCEL);
const allowed = (process.env.KEYCHAIN_IDS ?? "").split(",").map((id) => id.trim());

const app = createApp(onVercel ? blobStore(process.env.KEYCHAIN_BLOB_TOKEN) : diskStore(join(tmpdir(), "keychain-dev")), {
  allow: (id) => !onVercel || allowed.includes(id),
  cache: onVercel ? runtimeCache() : memoryCache()
});

export const dynamic = "force-dynamic";
export const GET = (request: Request) => app(request);
export const POST = (request: Request) => app(request);
export const DELETE = (request: Request) => app(request);
