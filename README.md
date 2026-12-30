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

- Page: `public/esp32` (plain HTML, CSS, and JavaScript; files are converted on the phone). Ready-made animations are drawn by code in `ready.js`, words in `text.js`, and drawings in `draw.js`. Quit makes the phone forget the keychain. "Scan QR code" (`scan.js`) reads the keychain's code with the phone's camera, which `next.config.ts` allows on this page only; the reader in `qr/` is the npm package `qr`, unchanged.
- Backend: `src/app/esp32/api/[route]/route.ts` and `src/lib/keychain`. A clip can be up to 2 MB.
- Storage: a private Vercel Blob store in Mumbai (`bom1`), where the backend also runs (`vercel.json`). Check-ins are answered from Vercel's Runtime Cache, so they rarely count towards Blob's monthly limits. Local runs use a temporary folder.
- `KEYCHAIN_IDS`: the keychains allowed to use it, separated by commas. Others are refused.
- `KEYCHAIN_BLOB_TOKEN`: the key to that store. Without it, `BLOB_READ_WRITE_TOKEN` is used.
- Tests: `npm test`.

### The keychain

- Firmware: `firmware`, a PlatformIO project for the Seeed XIAO ESP32-S3 with a 240x240 ST7789 screen. Build and load it with `pio run -e keychain -t upload` from that folder. The `selftest` build tests downloads, storage, and dropouts on the board. It leaves saved phones alone but may overwrite saved clips, which download again later. Load the `keychain` build again afterwards.
- Screen wiring: SCL to D8, SDA to D10, DC to D3, CS to D1, RST to D0, VCC to 3V3, GND to GND.
- Switch wiring: switch 1 from D4 to GND, switch 2 from D5 to GND. The board's own BOOT button does the same as switch 2.
- Light wiring, optional: the screen's BL pin to D9. Without it the screen goes black in sleep and power off, but its light stays on and uses the battery.

| Switch | What it does |
| --- | --- |
| Switch 1, press | Sleep. Press again to wake up |
| Switch 1, hold 2 seconds | Power off. Press again to turn on |
| Switch 2, press | Reconnect and check for new clips |
| Switch 2, press twice | Switch between the favorite and the last clip, even with no Wi-Fi |
| Switch 2, hold 2 seconds | Show the code that opens the page |
| Switch 2, hold again while the code shows | Add a phone's hotspot |
| Hold both 2 seconds, then let go | Restart and sync |

Over USB (115200 baud), `info` shows how it is doing, including the longest time either half was stuck. `pins` shows which free pins are joined to GND right now, for checking a switch's wiring. `reset everything` erases its clips, saved phones, and settings, but not the screen wiring. The page code changes the next time it reaches the website, so phones have to scan it again. Clips on the website are not erased.

## Current Links

- GitHub: https://github.com/Hamooze
- WhatsApp: https://wa.me/971529787138
- LinkedIn: https://www.linkedin.com/in/hamza-tahayneh-654710248
- Instagram: https://www.instagram.com/hamza.tahayneh
- Barmous: https://barmous.ae
- Nemu: https://nemu.ae
