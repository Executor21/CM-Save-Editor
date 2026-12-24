/*
 * Game profiles and database profiles (0.2.0): what each game is and does, and what each database is and which game
 * can play it. Bytes and facts only (renderer-safe); ./node fills the facts from the disk (detectGame, databaseProfile).
 *
 * The two games:
 * - "original": Championship Manager 01/02 3.9.68, cm0102.exe. A new game starts in the year the exe holds (2001, or
 *   another one after CM0102Patcher / CM Start Year). Loans of player_setup.cfg that the game cannot sign stop the
 *   new game. Mods ship their own changed exe (Saturn patches, the retro databases).
 * - "bosman": CM 01/02 Bosman Edition (0.8.10 checked). It runs its own copy of the untouched cm0102.exe (it checks
 *   its SHA-256), starts any season from 2001/02 to 2099/00 itself, skips loan lines it cannot sign, reads formats.tsv
 *   and keeps custom databases in %APPDATA%\cm0102\Databases. Its game/schema.json is the file format.
 *
 * A database profile says: its name (Bosman's own names for the databases it knows, by the SHA-256 of club.dat and
 * staff.dat), the season it is for, the year its dates are written for, the form of its staff table, the exe that
 * comes with it, and for each game "ok" / "warn" / "no" with the reasons.
 */
import { Schema } from "./schema";
import { Database } from "./database";
import { ExeInfo, exeInfo, exeNeededNames } from "./exe";
import { checkNeededNames, neededNames, NeededNamesResult } from "./names";
import { KNOWN_DATABASES, KnownRole } from "./data/knownDatabases";

export type GameKind = "original" | "bosman";

export interface GameRules {
  /** the game plays only with the untouched cm0102.exe 3.9.68 (Bosman checks its SHA-256) */
  needsOriginalExe: boolean;
  /** the game itself starts other seasons than its exe's year (Bosman: 2001 to 2099) */
  ownStartYear: boolean;
  /** first and last start year a new game can take without a patch */
  startYears: [number, number];
  /** a loan line of player_setup.cfg that the game cannot sign stops the new game (else the game skips it) */
  badLoanLinesStop: boolean;
  /** reads formats.tsv (competition formats) in the database folder */
  formatFile: boolean;
  /** reads saves with bosman_* parts and writes them */
  bosmanSaves: boolean;
  /** schema.json comes with the game (game/schema.json) */
  schemaInGame: boolean;
}

export const GAME_RULES: Record<GameKind, GameRules> = {
  original: { needsOriginalExe: false, ownStartYear: false, startYears: [2001, 2001], badLoanLinesStop: true, formatFile: false, bosmanSaves: false, schemaInGame: false },
  bosman: { needsOriginalExe: true, ownStartYear: true, startYears: [2001, 2099], badLoanLinesStop: false, formatFile: true, bosmanSaves: true, schemaInGame: true },
};

export const GAME_NAMES: Record<GameKind, string> = { original: "Championship Manager 01/02", bosman: "CM 01/02 Bosman Edition" };

/** "2017/18" for 2017 */
export function seasonText(year: number): string { return `${year}/${String((year + 1) % 100).padStart(2, "0")}`; }

// ---- known databases ----

export interface KnownDatabase {
  /** Bosman's neutral name, e.g. "October 2017", "3.9.68" */
  name: string;
  /** "n/a", "ODB" or "SIM" */
  style: string;
  /** start year of the season the data is for, or null (the Empty database) */
  season: number | null;
  role: KnownRole;
}

/** The database that Bosman Edition knows by these SHA-256 (club.dat, staff.dat), or null */
export function knownDatabase(clubSha256: string, staffSha256: string): KnownDatabase | null {
  const c = clubSha256.toLowerCase(), s = staffSha256.toLowerCase();
  const k = KNOWN_DATABASES.find((x) => x[5] === c && x[7] === s);
  return k ? { name: k[0], style: k[1], season: k[2], role: k[3] } : null;
}

// ---- database profiles ----

export interface DatabaseFacts {
  /** the folder (for messages) and a name for the database (default: the folder's name) */
  folder?: string;
  name?: string;
  clubSha256?: string;
  staffSha256?: string;
  /** game exes that come with the database (in its folder or the folder above), as ./node gameExesNear finds them */
  exes?: { file: string; bytes: Uint8Array }[];
  /** CM Start Year's marker (Data/CM Start Year.json): the year the dates of the data are for */
  marker?: { dataYear?: number; exeYear?: number } | null;
  /** the names of the files in the folder */
  files?: string[];
}

export type CompatStatus = "ok" | "warn" | "no";
export interface CompatNote { code: string; level: CompatStatus; text: string }
export interface GameCompat { status: CompatStatus; notes: CompatNote[] }

export interface DatabaseProfile {
  name: string;
  folder: string | null;
  known: KnownDatabase | null;
  /** the season the database is for: start year and where that comes from */
  season: { year: number; text: string; source: "bosman" | "marker" | "exe" | "data" };
  /** the year the dates of the data (births, contracts) are written for. The SI data and every Update Team and Bosman
   *  database keep the 2001 dates (the game or the exe moves them at a new game); the retro databases are rewritten
   *  for their own year (CM0102Patcher's "old" method) */
  dataYear: number;
  /** the latest year of the competition history, or null */
  historyTo: number | null;
  staffForm: "file" | "save" | null;
  counts: Record<string, number>;
  /** the game exe that comes with the database, if any */
  exe: { file: string; info: ExeInfo } | null;
  extras: { playerSetup: boolean; formats: boolean; euroCfg: boolean; languageFiles: string[] };
  /** needed names with the original exe, and with the database's own exe when it has one */
  names: { original: NeededNamesResult; ownExe: NeededNamesResult | null };
  games: Record<GameKind, GameCompat>;
  /** read problems of the files (index.dat counts, missing files) */
  problems: string[];
}

function verdict(notes: CompatNote[]): GameCompat {
  const status: CompatStatus = notes.some((n) => n.level === "no") ? "no" : notes.some((n) => n.level === "warn") ? "warn" : "ok";
  return { status, notes };
}

function namesList(r: NeededNamesResult, max = 5): string {
  const names = r.missing.slice(0, max).map((m) => m.lookedFor[0] ?? m.entry.key);
  return names.join(", ") + (r.missing.length > max ? ` and ${r.missing.length - max} more` : "");
}

/** The latest year of the competition history (comp_history), or null */
function latestHistoryYear(db: Database): number | null {
  try {
    const t = db.table("comp_history");
    if (!t.hasField("year")) return null;
    let max = -1;
    for (let r = 0; r < t.length; r++) { const y = t.get(r, "year") as number; if (y > max && y < 2200) max = y; }
    return max > 1800 ? max : null;
  } catch { return null; }
}

/** The profile of a database (see the top of this file). `facts` come from the disk (./node databaseProfile). */
export function profileDatabase(db: Database, schema: Schema, facts: DatabaseFacts = {}): DatabaseProfile {
  const folder = facts.folder ?? null;
  const problems = [...db.problems.map((p) => p.message), ...db.check().map((p) => `${p.file}: ${p.message}`)];
  const known = facts.clubSha256 && facts.staffSha256 ? knownDatabase(facts.clubSha256, facts.staffSha256) : null;
  const name = facts.name ?? (folder ? folder.split(/[\\/]/).filter(Boolean).pop()! : known?.name ?? "database");

  const counts: Record<string, number> = {};
  for (const t of ["staff", "player", "non_player", "club", "nation", "club_comp", "staff_comp", "official", "stadium", "city"]) {
    try { counts[t] = db.table(t).length; } catch { /* the database has no such table */ }
  }

  // the exe that comes with it: the first build of 3.9.68 (changed or original), else the first exe
  const exes = (facts.exes ?? []).map((e) => ({ file: e.file, bytes: e.bytes, info: exeInfo(e.bytes) }));
  const own = exes.find((e) => e.info.kind === "changed") ?? exes.find((e) => e.info.kind === "original") ?? exes[0] ?? null;

  const markerYear = facts.marker?.dataYear;
  const exeYear = own?.info.startYear ?? null;
  const dataYear = typeof markerYear === "number" ? markerYear : exeYear !== null && exeYear < 2001 ? exeYear : 2001;
  let season: DatabaseProfile["season"];
  if (known?.season) season = { year: known.season, text: seasonText(known.season), source: "bosman" };
  else if (typeof facts.marker?.exeYear === "number") season = { year: facts.marker.exeYear, text: seasonText(facts.marker.exeYear), source: "marker" };
  else if (exeYear !== null) season = { year: exeYear, text: seasonText(exeYear), source: "exe" };
  else season = { year: dataYear, text: seasonText(dataYear), source: "data" };

  const fl = (facts.files ?? []).map((f) => f.toLowerCase());
  const extras = {
    playerSetup: fl.includes("player_setup.cfg"), formats: fl.includes("formats.tsv"), euroCfg: fl.includes("euro.cfg"),
    languageFiles: (facts.files ?? []).filter((f) => /\.lng$/i.test(f)),
  };

  // a save's reserve competitions are not in a database; every row counts
  const original = checkNeededNames(db, schema);
  let ownNames: NeededNamesResult | null = null;
  if (own && own.info.kind === "changed") {
    const exeNames = exeNeededNames(own.bytes, neededNames(schema));
    if (exeNames) ownNames = checkNeededNames(db, schema, { exeNames });
  }

  // ---- the original game (with the untouched cm0102.exe, or the database's own exe) ----
  const o: CompatNote[] = [];
  const hist = latestHistoryYear(db);
  if (original.missing.length) {
    if (ownNames && !ownNames.missing.length)
      o.push({ code: "own_exe", level: "warn", text: `plays only with its own exe (${baseName(own!.file)}): the original cm0102.exe looks for ${original.missing.length} names this database does not have (${namesList(original)})` });
    else if (ownNames)
      // CM0102Patcher's "Update names" moves texts and code, so the names such an exe looks for cannot all be read
      o.push({ code: "own_exe_names", level: "warn", text: `plays only with its own exe (${baseName(own!.file)}): the original cm0102.exe looks for ${original.missing.length} names this database does not have (${namesList(original)}); ${ownNames.missing.length} of them could not be found in the changed exe either, so this cannot be confirmed` });
    else
      o.push({ code: "names", level: "no", text: `the load stops with "index.cpp 5809": no record named ${namesList(original)}` });
  } else if (own && own.info.kind === "changed") {
    o.push({ code: "own_exe", level: "warn", text: `comes with its own exe (${baseName(own.file)}, start year ${own.info.startYear}); the original cm0102.exe starts it in 2001` });
  }
  if (own && own.info.kind === "other")
    o.push({ code: "own_exe_other", level: "warn", text: `comes with an exe that is not a build of cm0102.exe 3.9.68 (${baseName(own.file)}): the checks here are for cm0102.exe` });
  if (!own || own.info.kind !== "changed") {
    if (season.year !== 2001 && season.source !== "data")
      o.push({ code: "start_year", level: "warn", text: `a database of ${season.text}: the original starts every game in 2001/02, so dates and ages are those of 2001 unless the exe's start year is changed (CM Start Year)` });
  }
  if (dataYear !== 2001 && (!own || own.info.startYear !== dataYear))
    o.push({ code: "data_year", level: "no", text: `its dates are written for ${dataYear}; with an exe that starts in another year the ages are wrong` });
  if (extras.formats) o.push({ code: "formats_ignored", level: "ok", text: "formats.tsv is read only by Bosman Edition" });

  // ---- Bosman Edition ----
  const b: CompatNote[] = [];
  if (original.missing.length)
    b.push({ code: "names", level: "no", text: `the load stops with "index.cpp 5809" (Bosman runs the untouched cm0102.exe): no record named ${namesList(original)}` });
  if (dataYear < 2001)
    b.push({ code: "season", level: "no", text: `a database of ${seasonText(dataYear)}: Bosman starts seasons from 2001/02 on, and the dates of this data are for ${dataYear}` });
  else if (dataYear !== 2001)
    b.push({ code: "data_year", level: "no", text: `its dates are written for ${dataYear}; Bosman expects the 2001 dates of the SI data and moves them itself` });
  else if (own && own.info.kind === "changed")
    b.push({ code: "own_exe_unused", level: "warn", text: `its own exe (${baseName(own.file)}) is not used: Bosman runs its own cm0102.exe; choose the season ${season.text} on Setup Game (Custom)` });
  if (known) b.push({ code: "known", level: "ok", text: `Bosman knows it as "${known.name}" (${known.season ? seasonText(known.season) : "no season"})` });

  return {
    name, folder, known, season, dataYear, historyTo: hist, staffForm: db.staffForm, counts,
    exe: own ? { file: own.file, info: own.info } : null,
    extras, names: { original, ownExe: ownNames }, games: { original: verdict(o), bosman: verdict(b) }, problems,
  };
}

function baseName(p: string): string { return p.split(/[\\/]/).pop() ?? p; }

// ---- saves ----

export interface SaveFacts { isBosman: boolean; gameRelease: string | null; savedSchemaVersion: number | null }
/** Which game wrote a save */
export function saveGameKind(s: SaveFacts): GameKind { return s.isBosman ? "bosman" : "original"; }
