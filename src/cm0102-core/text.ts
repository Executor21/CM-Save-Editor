/*
 * Text of the game files. A text field is a run of bytes that ends at the first 0 byte (schema.json "text").
 *
 * The text is Windows-1252, one byte a letter (schema.json "text_encoding"; every name of 53 databases checked:
 * 0x8A Š, 0x9A š, 0x8E Ž, 0x9E ž, 0x92 ’). Every byte decodes to one character and that character encodes back to
 * the same byte, so decode -> encode never changes a file. 0.1.0 read 17 bytes as Czech letters by default (the map of
 * CM Database Tool up to 3.0.13: 0xBC Č, 0xB3 Ř, 0xA0 č, 0x8A ʥ ...); no database uses them that way, so it is gone.
 */
import { CMError } from "./errors";

export type TextEncoding = "windows-1252";

// Windows-1252 0x80-0x9f; the five bytes it leaves undefined (0x81, 0x8d, 0x8f, 0x90, 0x9d) map to themselves.
const W1252_HIGH = [
  0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178,
];

function tables(map: Array<[number, number]>): { dec: string[]; enc: Map<number, number> } {
  const dec: string[] = [];
  for (let b = 0; b < 256; b++) dec.push(String.fromCharCode(b));
  for (const [b, cp] of map) dec[b] = String.fromCodePoint(cp);
  const enc = new Map<number, number>();
  dec.forEach((ch, b) => enc.set(ch.codePointAt(0)!, b));
  return { dec, enc };
}
const TABLES: Record<TextEncoding, { dec: string[]; enc: Map<number, number> }> = {
  "windows-1252": tables(W1252_HIGH.map((cp, i) => [0x80 + i, cp] as [number, number])),
};

/** The text at `offset`, at most `size` bytes, up to the first 0 byte. */
export function decodeText(bytes: Uint8Array, offset = 0, size = bytes.length - offset, encoding: TextEncoding = "windows-1252"): string {
  const dec = TABLES[encoding].dec;
  let s = "";
  const end = Math.min(offset + size, bytes.length);
  for (let i = offset; i < end; i++) {
    const b = bytes[i];
    if (b === 0) break;
    s += dec[b];
  }
  return s;
}

/** true when every character of `s` has a byte in the encoding */
export function canEncodeText(s: string, encoding: TextEncoding = "windows-1252"): boolean {
  const enc = TABLES[encoding].enc;
  for (const ch of s) if (!enc.has(ch.codePointAt(0)!)) return false;
  return true;
}

/** The bytes of `s`, without an end byte. Throws on a character the encoding has no byte for, and on a 0 character. */
export function encodeTextBytes(s: string, encoding: TextEncoding = "windows-1252"): Uint8Array {
  const enc = TABLES[encoding].enc;
  const out: number[] = [];
  for (const ch of s) {
    const b = enc.get(ch.codePointAt(0)!);
    if (b === undefined) throw new CMError(`"${s}" holds a character the game cannot show ("${ch}")`, "text_char");
    if (b === 0) throw new CMError(`"${s}" holds a 0 character`, "text_char");
    out.push(b);
  }
  return Uint8Array.from(out);
}

/**
 * Writes `s` into a text field of `size` bytes: the text, then 0 bytes to the end of the field.
 * The game reads a text that fills the whole field too (saves hold such competition names), so `fill: true` allows
 * a text of exactly `size` bytes; by default the text must leave room for its end byte.
 */
export function writeText(bytes: Uint8Array, offset: number, size: number, s: string, opts: { encoding?: TextEncoding; fill?: boolean } = {}): void {
  const b = encodeTextBytes(s, opts.encoding);
  const max = opts.fill ? size : size - 1;
  if (b.length > max) throw new CMError(`"${s}" is too long: at most ${max} characters`, "text_long");
  bytes.fill(0, offset, offset + size);
  bytes.set(b, offset);
}
