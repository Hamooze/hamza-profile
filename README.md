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

- Page: `public/esp32` (plain HTML, CSS, and JavaScript; files are converted on the phone). Ready-made animations are drawn by code in `ready.js`, words in `text.js`, and drawings in `draw.js`. The Controls page (`controls.html`, at `/esp32/controls`) says what the switches do and has Quit, which makes the phone forget the keychain.
- Connecting: the keychain asks the website for four digits and shows them for a minute. Typing them into the page gives that phone a key of its own (up to 12 phones). A code works once and dies after 5 wrong guesses, because anyone can open the page.
- Backend: `src/app/esp32/api/[route]/route.ts` and `src/lib/keychain`. A picked file can be up to 10 MB; the phone turns it into a clip of at most 3 MB, which is the most the keychain can take while it still plays the last one.
- Storage: a private Vercel Blob store in Mumbai (`bom1`), where the backend also runs (`vercel.json`). Check-ins are answered from Vercel's Runtime Cache, so they rarely count towards Blob's monthly limits. Local runs use a temporary folder.
- `KEYCHAIN_IDS`: the ids of the devices allowed to use it, separated by commas. Others are refused. They go in the same
  order as `data/keychains.json`, which gives each one its serial number and name. Leave a gap (`id1,,id3`) for one that
  is not built yet.

To add a device: load the firmware on it, read its id from the `[info]` line over USB, put it on the list in
`data/keychains.json` and in `KEYCHAIN_IDS`, and deploy. A phone connected to any device on the list can see and change
all of them.
- `KEYCHAIN_BLOB_TOKEN`: the key to that store. Without it, `BLOB_READ_WRITE_TOKEN` is used.
- Tests: `npm test`.

### The keychain

- Firmware: `firmware`, a PlatformIO project for the Seeed XIAO ESP32-S3 with a 240x240 ST7789 screen. Build and load it with `pio run -e keychain -t upload` from that folder. The `selftest` build tests downloads, storage, and dropouts on the board. It leaves saved phones alone but may overwrite saved clips, which download again later. Load the `keychain` build again afterwards.
- Screen wiring: SCL to D8, SDA to D10, DC to D3, CS to D1, RST to D0, VCC to 3V3, GND to GND.
- Switch wiring: switch 1 from D4 to GND, switch 2 from D5 to GND. The board's own BOOT button does the same as switch 2.
- Light wiring, optional: the screen's BL pin to D9. Without it the screen goes black when off, but its light stays on and uses the battery.

| Switch | What it does |
| --- | --- |
| Switch 1, tap | Previous clip |
| Switch 2, tap | Next clip |
| Switch 1 or 2, double tap | Jump to the favorite, and back |
| Switch 1, hold 2 seconds | Power off (deep sleep). Press it to turn on |
| Switch 2, hold 2 seconds | Show the 4 digits that connect a phone to the page |
| Switch 2, hold again while the code shows | Add a phone's hotspot |
| Hold both 2 seconds, then let go | Restart and sync |

Over USB (115200 baud), `info` shows how it is doing, including the longest time either half was stuck. `pins` shows which free pins are joined to GND right now, for checking a switch's wiring. `reset everything` erases its clips, saved phones, and settings, but not the screen wiring. Phones have to connect again with a new code after the next time it reaches the website. Clips on the website are not erased.

## Current Links

- GitHub: https://github.com/Hamooze
- WhatsApp: https://wa.me/971529787138
- LinkedIn: https://www.linkedin.com/in/hamza-tahayneh-654710248
- Instagram: https://www.instagram.com/hamza.tahayneh
- Barmous: https://barmous.ae
- Nemu: https://nemu.ae
