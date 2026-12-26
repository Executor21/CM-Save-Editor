// Adapt a database to the game's exe (cm0102.exe 3.9.68): the names that the exe looks for at every load (gamekeys.ts) that
// the database does not have are added as new empty rows (competitions, awards, colours), taken by the row that is the same
// thing under another name (competitions, awards: same nation, same words), or - for clubs - taken by an empty filler club of
// the same nation. The text files of the game (events, language) are copied from the game's Data folder. Nothing is written to
// the database itself: the result goes to another folder.
//
// Why the ids matter: club_comp.dat and nation_comp.dat are ONE table in the game (the club competitions first, then the
// competitions of national teams). New club competitions go to the end of club_comp.dat, so every id of a national
// competition (nation_comp.dat id, the division fields of nat_club.dat / club.dat, the +4 field of both comp history files)
// moves up by the number of new rows. Without it the game stops ("fifa_rankings..cpp 222"). Club rows cannot be added the same
// way: nat_club.dat ids follow club.dat ids.
import { UPDATE_NAMES } from "./updatenames";
import { minClubs } from "./rules";
import * as fs from "fs";
import * as path from "path";
import { CMError } from "./binary";
import { decodeText, encodeText } from "./text";
import { KEY_SLOTS } from "./gamekeys";
import { CODE_SLOTS } from "./codekeys";
import type { KeyKind } from "./rules";
import { brazilCupClosed, ONOFF } from "./onoff";
import { moveLinks, placesTo, staffParts } from "./links";
import { findDbExe, readExeNames, slotId } from "./exenames";
import { filterEuroCfg, euroNations } from "./eurocfg";
import { reslot } from "./reslot";
import { findPlaces, givePlaces, isGivenName, isPlaceName, PlaceChoice } from "./places";
import * as S from "./schema";
// @ts-ignore (plain JavaScript module: CM Start Year's "Database names" code)
import * as dbn from "../exe/core/dbnames";
// @ts-ignore
import * as NAMES_J from "../exe/data/names.json";
const NAMES: any = (NAMES_J as any).default ?? NAMES_J;
/** exe competition (label of the on/off table) <- the names the exe looks for */
const GLOBAL_KEYS: [string, RegExp][] = [["Confederation Cup", /confederations cup/], ["Inter American Cup", /inter-american/], ["OFC Nations Cup", /oceania nations cup/], ["Olympics", /olympic/], ["Intercontinental Cup", /intercontinental/], ["World Club Championship", /world club|club world/], ["Asian Cup", /^asian cup$/], ["African Nations Cup", /african (cup of )?nations/], ["European Champioship", /european (football )?championship$/]];

const HDR = 8, ENT = 67;
const CLUB = 581, NATION = 290, COMP = 107, AWARD = 101, COLOUR = 58, CONTINENT = 198;
const KIND_FILE: Partial<Record<KeyKind, string>> = { nation: "nation.dat", comp: "club_comp.dat", award: "staff_comp.dat", colour: "colour.dat", continent: "continent.dat", club: "club.dat" };

/** Old databases (65-66 to 84-85) have the nation of the time in a row of its own (West Germany, the Soviet Union: all the clubs and players) and a switched off,
 *  empty row with the modern name. [the name the exe plays, the nation of the time] */
export const OLD_NATIONS: [string, string][] = [["Germany", "West Germany"], ["Russia", "Soviet Union"]];
export interface OldNation { /** the nation whose leagues the exe plays */ main: string; /** the nation of the database that takes them */ old: string; /** clubs with 11 or more players */ clubs: number; mainRow: number; oldRow: number }
/** the nation rows' texts: name, short name, code, nationality and the bytes between them */
const TXT = 4, TXT_END = 113;
/** the old nations of this database that can take the place of the modern one: the modern row has no players, the old one has at least 12 clubs with a squad */
export function findOldNations(nationB: Buffer, clubB: Buffer): OldNation[] {
  const row = (n: string) => { for (let i = 0; i + NATION <= nationB.length; i += NATION) if (low(decodeText(nationB, i + 4, 51)) === low(n)) return i / NATION; return -1; };
  const out: OldNation[] = [];
  for (const [main, old] of OLD_NATIONS) {
    const mainRow = row(main), oldRow = row(old); if (mainRow < 0 || oldRow < 0) continue;
    const idM = nationB.readInt32LE(mainRow * NATION), idO = nationB.readInt32LE(oldRow * NATION); let squadsM = 0, squadsO = 0;
    for (let o = 0; o + CLUB <= clubB.length; o += CLUB) {
      const n = clubB.readInt32LE(o + 83); if (n !== idM && n !== idO) continue;
      let p = 0; for (let j = 0; j < 50; j++) if (clubB.readInt32LE(o + 215 + 4 * j) >= 0) p++;
      if (p >= 11) { if (n === idM) squadsM++; else squadsO++; }
    }
    if (squadsM === 0 && squadsO >= 12) out.push({ main, old, clubs: squadsO, mainRow, oldRow });
  }
  return out;
}
/** The two rows exchange their texts (in nationB itself), so every step of Adapt sees the old nation as the one whose leagues the exe plays. The texts of the CM0102
 *  database, when it is there, give the nationality ("German"), by which the names of competitions find their nation. */
function exchangeOldNations(nationB: Buffer, list: OldNation[], ref: Map<string, Buffer>): void {
  for (const x of list) {
    const m = x.mainRow * NATION, o = x.oldRow * NATION, tm = Buffer.from(nationB.subarray(m + TXT, m + TXT_END)), to = Buffer.from(nationB.subarray(o + TXT, o + TXT_END));
    (ref.get(low(x.main))?.subarray(TXT, TXT_END) ?? tm).copy(nationB, o + TXT); to.copy(nationB, m + TXT);
  }
}

export type AdaptAction = "add" | "rename" | "filler" | "cannot";
export interface AdaptItem {
  id: string; kind: KeyKind; /** the name the exe looks for (first spelling) */ name: string; alts: string[];
  action: AdaptAction;
  /** rename / filler: the row that takes the name */
  target?: { row: number; name: string; clubs?: number };
  /** rename: how alike the words are (0-1) */ score?: number; nation?: string; reason: string;
  /** the action is done unless the user turns it off (rename: a new empty row is added instead; filler: left to CM Start Year) */
  on: boolean;
}
/** a nation whose leagues the exe can switch off: how many clubs the database has in leagues of that nation (playable when there are enough) */
/** a competition without a nation that the exe runs but that this database does not have (its row would stay empty): the exe can skip it */
export interface AdaptGlobal { label: string; name: string; }
export interface AdaptLeague { nation: string; /** the nation of the time that plays these leagues (West Germany in the leagues of Germany) */ old?: string; clubs: number; withPeople: number; playable: boolean; switches: number; /** why: ok, none (no club in any league of the nation), few (fewer than 8 clubs), nosquads (clubs but fewer than 12 with a squad) */ reason: "ok" | "none" | "few" | "nosquads"; }
export interface AdaptTextFile { file: string; bytes: number; status: "copy" | "same" | "new"; }
export interface AdaptPlan {
  leagues: AdaptLeague[]; globals: AdaptGlobal[];
  dir: string; items: AdaptItem[]; keys: number; missing: number; unresolved: string[]; text: AdaptTextFile[]; blockers: string[];
  counts: { add: number; rename: number; filler: number; cannot: number };
  /** an old database (1965 to 1980): the CM0102 row order but few of its names */
  retro: boolean;
  /** the old nations that this database can play in the place of the modern one, and whether this plan does it */
  oldNations: OldNation[]; playOld: boolean;
  /** old databases: nations that the CM0102 exe does not play and that can take the place of one with hardly any squads (needs an exe) */
  places: PlaceChoice[];
  /** the database's own exe, when one was found next to it and its names are read: file, how many names it changed, how many rows were matched with it */
  dbExe?: { file: string; changed: number; matched: number; checked: number };
}
export interface AdaptResult { outDir: string; /** the folder with the database files (the Data folder inside outDir) */ dataDir: string; written: { file: string; bytes: number }[]; report: string[]; added: { comps: number; awards: number; colours: number }; renamed: number; fillers: number; moved: number; nations: number; /** nations that the DB had without a continent and that are switched on */ activated: number; clubs: number; exe?: { file: string; off: number; already: number; skipped: number; note: string }; }

const low = (s: string) => String(s ?? "").trim().toLowerCase();
const plain = (s: string) => low(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const CODE_SETS: Record<string, Set<string>> = {};
for (const [k, names] of CODE_SLOTS) { const st = (CODE_SETS[k] ??= new Set()); for (const n of names) st.add(low(n)); }
const KEY_SETS: Record<string, Set<string>> = {};
for (const [k, names] of KEY_SLOTS) { const st = (KEY_SETS[k] ??= new Set()); for (const n of names) st.add(low(n)); }

function rd(dir: string, f: string, optional = false): Buffer {
  const p = path.join(dir, f);
  if (!fs.existsSync(p)) { if (optional) return Buffer.alloc(0); throw new CMError(`${f} is missing in ${dir}`); }
  return fs.readFileSync(p);
}
function names(b: Buffer, size: number, off: number, n: number): string[] { const out: string[] = []; for (let i = 0; i + size <= b.length; i += size) out.push(decodeText(b, i + off, n)); return out; }

interface Idx { tid: number; count: number; off: number; pos: number; file: string }
function readIndex(ix: Buffer): Idx[] {
  const out: Idx[] = [];
  const n = Math.floor((ix.length - HDR) / ENT);
  for (let i = 0; i < n; i++) { const e = HDR + i * ENT; out.push({ pos: i, file: decodeText(ix, e, 51), tid: ix.readInt32LE(e + 51), count: ix.readInt32LE(e + 55), off: ix.readInt32LE(e + 59) }); }
  return out;
}

/** The club rows that index.dat counts: a few databases (October 2003, 2004T, Summer 2004, September 2005) have 1-3 extra rows after the clubs, which are not
 *  clubs (the first national team is the row after the last counted club). Adapt and Re-slot work on the counted clubs only. */
export function countedClubs(idx: { file: string; count: number }[], clubDat: Buffer): Buffer {
  const t = idx.find(e => e.file === "club.dat");
  return t && t.count > 0 && t.count * CLUB < clubDat.length ? clubDat.subarray(0, t.count * CLUB) : clubDat;
}

// ---- words ------------------------------------------------------------------------------------------------------------------
const STOP = new Set(["the", "of", "a", "de", "da", "do", "and", "&"]);
/** the words of a name, with the spellings that differ between the game's databases made equal */
export function words(s: string): Set<string> {
  let t = " " + plain(s) + " ";
  t = t.replace(/\bnat\.?\s/g, " national ").replace(/\b1(st)?\.?\s+division\b/g, " top division ").replace(/\b2(nd)?\.?\s+division\b/g, " second division ")
    .replace(/\b3(rd)?\.?\s+division\b/g, " third division ").replace(/\b4(th)?\.?\s+division\b/g, " fourth division ")
    .replace(/\brio de janeiro\b/g, " rio ").replace(/\bstate\b/g, " regional ").replace(/\bpremier\b/g, " top ").replace(/\bfirst\b/g, " top ")
    .replace(/\bnational championship\b/g, " national top ").replace(/\bsao paulo\b/g, " saopaulo ");
  return new Set(t.split(/[^a-z0-9]+/).filter(w => w && !STOP.has(w)));
}
export function similarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0; for (const w of a) if (b.has(w)) n++;
  return n / (a.size + b.size - n);
}
const CLUB_GENERIC = new Set(["fc", "cf", "ac", "sc", "sk", "bjk", "gs", "fb", "club", "social", "y", "deportivo", "cd", "sd", "ud", "sv", "fk", "as", "ss", "ssc", "afc", "de", "da", "do", "the", "of", "and", "e"]);
/** a club name without accents, punctuation and the little words that differ between games; "" if nothing is left or it is a reserve side */
function clubCore(s: string): string {
  const t = plain(s).replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  if (t.some(w => /^(ii|b|u21|u23|a|amateure|amateur|reserve|reserves|youth)$/.test(w))) return "";
  return t.filter(w => !CLUB_GENERIC.has(w)).join("");
}
const RESERVE = /\((?:a|b)\)|\b(?:amateure|amateur|reserves?|ii|u21|u23|youth)\b|\bb$/i;
/** the club a reserve side belongs to (words in any order, without accents and little words), "" if the name is not a reserve side */
function reserveBase(s: string): string {
  if (!RESERVE.test(s.trim())) return "";
  const t = plain(s).replace(/\((a|b)\)/g, " ").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(w => w && !CLUB_GENERIC.has(w) && !/^(amateure|amateur|reserve|reserves|ii|u21|u23|youth|b)$/.test(w));
  return t.sort().join("");
}
function titleCase(s: string): string { return s === s.toLowerCase() ? s.replace(/(^|[\s(-])([a-z\u00e0-\u00ff])/g, (_m, p, c) => p + c.toUpperCase()) : s; }

/** the nation rows of the game's own database (CM 01/02), by lower-case name */
function refNations(gameData?: string): Map<string, Buffer> {
  const m = new Map<string, Buffer>();
  try {
    if (gameData && fs.existsSync(path.join(gameData, "nation.dat"))) {
      const b = fs.readFileSync(path.join(gameData, "nation.dat"));
      for (let i = 0; i + NATION <= b.length; i += NATION) m.set(low(decodeText(b, i + 4, 51)), Buffer.from(b.subarray(i, i + NATION)));
    }
  } catch { /* the game's data is only a help */ }
  return m;
}

// ---- the plan ---------------------------------------------------------------------------------------------------------------
const BRAZIL_STATE_ALIASES: [string, string][] = [
  ["Brazilian North State Championship", "Brazilian Campeonato do Norte"], ["Brazilian Northeast State Championship", "Brazilian Campeonato do Nordeste"],
  ["Brazilian North Lower Division", "Brazilian Divisão Inferior do Norte"], ["Brazilian Northeast Lower Division", "Brazilian Divisão Inferior do Nordeste"],
  ["Brazilian Bahia Lower Division", "Brazilian Divisão Inferior Baiana"], ["Brazilian Gaúcho Lower Division", "Brazilian Divisão Inferior Gaúcha"],
  ["Brazilian Goiás Lower Division", "Brazilian Divisão Inferior Goiana"], ["Brazilian Minas Gerais Lower Division", "Brazilian Divisão Inferior Mineira"],
  ["Brazilian Paraná Lower Division", "Brazilian Divisão Inferior Paranaense"], ["Brazilian Pernambuco Lower Division", "Brazilian Divisão Inferior Pernambucana"],
  ["Brazilian Rio de Janeiro Lower Division", "Brazilian Divisão Inferior Carioca"], ["Brazilian Santa Catarina Lower Division", "Brazilian Divisão Inferior Catarinense"],
  ["Brazilian São Paulo Lower Division", "Brazilian Divisão Inferior Paulista"],
];
/** dbExe: undefined = look for the exe of the database next to the folder, "" = do not read any, else the exe to read.
 *  playOld: West Germany and the Soviet Union of an old database play in the leagues of Germany and Russia */
export function adaptPlan(dir: string, gameData?: string, dbExe?: string, playOld = false): AdaptPlan {
  const ix = rd(dir, "index.dat");
  const idx = readIndex(ix);
  const blockers: string[] = [];
  if (ix.readInt32LE(0) > 0) blockers.push("index.dat has reserve national competitions (header field above 0): this database cannot get new competitions");
  const nationB = rd(dir, "nation.dat"), compB = rd(dir, "club_comp.dat"), ncompB = rd(dir, "nation_comp.dat"), awardB = rd(dir, "staff_comp.dat");
  const colourB = rd(dir, "colour.dat"), contB = rd(dir, "continent.dat", true), clubB = countedClubs(idx, rd(dir, "club.dat"));
  const refNat = refNations(gameData), oldNations = findOldNations(nationB, clubB), places0 = findPlaces(nationB, clubB);
  playOld = playOld && oldNations.length > 0;
  if (playOld) exchangeOldNations(nationB, oldNations, refNat);
  const have: Record<KeyKind, string[]> = {
    nation: names(nationB, NATION, 4, 51), comp: [...names(compB, COMP, 4, 51), ...names(ncompB, COMP, 4, 51)], award: names(awardB, AWARD, 4, 51),
    colour: names(colourB, COLOUR, 4, 51), continent: names(contB, CONTINENT, 4, 51), club: names(clubB, CLUB, 4, 51),
  };
  const haveSet = Object.fromEntries(Object.entries(have).map(([k, v]) => [k, new Set(v.map(low))])) as Record<KeyKind, Set<string>>;
  const nationality = names(nationB, NATION, 87, 26).map(plain), nationName = have.nation;
  const nationOfName = (s: string): number => {
    const t = plain(s); let best = -1, bl = 0;
    for (let i = 0; i < nationality.length; i++) { const a = nationality[i]; if (a && (t.startsWith(a + " ") || t === a) && a.length > bl) { best = i; bl = a.length; } }
    if (best < 0 && t.startsWith("korean ")) best = nationName.findIndex(n => low(n) === "south korea");
    if (best < 0 && t.startsWith("irish ")) best = nationName.findIndex(n => low(n) === "republic of ireland");
    return best;
  };
  const items: AdaptItem[] = [];
  const unresolved: string[] = [];
  const seen = new Set<string>();
  let keys = 0;
  const missingSlots: [KeyKind, string[]][] = [];
  for (const [kind, alts] of KEY_SLOTS as [KeyKind, string[]][]) {
    const sig = kind + "\u0001" + alts.join("\u0001"); if (seen.has(sig)) continue; seen.add(sig);
    if (!have[kind]?.length) continue;
    keys++;
    if (alts.some(a => haveSet[kind].has(low(a)))) continue;
    missingSlots.push([kind, alts]);
  }
  const taken = { comp: new Set<number>(), award: new Set<number>(), club: new Set<number>() };
  const mk = (kind: KeyKind, alts: string[]): AdaptItem => ({ id: kind + ":" + low(alts[0]), kind, name: titleCase(alts[0]), alts, action: "cannot", reason: "", on: true });
  // competitions and awards: the row that is the same thing under another name
  const rowsOf = (kind: "comp" | "award") => kind === "comp" ? have.comp.slice(0, compB.length / COMP) : have.award;
  const cands: { it: AdaptItem; row: number; score: number }[] = [];
  // names that CM0102Patcher's "Update names" gave: the row with the new name IS the thing the exe looks for under the old one
  const upd = { comp: new Map<string, string>(), award: new Map<string, string>() };
  for (const k of ["comp", "award"] as const) for (const [o, n] of UPDATE_NAMES[k]) upd[k].set(low(o), n);
  // Old databases (1965 to 1980) keep the CM0102 row order of competitions but few of its names; the databases that have most CM0102 names
  // (Saturn, 98/99 to 01/02, 1989 to 1998) are handled by names and strength alone, exactly as before
  const retro = (() => { try { if (!gameData || !fs.existsSync(path.join(gameData, "club_comp.dat"))) return false; const g = fs.readFileSync(path.join(gameData, "club_comp.dat")); const rs = new Set<string>(); for (let r = 0; r + COMP <= g.length; r += COMP) rs.add(low(decodeText(g, r + 4, 51))); const n = compB.length / COMP; let same = 0; for (let r = 0; r < n; r++) if (rs.has(low(have.comp[r] ?? ""))) same++; return same / Math.max(1, n) < 0.5; } catch { return false; } })();
  // Brazilian state leagues of the old databases (Portuguese names): the exe looks for its English names and fills each from the clubs whose reserve division it is
  if (retro) for (const [o, n] of BRAZIL_STATE_ALIASES) upd.comp.set(low(o), n);
  const usedPre = { comp: new Set<number>(), award: new Set<number>() };
  const preRow = new Map<string, number>();
  // the competitions of national teams (nation_comp.dat) are always in the order of the game, so a row that the database renamed (Saturn:
  // "Asian Cup" -> "AFC Asian Cup", "Copa America" -> "Copa América", "Confederations Cup" -> "FIFA Confederations Cup", the Asian Games row
  // that became "CONCACAF Gold Cup") is the row with the same place in the CM0102 database
  const ncPre = new Map<string, number>();
  try {
    if (gameData && fs.existsSync(path.join(gameData, "nation_comp.dat"))) {
      const refNC = names(fs.readFileSync(path.join(gameData, "nation_comp.dat")), COMP, 4, 51).map(low), nClub = compB.length / COMP;
      if (refNC.length === ncompB.length / COMP) for (const [kind, alts] of missingSlots) {
        if (kind !== "comp") continue;
        const i = refNC.findIndex(n => alts.some(a => low(a) === n));
        if (i >= 0 && !KEY_SETS.comp?.has(low(have.comp[nClub + i]))) ncPre.set(kind + ":" + low(alts[0]), nClub + i);
      }
    }
  } catch { /* the game's data is only a help */ }
  for (const [kind, alts] of missingSlots) {
    if (kind !== "comp" && kind !== "award") continue;
    const nw = alts.map(a => upd[kind].get(low(a))).find(Boolean); if (!nw) continue;
    const rows0 = rowsOf(kind), row = rows0.findIndex((n, i) => low(n) === low(nw) && !usedPre[kind].has(i) && !KEY_SETS[kind]?.has(low(n)) && !CODE_SETS[kind]?.has(low(n)));
    if (row >= 0) { usedPre[kind].add(row); preRow.set(kind + ":" + low(alts[0]), row); }
  }
  // The names that the database's OWN exe looks for (Saturn, the old databases): a missing name that this exe looks for under another
  // spelling is the row with that spelling. Exact, so it comes before every guess; the clubs of the league are only a check.
  let dbExeInfo: AdaptPlan["dbExe"];
  const exePre = new Map<string, { row: number; name: string; clubs?: number; note: string }>();
  try {
    const found = dbExe === "" ? null : dbExe ? { file: dbExe, names: readExeNames(dbExe) } : findDbExe(dir);
    if (found && found.names.readable && found.names.count > 0) {
      dbExeInfo = { file: found.file, changed: found.names.count, matched: 0, checked: 0 };
      let refCnt: Map<string, number> | null = null;
      if (gameData && fs.existsSync(path.join(gameData, "club_comp.dat")) && fs.existsSync(path.join(gameData, "club.dat"))) {
        const gcc = fs.readFileSync(path.join(gameData, "club_comp.dat")), gcl = fs.readFileSync(path.join(gameData, "club.dat")), cnt = new Map<number, number>();
        for (let i = 0; i + CLUB <= gcl.length; i += CLUB) { const v = gcl.readInt32LE(i + 87); cnt.set(v, (cnt.get(v) ?? 0) + 1); }
        refCnt = new Map(); for (let i = 0; i + COMP <= gcc.length; i += COMP) refCnt.set(low(decodeText(gcc, i + 4, 51)), cnt.get(i / COMP) ?? 0);
      }
      const usedExe = { comp: new Set<number>(), award: new Set<number>(), nation: new Set<number>() }; // (usedPre is declared above)
      const clubsOf = (row: number) => { let n = 0; for (let i = 0; i + CLUB <= clubB.length; i += CLUB) if (clubB.readInt32LE(i + 87) === row) n++; return n; };
      for (const [kind, alts] of missingSlots) {
        if (kind !== "comp" && kind !== "award" && kind !== "nation") continue;
        const nowNames = found.names.changed.get(slotId(kind, alts)); if (!nowNames) continue;
        dbExeInfo.checked++;
        const rows = kind === "comp" ? have.comp : kind === "award" ? have.award : have.nation;
        for (const nw of nowNames) {
          const row = rows.findIndex((n, i) => low(n) === low(nw) && !usedExe[kind].has(i) && !(usedPre[kind as "comp" | "award"]?.has(i)));
          if (row < 0) continue;
          if (KEY_SETS[kind]?.has(low(nw)) && !alts.some(a => low(a) === low(nw))) continue;   // that row is the name of another key: it stays
          const isClub = kind === "comp" && row < compB.length / COMP;
          const clubs = isClub ? clubsOf(row) : undefined;
          const ref0 = refCnt ? alts.map(a => refCnt!.get(low(a))).find(v => v !== undefined) : undefined;
          // the maker used this place for something else (a cup, a league of another nation): a row without clubs cannot be a league that the CM0102 database fills
          if (isClub && ref0 !== undefined && ref0 > 0 && clubs === 0) continue;
          usedExe[kind].add(row); if (kind !== "nation") usedPre[kind].add(row);
          let note = `the exe of this database looks for "${rows[row]}" in this place`;
          const ref = ref0;
          if (isClub && ref !== undefined && ref > 0 && (clubs! < ref * 0.5 || clubs! > ref * 2)) note += ` - check: ${clubs} clubs here, the CM0102 database has ${ref} in that league`;
          exePre.set(kind + ":" + low(alts[0]), { row, name: rows[row], clubs, note });
          dbExeInfo.matched++;
          break;
        }
      }
    }
  } catch { /* the exe is only a help */ }
  const scoredRows: Record<string, { row: number; score: number }[]> = {};
  for (const [kind, alts] of missingSlots) {
    const it = mk(kind, alts);
    items.push(it);
    if (exePre.has(kind + ":" + low(alts[0]))) {
      const e = exePre.get(kind + ":" + low(alts[0]))!;
      it.action = "rename"; it.target = { row: e.row, name: e.name, clubs: e.clubs }; it.score = 1; it.reason = e.note + (e.clubs ? `, ${e.clubs} clubs` : "");
      continue;
    }
    if (kind === "nation" && refNat.has(low(alts[0]))) { it.action = "add"; it.reason = "a new nation with its two national teams (senior and under-21), made like a small nation of the same continent; its name, short name and nationality come from the CM0102 database"; continue; }
    if (kind === "nation" && alts.some(a => low(a) === "holland")) {
      const r = nationName.findIndex(n => low(n) === "netherlands");
      if (r >= 0) { it.action = "rename"; it.target = { row: r, name: nationName[r] }; it.score = 1; it.reason = "CM0102Patcher's \"Update names\" calls Holland Netherlands: the same nation"; continue; }
    }
    if (kind === "comp" && ncPre.has(kind + ":" + low(alts[0]))) {
      const row = ncPre.get(kind + ":" + low(alts[0]))!, nm = have.comp[row];
      it.action = "rename"; it.target = { row, name: nm }; it.score = 1; it.reason = `the competition of national teams in the same place of the CM0102 database ("${nm}" here)`;
      continue;
    }
    if ((kind === "comp" || kind === "award") && preRow.has(kind + ":" + low(alts[0]))) {
      const row = preRow.get(kind + ":" + low(alts[0]))!, nm = rowsOf(kind)[row];
      let clubs: number | undefined;
      if (kind === "comp") { clubs = 0; for (let i = 0; i + CLUB <= clubB.length; i += CLUB) if (clubB.readInt32LE(i + 87) === row) clubs++; }
      it.action = "rename"; it.target = { row, name: nm, clubs }; it.score = 1; it.reason = `the name CM0102Patcher's "Update names" gave it ("${nm}")` + (clubs ? `, ${clubs} clubs` : "");
      continue;
    }
    if (kind === "nation" || kind === "continent") { it.reason = `no ${kind} of that name: the database has no row for it (cannot be added here)`; unresolved.push(`${kind} "${it.name}"`); continue; }
    if (kind === "colour") { it.action = "add"; it.reason = "new colour row"; continue; }
    if (kind === "club") continue;
    const nat = nationOfName(alts[0]); it.nation = nat >= 0 ? nationName[nat] : undefined;
    const rows = rowsOf(kind), w = words(alts[0]);
    const list: { row: number; score: number }[] = [];
    if (nat >= 0) rows.forEach((n, row) => {
      const lw = low(n);
      if (KEY_SETS[kind]?.has(lw) || CODE_SETS[kind]?.has(lw)) return;          // the game looks this one up by its own name
      if (usedPre[kind].has(row)) return;
      if (nationOfName(n) !== nat) return;
      if (kind === "comp" && compB.readInt32LE(row * COMP + 93) >= 0 && compB.readInt32LE(row * COMP + 93) !== nat) return;
      const s = similarity(w, words(n)); if (s > 0) list.push({ row, score: s });
    });
    list.sort((a, b) => b.score - a.score);
    scoredRows[it.id] = list;
    if (list.length) cands.push({ it, row: list[0].row, score: list[0].score });
    it.action = "add"; it.reason = nat >= 0 ? "no row of this nation has the same words: a new empty row" : "unknown nation: a new empty row";
  }
  // greedy: the best alike first; a row is taken once, and it must be clearly better than the next one
  cands.sort((a, b) => b.score - a.score);
  const usedRow = { comp: new Set<number>(), award: new Set<number>() };
  for (const c of cands) {
    const kind = c.it.kind as "comp" | "award", list = scoredRows[c.it.id].filter(x => !usedRow[kind].has(x.row));
    if (!list.length) continue;
    const best = list[0], second = list[1]?.score ?? 0;
    if (best.score < 0.7 || best.score - second < 0.1) continue;
    usedRow[kind].add(best.row);
    const nm = rowsOf(kind)[best.row];
    let clubs: number | undefined;
    if (kind === "comp") { clubs = 0; for (let i = 0; i + CLUB <= clubB.length; i += CLUB) if (clubB.readInt32LE(i + 87) === best.row) clubs++; }
    c.it.action = "rename"; c.it.target = { row: best.row, name: nm, clubs }; c.it.score = Math.round(best.score * 100) / 100;
    c.it.reason = `same thing as "${nm}" (${Math.round(best.score * 100)}% of the words, same nation)` + (clubs ? `, ${clubs} clubs` : "");
  }
  // Leagues of a nation that no name or word could match (Saturn: "Belgian Second Division" = "Belgian First Division B", "Spanish Second
  // Division B3" = "Spanish Segunda División B3", "Swedish Second Division North" = "Swedish Division 1 Norra"): the CM0102 database
  // tells how many clubs each of its competitions has and how strong it is; the database's own competitions of that nation that hold
  // clubs and are still unnamed for the exe are put in the same order of strength, and a pair is taken only when the club counts are alike.
  try {
    if (gameData && fs.existsSync(path.join(gameData, "club_comp.dat")) && fs.existsSync(path.join(gameData, "club.dat"))) {
      const gcc = fs.readFileSync(path.join(gameData, "club_comp.dat")), gcl = fs.readFileSync(path.join(gameData, "club.dat"));
      const refCnt = new Map<number, number>(); for (let i = 0; i + CLUB <= gcl.length; i += CLUB) { const v = gcl.readInt32LE(i + 87); refCnt.set(v, (refCnt.get(v) ?? 0) + 1); }
      const refInfo = new Map<string, { rep: number; clubs: number; nat: number }>();
      for (let i = 0; i + COMP <= gcc.length; i += COMP) refInfo.set(low(decodeText(gcc, i + 4, 51)), { rep: gcc.readInt16LE(i + 105), clubs: refCnt.get(i / COMP) ?? 0, nat: gcc.readInt32LE(i + 93) });
      const myCnt = new Map<number, number>(); for (let i = 0; i + CLUB <= clubB.length; i += CLUB) { const v = clubB.readInt32LE(i + 87); myCnt.set(v, (myCnt.get(v) ?? 0) + 1); }
      const nRows = compB.length / COMP;
      const usedRows = new Set<number>(); for (const it of items) if (it.kind === "comp" && it.action === "rename" && it.target) usedRows.add(it.target.row);
      const isLeague = (n: string) => !/\b(cup|trophy|shield|super|champions|trophée|supercup|supercopa)\b/i.test(n);
      for (const nat of new Set(items.filter(i => i.kind === "comp" && i.action === "add" && i.nation).map(i => i.nation!))) {
        const natId = nationName.indexOf(nat);
        const needs = items.filter(i => i.kind === "comp" && i.action === "add" && i.nation === nat && isLeague(i.alts[0]))
          .map(i => ({ it: i, ref: i.alts.map(a => refInfo.get(low(a))).find(Boolean) })).filter(x => x.ref && x.ref.clubs > 0 && x.ref.nat >= 0)
          .sort((a, b) => b.ref!.rep - a.ref!.rep || b.ref!.clubs - a.ref!.clubs || a.it.name.localeCompare(b.it.name));
        if (!needs.length || natId < 0) continue;
        const cand: { row: number; rep: number; clubs: number }[] = [];
        for (let r = 0; r < nRows; r++) {
          if (usedRows.has(r) || compB.readInt32LE(r * COMP + 93) !== natId || (myCnt.get(r) ?? 0) < 6 || (myCnt.get(r) ?? 0) > 60) continue;
          const nm = have.comp[r]; if (KEY_SETS.comp?.has(low(nm)) || CODE_SETS.comp?.has(low(nm)) || !isLeague(nm)) continue;
          cand.push({ row: r, rep: compB.readInt16LE(r * COMP + 105), clubs: myCnt.get(r) ?? 0 });
        }
        cand.sort((a, b) => b.rep - a.rep || b.clubs - a.clubs || a.row - b.row);
        // only when the nation has at least as many such divisions as the exe asks for, and the weaker ones that stay are clearly weaker (a split into groups or a missing tier would mix them up)
        if (process.env.ADAPT_DEBUG) console.log("ORD", nat, needs.map(x => x.it.name + "[" + x.ref!.clubs + "/" + x.ref!.rep + "]").join(", "), "||", cand.map(c => have.comp[c.row] + "[" + c.clubs + "/" + c.rep + "]").join(", "));
        if (cand.length < needs.length || (cand.length > needs.length && cand[needs.length - 1].rep <= cand[needs.length].rep)) continue;
        cand.length = needs.length;
        if (!needs.every((x, k) => Math.abs(x.ref!.clubs - cand[k].clubs) <= Math.max(2, Math.round(x.ref!.clubs * 0.15)))) continue;
        needs.forEach((x, k) => {
          const nm = have.comp[cand[k].row]; usedRows.add(cand[k].row);
          x.it.action = "rename"; x.it.target = { row: cand[k].row, name: nm, clubs: cand[k].clubs }; x.it.score = 0.9;
          x.it.reason = `the ${k + 1}${k === 0 ? "st" : k === 1 ? "nd" : k === 2 ? "rd" : "th"} strongest division of ${nat} with about ${x.ref!.clubs} clubs (the CM0102 database has it so): "${nm}" has ${cand[k].clubs} clubs`;
        });
      }
    }
  } catch { /* the game's data is only a help */ }
  // Competitions in the same row as in the CM0102 database: old databases (1965 to 1999) keep the CM0102 order of competitions
  // ("European Cup" = "European Champions Cup" row 326, "Japan Soccer League Division 1" = "Japanese J-League 1" row 69), so the same row, the
  // same nation (or none) and some words alike is the same competition. (An empty "European Champions Cup" row next to the old
  // "European Cup" with its history stops a new game: world_club_cup..cpp 209; an empty J1 beside the real top division: jap_j1..cpp.)
  try {
    if (retro && gameData && fs.existsSync(path.join(gameData, "club_comp.dat")) && fs.existsSync(path.join(gameData, "nation.dat"))) {
      const gcc = fs.readFileSync(path.join(gameData, "club_comp.dat")), gnat = names(fs.readFileSync(path.join(gameData, "nation.dat")), NATION, 4, 51).map(low);
      const nRef = gcc.length / COMP, nMine = compB.length / COMP;
      const usedNow = new Set<number>(); for (const it of items) if (it.kind === "comp" && it.action === "rename" && it.target) usedNow.add(it.target.row);
      for (const it of items) {
        if (it.kind !== "comp" || it.action !== "add") continue;
        let refRow = -1;
        for (const a of it.alts) for (let r = 0; r < nRef && refRow < 0; r++) if (low(decodeText(gcc, r * COMP + 4, 51)) === low(a)) refRow = r;
        if (refRow < 0 || refRow >= nMine || usedNow.has(refRow) || usedRow.comp.has(refRow) || usedPre.comp.has(refRow)) continue;
        const nm = have.comp[refRow]; if (!nm || KEY_SETS.comp?.has(low(nm)) || CODE_SETS.comp?.has(low(nm))) continue;
        const gn = gcc.readInt32LE(refRow * COMP + 93), mn = compB.readInt32LE(refRow * COMP + 93);
        const gName = gn >= 0 ? gnat[gn] : "", mName = mn >= 0 ? low(nationName[mn] ?? "") : "";
        if (gName !== mName && !(gName === "holland" && mName === "netherlands") && !(gName === "netherlands" && mName === "holland")) continue;
        const sc = similarity(words(it.alts[0]), words(nm)); if (gn < 0 ? sc < 0.5 : (/\b(cup|trophy|shield|super|supercup)\b/i.test(it.alts[0]) !== /\b(cup|trophy|shield|super|supercup|supercopa|taça|coupe|pokal|supertaça|copa)\b/i.test(nm) || /\b(team|player|manager|young|top|goalscorer|goalkeeper)\b/i.test(nm))) continue;
        let clubs = 0; for (let i = 0; i + CLUB <= clubB.length; i += CLUB) if (clubB.readInt32LE(i + 87) === refRow) clubs++;
        usedNow.add(refRow); usedRow.comp.add(refRow);
        it.action = "rename"; it.target = { row: refRow, name: nm, clubs }; it.score = Math.round(sc * 100) / 100;
        it.reason = `same row of the CM0102 database and alike ("${nm}", ${Math.round(sc * 100)}% of the words)` + (clubs ? `, ${clubs} clubs` : "");
      }
    }
  } catch { /* the game's data is only a help */ }
  // clubs: an empty filler club of the nation the name belongs to
  const clubItems = items.filter(i => i.kind === "club");
  if (clubItems.length) {
    const cn = have.club, cw = cn.map(n => words(n.replace(/\bii\b/gi, "")));
    const empty = (row: number) => { const o = row * CLUB; for (const [off, c] of [[155, 6], [215, 50], [415, 5], [435, 7], [463, 3], [480, 20]] as [number, number][]) for (let j = 0; j < c; j++) if (clubB.readInt32LE(o + off + 4 * j) >= 0) return false; return true; };
    const used = new Set<number>();
    const refClubNation = new Map<string, string>();
    try {
      if (gameData && fs.existsSync(path.join(gameData, "club.dat")) && fs.existsSync(path.join(gameData, "nation.dat"))) {
        const gc = fs.readFileSync(path.join(gameData, "club.dat")), gn = names(fs.readFileSync(path.join(gameData, "nation.dat")), NATION, 4, 51);
        for (let i = 0; i + CLUB <= gc.length; i += CLUB) { const nn = gn[gc.readInt32LE(i + 83)]; if (nn) { const k = low(decodeText(gc, i + 4, 51)); refClubNation.set(k, low(nn)); const kk = k.replace(/[^a-z0-9]+/g, ""); if (kk && !refClubNation.has("~" + kk)) refClubNation.set("~" + kk, low(nn)); } }
      }
    } catch { /* the game's data is only a help */ }
    for (const it of clubItems) {
      // a reserve side the database knows under another marker ("Bayer 04 Leverkusen (A)" / "... U21" / "... Amateure"): it takes the name
      const rbs = it.alts.map(reserveBase).filter(Boolean);
      if (rbs.length) {
        const same = cn.map((_n, i) => i).filter(i => { const b = reserveBase(cn[i]); return b && rbs.includes(b) && !KEY_SETS.club?.has(low(cn[i])) && !CODE_SETS.club?.has(low(cn[i])) && !used.has(i); });
        if (same.length === 1) {
          const r0 = same[0]; used.add(r0);
          it.action = "rename"; it.target = { row: r0, name: cn[r0] }; it.score = 1; it.nation = nationName[clubB.readInt32LE(r0 * CLUB + 83)];
          it.reason = `the same reserve side as "${cn[r0]}" under another marker`;
          continue;
        }
      }
      // the same club under another spelling (accents, "BJK Besiktas" / "Besiktas"): the club itself takes the name
      const eq = clubCore(it.alts[0]);
      if (eq) {
        const same = cn.map((n, i) => i).filter(i => clubCore(cn[i]) === eq && !KEY_SETS.club?.has(low(cn[i])) && !CODE_SETS.club?.has(low(cn[i])) && !used.has(i));
        if (same.length === 1) {
          const r0 = same[0]; used.add(r0);
          it.action = "rename"; it.target = { row: r0, name: cn[r0] }; it.score = 1; it.nation = nationName[clubB.readInt32LE(r0 * CLUB + 83)];
          it.reason = `same club as "${cn[r0]}" under another spelling`;
          continue;
        }
      }
      const w = words(it.alts[0].replace(/\bii\b/gi, ""));
      let bi = -1, bs = 0; cn.forEach((n, i) => { const s = similarity(w, cw[i]); if (s > bs) { bs = s; bi = i; } });
      // the club may be in the CM 01/02 database (the game's own): its nation tells where the name belongs
      let nat0 = -1; const rn = refClubNation.get(low(it.alts[0])) ?? refClubNation.get("~" + low(it.alts[0]).replace(/[^a-z0-9]+/g, ""));
      if (rn) nat0 = nationName.findIndex(n => low(n) === rn);
      if (nat0 >= 0 && (bi < 0 || bs < 0.34 || clubB.readInt32LE(bi * CLUB + 83) !== nat0)) {
        bi = cn.findIndex((_n, i) => clubB.readInt32LE(i * CLUB + 83) === nat0); bs = 1;
        if (bi < 0) {                                              // the nation has no club in this database (Germany in 1965: West Germany played): a new empty club of the nation
          it.action = "add"; it.nation = nationName[nat0]; it.reason = `the CM0102 database has this club in ${nationName[nat0]}, which has no club here: a new empty club of ${nationName[nat0]} (no players, plays in no competition)`; continue;
        }
      }
      if (bi < 0 || bs < 0.34) { it.reason = "no club of the database is like this name (the exe looks for a club that this database does not have; choosing the CM0102 Data folder can help): CM Start Year's \"Fix names\" can point the exe at another club"; unresolved.push(`club "${it.name}"`); continue; }
      const nat = clubB.readInt32LE(bi * CLUB + 83);
      const fill: number[] = [];
      for (let r = 0; r < cn.length; r++) {
        if (used.has(r) || clubB.readInt32LE(r * CLUB + 83) !== nat || !empty(r) || clubB.readInt32LE(r * CLUB + 87) >= 0) continue;   // only clubs that play in no competition
        const lw = low(cn[r]); if (KEY_SETS.club?.has(lw) || CODE_SETS.club?.has(lw)) continue;
        fill.push(r);
      }
      const pref = fill.filter(r => /amateur|reserve|\bii\b|\bb\b/i.test(cn[r])), r = (pref.length ? pref : fill)[0];
      if (r === undefined) { it.action = "add"; it.nation = nationName[nat]; it.reason = `no free filler club in ${nationName[nat]}: a new empty club of ${nationName[nat]} (it has no players and plays in no competition)`; continue; }
      used.add(r);
      it.action = "filler"; it.target = { row: r, name: cn[r] }; it.nation = nationName[nat];
      it.reason = `an empty filler club of ${nationName[nat]} (like "${cn[bi]}") takes the name; it has no players`;
    }
  }
  // the text files of the game
  const text: AdaptTextFile[] = [];
  if (gameData && fs.existsSync(gameData)) {
    for (const f of fs.readdirSync(gameData)) {
      if (!/^(events_.*\.cfg|.*\.lng|language\.ldb|pundit\.cfg|savechip\.rgn)$/i.test(f)) continue;
      const sp = path.join(gameData, f), dp = path.join(dir, f);
      const size = fs.statSync(sp).size;
      if (!fs.existsSync(dp)) text.push({ file: f, bytes: size, status: "new" });
      else text.push({ file: f, bytes: size, status: fs.statSync(dp).size === size ? "same" : "copy" });
    }
  }
  const counts = { add: 0, rename: 0, filler: 0, cannot: 0 };
  for (const i of items) counts[i.action]++;
  // leagues the exe can switch off: playable when the database puts clubs into leagues of the nation
  const leagues: AdaptLeague[] = [];
  const perNation = new Map<number, number>();
  const withPeople = new Map<number, number>();   // clubs of the nation's leagues that have a squad (11 or more people in the 50 player places)
  for (let i = 0; i + CLUB <= clubB.length; i += CLUB) {
    const d = clubB.readInt32LE(i + 87);
    if (d >= 0 && d < compB.length / COMP) {
      const n = compB.readInt32LE(d * COMP + 93);
      if (n >= 0) { perNation.set(n, (perNation.get(n) ?? 0) + 1); let k = 0; for (let j = 0; j < 50; j++) if (clubB.readInt32LE(i + 215 + 4 * j) >= 0) k++; if (k >= 11) withPeople.set(n, (withPeople.get(n) ?? 0) + 1); }
    }
  }
  for (const nm of new Set([...ONOFF.map(x => x[2]).filter((x): x is string => !!x), "Australia"])) {   // Australia has no switch in the exe (the Big On-Off Switch has none either): it can only be hidden on the start screen
    const ni = nationName.findIndex(n => low(n) === low(nm) || (low(nm) === "holland" && low(n) === "netherlands")), clubs = ni >= 0 ? perNation.get(ni) ?? 0 : 0;
    // played when the database has clubs in its leagues; a database of a game that did not play the nation (CM 98/99: Greece, Russia, Turkey, Poland ...)
    // has the clubs but hardly any squads in them, and the exe's leagues cannot be made from those (old 1965-1980 databases are filled instead)
    const full = ni >= 0 ? withPeople.get(ni) ?? 0 : 0, ok = clubs >= 8 && (retro ? (full >= 1 || !/^(united states|usa)$/i.test(nm.trim())) : full >= 12);   // the MLS All-Star game (usa_mls_all_stars..cpp 476 / 545) needs real players in the first MLS clubs: a retro database with none cannot play the USA
    const old = playOld ? oldNations.find(x => low(x.main) === low(nm))?.old : undefined;
    leagues.push({ nation: nm, ...(old ? { old } : {}), clubs, withPeople: full, playable: ok, reason: ok ? "ok" : clubs === 0 ? "none" : clubs < 8 ? "few" : "nosquads", switches: ONOFF.filter(x => x[2] === nm).length });
  }
  const globals: AdaptGlobal[] = [];
  for (const it of items) {
    if (it.kind !== "comp" || it.action !== "add" || it.nation) continue;
    const alts = it.alts.map(low);
    for (const [label, rx] of GLOBAL_KEYS) if (alts.some(a => rx.test(a)) && ONOFF.some(x => x[1] === label) && !globals.some(g => g.label === label)) globals.push({ label, name: it.name });
  }
  return { dir, leagues, globals, items, keys, missing: items.length, unresolved, text, blockers, counts, retro, oldNations, playOld, places: retro && gameData ? places0 : [], ...(dbExeInfo ? { dbExe: dbExeInfo } : {}) };
}

// ---- the result ---------------------------------------------------------------------------------------------------------------
/** choices: item id -> true/false (rename / filler on or off); an item that is turned off becomes a new empty row (rename) or is left alone (filler) */
export function adaptApply(dir: string, outDir: string, choices: Record<string, boolean>, opts: { gameData?: string; /** the exe of the database whose names are read ("" = none, undefined = the one next to the folder) */ dbExe?: string; full?: boolean; text?: boolean; moveClubs?: boolean; exe?: string; leaguesOff?: string[]; compsOff?: string[]; hideLeagues?: boolean; /** with an exe: a league the exe needs that cannot be filled is switched off (the Big On-Off Switch place of that league) instead of getting empty clubs */ offShort?: boolean; /** with an exe: the nations, competitions and awards keep the database's own names; the exe is changed to look for them */ keepNames?: boolean; /** old databases: West Germany and the Soviet Union play in the leagues of Germany and Russia. With an exe they keep their names (the exe looks for them), without one they are called Germany and Russia */ playOld?: boolean; /** with an exe: nations of plan.places that take their place */ places?: string[]; /** old databases: deal the clubs into the league places of the clean exe by nation (default on) */ reslot?: boolean } = {}): AdaptResult {
  if (path.resolve(outDir) === path.resolve(dir)) throw new CMError("the result goes to another folder: the database itself is never changed here");
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) throw new CMError(`${outDir} is not empty: choose a new or empty folder`);
  const plan = adaptPlan(dir, opts.gameData, opts.dbExe, opts.playOld);
  if (plan.blockers.length) throw new CMError(plan.blockers.join("; "));
  const F: Record<string, Buffer> = {};
  const ixB = Buffer.from(rd(dir, "index.dat"));
  for (const f of ["colour.dat", "club_comp.dat", "nation_comp.dat", "staff_comp.dat", "club.dat", "nat_club.dat", "club_comp_history.dat", "nation_comp_history.dat", "nation.dat"]) F[f] = Buffer.from(rd(dir, f));
  const changed = new Set<string>(["index.dat"]);
  const report: string[] = [];
  { const cl = countedClubs(readIndex(ixB), F["club.dat"]); if (cl.length !== F["club.dat"].length) { report.push(`club.dat holds ${(F["club.dat"].length - cl.length) / CLUB} row(s) after the ${cl.length / CLUB} clubs that index.dat counts: they are not clubs and are left out`); F["club.dat"] = Buffer.from(cl); changed.add("club.dat"); } }
  const set = (b: Buffer, o: number, v: string, n: number) => encodeText(v, n).copy(b, o);
  // West Germany and the Soviet Union take the place of the modern nation (the texts of the two rows change place before anything else looks at them)
  const played = plan.playOld ? plan.oldNations : [], oldTexts = played.flatMap(x => [x.mainRow, x.oldRow]).map(r => ({ o: r * NATION + TXT, txt: Buffer.from(F["nation.dat"].subarray(r * NATION + TXT, r * NATION + TXT_END)) }));
  let oldNamed = false;   // the exe looks for the old names, so the rows get their own texts back at the end
  if (played.length) { exchangeOldNations(F["nation.dat"], played, refNations(opts.gameData)); changed.add("nation.dat"); for (const x of played) report.push(`OLD NATION: ${x.old} (${x.clubs} clubs with players) plays in the leagues of ${x.main}`); }
  const newComps: Buffer[] = [], newAwards: Buffer[] = [], newColours: Buffer[] = [];
  const nationality = names(F["nation.dat"], NATION, 87, 26).map(plain), nationName = names(F["nation.dat"], NATION, 4, 51);
  const nationOf = (s: string): number => { const t = plain(s); let best = -1, bl = 0; for (let i = 0; i < nationality.length; i++) { const a = nationality[i]; if (a && (t.startsWith(a + " ") || t === a) && a.length > bl) { best = i; bl = a.length; } } if (best < 0 && t.startsWith("korean ")) best = nationName.findIndex(n => low(n) === "south korea"); if (best < 0 && t.startsWith("irish ")) best = nationName.findIndex(n => low(n) === "republic of ireland"); return best; };
  const M0 = F["club_comp.dat"].length / COMP, NC = F["nation_comp.dat"].length / COMP, A0 = F["staff_comp.dat"].length / AWARD, C0 = F["colour.dat"].length / COLOUR;
  const compRows = () => { const out: Buffer[] = []; for (let i = 0; i < M0; i++) out.push(F["club_comp.dat"].subarray(i * COMP, (i + 1) * COMP)); return out; };
  const awardRows = () => { const out: Buffer[] = []; for (let i = 0; i < A0; i++) out.push(F["staff_comp.dat"].subarray(i * AWARD, (i + 1) * AWARD)); return out; };
  const cRows = compRows(), aRows = awardRows();
  let renamed = 0, fillers = 0, moved = 0;
  const places = opts.exe && opts.gameData ? plan.places.filter(x => (opts.places ?? []).some(n => low(n) === low(x.nation))) : [], placeSlots = places.map(x => x.slot), isSlot = (n: string) => placeSlots.some(x => low(x) === low(n));
  const leaguesOff = (opts.leaguesOff ?? []).filter(n => !isSlot(n));   // these leagues are played, by another nation
  const newNations: AdaptItem[] = [], newClubs: AdaptItem[] = [];
  const newMeta: { id: number; nat: number; name: string }[] = [];
  // renames that keep-names mode puts back at the end (the exe then looks for the database's own names)
  const keepList: { file: string; off: number; len: number; orig: Buffer; kind: string; clean: string; db: string; done?: boolean }[] = [];
  const keepTrack = (file: string, off: number, len: number, kind: string, clean: string, db: string) => { if (opts.keepNames && opts.exe && !(kind !== "nation" && (isPlaceName(placeSlots, clean) || isGivenName(placeSlots, db)))) keepList.push({ file, off, len, orig: Buffer.from(F[file].subarray(off, off + len)), kind, clean, db }); };
  for (const it of plan.items) {
    const wantRename = it.action === "rename" && choices[it.id] !== false, wantFiller = it.action === "filler" && choices[it.id] !== false;
    if (wantRename && it.target && it.kind === "club") {
      const o = it.target.row * CLUB; set(F["club.dat"], o + 4, it.name, 51); set(F["club.dat"], o + 56, it.name.slice(0, 25), 26); changed.add("club.dat"); renamed++;
      report.push(`RENAMED club: "${it.target.name}" -> "${it.name}" (${it.reason})`);
      continue;
    }
    if (wantRename && it.target && it.kind === "nation") {
      const o = it.target.row * NATION;
      keepTrack("nation.dat", o + 4, 78, "nation", it.name, it.target.name);
      set(F["nation.dat"], o + 4, it.name, 51); if (low(decodeText(F["nation.dat"], o + 56, 26)) === low(it.target.name)) set(F["nation.dat"], o + 56, it.name.slice(0, 25), 26);
      changed.add("nation.dat"); renamed++; report.push(`RENAMED nation: "${it.target.name}" -> "${it.name}" (${it.reason})`);
      continue;
    }
    if (wantRename && it.target) {
      const nat = it.kind === "comp" && it.target.row >= M0, file = it.kind === "comp" ? (nat ? "nation_comp.dat" : "club_comp.dat") : "staff_comp.dat";
      const b = F[file], size = it.kind === "comp" ? COMP : AWARD;
      keepTrack(file, (nat ? it.target.row - M0 : it.target.row) * size + 4, 51, it.kind, it.name, it.target.name);
      set(b, (nat ? it.target.row - M0 : it.target.row) * size + 4, it.name, 51); changed.add(file); renamed++;
      report.push(`RENAMED ${it.kind}: "${it.target.name}" -> "${it.name}" (${it.reason})`);
      continue;
    }
    if (wantFiller && it.target) {
      const o = it.target.row * CLUB; set(F["club.dat"], o + 4, it.name, 51); set(F["club.dat"], o + 56, it.name.slice(0, 25), 26); changed.add("club.dat"); fillers++;
      report.push(`RENAMED club: "${it.target.name}" -> "${it.name}" (${it.reason})`);
      continue;
    }
    if (it.kind === "club" && it.action === "add") { if (choices[it.id] !== false) newClubs.push(it); else report.push(`LEFT club "${it.name}": ${it.reason}`); continue; }
    if (it.action === "filler" || it.action === "cannot" || (it.kind === "club" && it.action === "rename")) { report.push(`LEFT ${it.kind} "${it.name}": ${it.reason}`); continue; }
    if (it.kind === "nation") { if (it.action === "add" && choices[it.id] !== false) newNations.push(it); else report.push(`LEFT nation "${it.name}": ${it.reason}`); continue; }
    // a new empty row (also a rename that the user turned off)
    let nat = nationOf(it.name);
    // old databases: "Germany" of 1970 has East and West German nationalities, so "German Second Division" belongs to no nation by its words; the CM0102 row says which
    if (nat < 0 && plan.retro && it.kind === "comp" && opts.gameData) {
      try {
        const gcc = fs.readFileSync(path.join(opts.gameData, "club_comp.dat")), gnn = names(fs.readFileSync(path.join(opts.gameData, "nation.dat")), NATION, 4, 51);
        for (let r = 0; r * COMP + COMP <= gcc.length && nat < 0; r++) if (low(decodeText(gcc, r * COMP + 4, 51)) === low(it.name)) { const gi = gcc.readInt32LE(r * COMP + 93); if (gi >= 0) nat = nationName.findIndex(n => low(n) === low(gnn[gi] ?? "") || (low(n) === "netherlands" && low(gnn[gi] ?? "") === "holland") || (low(n) === "holland" && low(gnn[gi] ?? "") === "netherlands")); }
      } catch { /* the game's data is only a help */ }
    }
    if (it.kind === "colour") {
      const t = Buffer.from(F["colour.dat"].subarray((C0 - 1) * COLOUR, C0 * COLOUR)); t.writeInt32LE(C0 + newColours.length, 0); set(t, 4, it.name, 51); newColours.push(t); report.push(`ADDED colour "${it.name}"`);
    } else if (it.kind === "award") {
      const sfx = (() => { const w = it.name.split(/\s+/); for (const L of [4, 3, 2, 1]) { const s = low(w.slice(-L).join(" ")); const m = aRows.map((r, i) => [r, i] as [Buffer, number]).filter(([r]) => low(decodeText(r, 4, 51)).endsWith(s)); if (m.length) return m; } return [] as [Buffer, number][]; })();
      const pref = sfx.filter(([r]) => nat >= 0 && r.readInt32LE(87) === nat);
      const base = (pref[0] ?? sfx[0])?.[0] ?? aRows[0];
      const t = Buffer.from(base); t.writeInt32LE(A0 + newAwards.length, 0); set(t, 4, it.name, 51);
      if (nat >= 0) { t.writeInt32LE(nat, 87); t.writeInt32LE(F["nation.dat"].readInt32LE(nat * NATION + 113), 83); }
      newAwards.push(t); report.push(`ADDED award "${it.name}"` + (nat >= 0 ? ` (${nationName[nat]})` : ""));
    } else if (it.kind === "comp") {
      let pool = nat >= 0 ? cRows.filter(r => r.readInt32LE(93) === nat) : [];
      if (!pool.length) pool = cRows.filter(r => r.readInt32LE(93) < 0);
      if (!pool.length) pool = cRows;
      const cup = /\bcup\b/i.test(it.name), pool2 = pool.filter(r => /\bcup\b/i.test(decodeText(r, 4, 51)) === cup);
      const t = Buffer.from((pool2.length ? pool2 : pool)[0]); t.writeInt32LE(M0 + newComps.length, 0); set(t, 4, it.name, 51);
      let short = it.name; const a = nat >= 0 ? nationality[nat] : ""; if (a && plain(short).startsWith(a + " ")) short = short.slice(a.length + 1);
      set(t, 56, short.slice(0, 25), 26);
      if (nat >= 0) { t.writeInt32LE(nat, 93); t.writeInt32LE(F["nation.dat"].readInt32LE(nat * NATION + 113), 89); }
      newMeta.push({ id: M0 + newComps.length, nat, name: it.name });
      newComps.push(t); report.push(`ADDED competition "${it.name}"` + (nat >= 0 ? ` (${nationName[nat]})` : ""));
    }
  }
  const SH = newComps.length, ids = new Set<number>();
  if (newColours.length) { F["colour.dat"] = Buffer.concat([F["colour.dat"], ...newColours]); changed.add("colour.dat"); }
  if (newAwards.length) { F["staff_comp.dat"] = Buffer.concat([F["staff_comp.dat"], ...newAwards]); changed.add("staff_comp.dat"); }
  if (SH) {
    const lo = M0, hi = M0 + NC, sh = (v: number) => v >= lo && v < hi ? v + SH : v;
    F["club_comp.dat"] = Buffer.concat([F["club_comp.dat"], ...newComps]);
    for (let i = 0; i < NC; i++) F["nation_comp.dat"].writeInt32LE(sh(F["nation_comp.dat"].readInt32LE(i * COMP)), i * COMP);
    for (const p of placesTo("comp")) moveLinks(F[p.file], p, sh);   // divisions of the clubs, competitions of the histories
    for (const f of ["club_comp.dat", "nation_comp.dat", "club.dat", "nat_club.dat", "club_comp_history.dat", "nation_comp_history.dat"]) changed.add(f);
    report.push(`The ${NC} national competitions moved up by ${SH} ids (nation_comp.dat, club.dat, nat_club.dat, both comp history files).`);
  }
  // new clubs: rows at the end of club.dat; the national teams (nat_club.dat) follow the clubs, so their ids move up
  /** national teams from id `from` on got `by` higher ids: everything that names a national team follows. Returns how many references moved. */
  const shiftTeams = (from: number, by: number): number => {
    const end = F["club.dat"].length / CLUB + F["nat_club.dat"].length / CLUB;
    let total = 0;
    const move = (file: string, start: number, count: number, size: number, offs: number[]) => {
      const b = F[file] ?? (fs.existsSync(path.join(dir, file)) ? F[file] = Buffer.from(rd(dir, file)) : null); if (!b) return;
      let n = 0;
      for (let i = 0; i < count && start + (i + 1) * size <= b.length; i++) for (const o of offs) { const p = start + i * size + o, v = b.readInt32LE(p); if (v >= from && v < end) { b.writeInt32LE(v + by, p); n++; } }
      if (n) { changed.add(file); total += n; }
    };
    for (const p of placesTo("club")) move(p.file, 0, Infinity, p.size, p.at);   // winners, rivals, careers
    const ix = readIndex(ixB), staff = ix.find(e => e.tid === S.T_STAFF), prefs = ix.find(e => e.tid === S.T_PREFS);
    if (staff) for (const p of staffParts("club", ixB.readInt32LE(HDR + staff.pos * ENT + 63) === 2 ? "v2" : "v1", { nStaff: staff.count, npOff: 0, nNp: 0, pfOff: prefs?.off ?? 0, nPf: prefs?.count ?? 0 })) move("staff.dat", p.start, p.rows, p.place.size, p.place.at);
    return total;
  };
  let clubsAdded = 0;
  const shortOffLabels: string[] = [];   // leagues switched off instead of filled (opts.offShort)
  const addNewClubs = (list: { name: string; nation?: string }[]): number => {
    let added = 0;
    const cb = F["club.dat"], nDom0 = cb.length / CLUB, nNat0 = F["nat_club.dat"].length / CLUB, rows: Buffer[] = [];
    for (const it of list) {
      const nat = nationName.findIndex(n => n === it.nation);
      let tpl = -1, any = -1;
      for (let r = 0; r < nDom0 && tpl < 0; r++) {
        if (cb.readInt32LE(r * CLUB + 83) !== nat) continue;
        if (any < 0) any = r;
        if (cb.readInt32LE(r * CLUB + 87) < 0) tpl = r;
      }
      if (tpl < 0) tpl = any;
      const foreign = tpl < 0 && nDom0 > 0;
      if (foreign) tpl = 0;                      // a nation with no club: the row of any club, with this nation
      if (tpl < 0) { report.push(`LEFT club "${it.name}": no club of ${it.nation} to copy the row from`); continue; }
      const t = Buffer.from(cb.subarray(tpl * CLUB, (tpl + 1) * CLUB));
      t.writeInt32LE(nDom0 + rows.length, 0); set(t, 4, it.name, 51); set(t, 56, it.name.slice(0, 25), 26);
      for (const [off, n] of [[155, 6], [191, 1], [195, 3], [207, 1], [211, 1], [215, 50], [415, 5], [435, 7], [463, 3], [480, 20]] as [number, number][]) for (let k = 0; k < n; k++) t.writeInt32LE(-1, off + 4 * k);   // nobody works at the club
      t.writeInt32LE(-2, 87); t.writeInt32LE(-2, 91); t.writeInt32LE(nat, 83);
      { const nb2 = F["nation.dat"], o2 = nat * NATION + 134; nb2.writeUInt16LE(nb2.readUInt16LE(o2) + 1, o2); changed.add("nation.dat"); }   // the nation counts its clubs
      rows.push(t); report.push(`ADDED club "${it.name}" (${it.nation}, row ${nDom0 + rows.length - 1}, like "${decodeText(cb, tpl * CLUB + 4, 51)}" without people)`);
    }
    const c = rows.length;
    if (c) {
      const refs = shiftTeams(nDom0, c), nb = F["nat_club.dat"];
      for (let i = 0; i < nNat0; i++) nb.writeInt32LE(nDom0 + c + i, i * CLUB);
      F["club.dat"] = Buffer.concat([cb, ...rows]);
      for (const f of ["club.dat", "nat_club.dat", "nation_comp_history.dat"]) changed.add(f);
      clubsAdded += c; added = c;
      report.push(`${c} club${c > 1 ? "s" : ""} added: the national teams (nat_club.dat) moved up by ${c} ids, and the ${refs} places that name a national team (players and staff of the national teams, winners, rivals) follow.`);
    }
      return added;
  };
  if (newClubs.length) addNewClubs(newClubs);
  // new nations: a nation row, and a senior and an under-21 team in nat_club.dat (the under-21 teams follow the senior ones: their ids move up)
  let nationsAdded = 0;
  if (newNations.length) {
    const ref = refNations(opts.gameData), nb = F["nation.dat"], N0 = nb.length / NATION, K = newNations.length;
    const nDom = F["club.dat"].length / CLUB, nc = F["nat_club.dat"];
    if (nc.length / CLUB !== 2 * N0) throw new CMError("nat_club.dat does not hold two teams per nation: nations cannot be added to this database");
    const rows: Buffer[] = [], seniors: Buffer[] = [], u21s: Buffer[] = [];
    const clear = (r: Buffer) => { for (let k = 0; k < 71; k++) r.writeInt32LE(-1, 191 + 4 * k); for (let k = 0; k < 3; k++) { r.writeInt32LE(-1, 155 + 4 * k); r.writeInt32LE(-1, 167 + 4 * k); } };
    newNations.forEach((it, j) => {
      const g = ref.get(low(it.alts[0]))!, cont = g[113];
      let best = -1, bs = 1e9;
      for (let n = 0; n < N0; n++) { if (nb[n * NATION + 113] !== cont) continue; const sc = nb.readInt32LE(n * NATION + 136) + nb.readUInt16LE(n * NATION + 134) * 100; if (sc >= 0 && sc < bs) { bs = sc; best = n; } }
      if (best < 0) { report.push(`LEFT nation "${it.name}": no nation of the same continent to copy from`); return; }
      const r = Buffer.from(nb.subarray(best * NATION, (best + 1) * NATION));
      r.writeInt32LE(N0 + rows.length, 0);
      g.copy(r, 4, 4, 56); g.copy(r, 56, 56, 82); g.copy(r, 83, 83, 87); g.copy(r, 87, 87, 113);
      r.writeUInt16LE(0, 134); r.writeInt32LE(0, 136);
      for (const o of [272, 276, 280]) r.writeInt32LE(-2, o);
      const sN = Buffer.from(nc.subarray(best * CLUB, (best + 1) * CLUB)), uN = Buffer.from(nc.subarray((N0 + best) * CLUB, (N0 + best + 1) * CLUB));
      for (const t of [sN, uN]) { set(t, 4, it.name, 51); set(t, 56, it.name.slice(0, 25), 26); t.writeInt32LE(N0 + rows.length, 83); clear(t); }
      rows.push(r); seniors.push(sN); u21s.push(uN);
      report.push(`ADDED nation "${it.name}" (index ${N0 + rows.length - 1}, like ${decodeText(nb, best * NATION + 4, 51)}) with its senior and under-21 team`);
    });
    const k = rows.length;
    if (k) {
      const refs = shiftTeams(nDom + N0, k);
      const oldS = nc.subarray(0, N0 * CLUB), oldU = Buffer.from(nc.subarray(N0 * CLUB));
      for (let i = 0; i < N0; i++) oldU.writeInt32LE(nDom + N0 + k + i, i * CLUB);        // the under-21 teams move up by the number of new senior teams
      seniors.forEach((t, j) => t.writeInt32LE(nDom + N0 + j, 0));
      u21s.forEach((t, j) => t.writeInt32LE(nDom + N0 + k + N0 + j, 0));
      F["nat_club.dat"] = Buffer.concat([oldS, ...seniors, oldU, ...u21s]);
      F["nation.dat"] = Buffer.concat([nb, ...rows]);
      changed.add("nat_club.dat"); changed.add("nation.dat"); nationsAdded = k;
      report.push(`${k} nation${k > 1 ? "s" : ""} added: the under-21 teams of the old nations moved up by ${k} ids (nat_club.dat), and the ${refs} places that name them follow.`);
    }
  }
  // clubs of a nation that sit in the shared leagues of the old game ("A Premier Division", "A Lower Division": no nation) go into the nation's own new leagues
  if (opts.moveClubs !== false && SH) {
    const rankOf = (n: string): number => {
      const w = plain(n).replace(/^(finnish|irish|northern irish|polish|greek|croatian|turkish|russian|welsh|brazilian|korean|italian|australian)\s+/, "");
      if (/\bcup\b|shield|group|north|south|east|west|central|\/|\bg\d\b|category|tournement|championship/.test(w)) return 0;
      if (/^(league )?premier (division|league)$|^national a division$|^a1 division$/.test(w)) return 1;
      if (/^(league )?first division$|^national b division$/.test(w)) return 2;
      if (/^(league )?second division$/.test(w)) return 3;
      if (/lower division$/.test(w)) return 9;
      return 0;
    };
    const cb = F["club.dat"], cc = F["club_comp.dat"];
    const offSet = new Set([...(opts.exe ? leaguesOff : []), ...placeSlots].map(low));
    for (const nat of new Set(newMeta.map(x => x.nat).filter(n => n >= 0))) {
      if (offSet.has(low(nationName[nat]))) continue;                                    // its leagues are switched off in the exe: no need to fill them
      const tiers = newMeta.filter(x => x.nat === nat && rankOf(x.name) > 0).sort((a, b) => rankOf(a.name) - rankOf(b.name));
      if (!tiers.length) continue;
      const groups = new Map<number, number[]>();
      for (let r = 0; r * CLUB < cb.length; r++) {
        if (cb.readInt32LE(r * CLUB + 83) !== nat) continue;
        const d = cb.readInt32LE(r * CLUB + 87);
        if (d < 0 || d >= M0 || cc.readInt32LE(d * COMP + 93) >= 0) continue;           // only the shared leagues (no nation)
        if (!/division|league/i.test(decodeText(cc, d * COMP + 4, 51)) || /cup|international|qualif/i.test(decodeText(cc, d * COMP + 4, 51))) continue;
        (groups.get(d) ?? groups.set(d, []).get(d)!).push(r);
      }
      const gs = [...groups.keys()].sort((a, b) => cc.readInt16LE(b * COMP + 105) - cc.readInt16LE(a * COMP + 105));
      if (!gs.length) continue;
      const lowerTier = tiers.find(x => rankOf(x.name) === 9), upper = tiers.filter(x => rankOf(x.name) !== 9);
      gs.forEach((g, i) => {
        const tgt = i === gs.length - 1 && gs.length > 1 ? (lowerTier ?? upper[Math.min(i, upper.length - 1)]) : upper[Math.min(i, upper.length - 1)] ?? lowerTier;
        if (!tgt || !minClubs(tgt.name)) return;                                          // a league the exe fills itself with no clubs (Croatian Second Division, Finnish First Division) must stay empty: clubs in it give comp_stats..cpp 1664
        for (const r of groups.get(g)!) {
          cb.writeInt32LE(tgt.id, r * CLUB + 87);
          if (cb.readInt32LE(r * CLUB + 91) === g) cb.writeInt32LE(tgt.id, r * CLUB + 91);
          moved++;
        }
        report.push(`MOVED ${groups.get(g)!.length} ${nationName[nat]} clubs from the shared league "${decodeText(cc, g * COMP + 4, 51)}" into "${tgt.name}"`);
      });
    }
    if (moved) changed.add("club.dat");
  }
  // The exe's own competition "Reserve" (a shared league of reserve sides): Saturn v1-v3 keep 22 clubs in it and the exe copes, from v4 on it holds
  // 45 to 215 (foreign reserve sides, U23 sides). The exe's club lists for it are not made for that and give a missing club
  // (comp_stats..cpp 1664 while "Initialising game data"). The clubs over the first 22 go to the shared "A Lower Division".
  {
    const cc = F["club_comp.dat"], cb = F["club.dat"], RES_MAX = 22;
    const rowOf = (n: string) => { for (let i = 0; i + COMP <= cc.length; i += COMP) if (decodeText(cc, i + 4, 51).trim() === n) return i / COMP; return -1; };
    const res = rowOf("Reserve"), low2 = rowOf("A Lower Division");
    if (res >= 0 && low2 >= 0) {
      const inRes: number[] = [];
      for (let r = 0; r * CLUB + CLUB <= cb.length; r++) if (cb.readInt32LE(r * CLUB + 87) === res) inRes.push(r);
      if (inRes.length > RES_MAX) {
        const out = inRes.slice(RES_MAX);
        for (const r of out) { cb.writeInt32LE(low2, r * CLUB + 87); if (cb.readInt32LE(r * CLUB + 91) === res) cb.writeInt32LE(low2, r * CLUB + 91); }
        changed.add("club.dat");
        report.push(`MOVED ${out.length} reserve sides from "Reserve" (${inRes.length} clubs) into "A Lower Division": the exe's "Reserve" league copes with ${RES_MAX}`);
      }
    }
  }
  // old databases: the clubs go into the league places of the clean exe by nation (reslot.ts); the maker's league slots are not the exe's
  if (plan.retro && opts.reslot !== false && opts.gameData) {
    const offN2 = new Set([...(opts.exe ? leaguesOff : []), ...placeSlots].map(low)), pl = new Map(plan.leagues.map(l => [low(l.nation), l]));
    const r = reslot({ F, gameData: opts.gameData, report, changed, nationName, addNewClubs, dir, skip: new Set(["brazil", "usa", "united states"]),
      playable: n => { const l = pl.get(low(n)); return !!l && (l.playable || l.reason === "nosquads") && !offN2.has(low(n)); } });
    report.push(`RESLOT done: ${r.nations} nations, ${r.assigned} clubs placed, ${r.fillers} new clubs, ${r.cleared} clubs left slots of other nations`);
  }
  // Divisions that have fewer clubs than the exe's league needs ("French National: 18 clubs, the game needs 20": the exe stops with
  // comp_util..cpp 241 or the like): a free club of the nation that plays in no competition and has no people comes in, else a new empty club
  {
    const cc = F["club_comp.dat"], okN = new Set(plan.leagues.filter(l => l.playable || l.reason === "nosquads").map(l => low(l.nation))), offN = new Set([...(opts.exe ? leaguesOff : []), ...placeSlots].map(low)), swN = new Set(plan.leagues.map(l => low(l.nation)));
    const isEmpty = (cb: Buffer, row: number) => { const o = row * CLUB; for (const [off, c] of [[155, 6], [215, 50], [415, 5], [435, 7], [463, 3], [480, 20]] as [number, number][]) for (let j = 0; j < c; j++) if (cb.readInt32LE(o + off + 4 * j) >= 0) return false; return true; };
    const wantNew: { name: string; nation: string; div: number }[] = [];
    // the CM0102 database says how many clubs each of its leagues has: a playable nation's league with fewer is filled up to that
    // (Saturn v4: "Portuguese Third Division" 93 against 94)
    const refCnt = new Map<string, number>(), oldNameOf = new Map<string, string>();
    for (const [o, n] of UPDATE_NAMES.comp) oldNameOf.set(low(n), o);   // "English National League North" is "English Northern Premier League Premier Division" in the CM0102 database
    if (opts.gameData && fs.existsSync(path.join(opts.gameData, "club.dat")) && fs.existsSync(path.join(opts.gameData, "club_comp.dat"))) {
      const rc = fs.readFileSync(path.join(opts.gameData, "club.dat")), rcc = fs.readFileSync(path.join(opts.gameData, "club_comp.dat")), rn = new Map<number, number>();
      for (let r = 0; r * CLUB + CLUB <= rc.length; r++) { const d = rc.readInt32LE(r * CLUB + 87); if (d >= 0) rn.set(d, (rn.get(d) ?? 0) + 1); }
      for (const [d, n] of rn) if (rcc.readInt32LE(d * COMP + 93) >= 0) refCnt.set(low(decodeText(rcc, d * COMP + 4, 51).trim()), n);
    }
    const cb0 = F["club.dat"], nDomNow = cb0.length / CLUB, cnt = new Map<number, number>();
    for (let r = 0; r < nDomNow; r++) { const d = cb0.readInt32LE(r * CLUB + 87); if (d >= 0) cnt.set(d, (cnt.get(d) ?? 0) + 1); }
    const clubNm = (r: number) => decodeText(cb0, r * CLUB + 4, 51);
    for (let d = 0; d * COMP + COMP <= cc.length; d++) if (!cnt.has(d) && cc.readInt32LE(d * COMP + 93) >= 0 && /^japanese (administrative division|university league)$/i.test(decodeText(cc, d * COMP + 4, 51).trim())) cnt.set(d, 0);   // an empty league with a size the exe insists on (Japanese Administrative Division 47)
    // old databases (1965 to 1980): the exe's own league names are EMPTY there (the real clubs sit in leagues with other names: 1970 "English First
    // Division" is the top league, the exe's "English Premier Division" is empty), and an empty league of a nation that is played stops the new game
    // (eng_prm..cpp 84, den_prm..cpp 87, swe_first..cpp 81 ...): every key league the CM0102 database fills gets its clubs
    if (plan.retro) for (let d = 0; d * COMP + COMP <= cc.length; d++) { const dn0 = decodeText(cc, d * COMP + 4, 51).trim(); if (!cnt.has(d) && cc.readInt32LE(d * COMP + 93) >= 0 && !/lower division$/i.test(dn0) && (refCnt.get(low(dn0)) ?? 0) > 0) cnt.set(d, 0); }
    for (const [d, n] of [...cnt].sort((a, b) => a[0] - b[0])) {
      const dn = decodeText(cc, d * COMP + 4, 51).trim(), nat = cc.readInt32LE(d * COMP + 93), min = Math.max(minClubs(dn), /lower division$/i.test(dn) ? 0 : refCnt.get(low(dn)) ?? refCnt.get(low(oldNameOf.get(low(dn)) ?? "")) ?? 0);
      if (!min || n >= min || nat < 0 || offN.has(low(nationName[nat] ?? "")) || (swN.has(low(nationName[nat] ?? "")) ? !okN.has(low(nationName[nat] ?? "")) : low(nationName[nat] ?? "") !== "australia")) continue;   // nations with no exe switch: only Australia (aus_nsl..cpp 77 / 594 need the 13 clubs of its league)
      if (opts.offShort && opts.exe) {
        const key = (t: string) => low(t).replace(/\(.*?\)/g, "").replace(/\b(division|league)\b/g, "").replace(/[^a-z0-9]+/g, "");
        const hit = ONOFF.find(x => x[2] && key(x[1]) === key(dn) && low(x[2]) === low(nationName[nat] ?? ""));
        if (hit) { shortOffLabels.push(hit[1]); report.push(`SWITCHED OFF league "${dn}" (${nationName[nat]}): ${n} clubs, the exe needs ${min}; instead of empty clubs its place "${hit[1]}" of the Big On-Off Switch is switched off`); continue; }
      }
      let need = min - n; const got: string[] = [];
      for (let r = 0; r < nDomNow && need > 0; r++) {
        if (cb0.readInt32LE(r * CLUB + 83) !== nat || cb0.readInt32LE(r * CLUB + 87) >= 0 || !isEmpty(cb0, r)) continue;
        const lw = low(clubNm(r)); if (KEY_SETS.club?.has(lw) || CODE_SETS.club?.has(lw)) continue;
        cb0.writeInt32LE(d, r * CLUB + 87); if (cb0.readInt32LE(r * CLUB + 91) < 0) cb0.writeInt32LE(d, r * CLUB + 91);
        got.push(clubNm(r)); need--; changed.add("club.dat");
      }
      if (got.length) report.push(`FILLED "${dn}" (${nationName[nat]}) up to its size with ${got.length} free club${got.length > 1 ? "s" : ""}: ${got.join(", ")}`);
      for (let k = 0; k < need; k++) wantNew.push({ name: `${dn} Filler ${k + 1}`.slice(0, 50), nation: nationName[nat], div: d });
    }
    if (wantNew.length) {
      const first = F["club.dat"].length / CLUB;
      const c = addNewClubs(wantNew);
      for (let k = 0; k < c; k++) { const o = (first + k) * CLUB; F["club.dat"].writeInt32LE(wantNew[k].div, o + 87); F["club.dat"].writeInt32LE(wantNew[k].div, o + 91); }
      // the game drops the "weak" English clubs (reputation 500 or less) from its club table (database_trim_club_table, is_weak_english_club): a filler
      // copied from a small non-league club would vanish and the English league would stay short (eng_prm..cpp 84, eng_first..cpp 80, eng_second..cpp 81)
      for (let k = 0; k < c; k++) { const o = (first + k) * CLUB; if (plan.retro && low(wantNew[k].nation) === "england" && F["club.dat"].readInt16LE(o + 128) <= 1000) F["club.dat"].writeInt16LE(1000, o + 128); }
      for (const w of wantNew.slice(0, c)) report.push(`FILLED "${decodeText(cc, w.div * COMP + 4, 51)}" with a new empty club "${w.name}" (${w.nation}): the exe's league needs more clubs`);
    }
  }
  // Nations the database keeps as empty rows (no continent: Croatia in 1970, Angola, Eritrea ...). The exe's own competitions count the
  // nations of a continent (the African World Cup qualifiers want at least 46 - 50 entrants: wc_african_cup..cpp 85), so a database with fewer
  // nations of a continent than the CM0102 database stops there. The row gets its continent and the fields that go with it from the
  // CM0102 database (same name); counters, city, stadium, rivals and teams stay the database's own.
  let activated = 0;
  if (opts.gameData && fs.existsSync(path.join(opts.gameData, "continent.dat")) && fs.existsSync(path.join(opts.gameData, "nation.dat"))) {
    const ref = refNations(opts.gameData), nb = F["nation.dat"];
    const refCont = names(fs.readFileSync(path.join(opts.gameData, "continent.dat")), 198, 4, 51).map(low);
    const dbCont = names(rd(dir, "continent.dat"), 198, 4, 51).map(low);
    const map = (c: number): number => (c >= 0 && c < refCont.length ? dbCont.indexOf(refCont[c]) : -1);
    const bad = (c: number) => c < 0 || c >= dbCont.length;
    const per: Record<string, number> = {};
    for (let i = 0; i + NATION <= nb.length; i += NATION) {
      const g = ref.get(low(decodeText(nb, i + 4, 51)));
      if (!g || !bad(nb.readInt32LE(i + 113))) continue;
      const c = map(g.readInt32LE(113));
      if (c < 0) continue;
      nb.writeInt32LE(c, i + 113);
      g.copy(nb, i + 117, 117, 134); g.copy(nb, i + 168, 168, 176); g.copy(nb, i + 224, 224, 248);
      activated++; per[dbCont[c]] = (per[dbCont[c]] ?? 0) + 1;
      report.push(`ACTIVATED nation "${decodeText(nb, i + 4, 51)}" (${dbCont[c]}): the database kept it without a continent, the exe's competitions need it`);
    }
    // Saturn v4 and later moved Australia from Oceania to Asia (their exe code counts it so); the CM0102 exe's Oceania and Asia competitions
    // (Oceania Nations Cup, Asian Cup, qualifiers) are made for Australia in Oceania and give a missing team otherwise (comp_stats..cpp 1664)
    for (let i = 0; i + NATION <= nb.length; i += NATION) {
      if (low(decodeText(nb, i + 4, 51)) !== "australia") continue;
      const g = ref.get("australia"); if (!g) break;
      const c = map(g.readInt32LE(113));
      if (c >= 0 && nb.readInt32LE(i + 113) !== c) {
        nb.writeInt32LE(c, i + 113); changed.add("nation.dat");
        report.push(`CONTINENT of "Australia" set back to ${dbCont[c]}: the CM0102 exe's competitions of the continents are made for it there`);
      }
    }
    if (activated) { changed.add("nation.dat"); report.push(`${activated} nations got a continent (${Object.entries(per).map(([k, v]) => `${k} ${v}`).join(", ")}).`); }
  }
  // Brazilian state leagues: the exe fills each from the clubs whose RESERVE division (+96) is the state league and needs as many as the CM0102
  // database has (bra_reg_gaucho..cpp 84, bra_reg_goias..cpp 83, bra_reg_north / northeast 84; the Brazilian Cup needs 54 + 7 + 5 + 5 of them,
  // bra_cup..cpp 974). A short state league takes the clubs of its lower division first, then new empty clubs.
  if (plan.retro && opts.gameData && fs.existsSync(path.join(opts.gameData, "club.dat")) && fs.existsSync(path.join(opts.gameData, "club_comp.dat"))) {
    const gcc = fs.readFileSync(path.join(opts.gameData, "club_comp.dat")), gcl = fs.readFileSync(path.join(opts.gameData, "club.dat"));
    const cc4 = F["club_comp.dat"];
    const rowOf = (b: Buffer, nm: string) => { for (let i = 0; i + COMP <= b.length; i += COMP) if (low(decodeText(b, i + 4, 51)) === nm) return i / COMP; return -1; };
    const need = new Map<number, number>(); for (let i = 0; i + CLUB <= gcl.length; i += CLUB) { const v = gcl.readInt32LE(i + 96); if (v >= 0) need.set(v, (need.get(v) ?? 0) + 1); }
    const braz = nationName.findIndex(n => low(n) === "brazil");
    const wantS: { name: string; nation: string; res: number }[] = [];
    if (braz >= 0) for (const [gRow, n] of need) {
      const nm = low(decodeText(gcc, gRow * COMP + 4, 51));
      if (!/^brazilian .* state championship$/.test(nm) || gcc.readInt32LE(gRow * COMP + 93) < 0) continue;
      const mine = rowOf(cc4, nm); if (mine < 0) continue;
      const cl4 = F["club.dat"]; const members: number[] = []; for (let i = 0; i + CLUB <= cl4.length; i += CLUB) if (cl4.readInt32LE(i + 96) === mine) members.push(i / CLUB);
      let short = n - members.length; if (short <= 0) continue;
      const lower = rowOf(cc4, nm.replace("state championship", "lower division")); const took: string[] = [];
      if (lower >= 0) for (let i = 0; i + CLUB <= cl4.length && short > 0; i += CLUB) if (cl4.readInt32LE(i + 96) === lower && cl4.readInt32LE(i + 83) === braz) { cl4.writeInt32LE(mine, i + 96); short--; took.push(decodeText(cl4, i + 4, 51)); }
      if (took.length) { changed.add("club.dat"); report.push(`STATE LEAGUE "${decodeText(cc4, mine * COMP + 4, 51)}" took ${took.length} clubs of its lower division: ${took.join(", ")}`); }
      for (let k = 0; k < short; k++) wantS.push({ name: `${decodeText(cc4, mine * COMP + 4, 51).replace(/ State Championship$/, "")} State Filler ${k + 1}`.slice(0, 50), nation: nationName[braz], res: mine });
    }
    if (wantS.length) {
      const first = F["club.dat"].length / CLUB, c = addNewClubs(wantS);
      for (let k = 0; k < c; k++) F["club.dat"].writeInt32LE(wantS[k].res, (first + k) * CLUB + 96);
      report.push(`STATE LEAGUES: ${c} new empty Brazilian clubs (${wantS.slice(0, c).map(w => w.name).join(", ")}) because the exe's state leagues need more clubs`);
    }
  }
  // The Brazilian Cup (bra_cup..cpp 974, 0x427f00) also needs 5 clubs of the National First Division among the clubs of the state championships, after the
  // best club of each of the 12 states has left the list: 17 are always enough. The 77-78 database keeps its First Division clubs in the state LOWER
  // divisions (only 2 of 28 are in a championship), so the strongest ones change place with the weakest other club of their state's championship
  // (at most 3 per state, so that a championship of 10 clubs keeps enough others for the cup).
  if (plan.retro && opts.gameData) {
    const cc6 = F["club_comp.dat"], cl6 = F["club.dat"], ccN = names(cc6, COMP, 4, 51).map(low), braz = nationName.findIndex(n => low(n) === "brazil");
    const first = ccN.indexOf("brazilian national first division"), champOf = new Map<number, number>(), champs = new Set<number>();
    ccN.forEach((n, i) => { if (!/^brazilian .* state championship$/.test(n)) return; champs.add(i); const l = ccN.indexOf(n.replace("state championship", "lower division")); if (l >= 0) champOf.set(l, i); });
    const at = (r: number, off: number) => cl6.readInt32LE(r * CLUB + off), rp = (r: number) => cl6.readInt16LE(r * CLUB + 128);
    const mine: number[] = []; if (braz >= 0 && first >= 0) for (let r = 0; (r + 1) * CLUB <= cl6.length; r++) if (at(r, 83) === braz) mine.push(r);
    let inside = mine.filter(r => at(r, 87) === first && champs.has(at(r, 96))).length;
    if (mine.length && inside < 17) {
      const perState = new Map<number, number>(), moved: string[] = [];
      for (const r of mine.filter(x => at(x, 87) === first && champOf.has(at(x, 96))).sort((x, y) => rp(y) - rp(x) || x - y)) {
        if (inside >= 17) break;
        const lower = at(r, 96), champ = champOf.get(lower)!; if ((perState.get(champ) ?? 0) >= 3) continue;
        const out = mine.filter(x => at(x, 96) === champ && at(x, 87) !== first).sort((x, y) => rp(x) - rp(y) || x - y)[0]; if (out === undefined) continue;
        cl6.writeInt32LE(champ, r * CLUB + 96); cl6.writeInt32LE(lower, out * CLUB + 96);
        perState.set(champ, (perState.get(champ) ?? 0) + 1); inside++; moved.push(decodeText(cl6, r * CLUB + 4, 51));
      }
      if (moved.length) { changed.add("club.dat"); report.push(`STATE LEAGUES: ${moved.length} clubs of the Brazilian National First Division moved from the lower division of their state to its championship (the Brazilian Cup needs them): ${moved.join(", ")}`); }
    }
  }
  // Nations with too few clubs: the exe's continental cups take the clubs of every nation of the continent by the nation's places (Champions
  // League 1-3, UEFA Cup, Intertoto: "the nth club of the nation that is not placed yet"), and a nation with no club gives no club (a missing team:
  // comp_stats..cpp 1664 with every nation selected). Nations of 1970 had few clubs and the Soviet and Yugoslav ones no clubs at all. Every nation
  // gets up to ten clubs: the best clubs of the CM0102 database for that nation (name and reputation), empty, without division.
  if (plan.retro && opts.gameData && fs.existsSync(path.join(opts.gameData, "club.dat")) && fs.existsSync(path.join(opts.gameData, "nation.dat"))) {
    const gcl = fs.readFileSync(path.join(opts.gameData, "club.dat")), gnb = fs.readFileSync(path.join(opts.gameData, "nation.dat"));
    const gNames = names(gnb, NATION, 4, 51).map(low);
    const cl5 = F["club.dat"], nb5 = F["nation.dat"], have5 = new Map<number, number>(), usedNm = new Set<string>();
    for (let i = 0; i + CLUB <= cl5.length; i += CLUB) { const n = cl5.readInt32LE(i + 83); if (n >= 0) have5.set(n, (have5.get(n) ?? 0) + 1); usedNm.add(low(decodeText(cl5, i + 4, 51))); }
    const refBy = new Map<string, { name: string; rep: number }[]>();
    for (let i = 0; i + CLUB <= gcl.length; i += CLUB) {
      const n = gcl.readInt32LE(i + 83); if (n < 0 || n >= gNames.length) continue;
      const key = gNames[n]; if (!refBy.has(key)) refBy.set(key, []);
      refBy.get(key)!.push({ name: decodeText(gcl, i + 4, 51), rep: gcl.readInt16LE(i + 128) });
    }
    const wantN: { name: string; nation: string; rep: number }[] = [];
    for (let n = 0; n < nationName.length && n * NATION + NATION <= nb5.length; n++) {
      const nm = nationName[n], key = low(nm) === "holland" ? "netherlands" : low(nm);
      const ref = (refBy.get(key) ?? refBy.get(low(nm)) ?? []).slice().sort((a, b) => b.rep - a.rep);
      if (!ref.length) continue;
      let need = Math.min(ref.length, 10) - (have5.get(n) ?? 0);
      for (const r of ref) { if (need <= 0) break; if (usedNm.has(low(r.name)) || KEY_SETS.club?.has(low(r.name)) || CODE_SETS.club?.has(low(r.name))) continue; usedNm.add(low(r.name)); wantN.push({ name: r.name, nation: nm, rep: r.rep }); need--; }
      for (let k = 1; need > 0; k++, need--) wantN.push({ name: `${nm} Club ${k}`.slice(0, 50), nation: nm, rep: ref[ref.length - 1].rep });
    }
    if (wantN.length) {
      const first = F["club.dat"].length / CLUB, c = addNewClubs(wantN);
      for (let k = 0; k < c; k++) F["club.dat"].writeInt16LE(wantN[k].rep, (first + k) * CLUB + 128);
      const per = new Map<string, number>(); for (const w of wantN.slice(0, c)) per.set(w.nation, (per.get(w.nation) ?? 0) + 1);
      report.push(`NATION CLUBS: ${c} new empty clubs so that every nation has up to ten clubs for the continental cups (${[...per].map(([k, v]) => `${k} ${v}`).join(", ")})`);
    }
  }
  // The American Major League: the exe fixes the twelve MLS clubs by name (usa_mls..cpp 1819: "an MLS club outside the twelve"; the table and the
  // stages are made from the twelve). A database whose top American division is another league (NASL in 1970) gets the twelve in it; the
  // clubs that were in it move to the American A-League.
  if (plan.retro && opts.gameData && fs.existsSync(path.join(opts.gameData, "club.dat")) && fs.existsSync(path.join(opts.gameData, "club_comp.dat"))) {
    const gcc = fs.readFileSync(path.join(opts.gameData, "club_comp.dat")), gcl = fs.readFileSync(path.join(opts.gameData, "club.dat"));
    const cc3 = F["club_comp.dat"], cl3 = F["club.dat"];
    const rowOf = (b: Buffer, nm: string) => { for (let i = 0; i + COMP <= b.length; i += COMP) if (low(decodeText(b, i + 4, 51)) === nm) return i / COMP; return -1; };
    const gM = rowOf(gcc, "american major league"), mM = rowOf(cc3, "american major league"), mA = rowOf(cc3, "american a-league");
    if (gM >= 0 && mM >= 0) {
      const norm = (x: string) => plain(x).replace(/[^a-z0-9]/g, "");
      const byName = new Map<string, number>(); for (let i = 0; i + CLUB <= cl3.length; i += CLUB) { const k = norm(decodeText(cl3, i + 4, 51)); if (!byName.has(k)) byName.set(k, i / CLUB); }
      const twelve: number[] = []; let lost = false;
      for (let i = 0; i + CLUB <= gcl.length; i += CLUB) if (gcl.readInt32LE(i + 87) === gM) { const r = byName.get(norm(decodeText(gcl, i + 4, 51))); if (r === undefined) lost = true; else twelve.push(r); }
      const set12 = new Set(twelve);
      if (!lost && twelve.length === 12) {
        // the twelve clubs the exe wants are empty (no people): the clubs that play in the league now (with their players) take their names, and
        // the empty ones take the names of those (names only: usa_mls_all_stars..cpp 476 / 545 want 30 players among the first four clubs)
        const mine: number[] = []; for (let i = 0; i + CLUB <= cl3.length; i += CLUB) if (cl3.readInt32LE(i + 87) === mM && !set12.has(i / CLUB)) mine.push(i / CLUB);
        const keyRows = twelve.filter(r => cl3.readInt32LE(r * CLUB + 87) !== mM);
        const pairs: string[] = [];
        if (mine.length >= keyRows.length) {
          const city = (n: string) => plain(n).split(" ")[0];
          const pool = mine.slice().sort((x, y) => cl3.readInt16LE(y * CLUB + 128) - cl3.readInt16LE(x * CLUB + 128) || x - y);
          for (const k of keyRows) {
            let j = pool.findIndex(r => city(decodeText(cl3, r * CLUB + 4, 51)) === city(decodeText(cl3, k * CLUB + 4, 51))); if (j < 0) j = 0;
            const r = pool.splice(j, 1)[0], t1 = Buffer.from(cl3.subarray(r * CLUB + 4, r * CLUB + 56)), t2 = Buffer.from(cl3.subarray(r * CLUB + 56, r * CLUB + 83));
            cl3.copy(cl3, r * CLUB + 4, k * CLUB + 4, k * CLUB + 56); cl3.copy(cl3, r * CLUB + 56, k * CLUB + 56, k * CLUB + 83);
            t1.copy(cl3, k * CLUB + 4); t2.copy(cl3, k * CLUB + 56);
            pairs.push(`"${decodeText(cl3, k * CLUB + 4, 51)}" is now "${decodeText(cl3, r * CLUB + 4, 51)}"`);
          }
          changed.add("club.dat"); report.push(`AMERICAN MAJOR LEAGUE: the exe's twelve MLS clubs are fixed by name; the clubs of the league (with players) took those names and the empty ones took theirs: ${pairs.join("; ")}`);
        } else {
          const out: string[] = [], inn: string[] = [];
          for (let i = 0; i + CLUB <= cl3.length; i += CLUB) {
            const r = i / CLUB, d = cl3.readInt32LE(i + 87);
            if (d === mM && !set12.has(r)) { const to = mA >= 0 ? mA : -1; cl3.writeInt32LE(to, i + 87); cl3.writeInt32LE(to, i + 91); out.push(decodeText(cl3, i + 4, 51)); }
            if (set12.has(r) && d !== mM) { cl3.writeInt32LE(mM, i + 87); cl3.writeInt32LE(mM, i + 91); inn.push(decodeText(cl3, i + 4, 51)); }
          }
          if (inn.length || out.length) { changed.add("club.dat"); report.push(`AMERICAN MAJOR LEAGUE: the exe's twelve MLS clubs moved in (${inn.join(", ")}); ${out.length} clubs moved to the American A-League`); }
        }
      }
    }
  }
  // Winners: the exe asks the history of many competitions for the last winner when a game is made (Asian Super Cup: the Asian Cup Winners' Cup
  // winner, asia_super_cup..cpp 209; the Asian Club Championship: the champion of each Asian league, comp_stats..cpp 1664; the Japanese, American
  // and Brazilian cups ...). A competition that the old game did not have (or never played) has no row in the history, so the exe gets no club.
  // Every competition that the CM0102 database has history for and this database has none for gets one row: the clubs with the highest
  // reputation of the competition, its nation or its continent.
  let histAdded = 0;
  if (plan.retro && opts.gameData && fs.existsSync(path.join(opts.gameData, "club_comp_history.dat")) && fs.existsSync(path.join(opts.gameData, "club_comp.dat"))) {
    const gcc = fs.readFileSync(path.join(opts.gameData, "club_comp.dat")), gh = fs.readFileSync(path.join(opts.gameData, "club_comp_history.dat"));
    const refHas = new Set<string>(); const refComps = gcc.length / COMP;
    for (let i = 0; i + 26 <= gh.length; i += 26) { const c = gh.readInt32LE(i + 4); if (c >= 0 && c < refComps) refHas.add(low(decodeText(gcc, c * COMP + 4, 51))); }
    const cc2 = F["club_comp.dat"], ch = F["club_comp_history.dat"], cl = F["club.dat"], nb = F["nation.dat"];
    const nComp = cc2.length / COMP, has = new Set<number>(); let maxYear = 0;
    for (let i = 0; i + 26 <= ch.length; i += 26) { has.add(ch.readInt32LE(i + 4)); maxYear = Math.max(maxYear, ch.readInt16LE(i + 8)); }
    if (maxYear > 1900 && maxYear < 2100) {
      const nClubs = cl.length / CLUB, byDiv = new Map<number, number[]>(), byNat = new Map<number, number[]>(), byCont = new Map<number, number[]>();
      for (let i = 0; i < nClubs; i++) {
        const o = i * CLUB, d = cl.readInt32LE(o + 87), n = cl.readInt32LE(o + 83);
        if (d >= 0) { if (!byDiv.has(d)) byDiv.set(d, []); byDiv.get(d)!.push(i); }
        if (n >= 0 && n * NATION < nb.length) { if (!byNat.has(n)) byNat.set(n, []); byNat.get(n)!.push(i); const k = nb.readInt32LE(n * NATION + 113); if (k >= 0) { if (!byCont.has(k)) byCont.set(k, []); byCont.get(k)!.push(i); } }
      }
      const top = (l: number[] | undefined) => (l ?? []).slice().sort((a, b) => cl.readInt16LE(b * CLUB + 128) - cl.readInt16LE(a * CLUB + 128) || a - b);
      const rows: Buffer[] = [], lines: string[] = [];
      for (let r = 0; r < nComp; r++) {
        if (has.has(r)) continue;
        const nm = decodeText(cc2, r * COMP + 4, 51); if (!refHas.has(low(nm))) continue;
        const nat = cc2.readInt32LE(r * COMP + 93), cont = cc2.readInt32LE(r * COMP + 89);
        let pool = top(byDiv.get(r));
        if (pool.length < 3 && nat >= 0) pool = top(byNat.get(nat));
        if (pool.length < 3 && nat < 0 && cont >= 0) pool = top(byCont.get(cont));
        if (!pool.length) continue;
        const t = Buffer.alloc(26); t.writeInt32LE(r, 4); t.writeInt16LE(maxYear, 8);
        t.writeInt32LE(pool[0], 10); t.writeInt32LE(pool[1] ?? -1, 14); t.writeInt32LE(pool[2] ?? -1, 18); t.writeInt32LE(-1, 22);
        rows.push(t); lines.push(nm);
      }
      if (rows.length) {
        const n0 = ch.length / 26, k = rows.length, nh = F["nation_comp_history.dat"];
        for (let i = 0; i + 26 <= nh.length; i += 26) nh.writeInt32LE(nh.readInt32LE(i) + k, i);        // the ids of the national history carry on after the club history
        rows.forEach((t, j) => t.writeInt32LE(n0 + j, 0));
        F["club_comp_history.dat"] = Buffer.concat([ch, ...rows]);
        histAdded = k; changed.add("club_comp_history.dat"); changed.add("nation_comp_history.dat");
        report.push(`HISTORY: ${k} competitions the exe asks for a last winner got one row (${maxYear}, the clubs with the highest reputation of the competition, nation or continent): ${lines.join(", ")}`);
      }
    }
  }
  // index.dat counts
  const idx = readIndex(ixB);
  for (const e of idx) {
    if (e.tid === 0 && clubsAdded) ixB.writeInt32LE(e.count + clubsAdded, HDR + e.pos * ENT + 55);
    if (e.tid === 4 && nationsAdded) ixB.writeInt32LE(e.count + nationsAdded, HDR + e.pos * ENT + 55);
    if (e.tid === 1 && nationsAdded) ixB.writeInt32LE(e.count + 2 * nationsAdded, HDR + e.pos * ENT + 55);
    if (e.tid === 19 && histAdded) ixB.writeInt32LE(e.count + histAdded, HDR + e.pos * ENT + 55);
    const add = e.tid === 2 ? newColours.length : e.tid === 11 ? newAwards.length : e.tid === 12 ? newComps.length : 0;
    if (add) ixB.writeInt32LE(e.count + add, HDR + e.pos * ENT + 55);
  }
  F["index.dat"] = ixB;
  // the exe: leagues of the nations that are not played in this database are switched off
  let exeRes: AdaptResult["exe"];
  let exeOut: Buffer | null = null;
  const want: Record<number, string> = {}; let beforeNames: Buffer | null = null;   // the names the exe looks for (by slot), and the exe without them
  if (opts.exe && fs.existsSync(opts.exe)) {
    for (const l of plan.leagues) report.push(`NATION ${l.nation}: ${leaguesOff.map(low).includes(low(l.nation)) ? "SWITCHED OFF" : "kept"} - ${l.reason === "ok" ? `${l.clubs} clubs in its leagues (needs 8 or more)` : l.reason === "none" ? "no club in any league of the nation in this database (the exe's leagues cannot be filled with real clubs)" : l.reason === "nosquads" ? `${l.clubs} clubs in its leagues but only ${l.withPeople} with a squad of 11 or more people (needs 12): the game this database comes from did not play the nation` : `only ${l.clubs} clubs in its leagues (needs 8 or more)`}`);
    const off = new Set(leaguesOff.map(low)), hideSet = new Set(off), offLabels = new Set([...(opts.compsOff ?? []), ...shortOffLabels]); let buf = Buffer.from(fs.readFileSync(opts.exe)); const list0 = new Set<number>(); let keepDone = false;
    const secs: { va: number; raw: number; size: number }[] = []; let base = 0;
    if (buf.length > 0x400 && buf.readUInt16LE(0) === 0x5a4d) {
      const pe = buf.readUInt32LE(0x3c);
      if (buf.readUInt32LE(pe) === 0x4550) {
        const cnt = buf.readUInt16LE(pe + 6), opt = buf.readUInt16LE(pe + 20); base = buf.readUInt32LE(pe + 24 + 28);
        for (let k = 0; k < cnt; k++) { const t = pe + 24 + opt + k * 40; secs.push({ va: buf.readUInt32LE(t + 12), size: buf.readUInt32LE(t + 16), raw: buf.readUInt32LE(t + 20) }); }
      }
    }
    const at = (va: number): number => { for (const x of secs) { const r = va - base - x.va; if (r >= 0 && r < x.size) return x.raw + r; } return -1; };
    let n = 0, already = 0, skipped = 0, fit = 0;
    for (const [va] of ONOFF) { const o = at(va); if (o >= 0 && (buf[o] === 0x74 || buf[o] === 0xeb)) fit++; }
    if (fit < ONOFF.length * 0.9) exeRes = { file: path.basename(opts.exe), off: 0, already: 0, skipped: ONOFF.length - fit, note: "this exe is not the CM0102 3.9.68 exe the switches were made for: it was not changed" };
    else {
      for (const [va, label, nat] of ONOFF) {
        if (!offLabels.has(label) && (!nat || !off.has(low(nat)))) continue;
        const o = at(va);
        if (o < 0 || (buf[o] !== 0x74 && buf[o] !== 0xeb)) { skipped++; report.push(`EXE: "${label}" not switched off (other bytes at its address)`); continue; }
        if (buf[o] === 0xeb) { already++; continue; }
        buf[o] = 0xeb; n++;
      }
      // the start screen: leagues switched off must not be offered either (the way the CM 91/92 exe does it: a small code cave in the
      // list loop at 0x81d767 that skips leagues by nation id, clears their "selected" flag and does not give them a row)
      let hidden = 0;
      if (opts.hideLeagues !== false && hideSet.size) {
        const nb = F["nation.dat"] ?? rd(dir, "nation.dat"), ref = refNations(opts.gameData), idByName = new Map<string, number>();
        for (let i = 0; i + NATION <= nb.length; i += NATION) idByName.set(low(decodeText(nb, i + 4, 51)), nb.readInt32LE(i));
        const ids: number[] = [];
        // the id is the DATABASE's own nation id (the start screen compares the ids of the loaded nation rows): CM 98/99 has Croatia at 47, the CM0102 database at 48
        for (const nm of hideSet) { const r = ref.get(nm); const alias = nm === "holland" ? "netherlands" : nm === "netherlands" ? "holland" : nm; const id = idByName.get(nm) ?? idByName.get(alias) ?? (r ? r.readInt32LE(0) : undefined); if (id !== undefined && id >= 0 && id < 256 && !ids.includes(id)) ids.push(id); }
        const SITE = 0x81d767, CAVE = 0x9660e5, BACK = 0x81d76d, SKIP = 0x81db7e;
        const so = at(SITE), coff = at(CAVE);
        const orig = [0x0f, 0x84, 0x11, 0x04, 0x00, 0x00];
        const siteOk = so >= 0 && orig.every((v, k) => buf[so + k] === v);
        const need = 6 + ids.length * 10 + 5 + 7 + 7 + 2 + 10 + 5;
        // the cave is the unused tail of the .text section (zeros after its code, inside the last mapped page)
        const caveOk = coff > 0 && need + 16 <= 0xf1b && buf.subarray(coff, coff + need + 16).every(v => v === 0);
        if (ids.length && siteOk && caveOk) {
          const c: number[] = []; const rel = (to: number, at0: number) => { const r = to - (CAVE + at0 + 4); return [r & 255, (r >> 8) & 255, (r >> 16) & 255, (r >> 24) & 255]; };
          c.push(0x0f, 0x84, ...rel(SKIP, c.length + 2));                       // je skip  (the slot is empty)
          const jeAt: number[] = [];
          for (const id of ids) { c.push(0x80, 0x7d, 0x00, id, 0x0f, 0x84); jeAt.push(c.length); c.push(0, 0, 0, 0); }   // cmp byte [ebp],id ; je hide
          c.push(0xe9, ...rel(BACK, c.length + 1));                              // jmp back to the normal code
          const hide = c.length;
          for (const j of jeAt) { const r = hide - (j + 4); c[j] = r & 255; c[j + 1] = (r >> 8) & 255; c[j + 2] = (r >> 16) & 255; c[j + 3] = (r >> 24) & 255; }
          c.push(0xc6, 0x85, 0x1c, 0x01, 0x00, 0x00, 0x00);                       // mov byte [ebp+0x11c],0   (not selected)
          c.push(0x83, 0x3d, 0x04, 0x2d, 0xae, 0x00, 0x10);                       // cmp dword [0xae2d04],0x10
          c.push(0x7e, 0x0a);                                                     // jle +10
          c.push(0xc7, 0x05, 0x04, 0x2d, 0xae, 0x00, 0x10, 0x00, 0x00, 0x00);     // mov dword [0xae2d04],0x10
          c.push(0xe9, ...rel(SKIP, c.length + 1));                               // jmp skip (no row, no row counter)
          for (let k = 0; k < c.length; k++) buf[coff + k] = c[k];
          const r = CAVE - (SITE + 5); buf[so] = 0xe9; buf[so + 1] = r & 255; buf[so + 2] = (r >> 8) & 255; buf[so + 3] = (r >> 16) & 255; buf[so + 4] = (r >> 24) & 255; buf[so + 5] = 0x90;
          // make sure the loader maps the whole cave: the .text virtual size grows to the end of its raw data (still inside the same pages)
          const peOff = buf.readUInt32LE(0x3c), hdr = peOff + 24 + buf.readUInt16LE(peOff + 20); // first section header = .text
          const rawEnd = buf.readUInt32LE(hdr + 16);
          if (buf.readUInt32LE(hdr + 8) < CAVE - base - buf.readUInt32LE(hdr + 12) + c.length && rawEnd >= CAVE - base - buf.readUInt32LE(hdr + 12) + c.length) buf.writeUInt32LE(rawEnd, hdr + 8);
          hidden = ids.length;
          report.push(`EXE: ${hidden} leagues hidden on the league selection screen (nation ids ${ids.join(", ")}): code cave of ${c.length} bytes at 0x${CAVE.toString(16)}, jump at 0x${SITE.toString(16)}`);
        } else if (ids.length) report.push(`EXE: leagues NOT hidden on the selection screen (${!siteOk ? "the list code is not the 3.9.68 code" : !caveOk ? "no free space for the patch" : "no nation ids"})`);
      }
      { const nb = F["nation.dat"] ?? rd(dir, "nation.dat"); let br = -1; for (let i = 0; i + NATION <= nb.length; i += NATION) if (low(decodeText(nb, i + 4, 51)) === "brazil") br = nb.readInt32LE(i);
        if (brazilCupClosed(buf, at, br)) report.push("WARNING: the Brazilian Champions Cup is switched off and Brazil can still be chosen for a new game. The game closes at once, with no message, when Brazil is played: do not choose it, or hide the switched-off leagues."); }
      // keep-names mode: the exe looks for the names of the database (no nation, competition or award of the database is renamed)
      if ((opts.keepNames && keepList.length) || played.length) {
        const slots = (NAMES as any).slots as [string, string[]][]; let k = 0;
        for (const r of keepList) {
          const tbl = r.kind === "comp" ? "comp" : r.kind;
          const i = slots.findIndex(([t, list]) => t === tbl && list.some(x => low(x) === low(r.clean)));
          if (i < 0 || !r.db.trim() || /[^\x20-\x7e\u00a0-\u00ff]/.test(r.db)) continue;
          if (!list0.has(i)) { list0.add(i); want[i] = r.db.trim(); k++; r.done = true; }
        }
        const find = (n: string) => slots.findIndex(([t, list]) => t === "nation" && list.some(x => low(x) === low(n)));
        for (const x of played) {
          want[find(x.main)] = x.old; want[find(x.old)] = x.main; k += 2; oldNamed = true;
          report.push(`EXE: the exe looks for the nation "${x.main}" under the name "${x.old}" and for "${x.old}" under "${x.main}"`);
        }
        if (k) {
          beforeNames = Buffer.from(buf);
          const res = (dbn as any).writeNames(buf, want, NAMES);
          const nb2 = Buffer.from(res.bytes); buf.length === nb2.length ? nb2.copy(buf) : (buf = nb2);
          keepDone = true; report.push(`EXE: ${k} names (nations, competitions, awards) now point at the names of the database (${res.places} places); their rows keep the database's own names`);
        }
      }
      exeRes = { file: path.basename(opts.exe), off: n + hidden, already, skipped, note: n || hidden || keepDone ? "" : "nothing to switch off" };
      if (n || hidden || keepDone || places.length) { exeOut = buf; beforeNames ??= buf; report.push(`EXE ${path.basename(opts.exe)}: ${n} competitions switched off (${[...off, ...offLabels].join(", ")}); ${already} were already off, ${skipped} not found`); }
    }
  }
  // keep-names mode: the rows go back to the database's own names (only those the exe now looks for)
  if (keepList.some(r => r.done) && exeOut) {
    let back = 0;
    for (const r of keepList) if (r.done) { r.orig.copy(F[r.file], r.off, 0, r.len); changed.add(r.file); back++; }
    renamed -= back;
    report.push(`KEPT NAMES: ${back} nations, competitions and awards keep the name they have in the database (the exe looks for it)`);
  }
  if (oldNamed && exeOut) for (const x of oldTexts) x.txt.copy(F["nation.dat"], x.o);
  else for (const x of played) report.push(`OLD NATION: ${x.old} is called ${x.main} in the game, because no exe was made that looks for the old name`);
  // write
  const dataDir = path.join(outDir, "Data");
  fs.mkdirSync(dataDir, { recursive: true });
  const written: { file: string; bytes: number }[] = [];
  const put = (f: string, data: Buffer) => { fs.writeFileSync(path.join(dataDir, f), data); const back = fs.readFileSync(path.join(dataDir, f)); if (back.length !== data.length || !back.equals(data)) throw new CMError(`${f}: written file differs from what was meant`); written.push({ file: f, bytes: data.length }); };
  if (opts.full) for (const f of fs.readdirSync(dir)) { if (!changed.has(f) && fs.statSync(path.join(dir, f)).isFile()) { fs.copyFileSync(path.join(dir, f), path.join(dataDir, f)); written.push({ file: f, bytes: fs.statSync(path.join(dir, f)).size }); } }
  for (const f of changed) put(f, F[f]);
  if (opts.text !== false && opts.gameData) for (const t of plan.text) if (t.status !== "same") { fs.copyFileSync(path.join(opts.gameData, t.file), path.join(dataDir, t.file)); written.push({ file: t.file, bytes: t.bytes }); report.push(`COPIED ${t.file} from the game (${t.status === "new" ? "the database had none" : "other size"})`); }
  // keep-names mode: euro.cfg (see eurocfg.ts: a header the game cannot find makes it loop forever at the start)
  if ((keepList.some(r => r.done) && exeOut) || plan.retro) {
    const cfgName = fs.readdirSync(dir).find(f => f.toLowerCase() === "euro.cfg");
    if (cfgName) {
      const nb = F["nation.dat"], r = filterEuroCfg(fs.readFileSync(path.join(dir, cfgName)).toString("latin1"), euroNations(nb, F["club.dat"], i => decodeText(nb, i * NATION + 4, 51)));
      for (const d of r.dropped) report.push(`EURO.CFG: header "${d.header}" left out (${d.why})`);
      fs.writeFileSync(path.join(dataDir, "euro.cfg"), Buffer.from(r.text, "latin1"));
      report.push(`EURO.CFG: ${r.kept} nation headers kept, ${r.dropped.length} left out (the game loops forever at the start on a header it cannot find)`);
      if (!written.some(w => w.file === "euro.cfg")) written.push({ file: "euro.cfg", bytes: fs.statSync(path.join(dataDir, "euro.cfg")).size });
    }
  }
  if (places.length && (!exeOut || !beforeNames)) report.push(`PLACES: ${places.map(x => x.nation).join(", ")} not given a place, because no exe was made`);
  if (places.length && exeOut && beforeNames) {
    // the swap reads and writes a whole database: files that this result leaves out are there only meanwhile
    const lent: string[] = []; for (const f of fs.readdirSync(dir)) if (/\.dat$/i.test(f) && !fs.existsSync(path.join(dataDir, f))) { fs.copyFileSync(path.join(dir, f), path.join(dataDir, f)); lent.push(f); }
    const slots = (NAMES as any).slots as [string, string[]][], given = Object.entries(want).map(([i, to]) => ({ kind: slots[+i][0], from: slots[+i][1][0], to }));
    const g = givePlaces(dataDir, dir, rd(opts.gameData!, "club_comp.dat"), places, given, report), names: Record<number, string> = {};
    for (const x of g.renames) { const i = slots.findIndex(([t, l]) => t === x.kind && l.some(n => low(n) === low(x.from))); if (i < 0) throw new CMError(`the exe does not look for "${x.from}"`); if (!slots[i][1].some(n => low(n) === low(x.to))) names[i] = x.to; }
    const b = Buffer.from((dbn as any).writeNames(beforeNames, names, NAMES).bytes);
    for (const p of g.patches) {
      for (const x of p.bytes) { const was = Buffer.from(x.old, "hex"), now = Buffer.from(x.new, "hex"); if (!b.subarray(x.at, x.at + was.length).equals(was)) throw new CMError(`${p.note}: the exe does not hold the expected bytes at 0x${x.at.toString(16)}. Choose the original cm0102.exe 3.9.68`); now.copy(b, x.at); }
      report.push(`EXE: ${p.note}`);
    }
    exeOut = b; exeRes!.note = "";
    fs.rmSync(path.join(dataDir, "cm0102db_backup"), { recursive: true, force: true });
    for (const f of lent) { const p = path.join(dataDir, f); if (fs.readFileSync(p).equals(fs.readFileSync(path.join(dir, f)))) fs.unlinkSync(p); else written.push({ file: f, bytes: fs.statSync(p).size }); }
    for (const w of written) { const p = path.join(dataDir, w.file); if (fs.existsSync(p)) w.bytes = fs.statSync(p).size; }
  }
  if (exeOut && exeRes) { fs.writeFileSync(path.join(outDir, exeRes.file), exeOut); written.push({ file: exeRes.file, bytes: exeOut.length }); }
  fs.writeFileSync(path.join(outDir, "adapt report.txt"), report.join("\n") + "\n");
  void ids;
  return { outDir, dataDir, written, report, added: { comps: newComps.length, awards: newAwards.length, colours: newColours.length }, renamed, fillers, moved, nations: nationsAdded, activated, clubs: clubsAdded, exe: exeRes };
}
