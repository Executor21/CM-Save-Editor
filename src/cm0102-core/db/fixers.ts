// Fixers (3.0.19): the problems of a database that make the game stop with "match_eng..cpp 612" / "match_eng..cpp 652"
// ("Only %d home players": a side has fewer than 11 players it can field), "virtual_staff..cpp 195" and "match_man..cpp 1225"
// (a person twice in a squad). What the game does, from the Rust rewrite of cm0102.exe (CM0102-Rust, docs/DEFEITOS_DO_ORIGINAL
// and CAMPOS) and the fault register of CM 01/02 Bosman Edition (docs/research/2026-12-05-daily-checks.md F005 F009 F010
// F016, 2026-10-18-staff-reserve-boxes.md):
// - VIRTUAL_STAFF::fill_fixture_squads 0x90d2f0 tops up both sides of a fixture with made-up "virtual" players (0x90dae0) until
//   15 are filled (check 0x90d469). The top-up gives none to the under-21 side of a nation with more than 500 people
//   (0x90dd5d, staff count at nation +0x88) and none to a club with no nation (club +0x53 null, 0x90db33). Such a side with few
//   players stays short: virtual_staff 195, then match_eng 612 / 652 when fewer than 11 can play.
// - The under-21 side picks the players of its nation born in the year 21 before the game year or later (1980 for the
//   game year 2001: the databases keep the dates of a game that starts in 2001). A reserve match allows 3 players over 21.
// - 0x4cbd20, 0x53bd10, 0x7a6f10 put a person in a squad without looking whether he is there: the same person twice in
//   a squad (match_man 1225).
import { CONFIG } from "./config";
import { CMError } from "./binary";
import { Database } from "./database";
import { iso } from "./dates";
import { applyPlan, planPeople } from "./importer";
import * as S from "./schema";
import * as fs from "fs";
import * as path from "path";
const readOpt0 = (dir: string, f: string): Buffer | null => { const p = path.join(dir, f); return fs.existsSync(p) ? fs.readFileSync(p) : null; };

/** born in this year or later = may play for an under-21 side */
export const u21FirstYear = (): number => CONFIG.startYear - 21;
/** the game tops a squad up to this many (0x90d469) */
export const FILL_TO = 15;
/** fewer than this many players that can play = match_eng 612 / 652 */
export const MIN_TEAM = 11;
/** nations with more people than this get no virtual under-21 players (0x90dd5d) */
export const NO_VIRTUAL_ABOVE = 500;

const NONE_JOBS = new Set([16, 17]);

/** people (staff rows) by first nationality */
export function staffByNation(db: Database): Int32Array {
  const n = new Int32Array(db.nations.length);
  for (let sid = 0; sid < db.nStaff; sid++) { const x = db.sbuf.readInt32LE(sid * db.L.size + S.S_NATION1); if (x >= 0 && x < n.length) n[x]++; }
  return n;
}

export interface U21Problem { nation: number; name: string; staff: number; u21: number }
/** nations whose under-21 side the game cannot top up (more than 500 people) and that have fewer than FILL_TO players born in 1980 or later */
export function u21Problems(db: Database, above = NO_VIRTUAL_ABOVE): U21Problem[] {
  const staff = staffByNation(db), u21 = new Int32Array(db.nations.length), born = u21FirstYear();
  for (let sid = 0; sid < db.nStaff; sid++) {
    const o = db.so(sid);
    if (db.sbuf.readInt16LE(o + S.S_YOB) < born || db.po(sid) < 0 || NONE_JOBS.has(db.sbuf.readInt8(o + S.S_JOB_CLUB))) continue;
    const x = db.sbuf.readInt32LE(o + S.S_NATION1);
    if (x >= 0 && x < u21.length) u21[x]++;
  }
  const out: U21Problem[] = [];
  for (let n = 0; n < db.nations.length; n++) if (staff[n] > above && u21[n] < FILL_TO) out.push({ nation: n, name: db.nations[n], staff: staff[n], u21: u21[n] });
  return out.sort((a, b) => a.u21 - b.u21 || a.name.localeCompare(b.name));
}

export interface ReserveShort { club: number; name: string; nation: number; reserve: string; players: number }
/**
 * Clubs that have a reserve side (a reserve division, club.dat +96) and a nation, whose list holds 1 to 10 players: a reserve match
 * needs 11 who can play, and 3 of them at most over 21 (Bosman Edition faults F009, F010: "match_eng..cpp 612 / 652"; its changelog 0.6.x
 * "A reserve side with fewer than 11 fit players"). The game tops an AI club up to 15 with virtual players, so this is a warning;
 * a club with an empty list is left out (all its players are made up at the start).
 */
export function reserveShortProblems(db: Database): ReserveShort[] {
  const out: ReserveShort[] = [];
  for (let c = 0; c < db.nDom; c++) {
    const o = c * S.CLUB_SIZE, res = db.cbuf.readInt32LE(o + S.C_RESDIV), nat = db.cbuf.readInt32LE(o + S.C_NATION);
    if (res < 0 || nat < 0) continue;
    const n = db.rosterSlots(c).slice(S.R_SQUAD, S.R_SQUAD + S.SQUAD_SIZE).filter(x => x >= 0).length;
    if (n >= 1 && n < MIN_TEAM) out.push({ club: c, name: db.clubNames[c], nation: nat, reserve: db.comps[res] ?? "", players: n });
  }
  return out;
}
/** Tops those lists up to FILL_TO with young players of the club's nation. */
export function fixReserveShort(db: Database): { added: number; clubs: number } {
  const ps = reserveShortProblems(db);
  const added = ps.reduce((n, p) => n + FILL_TO - p.players, 0);
  if (ps.length) addYouth(db, ps.map(p => ({ nation: p.nation, club: p.club, count: FILL_TO - p.players })), 500);
  return { added, clubs: ps.length };
}

export interface DivNoNation { club: number; name: string; division: string; players: number; nation: number }
/** Clubs in a division that have no nation: the game takes everybody out of them at the load and cannot top them up (0x90db33; Bosman F084, F085). */
export function divNoNationProblems(db: Database, dir: string): DivNoNation[] {
  const out: DivNoNation[] = [];
  for (let c = 0; c < db.nDom; c++) {
    const o = c * S.CLUB_SIZE, div = db.cbuf.readInt32LE(o + S.C_DIV);
    if (div < 0 || db.cbuf.readInt32LE(o + S.C_NATION) >= 0) continue;
    out.push({ club: c, name: db.clubNames[c], division: db.comps[div] ?? "", players: (db.members().get(c) ?? []).length, nation: divisionNation(db, dir, c) });
  }
  return out;
}
/** A club in a division with no nation gets the nation of its division (competition record +93). Returns how many; the rest have a division without a nation. */
export function fixDivNoNation(db: Database, dir: string): { fixed: number; left: number } {
  let fixed = 0, left = 0;
  for (const p of divNoNationProblems(db, dir)) {
    if (p.nation < 0) { left++; continue; }
    db.cbuf.writeInt32LE(p.nation, p.club * S.CLUB_SIZE + S.C_NATION); db.dirty.add("club.dat"); fixed++;
  }
  if (fixed) { db.resetMembers(); db.repairDerived(); }
  return { fixed, left };
}

/** clubs (also national teams) whose first-team list holds the same person more than once: [club name, names] */
export function squadTwice(db: Database): { club: number; ids: number[] }[] {
  const out: { club: number; ids: number[] }[] = [];
  for (let c = 0; c < db.nDom + db.nNat; c++) {
    const sq = db.rosterSlots(c).slice(S.R_SQUAD, S.R_SQUAD + S.SQUAD_SIZE).filter(x => x >= 0);
    const dup = [...new Set(sq.filter((x, i) => sq.indexOf(x) !== i))];
    if (dup.length) out.push({ club: c, ids: dup });
  }
  return out;
}
/** keeps the first copy of everybody in a squad list (the list is closed up) and returns how many extra copies went */
export function dedupeSquads(db: Database): number {
  let n = 0;
  for (const { club } of squadTwice(db)) {
    const s = db.rosterSlots(club), seen = new Set<number>(), sq: number[] = [];
    for (let i = S.R_SQUAD; i < S.R_SQUAD + S.SQUAD_SIZE; i++) { const x = s[i]; if (x < 0) continue; if (seen.has(x)) { n++; continue; } seen.add(x); sq.push(x); }
    while (sq.length < S.SQUAD_SIZE) sq.push(-1);
    sq.forEach((x, k) => { s[S.R_SQUAD + k] = x; });
    db.writeRoster(club, s);
  }
  return n;
}

// ---------------------------------------------------------------- making youth players
const pick = <T>(a: T[], r: number): T => a[Math.floor(r * a.length) % a.length];
/** a small deterministic generator: a repair gives the same result for the same database */
function rng(seed: number) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }

/** the names of the people of a nation (first / second names that its players already use), so new youths get names of their nation */
function nationNames(db: Database, nation: number): { first: string[]; second: string[] } {
  const f = new Set<number>(), s = new Set<number>();
  for (let sid = 0; sid < db.nStaff && f.size < 400; sid++) {
    const o = db.so(sid);
    if (db.sbuf.readInt32LE(o + S.S_NATION1) !== nation) continue;
    const a = db.sbuf.readInt32LE(o + S.S_FIRST), b = db.sbuf.readInt32LE(o + S.S_SECOND);
    if (a >= 0 && b >= 0) { f.add(a); s.add(b); }
  }
  return { first: [...f].map(i => db.nameText("first", i)).filter(Boolean), second: [...s].map(i => db.nameText("second", i)).filter(Boolean) };
}

export interface YouthSpec { nation: number; club: number; count: number }
const POSITIONS = ["gk", "d", "d", "d", "d", "dm", "m", "m", "m", "am", "st", "st", "d", "m", "gk"];
/**
 * Adds young players through the normal import (checks, derived data), all in one plan: born 1981-1985 (under 21 in the game year
 * 2001), current ability 40-60, potential 70-100, a contract of three years, the names of their nation. club -1: no club.
 * Returns the new ids.
 */
export function addYouth(db: Database, specs: YouthSpec[], seed = 1): number[] {
  const names = new Map<number, { first: string[]; second: string[] }>();
  const fall = { first: ["Alex", "Daniel", "Marco", "Luis", "Jan", "Karim", "Ivan", "Paul"], second: ["Silva", "Novak", "Costa", "Ali", "Petrov", "Jones", "Diallo", "Santos"] };
  const rows: Record<string, string>[] = [];
  for (const spec of specs) {
    if (spec.count <= 0) continue;
    if (!names.has(spec.nation)) names.set(spec.nation, nationNames(db, spec.nation));
    const nm = names.get(spec.nation)!, r = rng(seed * 7919 + spec.nation * 31 + (spec.club + 2));
    for (let i = 0; i < spec.count; i++) {
      const pos = POSITIONS[(i + Math.floor(r() * 3)) % POSITIONS.length];
      const year = 1981 + Math.floor(r() * 5), ca = 40 + Math.floor(r() * 21), pa = 70 + Math.floor(r() * 31);
      const row: Record<string, string> = {
        first_name: pick(nm.first.length ? nm.first : fall.first, r()), second_name: pick(nm.second.length ? nm.second : fall.second, r()),
        dob: iso(year, 1 + Math.floor(r() * 12), 1 + Math.floor(r() * 28)), nation1: db.nations[spec.nation] ?? "", nation1_id: String(spec.nation), club: spec.club >= 0 ? db.clubName(spec.club) : "", club_id: String(spec.club),
        club_job: "11", contract_start: iso(CONFIG.startYear, 7, 1), contract_end: iso(CONFIG.startYear + 3, 6, 30), ca: String(ca), pa: String(pa),
        home_rep: String(30 + Math.floor(r() * 20)), current_rep: String(20 + Math.floor(r() * 20)), world_rep: String(10 + Math.floor(r() * 20)),
        wage: String(300 + Math.floor(r() * 500)), value: String(20000 + Math.floor(r() * 80000)),
      };
      for (const [p] of S.POSITIONS) row[p] = "1";
      row[pos] = "20"; if (pos === "d" || pos === "m" || pos === "st") row.centre = "20";
      for (const [a] of S.ATTRS) row[a] = String(8 + Math.floor(r() * 7));
      if (pos === "gk") for (const a of ["handling", "reflexes", "oneonones"]) row[a] = String(11 + Math.floor(r() * 5));
      rows.push(row);
    }
  }
  if (!rows.length) return [];
  const plan = planPeople(db, "players", rows, { allowCreate: true, matchByName: false, deriveFromValue: false, autoFix: true, ignoreStaffId: true, skipInvalid: false });
  if (plan.errors.length) throw new CMError("could not make new youth players: " + plan.errors.slice(0, 3).join("; "));
  return applyPlan(db, plan);
}

/** the clubs of a nation that have room (fewest players first), for new youth players */
export function clubsWithRoom(db: Database, nation: number, need: number): { club: number; room: number }[] {
  const out: { club: number; room: number }[] = [];
  for (let c = 0; c < db.nDom; c++) {
    if (db.cbuf.readInt32LE(c * S.CLUB_SIZE + S.C_NATION) !== nation) continue;
    const used = db.rosterSlots(c).slice(S.R_SQUAD, S.R_SQUAD + S.SQUAD_SIZE).filter(x => x >= 0).length;
    if (used + 1 <= 40) out.push({ club: c, room: 40 - used });
  }
  void need;
  return out.sort((a, b) => b.room - a.room);
}

/**
 * Gives every nation of u21Problems the players its under-21 side lacks (up to FILL_TO), spread over the clubs of that nation with the
 * most room (at most 40 in a list). Returns the number of new players and the nations that could not be fully helped.
 */
export function fixU21(db: Database, above = NO_VIRTUAL_ABOVE): { added: number; nations: number; unfixed: string[] } {
  let added = 0, nations = 0; const unfixed: string[] = [];
  const specs: YouthSpec[] = [];
  for (const p of u21Problems(db, above)) {
    let need = FILL_TO - p.u21;
    const clubs = clubsWithRoom(db, p.nation, need), give = new Map<number, number>();
    while (need > 0 && clubs.some(c => c.room > 0)) for (const c of clubs) { if (need > 0 && c.room > 0) { give.set(c.club, (give.get(c.club) ?? 0) + 1); c.room--; need--; } }
    for (const [club, count] of give) specs.push({ nation: p.nation, club, count });
    added += FILL_TO - p.u21 - need;
    if (need > 0) unfixed.push(p.name); else nations++;
  }
  if (specs.length) addYouth(db, specs, 1);
  return { added, nations, unfixed };
}

/** a club that plays in a division with no nation of its own gets the nation of the division (competition record +93) */
export function divisionNation(db: Database, dir: string, club: number): number {
  const div = db.cbuf.readInt32LE(club * S.CLUB_SIZE + S.C_DIV), res = db.cbuf.readInt32LE(club * S.CLUB_SIZE + S.C_RESDIV), d = div >= 0 ? div : res;
  const cc = db.extra.get("club_comp.dat") ?? readOpt0(dir, "club_comp.dat");
  if (!cc || d < 0 || (d + 1) * S.COMP_SIZE > cc.length) return -1;
  const n = cc.readInt32LE(d * S.COMP_SIZE + 93);
  return n >= 0 && n < db.nations.length ? n : -1;
}

