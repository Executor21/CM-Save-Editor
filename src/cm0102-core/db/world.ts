// Clubs, nations, competitions and their history for the editor.
// Every write: checked first, backup, journal while writing, re-read from disk and verified (Database.save + checks here).
import { assertRename, divisionCounts, divisionMoveProblem, minClubs } from "./rules";
import * as fs from "fs";
import * as path from "path";
import { CMError, norm } from "./binary";
import { decodeText, encodeText } from "./text";
import { Database, readJournal } from "./database";
import { planClubs, applyPlan } from "./importer";
import { clubRow, Row } from "./rows";
import * as S from "./schema";
import { ALL_JOBS } from "./editor";
import { cityNames, stadiumLabels } from "./extras";

const noJournal = (dir: string) => { const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`); };
const healthy = (db: Database) => { if (db.problems.length) throw new CMError("the database is damaged: " + db.problems.join("; ")); };

// ---------------------------------------------------------------- record layouts (checked against the SI database)
// club.dat (581): name 4, short 56, nation 83, division 87, last division 91, last position 95, reserve division 96,
//   status 100, cash 101, stadium 105, own stadium 109, reserve stadium 110, attendance 115, min 119, max 123, training 127,
//   reputation 128 (x500), plc 130, colours 131-154, favourite staff 155, disliked staff 167, rivals 179 (3 ints), roster 191
const C_STADIUM = 105, C_RIVALS = 179;
// nation.dat (290): name 4, short 56, three letters 83, nationality 87, continent 113, capital 122, stadium 128,
//   game importance 132, league standard 133, clubs 134, staff 136, reputation 142 (0-10000)
const N_SHORT = 56, N_THREE = 83, N_NATIONALITY = 87, N_CONTINENT = 113, N_REP = 142, N_STANDARD = 133;
// More nation bytes, named by Bosman Edition 0.8.9 (schema.json nation_names_1, from the code of cm0102.exe):
//   sub_region 117 (area 1-24: friendlies, tours, scouts), region 118 (0-14, 14 = UK & Ireland: work permits),
//   capital city 122, state of development 126 (1 developed, 2 developing, 3 poor: player values, wages),
//   EU membership 127 (2 EU/EEA for the non-EU rules and work permits, 1 not, 0 not set), national stadium 128,
//   game importance 132 (1 top to 4 minor; tours only to nations below 3), FIFA ranking points 168 (double),
//   UEFA coefficients 224 (6 doubles, oldest first; the ranking uses the sum of the first five), rivals 272 (3 nation ids)
const N_SUBREGION = 117, N_REGION = 118, N_CAPITAL = 122, N_DEVELOPMENT = 126, N_EU = 127, N_STADIUM = 128, N_IMPORTANCE = 132, N_FIFA = 168, N_UEFA = 224, N_RIVALS = 272;
const cityId = (v: string, n: number) => { const t = String(v ?? "").trim(); if (!t) return -1; const m = /\(#(\d+)\)\s*$/.exec(t); if (!m || Number(m[1]) >= n) throw new CMError(`pick "${t}" from the list`); return Number(m[1]); };
// SI data marks "none" in these links with -2 (some rows hold other negative values); an empty choice keeps a "none" as it is
const putLink = (b: Buffer, o: number, id: number, n: number) => { const cur = b.readInt32LE(o); if (id < 0 && !(cur >= 0 && cur < n)) return; b.writeInt32LE(id < 0 ? -2 : id, o); };
const dbl = (b: Buffer, o: number) => { const v = b.readDoubleLE(o); return String(Math.round(v * 1e6) / 1e6); };
// club_comp.dat / nation_comp.dat (107): name 4, short 56, three letters 83, continent 89, nation 93, reputation 105 (0-20)
const CO_NAME = 4, CO_SHORT = 56, CO_THREE = 83, CO_NATION = 93, CO_REP = 105;
// club_comp_history.dat / nation_comp_history.dat (26): id 0, competition 4, year 8 (short), winner 10, runner-up 14, third 18, 22 (-1)
// competition ids of nation_comp_history are counted after the club competitions; record ids carry on after the club history
const H_SIZE = 26;
// stadium.dat (78): name 4, city 56, capacity 60, seating 64, expansion 68
const ST_SIZE = 78;

const txt = (b: Buffer, o: number, n: number) => decodeText(b, o, n);
function putText(b: Buffer, o: number, n: number, v: string, what: string) {
  const t = v.trim();
  if (t.length > n - 1) throw new CMError(`${what} is longer than ${n - 1} letters`);
  encodeText(t, n).copy(b, o);
}
function readOpt(dir: string, f: string): Buffer | null { const p = path.join(dir, f); return fs.existsSync(p) ? fs.readFileSync(p) : null; }

// ---------------------------------------------------------------- clubs
export interface ClubListRow { club_id: number; name: string; nation: string; division: string; reputation: number; cash: number; players: number; staff: number }
export function edClubList(dir: string, query: string, filter: { nation?: string; division?: string; conds?: { field: string; op: string; value: string }[] } = {}, sort = "name", desc = false, offset = 0, limit = 200) {
  const db = new Database(dir), mem = db.members();
  const q = norm(query || "").trim(), qid = /^\d+$/.test(q) ? Number(q) : -1;
  const out: ClubListRow[] = [];
  for (let c = 0; c < db.nDom; c++) {
    const r = clubRow(db, c);
    if (q && c !== qid && !norm(String(r.long_name)).includes(q) && !norm(String(r.short_name)).includes(q) && !norm(String(r.nation)).includes(q)) continue;
    if (filter.nation && norm(String(r.nation)) !== norm(filter.nation)) continue;
    if (filter.division && norm(String(r.division)) !== norm(filter.division)) continue;
    if (filter.conds?.length && !filter.conds.every(c => { const v = r[c.field]; if (v === undefined) return false; const n = Number(v), w = Number(c.value), numeric = typeof v === "number" || (String(v).trim() !== "" && Number.isFinite(n)); if (numeric && Number.isFinite(w)) return c.op === ">=" ? n >= w : c.op === "<=" ? n <= w : c.op === "=" ? n === w : n !== w; const a = norm(String(v)), b = norm(c.value); return c.op === "=" ? a === b : c.op === "!=" ? a !== b : c.op === ">=" ? a >= b : a <= b; })) continue;
    const m = mem.get(c) ?? [];
    out.push({ club_id: c, name: String(r.long_name), nation: String(r.nation), division: String(r.division), reputation: Number(r.reputation), cash: Number(r.cash),
      players: m.filter(([, j]) => j >= 11 && j <= 15).length, staff: m.filter(([, j]) => !(j >= 11 && j <= 15) || j >= 12).length });
  }
  const k = sort as keyof ClubListRow;
  out.sort((a, b) => { const x = a[k], y = b[k]; const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)); return (desc ? -c : c) || a.club_id - b.club_id; });
  return { total: out.length, rows: out.slice(offset, offset + limit) };
}

const SLOT_GROUPS: [string, number, number][] = [["Chairman", S.R_CHAIR, 1], ["Directors", S.R_DIR, 3], ["Manager", S.R_MAN, 1], ["Assistant manager", S.R_ASS, 1],
  ["Coaches", S.R_COACH, 5], ["Scouts", S.R_SCOUT, 7], ["Physios", S.R_PHYSIO, 3], ["Squad", S.R_SQUAD, S.SQUAD_SIZE]];
export function edClubGet(dir: string, cid: number) {
  const db = new Database(dir);
  if (!(cid >= 0 && cid < db.nDom)) throw new CMError(`club_id ${cid} does not exist`);
  const row: Row = clubRow(db, cid), o = cid * S.CLUB_SIZE, b = db.cbuf;
  const st = readOpt(dir, "stadium.dat"), si = b.readInt32LE(o + C_STADIUM);
  const stadium = st && si >= 0 && si < st.length / ST_SIZE ? { name: txt(st, si * ST_SIZE + 4, 51), capacity: st.readInt32LE(si * ST_SIZE + 60), seating: st.readInt32LE(si * ST_SIZE + 64) } : null;
  const rivals = [0, 1, 2].map(i => db.clubName(b.readInt32LE(o + C_RIVALS + 4 * i))).filter(Boolean);
  const slots = db.rosterSlots(cid), mem = new Map(db.members().get(cid) ?? []);
  const roster = SLOT_GROUPS.map(([name, start, n]) => ({ name, limit: n,
    people: slots.slice(start, start + n).filter(x => x >= 0 && x < db.nStaff).map(x => ({ staff_id: x, name: db.fullName(x), job: ALL_JOBS[mem.get(x) ?? -1] ?? "", player: db.po(x) >= 0 })) }));
  const failed = Database.buildRoster(db.members().get(cid) ?? []).failed.map(x => ({ staff_id: x, name: db.fullName(x), job: ALL_JOBS[mem.get(x) ?? -1] ?? "" }));
  // titles from the club competition history
  const titles: { competition: string; year: number; place: number }[] = [];
  const h = readOpt(dir, "club_comp_history.dat");
  if (h) for (let i = 0; i + H_SIZE <= h.length; i += H_SIZE) for (const [k, off] of [[1, 10], [2, 14], [3, 18]]) if (h.readInt32LE(i + off) === cid) titles.push({ competition: db.compName(h.readInt32LE(i + 4)), year: h.readInt16LE(i + 8), place: k });
  titles.sort((a, b) => b.year - a.year || a.place - b.place);
  return { club_id: cid, row, stadium, rivals, roster, failed, titles, meta: S.CLUB_FIELDS.map(f => ({ name: f.name, lo: f.lo, hi: f.hi })) };
}
export function edClubLookups(dir: string) {
  const db = new Database(dir);
  return { divisions: [...new Set(db.comps.filter(Boolean))].sort((a, b) => a.localeCompare(b)) };
}
/** fields: long_name, short_name, nation, division, last_division, reserve_division, reputation, and the CLUB_FIELDS numbers */
export function edClubSave(dir: string, cid: number, fields: Record<string, string>) {
  noJournal(dir);
  const db = new Database(dir); healthy(db);
  if (!(cid >= 0 && cid < db.nDom)) throw new CMError(`club_id ${cid} does not exist`);
  const o = cid * S.CLUB_SIZE, errors: string[] = [];
  // names and nation are written here; the rest goes through the import's club checks
  const want: Record<string, string> = {};
  try {
    if ("long_name" in fields) {
      const v = fields.long_name.trim();
      if (!v) throw new CMError("the club needs a name");
      const other = db.clubNames.findIndex((n, i) => i !== cid && norm(n) === norm(v));
      if (other >= 0) throw new CMError(`another club is already called "${v}" (club_id ${other}); names must stay unique`);
      assertRename("club", db.clubNames[cid], v);
      putText(db.cbuf, o + S.C_NAME, 51, v, "the name"); want.long_name = v; db.clubNames[cid] = v;
    }
    if ("short_name" in fields) { putText(db.cbuf, o + S.C_SHORT, 26, fields.short_name, "the short name"); want.short_name = fields.short_name.trim(); db.clubShort[cid] = want.short_name; }
    if ("nation" in fields) {
      const nid = db.nationId.get(norm(fields.nation));
      if (nid === undefined) throw new CMError(`nation "${fields.nation}" is not in the database`);
      const old = db.cbuf.readInt32LE(o + S.C_NATION);
      if (old !== nid) {
        db.cbuf.writeInt32LE(nid, o + S.C_NATION);
        for (const [n, d] of [[old, -1], [nid, 1]]) if (n >= 0 && n < db.nations.length) { const p = n * S.NATION_SIZE + S.N_CLUBS; db.nbuf.writeInt16LE(Math.max(0, db.nbuf.readInt16LE(p) + d), p); }
        db.dirty.add("nation.dat");
      }
      want.nation = db.nations[nid];
    }
  } catch (e: any) { errors.push(e.message); }
  const row: Record<string, string> = { club_id: String(cid) };
  for (const [k, v] of Object.entries(fields)) if (!["long_name", "short_name", "nation"].includes(k)) row[k] = String(v ?? "").trim();
  const plan = planClubs(db, [row]);
  errors.push(...plan.errors.map(e => e.replace(/^row \d+:\s*/, "")));
  if (errors.length) return { ok: false, errors, backup: "" };
  const counts = divisionCounts(db), oldDiv = db.cbuf.readInt32LE(o + S.C_DIV);
  applyPlan(db, plan);
  const moved = divisionMoveProblem(db, cid, oldDiv, db.cbuf.readInt32LE(o + S.C_DIV), counts);
  if (moved) return { ok: false, errors: [moved], backup: "" };
  db.dirty.add("club.dat");
  const before = clubRow(db, cid);
  const backup = db.save() ?? "";
  const c = new Database(dir), after = clubRow(c, cid);
  for (const [k, v] of Object.entries(before)) if (String(after[k]) !== String(v)) throw new CMError(`verification failed for ${k} of the club - restore the backup ${backup}!`);
  if (c.problems.length) throw new CMError(`verification failed (${c.problems.join("; ")}) - restore the backup ${backup}!`);
  return { ok: true, errors: [], backup };
}

// ---------------------------------------------------------------- nations
export function edNationList(dir: string, query = "") {
  const db = new Database(dir), b = db.nbuf, q = norm(query).trim(), out: any[] = [];
  for (let i = 0; i < db.nations.length; i++) {
    const o = i * S.NATION_SIZE, name = db.nations[i];
    if (q && !norm(name).includes(q) && !norm(txt(b, o + N_THREE, 4)).includes(q)) continue;
    out.push({ nation_id: i, name, three: txt(b, o + N_THREE, 4), continent: b.readInt32LE(o + N_CONTINENT), reputation: b.readInt16LE(o + N_REP),
      standard: b[o + N_STANDARD], clubs: b.readInt16LE(o + S.N_CLUBS), staff: b.readInt32LE(o + S.N_STAFF) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
export function edNationGet(dir: string, nid: number) {
  const db = new Database(dir);
  if (!(nid >= 0 && nid < db.nations.length)) throw new CMError(`nation_id ${nid} does not exist`);
  const b = db.nbuf, o = nid * S.NATION_SIZE;
  const cities = cityNames(dir, db), stadiums = stadiumLabels(dir, db, cities), ci = b.readInt32LE(o + N_CAPITAL), si = b.readInt32LE(o + N_STADIUM);
  const r: any = { nation_id: nid, name: db.nations[nid], short_name: txt(b, o + N_SHORT, 26), three: txt(b, o + N_THREE, 4), nationality: txt(b, o + N_NATIONALITY, 26),
    reputation: b.readInt16LE(o + N_REP), standard: b[o + N_STANDARD], clubs: b.readInt16LE(o + S.N_CLUBS), staff: b.readInt32LE(o + S.N_STAFF),
    region: b.readInt8(o + N_REGION), sub_region: b.readInt8(o + N_SUBREGION), development: String(b.readInt8(o + N_DEVELOPMENT)), eu: String(b.readInt8(o + N_EU)), importance: b.readInt8(o + N_IMPORTANCE),
    capital: ci >= 0 && ci < cities.length ? `${cities[ci]} (#${ci})` : "", stadium: si >= 0 && si < stadiums.length ? stadiums[si] : "",
    fifa_points: dbl(b, o + N_FIFA), rival_1: "", rival_2: "", rival_3: "" };
  { const cb = readOpt(dir, "continent.dat"), cid = b.readInt32LE(o + N_CONTINENT); r.continent = ""; r.federation = ""; r.continents = [] as string[];
    if (cb) { const n = Math.floor(cb.length / 198); r.continents = Array.from({ length: n }, (_, i) => txt(cb, i * 198 + 4, 27)); if (cid >= 0 && cid < n) { r.continent = r.continents[cid]; r.federation = `${txt(cb, cid * 198 + 61, 102)} (${txt(cb, cid * 198 + 163, 27)})`; } } }
  for (let k = 0; k < 6; k++) r[`uefa_${k + 1}`] = dbl(b, o + N_UEFA + 8 * k);
  for (let k = 0; k < 3; k++) r[`rival_${k + 1}`] = db.nationName(b.readInt32LE(o + N_RIVALS + 4 * k));
  return r;
}
export function edNationSave(dir: string, nid: number, fields: Record<string, string>) {
  noJournal(dir);
  const db = new Database(dir); healthy(db);
  if (!(nid >= 0 && nid < db.nations.length)) throw new CMError(`nation_id ${nid} does not exist`);
  const b = db.nbuf, o = nid * S.NATION_SIZE, errors: string[] = [];
  const int = (k: string, lo: number, hi: number) => { const n = Number(fields[k]); if (!Number.isInteger(n) || n < lo || n > hi) { errors.push(`${k} must be a whole number ${lo}-${hi}`); return null; } return n; };
  try {
    if ("name" in fields) {
      const v = fields.name.trim(); if (!v) throw new CMError("the nation needs a name");
      const other = db.nations.findIndex((n, i) => i !== nid && norm(n) === norm(v));
      if (other >= 0) throw new CMError(`another nation is already called "${v}"`);
      assertRename("nation", db.nations[nid], v);
      putText(b, o + S.N_NAME, 51, v, "the name");
    }
    if ("continent" in fields) {
      const cb = readOpt(dir, "continent.dat"), t = String(fields.continent ?? "").trim(); let id = -1;
      if (cb) for (let i = 0; i < Math.floor(cb.length / 198); i++) if (norm(txt(cb, i * 198 + 4, 27)) === norm(t)) id = i;
      if (t && id < 0) throw new CMError(`continent "${t}" is not in the database`);
      if (id >= 0 && id !== b.readInt32LE(o + N_CONTINENT)) b.writeInt32LE(id, o + N_CONTINENT);
    }
    if ("short_name" in fields) putText(b, o + N_SHORT, 26, fields.short_name, "the short name");
    if ("three" in fields) putText(b, o + N_THREE, 4, fields.three.toUpperCase(), "the three-letter name");
    if ("nationality" in fields) putText(b, o + N_NATIONALITY, 26, fields.nationality, "the nationality");
  } catch (e: any) { errors.push(e.message); }
  if ("reputation" in fields) { const n = int("reputation", 0, 10000); if (n !== null) b.writeInt16LE(n, o + N_REP); }
  if ("standard" in fields) { const n = int("standard", 0, 20); if (n !== null) b[o + N_STANDARD] = n; }
  for (const [k, off, lo, hi] of [["region", N_REGION, 0, 14], ["sub_region", N_SUBREGION, 0, 24], ["development", N_DEVELOPMENT, 0, 3], ["eu", N_EU, 0, 2], ["importance", N_IMPORTANCE, 0, 4]] as [string, number, number, number][])
    if (k in fields) { const n = int(k, lo, hi); if (n !== null) b.writeInt8(n, o + off); }
  const dblIn = (k: string, off: number, lo: number, hi: number) => { if (!(k in fields)) return; const t = String(fields[k] ?? "").trim().replace(",", "."), n = Number(t); if (t === "" || !Number.isFinite(n) || n < lo || n > hi) errors.push(`${k} must be a number ${lo} to ${hi}`); else b.writeDoubleLE(n, o + off); };
  dblIn("fifa_points", N_FIFA, 0, 100000);
  for (let k = 0; k < 6; k++) dblIn(`uefa_${k + 1}`, N_UEFA + 8 * k, 0, 1000);
  if ("capital" in fields || "stadium" in fields) {
    const nc = (readOpt(dir, "city.dat")?.length ?? 0) / 56, ns = (readOpt(dir, "stadium.dat")?.length ?? 0) / 78;
    try { if ("capital" in fields) putLink(b, o + N_CAPITAL, cityId(fields.capital, nc), nc); } catch (e: any) { errors.push("capital: " + e.message); }
    try { if ("stadium" in fields) putLink(b, o + N_STADIUM, cityId(fields.stadium, ns), ns); } catch (e: any) { errors.push("national stadium: " + e.message); }
  }
  for (let k = 0; k < 3; k++) {
    const key = `rival_${k + 1}`; if (!(key in fields)) continue;
    const t = String(fields[key] ?? "").trim(), id = t ? db.nationId.get(norm(t)) : -1;
    if (id === undefined) errors.push(`rival nation "${t}" is not in the database`);
    else if (id === nid) errors.push("a nation cannot be its own rival");
    else putLink(b, o + N_RIVALS + 4 * k, id, db.nations.length);
  }
  if (errors.length) return { ok: false, errors, backup: "" };
  db.dirty.add("nation.dat");
  const want = Buffer.from(b.subarray(o, o + S.NATION_SIZE));
  const backup = db.save() ?? "";
  const back = fs.readFileSync(path.join(dir, "nation.dat")).subarray(o, o + S.NATION_SIZE);
  if (!back.equals(want) || new Database(dir).problems.length) throw new CMError(`verification failed for the nation - restore the backup ${backup}!`);
  return { ok: true, errors: [], backup };
}

// ---------------------------------------------------------------- competitions and their history
type CompKind = "club" | "nation";
const COMP_FILE: Record<CompKind, string> = { club: "club_comp.dat", nation: "nation_comp.dat" };
const HIST_FILE: Record<CompKind, string> = { club: "club_comp_history.dat", nation: "nation_comp_history.dat" };
const HIST_TID: Record<CompKind, number> = { club: 19, nation: 20 };
const COMP_TID: Record<CompKind, number> = { club: 12, nation: 16 };

export function edCompList(dir: string, kind: CompKind, query = "") {
  const db = new Database(dir), b = readOpt(dir, COMP_FILE[kind]) ?? Buffer.alloc(0), q = norm(query).trim(), out: any[] = [];
  const h = readOpt(dir, HIST_FILE[kind]) ?? Buffer.alloc(0), base = kind === "nation" ? db.comps.length : 0, cnt = new Map<number, number>();
  for (let i = 0; i + H_SIZE <= h.length; i += H_SIZE) { const c = h.readInt32LE(i + 4) - base; cnt.set(c, (cnt.get(c) ?? 0) + 1); }
  for (let i = 0; i < b.length / S.COMP_SIZE; i++) {
    const o = i * S.COMP_SIZE, name = txt(b, o + CO_NAME, 51);
    if (q && !norm(name).includes(q)) continue;
    out.push({ comp_id: i, name, short_name: txt(b, o + CO_SHORT, 26), three: txt(b, o + CO_THREE, 4), nation: db.nationName(b.readInt32LE(o + CO_NATION)), reputation: b.readInt16LE(o + CO_REP), history: cnt.get(i) ?? 0 });
  }
  return out.sort((a, b) => a.nation.localeCompare(b.nation) || a.name.localeCompare(b.name));
}
interface HistEntry { year: number; winner: string; runner_up: string; third: string }
function readCompHist(dir: string, kind: CompKind) {
  const h = readOpt(dir, HIST_FILE[kind]) ?? Buffer.alloc(0), recs: { comp: number; year: number; w: number; r: number; t: number; x: number }[] = [];
  for (let i = 0; i + H_SIZE <= h.length; i += H_SIZE) recs.push({ comp: h.readInt32LE(i + 4), year: h.readInt16LE(i + 8), w: h.readInt32LE(i + 10), r: h.readInt32LE(i + 14), t: h.readInt32LE(i + 18), x: h.readInt32LE(i + 22) });
  return recs;
}
export function edCompGet(dir: string, kind: CompKind, comp: number) {
  const db = new Database(dir), b = readOpt(dir, COMP_FILE[kind]);
  if (!b || !(comp >= 0 && comp < b.length / S.COMP_SIZE)) throw new CMError(`competition ${comp} does not exist`);
  const o = comp * S.COMP_SIZE, base = kind === "nation" ? db.comps.length : 0;
  const history: HistEntry[] = readCompHist(dir, kind).filter(r => r.comp === base + comp)
    .map(r => ({ year: r.year, winner: db.clubName(r.w), runner_up: db.clubName(r.r), third: db.clubName(r.t) })).sort((a, b) => b.year - a.year);
  // teams that can appear: domestic clubs for club competitions, national teams for nation competitions
  const teams: string[] = []; let have = 0, reserve = 0;
  if (kind === "club") for (let c = 0; c < db.nDom; c++) { const d = db.cbuf.readInt32LE(c * S.CLUB_SIZE + S.C_DIV), r = db.cbuf.readInt32LE(c * S.CLUB_SIZE + S.C_RESDIV); if (d === comp) { have++; if (teams.length < 400) teams.push(db.clubNames[c]); } if (r === comp) reserve++; }
  const nm = txt(b, o + CO_NAME, 51), need = kind === "club" ? minClubs(nm) : 0;
  return { comp_id: comp, kind, name: nm, short_name: txt(b, o + CO_SHORT, 26), three: txt(b, o + CO_THREE, 4), nation: db.nationName(b.readInt32LE(o + CO_NATION)), reputation: b.readInt16LE(o + CO_REP), history, teams: teams.sort((x, y) => x.localeCompare(y)), have, need, reserve };
}
export function edNationalTeams(dir: string): string[] {
  const db = new Database(dir), out: string[] = [];
  for (let i = 0; i < db.nNat; i++) out.push(db.clubName(db.nDom + i));
  return [...new Set(out.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}
/** names, reputation and (when given) the complete new history of one competition */
export function edCompSave(dir: string, kind: CompKind, comp: number, fields: Record<string, string>, history?: { year: string | number; winner: string; runner_up: string; third: string }[]) {
  noJournal(dir);
  const db = new Database(dir); healthy(db);
  const file = path.join(dir, COMP_FILE[kind]), b = fs.readFileSync(file);
  if (!(comp >= 0 && comp < b.length / S.COMP_SIZE)) throw new CMError(`competition ${comp} does not exist`);
  const o = comp * S.COMP_SIZE, errors: string[] = [];
  // the game finds most competitions by their long name at every start (set_key_ids 0x601a40): those names stay;
  // short names and three-letter codes are not looked up
  try {
    if ("name" in fields && fields.name.trim() !== txt(b, o + CO_NAME, 51)) {
      const v = fields.name.trim(); if (!v) throw new CMError("the competition needs a name");
      assertRename("comp", txt(b, o + CO_NAME, 51), v);
      for (const f of ["club_comp.dat", "nation_comp.dat"]) { const x = f === COMP_FILE[kind] ? b : (readOpt(dir, f) ?? Buffer.alloc(0));
        for (let i = 0; i < x.length / S.COMP_SIZE; i++) if (!(x === b && i === comp) && norm(txt(x, i * S.COMP_SIZE + CO_NAME, 51)) === norm(v)) throw new CMError(`another competition is already called "${v}"`); }
      putText(b, o + CO_NAME, 51, v, "the name");
    }
    if ("short_name" in fields) putText(b, o + CO_SHORT, 26, fields.short_name, "the short name");
    if ("three" in fields) putText(b, o + CO_THREE, 4, fields.three.toUpperCase(), "the three-letter name");
  } catch (e: any) { errors.push(e.message); }
  if ("reputation" in fields) { const n = Number(fields.reputation); if (!Number.isInteger(n) || n < 0 || n > 20) errors.push("reputation must be a whole number 0-20"); else b.writeInt16LE(n, o + CO_REP); }
  // history
  let histBuf: Buffer | null = null, other: Buffer | null = null, otherKind: CompKind = kind === "club" ? "nation" : "club";
  const base = kind === "nation" ? db.comps.length : 0, cid = base + comp;
  if (history) {
    // names are not unique (the senior and the under-21 team of a nation have the same one, and so do some clubs): a year that keeps
    // its name keeps its team, and new lines of an under-21 competition get under-21 teams
    const mine = readCompHist(dir, kind).filter(r => r.comp === cid), before = new Map(mine.map(r => [r.year, r]));
    const half = db.nDom + db.nNat / 2, won = mine.map(r => r.w).filter(w => w >= db.nDom), u21 = kind === "nation" && won.filter(w => w >= half).length * 2 > won.length;
    const teamId = (name: string, line: number, what: string, was: number): number => {
      const v = name.trim(); if (v === db.clubName(was)) return was;
      if (!v) return -1;
      let id = -1;
      if (kind === "club") id = db.clubId.get(norm(v)) ?? -1;
      else for (let k = 0; k < db.nNat; k++) { const i = u21 ? (k + Math.floor(db.nNat / 2)) % db.nNat : k; if (norm(db.clubName(db.nDom + i)) === norm(v)) { id = db.nDom + i; break; } }
      if (id < 0) errors.push(`history line ${line}: ${what} "${v}" is not in the database`);
      return id;
    };
    const rows = history.map((r, i) => {
      const y = Number(String(r.year).trim());
      if (!Number.isInteger(y) || y < 1850 || y > 2100) errors.push(`history line ${i + 1}: year must be a whole number 1850-2100`);
      const b4 = before.get(y);
      return { comp: cid, year: y, w: teamId(r.winner, i + 1, "winner", b4?.w ?? -1), r: teamId(r.runner_up, i + 1, "runner-up", b4?.r ?? -1), t: teamId(r.third, i + 1, "third", b4?.t ?? -1), x: b4?.x ?? -1 };
    });
    const years = rows.map(r => r.year); const dup = years.find((y, i) => years.indexOf(y) !== i);
    if (dup !== undefined) errors.push(`history: the year ${dup} appears twice`);
    if (!errors.length) {
      const old = readCompHist(dir, kind);
      const keep = old.filter(r => r.comp !== cid);
      const all = [...keep, ...rows.sort((a, b) => a.year - b.year)];
      // record ids: club history 0..n-1, nation history carries on after it
      const clubCount = kind === "club" ? all.length : readCompHist(dir, "club").length;
      const enc = (recs: typeof all, first: number) => { const out = Buffer.alloc(recs.length * H_SIZE); recs.forEach((r, i) => { const p = i * H_SIZE; out.writeInt32LE(first + i, p); out.writeInt32LE(r.comp, p + 4); out.writeInt16LE(r.year, p + 8); out.writeInt32LE(r.w, p + 10); out.writeInt32LE(r.r, p + 14); out.writeInt32LE(r.t, p + 18); out.writeInt32LE(r.x, p + 22); }); return out; };
      histBuf = enc(all, kind === "club" ? 0 : clubCount);
      if (kind === "club") { const nat = readCompHist(dir, "nation"); if (nat.length) other = enc(nat, clubCount); }
      if (!all.length) errors.push("a competition history table cannot be left completely empty");
    }
  }
  if (errors.length) return { ok: false, errors, backup: "" };
  db.extra.set(COMP_FILE[kind], b);
  if (histBuf) {
    db.extra.set(HIST_FILE[kind], histBuf);
    if (db.byTid.has(HIST_TID[kind])) db.setIndex(HIST_TID[kind], histBuf.length / H_SIZE);
    if (other) db.extra.set(HIST_FILE[otherKind], other);
  }
  if (!db.byTid.has(COMP_TID[kind])) { /* index has no entry: nothing to update */ }
  const backup = db.save() ?? "";
  const c = new Database(dir);
  if (c.problems.length) throw new CMError(`verification failed (${c.problems.join("; ")}) - restore the backup ${backup}!`);
  if (!fs.readFileSync(file).equals(b)) throw new CMError(`verification failed for the competition - restore the backup ${backup}!`);
  if (histBuf && !fs.readFileSync(path.join(dir, HIST_FILE[kind])).equals(histBuf)) throw new CMError(`verification failed for the history - restore the backup ${backup}!`);
  return { ok: true, errors: [], backup };
}

/** two clubs exchange divisions (the way to promote / relegate between leagues that take a fixed number of clubs) */
export function edClubSwapDivision(dir: string, a: number, bName: string) {
  noJournal(dir);
  const db = new Database(dir); healthy(db);
  if (!(a >= 0 && a < db.nDom)) throw new CMError(`club_id ${a} does not exist`);
  const b = db.clubId.get(norm(bName));
  if (b === undefined || b >= db.nDom) return { ok: false, errors: [`club "${bName}" is not in the database`], backup: "" };
  if (b === a) return { ok: false, errors: ["choose another club"], backup: "" };
  const pa = a * S.CLUB_SIZE + S.C_DIV, pb = b * S.CLUB_SIZE + S.C_DIV, da = db.cbuf.readInt32LE(pa), dbv = db.cbuf.readInt32LE(pb);
  if (da === dbv) return { ok: false, errors: ["both clubs are already in the same division"], backup: "" };
  if (da < 0 || dbv < 0) return { ok: false, errors: ["both clubs need a division"], backup: "" };
  for (const [c, to] of [[a, dbv], [b, da]]) if (db.comps[to] === "American Major League") return { ok: false, errors: [`the game knows only its own 12 clubs in the American Major League - ${db.clubNames[c]} cannot be put there`], backup: "" };
  db.cbuf.writeInt32LE(dbv, pa); db.cbuf.writeInt32LE(da, pb);
  db.dirty.add("club.dat");
  const backup = db.save() ?? "";
  const c = new Database(dir);
  if (c.cbuf.readInt32LE(pa) !== dbv || c.cbuf.readInt32LE(pb) !== da || c.problems.length) throw new CMError(`verification failed - restore the backup ${backup}!`);
  return { ok: true, errors: [], backup, a: { club: db.clubNames[a], division: db.comps[dbv] }, b: { club: db.clubNames[b], division: db.comps[da] } };
}
