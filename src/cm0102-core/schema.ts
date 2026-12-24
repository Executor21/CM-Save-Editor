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


/**
 * Names and signs that CM Database Tool had found before schema.json named them (cm0102-core 1.2). They are laid over the
 * record the schema gives: the new field replaces the unknown bytes it covers (nothing is left over), and the old
 * unknown_* / b22 names stay usable in byName, so code written for schema.json as it is still reads the same bytes.
 * Where a field is only retyped ("s8"), the same byte is read as signed (squad_number, formation_preferred, last_position,
 * professional_status, training and plc hold -1 or small numbers; 255 is -1).
 */
interface Overlay { name: string; offset: number; type: FieldType; count?: number; size?: number }
const STAFF_OVERLAY: Overlay[] = [
  { name: "year_of_birth", offset: 24, type: "s16" },   // schema.json calls it "age": it holds the YEAR of birth in a database (0 or 1900 = generated person)
  { name: "caps", offset: 34, type: "u8" },
  { name: "goals", offset: 35, type: "u8" },
];
const OVERLAYS: Record<string, Overlay[]> = {
  staff: [...STAFF_OVERLAY, { name: "squad_type", offset: 94, type: "u8" }, { name: "class", offset: 95, type: "u8" }, { name: "valuation", offset: 96, type: "u8" }],
  staff_file: STAFF_OVERLAY,
  player: [{ name: "squad_number", offset: 4, type: "s8" }],
  non_player: [
    { name: "attacking", offset: 14, type: "u8" },
    { name: "business", offset: 15, type: "u8" },
    { name: "coaching", offset: 16, type: "u8" },
    { name: "coaching_gks", offset: 17, type: "u8" },
    { name: "coaching_technique", offset: 18, type: "u8" },
    { name: "directness", offset: 19, type: "u8" },
    { name: "discipline", offset: 20, type: "u8" },
    { name: "free_roles", offset: 21, type: "u8" },
    { name: "interference", offset: 22, type: "u8" },
    { name: "judgement", offset: 23, type: "u8" },
    { name: "judging_potential", offset: 24, type: "u8" },
    { name: "man_handling", offset: 25, type: "u8" },
    { name: "marking_np", offset: 26, type: "u8" },
    { name: "motivating", offset: 27, type: "u8" },
    { name: "offside", offset: 28, type: "u8" },
    { name: "patience", offset: 29, type: "u8" },
    { name: "physiotherapy", offset: 30, type: "u8" },
    { name: "pressing", offset: 31, type: "u8" },
    { name: "resources", offset: 32, type: "u8" },
    { name: "tactics", offset: 33, type: "u8" },
    { name: "youngsters", offset: 34, type: "u8" },
    { name: "formation_preferred", offset: 67, type: "s8" },
  ],
  club: [
    { name: "last_position", offset: 95, type: "s8" },
    { name: "professional_status", offset: 100, type: "s8" },
    { name: "cash", offset: 101, type: "s32" },
    { name: "attendance", offset: 115, type: "s32" },
    { name: "min_attendance", offset: 119, type: "s32" },
    { name: "max_attendance", offset: 123, type: "s32" },
    { name: "training", offset: 127, type: "s8" },
    { name: "plc", offset: 130, type: "s8" },
  ],
};
const TYPE_SIZE: Record<string, number> = { s8: 1, u8: 1, s16: 2, u16: 2, s32: 4, u32: 4 };

function applyOverlay(layout: RecordLayout, rname: string): RecordLayout {
  const list = OVERLAYS[rname];
  if (!list) return layout;
  const fields = layout.fields.slice();
  const byName = new Map(layout.byName);
  for (const o of list) {
    const size = o.size ?? TYPE_SIZE[o.type];
    const end = o.offset + size * (o.count ?? 1);
    const over = fields.filter((f) => f.offset < end && f.offset + f.size * f.count > o.offset);
    if (!over.length) continue;   // the record of this schema does not have those bytes (an older schema.json): leave it
    // only a field this overlay covers completely, or one it exactly retypes, can be replaced without leftovers
    const lo = Math.min(...over.map((f) => f.offset)), hi = Math.max(...over.map((f) => f.offset + f.size * f.count));
    const nf: Field = { name: o.name, offset: o.offset, type: o.type, size, count: o.count ?? 1 };
    if (lo < o.offset || hi > end) {
      // a larger unknown array (unknown_0e: 21 bytes): the overlay entries together cover it; only the ones whose bytes are inside
      const f0 = over[0];
      if (over.length !== 1 || f0.count === 1 || f0.size !== size) continue;
    }
    const at = fields.indexOf(over[0]);
    const sameByte = over.length === 1 && over[0].offset === o.offset && over[0].size * over[0].count === size * (o.count ?? 1);
    const keep = !sameByte && over.length === 1 && over[0].count > 1;
    if (keep) {   // one element of an array of unknown bytes: split the array around it
      const a = over[0];
      const idx = (o.offset - a.offset) / a.size;
      const pieces: Field[] = [];
      if (idx > 0) pieces.push({ ...a, name: a.name + "_a" + idx, count: idx });
      pieces.push(nf);
      if (idx + 1 < a.count) pieces.push({ ...a, name: a.name + "_b" + idx, offset: o.offset + size, count: a.count - idx - 1 });
      // later overlays on the same array find the pieces by offset
      fields.splice(at, 1, ...pieces);
      for (const q of pieces) byName.set(q.name, q);
      byName.set(a.name, a);
    } else {
      fields.splice(at, over.length, nf);
    }
    for (const f of over) if (!byName.has(f.name) || byName.get(f.name) !== f) byName.set(f.name, f);
    byName.set(o.name, nf);
  }
  fields.sort((a, b) => a.offset - b.offset);
  return { ...layout, fields, byName };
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
export function recordLayout(schema: Schema, name: string, opts: { named?: boolean; dbNames?: boolean } = {}): RecordLayout {
  const named = opts.named !== false;
  const dbNames = named && opts.dbNames === true;
  let cache = layoutCache.get(schema);
  if (!cache) { cache = new Map(); layoutCache.set(schema, cache); }
  const ck = (named ? name : name + "\u0000base") + (dbNames ? "\u0000db" : "");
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
  if (dbNames) layout = applyOverlay(layout, name);
  cache.set(ck, layout);
  return layout;
}

/** The rating rule of the player table (save form), or null when the schema has none. */
export function ratingRule(schema: Schema): RatingRule | null {
  return (schema.tables.player?.save?.ratings as RatingRule | undefined) ?? null;
}
