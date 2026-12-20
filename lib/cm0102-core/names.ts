/*
 * The names that the game finds records by (schema.json needed_names, CM 01/02 Bosman Edition 0.8.10 on).
 *
 * At every load cm0102.exe looks up about 1,260 clubs, nations, competitions, awards, continents and colours by name
 * (set_key_ids 0x601a40). When no row of a table has one of the names of an entry, the load stops with the error box
 * "index.cpp 5809". The game compares the whole name with A to Z equal to a to z (the C locale's _stricmp).
 * schema.json gives each name as a hash (sha256 of the windows-1252 bytes with A-Z folded, first 16 hex digits);
 * data/neededNames.ts gives the text of each hash, read from cm0102.exe 3.9.68, for messages.
 *
 * An exe that a modder or CM0102Patcher changed can look for other names (the "Update names" patch, the retro
 * databases' own exes): exeNeededNames (exe.ts) reads the names that such an exe looks for, and missingNeededNames
 * then checks those.
 */
import { Schema } from "./schema";
import { Table } from "./table";
import type { Tables } from "./calc/people";
import { encodeTextBytes } from "./text";
import { sha256Hex } from "./sha256";
import { NEEDED_NAME_TEXT } from "./data/neededNames";

export type NeededWhy = "load" | "code" | "season_save" | string;

export interface NeededEntry {
  /** the table of schema.json (club, nation, club_comp, staff_comp, continent, colour) */
  table: string;
  /** the key id of the game (an address, e.g. "0x9d00a4") */
  key: string;
  /** the hashes of the names; one row with any of them is enough */
  hashes: string[];
  /** the names as text (from cm0102.exe 3.9.68) */
  names: string[];
  why: NeededWhy[];
}

/** The hash that schema.json needed_names uses for a name */
export function neededNameHash(name: string): string {
  const b = encodeTextBytes(name);
  for (let i = 0; i < b.length; i++) if (b[i] >= 0x41 && b[i] <= 0x5a) b[i] += 0x20;
  return sha256Hex(b).slice(0, 16);
}

/** The text of a needed-name hash, or the hash itself when it is not known */
export function neededNameText(hash: string): string { return NEEDED_NAME_TEXT[hash] ?? hash; }

const cache = new WeakMap<Schema, NeededEntry[]>();

/** Every entry of schema.json needed_names; [] when the schema has none (schema.json before Bosman 0.8.10) */
export function neededNames(schema: Schema): NeededEntry[] {
  const hit = cache.get(schema);
  if (hit) return hit;
  const nn = (schema as any).needed_names as { tables?: Record<string, { key: string; names: string[]; why: string[] }[]> } | undefined;
  const out: NeededEntry[] = [];
  for (const [table, list] of Object.entries(nn?.tables ?? {}))
    for (const e of list) out.push({ table, key: e.key, hashes: e.names, names: e.names.map(neededNameText), why: e.why });
  cache.set(schema, out);
  return out;
}

export interface MissingName {
  entry: NeededEntry;
  /** the names the game looks for: the entry's own, or those of the exe in use */
  lookedFor: string[];
}

export interface NeededNamesResult {
  /** entries checked (those of the asked reasons) */
  checked: number;
  /** entries with no row of their names: the load (why "load") stops with "index.cpp 5809" */
  missing: MissingName[];
  /** entries that the exe in use no longer looks for */
  notLookedFor: NeededEntry[];
  /** entries that the exe looks for by another name than the original's, and that the data has */
  renamed: { entry: NeededEntry; lookedFor: string[] }[];
}

/**
 * Checks that the data has a row for every needed name. `why` picks the reasons (default: "load", the names whose
 * absence stops a load). `exeNames` (exeNeededNames of the exe in use, same order as neededNames(schema)) replaces the
 * original names by those that exe looks for; null or left out: the original cm0102.exe 3.9.68.
 */
export function checkNeededNames(t: Tables, schema: Schema, opts: { why?: NeededWhy[]; exeNames?: (string[] | null)[] | null; skipRows?: Record<string, (row: number) => boolean> } = {}): NeededNamesResult {
  const why = opts.why ?? ["load"];
  const all = neededNames(schema);
  const have = new Map<string, Set<string>>();
  const hashesOf = (table: string) => {
    let s = have.get(table);
    if (s) return s;
    s = new Set();
    let tb: Table | null = null;
    try { tb = t.table(table); } catch { tb = null; }
    if (tb && tb.hasField("name")) {
      const skip = opts.skipRows?.[table];
      for (let r = 0; r < tb.length; r++) if (!skip || !skip(r)) s.add(neededNameHash(tb.get(r, "name") as string));
    }
    have.set(table, s);
    return s;
  };
  const res: NeededNamesResult = { checked: 0, missing: [], notLookedFor: [], renamed: [] };
  all.forEach((entry, i) => {
    if (!entry.why.some((w) => why.includes(w))) return;
    res.checked++;
    const rows = hashesOf(entry.table);
    const exe = opts.exeNames ? opts.exeNames[i] : null;
    if (exe && exe.length === 0) { res.notLookedFor.push(entry); return; }
    const lookedFor = exe ?? entry.names;
    const hashes = exe ? exe.map(neededNameHash) : entry.hashes;
    if (!hashes.some((h) => rows.has(h))) { res.missing.push({ entry, lookedFor }); return; }
    if (exe && !exe.every((n) => entry.hashes.includes(neededNameHash(n)))) res.renamed.push({ entry, lookedFor });
  });
  return res;
}
