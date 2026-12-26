import { CMError } from "./binary";
import { decodeText as coreDecode, canEncodeText, encodeTextBytes } from "../text";

// The text of the game files is Windows-1252, one byte per character: the table lives once, in ../text.ts (cm0102-core).
// This file only gives the database code its Buffer form and its messages.

/** true when the game can display this code point */
export function canEncodeCp(cp: number): boolean { return canEncodeText(String.fromCodePoint(cp)); }

export function decodeText(buf: Buffer, off: number, n: number): string {
  return coreDecode(buf, off, Math.min(n, buf.length - off));
}

/** Encodes to exactly n bytes, zero padded. The text must be shorter than n. */
export function encodeText(s: string, n: number): Buffer {
  const out = Buffer.alloc(n);
  const chars = Array.from(s);
  if (chars.length >= n) throw new CMError(`text too long (max ${n - 1} characters): "${s}"`);
  let k = 0;
  for (const ch of chars) {
    if (!canEncodeText(ch)) throw new CMError(`text "${s}" contains characters the game cannot display ("${ch}")`);
    out[k++] = ch === "\0" ? 0 : encodeTextBytes(ch)[0];
  }
  return out;
}
