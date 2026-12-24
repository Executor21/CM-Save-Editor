/*
 * Run length code of compressed saves (cm0102.exe 3.9.68: decoder 0x932c30, encoder 0x932e10; schema.json
 * save.compression): a byte below 0x81 is itself; a byte b of 0x81 or more is followed by one byte that comes b - 0x80
 * times. Each part is coded on its own.
 */
import { CMError } from "./errors";

/** Decodes `size` bytes from `raw`. Returns the bytes and the count of raw bytes used. */
export function rleDecode(raw: Uint8Array, size: number): { data: Uint8Array; used: number } {
  const out = new Uint8Array(size);
  let i = 0, n = 0;
  const len = raw.length;
  while (n < size) {
    if (i >= len) throw new CMError(`a compressed part ends early (${n} of ${size} bytes)`, "rle_short");
    const b = raw[i++];
    if (b < 0x81) out[n++] = b;
    else {
      if (i >= len) throw new CMError("a compressed part ends inside a run", "rle_short");
      const c = b - 0x80, v = raw[i++];
      if (n + c > size) throw new CMError("a run passes the end of its part", "rle_bad");
      out.fill(v, n, n + c);
      n += c;
    }
  }
  return { data: out, used: i };
}

/** The same bytes as the game's encoder: runs of up to 0x7f; a single byte below 0x81 stays as it is. */
export function rleEncode(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length * 2 + 16);
  let o = 0, i = 0;
  const n = data.length;
  while (i < n) {
    const b = data[i];
    let j = i + 1;
    while (j < n && data[j] === b && j - i < 0x7f) j++;
    const count = j - i;
    if (count < 2 && b < 0x81) out[o++] = b;
    else { out[o++] = count + 0x80; out[o++] = b; }
    i = j;
  }
  return out.slice(0, o);
}
