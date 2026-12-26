// Fixers 2 (3.6): the faults that the first Fixers left (clubs with people but no nation, people with no place at their club,
// dates of birth the game changes, player_setup.cfg lines the game skips, duplicate people, loose records). Each fix is the
// smallest change that makes the Check line go away and keeps what the game would keep.
import { CONFIG } from "./config";
import { Database } from "./database";
import { divisionNation } from "./fixers";
import { isLeap } from "./dates";
import { setupItems, readSetup, encodeSetup, SETUP_FILE } from "./setup";
import * as S from "./schema";
import * as fs from "fs";
import * as path from "path";

/** nation of a club without one: its division's nation, else the nation most of its people have */
export function guessClubNation(db: Database, dir: string, c: number): number {
  const d = divisionNation(db, dir, c);
  if (d >= 0) return d;
  // the division it played in last season (club record +91), when that one has a nation
  const cc = db.extra.get("club_comp.dat") ?? (fs.existsSync(path.join(dir, "club_comp.dat")) ? fs.readFileSync(path.join(dir, "club_comp.dat")) : null);
  const last = db.cbuf.readInt32LE(c * S.CLUB_SIZE + S.C_LASTDIV);
  if (cc && last >= 0 && (last + 1) * S.COMP_SIZE <= cc.length) { const n = cc.readInt32LE(last * S.COMP_SIZE + 93); if (n >= 0 && n < db.nations.length) return n; }
  const count = new Map<number, number>();
  for (const [sid] of db.members().get(c) ?? []) {
    const n = db.sbuf.readInt32LE(db.so(sid) + S.S_NATION1);
    if (n >= 0 && n < db.nations.length) count.set(n, (count.get(n) ?? 0) + 1);
  }
  let best = -1, bn = 0;
  for (const [n, k] of count) if (k > bn || (k === bn && n < best)) { best = n; bn = k; }
  if (best >= 0) return best;
  // nobody there: the nation of the city of its stadium (club record +105 -> stadium.dat city at +56 -> city.dat nation at +31)
  const rd = (f: string): Buffer | null => db.extra.get(f) ?? (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f)) : null);
  const st = rd("stadium.dat"), ci = rd("city.dat"), sid = db.cbuf.readInt32LE(c * S.CLUB_SIZE + 105);
  if (st && ci && sid >= 0 && (sid + 1) * 78 <= st.length) {
    const city = st.readInt32LE(sid * 78 + 56);
    if (city >= 0 && (city + 1) * 56 <= ci.length) { const n = ci.readInt32LE(city * 56 + 31); if (n >= 0 && n < db.nations.length) return n; }
  }
  return -1;
}
/** clubs with no nation get one (see guessClubNation). Returns how many were fixed and how many stay (nobody to tell the nation from) */
export function fixClubNation(db: Database, dir: string): { fixed: number; left: number } {
  let fixed = 0, left = 0;
  for (let c = 0; c < db.nDom; c++) {
    const o = c * S.CLUB_SIZE;
    if (db.cbuf.readInt32LE(o + S.C_NATION) >= 0) continue;
    const hasPeople = (db.members().get(c) ?? []).length > 0, inDiv = db.cbuf.readInt32LE(o + S.C_DIV) >= 0;
    if (!hasPeople && !inDiv) continue;           // an unused row: the game never plays it
    const n = guessClubNation(db, dir, c);
    if (n < 0) { left++; continue; }
    db.cbuf.writeInt32LE(n, o + S.C_NATION); db.dirty.add("club.dat"); fixed++;
  }
  if (fixed) { db.resetMembers(); db.repairDerived(); }
  return { fixed, left };
}

/**
 * People with a club job but no place at the club: a Player/Manager, Player/Assistant or Player/Coach whose job place is taken
 * becomes a plain player; whoever still has no place (squad of 50 full, second manager, sixth coach ...) leaves the club
 * (free agent, his job stays). Returns the numbers.
 */
export function fixNoPlace(db: Database): { demoted: number; released: number } {
  let demoted = 0, released = 0;
  for (let pass = 0; pass < 2; pass++) {
    db.resetMembers();
    for (const [c, m] of db.members()) {
      if (c >= db.nDom) continue;
      const jobOf = new Map(m);
      for (const sid of Database.buildRoster(m).failed) {
        const job = jobOf.get(sid) ?? 0; if (job < 1 || job > 15) continue;
        const o = db.so(sid);
        if (pass === 0 && job >= 12 && job <= 15 && db.po(sid) >= 0) { db.sbuf.writeInt8(S.JOB_PLAYER, o + S.S_JOB_CLUB); demoted++; }
        else if (pass === 1) { db.sbuf.writeInt32LE(-1, o + S.S_CLUB); released++; }
        db.dirty.add("staff.dat");
      }
    }
  }
  db.resetMembers();
  return { demoted, released };
}

// ---------------------------------------------------------------- dates of birth
const GAME_START_DAY = 194;
const AGES = { player: [14, 50], staff: [29, 75] };
/** the people whose age at the start of the game is outside what the game accepts: [staff id, wanted age] */
export function dobOutOfRange(db: Database): [number, number][] {
  const out: [number, number][] = [];
  for (let s = 0; s < db.nStaff; s++) {
    const o = db.so(s), pl = db.po(s) >= 0, np = db.hasNp(s);
    const day = db.sbuf.readInt16LE(o + S.S_DOB), year = db.sbuf.readInt16LE(o + S.S_DOB + 2);
    if (year <= 1900 || year > 9000) continue;
    const a = CONFIG.startYear - year - (GAME_START_DAY < day ? 1 : 0);
    const [lo, hi] = pl ? AGES.player : np ? AGES.staff : [0, 999];
    if (a < lo) out.push([s, lo]); else if (a > hi) out.push([s, hi]);
  }
  return out;
}
/** gives them the nearest age the game accepts (same day and month). The game's own age sum (day of the year after the start day,
 *  leap years numbered with their extra day) can put a birthday on the start day itself one year older, so the result is tried. */
export function fixDobRange(db: Database): number {
  const list = dobOutOfRange(db);
  for (const [s, age] of list) {
    const o = db.so(s) + S.S_DOB, pl = db.po(s) >= 0;
    const [lo, hi] = pl ? AGES.player : AGES.staff;
    let day = db.sbuf.readInt16LE(o);
    const leap = db.sbuf.readInt32LE(o + 4), old = db.sbuf.readInt16LE(o + 2);
    if (leap === 1 && isLeap(old) && day > 59) day -= 1;                 // the day of the year without the leap day
    let done = false;
    for (const d of [0, 1, -1, 2, -2]) {                                  // the ideal year first, then neighbours
      const year0 = CONFIG.startYear - age - (GAME_START_DAY < day ? 1 : 0) + d;
      let dd = day, lp = 0;
      if (isLeap(year0)) { if (dd > 59) dd += 1; lp = 1; }
      const a = CONFIG.startYear - year0 - (GAME_START_DAY < dd ? 1 : 0);
      if (a < lo || a > hi) continue;
      db.sbuf.writeInt16LE(dd, o); db.sbuf.writeInt16LE(year0, o + 2); db.sbuf.writeInt32LE(lp, o + 4); db.sbuf.writeInt16LE(year0, db.so(s) + S.S_YOB);
      done = true; break;
    }
    void done;
  }
  if (list.length) db.dirty.add("staff.dat");
  return list.length;
}

// ---------------------------------------------------------------- player_setup.cfg lines the game skips
// - a line the game skips (nobody found, unknown club, wrong dates), or that takes a person who is not a player: removed
// - a line whose name fits several people and has no club: the club of the person the game takes is put on the line
const SKIPPED = /skips|skipped|does nothing|needs a start|needs a date|is not after the start|ends before it starts|who is not a player/;
export function setupFixes(db: Database, dir: string): { remove: Set<number>; club: Map<number, string> } {
  const sf = readSetup(dir, db.extra.get(SETUP_FILE) ?? undefined), remove = new Set<number>(), club = new Map<number, string>();
  if (!sf) return { remove, club };
  for (const it of setupItems(db, sf).items) {
    if (it.problems.some(p => SKIPPED.test(p.text))) { remove.add(it.line); continue; }
    if (!it.club && it.staff_id !== null && it.problems.some(p => /people are called/.test(p.text))) {
      const c = db.sbuf.readInt32LE(db.so(it.staff_id) + S.S_CLUB), nm = c >= 0 && c < db.nDom ? db.clubNames[c] : "";
      if (nm && !nm.includes('"')) club.set(it.line, nm);
    }
  }
  return { remove, club };
}
export function skippedSetupLines(db: Database, dir: string): Set<number> { const f = setupFixes(db, dir); return new Set([...f.remove, ...f.club.keys()]); }
export function fixSetupSkipped(db: Database, dir: string): number {
  const sf = readSetup(dir, db.extra.get(SETUP_FILE) ?? undefined);
  if (!sf) return 0;
  const { remove, club } = setupFixes(db, dir);
  if (!remove.size && !club.size) return 0;
  const lines = sf.lines.map((l, i) => {
    const nm = club.get(i);
    if (nm === undefined) return l;
    // the 4th quoted text of the line is the club (after the type, first, common and last name)
    let k = 0;
    return l.replace(/"([^"]*)"/g, (m) => (++k === 5 ? `"${nm}"` : m));
  }).filter((_, i) => !remove.has(i));
  db.extra.set(SETUP_FILE, encodeSetup({ ...sf, lines }));
  return remove.size + club.size;
}
