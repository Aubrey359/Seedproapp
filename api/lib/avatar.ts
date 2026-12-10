// Photos uploaded by users (profile pictures, listing photos): checked on the way in, served as
// real image bytes at /api/avatar/<id>.
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

// The bytes must really be the image type they claim to be.
export function decodeImageDataUrl(s: string, maxBytes = 300_000): { type: string; bytes: Buffer } | null {
  const m = DATA_URL.exec(s);
  if (!m) return null;
  const bytes = Buffer.from(m[2], "base64");
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isWebp = bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  const ok = (m[1] === "jpeg" && isJpeg) || (m[1] === "png" && isPng) || (m[1] === "webp" && isWebp);
  return ok && bytes.length <= maxBytes ? { type: `image/${m[1]}`, bytes } : null;
}

export function isSafeImageDataUrl(s: string, maxBytes = 300_000): boolean {
  return decodeImageDataUrl(s, maxBytes) !== null;
}
