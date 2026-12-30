import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "@/lib/keychain/app";
import { blobStore, diskStore } from "@/lib/keychain/store";

// The keychain screen's backend. The page itself is in public/esp32.
// KEYCHAIN_IDS lists the keychains allowed to use it, separated by commas.
const onVercel = Boolean(process.env.VERCEL);
const allowed = (process.env.KEYCHAIN_IDS ?? "").split(",").map((id) => id.trim());

const app = createApp(onVercel ? blobStore() : diskStore(join(tmpdir(), "keychain-dev")), {
  allow: (id) => !onVercel || allowed.includes(id)
});

export const dynamic = "force-dynamic";
export const GET = (request: Request) => app(request);
export const POST = (request: Request) => app(request);
export const DELETE = (request: Request) => app(request);
