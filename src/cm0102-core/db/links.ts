// The one map of the links of a database: every place of its files that holds the number of another record. Rows link by row number, so when rows
// go in or out of a table, every place that points after them has to follow. An insert, a delete and the check of the links (linkcheck.ts) all
// use this list and no other. A test compares it with schema/schema.json, so that no place is forgotten.
//
// Not in it: the award history (staff_comp_history.dat, names and people of the winners), which the schema does not name either.
import * as fs from "fs";
import * as path from "path";
import type { Database } from "./database";
import * as S from "./schema";

export type LinkEffect = "none" | "kept" | "box" | "unused";
export type Target = "stadium" | "city" | "club" | "nation" | "continent" | "colour" | "comp" | "award" | "staff" | "player" | "non_player" | "preferences" | "first_name" | "second_name" | "common_name";
export interface Place { at: number; target: Target; effect: LinkEffect; label: string; /** a record cannot do without it, so it is never cleared */ need?: boolean }
export interface Tbl { key: string; tid: number; file: string; size: number; places: Place[] }
const pl = (label: string, target: Target, effect: LinkEffect, at: number, count = 1, need = false): Place[] => Array.from({ length: count }, (_, k) => ({ at: at + 4 * k, target, effect, label, need }));
const club: Place[] = [
  ...pl("stadium", "stadium", "none", 105), ...pl("second_stadium", "stadium", "none", 110), ...pl("rival", "club", "none", 179, 3),
  ...pl("nation", "nation", "none", S.C_NATION), ...pl("division", "comp", "none", S.C_DIV), ...pl("last_division", "comp", "kept", S.C_LASTDIV), ...pl("reserve_division", "comp", "none", S.C_RESDIV),
  ...pl("colour", "colour", "none", 131, 6), ...pl("favourite_staff", "staff", "none", S.C_FAVSTAFF, 3), ...pl("disliked_staff", "staff", "none", S.C_DISSTAFF, 3),
  ...pl("club_list", "staff", "none", S.ROSTER0, S.ROSTER_N), ...pl("selected", "staff", "none", 480, 20)];
const comp: Place[] = [...pl("continent", "continent", "kept", 89), ...pl("nation", "nation", "kept", 93), ...pl("colour", "colour", "kept", 97, 2)];
const compHist: Place[] = [...pl("competition", "comp", "kept", 4, 1, true), ...pl("winner", "club", "kept", 10), ...pl("runner_up", "club", "kept", 14), ...pl("third", "club", "none", 18), ...pl("host", "club", "none", 22)];
/** every table outside staff.dat that holds links */
export const TABLES: Tbl[] = [
  { key: "club", tid: 0, file: "club.dat", size: 581, places: club },
  { key: "nat_club", tid: 1, file: "nat_club.dat", size: 581, places: club },
  { key: "nation", tid: 4, file: "nation.dat", size: 290, places: [...pl("continent", "continent", "kept", 113, 1, true), ...pl("city", "city", "kept", 122), ...pl("stadium", "stadium", "kept", 128), ...pl("colour", "colour", "kept", 144, 6), ...pl("rival", "nation", "kept", 272, 3)] },
  { key: "stadium", tid: 5, file: "stadium.dat", size: 78, places: [...pl("city", "city", "none", 56), ...pl("nearby_stadium", "stadium", "kept", 72)] },
  { key: "official", tid: 7, file: "officials.dat", size: 43, places: [...pl("first_name", "first_name", "kept", 4, 1, true), ...pl("second_name", "second_name", "kept", 8, 1, true), ...pl("nation", "nation", "kept", 22, 1, true), ...pl("city", "city", "kept", 26)] },
  { key: "award", tid: 11, file: "staff_comp.dat", size: 101, places: [...pl("continent", "continent", "none", 83), ...pl("nation", "nation", "none", 87), ...pl("colour", "colour", "none", 91, 2)] },
  { key: "comp", tid: 12, file: "club_comp.dat", size: 107, places: comp },
  { key: "nat_comp", tid: 16, file: "nation_comp.dat", size: 107, places: comp },
  { key: "career", tid: 17, file: "staff_history.dat", size: 17, places: [...pl("person", "staff", "kept", 4, 1, true), ...pl("club", "club", "kept", 10)] },
  { key: "comp_history", tid: 19, file: "club_comp_history.dat", size: 26, places: compHist },
  { key: "nat_comp_history", tid: 20, file: "nation_comp_history.dat", size: 26, places: compHist },
  { key: "city", tid: 21, file: "city.dat", size: 56, places: pl("nation", "nation", "kept", 31) },
];
const PREFS = (at: number): Place[] => [...pl("favourite_club", "club", "kept", at, 3), ...pl("disliked_club", "club", "kept", at + 12, 3), ...pl("favourite_staff", "staff", "kept", at + 24, 3), ...pl("disliked_staff", "staff", "kept", at + 36, 3)];
/** the people, in both layouts of staff.dat */
export function staffPlaces(layout: S.LayoutName): Place[] {
  const L = S.LAYOUTS[layout];
  return [...pl("first_name", "first_name", "kept", S.S_FIRST, 1, true), ...pl("second_name", "second_name", "kept", S.S_SECOND, 1, true), ...pl("common_name", "common_name", "kept", S.S_COMMON),
    ...pl("nation", "nation", "kept", S.S_NATION1, 1, true), ...pl("second_nation", "nation", "kept", S.S_NATION2), ...pl("national_team", "club", "kept", S.S_NATION_CONTRACTED, 1, true), ...pl("club", "club", "kept", S.S_CLUB, 1, true),
    ...pl("player_data", "player", "box", L.pl_ptr), ...pl("staff_data", "non_player", "box", L.np_ptr), ...(L.pf_ptr === null ? PREFS(S.V1_PREF_CLUBS) : pl("preferences", "preferences", "box", L.pf_ptr))];
}
export const PREFS_PLACES = PREFS(S.PREF_CLUBS), NP_PLACES = pl("preferred_player", "staff", "none", S.NP_PREF0, 8);
/** every link outside staff.dat, for the test against the schema */
export const FILE_PLACES = TABLES.map(t => ({ tid: t.tid, file: t.file, size: t.size, places: t.places }));

// ---------------------------------------------------------------- the same map by target
export type LinkTarget = "stadium" | "city" | "club";
export interface LinkPlace { file: string; size: number; at: number[] }
/** the places outside staff.dat that hold the number of a record of `target`, one entry for each file */
export const placesTo = (target: Target): LinkPlace[] => TABLES.map(t => ({ file: t.file, size: t.size, at: t.places.filter(p => p.target === target).map(p => p.at) })).filter(p => p.at.length);
export const LINKS: Record<LinkTarget, LinkPlace[]> = { stadium: placesTo("stadium"), city: placesTo("city"), club: placesTo("club") };

// ---------------------------------------------------------------- moving links
/** the new number of a link */
export type Move = (id: number) => number;
/** `n` new rows stand before row `from` of the old table (or behind its last row). A number past the end stays past the end. */
export const rowsAdded = (from: number, n: number): Move => v => v >= from && v + n <= 0x7fffffff ? v + n : v;
/** the rows `ids` are gone: a link to one of them becomes `gone`, the later ones move up. `rows` = rows of the old table: numbers past its end stay as they are. */
export function rowsRemoved(ids: Iterable<number>, rows: number, gone: number | Move): Move {
  const l = [...new Set(ids)].sort((a, b) => a - b), at = new Map(l.map((x, i) => [x, i]));
  const before = (v: number) => { let a = 0, b = l.length; while (a < b) { const m = (a + b) >> 1; if (l[m] < v) a = m + 1; else b = m; } return a; };   // deleted rows before v
  const next: Move = v => v < 0 || v >= rows ? v : v - before(v);
  return v => at.has(v) ? (typeof gone === "number" ? gone : next(gone(v))) : next(v);
}
/** Gives every link of one kind in one file its new number, in place. Returns how many changed. */
export function moveLinks(b: Buffer, place: LinkPlace, move: Move, start = 0, rows = Infinity): number {
  let n = 0;
  for (let i = start, k = 0; k < rows && i + place.size <= b.length; i += place.size, k++) for (const o of place.at) { const v = b.readInt32LE(i + o), w = move(v); if (w !== v) { b.writeInt32LE(w, i + o); n++; } }
  return n;
}
/** the parts of staff.dat with links to `target`: where each begins and its rows */
export function staffParts(target: Target, layout: S.LayoutName, t: { nStaff: number; npOff: number; nNp: number; pfOff: number; nPf: number }): { place: LinkPlace; start: number; rows: number }[] {
  const of = (places: Place[], size: number, start: number, rows: number) => ({ place: { file: "staff.dat", size, at: places.filter(p => p.target === target).map(p => p.at) }, start, rows });
  return [of(staffPlaces(layout), S.LAYOUTS[layout].size, 0, t.nStaff), of(NP_PLACES, S.NP_SIZE, t.npOff, t.nNp), ...(layout === "v2" ? [of(PREFS_PLACES, S.PREF_SIZE, t.pfOff, t.nPf)] : [])].filter(p => p.place.at.length && p.rows > 0);
}
/** a file of the database as it will be saved: what was changed in memory, else the file on the disk (a copy). null: not there */
export function fileOf(db: Database, file: string): Buffer | null {
  const own: Record<string, Buffer> = { "club.dat": db.cbuf, "nat_club.dat": db.ncbuf, "nation.dat": db.nbuf, "staff.dat": db.sbuf }, p = path.join(db.dir, file);
  return own[file] ?? db.extra.get(file) ?? (fs.existsSync(p) ? Buffer.from(fs.readFileSync(p)) : null);
}
/** Gives every link to `target` in the whole database its new number (in memory: the caller saves). Returns how many changed in each file.
 *  `skip`: files whose links already have their new numbers. */
export function moveAllLinks(db: Database, target: Target, move: Move, skip: string[] = []): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of placesTo(target)) {
    if (skip.includes(p.file)) continue;
    const b = fileOf(db, p.file), n = b ? moveLinks(b, p, move) : 0; if (!n) continue;
    out[p.file] = n; if (["club.dat", "nat_club.dat", "nation.dat"].includes(p.file)) db.dirty.add(p.file); else db.extra.set(p.file, b!);
  }
  if (!skip.includes("staff.dat")) { let n = 0; for (const p of staffParts(target, db.layout, db)) n += moveLinks(db.sbuf, p.place, move, p.start, p.rows); if (n) { out["staff.dat"] = n; db.dirty.add("staff.dat"); db.resetMembers(); } }
  return out;
}
/** the links to one of `ids`, by the name of the place: "club.rival" -> how many */
export function countLinks(db: Database, target: Target, ids: Set<number>): Map<string, number> {
  const out = new Map<string, number>(), add = (k: string) => out.set(k, (out.get(k) ?? 0) + 1);
  const scan = (key: string, b: Buffer, places: Place[], size: number, start = 0, rows = Infinity) => { for (const p of places) if (p.target === target) for (let i = start, k = 0; k < rows && i + size <= b.length; i += size, k++) if (ids.has(b.readInt32LE(i + p.at))) add(`${key}.${p.label}`); };
  for (const t of TABLES) if (t.places.some(p => p.target === target)) { const b = fileOf(db, t.file); if (b) scan(t.key, b, t.places, t.size); }
  scan("person", db.sbuf, staffPlaces(db.layout), db.L.size, 0, db.nStaff); scan("person", db.sbuf, NP_PLACES, S.NP_SIZE, db.npOff, db.nNp);
  if (db.layout === "v2") scan("person", db.sbuf, PREFS_PLACES, S.PREF_SIZE, db.pfOff, db.nPf);
  return out;
}
