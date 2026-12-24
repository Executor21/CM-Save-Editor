/*
 * A game database (the Data folder: index.dat and the .dat files), read through schema.json "database".
 *
 * index.dat: a header of 8 bytes (reserve_nation_comps s32, manager_rows s32), then entries of 67 bytes
 * (file text[51], table_id s32, count s32, offset s32, format s32). Some releases end index.dat with a few 0 bytes:
 * they are kept as they are. A table's rows are the records of its table ids, in the order schema.json lists them.
 *
 * staff.dat holds several tables (table ids 6, 9, 10 and, in a database written from a save, 22) at the offsets of
 * index.dat. The staff table is the 157-byte staff_file form in the SI databases; a database written from a save
 * (format 0 in its index) holds the 110-byte save form with a preferences table (table id 22). The library tells
 * them apart by where the next table starts.
 *
 * The database never writes a file by itself: changedFiles() gives the bytes of each changed file, and
 * ./node writes them with a backup and a check.
 */
import { CMError } from "./errors";
import { Schema, recordLayout, RecordLayout } from "./schema";

/** database files get the names and signs of CM Database Tool (schema.ts OVERLAYS) on top of schema.json */
const DB = { dbNames: true };
import { Table, TablePart } from "./table";
import { decodeText } from "./text";

export interface FileSource {
  /** the bytes of a file of the folder, or null when it is not there (names as index.dat spells them) */
  read(name: string): Uint8Array | null;
}

export interface IndexEntry {
  /** position in index.dat */
  pos: number;
  file: string;
  tableId: number;
  count: number;
  offset: number;
  format: number;
}

export interface DatabaseProblem { file?: string; table?: string; message: string }

const HEADER = 8, ENTRY = 67;
/** table ids that schema.json leaves out but the files hold */
const EXTRA_TABLE_IDS: Record<number, { table: string; record: string }> = { 22: { table: "preferences", record: "preferences" } };

export class Database {
  readonly entries: IndexEntry[] = [];
  readonly reserveNationComps: number;
  readonly managerRows: number;
  readonly problems: DatabaseProblem[] = [];
  private files = new Map<string, Uint8Array>();
  private dirty = new Set<string>();
  private tables = new Map<string, Table>();
  private layouts = new Map<number, RecordLayout>();   // entry pos -> layout

  constructor(private source: FileSource, readonly schema: Schema) {
    const idxName = schema.database.index_file;
    const idx = source.read(idxName);
    if (!idx) throw new CMError(`${idxName} is not in the folder`, "db_index");
    if (idx.length < HEADER) throw new CMError(`${idxName} is too small`, "db_index");
    let n = Math.floor((idx.length - HEADER) / ENTRY);
    if (idx.subarray(HEADER + n * ENTRY).some((b) => b !== 0)) {
      // the index.dat inside a save holds its entries and then other data of the game: read the entries schema.json counts
      n = Math.min(n, schema.database.index_entries);
      this.problems.push({ file: idxName, message: `${idxName} holds ${idx.length - HEADER - n * ENTRY} bytes after its ${n} entries (left as they are)` });
    }
    const d = new DataView(idx.buffer, idx.byteOffset, idx.byteLength);
    this.reserveNationComps = d.getInt32(0, true);
    this.managerRows = d.getInt32(4, true);
    for (let i = 0; i < n; i++) {
      const e = HEADER + i * ENTRY;
      this.entries.push({
        pos: i, file: decodeText(idx, e, 51), tableId: d.getInt32(e + 51, true), count: d.getInt32(e + 55, true),
        offset: d.getInt32(e + 59, true), format: d.getInt32(e + 63, true),
      });
    }
    this.files.set(idxName.toLowerCase(), idx.slice());
  }

  /** The bytes of a file of the folder (read once; edits to tables change these bytes) */
  file(name: string): Uint8Array {
    const key = name.toLowerCase();
    const hit = this.files.get(key);
    if (hit) return hit;
    const b = this.source.read(name);
    if (!b) throw new CMError(`${name} is not in the folder`, "db_file");
    const copy = b.slice();
    this.files.set(key, copy);
    return copy;
  }

  /** The entry for a table id: its table and record in schema.json */
  tableIdInfo(tableId: number): { table: string; record: string; formats: number[] } | null {
    const t = this.schema.database.table_ids.find((x) => x.table_id === tableId);
    if (t) return t;
    const x = EXTRA_TABLE_IDS[tableId];
    return x ? { ...x, formats: [] } : null;
  }

  /**
   * The layout of the records of an index entry. The entry's format picks the record: schema.json database_formats
   * (Bosman 0.8.10 on) names the record of a table id in a format that table_ids does not list for it (staff in
   * format 2, the Update Team databases: the 110-byte staff record with a preferences table, id 22). Without
   * database_formats (an older schema.json), or for a format it does not list, the staff layout is the one that ends
   * where the next table starts.
   */
  entryLayout(e: IndexEntry): RecordLayout {
    const hit = this.layouts.get(e.pos);
    if (hit) return hit;
    const info = this.tableIdInfo(e.tableId);
    if (!info) throw new CMError(`index.dat: table id ${e.tableId} is not in schema.json`, "db_table");
    let L = recordLayout(this.schema, info.record, DB);
    const formats = (this.schema as any).database_formats as { table_id: number; format: number; record: string }[] | undefined;
    const alt = formats?.find((x) => x.table_id === e.tableId && x.format === e.format);
    if (alt && !info.formats.includes(e.format)) L = recordLayout(this.schema, alt.record, DB);
    else if (info.table === "staff") {
      // the 157-byte database form, or the 110-byte save form: the one that ends where the next table of the file starts
      const save = recordLayout(this.schema, this.schema.tables.staff.save!.record, DB);
      const end = this.nextOffset(e);
      if (e.count > 0 && end !== null && e.offset + e.count * save.size === end && e.offset + e.count * L.size !== end) L = save;
    }
    this.layouts.set(e.pos, L);
    return L;
  }

  /** The form of the staff table: "file" (157-byte staff_file, format 1, the SI databases) or "save" (110-byte staff,
   *  format 2: Update Team databases and databases written from a save), or null without a staff table */
  get staffForm(): "file" | "save" | null {
    const e = this.entries.find((x) => x.tableId === 6);
    if (!e) return null;
    return this.entryLayout(e).size === recordLayout(this.schema, "staff_file", DB).size ? "file" : "save";
  }

  /** the offset of the next table in the same file, or its size */
  private nextOffset(e: IndexEntry): number | null {
    const later = this.entries.filter((x) => x.file.toLowerCase() === e.file.toLowerCase() && x.offset > e.offset && x.count > 0).map((x) => x.offset);
    if (later.length) return Math.min(...later);
    try { return this.file(e.file).length; } catch { return null; }
  }

  /** The names of the tables that this database holds */
  tableNames(): string[] {
    const out: string[] = [];
    for (const e of this.entries) {
      const info = this.tableIdInfo(e.tableId);
      if (info && !out.includes(info.table)) out.push(info.table);
    }
    return out;
  }

  /** The entries of a table in row order */
  tableEntries(name: string): IndexEntry[] {
    const ids = this.schema.tables[name]?.database?.table_ids ?? Object.entries(EXTRA_TABLE_IDS).filter(([, v]) => v.table === name).map(([k]) => +k);
    const out: IndexEntry[] = [];
    for (const id of ids) {
      const e = this.entries.find((x) => x.tableId === id);
      if (e) out.push(e);
    }
    return out;
  }

  /** A table of the database by its schema.json name (player, staff, club, nation, first_name, ...) */
  table(name: string): Table {
    const hit = this.tables.get(name);
    if (hit) return hit;
    const es = this.tableEntries(name);
    if (!es.length) throw new CMError(`the database has no table "${name}"`, "db_table");
    const L = this.entryLayout(es[0]);
    const parts: TablePart[] = es.map((e) => {
      if (this.entryLayout(e) !== L) throw new CMError(`table ${name}: its files have different record layouts`, "db_table");
      let rows = e.count;
      if (e.tableId === 16 && this.reserveNationComps > 0) rows += this.reserveNationComps;
      const bytes = this.file(e.file);
      if (e.offset < 0 || e.offset + rows * L.size > bytes.length)
        throw new CMError(`${e.file}: index.dat says ${rows} rows of ${L.size} bytes from byte ${e.offset}, the file has ${bytes.length} bytes`, "db_size");
      return { name: e.file, bytes, offset: e.offset, rows, onChange: () => this.dirty.add(e.file.toLowerCase()) };
    });
    const t = new Table(name, L, parts);
    this.tables.set(name, t);
    return t;
  }

  /** Checks that every file is there and holds what index.dat says (extra whole rows at the end are allowed) */
  check(): DatabaseProblem[] {
    const out: DatabaseProblem[] = [];
    for (const e of this.entries) {
      const info = this.tableIdInfo(e.tableId);
      let b: Uint8Array;
      try { b = this.file(e.file); } catch { out.push({ file: e.file, message: "file missing" }); continue; }
      if (!info || e.count <= 0) continue;
      const L = this.entryLayout(e);
      const need = e.offset + e.count * L.size;
      if (b.length < need) out.push({ file: e.file, table: info.table, message: `index.dat says ${e.count} x ${L.size} bytes from byte ${e.offset}; the file has ${b.length} bytes` });
    }
    return out;
  }

  /** The files changed since they were read, with their new bytes */
  changedFiles(): Map<string, Uint8Array> {
    const out = new Map<string, Uint8Array>();
    for (const k of this.dirty) {
      const e = this.entries.find((x) => x.file.toLowerCase() === k);
      out.set(e ? e.file : k, this.files.get(k)!);
    }
    return out;
  }
  /** Call after the changed files are written */
  clearChanged(): void { this.dirty.clear(); }
}
