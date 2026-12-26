import * as fs from "fs";
import * as path from "path";
import { CMError, norm } from "./binary";
import { Database, readJournal } from "./database";
import { editDistance } from "./importer";
import { ImportKind, ImportOptions, Plan, DupGroup, applyPlan, planClubs, planPeople, personIndex } from "./importer";
import { parseDate } from "./dates";
import { ExportKind, buildRows, columnsFor, staffRow, clubRow } from "./rows";
import { Delimiter, readTable, writeTable, DATE_COLS, dmy, lastCsvEncoding } from "./tableio";
import * as S from "./schema";
import { progress } from "./progress";
export { setProgressSink, setTraceSink } from "./progress";
import { createBlank, BlankOptions } from "./blank";

export * from "./tools";
export * from "./editor";
export * from "./world";
export * from "./validate";
export { edCheckReport } from "./checkreport";
export * from "./tablemerge";
export { addYouth } from "./fixers";
export * from "./deletes";
export * from "./extras";
export { deletePeople } from "./blank";
export { createBlank, BlankOptions, ImportKind, ImportOptions, ExportKind, Delimiter };

export interface DbInfo {
  dir: string; layout: "v1" | "v2"; staff: number; players: number; nonPlayers: number;
  clubs: number; nationClubs: number; nations: number; competitions: number;
  problems: string[]; derived: { rosters: number; names: number; nations: number };
  canCreatePeople: boolean;
  /** an earlier write was interrupted: the folder may hold a mix of old and new files; restore this backup */
  interrupted?: { backup: string; started: string };
}

export function dbInfo(dir: string): DbInfo {
  const db = new Database(dir);
  return {
    dir, layout: db.layout, staff: db.nStaff, players: db.nPl, nonPlayers: db.nNp, clubs: db.nDom, nationClubs: db.nNat,
    nations: db.nations.length, competitions: db.comps.length, problems: db.problems, derived: db.derivedProblems(),
    canCreatePeople: true,
    interrupted: (() => { const j = readJournal(dir); return j ? { backup: j.backup, started: j.started } : undefined; })(),
  };
}

export interface ExportFilter { nation?: string; club?: string; pureStaff?: boolean }

export async function exportTable(dir: string, kind: ExportKind, file: string, delimiter: Delimiter = ";", filter?: ExportFilter): Promise<number> {
  const db = new Database(dir);
  progress("collect", 0, 0, true);
  let rows = buildRows(db, kind);
  if (filter?.pureStaff && kind === "nonplayers") rows = rows.filter(r => db.po(Number(r.staff_id)) < 0);   // only people who are not also players (no player-managers etc.)
  if (filter?.nation || filter?.club) {
    const nat = filter.nation ? norm(filter.nation) : "", club = filter.club ? norm(filter.club) : "";
    rows = rows.filter(r => {
      if (nat && norm(String(r.nation1 ?? r.nation ?? "")) !== nat) return false;
      if (club && norm(String(r.club ?? r.long_name ?? "")) !== club && norm(String(r.short_name ?? "")) !== club) return false;
      return true;
    });
  }
  await writeTable(file, columnsFor(kind), rows, delimiter, kind, { onProgress: (d, tt) => progress("write", d, tt) });
  progress("write", rows.length, rows.length, true);
  return rows.length;
}

export interface Report {
  ok: boolean; applied: boolean;
  rowsRead: number; rowsToChange: number; rowsToCreate: number; fieldsToChange: number;
  errors: string[];
  changes: { row: number; id: number; title: string; fields: { name: string; old: string | number; new: string | number }[] }[];
  creates: { row: number; title: string; nation: string; club: string; job: string }[];
  backup?: string; verified?: string; newIds?: number[]; notes: string[]; ignoredColumns: string[];
  fixes: { what: string; count: number }[]; skipped: string[]; rowsSkipped: number;
  duplicates: DupGroup[]; dupSkipped: number;
  unknown: { key: string; label: string; value: string; count: number; rows: number[]; suggestions: string[] }[];
}

const PREVIEW_ROWS = 200;

/** the closest names of the database for a name that was not found (clubs / nations) */
export function suggestNames(db: Database, label: string, value: string): string[] {
  const names = label === "nation" ? db.nations : db.clubNames.slice(0, db.nDom);
  const n = norm(value), maxD = Math.max(3, Math.floor(n.length * 0.4));
  const scored: [number, string][] = [];
  const tokens = n.split(" ").filter(t => t.length >= 4);
  for (const nm of names) {
    const k = norm(nm);
    if (!k) continue;
    let d = Math.abs(k.length - n.length) > maxD ? maxD + 1 : editDistance(n, k, maxD);
    if (d > maxD && ((n.length >= 5 && k.includes(n)) || (k.length >= 5 && n.includes(k)))) d = maxD;
    if (d > maxD && tokens.length && tokens.every(t => k.includes(t))) d = maxD;
    if (d <= maxD) scored.push([d, nm]);
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, 4).map(x => x[1]);
}

export function buildReport(db: Database, kind: ImportKind, plan: Plan, rowsRead: number): Report {
  const edits = kind === "clubs" ? plan.clubEdits : plan.changes;
  const rep: Report = {
    ok: plan.errors.length === 0, applied: false, rowsRead, rowsToChange: edits.length, rowsToCreate: plan.creates.length,
    fieldsToChange: edits.reduce((a, c) => a + c.ch.length, 0), errors: plan.errors.slice(0, 500), changes: [], creates: [], notes: [], ignoredColumns: [],
    fixes: Object.entries(plan.fixes).map(([what, count]) => ({ what, count })).sort((a, b) => b.count - a.count), skipped: plan.skipped.slice(0, 300), rowsSkipped: plan.skipped.length,
    duplicates: plan.duplicates.slice(0, 100000), dupSkipped: plan.dupSkipped,
    unknown: [...plan.unknown.values()].sort((a, b) => b.rows.length - a.rows.length).slice(0, 300).map(u => ({ key: `${u.label}|${norm(u.value)}`, label: u.label, value: u.value, count: u.rows.length, rows: u.rows.slice(0, 5), suggestions: suggestNames(db, u.label, u.value) })),
  };
  if (plan.errors.length > 500) rep.errors.push(`... and ${plan.errors.length - 500} more errors`);
  for (const e of edits.slice(0, PREVIEW_ROWS))
    rep.changes.push({ row: e.row, id: e.id, title: kind === "clubs" ? db.clubNames[e.id] : db.fullName(e.id), fields: e.ch.map(c => DATE_COLS.has(c.name) ? { name: c.name, old: dmy(String(c.old)), new: dmy(String(c.new)) } : { name: c.name, old: c.old, new: c.new }) });
  for (const c of plan.creates.slice(0, PREVIEW_ROWS)) {
    const s = c.spec;
    rep.creates.push({ row: c.row, title: s.common || `${s.first} ${s.second}`, nation: db.nationName(s.nation1), club: db.clubName(s.club) || "free agent", job: S.JOB_NAMES[s.job] ?? String(s.job) });
  }
  if (edits.length > PREVIEW_ROWS) rep.notes.push(`Only the first ${PREVIEW_ROWS} changed rows are listed.`);
  return rep;
}

/** what the database folder and the import file looked like when a preview was made (a kept preview is only reused when nothing has changed) */
function importSignature(dir: string, kind: string, file: string, opt: ImportOptions): string {
  const st = (f: string) => { try { const x = fs.statSync(f); return `${x.size}:${x.mtimeMs}`; } catch { return "-"; } };
  let files = "";
  try { for (const f of fs.readdirSync(dir).sort()) if (/\.dat$/i.test(f)) files += f + st(path.join(dir, f)) + ";"; } catch { /* ignore */ }
  const { skipRows, ...rest } = opt as any;
  return JSON.stringify([dir, kind, file, st(file), files, rest, skipRows ?? null]);
}
let kept: { sig: string; db: Database; plan: Plan; rep: Report; nRows: number; cols: string[] } | null = null;
export function dropImportSession(): void { kept = null; }

export async function importFile(dir: string, kind: ImportKind, file: string, opt: ImportOptions, apply: boolean): Promise<Report> {
  const sig = importSignature(dir, kind, file, opt);
  let db: Database, plan: Plan, rep: Report, cols: string[], nRows: number;
  if (apply && kept && kept.sig === sig) {          // same file, same options, same database as in the preview: no need to read and check everything again
    ({ db, plan, rep, cols, nRows } = kept); kept = null;
    progress("read", 1, 1, true);
  } else {
    kept = null;
    progress("read", 0, 0, true);
    const t = await readTable(file, n => progress("read", n, 0));
    cols = t.cols; const rows = t.rows; nRows = rows.length;
    if (!rows.length) throw new CMError("there are no data rows in the file");
    db = new Database(dir);
    if (db.problems.length) throw new CMError("the database is damaged: " + db.problems.join("; "));
    if (kind !== "clubs" && !cols.includes("staff_id") && !opt.matchByName && !opt.allowCreate)
      throw new CMError("the file has no staff_id column (enable \"match by name + date of birth\" for Transfer Tool style sheets)");
    plan = kind === "clubs" ? planClubs(db, rows) : planPeople(db, kind, rows, opt);
    rep = buildReport(db, kind, plan, rows.length);
    if (lastCsvEncoding !== "utf-8") rep.notes.push(`The CSV file is not UTF-8; it was read as ${lastCsvEncoding.toUpperCase()}. Letters outside that code page (e.g. accented letters saved on a Greek PC) may already be lost - in Excel use "CSV UTF-8" or the XLSX format.`);
    const known = new Set<string>(kind === "clubs" ? S.CLUB_COLS : kind === "players" ? S.PLAYER_COLS : kind === "nonplayers" ? S.NONPLAYER_COLS : S.ALL_STAFF_COLS);
    rep.ignoredColumns = cols.filter(c => c && !known.has(c));
    if (!apply && rep.ok && (rep.rowsToChange || rep.rowsToCreate)) kept = { sig, db, plan, rep, nRows, cols };   // the worker stays alive for the "Apply" click
  }
  if (!apply || !rep.ok || (!rep.rowsToChange && !rep.rowsToCreate)) {
    if (apply && rep.ok) rep.notes.push("Nothing to do: the file matches the database.");
    return rep;
  }
  return applyAndVerify(dir, kind, db, plan, rep);
}


export type PeopleMode = "new" | "merge" | "update";
/**
 * Players / non-players from a table (a DB Tool export) into a database.
 *  merge  - people that are already in the database (same name and date of birth; a staff_id is trusted only when it points at that same person)
 *           are updated, the others are created: importing a full export into a database that has the people already adds nobody twice
 *  new    - every row is a new person (for a database without them)
 *  update - only people with a staff_id that exists are changed
 */
export async function importPeople(dir: string, kind: "players" | "nonplayers", file: string, mode: PeopleMode, apply: boolean): Promise<Report> {
  const sig = JSON.stringify(["people", importSignature(dir, kind, file, { allowCreate: mode !== "update", matchByName: mode === "merge", deriveFromValue: false, autoFix: mode !== "update", ignoreStaffId: mode === "new", skipInvalid: false } as ImportOptions), mode]);
  let db: Database, plan: Plan, rep: Report, nRows: number, cols: string[];
  if (apply && kept && kept.sig === sig) { ({ db, plan, rep, cols, nRows } = kept); kept = null; progress("read", 1, 1, true); }
  else {
    kept = null;
    progress("read", 0, 0, true);
    const t = await readTable(file, n => progress("read", n, 0));
    cols = t.cols; const rows = t.rows; nRows = rows.length;
    if (!rows.length) throw new CMError("there are no data rows in the file");
    db = new Database(dir);
    if (db.problems.length) throw new CMError("the database is damaged: " + db.problems.join("; "));
    const opt: ImportOptions = { allowCreate: mode !== "update", matchByName: mode === "merge", deriveFromValue: false, autoFix: mode !== "update", ignoreStaffId: mode === "new", skipInvalid: false };
    let idMismatch = 0, byName = 0, matched = 0;
    if (mode === "merge") {
      const idx = personIndex(db, kind), used = new Set<number>();
      rows.forEach(row => {
        let d = ""; try { d = parseDate(row.dob ?? ""); } catch { d = ""; }
        const keys: string[] = [];
        const full = norm(`${row.first_name ?? ""} ${row.second_name ?? ""}`); if (full) keys.push(full);
        if (row.common_name) keys.push(norm(row.common_name));
        const cand = new Set<number>(); for (const k of keys) for (const x of idx.get(`${k}|${d}`) ?? []) cand.add(x);
        const hasId = (row.staff_id ?? "") !== "", id = hasId ? Number(row.staff_id) : -1;
        let pick = -1;
        if (hasId && cand.has(id)) pick = id;                          // the id points at the same person
        else if (cand.size === 1) pick = [...cand][0];                 // found by name and date of birth
        else if (cand.size > 1) pick = [...cand].find(x => !used.has(x)) ?? -1;
        if (hasId && !cand.has(id)) idMismatch++;
        if (pick >= 0 && !hasId || (pick >= 0 && pick !== id)) byName++;
        if (pick >= 0) { used.add(pick); matched++; }
        row.staff_id = pick >= 0 ? String(pick) : "";
      });
      opt.matchByName = false;
    }
    plan = planPeople(db, kind, rows, opt);
    rep = buildReport(db, kind, plan, rows.length);
    if (mode === "merge") rep.notes.push(`Merge: ${matched} people of the file are in the database already (${rep.rowsToChange} of them differ and are updated), ${rep.rowsToCreate} are new and are added.` + (idMismatch ? ` ${idMismatch} rows had a staff_id that belongs to somebody else here; they were matched by name and date of birth, or added.` : ""));
    void byName;
    rep.errors = rep.errors.map(e => e.replace(/ => looks like the same person twice: leave this row out \(untick it under duplicates or use skip rows\)/g, ""));
    const known = new Set<string>(kind === "players" ? S.PLAYER_COLS : S.NONPLAYER_COLS);
    rep.ignoredColumns = cols.filter(c => c && !known.has(c));
    if (!apply && rep.ok && (rep.rowsToChange || rep.rowsToCreate)) kept = { sig, db, plan, rep, nRows, cols };
  }
  if (!apply || !rep.ok || (!rep.rowsToChange && !rep.rowsToCreate)) {
    if (apply && rep.ok) rep.notes.push("Nothing to do: the file matches the database.");
    return rep;
  }
  return applyAndVerify(dir, kind, db, plan, rep);
}

/** Applies a checked plan, saves (with backup) and re-reads everything from disk to verify it. `extra` runs on the database right before saving
 *  (the editor uses it for name and history edits) and returns its own check, run on the re-read database. */
export function applyAndVerify(dir: string, kind: ImportKind, db: Database, plan: Plan, rep: Report, extra?: (db: Database, ids: number[]) => ((db2: Database) => void) | void): Report {
  { const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first (Tools > Backups)`); }
  progress("load", 0, 0, true);
  const baseline = new Database(dir).derivedProblems();
  const expected = plan.changes.flatMap(c => c.ch.map(x => ({ id: c.id, name: x.name, value: x.new })));
  const expectedClubs = plan.clubEdits.flatMap(c => c.ch.map(x => ({ id: c.id, name: x.name, value: x.new })));
  const createdSpecs = plan.creates.map(c => c.spec);
  const oldCount = db.nStaff;
  progress("apply", 0, plan.creates.length || 1, true);
  const ids = applyPlan(db, plan);
  const extraCheck = extra ? extra(db, ids) : undefined;
  progress("save", 0, 1, true);
  const backup = db.save(true);
  rep.applied = true; rep.backup = backup ?? ""; rep.newIds = ids;
  // verification: read everything back from disk
  progress("load", 0, 0, true);
  const db2 = new Database(dir);
  const bad = `restore the backup in ${backup}`;
  let ei = 0;
  for (const e of expected) {
    if (ei++ % 5000 === 0) progress("verify", ei - 1, expected.length);
    const row = staffRow(db2, e.id, "staff");
    const key = e.name;
    if (key in row && String(row[key]) !== String(e.value)) throw new CMError(`verification failed for staff ${e.id} field ${key} - ${bad}!`);
    if (!(key in row)) {
      // type-specific field: compare through the matching export row
      const pr = db2.po(e.id) >= 0 ? staffRow(db2, e.id, "players") : null, nr = db2.hasNp(e.id) ? staffRow(db2, e.id, "nonplayers") : null;
      const first = kind === "nonplayers" ? [nr, pr] : [pr, nr];   // the row of the kind that is being imported decides
      const full = first.find(x => x && key in x) ?? first.find(x => x) ?? {};
      if (!(key in full) || String(full[key]) !== String(e.value)) throw new CMError(`verification failed for staff ${e.id} field ${key} - ${bad}!`);
    }
  }
  for (const e of expectedClubs) {
    const row = clubRow(db2, e.id);
    if (String(row[e.name]) !== String(e.value)) throw new CMError(`verification failed for club ${e.id} field ${e.name} - ${bad}!`);
  }
  if (db2.nStaff !== oldCount + createdSpecs.length) throw new CMError(`verification failed: staff count is ${db2.nStaff}, expected ${oldCount + createdSpecs.length} - ${bad}!`);
  createdSpecs.forEach((s, i) => {
    if (i % 3000 === 0) progress("verify", i, createdSpecs.length);
    const id = ids[i];
    const row = staffRow(db2, id, "staff");
    const nm = s.common || `${s.first} ${s.second}`;
    if (db2.fullName(id) !== nm || row.nation1_id !== s.nation1 || row.club_id !== s.club || row.club_job !== s.job)
      throw new CMError(`verification failed for new person ${id} (${nm}) - ${bad}!`);
  });
  progress("check", 0, 0, true);
  const after = db2.derivedProblems();
  for (const k of ["rosters", "names", "nations"] as const)
    if (after[k] > baseline[k]) throw new CMError(`verification: derived data (${k}) became inconsistent - ${bad}!`);
  if (extraCheck) extraCheck(db2);
  rep.verified = `Re-read from disk: ${rep.fieldsToChange + rep.rowsToCreate} change(s) verified; rosters and counters are consistent.`;
  return rep;
}


/** Writes the import file back as XLSX with the problems marked: red rows = errors, orange = left out, yellow = repaired automatically. */
export async function exportAnnotated(dir: string, kind: ImportKind, file: string, opt: ImportOptions, outFile: string, onlyProblems = true): Promise<{ rows: number; errors: number; fixed: number; skipped: number }> {
  progress("read", 0, 0, true);
  const { cols, rows } = await readTable(file, n => progress("read", n, 0));
  const db = new Database(dir);
  if (db.problems.length) throw new CMError("the database is damaged: " + db.problems.join("; "));
  const plan = kind === "clubs" ? planClubs(db, rows) : planPeople(db, kind, rows, opt);
  const outCols = ["_row", "_status", "_problems", ...cols.filter(c => c)];
  const out: Record<string, string | number>[] = []; const styles: ({ fill?: string; cells?: Set<string> } | undefined)[] = [];
  let ne = 0, nf = 0, ns = 0;
  const named = (msg: string) => new Set(cols.filter(c => c && msg.toLowerCase().split(/[^a-z0-9_]+/).includes(c.toLowerCase())));
  rows.forEach((r, i) => {
    const n = i + 2, errs = plan.rowErrors.get(n), fx = plan.rowFixes.get(n);
    if (!errs && !fx && onlyProblems) return;
    let status = "OK", problems = "", style: { fill?: string; cells?: Set<string> } | undefined;
    if (errs) {
      const skipped = errs.every(e => e.skipped);
      status = skipped ? "SKIPPED" : "ERROR"; problems = errs.map(e => e.msg).join("; ");
      style = { fill: skipped ? "FFFFE0B2" : "FFFFD6D6", cells: new Set(errs.flatMap(e => [...named(e.msg)])) };
      if (skipped) ns++; else ne++;
    } else if (fx) { status = "FIXED"; problems = fx.join("; "); style = { fill: "FFFFF3B0" }; nf++; }
    const o: Record<string, string | number> = { _row: n, _status: status, _problems: problems };
    for (const c of cols) if (c) o[c] = r[c] ?? "";
    out.push(o); styles.push(style);
    if (i % 5000 === 0) progress("collect", i, rows.length);
  });
  const general = plan.errors.filter(e => !/^row \d+:/.test(e)).map(e => ({ note: e }));
  await writeTable(outFile, outCols, out, ";", "Import", {
    onProgress: (d, tt) => progress("write", d, tt), rowStyle: i => styles[i],
    sheets: general.length ? [{ name: "General", cols: ["note"], rows: general }] : undefined,
  });
  progress("write", out.length, out.length, true);
  return { rows: out.length, errors: ne, fixed: nf, skipped: ns };
}
export * from "./setup";
export * from "./adapt";
export * from "./historyimport";
export * from "./historytemplate";
export * from "./movedates";
export * from "./oldnations";
export * from "./oldclubs";
export * from "./europlaces";
export * from "./sizes";
export * from "./comps";
