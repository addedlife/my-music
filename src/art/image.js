// Image helpers for cover art: content hash + square JPEG resizing (OffscreenCanvas, DOM canvas fallback).

export async function sha256Hex(bytes) {
  try {
    if (globalThis.crypto && crypto.subtle) {
      const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      let s = ''; for (let i = 0; i < 10; i++) s += d[i].toString(16).padStart(2, '0');
      return s; // 80 bits: plenty for a few hundred covers
    }
  } catch {}
  // Fallback (insecure context): two FNV-1a passes
  let h1 = 2166136261, h2 = 5381;
  for (let i = 0; i < bytes.length; i++) { h1 = Math.imul(h1 ^ bytes[i], 16777619); h2 = Math.imul(h2 ^ bytes[i], 33) >>> 0; }
  return (h1 >>> 0).toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0') + bytes.length.toString(16);
}

async function decode(blob) {
  if (typeof createImageBitmap === 'function') { try { return await createImageBitmap(blob); } catch {} }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image(); img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}

// Centre-crops to a square and scales to px x px, returns a JPEG Blob.
export async function squareJpeg(blob, px, quality = 0.86) {
  const src = await decode(blob);
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
  const s = Math.min(w, h); const sx = (w - s) / 2, sy = (h - s) / 2;
  let canvas;
  if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(px, px);
  else { canvas = document.createElement('canvas'); canvas.width = px; canvas.height = px; }
  const g = canvas.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, px, px);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, sx, sy, s, s, 0, 0, px, px);
  if (src.close) src.close();
  if (canvas.convertToBlob) return canvas.convertToBlob({ type: 'image/jpeg', quality });
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', quality));
}

export function blobToDataUrl(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
}
