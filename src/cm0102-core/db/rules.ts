// What the game (cm0102.exe 3.9.68) does not accept, found in its code with the help of the CM 01/02 Bosman Edition source:
// - at every load set_key_ids (0x601a40) looks up some nations, competitions, clubs, awards, colours and continents by
//   their long name (case ignored); when no record holds any name of a key the game stops with
//   "Unable to find the ... index" (index.cpp 5809). Short names and three-letter codes are not looked up.
// - some league classes take a fixed number of clubs and stop a new game when their division has fewer.
import { CMError } from "./binary";
import { Database } from "./database";
import * as S from "./schema";
import { KEY_NAMES, KEY_SLOTS, DIVISION_MIN_CLUBS } from "./gamekeys";
import { CODE_SLOTS } from "./codekeys";
import { CONFIG } from "./config";

export type KeyKind = "nation" | "comp" | "award" | "club" | "colour" | "continent";
const WHAT: Record<KeyKind, string> = { nation: "nation", comp: "competition", award: "award", club: "club", colour: "colour", continent: "continent" };
const low = (s: string) => String(s ?? "").trim().toLowerCase();
const SETS = Object.fromEntries(Object.entries(KEY_NAMES).map(([k, v]) => [k, new Set(v.map(low))])) as Record<KeyKind, Set<string>>;

const CODE_SETS: Record<string, Set<string>> = {};
for (const [k, names] of CODE_SLOTS) { const st = (CODE_SETS[k] ??= new Set()); for (const n of names) st.add(low(n)); }
/** the game's code (not its load) finds a record by this long name (the 17 "code" names of Bosman Edition) */
export function isCodeName(kind: KeyKind, name: string): boolean { return CODE_SETS[kind]?.has(low(name)) ?? false; }
/** the game looks this long name up */
export function isKeyName(kind: KeyKind, name: string): boolean { return SETS[kind]?.has(low(name)) ?? false; }

/** the error for a rename the game would not survive, or null */
let ALLOW: string | null = null;
/** Builder 1.6: a rename of a name the exe looks up is allowed while a new exe with the new name is made (`orig` = the name the original exe looks for) */
export function withKeyRename<T>(orig: string, fn: () => T): T { const was = ALLOW; ALLOW = orig; try { return fn(); } finally { ALLOW = was; } }
export function renameProblem(kind: KeyKind, oldName: string, newName: string): string | null {
  if (low(oldName) === low(newName)) return null;
  if (ALLOW === null && isKeyName(kind, oldName)) return `"${String(oldName).trim()}" is a ${WHAT[kind]} name the game looks for at every start - renaming it stops the game ("Unable to find the ... index")`;
  if (isCodeName(kind, oldName)) return `"${String(oldName).trim()}" is a ${WHAT[kind]} name that the game's code finds the record by - renaming it can make that code fail (Bosman Edition schema: needed_names "code")`;
  if (isCodeName(kind, newName)) return `"${String(newName).trim()}" is a name that the game's code finds one of its own ${WHAT[kind]}s by - another ${WHAT[kind]} cannot take it`;
  if (isKeyName(kind, newName) && !(ALLOW !== null && low(ALLOW) === low(newName))) return `"${String(newName).trim()}" is a name the game uses to find one of its own ${WHAT[kind]}s - another ${WHAT[kind]} cannot take it`;
  return null;
}
export function assertRename(kind: KeyKind, oldName: string, newName: string) { const p = renameProblem(kind, oldName, newName); if (p) throw new CMError(p); }

/** fewest clubs a division must have (0: any number) */
export function minClubs(divisionName: string): number { const n = CONFIG.originalName("comp", String(divisionName ?? "").trim()), min = DIVISION_MIN_CLUBS[n] ?? 0; return min ? CONFIG.divisionClubs(n, min) : 0; }

export function divisionCounts(db: Database): Map<number, number> {
  const m = new Map<number, number>();
  for (let c = 0; c < db.nDom; c++) { const d = db.cbuf.readInt32LE(c * S.CLUB_SIZE + S.C_DIV); if (d >= 0) m.set(d, (m.get(d) ?? 0) + 1); }
  return m;
}
/** the error when a club leaves division `from` for `to`, or null. `counts` are the counts before the move. */
export function divisionMoveProblem(db: Database, club: number, from: number, to: number, counts = divisionCounts(db)): string | null {
  if (from === to) return null;
  if (from >= 0) {
    const name = db.comps[from] ?? "", min = minClubs(name), now = counts.get(from) ?? 0;
    if (min && now <= min) return `${name} must keep at least ${min} clubs (the game cannot start a new game with fewer) - it has ${now}, so ${db.clubNames[club]} cannot leave it on its own. Use "Swap division" with a club of the other division`;
  }
  if (to >= 0 && CONFIG.originalName("comp", db.comps[to] ?? "") === "American Major League") return `the game knows only its own 12 clubs in the American Major League - ${db.clubNames[club]} cannot be put there`;
  return null;
}

/** the names of the "code" keys of Bosman Edition (found by name by the game's code, no box at the load) that no record holds */
export function codeNameProblems(have: NameSources): string[] {
  const sets = Object.fromEntries(Object.entries(have).map(([k, v]) => [k, new Set((v as string[]).map(n => low(CONFIG.originalName(k, String(n ?? "").trim()))))])) as Record<KeyKind, Set<string>>;
  const out: string[] = [];
  for (const [kind, names] of CODE_SLOTS) {
    if (!have[kind]?.length) continue;
    if (!names.some(n => sets[kind].has(low(n)))) out.push(`${WHAT[kind]} "${names.join('" or "')}"`);
  }
  return out;
}

export interface NameSources { nation: string[]; comp: string[]; club: string[]; award: string[]; colour: string[]; continent: string[] }
/** keys that no record holds (the game would stop at its start) and divisions below their fixed count */
/** exeNames: for each key slot (by its index in KEY_SLOTS), the names that the database's own exe looks for there
 *  (lower case; empty = it does not look for that key), when the database comes with a changed exe */
export function gameRuleProblems(db: Database, have: NameSources, exeNames?: string[][] | null): { missing: string[]; short: string[]; notInExe: string[]; renamed: number } {
  const sets = Object.fromEntries(Object.entries(have).map(([k, v]) => [k, new Set((v as string[]).map(n => low(CONFIG.originalName(k, String(n ?? "").trim()))))])) as Record<KeyKind, Set<string>>;
  const missing: string[] = [], notInExe: string[] = [];
  let renamed = 0;
  (KEY_SLOTS as [KeyKind, string[]][]).forEach(([kind, names], i) => {
    if (!have[kind]?.length) return;                         // file not there: nothing to say
    if (names.some(n => sets[kind].has(low(n)))) return;      // the original name is there: fine for every exe
    // the exe can only make a missing name fine: it no longer looks for the key, or it looks for a name the database has
    const want = exeNames ? exeNames[i] : null;
    if (want && !want.length) { notInExe.push(`${WHAT[kind]} "${names.join('" or "')}"`); return; }
    if (want && want.some(n => sets[kind].has(n))) { renamed++; return; }
    missing.push(`${WHAT[kind]} "${names.join('" or "')}"` + (want && want.some(n => !names.some(m => low(m) === n)) ? ` (its own exe looks for "${want.join('" or "')}")` : ""));
  });
  const counts = divisionCounts(db), short: string[] = [];
  db.comps.forEach((name, id) => { const min = minClubs(name), n = counts.get(id) ?? 0; if (min && n < min) short.push(`${name}: ${n} clubs, the game needs ${min}`); });
  return { missing, short, notInExe, renamed };
}
