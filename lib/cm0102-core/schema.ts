/*
 * schema.json of CM 01/02 Bosman Edition (packaging/schema.json, shipped in the game folder as game/schema.json).
 * It names every field of the database and save records, the tables, the parts of a save and the rating rule.
 * The library reads files only through it. An app may pass the schema.json of the player's own game folder
 * (loadSchema) or use the copy that comes with the library (defaultSchema in ./node).
 *
 * Version rule (schema.json "about"): an app of schema_version n reads every file of version n and ignores keys it
 * does not know. This library knows version 1.
 */
import { CMError } from "./errors";

export const SUPPORTED_SCHEMA_VERSIONS = [1];

export type ScalarType = "s8" | "u8" | "s16" | "u16" | "s32" | "u32" | "s64" | "f32" | "f64";
export type FieldType = ScalarType | "text" | "date" | "link";

export interface SchemaField { name: string; offset: number; size: number; type: FieldType; count: number; target?: string; note?: string }
export interface SchemaRecord { size: number; fields: SchemaField[]; note?: string }
export interface RatingField { name: string; scaled_when?: { equals?: number; below?: number } }
export interface RatingRule {
  type: string; ability: string; when_field: string;
  base: number; scale: number; raw_factor: number; square: number; times: number; add: number; min: number; max: number;
  scaled_ability: number; fields: RatingField[]; note?: string;
}
export interface SchemaTable {
  note?: string;
  database?: { record: string; table_ids: number[] };
  save?: { record: string; parts: string[]; ratings?: RatingRule; [k: string]: unknown };
}
export interface Section {
  name: string; note?: string;
  value?: ScalarType; count?: ScalarType; record?: string; rows?: number; count_field?: string;
  group?: Section[]; if_field?: string; if_at_least?: number; optional?: boolean;
}
export interface Schema {
  schema_version: number;
  editor_version?: string;
  byte_order: string;
  text_encoding: string;
  types: Record<string, { size: number; note?: string; parts?: SchemaField[] }>;
  records: Record<string, SchemaRecord>;
  tables: Record<string, SchemaTable>;
  database: {
    index_file: string;
    index_header: { size: number; fields: SchemaField[] };
    index_entries: number;
    index_entry: { size: number; fields: SchemaField[] };
    table_ids: { table_id: number; table: string; record: string; formats: number[] }[];
  };
  save: {
    header_size: number; entries_offset: number; max_entries: number;
    entry: { size: number; fields: SchemaField[] };
    stored_versions: number[]; compressed_versions: number[];
    schema_mark: { part: string; field: string };
    edited_part: { part: string };
    own_parts: Record<string, SchemaRecord | string>;
    sectioned_parts: Record<string, { note?: string; sections: Section[] }>;
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

const SCALAR_SIZE: Record<ScalarType, number> = { s8: 1, u8: 1, s16: 2, u16: 2, s32: 4, u32: 4, s64: 8, f32: 4, f64: 8 };
export function scalarSize(t: ScalarType): number { return SCALAR_SIZE[t]; }

/** One field of a compiled record: `size` is the size of one element, `count` the elements. */
export interface Field {
  name: string; offset: number; type: FieldType; size: number; count: number; target?: string;
}
export interface RecordLayout {
  name: string; size: number; fields: Field[]; byName: Map<string, Field>;
  /** the named record (schema.json named_records) whose fields these are, when there is one */
  namedAs?: string;
}

/** Checks a parsed schema.json and returns it typed. Throws when its version is not one this library reads. */
export function loadSchema(json: unknown): Schema {
  const s = (typeof json === "string" ? JSON.parse(json) : json) as Schema;
  if (!s || typeof s !== "object" || typeof s.schema_version !== "number" || !s.records || !s.tables || !s.save || !s.database)
    throw new CMError("this is not a schema.json of CM 01/02 Bosman Edition", "schema_bad");
  if (!SUPPORTED_SCHEMA_VERSIONS.includes(s.schema_version))
    throw new CMError(`schema.json has schema version ${s.schema_version}; this library reads version ${SUPPORTED_SCHEMA_VERSIONS.join(", ")}`, "schema_version");
  if (s.byte_order !== "little") throw new CMError("schema.json: byte order is not little endian", "schema_bad");
  return s;
}

const layoutCache = new WeakMap<Schema, Map<string, RecordLayout>>();

/**
 * The layout of a record of the schema (records, or own_parts of a save, by name). Checks that the fields fit.
 *
 * schema.json from Bosman 0.8.10 on gives named_records: the same record with names for some of its unknown bytes
 * (nation_names_1: unknown_075 becomes several named fields). The layout takes the last (most complete) named record of
 * the record, so a table shows the named fields; the base record's field names that it split stay usable as aliases
 * (byName), so code written for an older schema.json still reads and writes the same bytes. `named: false` gives the
 * base record as it is.
 */
export function recordLayout(schema: Schema, name: string, opts: { named?: boolean } = {}): RecordLayout {
  const named = opts.named !== false;
  let cache = layoutCache.get(schema);
  if (!cache) { cache = new Map(); layoutCache.set(schema, cache); }
  const ck = named ? name : name + "\u0000base";
  const hit = cache.get(ck);
  if (hit) return hit;
  const compile = (rname: string): RecordLayout => {
    const rec = schema.records[rname] ?? (schema.save.own_parts[rname] as SchemaRecord | undefined);
    if (!rec || typeof rec !== "object" || !Array.isArray(rec.fields)) throw new CMError(`schema.json has no record "${rname}"`, "schema_record");
    const fields: Field[] = rec.fields.map((f) => {
      const one = f.type === "text" ? f.size : f.size / f.count;
      if (!Number.isInteger(one) || one <= 0 || f.offset + f.size > rec.size)
        throw new CMError(`schema.json: field ${rname}.${f.name} does not fit its record`, "schema_bad");
      return { name: f.name, offset: f.offset, type: f.type, size: one, count: f.type === "text" ? 1 : f.count, target: f.target };
    });
    return { name, size: rec.size, fields, byName: new Map(fields.map((f) => [f.name, f])) };
  };
  let layout = compile(name);
  const list = named ? (schema.named_records as Record<string, string[]> | undefined)?.[name] : undefined;
  if (list && list.length) {
    const base = layout;
    const n = compile(list[list.length - 1]);
    if (n.size === base.size) {
      const byName = new Map(n.byName);
      for (const f of base.fields) if (!byName.has(f.name)) byName.set(f.name, f);
      layout = { name, size: n.size, fields: n.fields, byName, namedAs: list[list.length - 1] };
    }
  }
  cache.set(ck, layout);
  return layout;
}

/** The rating rule of the player table (save form), or null when the schema has none. */
export function ratingRule(schema: Schema): RatingRule | null {
  return (schema.tables.player?.save?.ratings as RatingRule | undefined) ?? null;
}
