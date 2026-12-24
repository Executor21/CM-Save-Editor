/*
 * The container of a saved game (.sav), cm0102.exe 3.9.68 read 0x9326e0, write 0x932b00 (schema.json "save"):
 * a header of 268,012 bytes (version s32, unknown s32, part count s32, then up to 1000 entries of 268 bytes:
 * offset u32, size u32 after decompression, name text[260]), then the parts. Versions 1 and 3 store the parts as
 * they are, 2 and 4 compress each part (rle.ts).
 *
 * The container keeps the header and the raw bytes of every part it does not change, so a save written back
 * without changes is the same file, byte for byte, and a changed save differs only in the changed parts and offsets.
 *
 * Merged parts (Bosman Edition): a part whose name ends in ".parts" holds temporary files ("BEPARTS1", u32 count,
 * then name length u32, name, size u32, bytes). They are listed as read-only virtual parts.
 */
import { CMError } from "./errors";
import { rleDecode, rleEncode } from "./rle";
import { decodeText, encodeTextBytes } from "./text";

export const HEADER_SIZE = 268012;
export const ENTRIES_OFFSET = 12;
export const ENTRY_SIZE = 268;
export const MAX_PARTS = 1000;
export const NAME_SIZE = 260;
const MERGED_MARK = [0x42, 0x45, 0x50, 0x41, 0x52, 0x54, 0x53, 0x31]; // BEPARTS1

export interface SavePart {
  /** index in the header (-1 for a file inside a merged part) */
  index: number;
  name: string;
  /** size after decompression */
  size: number;
  /** offset in the file read (-1 for an added part) */
  offset: number;
  /** the stored bytes up to the next part (kept as they are for an unchanged part) */
  raw: Uint8Array;
  /** the decoded bytes, once read */
  data: Uint8Array | null;
  changed: boolean;
  /** the merged part that holds this file, for a virtual part */
  mergedIn: string | null;
}

export class SaveContainer {
  version: number;
  readonly unknown: number;
  private header: Uint8Array;
  private list: SavePart[] = [];
  private originalCompressed: boolean;

  constructor(file: Uint8Array) {
    if (file.length < HEADER_SIZE) throw new CMError("this file is too small to be a CM 01/02 saved game", "sav_bad");
    const d = new DataView(file.buffer, file.byteOffset, file.byteLength);
    this.version = d.getInt32(0, true);
    this.unknown = d.getInt32(4, true);
    const count = d.getInt32(8, true);
    if (![1, 2, 3, 4].includes(this.version) || count < 0 || count > MAX_PARTS)
      throw new CMError(`this is not a CM 01/02 saved game (version ${this.version}, ${count} parts)`, "sav_bad");
    this.originalCompressed = this.compressed;
    this.header = file.slice(0, HEADER_SIZE);
    for (let k = 0; k < count; k++) {
      const e = ENTRIES_OFFSET + k * ENTRY_SIZE;
      const offset = d.getUint32(e, true), size = d.getUint32(e + 4, true);
      const name = decodeText(file, e + 8, NAME_SIZE);
      if (offset < HEADER_SIZE || offset > file.length) throw new CMError(`part ${name}: its offset ${offset} lies outside the file`, "sav_bad");
      this.list.push({ index: k, name, size, offset, raw: new Uint8Array(0), data: null, changed: false, mergedIn: null });
    }
    const order = [...this.list].sort((a, b) => a.offset - b.offset);
    order.forEach((p, i) => { p.raw = file.subarray(p.offset, i + 1 < order.length ? order[i + 1].offset : file.length); });
    for (const p of this.list) {
      if (!this.compressed && p.raw.length < p.size) throw new CMError(`part ${p.name} is cut short`, "sav_bad");
    }
    for (const p of [...this.list]) if (p.name.toLowerCase().endsWith(".parts")) this.addVirtual(p);
  }

  get compressed(): boolean { return this.version === 2 || this.version === 4; }

  /** Store every part compressed (true) or as it is (false). Version 1 <-> 2, 3 <-> 4. */
  setCompressed(on: boolean): void {
    if (on === this.compressed) return;
    for (const p of this.realParts()) this.read(p.name);
    this.version = on ? (this.version === 1 ? 2 : 4) : (this.version === 2 ? 1 : 3);
  }

  /** The parts in the header's order, then the files of merged parts */
  get parts(): readonly SavePart[] { return this.list; }
  realParts(): SavePart[] { return this.list.filter((p) => p.mergedIn === null); }

  find(name: string): SavePart | null {
    const n = name.toLowerCase();
    return this.list.find((p) => p.name.toLowerCase() === n) ?? null;
  }
  has(name: string): boolean { return this.find(name) !== null; }
  private need(name: string): SavePart {
    const p = this.find(name);
    if (!p) throw new CMError(`the save has no part "${name}"`, "sav_part");
    return p;
  }

  /** The decoded bytes of a part (the same array each time: changing it and calling markChanged edits the part) */
  read(name: string): Uint8Array {
    const p = this.need(name);
    if (!p.data) {
      if (this.originalCompressed) {
        p.data = rleDecode(p.raw, p.size).data;   // raw keeps any bytes after the code, for an unchanged part
      } else p.data = p.raw.slice(0, p.size);
    }
    return p.data;
  }

  markChanged(name: string): void {
    const p = this.need(name);
    if (p.mergedIn) throw new CMError(`${p.name} is a file inside ${p.mergedIn}; this library does not change those`, "sav_merged");
    if (!p.data) this.read(name);
    p.changed = true;
  }

  /** Replaces the bytes of a part (its size may change; the size of a table part must stay a whole number of rows) */
  write(name: string, data: Uint8Array): void {
    const p = this.need(name);
    if (p.mergedIn) throw new CMError(`${p.name} is a file inside ${p.mergedIn}; this library does not change those`, "sav_merged");
    p.data = data;
    p.size = data.length;
    p.changed = true;
  }

  /** Adds a part after the others */
  add(name: string, data: Uint8Array): SavePart {
    if (this.has(name)) throw new CMError(`the save already has a part "${name}"`, "sav_part");
    const real = this.realParts();
    if (real.length >= MAX_PARTS) throw new CMError("the save holds the most parts it can (1000)", "sav_full");
    if (encodeTextBytes(name).length >= NAME_SIZE) throw new CMError("a part name has at most 259 bytes", "sav_part");
    const p: SavePart = { index: real.length, name, size: data.length, offset: -1, raw: new Uint8Array(0), data, changed: true, mergedIn: null };
    this.list.splice(real.length, 0, p);
    return p;
  }

  /** The bytes of the saved game */
  toBytes(): Uint8Array {
    const real = this.realParts();
    const header = this.header.slice();
    const hd = new DataView(header.buffer);
    hd.setInt32(0, this.version, true);
    hd.setInt32(8, real.length, true);
    const recode = this.compressed !== this.originalCompressed;
    const blobs: Uint8Array[] = [];
    let at = HEADER_SIZE;
    const order = real.filter((p) => p.offset >= 0).sort((a, b) => a.offset - b.offset).concat(real.filter((p) => p.offset < 0));
    for (const p of order) {
      let raw: Uint8Array;
      if (p.changed || recode) {
        const data = p.data ?? this.read(p.name);
        raw = this.compressed ? rleEncode(data) : data;
      } else raw = p.raw;
      const e = ENTRIES_OFFSET + p.index * ENTRY_SIZE;
      if (p.offset < 0) {
        header.fill(0, e, e + ENTRY_SIZE);
        header.set(encodeTextBytes(p.name), e + 8);
      }
      hd.setUint32(e, at, true);
      hd.setUint32(e + 4, p.size, true);
      blobs.push(raw);
      at += raw.length;
    }
    const out = new Uint8Array(at);
    out.set(header, 0);
    let o = HEADER_SIZE;
    for (const b of blobs) { out.set(b, o); o += b.length; }
    return out;
  }

  private addVirtual(m: SavePart): void {
    const data = this.read(m.name);
    if (!MERGED_MARK.every((c, i) => data[i] === c)) return;
    const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const count = d.getUint32(8, true);
    let at = 12;
    for (let k = 0; k < count; k++) {
      if (at + 4 > data.length) throw new CMError(`${m.name} is cut short`, "sav_bad");
      const n = d.getUint32(at, true);
      const name = decodeText(data, at + 4, n);
      const size = d.getUint32(at + 4 + n, true);
      at += 8 + n;
      if (at + size > data.length) throw new CMError(`${m.name} is cut short`, "sav_bad");
      const bytes = data.slice(at, at + size);
      this.list.push({ index: -1, name, size, offset: -1, raw: bytes, data: bytes, changed: false, mergedIn: m.name });
      at += size;
    }
  }
}
