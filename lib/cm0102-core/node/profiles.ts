/*
 * Game and database profiles from the disk (Node / Electron main process). See ../profiles.ts.
 *
 *   const game = detectGame("C:/Games/CM 01-02 Bosman Edition");     // kind, version, exe, schema, databases
 *   for (const d of game.databases) console.log(d.label, databaseProfile(d.path, game.schema).games.bosman.status);
 *   findDatabases("D:/CM Databases");                                    // every folder with an index.dat
 */
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { createHash } from "crypto";
import { Schema } from "../schema";
import { ExeInfo, exeInfo } from "../exe";
import { GameKind, GameRules, GAME_RULES, GAME_NAMES, DatabaseProfile, profileDatabase } from "../profiles";
import { defaultSchema, gameSchema, openDatabase } from "./io";

export const BOSMAN_LAUNCHER = "CM 01-02 Bosman Edition.exe";
const NOT_GAME = /^(cm0102patcher.*|uninst.*|uninstall|ip|langtool|cm 01-02 bosman edition|setup|cm0102ed.*|piced|piccfg)\.exe$/i;

export interface GameDatabase {
  /** what the game calls it: "Data" / "3.9.68", "3.9.60", "3.9.65", or the folder name of a custom database */
  label: string;
  path: string;
  /** comes with the game (else a custom database of the user's folder) */
  builtIn: boolean;
}

export interface GameProfile {
  kind: GameKind;
  name: string;
  /** "3.9.68" for the original, the Bosman release (e.g. "0.8.10") */
  version: string | null;
  /** the folder the player installed (Bosman: the folder of the launcher) */
  folder: string;
  /** the folder of cm0102.exe (Bosman: <folder>/game) */
  gameFolder: string;
  exe: { file: string; info: ExeInfo } | null;
  schema: Schema;
  schemaFrom: "game" | "library";
  rules: GameRules;
  /** the year a new game starts: the exe's (original) or null (Bosman: the player picks it) */
  startYear: number | null;
  databases: GameDatabase[];
  /** where the saved games are */
  saveFolders: string[];
  /** Bosman: the user folder (%APPDATA%\cm0102) */
  userFolder: string | null;
}

function ci(dir: string, name: string): string | null {
  try { const n = fs.readdirSync(dir).find((x) => x.toLowerCase() === name.toLowerCase()); return n ? path.join(dir, n) : null; } catch { return null; }
}
const isDir = (p: string | null) => { try { return !!p && fs.statSync(p).isDirectory(); } catch { return false; } };
const isDb = (p: string | null) => !!p && isDir(p) && !!ci(p, "index.dat");
function u8(b: Buffer): Uint8Array { return new Uint8Array(b.buffer, b.byteOffset, b.byteLength); }

/** %APPDATA%\cm0102 (Bosman's user folder), or null when there is no APPDATA (not Windows) */
export function bosmanUserFolder(): string | null {
  const base = process.env.APPDATA ?? (process.platform === "win32" ? path.join(os.homedir(), "AppData", "Roaming") : null);
  return base ? path.join(base, "cm0102") : null;
}

/** An option of Bosman's settings.txt ("name = value" lines), or null */
function bosmanOption(userFolder: string, name: string): string | null {
  try {
    for (const line of fs.readFileSync(path.join(userFolder, "settings.txt"), "latin1").split(/\r?\n/)) {
      const m = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && m[1].toLowerCase() === name) return m[2].replace(/^"(.*)"$/, "$1");
    }
  } catch { /* no settings */ }
  return null;
}

/**
 * The game of a folder: the install folder of either game, Bosman's game/ folder, or the path of an exe in them.
 * Returns null when the folder holds neither game. `userFolder` overrides Bosman's %APPDATA%\cm0102 (tests).
 */
export function detectGame(where: string, opts: { userFolder?: string | null } = {}): GameProfile | null {
  let dir = where;
  try { if (fs.statSync(dir).isFile()) dir = path.dirname(dir); } catch { return null; }
  // Bosman: the launcher's folder with game/, or game/ itself
  let bosRoot: string | null = null;
  if (ci(dir, BOSMAN_LAUNCHER) && isDir(ci(dir, "game"))) bosRoot = dir;
  else if (ci(path.dirname(dir), BOSMAN_LAUNCHER) && path.basename(dir).toLowerCase() === "game") bosRoot = path.dirname(dir);
  if (bosRoot) {
    const gameFolder = ci(bosRoot, "game")!;
    const launcher = ci(bosRoot, BOSMAN_LAUNCHER)!;
    const linfo = exeInfo(u8(fs.readFileSync(launcher)));
    const exeFile = ci(gameFolder, "cm0102.exe");
    const exe = exeFile ? { file: exeFile, info: exeInfo(u8(fs.readFileSync(exeFile))) } : null;
    const own = gameSchema(gameFolder);
    const userFolder = opts.userFolder !== undefined ? opts.userFolder : bosmanUserFolder();
    const databases: GameDatabase[] = [];
    const data = ci(gameFolder, "Data");
    if (isDb(data)) databases.push({ label: "3.9.68", path: data!, builtIn: true });
    for (const v of ["3.9.60", "3.9.65"]) { const p = ci(gameFolder, `Data-${v}`); if (isDb(p)) databases.push({ label: v, path: p!, builtIn: true }); }
    const saveFolders: string[] = [];
    if (userFolder) {
      const opt = bosmanOption(userFolder, "save_folder");
      const saveDir = opt ? opt.replace(/^~(?=$|[\\/])/, os.homedir()) : userFolder;
      saveFolders.push(saveDir);
      const dbRoot = ci(saveDir, "Databases");
      if (dbRoot) for (const n of fs.readdirSync(dbRoot).sort()) { const p = path.join(dbRoot, n); if (isDb(p)) databases.push({ label: n, path: p, builtIn: false }); }
    }
    return {
      kind: "bosman", name: GAME_NAMES.bosman, version: linfo.productVersion, folder: bosRoot, gameFolder, exe,
      schema: own ?? defaultSchema(), schemaFrom: own ? "game" : "library", rules: GAME_RULES.bosman, startYear: null,
      databases, saveFolders, userFolder,
    };
  }
  // the original: cm0102.exe with Data/
  const exeFile = ci(dir, "cm0102.exe");
  const data = ci(dir, "Data");
  if (exeFile && isDb(data)) {
    const info = exeInfo(u8(fs.readFileSync(exeFile)));
    let version: string | null = info.kind === "original" ? "3.9.68" : null;
    if (!version) {
      try { const m = /Version\s+(3\.\d+\.\d+)/.exec(fs.readFileSync(ci(dir, "changes.txt") ?? "", "latin1").slice(0, 400)); if (m) version = m[1]; } catch { /* no changes.txt */ }
    }
    return {
      kind: "original", name: GAME_NAMES.original, version, folder: dir, gameFolder: dir, exe: { file: exeFile, info },
      schema: defaultSchema(), schemaFrom: "library", rules: GAME_RULES.original, startYear: info.startYear,
      databases: [{ label: "Data", path: data!, builtIn: true }], saveFolders: [dir], userFolder: null,
    };
  }
  return null;
}

/** Every folder under `root` (itself too) that holds an index.dat, up to `depth` levels down */
export function findDatabases(root: string, depth = 5): string[] {
  const out: string[] = [];
  const walk = (d: string, left: number) => {
    let ents: fs.Dirent[] = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    if (ents.some((e) => e.isFile() && e.name.toLowerCase() === "index.dat")) out.push(d);
    const dirLike = (e: fs.Dirent) => e.isDirectory() || (e.isSymbolicLink() && isDir(path.join(d, e.name)));   // links and junctions too
    if (left > 0) for (const e of ents) if (dirLike(e) && !/^(backups?|cm0102db_backup|cm start year backup)$/i.test(e.name)) walk(path.join(d, e.name), left - 1);
  };
  walk(root, depth);
  return out.sort((a, b) => a.localeCompare(b));
}

/** The game exes in a database folder and the folder above it (5 to 32 MB, not a known tool) */
export function gameExesNear(dir: string): { file: string; bytes: Uint8Array }[] {
  const out: { file: string; bytes: Uint8Array }[] = [];
  for (const d of [dir, path.dirname(dir)]) {
    let names: string[] = [];
    try { names = fs.readdirSync(d).sort(); } catch { continue; }
    for (const n of names) {
      if (!/\.exe$/i.test(n) || NOT_GAME.test(n)) continue;
      const f = path.join(d, n);
      try {
        const st = fs.statSync(f);
        if (!st.isFile() || st.size < 5e6 || st.size > 32e6) continue;
        out.push({ file: f, bytes: u8(fs.readFileSync(f)) });
      } catch { /* unreadable: not used */ }
    }
    // a game folder's own Data: the exe above is the game's, not the database's own, when it is the original 3.9.68
    if (d !== dir) break;
  }
  return out;
}

const sha = (p: string | null) => (p ? createHash("sha256").update(fs.readFileSync(p)).digest("hex") : undefined);

/** The profile of the database in a folder (see ../profiles.ts) */
export function databaseProfile(dir: string, schema: Schema = defaultSchema(), opts: { name?: string; exes?: boolean } = {}): DatabaseProfile {
  const db = openDatabase(dir, schema);
  let marker: { dataYear?: number; exeYear?: number } | null = null;
  const mk = ci(dir, "CM Start Year.json");
  if (mk) try { marker = JSON.parse(fs.readFileSync(mk, "utf8")); } catch { marker = null; }
  return profileDatabase(db, schema, {
    folder: dir, name: opts.name, clubSha256: sha(ci(dir, "club.dat")), staffSha256: sha(ci(dir, "staff.dat")),
    exes: opts.exes === false ? [] : gameExesNear(dir), marker, files: fs.readdirSync(dir),
  });
}
