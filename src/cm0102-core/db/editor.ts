// Editor functions: browse, read one person, save edits / new people / career history, delete people.
// Every write goes through the same checked import pipeline as the CM Database Tool (planPeople + applyAndVerify):
// backup first, journal while writing, everything re-read from disk and verified afterwards.
import { CONFIG } from "./config";
import * as fs from "fs";
import * as path from "path";
import { CMError, norm } from "./binary";
import { Database, readJournal, clearJournal } from "./database";
import { ImportOptions, InRow, Plan, planPeople } from "./importer";
import { applyAndVerify, buildReport, Report } from "./api";
import { staffRow, Row } from "./rows";
import { compactPeople, templateFile } from "./blank";
import * as S from "./schema";
import { progress } from "./progress";

// ---------------------------------------------------------------- career history (staff_history.dat)
// record of 17 bytes: id int32, staff int32, year int16, club int32, on_loan byte (0 / 255), apps byte, goals byte
export const HIST_FILE = "staff_history.dat", HIST_TID = 17, HIST_SIZE = 17;
export const COMP_HIST_FILE = "staff_comp_history.dat", COMP_HIST_TID = 18, COMP_HIST_SIZE = 58;
/** staff ids inside a staff_comp_history record (1st, 2nd and 3rd place) */
const COMP_HIST_STAFF = [18, 34, 50];

export interface HistRec { staff: number; year: number; club: number; loan: boolean; apps: number; goals: number }
export interface HistRow { year: number; club: string; club_id: number; loan: boolean; apps: number; goals: number; warnings: string[] }

/** the database lists staff_history.dat in index.dat and has the file */
export function hasHistory(db: Database): boolean { return db.byTid.has(HIST_TID) && fs.existsSync(path.join(db.dir, HIST_FILE)); }

export function readHistory(dir: string): HistRec[] {
  const p = path.join(dir, HIST_FILE);
  if (!fs.existsSync(p)) return [];
  const b = fs.readFileSync(p), out: HistRec[] = [];
  for (let i = 0; i + HIST_SIZE <= b.length; i += HIST_SIZE)
    out.push({ staff: b.readInt32LE(i + 4), year: b.readInt16LE(i + 8), club: b.readInt32LE(i + 10), loan: b[i + 14] !== 0, apps: b[i + 15], goals: b[i + 16] });
  return out;
}
/** writes the records with fresh sequential ids; an empty table keeps one placeholder record (CM tools crash on empty tables) */
export function encodeHistory(recs: HistRec[]): Buffer {
  if (!recs.length) return templateFile(HIST_FILE);
  const b = Buffer.alloc(recs.length * HIST_SIZE);
  recs.forEach((r, i) => {
    const o = i * HIST_SIZE;
    b.writeInt32LE(i, o); b.writeInt32LE(r.staff, o + 4); b.writeInt16LE(r.year, o + 8); b.writeInt32LE(r.club, o + 10);
    b[o + 14] = r.loan ? 255 : 0; b[o + 15] = r.apps; b[o + 16] = r.goals;
  });
  return b;
}
const HIST_WARN_MIN = () => CONFIG.startYear - 51, HIST_WARN_MAX = () => CONFIG.startYear + 1;   // the official editor's validation removes entries outside 1950-2001
function histWarnings(db: Database, r: HistRec, sameYear: number): string[] {
  const w: string[] = [];
  if (r.year < HIST_WARN_MIN()) w.push(`year before ${HIST_WARN_MIN()}`);
  if (r.year >= HIST_WARN_MAX()) w.push(`year ${HIST_WARN_MAX()} or later (the game starts in ${CONFIG.startYear})`);
  if (r.club < 0) w.push("no club");
  else if (!db.clubName(r.club)) w.push("unknown club id " + r.club);
  if (sameYear > 1 && !r.loan) w.push("more than one club in the same year");
  return w;
}
function histRows(db: Database, recs: HistRec[]): HistRow[] {
  const per = new Map<number, number>();
  for (const r of recs) per.set(r.year, (per.get(r.year) ?? 0) + 1);
  return recs.slice().sort((a, b) => a.year - b.year || Number(a.loan) - Number(b.loan))
    .map(r => ({ year: r.year, club: db.clubName(r.club), club_id: r.club, loan: r.loan, apps: r.apps, goals: r.goals, warnings: histWarnings(db, r, per.get(r.year) ?? 0) }));
}

// ---------------------------------------------------------------- browsing
export type EdKind = "players" | "nonplayers";
export interface EdCond { field: string; op: ">=" | "<=" | "=" | "!="; value: string }
export interface EdFilter { nation?: string; /** which nationality the nation filter looks at: 1st or 2nd (default), only the 1st, only the 2nd */ nationWhich?: "any" | "first" | "second"; club?: string; position?: string; minAge?: number; maxAge?: number; minCa?: number; minPa?: number; job?: number; conds?: EdCond[] }
export interface EdListRow { staff_id: number; name: string; nation: string; club: string; job: string; age: number | ""; position: string; ca: number; pa: number; value: number; contract_end: string }
export interface EdListResult { total: number; rows: EdListRow[]; gameYear: number }

const GAME_DATE = { get y() { return CONFIG.startYear; }, m: 7, d: 1 };   // ages as the game sees them at the start of 2001/02
function ageOf(dob: string, yob: number): number | "" {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (m) { let a = GAME_DATE.y - +m[1]; if (+m[2] > GAME_DATE.m || (+m[2] === GAME_DATE.m && +m[3] > GAME_DATE.d)) a--; return a; }
  return yob > 1800 ? GAME_DATE.y - yob : "";
}
/** the positions a player is rated 15+ in, written the way the game does, e.g. "D/DM C" or "AM/ST RLC" */
function positionText(row: Row): string {
  const g = (k: string) => Number(row[k] ?? 0) >= 15;
  const out: string[] = [];
  if (g("gk")) out.push("GK");
  const lanes = (["sw", "d", "dm", "wb", "m", "am", "st"] as const).filter(g).map(k => k.toUpperCase());
  const sides = (g("right") ? "R" : "") + (g("left") ? "L" : "") + (g("centre") ? "C" : "");
  if (lanes.length) out.push(lanes.join("/") + (sides && !(lanes.length === 1 && lanes[0] === "SW") ? " " + sides : ""));
  return out.join(", ");
}

export function edList(dir: string, kind: EdKind, query: string, filter: EdFilter = {}, sort = "name", desc = false, offset = 0, limit = 200): EdListResult {
  const db = new Database(dir);
  const q = norm(query || "").trim(), qid = /^\d+$/.test(q) ? Number(q) : -1;
  const nat = filter.nation ? norm(filter.nation) : "", club = filter.club ? norm(filter.club) : "", pos = (filter.position || "").toUpperCase();
  const all: EdListRow[] = [];
  for (let sid = 0; sid < db.nStaff; sid++) {
    if (kind === "players" ? db.po(sid) < 0 : !db.hasNp(sid)) continue;
    const r = staffRow(db, sid, kind);
    const name = db.fullName(sid);
    if (q && sid !== qid && !norm(name).includes(q) && !norm(`${r.first_name} ${r.second_name}`).includes(q) && !norm(String(r.club)).includes(q) && !norm(String(r.nation1)).includes(q)) continue;
    if (nat) {
      const n1 = norm(String(r.nation1)) === nat, n2 = norm(String(r.nation2)) === nat, w = filter.nationWhich ?? "any";
      if (w === "first" ? !n1 : w === "second" ? !n2 : !(n1 || n2)) continue;
    }
    if (club && norm(String(r.club)) !== club) continue;
    const age = ageOf(String(r.dob), Number(r.year_of_birth));
    if (filter.minAge !== undefined && (age === "" || age < filter.minAge)) continue;
    if (filter.maxAge !== undefined && (age === "" || age > filter.maxAge)) continue;
    if (filter.minCa !== undefined && Number(r.ca) < filter.minCa) continue;
    if (filter.minPa !== undefined && Number(r.pa) < filter.minPa) continue;
    if (filter.job !== undefined && Number(r.club_job) !== filter.job) continue;
    if (filter.conds?.length && !filter.conds.every(c => {
      const v = r[c.field]; if (v === undefined) return false;
      const n = Number(v), w = Number(c.value), numeric = typeof v === "number" || (String(v).trim() !== "" && Number.isFinite(n));
      if (numeric && Number.isFinite(w)) return c.op === ">=" ? n >= w : c.op === "<=" ? n <= w : c.op === "=" ? n === w : n !== w;
      const a = norm(String(v)), b = norm(c.value);
      return c.op === "=" ? a === b : c.op === "!=" ? a !== b : c.op === ">=" ? a >= b : a <= b;
    })) continue;
    const position = kind === "players" ? positionText(r) : "";
    if (pos && !position.split(/[ ,/]+/).includes(pos)) continue;
    all.push({ staff_id: sid, name, nation: String(r.nation1), club: String(r.club), job: ALL_JOBS[Number(r.club_job)] ?? String(r.club_job_name), age, position, ca: Number(r.ca), pa: Number(r.pa), value: Number(r.value), contract_end: String(r.contract_end) });
  }
  const key = sort as keyof EdListRow;
  all.sort((a, b) => {
    const x = a[key], y = b[key];
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return (desc ? -c : c) || a.staff_id - b.staff_id;
  });
  return { total: all.length, rows: all.slice(offset, offset + limit), gameYear: GAME_DATE.y };
}

// ---------------------------------------------------------------- one person
export interface FieldMeta { name: string; lo: number; hi: number }
export interface EdPerson {
  staff_id: number; name: string; isPlayer: boolean; isNonPlayer: boolean;
  base: Row; player: Row | null; nonplayer: Row | null;
  history: HistRow[]; titles: number; hasHistory: boolean;
  meta: { player: FieldMeta[]; nonplayer: FieldMeta[]; staff: FieldMeta[]; jobs: Record<number, string> };
}
const meta = (f: S.Field[]): FieldMeta[] => f.map(x => ({ name: x.name, lo: x.lo, hi: x.hi }));

export function edGet(dir: string, sid: number): EdPerson {
  const db = new Database(dir);
  db.so(sid);   // throws for an unknown id
  const isPlayer = db.po(sid) >= 0, isNonPlayer = db.hasNp(sid);
  const hist = hasHistory(db) ? readHistory(dir).filter(r => r.staff === sid) : [];
  let titles = 0;
  const cp = path.join(dir, COMP_HIST_FILE);
  if (fs.existsSync(cp)) { const b = fs.readFileSync(cp); for (let i = 0; i + COMP_HIST_SIZE <= b.length; i += COMP_HIST_SIZE) if (COMP_HIST_STAFF.some(o => b.readInt32LE(i + o) === sid)) titles++; }
  const base = staffRow(db, sid, "staff");
  base.club_job_name = ALL_JOBS[Number(base.club_job)] ?? base.club_job_name;
  return {
    staff_id: sid, name: db.fullName(sid), isPlayer, isNonPlayer,
    base, player: isPlayer ? staffRow(db, sid, "players") : null, nonplayer: isNonPlayer ? staffRow(db, sid, "nonplayers") : null,
    history: histRows(db, hist), titles, hasHistory: hasHistory(db),
    meta: { player: meta(S.PLAYER_FIELDS), nonplayer: meta(S.NONPLAYER_FIELDS), staff: meta(S.STAFF_FIELDS), jobs: ALL_JOBS },
  };
}

// ---------------------------------------------------------------- saving
export interface EdHistIn { year: number | string; club: string; loan: boolean; apps: number | string; goals: number | string }
export interface EdSaveInput {
  /** field changes of existing people: column name -> new value (as typed); names (first/second/common_name) are allowed too */
  edits?: { staff_id: number; kind: EdKind; fields: Record<string, string> }[];
  /** new people: the same columns as an import file */
  creates?: { kind: EdKind; fields: Record<string, string> }[];
  /** the complete new career history of a person (replaces the old one) */
  history?: { staff_id: number; rows: EdHistIn[] }[];
}
export interface EdSaveResult { ok: boolean; errors: string[]; saved: Report[]; newIds: number[]; backups: string[] }

const NAME_COLS: Record<string, S.NameKind> = { first_name: "first", second_name: "second", common_name: "common" };
const NAME_OFF: Record<S.NameKind, number> = { first: S.S_FIRST, second: S.S_SECOND, common: S.S_COMMON };
const OPT: ImportOptions = { allowCreate: true, matchByName: false, deriveFromValue: false, autoFix: true, skipInvalid: false, skipRows: [] };

function emptyPlan(): Plan {
  return { changes: [], creates: [], clubEdits: [], errors: [], fixes: {}, skipped: [], rowErrors: new Map(), rowFixes: new Map(), touched: new Set(), sim: new Map(), duplicates: [], dupSkipped: 0, unknown: new Map() };
}
const cleanRowErrors = (errs: string[]) => errs.map(e => e.replace(/^row \d+:\s*/, ""));

/** checks the new career history of one person; returns the records or throws with every problem */
function parseHistory(db: Database, sid: number, rows: EdHistIn[]): HistRec[] {
  const errs: string[] = [], out: HistRec[] = [];
  const whole = (v: number | string, what: string, lo: number, hi: number, line: number): number => {
    const s = String(v ?? "").trim(), n = s === "" ? 0 : Number(s);
    if (!Number.isInteger(n) || n < lo || n > hi) { errs.push(`history line ${line}: ${what} must be a whole number ${lo}-${hi} (is "${s}")`); return 0; }
    return n;
  };
  rows.forEach((r, i) => {
    const line = i + 1;
    const year = whole(r.year, "year", 1850, 2100, line), apps = whole(r.apps, "apps", 0, 255, line), goals = whole(r.goals, "goals", 0, 255, line);
    let club = -1;
    const cn = String(r.club ?? "").trim();
    if (cn) {
      const id = /^#\d+$/.test(cn) ? Number(cn.slice(1)) : db.clubId.get(norm(cn));
      if (id === undefined || !db.clubName(id)) errs.push(`history line ${line}: club "${cn}" is not in the database`);
      else club = id;
    }
    out.push({ staff: sid, year, club, loan: !!r.loan, apps, goals });
  });
  if (errs.length) throw new CMError(errs.join("\n"));
  return out;
}

export async function edSave(dir: string, input: EdSaveInput): Promise<EdSaveResult> {
  { const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`); }
  const res: EdSaveResult = { ok: false, errors: [], saved: [], newIds: [], backups: [] };
  const edits = input.edits ?? [], creates = input.creates ?? [], hist = input.history ?? [];
  // names are handled here (the import never renames people); everything else goes through the import checks, one pass per kind
  const passes: EdKind[] = ["players", "nonplayers"];
  const nameEdits = new Map<number, Partial<Record<S.NameKind, string>>>();
  for (const e of edits) for (const [k, v] of Object.entries(e.fields)) if (k in NAME_COLS) {
    if (!nameEdits.has(e.staff_id)) nameEdits.set(e.staff_id, {});
    nameEdits.get(e.staff_id)![NAME_COLS[k]] = String(v ?? "").trim();
  }
  // check everything first, write nothing while there is any error
  const probe = new Database(dir);
  if (probe.problems.length) throw new CMError("the database is damaged: " + probe.problems.join("; "));
  const histParsed = new Map<number, HistRec[]>();
  if (hist.length && !hasHistory(probe)) res.errors.push("this database has no career history table (staff_history.dat in index.dat)");
  else for (const h of hist) {
    try { probe.so(h.staff_id); histParsed.set(h.staff_id, parseHistory(probe, h.staff_id, h.rows)); }
    catch (e: any) { res.errors.push(`${safeName(probe, h.staff_id)}: ${e.message}`); }
  }
  for (const [sid, nm] of nameEdits) {
    try { probe.so(sid); } catch (e: any) { res.errors.push(e.message); continue; }
    const o = probe.so(sid), b = probe.sbuf;
    const after = { first: probe.nameText("first", b.readInt32LE(o + S.S_FIRST)), second: probe.nameText("second", b.readInt32LE(o + S.S_SECOND)), common: probe.nameText("common", b.readInt32LE(o + S.S_COMMON)), ...nm };
    if (!after.common && !(after.first && after.second)) res.errors.push(`${safeName(probe, sid)}: a person needs a common name or both first and second name`);
    for (const [k, v] of Object.entries(nm)) if (v && v.length > 50) res.errors.push(`${safeName(probe, sid)}: ${k} name is longer than 50 letters`);
  }
  const rowsFor = (kind: EdKind): InRow[] => [
    ...edits.filter(e => e.kind === kind).map(e => {
      const r: InRow = { staff_id: String(e.staff_id) };
      for (const [k, v] of Object.entries(e.fields)) if (!(k in NAME_COLS)) r[k] = String(v ?? "");
      return r;
    }).filter(r => Object.keys(r).length > 1),
    ...creates.filter(c => c.kind === kind).map(c => { const r: InRow = {}; for (const [k, v] of Object.entries(c.fields)) r[k] = String(v ?? ""); delete r.staff_id; return r; }),
  ];
  for (const e of edits) if ("club_job" in e.fields) {
    const job = Number(e.fields.club_job);
    try {
      const hasPl = probe.po(e.staff_id) >= 0, hasNp = probe.hasNp(e.staff_id);
      if ((needsPlayer(job) && !hasPl) || (needsNonPlayer(job) && !hasNp) || (!needsPlayer(job) && hasPl) || (job === 11 && hasNp))
        res.errors.push(`${safeName(probe, e.staff_id)}: changing the job to "${ALL_JOBS[job] ?? job}" turns a player into staff or staff into a player - use "Change job / role" for that`);
    } catch (x: any) { res.errors.push(x.message); }
  }
  for (const kind of passes) {
    const rows = rowsFor(kind);
    if (!rows.length) continue;
    const plan = planPeople(probe, kind, rows, OPT);
    // the import's "no free place" message is written for import files; give the editor's one (who holds the places)
    const futureName = new Map(plan.creates.map(c => [c.spec.futureSid, String(c.spec.common || `${c.spec.first} ${c.spec.second}`)] as [number, string]));
    const nameOf = (x: number) => x < probe.nStaff ? safeName(probe, x) : (futureName.get(x) ?? "new person");
    const moved = new Set([...edits.filter(e => e.kind === kind).map(e => e.staff_id), ...futureName.keys()]);
    plan.errors = plan.errors.map(e => {
      const m = /club ".*" \(id (\d+)\): no free place/.exec(e);
      if (!m) return e;
      const cid = Number(m[1]), members = plan.sim.get(cid) ?? [], jobOf = new Map(members);
      const failed = Database.buildRoster(members).failed;
      const target = members.find(([x]) => moved.has(x) && failed.some(f => sameGroup(jobOf.get(f)!, jobOf.get(x)!)))?.[0] ?? failed[0];
      return target === undefined ? e : "no free place: " + JSON.stringify(placeInfo(probe, cid, target, jobOf.get(target)!, members, nameOf));
    });
    if (plan.errors.length) res.errors.push(...cleanRowErrors(plan.errors).map(e => (kind === "players" || e.startsWith("no free place") ? "" : "staff: ") + e));
  }
  if (res.errors.length) return res;

  // write: one verified pass per kind; the names and the history go with the last pass
  const todo = passes.filter(k => rowsFor(k).length);
  if (!todo.length && (nameEdits.size || histParsed.size)) todo.push("players");
  for (let i = 0; i < todo.length; i++) {
    const kind = todo[i], last = i === todo.length - 1;
    const db = new Database(dir);
    const rows = rowsFor(kind);
    const plan = rows.length ? planPeople(db, kind, rows, OPT) : emptyPlan();
    if (plan.errors.length) { res.errors.push(...cleanRowErrors(plan.errors)); return res; }
    const rep = buildReport(db, kind, plan, rows.length);
    // club places: nobody who has a place may lose it because of this save (the import only checks the people it moves)
    const placesBefore = new Map<number, Set<number>>();
    for (const c of plan.touched) placesBefore.set(c, new Set(Database.buildRoster(db.members().get(c) ?? []).failed));
    const extra = (d: Database, newIds: number[]) => {
      d.resetMembers();
      const touchedIds = new Set([...edits.filter(e => e.kind === kind).map(e => e.staff_id), ...newIds]);
      for (const [c, before] of placesBefore) {
        const members = d.members().get(c) ?? [];
        const lost = Database.buildRoster(members).failed.filter(x => !before.has(x));
        if (lost.length) {
          // name the job of the person this save moved in (the one displaced may be somebody else in the same job group)
          const jobOf = new Map(members);
          const target = members.find(([x]) => touchedIds.has(x) && sameGroup(jobOf.get(x)!, jobOf.get(lost[0])!))?.[0] ?? lost[0];
          throw new CMError("no free place: " + JSON.stringify(placeInfo(d, c, target, jobOf.get(target)!, members)));
        }
      }
      return last ? applyExtra(d, dir, nameEdits, histParsed) : undefined;
    };
    let r: Report;
    try { r = applyAndVerify(dir, kind, db, plan, rep, extra); }
    catch (e: any) { if (/no free place/.test(e.message) && !res.saved.length) { res.errors.push(e.message); return res; } throw e; }
    res.saved.push(r); if (r.backup) res.backups.push(r.backup);
    res.newIds.push(...(r.newIds ?? []));
  }
  res.ok = true;
  return res;
}
function safeName(db: Database, sid: number): string { try { return db.fullName(sid) || `staff ${sid}`; } catch { return `staff ${sid}`; } }

/** applies name and history edits to the database before it is saved; returns the check that runs on the re-read database */
function applyExtra(db: Database, dir: string, names: Map<number, Partial<Record<S.NameKind, string>>>, hist: Map<number, HistRec[]>): (db2: Database) => void {
  const wantNames = new Map<number, string>();
  for (const [sid, nm] of names) {
    const o = db.so(sid), nation = db.sbuf.readInt32LE(o + S.S_NATION1);
    for (const [k, text] of Object.entries(nm) as [S.NameKind, string][]) {
      const old = db.sbuf.readInt32LE(o + NAME_OFF[k]);
      if (db.nameText(k, old) === text) continue;
      db.dropName(k, old);
      db.sbuf.writeInt32LE(text ? db.getName(k, text, nation) : -1, o + NAME_OFF[k]);
    }
    wantNames.set(sid, db.fullName(sid));
  }
  let histCount = -1;
  if (hist.size) {
    const recs = readHistory(dir).filter(r => !hist.has(r.staff) && !(r.staff === 0 && r.year === 1900 && r.club === -1 && r.apps === 0));   // placeholder record goes
    for (const [, rs] of hist) recs.push(...rs);
    db.extra.set(HIST_FILE, encodeHistory(recs));
    histCount = Math.max(1, recs.length);
    db.setIndex(HIST_TID, histCount, 0);
  }
  return (db2: Database) => {
    for (const k of ["first", "second", "common"] as S.NameKind[]) {
      const t = db2.byTid.get(S.T_NAME[k]);
      if (t && t.count !== db2.names[k].length / S.NAME_SIZE) throw new CMError(`verification failed: index.dat lists ${t.count} ${k} names, the file has ${db2.names[k].length / S.NAME_SIZE} - restore the latest backup!`);
    }
    for (const [sid, nm] of wantNames) if (db2.fullName(sid) !== nm) throw new CMError(`verification failed for the name of staff ${sid} - restore the latest backup!`);
    if (histCount >= 0) {
      const back = readHistory(dir);
      if (back.length !== histCount) throw new CMError("verification failed: career history count - restore the latest backup!");
      for (const [sid, rs] of hist) {
        const got = back.filter(r => r.staff === sid);
        if (got.length !== rs.length || rs.some((r, i) => got[i].year !== r.year || got[i].club !== r.club || got[i].apps !== r.apps || got[i].goals !== r.goals || got[i].loan !== r.loan))
          throw new CMError(`verification failed for the career history of staff ${sid} - restore the latest backup!`);
      }
    }
  };
}

// ---------------------------------------------------------------- deleting
/** Deletes people. Everybody after them is renumbered; unlike the bulk delete of the Database Tool, the career history and the
 *  award history of the people who stay are kept (renumbered), only the deleted people's entries are removed. */
/** `history`: the career history to use instead of the file (a merge moves lines first); written in the same backup */
export function edDelete(dir: string, ids: number[], history?: HistRec[]): { removed: number; remaining: number; historyRemoved: number; titlesCleared: number; backup: string } {
  { const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`); }
  const gone = new Set(ids);
  if (!gone.size) throw new CMError("nobody selected");
  const probe = new Database(dir);
  if (probe.problems.length) throw new CMError("the database is damaged: " + probe.problems.join("; "));
  for (const id of gone) if (!Number.isInteger(id) || id < 0 || id >= probe.nStaff) throw new CMError(`staff_id ${id} does not exist`);
  const newOf = new Map<number, number>();
  for (let sid = 0, n = 0; sid < probe.nStaff; sid++) if (!gone.has(sid)) newOf.set(sid, n++);
  const oldCount = probe.nStaff;
  const keptNames = [...newOf.keys()].filter((_, i) => i % 997 === 0).map(sid => [newOf.get(sid)!, probe.fullName(sid)] as [number, string]);
  // history files are read before anything changes
  const withHist = hasHistory(probe);
  const histOld = withHist ? (history ?? readHistory(dir)) : [];
  const cp = path.join(dir, COMP_HIST_FILE), compOld = fs.existsSync(cp) ? fs.readFileSync(cp) : null;
  progress("apply", 0, 0, true);
  const r = compactPeople(dir, (_db, sid) => !gone.has(sid), true, true, true);   // keeps the journal: the history files follow
  try {
    for (const f of [HIST_FILE, COMP_HIST_FILE]) { const p = path.join(dir, f); if (r.backup && fs.existsSync(p)) fs.copyFileSync(p, path.join(r.backup, f)); }
    const db = new Database(dir);
    const hist: HistRec[] = [];
    let historyRemoved = 0;
    for (const h of histOld) {
      if (h.staff < 0) { hist.push(h); continue; }   // entries without a person stay as they were
      const n = newOf.get(h.staff);
      if (n === undefined) { historyRemoved++; continue; }
      hist.push({ ...h, staff: n });
    }
    if (withHist) {
      const hb = encodeHistory(hist);
      fs.writeFileSync(path.join(dir, HIST_FILE), hb);
      db.setIndex(HIST_TID, hb.length / HIST_SIZE, 0);
    }
    let titlesCleared = 0;
    if (compOld) {
      const c = Buffer.from(compOld);
      for (let i = 0; i + COMP_HIST_SIZE <= c.length; i += COMP_HIST_SIZE)
        for (const o of COMP_HIST_STAFF) {
          const s = c.readInt32LE(i + o);
          if (s < 0) continue;
          const n = newOf.get(s);
          if (n === undefined) titlesCleared++;
          c.writeInt32LE(n ?? -1, i + o);
        }
      fs.writeFileSync(cp, c);
    }
    fs.writeFileSync(path.join(dir, "index.dat"), db.index);
    const check = new Database(dir);
    if (check.problems.length) throw new CMError(check.problems.join("; "));
    if (check.nStaff !== oldCount - gone.size) throw new CMError(`staff count is ${check.nStaff}, expected ${oldCount - gone.size}`);
    for (const [sid, nm] of keptNames) if (check.fullName(sid) !== nm) throw new CMError(`staff ${sid} should be ${nm}`);
    if (withHist && readHistory(dir).length !== Math.max(1, hist.length)) throw new CMError("career history count");
    clearJournal(dir);
    return { removed: gone.size, remaining: check.nStaff, historyRemoved, titlesCleared, backup: r.backup };
  } catch (e: any) {
    throw new CMError(`verification after delete failed (${e.message}) - restore the backup in ${r.backup}!`);
  }
}

/** job codes found in the SI database that the import/export tools do not name (worked out from who holds them:
 *  e.g. 17 = journalists such as José Manuel Delgado, 3 = chief executives such as Rick Parry) */
export const ALL_JOBS: Record<number, string> = { 0: "No job", ...S.JOB_NAMES, 2: "Director", 3: "Managing Director", 4: "Director of Football", 7: "Reserve Manager", 17: "Journalist / media" };
export function edLookups(dir: string): { nations: string[]; clubs: string[]; jobs: Record<number, string>; meta: { player: FieldMeta[]; nonplayer: FieldMeta[]; staff: FieldMeta[] } } {
  const db = new Database(dir);
  const clubs = [...new Set(db.clubNames.slice(0, db.nDom).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return { nations: [...db.nations].filter(Boolean).sort((a, b) => a.localeCompare(b)), clubs, jobs: ALL_JOBS,
    meta: { player: meta(S.PLAYER_FIELDS), nonplayer: meta(S.NONPLAYER_FIELDS), staff: meta(S.STAFF_FIELDS) } };
}

// ---------------------------------------------------------------- name tables in index.dat
/** names that are in the name files but past the count in index.dat (the game never reads them) */
export function edNameIndexCheck(dir: string): { kind: S.NameKind; index: number; file: number; used: number }[] { return nameIndexProblems(new Database(dir)); }
/** name files whose index.dat count is below the rows that people use: the game does not read those names. Rows past
 *  the count that nobody uses are left alone (several community databases end a name file with one such row). */
export function nameIndexProblems(db: Database): { kind: S.NameKind; index: number; file: number; used: number }[] {
  const out: { kind: S.NameKind; index: number; file: number; used: number }[] = [];
  const OFF: Record<S.NameKind, number> = { first: S.S_FIRST, second: S.S_SECOND, common: S.S_COMMON };
  for (const k of ["first", "second", "common"] as S.NameKind[]) {
    const t = db.byTid.get(S.T_NAME[k]), n = db.names[k].length / S.NAME_SIZE;
    if (!t || t.count >= n) continue;
    let used = 0;
    for (let s = 0; s < db.nStaff; s++) if (db.sbuf.readInt32LE(db.so(s) + OFF[k]) >= t.count) used++;
    if (used) out.push({ kind: k, index: t.count, file: n, used });
  }
  return out;
}
/** writes the right name counts to index.dat (with a backup) */
export function edRepairNameIndex(dir: string): { fixed: number; backup: string } {
  { const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`); }
  const bad = edNameIndexCheck(dir);
  if (!bad.length) return { fixed: 0, backup: "" };
  const db = new Database(dir);
  const backup = db.save() ?? "";
  if (edNameIndexCheck(dir).length) throw new CMError("index.dat could not be repaired - restore the backup " + backup);
  return { fixed: bad.length, backup };
}

/** the staff ids of every result of a search (all pages), for selecting them all at once */
export function edListIds(dir: string, kind: EdKind, query: string, filter: EdFilter = {}): number[] {
  return edList(dir, kind, query, filter, "name", false, 0, Number.MAX_SAFE_INTEGER).rows.map(r => r.staff_id);
}

// ---------------------------------------------------------------- player <-> staff
// A person's job decides which records the game expects: 11 = player record only, 12-15 (player/manager, player/coach...)
// = player and non-player record, any other job = non-player record only. A job without its record (e.g. job 11 and no
// player record) makes the game invent the missing data on its own (random date of birth, attributes...).
import { defaultPlayer, defaultNonPlayer } from "./importer";
const PLAYER_JOBS = [11, 12, 13, 14, 15];
const needsPlayer = (job: number) => PLAYER_JOBS.includes(job);
const needsNonPlayer = (job: number) => job !== 11 && job !== -1;
const COPY_FIELDS = ["ca", "pa", "home_rep", "current_rep", "world_rep"];

function readF(buf: Buffer, off: number, f: S.Field): number { return f.kind === "b" ? buf.readInt8(off + f.off) : f.kind === "h" ? buf.readInt16LE(off + f.off) : buf.readInt32LE(off + f.off); }
function writeF(buf: Buffer, off: number, f: S.Field, v: number): void {
  v = Math.max(f.lo, Math.min(f.hi, v));
  if (f.kind === "b") buf.writeInt8(v, off + f.off); else if (f.kind === "h") buf.writeInt16LE(v, off + f.off); else buf.writeInt32LE(v, off + f.off);
}
/** removes one player (or non-player) record and renumbers the records after it and the pointers to them */
function removeRecord(db: Database, which: "pl" | "np", idx: number): void {
  const size = which === "pl" ? S.PL_SIZE : S.NP_SIZE, start = which === "pl" ? db.plOff : db.npOff, ptr = which === "pl" ? db.L.pl_ptr : db.L.np_ptr;
  const n = which === "pl" ? db.nPl : db.nNp;
  const at = start + idx * size;
  db.sbuf = Buffer.concat([db.sbuf.subarray(0, at), db.sbuf.subarray(at + size)]);
  if (which === "pl") db.nPl--; else db.nNp--;
  for (let i = idx; i < n - 1; i++) db.sbuf.writeInt32LE(i, start + i * size);   // record ids follow their position
  for (let sid = 0; sid < db.nStaff; sid++) {
    const o = sid * db.L.size + ptr, p = db.sbuf.readInt32LE(o);
    if (p === idx) db.sbuf.writeInt32LE(-1, o); else if (p > idx) db.sbuf.writeInt32LE(p - 1, o);
  }
}
/** adds a record at the end of the player (or non-player) table and points the person at it */
export function addRecord(db: Database, which: "pl" | "np", sid: number): number {
  const idx = which === "pl" ? db.nPl : db.nNp, rec = which === "pl" ? defaultPlayer(idx) : defaultNonPlayer(idx);
  const at = which === "pl" ? db.pfOff : db.plOff;   // end of that table
  db.sbuf = Buffer.concat([db.sbuf.subarray(0, at), rec, db.sbuf.subarray(at)]);
  if (which === "pl") db.nPl++; else db.nNp++;
  db.sbuf.writeInt32LE(idx, db.so(sid) + (which === "pl" ? db.L.pl_ptr : db.L.np_ptr));
  return idx;
}
/** player / non-player records that no person points at (seen in edited community databases; harmless to the editor) */
export function orphanRecords(db: Database): { players: number; nonplayers: number } {
  const pl = new Set<number>(), np = new Set<number>();
  for (let s = 0; s < db.nStaff; s++) {
    const p = db.sbuf.readInt32LE(s * db.L.size + db.L.pl_ptr), n = db.sbuf.readInt32LE(s * db.L.size + db.L.np_ptr);
    if (p >= 0) pl.add(p); if (n >= 0) np.add(n);
  }
  return { players: db.nPl - pl.size, nonplayers: db.nNp - np.size };
}
export function edOrphans(dir: string) { return orphanRecords(new Database(dir)); }
const jobGroup = (j: number) => j === 2 || j === 3 || j === 4 ? "dir" : j === 5 || j === 12 || j === 14 ? "man" : j === 6 || j === 7 || j === 13 ? "ass" : j === 8 || j === 15 ? "coach" : j === 11 ? "squad" : String(j);
const sameGroup = (a: number, b: number) => jobGroup(a) === jobGroup(b) || (a >= 11 && a <= 15 && b >= 11 && b <= 15);
/** who holds the places a job needs at a club (for the "no free place" message) */
function placeInfo(db: Database, club: number, sid: number, job: number, members: [number, number][], nameOf: (x: number) => string = x => safeName(db, x)) {
  const group = jobGroup;
  const limit: Record<string, number> = { dir: 3, man: 1, ass: 1, coach: 5, squad: S.SQUAD_SIZE, "1": 1, "9": 7, "10": 3 };
  const g = group(job);
  const holders = members.filter(([x, j]) => x !== sid && (group(j) === g || (g === "squad" && j >= 11 && j <= 15))).map(([x, j]) => `${nameOf(x)} (${ALL_JOBS[j] ?? j})`);
  return { club: db.clubName(club), job: ALL_JOBS[job] ?? String(job), limit: limit[g] ?? 1, holders };
}
export interface EdJobProblem { staff_id: number; name: string; job: number; job_name: string; problem: string }
/** people whose job does not match their records (e.g. "Player" without player data) */
export function edJobCheck(dir: string): EdJobProblem[] {
  const db = new Database(dir), out: EdJobProblem[] = [];
  for (let sid = 0; sid < db.nStaff; sid++) {
    const o = db.so(sid), job = db.sbuf.readInt8(o + S.S_JOB_CLUB), hasPl = db.po(sid) >= 0, hasNp = db.hasNp(sid);
    let problem = "";
    if (needsPlayer(job) && !hasPl) problem = "no player data";
    else if (job !== 11 && PLAYER_JOBS.includes(job) && !hasNp) problem = "no staff data";
    if (problem) out.push({ staff_id: sid, name: db.fullName(sid), job, job_name: ALL_JOBS[job] ?? String(job), problem });
  }
  return out;
}
/** Changes a person's job and gives them exactly the records that job needs (player <-> staff). Data that both records have
 *  (CA, PA, reputations) is carried over; attributes of a new record start at 10. Backup, then verified from disk. */
export function edConvert(dir: string, sid: number, job: number): { backup: string; name: string; isPlayer: boolean; isNonPlayer: boolean } {
  { const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`); }
  if (!(job in ALL_JOBS)) throw new CMError(`unknown job ${job}`);
  const db = new Database(dir);
  if (db.problems.length) throw new CMError("the database is damaged: " + db.problems.join("; "));
  const o = db.so(sid), name = db.fullName(sid), dob = staffRow(db, sid, "staff").dob, club = db.sbuf.readInt32LE(o + S.S_CLUB);
  const orphansBefore = orphanRecords(db);
  const failedBefore = new Set(club >= 0 ? Database.buildRoster(db.members().get(club) ?? []).failed : []);
  const wantPl = needsPlayer(job), wantNp = needsNonPlayer(job);
  // carry CA / PA / reputations into the new record
  const carry = new Map<string, number>();
  const plOld = db.po(sid), npOld = db.nOff(sid);
  for (const n of COPY_FIELDS) {
    const pf = S.PLAYER_FIELDS.find(f => f.name === n), nf = S.NONPLAYER_FIELDS.find(f => f.name === n);
    if (plOld >= 0 && pf) carry.set(n, readF(db.sbuf, plOld, pf)); else if (npOld >= 0 && nf) carry.set(n, readF(db.sbuf, npOld, nf));
  }
  if (wantPl && plOld < 0) { const i = addRecord(db, "pl", sid); for (const f of S.PLAYER_FIELDS) if (carry.has(f.name)) writeF(db.sbuf, db.plOff + i * S.PL_SIZE, f, carry.get(f.name)!); }
  if (wantNp && npOld < 0) { const i = addRecord(db, "np", sid); for (const f of S.NONPLAYER_FIELDS) if (carry.has(f.name)) writeF(db.sbuf, db.npOff + i * S.NP_SIZE, f, carry.get(f.name)!); }
  if (!wantPl && db.po(sid) >= 0) removeRecord(db, "pl", db.sbuf.readInt32LE(db.so(sid) + db.L.pl_ptr));
  if (!wantNp && db.hasNp(sid)) removeRecord(db, "np", db.sbuf.readInt32LE(db.so(sid) + db.L.np_ptr));
  db.sbuf.writeInt8(job, db.so(sid) + S.S_JOB_CLUB);
  db.dirty.add("staff.dat"); db.resetMembers();
  if (club >= 0) {
    // the club has a fixed number of places per job (5 coaches, 7 scouts, 3 physios, 1 manager...): the game stops with an
    // error when someone holds a job at a club without a place, so refuse before anything is written
    db.resetMembers();   // the job just changed: the cached lists still have the old one
    const members = db.members().get(club) ?? [];
    const failedAfter = Database.buildRoster(members).failed;   // nobody who had a place may lose it, and the person must get one
    if (failedAfter.some(x => x === sid || !failedBefore.has(x))) throw new CMError("no free place: " + JSON.stringify(placeInfo(db, club, sid, job, members)));
    db.updateRoster(club, members);   // also puts back someone who has the job but was left out of the club's list
  }
  const saved = db.save();
  if (saved === null) return { backup: "", name, isPlayer: db.po(sid) >= 0, isNonPlayer: db.hasNp(sid) };   // nothing to change
  const backup = saved;
  try {
    const c = new Database(dir);
    if (c.problems.length) throw new CMError(c.problems.join("; "));
    if (c.fullName(sid) !== name || staffRow(c, sid, "staff").dob !== dob) throw new CMError("name or date of birth changed");
    if ((c.po(sid) >= 0) !== wantPl || c.hasNp(sid) !== wantNp || c.sbuf.readInt8(c.so(sid) + S.S_JOB_CLUB) !== job) throw new CMError("records do not match the job");
    for (let s = 0; s < c.nStaff; s++) {
      const p = c.sbuf.readInt32LE(s * c.L.size + c.L.pl_ptr), n = c.sbuf.readInt32LE(s * c.L.size + c.L.np_ptr);
      if (p >= c.nPl) throw new CMError(`bad player pointer of staff ${s}`);
      if (n >= c.nNp) throw new CMError(`bad non-player pointer of staff ${s}`);
    }
    // records nobody points at may already be in the database; the change must not add any
    const after = orphanRecords(c);
    if (after.players > orphansBefore.players || after.nonplayers > orphansBefore.nonplayers) throw new CMError("a player or non-player record lost its owner");
    return { backup, name, isPlayer: wantPl, isNonPlayer: wantNp };
  } catch (e: any) { throw new CMError(`verification failed (${e.message}) - restore the backup ${backup}!`); }
}

// ---------------------------------------------------------------- bulk change
export type BulkMode = "set" | "add" | "sub";
/** Sets (or raises / lowers) one field for many people at once; goes through edSave, so every check, the backup and the
 *  verification apply. Numbers that would leave their range are kept at its edge. */
export async function edBulk(dir: string, kind: EdKind, ids: number[], field: string, mode: BulkMode, value: string): Promise<EdSaveResult & { changed: number }> {
  if (!ids.length) throw new CMError("nobody selected");
  const fields = kind === "players" ? S.PLAYER_FIELDS : S.NONPLAYER_FIELDS;
  const f = [...fields, ...S.STAFF_FIELDS].find(x => x.name === field);
  const TEXT = ["club", "nation1", "nation2", "contract_start", "contract_end"];
  if (!f && !TEXT.includes(field)) throw new CMError(`the field ${field} cannot be changed for many people at once`);
  if (mode !== "set" && !f) throw new CMError(`only numbers can be raised or lowered`);
  const db = new Database(dir);
  const edits: { staff_id: number; kind: EdKind; fields: Record<string, string> }[] = [];
  const n = Number(value);
  if (f && (value.trim() === "" || !Number.isFinite(n))) throw new CMError(`"${value}" is not a number`);
  // CA, PA, attributes: 0 and below are not small numbers but "random" (PA -1 and -2, a missing attribute). Raising or lowering leaves
  // such a value alone and never makes one out of a real number.
  const coded = !!f && (["ca", "pa", "home_rep", "current_rep", "world_rep"].includes(field) || S.ATTR_NAMES.includes(field) || S.HIDDEN.includes(field) || S.NP_ATTR_NAMES.includes(field));
  const least = field.endsWith("_rep") ? 0 : 1;
  for (const sid of ids) {
    const row = staffRow(db, sid, kind);
    let v = value.trim();
    if (f) {
      const cur = Number(row[field] ?? 0), next = mode === "add" ? cur + n : mode === "sub" ? cur - n : n, guard = coded && mode !== "set";
      if (guard && cur < least) continue;
      v = String(Math.max(guard ? least : f.lo, Math.min(f.hi, Math.round(next))));
      if (String(cur) === v) continue;
    } else {
      if (v === "") v = "none";
      if (norm(String(row[field] ?? "")) === norm(v)) continue;
    }
    edits.push({ staff_id: sid, kind, fields: { [field]: v } });
  }
  if (!edits.length) return { ok: true, errors: [], saved: [], newIds: [], backups: [], changed: 0 };
  const r = await edSave(dir, { edits });
  return { ...r, changed: r.ok ? edits.length : 0 };
}
