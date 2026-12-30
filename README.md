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

A page for putting GIFs, photos, and short videos on an ESP32 keychain screen.

- Page: `public/esp32` (plain HTML, CSS, and JavaScript; files are converted on the phone).
- Backend: `src/app/esp32/api/[route]/route.ts` and `src/lib/keychain`.
- Storage: a private Vercel Blob store connected to this project. Local runs use a temporary folder.
- `KEYCHAIN_IDS`: the keychains allowed to use it, separated by commas. Others are refused.
- Tests: `npm test`.
- Firmware: `firmware`, a PlatformIO project for the Seeed XIAO ESP32-S3 with a 240x240 ST7789 screen. Build and load it with `pio run -e keychain -t upload` from that folder. The `selftest` build erases saved phones and clips.
- Wiring: SCL to D8, SDA to D10, DC to D3, CS to D1, RST to D0, VCC to 3V3, GND to GND.

## Current Links

- GitHub: https://github.com/Hamooze
- WhatsApp: https://wa.me/971529787138
- LinkedIn: https://www.linkedin.com/in/hamza-tahayneh-654710248
- Instagram: https://www.instagram.com/hamza.tahayneh
- Barmous: https://barmous.ae
- Nemu: https://nemu.ae
