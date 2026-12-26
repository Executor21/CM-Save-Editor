import * as fs from "fs";
import * as path from "path";
import { CMError } from "./binary";
import { Database, JOURNAL, clearJournal, readJournal } from "./database";
import * as S from "./schema";
import template from "./blank_template.json";
import { CONFIG } from "./config";

export interface BlankOptions {
  eraseStaff: boolean;       // remove all players and non-players (the database keeps one placeholder person, like the Updater)
  eraseHistory: boolean;     // empty club / nation competition history as well
  /** together with eraseStaff: keep every person that is a player (with their staff record, if any) and remove only the people who are just staff */
  keepPlayers?: boolean;
  eraseOfficials?: boolean;  // replace the officials (referees...) by one placeholder (default: same as the Updater = true)
}

/** the placeholder records of the "Empty DB" written by CM01/02 Updater v0.0.5 (the editor crashes on tables with 0 records) */
const T = (name: keyof typeof template) => Buffer.from(template[name], "base64");
export const templateFile = (name: string): Buffer => T(name as keyof typeof template);
const STAFF_SIZE = 110, NP_SIZE = 68, PL_SIZE = 70, PF_SIZE = 52;

interface Entry { name: string; tid: number; count: number; offset: number; version: number }
const HDR = 8, ENT = 67;
export function readIndex(b: Buffer): { head: Buffer; entries: Entry[] } {
  const entries: Entry[] = [];
  const n = Math.floor((b.length - HDR) / ENT);   // trailing bytes (some databases have stray zero bytes) are ignored
  for (let i = 0; i < n; i++) {
    const o = HDR + i * ENT; let end = b.indexOf(0, o); if (end < 0 || end > o + 51) end = o + 51;
    entries.push({ name: b.toString("latin1", o, end), tid: b.readInt32LE(o + 51), count: b.readInt32LE(o + 55), offset: b.readInt32LE(o + 59), version: b.readInt32LE(o + 63) });
  }
  return { head: b.subarray(0, HDR), entries };
}
export function writeIndex(head: Buffer, entries: Entry[]): Buffer {
  const out = Buffer.alloc(HDR + entries.length * ENT); head.copy(out, 0);
  entries.forEach((e, i) => { const o = HDR + i * ENT; out.write(e.name, o, "latin1"); out.writeInt32LE(e.tid, o + 51); out.writeInt32LE(e.count, o + 55); out.writeInt32LE(e.offset, o + 59); out.writeInt32LE(e.version, o + 63); });
  return out;
}

/**
 * Creates a blank database in outDir from a template database folder: same clubs, nations, competitions and name tables,
 * but without people. Mirrors the output of the CM01/02 Updater: every table that held people keeps exactly one placeholder
 * record (an empty table makes the CM01/02 Editor crash), staff.dat is written in the 110-byte layout with staff preferences.
 * The template is never modified.
 */
/** removes everybody who is not a player; the remaining people are renumbered, rosters and counters are recomputed */
function keepPlayersOnly(dir: string): { kept: number; removed: number } {
  return compactPeople(dir, (db, sid) => db.po(sid) >= 0, false, false);
}

/** keeps the people for whom keep() is true; the rest are removed and everybody is renumbered (staff.dat only; the history files must be reset by the caller) */
export function compactPeople(dir: string, keep: (db: Database, sid: number) => boolean, backup: boolean, remapFav: boolean, keepJournal = false): { kept: number; removed: number; backup: string } {
  const db = new Database(dir);
  const kept: number[] = [];
  for (let sid = 0; sid < db.nStaff; sid++) if (keep(db, sid)) kept.push(sid);
  if (!kept.length) throw new CMError("nobody would be left in the database");
  const newOf = new Map<number, number>(); kept.forEach((sid, i) => newOf.set(sid, i));
  const removed = db.nStaff - kept.length, L = db.L, v2 = db.layout === "v2";
  // people named in other people's records (favourite and disliked people, a manager's preferred player of each position) get their new numbers;
  // a person who is gone leaves the place empty. Numbers past the last person (left over in the SI databases) are nobody and stay.
  const remapIds = (b: Buffer, off: number, count: number) => { for (let k = 0; k < count; k++) { const old = b.readInt32LE(off + 4 * k); if (old >= 0 && old < db.nStaff) b.writeInt32LE(newOf.get(old) ?? -1, off + 4 * k); } };
  const st: Buffer[] = [], np: Buffer[] = [], pl: Buffer[] = [], pf: Buffer[] = [];
  kept.forEach((sid, newId) => {
    const rec = Buffer.from(db.sbuf.subarray(db.so(sid), db.so(sid) + L.size));
    rec.writeInt32LE(newId, S.S_ID);
    const po = db.po(sid), no = db.nOff(sid);
    if (po >= 0) { const p = Buffer.from(db.sbuf.subarray(po, po + S.PL_SIZE)); p.writeInt32LE(pl.length, 0); rec.writeInt32LE(pl.length, L.pl_ptr); pl.push(p); }
    else rec.writeInt32LE(-1, L.pl_ptr);
    if (no >= 0) { const n = Buffer.from(db.sbuf.subarray(no, no + S.NP_SIZE)); n.writeInt32LE(np.length, 0); remapIds(n, S.NP_PREF0, 8); rec.writeInt32LE(np.length, L.np_ptr); np.push(n); }
    else rec.writeInt32LE(-1, L.np_ptr);
    if (v2 && L.pf_ptr !== null) {
      const pi = db.sbuf.readInt32LE(db.so(sid) + L.pf_ptr);
      if (pi >= 0 && pi < db.nPf) { const f = Buffer.from(db.sbuf.subarray(db.pfOff + pi * S.PREF_SIZE, db.pfOff + (pi + 1) * S.PREF_SIZE)); f.writeInt32LE(pf.length, 0); rec.writeInt32LE(pf.length, L.pf_ptr);
        remapIds(f, S.PREF_STAFF, 6);
        pf.push(f); }
      else rec.writeInt32LE(-1, L.pf_ptr);
    }
    if (!v2) remapIds(rec, S.V1_PREF_STAFF, 6);
    st.push(rec);
  });
  db.sbuf = Buffer.concat([...st, ...np, ...pl, ...pf]);
  db.nStaff = st.length; db.nNp = np.length; db.nPl = pl.length; db.nPf = pf.length;
  db.resetMembers();
  // nobody keeps an old staff number: clear rosters and the favourite / disliked staff of every club, then rebuild the rosters from the people
  for (let c = 0; c < db.nDom + db.nNat; c++) {
    const cb = db.clubBuf(c); if (!cb) continue;
    const [buf, o] = cb;
    for (let k = 0; k < 3; k++) {
      for (const off of [S.C_FAVSTAFF, S.C_DISSTAFF]) {
        const old = remapFav ? buf.readInt32LE(o + off + 4 * k) : -1;
        buf.writeInt32LE(newOf.get(old) ?? -1, o + off + 4 * k);
      }
    }
    db.writeRoster(c, new Array(S.ROSTER_N).fill(-1));
  }
  db.repairDerived();
  const bk = db.save(backup, keepJournal) ?? "";
  return { kept: kept.length, removed, backup: bk };
}

/** Deletes people from a database. The remaining people get new staff numbers; the career / competition history files (which refer to the old numbers) are replaced by placeholders. A backup is made first. */
export function deletePeople(dir: string, ids: number[]): { removed: number; remaining: number; backup: string } {
  const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`);
  const gone = new Set(ids);
  const probe = new Database(dir);
  if (probe.problems.length) throw new CMError("the database is damaged: " + probe.problems.join("; "));
  for (const id of gone) if (id < 0 || id >= probe.nStaff) throw new CMError(`staff_id ${id} does not exist`);
  const r = compactPeople(dir, (_db, sid) => !gone.has(sid), true, true, true);
  // histories refer to the old numbers: placeholders (the old files are copied into the backup folder)
  const rd = (f: string) => fs.readFileSync(path.join(dir, f));
  const { head, entries } = readIndex(rd("index.dat"));
  for (const [file, tid] of [["staff_history.dat", 17], ["staff_comp_history.dat", 18]] as const) {
    const fp = path.join(dir, file);
    if (r.backup && fs.existsSync(fp)) { try { fs.copyFileSync(fp, path.join(r.backup, file)); } catch { /* backup folder missing: ignore */ } }
    fs.writeFileSync(fp, T(file));
    for (const e of entries) if (e.name === file) { e.count = 1; e.offset = 0; }
    void tid;
  }
  const ib = path.join(dir, "index.dat");
  if (r.backup) { try { fs.copyFileSync(ib, path.join(r.backup, "index.dat.before_history")); } catch { /* ignore */ } }
  fs.writeFileSync(ib, writeIndex(head, entries));
  const check = new Database(dir);
  if (check.problems.length) throw new CMError("verification failed - restore the backup in " + r.backup + ": " + check.problems.join("; "));
  clearJournal(dir);
  return { removed: gone.size, remaining: check.nStaff, backup: r.backup };
}

export function createBlank(srcDir: string, outDir: string, opt: BlankOptions): { files: number; summary: string[] } {
  const src = path.resolve(srcDir), out = path.resolve(outDir);
  if (src === out) throw new CMError("the new database must be created in a different folder than the template");
  if (fs.existsSync(out) && fs.readdirSync(out).length) throw new CMError("the destination folder is not empty");
  const probe = new Database(src);
  if (probe.problems.length) throw new CMError("the template database is damaged: " + probe.problems.join("; "));
  fs.mkdirSync(out, { recursive: true });
  for (const f of fs.readdirSync(src)) {
    const p = path.join(src, f);
    if (fs.statSync(p).isFile() && !f.endsWith(".tmp") && f !== JOURNAL) fs.copyFileSync(p, path.join(out, f));
  }
  let keptInfo: { kept: number; removed: number } | null = null;
  if (opt.eraseStaff && opt.keepPlayers) { keptInfo = keepPlayersOnly(out); opt = { ...opt, eraseStaff: false }; }
  const rd = (f: string) => fs.readFileSync(path.join(out, f));
  const wr = (f: string, b: Buffer) => fs.writeFileSync(path.join(out, f), b);
  const { head, entries } = readIndex(rd("index.dat"));
  const summary: string[] = [];
  const setEntry = (name: string, tid: number, count: number, offset: number, version?: number) => {
    const hits = entries.filter(e => e.tid === tid && e.name === name);
    if (!hits.length) entries.push({ name, tid, count, offset, version: version ?? 1 });
    for (const e of hits) { e.count = count; e.offset = offset; if (version !== undefined) e.version = version; }
  };
  const placeholder = (file: string, tid: number) => {
    const b = T(file as keyof typeof template); wr(file, b);
    for (const e of entries) if (e.name === file) e.count = 1, e.offset = 0;
    return tid;
  };
  const useCounts: Record<S.NameKind, Map<number, number>> = { first: new Map(), second: new Map(), common: new Map() };
  const use = (k: S.NameKind, i: number) => { if (i >= 0) useCounts[k].set(i, (useCounts[k].get(i) ?? 0) + 1); };

  if (opt.eraseStaff) {
    const had = probe.nStaff;
    const staff = T("staff.dat");
    if (staff.length !== STAFF_SIZE + NP_SIZE + PL_SIZE + PF_SIZE) throw new CMError("internal: bad placeholder template");
    wr("staff.dat", staff);
    // youth-player table (id 8) does not exist in the new layout; staff preferences table (id 22) does
    for (let i = entries.length - 1; i >= 0; i--) if (entries[i].tid === 8 && entries[i].name === "staff.dat") entries.splice(i, 1);
    setEntry("staff.dat", S.T_STAFF, 1, 0, 2);
    setEntry("staff.dat", S.T_NONPLAYER, 1, STAFF_SIZE, 2);
    setEntry("staff.dat", S.T_PLAYER, 1, STAFF_SIZE + NP_SIZE, 2);
    setEntry("staff.dat", S.T_PREFS, 1, STAFF_SIZE + NP_SIZE + PL_SIZE, 1);
    use("first", staff.readInt32LE(S.S_FIRST)); use("second", staff.readInt32LE(S.S_SECOND)); use("common", staff.readInt32LE(S.S_COMMON));
    // clubs: nobody works anywhere any more
    for (const f of ["club.dat", "nat_club.dat"]) {
      const b = rd(f);
      for (let c = 0; c < b.length / S.CLUB_SIZE; c++) {
        const o = c * S.CLUB_SIZE;
        for (let k = 0; k < S.ROSTER_N; k++) b.writeInt32LE(-1, o + S.ROSTER0 + 4 * k);
        for (let k = 0; k < 3; k++) { b.writeInt32LE(-1, o + S.C_FAVSTAFF + 4 * k); b.writeInt32LE(-1, o + S.C_DISSTAFF + 4 * k); }
      }
      wr(f, b);
    }
    // nations: staff counter (the placeholder person belongs to the nation in its record)
    const nb = rd("nation.dat"), nN = nb.length / S.NATION_SIZE;
    const pn = staff.readInt32LE(S.S_NATION1);
    for (let n = 0; n < nN; n++) nb.writeInt32LE(n === pn ? 1 : 0, n * S.NATION_SIZE + S.N_STAFF);
    wr("nation.dat", nb);
    // staff career / competition history refers to people that no longer exist
    placeholder("staff_history.dat", 17); placeholder("staff_comp_history.dat", 18);
    summary.push(`removed ${had} people (players and non-players); one placeholder person is kept, as in the Updater`);
  }
  if (keptInfo) {
    placeholder("staff_history.dat", 17); placeholder("staff_comp_history.dat", 18);   // career history of the removed people
    summary.push(`kept ${keptInfo.kept} players (with their staff data, if they had any); removed ${keptInfo.removed} people who were only staff`);
  }
  if (opt.eraseHistory && !CONFIG.blankKeepsLastSeason) {
    placeholder("club_comp_history.dat", 19); placeholder("nation_comp_history.dat", 20);
    summary.push("emptied competition history (one placeholder record each)");
  } else if (opt.eraseHistory) {
    // Keep the latest season of every competition (not an empty file): the game reads the last winner of
    // some competitions (the European Champions League for the Intercontinental Cup, the Asian and African cups...)
    // and stops with world_club_cup..cpp 209 / comp_stats 1664 when there is none.
    let keptRows = 0;
    for (const f of ["club_comp_history.dat", "nation_comp_history.dat"]) {
      if (!fs.existsSync(path.join(out, f))) { placeholder(f, f.startsWith("club") ? 19 : 20); continue; }
      const b = rd(f), best = new Map<number, number>();
      for (let i = 0; i + 26 <= b.length; i += 26) {
        const c = b.readInt32LE(i + 4), o = best.get(c);
        if (o === undefined || b.readUInt16LE(i + 8) >= b.readUInt16LE(o + 8)) best.set(c, i);
      }
      const rows = [...best.values()].sort((x, y) => x - y).map((o, n) => { const r = Buffer.from(b.subarray(o, o + 26)); r.writeInt32LE(n, 0); return r; });
      if (!rows.length) { placeholder(f, f.startsWith("club") ? 19 : 20); continue; }
      wr(f, Buffer.concat(rows)); for (const e of entries) if (e.name === f) { e.count = rows.length; e.offset = 0; }
      keptRows += rows.length;
    }
    summary.push(`competition history cut down to the latest season of each competition (${keptRows} records)`);
  }
  if (opt.eraseStaff) {
    if (opt.eraseOfficials !== false && fs.existsSync(path.join(out, "officials.dat"))) {
      const o = T("officials.dat"); wr("officials.dat", o); for (const e of entries) if (e.name === "officials.dat") e.count = 1, e.offset = 0;
      use("first", o.readInt32LE(4)); use("second", o.readInt32LE(8));
      summary.push("officials replaced by one placeholder");
    } else if (fs.existsSync(path.join(out, "officials.dat"))) {
      const o = rd("officials.dat");
      for (let i = 0; i < o.length / S.OFFICIAL_SIZE; i++) { use("first", o.readInt32LE(i * S.OFFICIAL_SIZE + 4)); use("second", o.readInt32LE(i * S.OFFICIAL_SIZE + 8)); }
    }
    // the name rows keep their weights (byte +59 is the game's pick weight for new players' names, not a use count)
  }
  wr("index.dat", writeIndex(head, entries));
  // own consistency check on the result
  let check = new Database(out);
  if (check.problems.length) throw new CMError("internal check failed: " + check.problems.join("; "));
  // old databases (70-71 ...) keep wrong club / staff counters in nation.dat: they are recomputed from the clubs and people
  const d0 = CONFIG.blankKeepsLastSeason ? check.derivedProblems() : { nations: 0, rosters: 0 };
  if (d0.nations || d0.rosters) {
    const fx = check.repairDerived();
    for (const [f, buf] of [["nation.dat", check.nbuf], ["club.dat", check.cbuf], ["nat_club.dat", check.ncbuf]] as [string, Buffer][]) if (check.dirty.has(f)) fs.writeFileSync(path.join(out, f), buf);
    summary.push(`recomputed the counters of ${fx.nations} nations and the places of ${fx.rosters} clubs (the old database had them wrong)`);
    check = new Database(out);
  }
  const d = check.derivedProblems();
  if (d.rosters || d.names || d.nations) throw new CMError("internal check failed: derived data of the new database is inconsistent " + JSON.stringify(d));
  summary.push(`${check.nDom} clubs, ${check.nations.length} nations, ${check.comps.length} competitions kept`);
  return { files: fs.readdirSync(out).length, summary };
}
