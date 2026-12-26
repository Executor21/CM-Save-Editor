/*
 * The suspensions of a save: discipline.dat (cm0102.exe Discipline::load 0x555860 / save 0x555dd0). In the file's order:
 *   staff rows x 29   a slot (body u8, entry s32) for each kind of ban: league, cup, continental, international; +28: how many are held
 *   for each ruling body that the save has (which ones depends on the leagues that run; the file does not say):
 *     s32 n, n x 14   +0 the person (-1: free), +4 yellow, +5 red cards, +6 s16 his ban (-1: none), +8 points
 *     s16 p, p x 112  bans that start on a later day: +0 the ban, +20 that day, +28 the person
 *   s16, x 20         the bans: +0 s8 matches, +1 u8 served, +2 s16 days, +4 start date, +12 the 4 bodies (0xff: none), +16 reason, +19 flags
 *   s16, x 8          index of the international bans: person, nation; sorted by nation, then person
 *   s16, x 10         slots of a loaned player that do not cover his loan club: +0 person, +4 kind, +5 body, +6 s32 entry
 * A ban with matches -1 and days -1 is a free place that the game uses again.
 *
 * Layout: schema.json and research of CM 01/02 Bosman Edition (maxevans60) and CM0102-Rust (Lucas Pacheco), checked in the exe.
 */
import { CmDate, compareCmDates, isLeapYear } from "../cm0102-core/calc/dates";

const PERSON = 29, ENTRY = 14, PENDING = 112, BAN = 20, NATION = 8, HELD = 10, NO_BODY = 0xff;

export interface Suspension {
  matches: number | null;       // matches still to miss (a match ban)
  days: number | null;          // days still to go (a timed ban)
  from: CmDate | null;          // set when it has not started yet
  scope: ("all" | "domestic" | "league" | "cup" | "national" | "regional" | "continental" | "international")[];
  reason: number;               // 0 points, 1 yellow cards, 2 red card, 3 misconduct, 4 yellow cards in a row, 5 drugs, 6 false passport
}

interface Entry { at: number; index: number; ban: number }
interface Parsed { bans: number; banCount: number; nationCount: number; nations: number; entries: Map<number, Entry[]>; pending: { count: number; at: number; staff: number }[]; held: Map<number, { kind: number; body: number; entry: number }[]> }

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.length);
const push = <T>(m: Map<number, T[]>, k: number, v: T) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };

/** Reads the part with `bodies` ruling bodies, or null when that number does not fit: every list must be sound and the last one end the part */
function parse(b: Uint8Array, staffRows: number, bodies: number): Parsed | null {
  const d = view(b);
  let o = staffRows * PERSON;
  const list = (wide: boolean, size: number): { count: number; at: number; n: number } | null => {
    const w = wide ? 4 : 2;
    if (o + w > b.length) return null;
    const count = o, n = wide ? d.getInt32(o, true) : d.getInt16(o, true), at = o + w;
    if (n < 0 || at + n * size > b.length) return null;
    o = at + n * size;
    return { count, at, n };
  };
  const person = (at: number, free: number) => { const s = d.getInt32(at, true); return s >= free && s < staffRows; };
  const out: Parsed = { bans: 0, banCount: 0, nationCount: 0, nations: 0, entries: new Map(), pending: [], held: new Map() };
  let top = -1;
  for (let k = 0; k < bodies; k++) {
    const e = list(true, ENTRY);
    if (!e) return null;
    for (let i = 0; i < e.n; i++) {
      const at = e.at + i * ENTRY, ban = d.getInt16(at + 6, true);
      if (!person(at, -1) || ban < -1) return null;
      if (ban >= 0 && d.getInt32(at, true) >= 0) { push(out.entries, d.getInt32(at, true), { at, index: i, ban }); top = Math.max(top, ban); }
    }
    const p = list(false, PENDING);
    if (!p) return null;
    for (let i = 0; i < p.n; i++) {
      const at = p.at + i * PENDING;
      if (!person(at + 28, 0)) return null;
      out.pending.push({ count: p.count, at, staff: d.getInt32(at + 28, true) });
    }
  }
  const bans = list(false, BAN), nations = bans && list(false, NATION), held = nations && list(false, HELD);
  if (!bans || !nations || !held || o !== b.length || top >= bans.n) return null;
  for (let i = 0; i < nations.n; i++) if (!person(nations.at + i * NATION, 0)) return null;
  for (let i = 0; i < held.n; i++) {
    const at = held.at + i * HELD;
    if (!person(at, 0)) return null;
    push(out.held, d.getInt32(at, true), { kind: d.getUint8(at + 4), body: d.getUint8(at + 5), entry: d.getInt32(at + 6, true) });
  }
  out.bans = bans.at; out.banCount = bans.n; out.nationCount = nations.count; out.nations = nations.n;
  return out;
}

/** The ruling bodies that keep league and cup bans apart (body ids; the others have one list for all of a country's matches) */
const LEAGUE_ONLY = new Set([4, 10, 13, 17, 19, 21, 24, 26, 28, 37]);
const BRAZIL_NATIONAL = 6, BRAZIL_REGIONAL = 7;

export class Discipline {
  private constructor(private readonly bytes: Uint8Array, private readonly p: Parsed) {}

  /** null when the part cannot be read with certainty: then nothing of it is shown or changed */
  static read(bytes: Uint8Array, staffRows: number): Discipline | null {
    if (bytes.length < staffRows * PERSON) return null;
    // World, Europe, South America and Asia always exist, 43 is all of them. Only the right number ends where the part ends.
    const fits = Array.from({ length: 43 }, (_, i) => parse(bytes, staffRows, i + 1)).filter((x): x is Parsed => x !== null);
    return fits.length === 1 ? new Discipline(bytes, fits[0]) : null;
  }

  /** Everybody with an entry that names a ban, or a ban that starts later */
  people(): number[] { return [...new Set([...this.p.entries.keys(), ...this.p.pending.map((x) => x.staff)])]; }

  /** The bans of a person that the game finds: a slot of his record (or a held one) must name the entry that holds the ban */
  private bansOf(staff: number): number[] {
    const d = view(this.bytes), held = this.p.held.get(staff) ?? [], out = new Set<number>();
    for (const e of this.p.entries.get(staff) ?? []) {
      const ban = this.p.bans + e.ban * BAN;
      if (d.getInt8(ban) === -1 && d.getInt16(ban + 2, true) === -1) continue;
      for (let kind = 0; kind < 4; kind++) {
        const body = d.getUint8(ban + 12 + kind), slot = staff * PERSON + kind * 5;
        if (body === NO_BODY) continue;
        if ((d.getUint8(slot) === body && d.getInt32(slot + 1, true) === e.index) || held.some((h) => h.kind === kind && h.body === body && h.entry === e.index)) out.add(e.ban);
      }
    }
    return [...out];
  }

  private describe(at: number, today: CmDate): Suspension | null {
    const d = view(this.bytes);
    const matches = d.getInt8(at), length = d.getInt16(at + 2, true);
    if (matches === -1 && length === -1) return null;
    const start: CmDate = { day: d.getInt16(at + 4, true), year: d.getUint16(at + 6, true), leap: d.getUint32(at + 8, true) };
    const later = compareCmDates(start, today) > 0;
    let days: number | null = null;
    if (matches === -1) {
      let gone = 0;
      if (!later) { gone = today.day - start.day; for (let y = start.year; y < today.year; y++) gone += isLeapYear(y) ? 366 : 365; }
      days = length - gone;
    }
    const left = matches === -1 ? null : matches - d.getUint8(at + 1);
    if ((left ?? days!) <= 0) return null;   // served, the game has not taken it away yet
    const body = [0, 1, 2, 3].map((k) => d.getUint8(at + 12 + k)), scope: Suspension["scope"] = [];
    if (d.getUint8(at + 19) & 2) scope.push("all");
    else {
      if (body[0] !== NO_BODY) scope.push(body[0] === BRAZIL_NATIONAL ? "national" : LEAGUE_ONLY.has(body[0]) ? "league" : "domestic");
      if (body[1] !== NO_BODY) scope.push(body[1] === BRAZIL_REGIONAL ? "regional" : "cup");
      if (body[2] !== NO_BODY) scope.push("continental");
      if (body[3] !== NO_BODY) scope.push("international");
    }
    return { matches: left, days, from: later ? start : null, scope, reason: d.getUint8(at + 16) };
  }

  /** What a person still has to serve */
  suspensions(staff: number, today: CmDate): Suspension[] {
    const at = [...this.bansOf(staff).map((b) => this.p.bans + b * BAN), ...this.p.pending.filter((x) => x.staff === staff).map((x) => x.at)];
    return at.map((a) => this.describe(a, today)).filter((x): x is Suspension => x !== null);
  }

  /**
   * The part without the bans of these people, as when the game accepts an appeal (Discipline::apply_appeal_result 0x557000,
   * RulingBody 0x7e91d0, Discipline::release_ban 0x556d00): the bans that start later go, his entries name no ban, the ban
   * becomes a free place and an international one leaves the index. His slots, cards and points stay.
   * `nations`: the ids of his two nations, one of them is the key of his row in the index.
   */
  without(people: number[], nations: (staff: number) => number[]): Uint8Array {
    const out = this.bytes.slice(), d = view(out), cut: [at: number, size: number][] = [];
    const fewer = (count: number) => d.setInt16(count, d.getInt16(count, true) - 1, true);
    const gone = new Set(people);
    for (const x of this.p.pending) if (gone.has(x.staff)) { cut.push([x.at, PENDING]); fewer(x.count); }
    for (const staff of gone) {
      const rows: { at: number; nation: number }[] = [];
      for (const b of this.bansOf(staff)) {
        const at = this.p.bans + b * BAN;
        for (const e of this.p.entries.get(staff)!) if (e.ban === b) d.setInt16(e.at + 6, -1, true);
        if (d.getUint8(at + 15) !== NO_BODY) {
          if (!rows.length) for (let i = 0; i < this.p.nations; i++) {
            const r = this.p.nationCount + 2 + i * NATION;
            if (d.getInt32(r, true) === staff) rows.push({ at: r, nation: d.getInt32(r + 4, true) });
          }
          const key = nations(staff);
          const i = Math.max(0, rows.findIndex((r) => key.includes(r.nation)));   // a nation he no longer has: the row is still his
          const [row] = rows.splice(i, 1);
          if (row) { cut.push([row.at, NATION]); fewer(this.p.nationCount); }
        }
        d.setInt8(at, -1);
        d.setInt16(at + 2, -1, true);
      }
    }
    if (!cut.length) return out;
    cut.sort((a, b) => a[0] - b[0]);
    const small = new Uint8Array(out.length - cut.reduce((n, c) => n + c[1], 0));
    let from = 0, to = 0;
    for (const [at, size] of [...cut, [out.length, 0]]) { small.set(out.subarray(from, at), to); to += at - from; from = at + size; }
    return small;
  }
}
