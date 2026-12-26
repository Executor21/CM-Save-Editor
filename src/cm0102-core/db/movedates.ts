// Move Dates: many years at once, forward or back. Winners of competitions and awards, dates of birth, contracts and career lines; of everybody, of a
// nation, of a club, or of one competition or award.
// Only the year of a date moves. The files hold the day as a day of the year with a leap flag of its own, and the game picks the month by that flag, so
// day and flag stay and the date shows the same day and month (CM Start Year does the same).
import * as fs from "fs";
import * as path from "path";
import { CMError, norm } from "./binary";
import { Database, readJournal } from "./database";
import { decodeText } from "./text";
import * as S from "./schema";

export type MoveWhat = "clubcomps" | "nationcomps" | "awards" | "births" | "contracts" | "careers";
export interface MoveArgs {
  years: number; what: MoveWhat[];
  /** whose dates: everything, a nation (competitions and awards of the nation, people who have it as their first nation), a club (its people), or one competition or award by name */
  scope: "all" | "nation" | "club" | "one"; name?: string;
}
export interface MovePart { what: MoveWhat; /** records that move */ count: number; of: number; /** first and last year */ before: string; after: string; examples: { name: string; before: string; after: string }[] }
export interface MovePlan { parts: MovePart[]; warnings: string[] }

const FILE = { clubcomps: ["club_comp_history.dat", 26], nationcomps: ["nation_comp_history.dat", 26], awards: ["staff_comp_history.dat", 58], careers: ["staff_history.dat", 17] } as const;
/** places of the years in a person's record: born and year of birth; contracts of the club and of the national team, start and end */
const BIRTH = [S.S_DOB + 2, S.S_YOB], CONTRACT = [S.S_JOINED + 2, S.S_EXPIRY + 2, S.S_JOB_NATION + 3, S.S_JOB_NATION + 11];
const LO = 1800, HI = 2199;
/** in a person's record 1/2/1900 means "no date" (and a year of 1900 or less no year): it never moves, and a date that would become one stays */
const NO_DATE = 1900;
const read = (dir: string, f: string) => { const p = path.join(dir, f); return fs.existsSync(p) ? fs.readFileSync(p) : Buffer.alloc(0); };

function build(dir: string, a: MoveArgs): { db: Database; plan: MovePlan } {
  const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`);
  if (!Number.isInteger(a.years) || !a.years || Math.abs(a.years) > 150) throw new CMError("the years must be a whole number from -150 to 150, not 0");
  if (!a.what.length) throw new CMError("choose what to move");
  const db = new Database(dir); if (db.problems.length) throw new CMError("the database has problems: " + db.problems.join("; "));
  const plan: MovePlan = { parts: [], warnings: [] }, nm = String(a.name ?? "").trim(); if (a.scope !== "all" && !nm) throw new CMError(a.scope === "nation" ? "choose a nation" : a.scope === "club" ? "choose a club" : "choose a competition or an award");
  const idOf = (m: Map<string, number>, list: string[]) => { const x = /\(id (\d+)\)\s*$/.exec(nm); return x && Number(x[1]) < list.length ? Number(x[1]) : m.get(norm(nm)) ?? -1; };
  const nation = a.scope === "nation" ? idOf(db.nationId, db.nations) : -1, club = a.scope === "club" ? idOf(db.clubId, db.clubNames) : -1;
  if (a.scope === "nation" && nation < 0) throw new CMError(`nation "${nm}" is not in the database`);
  if (a.scope === "club" && club < 0) throw new CMError(`club "${nm}" is not in the database`);
  const person = (s: number): boolean => { const o = s * db.L.size; return a.scope === "all" || (a.scope === "nation" ? db.sbuf.readInt32LE(o + S.S_NATION1) === nation : a.scope === "club" && db.sbuf.readInt32LE(o + S.S_CLUB) === club); };
  let any = false, early = 0;
  for (const what of a.what) {
    const part: MovePart = { what, count: 0, of: 0, before: "", after: "", examples: [] }; let lo = 9999, hi = 0; const from = what === "births" || what === "contracts" ? NO_DATE + 1 : LO;
    const move = (b: Buffer, o: number): number => { const y = b.readInt16LE(o); if (y < from || y > HI) return 0; const n = y + a.years; if (from > LO && n < from) { early++; return 0; } if (n < from || n > HI) throw new CMError(`a date would leave the years ${from}-${HI} (${y} becomes ${n})`); b.writeInt16LE(n, o); lo = Math.min(lo, y); hi = Math.max(hi, y); return y; };
    const seen = new Set<string>(), show = (name: string, y: number) => { if (part.examples.length < 8 && y && !seen.has(name)) { seen.add(name); part.examples.push({ name, before: String(y), after: String(y + a.years) }); } };
    if (what === "births" || what === "contracts") {
      if (a.scope === "one") throw new CMError("people are chosen by nation, by club or all");
      for (let s = 0; s < db.nStaff; s++) { part.of++; if (!person(s)) continue; const o = s * db.L.size; let y = 0; for (const p of what === "births" ? BIRTH : CONTRACT) { const v = move(db.sbuf, o + p); if (v) y = p === S.S_EXPIRY + 2 || !y ? v : y; } if (y) { part.count++; show(db.fullName(s), y); } }
    } else {
      const [file, size] = FILE[what], b = Buffer.from(read(dir, file)); part.of = Math.floor(b.length / size); let take: (id: number) => boolean, name: (id: number) => string;
      if (what === "careers") { if (a.scope === "one") throw new CMError("people are chosen by nation, by club or all"); take = s => s >= 0 && s < db.nStaff && person(s); name = s => db.fullName(s); }
      else {
        if (a.scope === "club") throw new CMError("competitions and awards are chosen by nation, one by one or all");
        const t = read(dir, what === "clubcomps" ? "club_comp.dat" : what === "nationcomps" ? "nation_comp.dat" : "staff_comp.dat"), z = what === "awards" ? 101 : S.COMP_SIZE, base = what === "nationcomps" ? db.comps.length : 0, n = Math.floor(t.length / z);
        name = id => (id - base >= 0 && id - base < n ? decodeText(t, (id - base) * z + 4, 51) : ""); const nat = (id: number) => (id - base >= 0 && id - base < n ? t.readInt32LE((id - base) * z + (what === "awards" ? AWARD_NATION : 93)) : -1);
        take = id => a.scope === "all" || (a.scope === "nation" ? nat(id) === nation : norm(name(id)) === norm(nm) && !!name(id));
      }
      for (let i = 0; i + size <= b.length; i += size) { const id = b.readInt32LE(i + 4); if (!take(id)) continue; const y = move(b, i + 8); if (y) { part.count++; show(name(id), y); } }
      if (part.count) db.extra.set(file, b);
      if (what === "clubcomps" && part.count && a.scope !== "all") plan.warnings.push("The newest winner of a competition gives the clubs of the Super Cup and of the European cups: check that the last year is still the season before the start.");
    }
    if (part.count) { any = true; part.before = lo === hi ? String(lo) : `${lo} - ${hi}`; part.after = lo === hi ? String(lo + a.years) : `${lo + a.years} - ${hi + a.years}`; }
    plan.parts.push(part);
  }
  if (early) plan.warnings.push(`${early} dates stay as they are: they would fall before ${NO_DATE + 1}, and the game reads such a date as empty.`);
  if (!any) throw new CMError("nothing has a date to move with this choice");
  if (a.what.includes("nationcomps") && a.years % 4) plan.warnings.push("World Cups and European Championships are held every 4 years: with a number that 4 does not divide they stand in years without a tournament.");
  if (a.what.includes("births") !== a.what.includes("contracts") && a.scope === "all") plan.warnings.push(a.what.includes("births") ? "The contracts stay where they are." : a.what.includes("contracts") ? "The dates of birth stay where they are." : "");
  plan.warnings = plan.warnings.filter(Boolean); return { db, plan };
}
/** place of the nation in a row of staff_comp.dat */
const AWARD_NATION = 87;

/** loans and agreed transfers in player_setup.cfg belong to the contracts: their years move too, when everybody's contracts move. Null: nothing to do */
function moveSetup(dir: string, a: MoveArgs): string | null {
  const p = path.join(dir, "player_setup.cfg"); if (a.scope !== "all" || !a.what.includes("contracts") || !fs.existsSync(p)) return null;
  const old = fs.readFileSync(p, "latin1"), now = old.split("\n").map(l => {
    const m = /^"(LOAN|FUTURE_TRANSFER)"/i.exec(l); if (!m) return l; const at = l.lastIndexOf('"') + 1; let i = 0;
    return l.slice(0, at) + l.slice(at).replace(/\d+/g, n => { i++; return (i === 3 || (i === 6 && /loan/i.test(m[1]))) && +n >= LO && +n <= HI ? String(+n + a.years) : n; });
  }).join("\n");
  return now === old ? null : now;
}

/** what would move; nothing is written */
export function previewMoveDates(dir: string, a: MoveArgs): MovePlan { return build(dir, a).plan; }
export function moveDates(dir: string, a: MoveArgs): { notes: string[]; backup: string; plan: MovePlan } {
  const { db, plan } = build(dir, a), want = [...db.extra], staff = Buffer.from(db.sbuf), backup = db.save() ?? "", c = new Database(dir);
  if (c.problems.length || !c.sbuf.equals(staff)) throw new CMError(`verification failed (${c.problems.join("; ") || "staff.dat"}) - restore the backup ${backup}!`);
  for (const [f, b] of want) if (!read(dir, f).equals(b)) throw new CMError(`verification failed for ${f} - restore the backup ${backup}!`);
  const setup = moveSetup(dir, a), p = path.join(dir, "player_setup.cfg");
  if (setup !== null) { try { fs.chmodSync(p, 0o666); } catch { /* ok */ } fs.writeFileSync(p, setup, "latin1"); if (fs.readFileSync(p, "latin1") !== setup) throw new CMError(`verification failed for player_setup.cfg - restore the backup ${backup}!`); }
  return { notes: [`${plan.parts.reduce((t, p) => t + p.count, 0)} records moved by ${a.years > 0 ? "+" : ""}${a.years} years.`, ...(setup !== null ? ["The loans and agreed transfers of player_setup.cfg moved with the contracts."] : [])], backup, plan };
}
