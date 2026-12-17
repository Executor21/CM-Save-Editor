/*
 * A table: the rows of one record layout spread over one or more parts (save parts, or ranges of database files).
 * The rows of a table are the records of its parts in order, counted from 0 (schema.json "link").
 * Edits go straight into the bytes of the part, and the part is marked changed.
 */
import { CMError } from "./errors";
import { Field, RecordLayout } from "./schema";
import { decodeText, writeText, TextEncoding } from "./text";
import type { CmDate } from "./calc/dates";

export type Value = number | bigint | string | CmDate;

/** Where some rows of a table live: `bytes` holds `rows` records from `offset` on. */
export interface TablePart {
  name: string;
  bytes: Uint8Array;
  offset: number;
  rows: number;
  /** called after each change of these rows */
  onChange?: () => void;
}

export class Table {
  readonly length: number;
  private starts: number[] = [];
  encoding: TextEncoding = "windows-1252";

  constructor(readonly name: string, readonly layout: RecordLayout, readonly parts: TablePart[]) {
    let n = 0;
    for (const p of parts) {
      if (p.offset + p.rows * layout.size > p.bytes.length) throw new CMError(`${p.name}: ${p.rows} rows of ${layout.name} do not fit`, "table_size");
      this.starts.push(n);
      n += p.rows;
    }
    this.length = n;
  }

  field(name: string): Field {
    const f = this.layout.byName.get(name);
    if (!f) throw new CMError(`${this.layout.name} has no field "${name}"`, "field");
    return f;
  }
  hasField(name: string): boolean { return this.layout.byName.has(name); }

  /** The part, and the byte offset in it, of a row */
  locate(row: number): { part: TablePart; at: number } {
    if (!Number.isInteger(row) || row < 0 || row >= this.length) throw new CMError(`${this.name}: no row ${row} (rows 0 to ${this.length - 1})`, "row");
    let k = this.parts.length - 1;
    while (this.starts[k] > row) k--;
    const part = this.parts[k];
    return { part, at: part.offset + (row - this.starts[k]) * this.layout.size };
  }

  /** The bytes of a row (a view: writing it changes the table without marking it; use setBytes) */
  rowBytes(row: number): Uint8Array {
    const { part, at } = this.locate(row);
    return part.bytes.subarray(at, at + this.layout.size);
  }
  setRowBytes(row: number, bytes: Uint8Array): void {
    if (bytes.length !== this.layout.size) throw new CMError(`a ${this.layout.name} row is ${this.layout.size} bytes`, "row_size");
    const { part, at } = this.locate(row);
    part.bytes.set(bytes, at);
    part.onChange?.();
  }

  /** The value of a field. A field of count > 1 gives an array, unless `index` names one element. */
  get(row: number, name: string, index?: number): any {
    const f = this.field(name);
    const { part, at } = this.locate(row);
    if (f.count > 1 && index === undefined) {
      const out: Value[] = [];
      for (let i = 0; i < f.count; i++) out.push(readValue(part.bytes, at + f.offset + i * f.size, f, this.encoding));
      return out;
    }
    const i = index ?? 0;
    if (!(i >= 0 && i < f.count)) throw new CMError(`${this.layout.name}.${name} has no element ${i}`, "field");
    return readValue(part.bytes, at + f.offset + i * f.size, f, this.encoding);
  }

  /** Writes a field (one element with `index`, or all elements from an array). Checks the range of the type. */
  set(row: number, name: string, value: any, index?: number): void {
    const f = this.field(name);
    const { part, at } = this.locate(row);
    if (f.count > 1 && index === undefined) {
      if (!Array.isArray(value) || value.length !== f.count) throw new CMError(`${this.layout.name}.${name} takes ${f.count} values`, "value");
      value.forEach((v, i) => writeValue(part.bytes, at + f.offset + i * f.size, f, v, this.encoding));
    } else {
      const i = index ?? 0;
      if (!(i >= 0 && i < f.count)) throw new CMError(`${this.layout.name}.${name} has no element ${i}`, "field");
      writeValue(part.bytes, at + f.offset + i * f.size, f, value, this.encoding);
    }
    part.onChange?.();
  }

  /** The row as an object of all its fields */
  read(row: number): Record<string, any> {
    const o: Record<string, any> = {};
    for (const f of this.layout.fields) o[f.name] = this.get(row, f.name);
    return o;
  }

  /** A link field followed to a row of `target`: the row, or -1 for no record / a value past the target table
   *  (schema.json: an app reads such values as no record and leaves them as they are). */
  link(row: number, name: string, target: Table | number, index?: number): number {
    const v = this.get(row, name, index) as number;
    const n = typeof target === "number" ? target : target.length;
    return v >= 0 && v < n ? v : -1;
  }

  *rows(): IterableIterator<number> { for (let i = 0; i < this.length; i++) yield i; }
}

function dv(b: Uint8Array): DataView { return new DataView(b.buffer, b.byteOffset, b.byteLength); }

export function readValue(b: Uint8Array, o: number, f: Pick<Field, "type" | "size">, enc: TextEncoding = "windows-1252"): Value {
  const d = dv(b);
  switch (f.type) {
    case "s8": return d.getInt8(o);
    case "u8": return d.getUint8(o);
    case "s16": return d.getInt16(o, true);
    case "u16": return d.getUint16(o, true);
    case "s32": case "link": return d.getInt32(o, true);
    case "u32": return d.getUint32(o, true);
    case "s64": return d.getBigInt64(o, true);
    case "f32": return d.getFloat32(o, true);
    case "f64": return d.getFloat64(o, true);
    case "text": return decodeText(b, o, f.size, enc);
    case "date": return { day: d.getInt16(o, true), year: d.getUint16(o + 2, true), leap: d.getUint32(o + 4, true) };
  }
}

const RANGE: Record<string, [number, number]> = {
  s8: [-128, 127], u8: [0, 255], s16: [-32768, 32767], u16: [0, 65535], s32: [-2147483648, 2147483647], u32: [0, 4294967295], link: [-2147483648, 2147483647],
};

export function writeValue(b: Uint8Array, o: number, f: Pick<Field, "type" | "size" | "name">, v: any, enc: TextEncoding = "windows-1252"): void {
  const d = dv(b);
  const r = RANGE[f.type];
  if (r) {
    if (typeof v !== "number" || !Number.isInteger(v) || v < r[0] || v > r[1]) throw new CMError(`${f.name}: ${v} is not a whole number from ${r[0]} to ${r[1]}`, "value");
  }
  switch (f.type) {
    case "s8": d.setInt8(o, v); return;
    case "u8": d.setUint8(o, v); return;
    case "s16": d.setInt16(o, v, true); return;
    case "u16": d.setUint16(o, v, true); return;
    case "s32": case "link": d.setInt32(o, v, true); return;
    case "u32": d.setUint32(o, v, true); return;
    case "s64": d.setBigInt64(o, BigInt(v), true); return;
    case "f32": d.setFloat32(o, Number(v), true); return;
    case "f64": d.setFloat64(o, Number(v), true); return;
    case "text": writeText(b, o, f.size, String(v), { encoding: enc }); return;
    case "date": {
      const x = v as CmDate;
      if (!x || ![x.day, x.year, x.leap].every(Number.isInteger)) throw new CMError(`${f.name}: not a date`, "value");
      d.setInt16(o, x.day, true); d.setUint16(o + 2, x.year, true); d.setUint32(o + 4, x.leap, true);
      return;
    }
  }
}
