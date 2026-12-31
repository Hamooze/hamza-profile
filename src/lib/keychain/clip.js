// The clip format shared by the website, the server and the ESP32.
//   0  "KCL1"
//   4  u16 width, u16 height, u16 frame count, u16 zero
//  12  u32 total file size
//  16  per frame: u32 JPEG length, u16 milliseconds to show it, u16 zero
//  ..  the JPEGs, back to back. All numbers are little endian.
export const MAX_CLIP = 3 * 1024 * 1024;   // two of these fit on the keychain at once, and a request can carry 4.5 MB
export const MAX_FRAMES = 1200;

export function readClip(buf) {
  if (buf.length < 24 || buf.toString('latin1', 0, 4) !== 'KCL1') throw new Error('This is not a clip file.');
  if (buf.length > MAX_CLIP) throw new Error('This clip is too big for the keychain.');
  const w = buf.readUInt16LE(4), h = buf.readUInt16LE(6), frames = buf.readUInt16LE(8);
  if (!w || !h || w > 480 || h > 480) throw new Error('This clip has an unsupported size.');
  if (!frames || frames > MAX_FRAMES) throw new Error('This clip has an unsupported number of frames.');
  if (buf.readUInt32LE(12) !== buf.length) throw new Error('The upload was cut short. Try again.');
  let at = 16 + frames * 8, ms = 0;
  for (let i = 0; i < frames; i++) {
    const len = buf.readUInt32LE(16 + i * 8);
    if (len < 4 || at + len > buf.length) throw new Error('This clip is damaged.');
    if (buf[at] !== 0xff || buf[at + 1] !== 0xd8) throw new Error('This clip is damaged.');
    ms += buf.readUInt16LE(20 + i * 8);
    at += len;
  }
  if (at !== buf.length) throw new Error('This clip is damaged.');
  return { w, h, frames, ms };
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n >>> 0;
});
export function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
