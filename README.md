# Hamza Profile

A dark personal profile site for `tahayneh.com`, built with Next.js for Vercel.
It includes a public profile page, cosmic Anime.js motion, personal links, and
Vercel hosting configuration.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Production Setup On Vercel

1. Import this repository into Vercel.
2. Set these environment variables:
   - `NEXT_PUBLIC_SITE_URL` after the domain is ready, for example `https://tahayneh.com`
3. Deploy. `vercel.json` uses the available Washington, D.C. region (`iad1`).

## Keychain Screen (`/esp32`)

A page for putting ready-made animations, words, drawings, GIFs, photos, and short videos on an ESP32 keychain screen. The keychain keeps every clip that fits, so it works with no Wi-Fi.

- Page: `public/esp32` (plain HTML, CSS, and JavaScript; files are converted on the phone). Ready-made animations are drawn by code in `ready.js`, words in `text.js`, and drawings in `draw.js`. Quit makes the phone forget the keychain.
- Backend: `src/app/esp32/api/[route]/route.ts` and `src/lib/keychain`. A clip can be up to 2 MB.
- Storage: a private Vercel Blob store in Mumbai (`bom1`), where the backend also runs (`vercel.json`). Check-ins are answered from Vercel's Runtime Cache, so they rarely count towards Blob's monthly limits. Local runs use a temporary folder.
- `KEYCHAIN_IDS`: the keychains allowed to use it, separated by commas. Others are refused.
- `KEYCHAIN_BLOB_TOKEN`: the key to that store. Without it, `BLOB_READ_WRITE_TOKEN` is used.
- Tests: `npm test`.

### The keychain

- Firmware: `firmware`, a PlatformIO project for the Seeed XIAO ESP32-S3 with a 240x240 ST7789 screen. Build and load it with `pio run -e keychain -t upload` from that folder. The `selftest` build tests downloads, storage, and dropouts on the board. It leaves saved phones alone but may overwrite saved clips, which download again later. Load the `keychain` build again afterwards.
- Screen wiring: SCL to D8, SDA to D10, DC to D3, CS to D1, RST to D0, VCC to 3V3, GND to GND.
- Button wiring: one leg to D4, the other to GND. The board's own BOOT button does the same.

| Button | What it does |
| --- | --- |
| Press once | Reconnect and check for new clips |
| Press twice | Switch between the favorite and the last clip, even with no Wi-Fi |
| Press 3 times | Show the code that opens the page |
| Press 3 times again | Add a phone's hotspot |
| Hold, then let go | Restart and sync |

## Current Links

- GitHub: https://github.com/Hamooze
- WhatsApp: https://wa.me/971529787138
- LinkedIn: https://www.linkedin.com/in/hamza-tahayneh-654710248
- Instagram: https://www.instagram.com/hamza.tahayneh
- Barmous: https://barmous.ae
- Nemu: https://nemu.ae
