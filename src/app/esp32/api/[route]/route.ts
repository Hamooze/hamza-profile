import { tmpdir } from "node:os";
import { join } from "node:path";
import list from "../../../../../data/keychains.json";
import { createApp } from "@/lib/keychain/app";
import { blobStore, diskStore, memoryCache, runtimeCache } from "@/lib/keychain/store";

// The keychain screen's backend. The page itself is in public/esp32.
// KEYCHAIN_IDS lists the ids of the devices allowed to use it, separated by commas and in the order of
// data/keychains.json, which has their serial numbers and names. Leave a gap for one that is not built yet.
// KEYCHAIN_BLOB_TOKEN is for the clip store in Mumbai, next to where this runs (see vercel.json).
// KEYCHAIN_DATA_DIR is for running on your own server: a folder that outlives updates, used instead of Blob.
const onVercel = Boolean(process.env.VERCEL);
const dataDir = process.env.KEYCHAIN_DATA_DIR;
const onlyListed = onVercel || Boolean(dataDir);
const allowed = (process.env.KEYCHAIN_IDS ?? "").split(",").map((id) => id.trim());

const app = createApp(onVercel ? blobStore(process.env.KEYCHAIN_BLOB_TOKEN) : diskStore(dataDir || join(tmpdir(), "keychain-dev")), {
  allow: (id) => !onlyListed || allowed.includes(id),
  devices: list.map((device, i) => ({ ...device, id: allowed[i] || null })),
  cache: onVercel ? runtimeCache() : memoryCache()
});

export const dynamic = "force-dynamic";
export const GET = (request: Request) => app(request);
export const POST = (request: Request) => app(request);
export const DELETE = (request: Request) => app(request);
