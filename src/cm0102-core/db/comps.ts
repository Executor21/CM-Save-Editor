// Promotion And Relegation, and Cups: the rules of a league system and of a cup, changed in the game exe.
//
// Nothing of this is in the database: the league classes write the numbers of clubs that go up and down themselves, and every cup makes the list of its rounds in a function
// of its own. compsdata.json holds the changes (file offsets of the original 3.9.68 exe, old and new bytes):
//  - places: for each league system the sets of numbers that were played for several seasons. One set or another, never single numbers: what goes down from a division has to
//    come up from the one below, and play-offs, cups and the divisions that are not played count with fixed numbers.
//  - cups: the function that makes the rounds, written again in its own place as a short loop that reads the rounds from a table of 49 bytes a round. With the rounds of the
//    game the result is the same in every byte for the seasons 1950 to 2060. Here other values go into the table.
// No section is added and no empty space is used. What the game does with a round: Knowledge file, sections 55 and 56. Loop, table and dates are our own work. Credits: maxevans60's function map
// (CC BY 4.0) and the Bosman Edition source for what the league and cup code reads; Lucas Pacheco and contributors' CM0102 Rust (MIT).
import { CMError, norm } from "./binary";
import { Database } from "./database";
import { CONFIG } from "./config";
import * as fs from "fs";
import * as path from "path";
import { decodeText } from "./text";
import * as S from "./schema";
import { changedSizes } from "./sizes";
import * as DATA from "./compsdata.json";

export interface CompBytes { at: number; old: string; new: string }
/** a change of the exe that waits for Make Game Exe; `data` is what the user chose, so that the window can show it again */
export interface CompPatch { id: string; note: string; bytes: CompBytes[]; data?: unknown }
interface PlaceData { divisions: string[]; game: number[][]; options: { name: string; places: number[][]; bytes: CompBytes[] }[] }
/** rounds: round number of the game, clubs, fewest days to the game of the next round (99 = the last), weekday (0 = Monday) */
interface Shape { name: string; at: number; old: string; new: string; table: number; rounds: number[][]; extra: CompBytes[] }
interface CupData { place: string; name: string; /** groups come first: only the rounds after them are here */ groups: boolean; shapes: Shape[]; /** the jump that leaves the cup out */ off?: number; fund: number }
const D = ((DATA as any).default ?? DATA) as { places: Record<string, PlaceData>; cups: Record<string, CupData> };
const CO = 107, ROW = 49, PLACES = "places:", CUP = "cup:", FILL = "cup-filling:Germany";
// the row of a round
const R_ID = 0, R_DRAW = 4, R_FIRST = 6, R_DECIDER = 8, R_SECOND = 10, R_VENUE = 12, R_TIES = 19, R_REPLAYS = 25, R_LEGS = 26, R_DAYS = 27, R_WIN = 32, R_LOSE = 36;
const LOWER_HOME = 1, SEEDED = 0x400, KEEP = 0x700;

/** game = as the game has it; single = one game with extra time and penalties; penalties = one game with penalties at once; replay = a second game; legs = two games, away goals count; legsPlain = two games without away goals */
export type RoundFormat = "game" | "single" | "penalties" | "replay" | "legs" | "legsPlain";
export interface CupState {
  /** the cup is not played */ off?: boolean; /** another number of clubs, 0 = that of the game */ shape?: number; /** one for each round; none = all as in the game */ formats?: RoundFormat[];
  /** pounds for the winner and the loser of a tie, for each round */ money?: [number, number][]; seeded?: boolean; /** the club of the lower division plays at home */ lowerHome?: boolean;
}
export interface PlaceChoice { /** whose league system it is in the original game */ place: string; /** the nation that plays in it now */ nation: string; divisions: string[]; /** up, play-off for going up, play-off for going down, down */ game: number[][]; options: { name: string; places: number[][] }[]; /** the option that waits for the exe, -1 = the game's own */ on: number; why: string }
export interface CupRound { /** number of the round, -1 quarter-final, -2 semi-final, -3 final, -4 the only game */ round: number; clubs: number; game: string; formats: RoundFormat[]; money: [number, number] }
export interface CupChoice { key: string; place: string; nation: string; name: string; groups: boolean; canStop: boolean; /** the draw can be changed */ canSeed: boolean; shapes: { name: string; why: string; /** the money of the game is shares of a fund: `money` holds the averages */ shares: boolean; rounds: CupRound[] }[]; state: CupState; changed: boolean; why: string }

export const isPlacePatch = (id: string): boolean => id.startsWith(PLACES);
export const isCupPatch = (id: string): boolean => id.startsWith(CUP) || id === FILL;
export const placePatchId = (place: string): string => PLACES + place;
export const cupPatchId = (key: string): string => CUP + key;

// ---------------------------------------------------------------- the database: who plays in a place
class Names {
  db: Database; cc: Buffer; rows = new Map<string, number>();
  constructor(dir: string) {
    this.db = new Database(dir); const f = path.join(dir, "club_comp.dat"); if (!fs.existsSync(f)) throw new CMError("club_comp.dat is not in the database folder"); this.cc = fs.readFileSync(f);
    for (let i = 0; (i + 1) * CO <= this.cc.length; i++) { const n = norm(CONFIG.originalName("comp", decodeText(this.cc, i * CO + 4, 51))); if (!this.rows.has(n)) this.rows.set(n, i); }
  }
  id(name: string): number { return this.rows.get(norm(name)) ?? -1; }
  name(name: string): string { const i = this.id(name); return i < 0 ? name : decodeText(this.cc, i * CO + 4, 51); }
  nation(name: string): number { const i = this.id(name); return i < 0 ? -1 : this.cc.readInt32LE(i * CO + 93); }
  nationName(name: string, or: string): string { const n = this.nation(name); return n >= 0 && n < this.db.nations.length ? this.db.nationName(n) : or; }
  missing(names: string[]): string { const n = names.find(x => this.id(x) < 0); return n ? `the database does not have the competition "${n}"` : ""; }
}

// ---------------------------------------------------------------- promotion and relegation
export function placeChoices(dir: string, patches: CompPatch[]): PlaceChoice[] {
  const w = new Names(dir);
  return Object.entries(D.places).map(([place, p]) => ({
    place, nation: w.nationName(p.divisions[0], place), divisions: p.divisions.map(d => w.name(d)), game: p.game, options: p.options.map(o => ({ name: o.name, places: o.places })), on: placeOn(place, patches), why: w.missing(p.divisions),
  }));
}
/** the option of a place that the waiting changes hold, whoever put it there (the Time Machine sets England and Italy) */
export function placeOn(place: string, patches: CompPatch[]): number {
  const spread = (l: CompBytes[]) => l.flatMap(b => [...Buffer.from(b.new, "hex")].map((v, i) => [b.at + i, v] as [number, number])), have = new Map(patches.flatMap(p => spread(p.bytes))), o = D.places[place].options;   // byte by byte: another change can cut the same bytes into other pieces
  const fits = o.map((x, i) => [i, x.bytes.length] as [number, number]).filter(([i]) => o[i].bytes.every(b => { const was = Buffer.from(b.old, "hex"); return spread([b]).every(([at, v], k) => have.get(at) === v || (v === was[k] && !have.has(at))); })); return fits.length ? fits.sort((a, b) => b[1] - a[1])[0][0] : -1;
}
/** the change of the exe for an option of a place, null = the game's own numbers */
export function placePatch(place: string, option: number, nation = place): CompPatch | null {
  const p = D.places[place]; if (!p) throw new CMError(`promotion and relegation of "${place}" cannot change`); if (option < 0) return null; const o = p.options[option]; if (!o) throw new CMError(`"${place}" has no such rules`);
  return { id: PLACES + place, note: `${nation}: ${o.name}, ${o.places[0][3]} go down from the first division`, bytes: o.bytes, data: { option } };
}

// ---------------------------------------------------------------- cups
const rowOf = (s: Shape, i: number) => s.table + i * ROW, body = (s: Shape) => Buffer.from(s.new, "hex");
const label = (id: number, i: number, of: number) => (of === 1 ? -4 : id === 150 ? -3 : id === 130 ? -2 : id === 120 ? -1 : i + 1);
/** days to the second game: a midweek day for games of the weekend, the same day of another week for the others. 0 = no room before the next round */
function gapFor(kind: "replay" | "legs", round: number[]): number {
  const room = Math.min(round[2], 10) - 3, wide = round[2] - 3, week = round[3] >= 5;   // the last round has no next one, but the season ends
  const last = round[2] === 99, days = kind === "legs" ? (last ? [7] : [14, 7]) : week ? (last ? [7, 4] : [10, 4, 7]) : last ? [7] : [7, 14];
  return days.find(d => d <= (last ? room : wide)) ?? 0;
}
const formatsOf = (round: number[]): RoundFormat[] => ["game", "single", "penalties", ...(gapFor("replay", round) ? ["replay" as const] : []), ...(gapFor("legs", round) ? ["legs" as const, "legsPlain" as const] : [])];
/** what the game itself plays, in one word for the window */
function gameFormat(b: Buffer, r: number): string {
  const first = b.readUInt16LE(r + R_FIRST), rep = b[r + R_REPLAYS], legs = b[r + R_LEGS];
  return legs === 2 ? (b.readUInt16LE(r + R_DECIDER) & 4 ? "legsPlain" : "legs") : rep > 1 ? "replays" : rep === 1 ? "replay" : first & 2 ? "single" : "penalties";
}
/** The pounds that the game pays in a round: a fixed sum, or a share of what is left of the cup's fund (Cup::pay_round_prize_money 0x522240). Every tie that pays a share makes the fund
 *  smaller for the next one, so these are the averages of the round. The knock-out rounds after groups have no fund: there a share is nothing. */
function gameMoney(c: CupData, s: Shape): { money: [number, number][]; shares: boolean } {
  const b = body(s), n = s.rounds.length; let fund = c.groups ? 0 : c.fund, shares = false;
  const money = s.rounds.map((_, i): [number, number] => {
    const r = rowOf(s, i), ties = Math.max(1, b.readInt16LE(r + R_TIES)), win = b.readInt32LE(r + R_WIN), lose = b.readInt32LE(r + R_LOSE); let w = 0, l = 0;
    for (let k = 0; k < ties; k++) {
      let x = win, y = lose; if (win === -1) { x = Math.trunc(Math.trunc(fund / (n - i)) / ties); if (lose === -1) { y = Math.trunc(x / 4); x = Math.trunc((x * 3) / 4); } } if (y === -1) y = 0; fund -= x + y; w += x; l += y; }
    if (win === -1 && fund) shares = true; return [Math.max(0, Math.round(w / ties)), Math.max(0, Math.round(l / ties))];
  });
  return { money, shares };
}
const changed = (s: CupState) => !!(s.off || s.shape || s.formats?.some(f => f !== "game") || s.money || s.seeded !== undefined || s.lowerHome !== undefined);
const germanSizes = (sized: string[]) => { const m = changedSizes(sized), of = (d: string, n: number) => m.get(norm(d)) ?? n; return of("German First Division", 18) + of("German Second Division", 18); };
/** clubs of the lower divisions that the German Cup can take */
function germanLower(w: Names): number {
  const nat = w.nation("German First Division"), low = w.id("A Lower Division"); let n = 0;
  for (let c = 0; c < w.db.nDom; c++) { const o = c * S.CLUB_SIZE; if (w.db.cbuf.readInt32LE(o + S.C_NATION) === nat && w.db.cbuf.readInt32LE(o + S.C_DIV) === low && !/(\s(b|ii|iii|2|3|c)|reserves?|\su-?\d\d|amateure?)$/i.test(w.db.clubNames[c].trim())) n++; }
  return n;
}
export function cupStates(patches: CompPatch[]): Map<string, CupState> { const m = new Map<string, CupState>(); for (const p of patches) if (p.id.startsWith(CUP) && D.cups[p.id.slice(CUP.length)]) m.set(p.id.slice(CUP.length), (p.data ?? {}) as CupState); return m; }

/** `sized`: the places whose League Sizes are changed */
export function cupChoices(dir: string, patches: CompPatch[], sized: string[]): CupChoice[] {
  const w = new Names(dir), on = cupStates(patches), teams = germanSizes(sized);
  return Object.entries(D.cups).map(([key, c]) => ({
    key, place: c.place, nation: w.nationName(c.name, c.place), name: w.name(c.name), groups: c.groups, canStop: c.off !== undefined, canSeed: c.shapes[0].rounds.length > 1,
    shapes: c.shapes.map((s, k) => {
      const b = body(s), { money, shares } = gameMoney(c, s); let why = "";
      if (k && key === "GerCup") { const need = s.rounds[0][1] - teams, have = germanLower(w); if (have < need) why = `The cup needs ${need} clubs of the lower divisions, and the database has ${have}.`; }
      return { name: s.name, why, shares, rounds: s.rounds.map((r, i) => ({ round: label(r[0], i, s.rounds.length), clubs: r[1], game: gameFormat(b, rowOf(s, i)), formats: formatsOf(r), money: money[i] })) };
    }),
    state: on.get(key) ?? {}, changed: on.has(key), why: w.missing([c.name]),
  }));
}
const WORDS: Record<RoundFormat, string> = { game: "", single: "one game with extra time and penalties", penalties: "one game with penalties at once", replay: "replay", legs: "two games", legsPlain: "two games without away goals" };

/** The change of the exe for a cup, null = the cup of the game. Every value is checked: only what the game was seen to play comes out. */
export function cupPatch(key: string, state: CupState, cupName?: string): CompPatch | null {
  const c = D.cups[key]; if (!c) throw new CMError(`the cup "${key}" cannot change`); const name = cupName ?? c.name; if (!changed(state)) return null;
  if (state.off) { if (c.off === undefined) throw new CMError(`${name} cannot be taken out: its winner plays in other cups`); return { id: CUP + key, note: `${name}: not played`, bytes: [{ at: c.off, old: "74", new: "eb" }], data: { off: true } }; }
  const s = c.shapes[state.shape ?? 0]; if (!s) throw new CMError(`${name} has no such number of clubs`); const b = body(s), n = s.rounds.length, said: string[] = [], data: CupState = {};
  if (state.shape) { data.shape = state.shape; said.push(s.name); }
  const f = state.formats; if (f && f.length !== n) throw new CMError(`${name} has ${n} rounds`);
  if (f?.some(x => x !== "game")) {
    data.formats = f.slice(); const kinds = new Set<string>();
    f.forEach((x, i) => {
      if (x === "game") return; const r = rowOf(s, i), round = s.rounds[i]; if (!formatsOf(round).includes(x)) throw new CMError(`${name}: round ${i + 1} has no room for "${WORDS[x] || x}" before the next one`);
      const [first, decider, second, legs, replays, days] = x === "single" ? [3, 0, 0, 1, 0, 0] : x === "penalties" ? [1, 0, 0, 1, 0, 0] : x === "replay" ? [0, 3, 0, 1, 1, gapFor("replay", round)] : [0, x === "legs" ? 3 : 7, 0, 2, 0, gapFor("legs", round)];
      b.writeUInt16LE(first | (b.readUInt16LE(r + R_FIRST) & KEEP), r + R_FIRST); b.writeUInt16LE(decider, r + R_DECIDER); b.writeUInt16LE(second, r + R_SECOND); b[r + R_LEGS] = legs; b[r + R_REPLAYS] = replays; b[r + R_DAYS] = days;
      if (legs === 2) b.writeInt32LE(0, r + R_VENUE);   // each club plays once at home
      kinds.add(WORDS[x]);
    });
    said.push([...kinds].join(", "));
  }
  if (state.money) {
    // all rounds or none: a round that gets a share of the fund would get what the fixed sums leave, and that can be less than nothing
    if (state.money.length !== n) throw new CMError(`${name} has ${n} rounds`); data.money = state.money.map(m => [m[0], m[1]] as [number, number]);
    state.money.forEach((m, i) => { for (const v of m) if (!Number.isInteger(v) || v < 0 || v > 20e6) throw new CMError(`${name}: prize money is a whole number from 0 to 20,000,000`); b.writeInt32LE(m[0], rowOf(s, i) + R_WIN); b.writeInt32LE(m[1], rowOf(s, i) + R_LOSE); }); said.push("other prize money");
  }
  const bit = (at: number, mask: number, v: boolean) => { for (let i = 0; i < n; i++) { const r = rowOf(s, i) + at, x = b.readUInt16LE(r); b.writeUInt16LE(v ? x | mask : x & ~mask, r); } };
  if (n > 1 && state.seeded !== undefined) { data.seeded = state.seeded; bit(R_FIRST, SEEDED, state.seeded); said.push(state.seeded ? "seeded draw" : "open draw"); }
  if (n > 1 && state.lowerHome !== undefined) { data.lowerHome = state.lowerHome; bit(R_DRAW, LOWER_HOME, state.lowerHome); said.push(state.lowerHome ? "the lower club at home" : "home by the draw"); }
  if (!said.length) return null; void R_ID;
  return { id: CUP + key, note: `${name}: ${said.join(", ")}`, bytes: [{ at: s.at, old: s.old, new: b.toString("hex") }, ...s.extra], data };
}
/** The German Cup fills its list with clubs of the lower divisions first, up to a fixed number, then with all clubs of the two Bundesligas. The number has to leave exactly their places
 *  free: it follows the size of the Second Division and the size of the cup. null = as in the original exe. */
export function germanCupFilling(states: Map<string, CupState>, sized: string[]): CompPatch | null {
  const g = states.get("GerCup"), total = D.cups.GerCup.shapes[g && !g.off ? g.shape ?? 0 : 0].rounds[0][1], lower = total - germanSizes(sized); if (lower === 28) return null;
  const v = Buffer.alloc(4); v.writeUInt32LE(lower * 6); return { id: FILL, note: `${D.cups.GerCup.name}: ${lower} clubs of the lower divisions`, bytes: [0x1d95a5, 0x1d960b].map(at => ({ at, old: "a8000000", new: v.toString("hex") })) };
}
