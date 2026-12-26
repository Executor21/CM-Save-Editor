// League Sizes: the leagues of a nation with the numbers of clubs of 1980-81 (Germany: 1981-82, the first season with one Second Division, of 20 clubs).
//
// The league code of the exe holds the number of clubs, the number of rounds and the date of every round of a division. The changes of the exe are in
// sizesdata.json (file offsets of the original 3.9.68 exe, old and new bytes): the counts, the memory for them, the dates of the rounds, and the cups that
// take all the clubs of a division. Where a division gets more rounds, its long list of date calls is replaced, in its own place, by a short loop that reads
// the rounds from a table: no section is added and no empty space is used. Here the clubs are moved so that every division has exactly the clubs that the
// league code asks for: the best clubs of a division go up and the weakest go down, no more than needed.
//
// Every size here was checked for the seasons 1950 to 2060 (no two rounds on one day, no write past a memory block) and played for several seasons in the
// Game Test Harness. The tables, the loop and the dates are our own work. Credits: Cam F, bruebous and Saturn (champman0102 forum) showed that league sizes
// can be changed; maxevans60's function map (CC BY 4.0) and the Bosman Edition source for what the league code reads; Lucas Pacheco and contributors' CM0102 Rust (MIT).
import { CMError, norm } from "./binary";
import { Database, readJournal } from "./database";
import { CONFIG } from "./config";
import * as fs from "fs";
import * as path from "path";
import { decodeText } from "./text";
import * as S from "./schema";
import type { SwapPatch } from "./swap";
import * as DATA from "./sizesdata.json";

/** division (the name the original exe looks for), clubs in the original database (null = no fixed number), clubs with the sizes of 1980-81, clubs that
 *  play in the original game when it sends some away at the start (Greece: 14 of 16) */
type Row = [string, number | null, number | null, number?];
interface Place { /** the season of these sizes, 1980-81 when it is not said */ season?: string; tiers: Row[][]; lower: string[]; bytes: { at: number; old: string; new: string }[] }
const PLACES = ((DATA as any).default ?? DATA) as Record<string, Place>;
const CO = 107, CLUB = S.CLUB_SIZE, ID = "league-size:";
const reserveSide = (s: string) => /(\s(b|ii|iii|2|3|c)|reserves?|\su-?\d\d|amateure?)$/i.test(s.trim());

export interface SizeDivision { name: string; clubs: number; /** clubs that the game needs in the original exe / with the other size; null = no fixed number */ normal: number | null; size: number | null; /** clubs that play in the original game */ game: number | null }
export interface SizeChoice { /** whose league system it is in the original game */ place: string; /** the nation that plays in it now */ nation: string; /** the season of the other sizes */ season: string; divisions: SizeDivision[]; /** the exe that waits has the other sizes */ on: boolean; /** why it cannot be changed, "" = it can */ why: string }
export interface SizeArgs { place: string; /** true = sizes of 1980-81, false = sizes of the original game */ on: boolean }
export interface SizeMove { club: string; from: string; to: string }
export interface SizeReport { place: string; nation: string; on: boolean; divisions: { name: string; before: number; after: number }[]; moves: SizeMove[]; patch: SwapPatch; id: string }

/** true for the exe changes that belong to league sizes */
export const isSizePatch = (id: string): boolean => id.startsWith(ID);
/** the places whose sizes are changed, from the ids of the exe changes that wait */
export const sizedPlaces = (ids: string[]): string[] => ids.filter(isSizePatch).map(i => i.slice(ID.length)).filter(p => PLACES[p]);
/** how many clubs the league code needs in each changed division, by the name the original exe looks for (for CONFIG.divisionClubs) */
export function changedSizes(places: string[]): Map<string, number> {
  const m = new Map<string, number>(); for (const p of places) for (const t of PLACES[p]?.tiers ?? []) for (const [d, n, s] of t) if (s !== null && s !== n) m.set(norm(d), s);
  return m;
}
function names(dir: string): { patches: string[] } { try { const j = JSON.parse(fs.readFileSync(path.join(dir, "builder_names.json"), "utf8")); return { patches: (Array.isArray(j.patches) ? j.patches : []).map((p: any) => String(p?.id ?? "")) }; } catch { return { patches: [] }; } }

class Work {
  db: Database; cc: Buffer; /** the name the exe looks for -> row */ comps = new Map<string, number>(); count = new Map<number, number>(); on: Set<string>;
  constructor(dir: string) {
    const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`);
    this.db = new Database(dir); if (this.db.problems.length) throw new CMError("the database is damaged: " + this.db.problems.join("; "));
    const f = path.join(dir, "club_comp.dat"); if (!fs.existsSync(f)) throw new CMError("club_comp.dat is not in the database folder"); this.cc = fs.readFileSync(f);
    for (let i = 0; (i + 1) * CO <= this.cc.length; i++) { const n = norm(CONFIG.originalName("comp", decodeText(this.cc, i * CO + 4, 51))); if (!this.comps.has(n)) this.comps.set(n, i); }
    for (let c = 0; c < this.db.nDom; c++) this.count.set(this.div(c), (this.count.get(this.div(c)) ?? 0) + 1);
    this.on = new Set(sizedPlaces(names(dir).patches));
  }
  div(c: number): number { return this.db.cbuf.readInt32LE(c * CLUB + S.C_DIV); }
  nat(c: number): number { return this.db.cbuf.readInt32LE(c * CLUB + S.C_NATION); }
  rep(c: number): number { return this.db.cbuf.readInt16LE(c * CLUB + S.C_REP); }
  id(name: string): number { return this.comps.get(norm(name)) ?? -1; }
  name(id: number): string { return id < 0 ? "" : decodeText(this.cc, id * CO + 4, 51); }
  /** the nation that plays in this place, -1 = the database lacks a division */
  holder(p: Place): number { const ids = p.tiers.flat().map(([d]) => this.id(d)); if (ids.some(i => i < 0)) return -1; const n = this.cc.readInt32LE(ids[0] * CO + 93); return ids.every(i => this.cc.readInt32LE(i * CO + 93) === n) ? n : -1; }
}
/** the nations whose league sizes can change */
export function sizeChoices(dir: string): SizeChoice[] {
  const w = new Work(dir);
  return Object.entries(PLACES).map(([place, p]) => {
    const n = w.holder(p), lost = p.tiers.flat().find(([d]) => w.id(d) < 0);
    const divisions = p.tiers.flat().filter(([, a]) => a !== null).map(([d, normal, size, game]) => ({ name: w.name(w.id(d)) || d, clubs: w.count.get(w.id(d)) ?? 0, normal, size, game: game ?? normal }));
    return { place, nation: n < 0 ? place : w.db.nationName(n), season: p.season ?? "1980-81", divisions, on: w.on.has(place), why: n >= 0 ? "" : lost ? `the database does not have the competition "${lost[0]}"` : "its divisions belong to different nations" };
  });
}

/** moves the clubs of one place, in memory */
function deal(w: Work, place: string, on: boolean): SizeReport {
  const p = PLACES[place]; if (!p) throw new CMError(`the league sizes of "${place}" cannot change`);
  const nat = w.holder(p); if (nat < 0) throw new CMError(`the database lacks a division of the league of ${place}: make the database fit the game first (Adapt To CM0102 in CM Database Tool)`);
  const nation = w.db.nationName(nat), all = Array.from({ length: w.db.nDom }, (_, c) => c), from = new Map<number, number>(), before = new Map(w.count), known = new Set(p.tiers.flat().map(([d]) => w.id(d)));
  const side = (c: number) => reserveSide(w.db.clubNames[c]), at = (d: number) => w.count.get(d) ?? 0;
  const best = (l: number[]) => l.filter(c => !side(c)).sort((a, b) => w.rep(b) - w.rep(a) || a - b), inDiv = (d: number) => all.filter(c => w.div(c) === d);
  const move = (c: number, to: number) => { const f = w.div(c); if (!from.has(c)) from.set(c, f); w.count.set(f, at(f) - 1); w.count.set(to, at(to) + 1); w.db.cbuf.writeInt32LE(to, c * CLUB + S.C_DIV); };
  const tiers = p.tiers.map(t => t.map(([d, normal, size]) => ({ id: w.id(d), want: on ? size : normal })));
  let lower = p.lower.map(d => w.id(d)).filter(d => d >= 0); if (!lower.length) lower = [w.id("A Lower Division")].filter(d => d >= 0);
  const below = (t: number) => tiers[t + 1] ?? lower.map(id => ({ id, want: null as number | null }));
  tiers.forEach((tier, t) => {
    for (const d of tier) {
      if (d.want === null) continue;
      while (at(d.id) > d.want) {   // the weakest club goes to the division below that has most room
        const l = best(inDiv(d.id)), all0 = inDiv(d.id).filter(side), c = all0[all0.length - 1] ?? l[l.length - 1], to = below(t).slice().sort((a, b) => (at(a.id) - (a.want ?? 0)) - (at(b.id) - (b.want ?? 0)))[0];
        if (!to) throw new CMError(`there is no division below ${w.name(d.id)} for the clubs that leave it`); move(c, to.id);
      }
      while (at(d.id) < d.want) {   // the best club of the division below comes up, from the one that has most clubs
        let l: number[] = []; for (const b of below(t).slice().sort((a, b) => (at(b.id) - (b.want ?? 0)) - (at(a.id) - (a.want ?? 0)))) { l = best(inDiv(b.id)); if (l.length) break; }
        if (!tiers[t + 1]) { l = best(all.filter(c => w.nat(c) === nat && !known.has(w.div(c)))); }   // below the last tier: any other club of the nation
        for (let u = t + 2; !l.length && u <= tiers.length; u++) l = tiers[u] ? best(tiers[u].flatMap(x => inDiv(x.id))) : best(all.filter(c => w.nat(c) === nat && !known.has(w.div(c))));
        if (!l.length) throw new CMError(`${nation} has too few clubs: ${w.name(d.id)} needs ${d.want} and has ${at(d.id)}`); move(l[0], d.id);
      }
    }
  });
  const divisions = tiers.flat().map(d => ({ name: w.name(d.id), before: before.get(d.id) ?? 0, after: at(d.id) })), fixed = p.tiers.flat().filter(([, a, b]) => a !== b);
  const moves = [...from].filter(([c, f]) => w.div(c) !== f).map(([c, f]) => ({ club: w.db.clubNames[c], from: w.name(f), to: w.name(w.div(c)) }));
  return { place, nation, on, divisions, moves, id: ID + place, patch: { id: ID + place, note: `${nation}: ${fixed.map(([d, , s]) => `${w.name(w.id(d))} ${s}`).join(", ")} clubs`, bytes: p.bytes } };
}
function check(w: Work, list: SizeArgs[]): void {
  if (!list.length) throw new CMError("choose at least one nation"); const seen = new Set<string>();
  for (const a of list) { if (seen.has(a.place)) throw new CMError(`${a.place} is there twice`); seen.add(a.place); if (w.on.has(a.place) === a.on && a.on) throw new CMError(`${a.place} has these league sizes already`); }
}
/** what would change; nothing is written */
export function previewSizes(dir: string, list: SizeArgs[]): SizeReport[] { const w = new Work(dir); check(w, list); return list.map(a => deal(w, a.place, a.on)); }
/** Moves the clubs, in one write. The caller puts the changes of the exe (`patch`) with the others, or takes them out when `on` is false. */
export function writeSizes(dir: string, list: SizeArgs[]): { reports: SizeReport[]; backup: string } {
  const w = new Work(dir); check(w, list); const reports = list.map(a => deal(w, a.place, a.on)); let backup = "";
  if (reports.some(r => r.moves.length)) { w.db.dirty.add("club.dat"); backup = w.db.save() ?? ""; }
  const c = new Work(dir);
  for (const a of list) for (const [d, normal, size] of PLACES[a.place].tiers.flat()) { const want = a.on ? size : normal, n = c.count.get(c.id(d)) ?? 0; if (want !== null && n !== want) throw new CMError(`verification failed (${c.name(c.id(d))} has ${n} clubs instead of ${want}) - restore the backup ${backup}!`); }
  return { reports, backup };
}
