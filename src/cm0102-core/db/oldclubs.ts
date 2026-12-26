// Clubs without a nation. The database keeps old clubs (Kastoria, 1.FC Lok Leipzig in some releases ...) for the career histories and the lists of
// winners: they have a name and nothing else. With a nation such a club plays again: the nation is all that the game needs, it makes up the people.
// It gets no division, because most leagues need a fixed number of clubs.
import * as fs from "fs";
import * as path from "path";
import { CMError, norm } from "./binary";
import { Database, readJournal } from "./database";
import * as S from "./schema";

const CLUB = S.CLUB_SIZE, NATION = S.NATION_SIZE, COMP = S.COMP_SIZE, CH = 26;
const file = (dir: string, f: string): Buffer => { const p = path.join(dir, f); return fs.existsSync(p) ? fs.readFileSync(p) : Buffer.alloc(0); };
const NO_WORDS = new Set(["fc", "afc", "cf", "fk", "sc", "sv", "ac", "as", "sk", "nk", "ks", "club", "de", "the", "town", "city", "united", "football", "sport", "sporting", "athletic", "atletico", "deportivo", "real", "union", "racing", "olympique", "stade", "dinamo", "dynamo", "spartak", "lokomotiv"]);
const words = (s: string) => norm(s).split(/[^a-z0-9à-ÿ]+/).filter(w => w.length > 3 && !NO_WORDS.has(w) && !/^\d+$/.test(w));

export interface OldClub {
  id: number; name: string; /** the nation it most likely belongs to, "" = nothing says so */ nation: string; /** what says so */ why: "" | "titles" | "stadium" | "people";
  /** times it stands in a list of winners */ titles: number; /** the last of them, "Greek Cup 1980" */ last: string; /** people who played for it, from the career histories */ people: number;
  /** a club of that nation with a similar name: perhaps the same club today */ like: string;
}
const lost = (db: Database, c: number) => { const n = db.cbuf.readInt32LE(c * CLUB + S.C_NATION); return n < 0 || n >= db.nations.length; };

/** every club without a nation, with the nation that fits */
export function clubsWithoutNation(dir: string): OldClub[] {
  const db = new Database(dir), ids: number[] = []; for (let c = 0; c < db.nDom; c++) if (lost(db, c) && db.clubNames[c].trim()) ids.push(c);
  const set = new Set(ids), votes = new Map<number, Map<number, number>>(), titles = new Map<number, number>(), last = new Map<number, [number, number]>(), men = new Map<number, Map<number, number>>(), alive = (n: number) => n >= 0 && n < db.nations.length && db.nbuf.readInt32LE(n * NATION + 113) >= 0;
  const add = (m: Map<number, Map<number, number>>, c: number, n: number) => { const x = m.get(c) ?? m.set(c, new Map()).get(c)!; x.set(n, (x.get(n) ?? 0) + 1); }, top = (m?: Map<number, number>) => [...(m ?? [])].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  const h = file(dir, "club_comp_history.dat"), cc = file(dir, "club_comp.dat");
  for (let i = 0; i + CH <= h.length; i += CH) for (const k of [10, 14, 18]) {
    const c = h.readInt32LE(i + k); if (!set.has(c)) continue; const comp = h.readInt32LE(i + 4), y = h.readUInt16LE(i + 8), n = comp >= 0 && (comp + 1) * COMP <= cc.length ? cc.readInt32LE(comp * COMP + 93) : -1;
    titles.set(c, (titles.get(c) ?? 0) + 1); if (!last.has(c) || last.get(c)![1] <= y) last.set(c, [comp, y]); if (alive(n)) add(votes, c, n);
  }
  const sh = file(dir, "staff_history.dat"); for (let i = 0; i + 17 <= sh.length; i += 17) { const c = sh.readInt32LE(i + 10); if (!set.has(c)) continue; const s = sh.readInt32LE(i + 4), n = s >= 0 && s < db.nStaff ? db.sbuf.readInt32LE(s * db.L.size + S.S_NATION1) : -1; if (alive(n)) add(men, c, n); }
  const st = file(dir, "stadium.dat"), ci = file(dir, "city.dat"), similar = new Map<number, Map<string, number>>();
  const same = (n: number, name: string): string => {
    let m = similar.get(n); if (!m) { m = new Map(); for (let c = 0; c < db.nDom; c++) if (db.cbuf.readInt32LE(c * CLUB + S.C_NATION) === n) for (const w of words(db.clubNames[c])) { const o = m.get(w); if (o === undefined || db.cbuf.readInt16LE(c * CLUB + S.C_REP) > db.cbuf.readInt16LE(o * CLUB + S.C_REP)) m.set(w, c); } similar.set(n, m); }
    for (const w of words(name).sort((a, b) => b.length - a.length)) if (m.has(w)) return db.clubNames[m.get(w)!]; return "";
  };
  return ids.map(c => {
    const s = db.cbuf.readInt32LE(c * CLUB + 105), k = s >= 0 && (s + 1) * 78 <= st.length ? st.readInt32LE(s * 78 + 56) : -1, town = k >= 0 && (k + 1) * 56 <= ci.length ? ci.readInt32LE(k * 56 + 31) : -1, v = top(votes.get(c)), p = top(men.get(c)), all = [...(men.get(c)?.values() ?? [])].reduce((a, b) => a + b, 0);
    const [n, why]: [number, OldClub["why"]] = v ? [v[0], "titles"] : alive(town) ? [town, "stadium"] : p && p[1] * 2 > all ? [p[0], "people"] : [-1, ""], l = last.get(c);
    return { id: c, name: db.clubNames[c], nation: db.nationName(n), why, titles: titles.get(c) ?? 0, last: l ? `${db.compName(l[0])} ${l[1]}`.trim() : "", people: all, like: n >= 0 ? same(n, db.clubNames[c]) : "" };
  }).sort((a, b) => b.titles - a.titles || b.people - a.people || a.name.localeCompare(b.name));
}

/** A club without a nation gets one, in memory: the counter of the nation follows, a number that means nothing goes, and a club without reputation gets the lowest of its nation. */
export function wakeClub(db: Database, club: number, nation: number): void {
  const o = club * CLUB, b = db.cbuf; if (b.readInt16LE(o + S.C_REP) <= 0) {
    let least = 0; for (let c = 0; c < db.nDom; c++) if (b.readInt32LE(c * CLUB + S.C_NATION) === nation) { const r = b.readInt16LE(c * CLUB + S.C_REP); if (r > 0 && (!least || r < least)) least = r; } b.writeInt16LE(least || 500, o + S.C_REP);
  }
  for (const k of [S.C_DIV, S.C_LASTDIV, S.C_RESDIV]) { const d = b.readInt32LE(o + k); if (d < 0 || d >= db.comps.length) b.writeInt32LE(-2, o + k); }
  const at = nation * NATION + S.N_CLUBS; b.writeInt32LE(nation, o + S.C_NATION); db.nbuf.writeInt16LE(db.nbuf.readInt16LE(at) + 1, at); db.dirty.add("club.dat"); db.dirty.add("nation.dat");
}
/** gives clubs their nation, as one change */
export function wakeClubs(dir: string, list: { club: number; nation: string }[]): { clubs: number; notes: string[]; backup: string } {
  const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`);
  const db = new Database(dir); if (db.problems.length) throw new CMError("the database is damaged: " + db.problems.join("; ")); if (!list.length) throw new CMError("choose at least one club");
  const want = new Map<number, number>();
  for (const x of list) {
    const n = db.nationId.get(norm(x.nation)); if (!Number.isInteger(x.club) || x.club < 0 || x.club >= db.nDom) throw new CMError(`club ${x.club} does not exist`); if (!lost(db, x.club)) throw new CMError(`${db.clubNames[x.club]} has a nation already`);
    if (!x.nation.trim()) throw new CMError(`choose a nation for ${db.clubNames[x.club]}`); if (n === undefined) throw new CMError(`nation "${x.nation}" is not in the database`); if (db.nbuf.readInt32LE(n * NATION + 113) < 0) throw new CMError(`${db.nations[n]} is switched off in this database: choose a nation that plays`); want.set(x.club, n);
  }
  for (const [c, n] of want) wakeClub(db, c, n);
  const backup = db.save() ?? "", c = new Database(dir); for (const [k, n] of want) if (c.cbuf.readInt32LE(k * CLUB + S.C_NATION) !== n) throw new CMError(`verification failed for ${c.clubNames[k]} - restore the backup ${backup}!`);
  return { clubs: want.size, notes: [`${want.size} club${want.size > 1 ? "s have" : " has"} a nation again.`], backup };
}
