// Looks for a QR code through the phone's camera. Nothing is recorded or sent anywhere: each picture is read here and dropped.
const SIDE = 640;                          // plenty for a code that fills a third of the picture, and quick to read

export const canScan = () => !!navigator.mediaDevices?.getUserMedia;

// Shows the camera in the video element and calls found(text) for each code it reads, until found returns true or the
// returned stop() is called. Rejects with plain words if the camera cannot be used.
export async function scan(video, found, { signal } = {}) {
  let stream, timer, over = false;
  const stop = () => { over = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
  signal?.addEventListener('abort', stop);
  try {
    const reader = import('./qr/decode.js');
    reader.catch(() => {});
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } } });
    if (over) { stop(); return stop; }     // closed while the phone was still asking for permission
    const { decodeQR } = await reader;
    stream.getVideoTracks()[0].addEventListener('ended', () => { if (!over) { stop(); video.dispatchEvent(new Event('lost')); } });
    video.srcObject = stream; await video.play();
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
    const look = () => {
      if (over) return;
      const w = video.videoWidth, h = video.videoHeight, k = Math.min(1, SIDE / Math.min(w, h)), side = Math.round(Math.min(w, h) * k);
      if (side) {                          // the middle square, which is what the page shows
        canvas.width = canvas.height = side;
        ctx.drawImage(video, (w - side / k) / 2, (h - side / k) / 2, side / k, side / k, 0, 0, side, side);
        let text = null; try { text = decodeQR(ctx.getImageData(0, 0, side, side)); } catch {}   // no code in this one
        if (text && found(text)) return stop();
      }
      timer = setTimeout(look, 90);
    };
    look();
  } catch (e) {
    const was = over; stop(); if (was) return stop;
    throw new Error(e.name === 'NotAllowedError' ? 'This page may not use the camera. Allow it in your browser’s settings, or scan with your camera app instead.'
      : e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? 'No camera found here. Open this page on your phone.'
      : e.name === 'NotReadableError' ? 'Another app is using the camera. Close it, then try again.'
      : 'The camera did not start. Scan with your camera app instead.');
  }
  return stop;
}
