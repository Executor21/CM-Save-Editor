// Links that lead nowhere or to the wrong record. The places of the database files that hold the number of another record are in links.ts.
//
// What the game does with a number past the end of its table was read from the code that turns the numbers into addresses at the load
// (resolve_database_indexes, cm0102.exe 0x5315a0, in the Rust port of cm0102.exe). There are three ways:
//   none  the game compares the number with the size of the table and takes it as "no record"
//   kept  the game does not compare it, or compares and leaves it: the record points to memory after the table
//   box   an error box, then "no record"
// The award history (staff_comp_history.dat) is only loaded and saved by the game, no screen shows it: "unused".
import * as fs from "fs";
import * as path from "path";
import { Database } from "./database";
import { TABLES, staffPlaces, PREFS_PLACES, NP_PLACES, type Tbl, type Place, type LinkEffect, type Target } from "./links";
import { decodeText } from "./text";
import * as S from "./schema";

export { FILE_PLACES, staffPlaces, PREFS_PLACES, NP_PLACES, type LinkEffect, type Target } from "./links";
export type LinkConfidence = "CONFIRMED" | "STRONGLY SUPPORTED" | "PROBABLE";
/** one wrong link. `field` is a key of LINK_FIELDS; `offset` is the place in the file, `row` the number of the record in its table. */
export interface LinkFinding {
  file: string; row: number; record: string; field: string; offset: number; value: number;
  /** records that the target table has */ limit: number;
  effect: LinkEffect; confidence: LinkConfidence;
  /** the fix sets the link to "none" (false: it has to be chosen by hand) */ fixable: boolean;
  /** what the link shows or should show */ note?: string;
}
export type LinkCheckId = "links_box" | "links_kept" | "links_none" | "links_awards" | "links_awards_third" | "links_award_names" | "links_kind" | "links_two_clubs" | "links_shifted" | "links_np";
export interface LinkCheck { id: LinkCheckId; findings: LinkFinding[]; shifts?: LinkShift[] }

// ---------------------------------------------------------------- reading
class Reader {
  private bufs = new Map<string, Buffer>();
  readonly n: Record<Target, number>;
  constructor(readonly db: Database) {
    // a table that is not in the folder gives NaN: no number is past its end, so its links are not checked
    const row = (tid: number, size: number, file: string) => { const t = db.byTid.get(tid), b = this.buf(file); return t && b.length ? Math.min(Math.max(0, t.count), Math.floor(b.length / size)) : NaN; };
    const comps = row(12, 107, "club_comp.dat") + row(16, 107, "nation_comp.dat");
    this.n = { club: db.nDom + db.nNat, nation: db.nations.length, stadium: row(5, 78, "stadium.dat"), city: row(21, 56, "city.dat"), continent: row(3, 198, "continent.dat"), colour: row(2, 58, "colour.dat"), comp: comps, award: row(11, 101, "staff_comp.dat"),
      staff: db.nStaff, player: db.nPl, non_player: db.nNp, preferences: db.nPf, first_name: db.nameList.first.length, second_name: db.nameList.second.length, common_name: db.nameList.common.length };
  }
  buf(file: string): Buffer {
    const db = this.db;
    if (file === "club.dat") return db.cbuf; if (file === "nat_club.dat") return db.ncbuf; if (file === "nation.dat") return db.nbuf;
    let b = db.extra.get(file) ?? this.bufs.get(file);
    if (!b) { const p = path.join(db.dir, file); b = fs.existsSync(p) ? fs.readFileSync(p) : Buffer.alloc(0); this.bufs.set(file, b); }
    return b;
  }
  rows(t: Tbl): number { const e = this.db.byTid.get(t.tid); return e ? Math.min(Math.max(0, e.count), Math.floor(this.buf(t.file).length / t.size)) : 0; }
  person(s: number): string {
    if (s < 0 || s >= this.db.nStaff) return "";
    const o = s * this.db.L.size, b = this.db.sbuf, nm = (k: S.NameKind, at: number) => { const x = this.db.nameText(k, b.readInt32LE(o + at)); return x === "?" ? "" : x; };
    return nm("common", S.S_COMMON) || `${nm("first", S.S_FIRST)} ${nm("second", S.S_SECOND)}`.trim() || `#${s}`;
  }
  text(file: string, size: number, i: number): string { const b = this.buf(file); return i >= 0 && (i + 1) * size <= b.length ? decodeText(b, i * size + 4, 51) : ""; }
  city(i: number): string { return this.text("city.dat", 56, i).slice(0, 26); }
  comp(i: number): string { const n = Math.floor(this.buf("club_comp.dat").length / 107), c = this.db.byTid.get(12)?.count ?? n; return i < c ? this.text("club_comp.dat", 107, i) : this.text("nation_comp.dat", 107, i - c); }
  awardName(i: number): string { return this.text("staff_comp.dat", 101, i); }
  /** what the record is called in a report */
  record(t: Tbl, i: number): string {
    const b = this.buf(t.file), o = i * t.size;
    switch (t.key) {
      case "club": return this.db.clubNames[i]; case "nat_club": return this.db.clubName(this.db.nDom + i); case "nation": return this.db.nations[i];
      case "city": return this.city(i);
      case "official": return ["first", "second"].map((k, j) => this.db.nameText(k as S.NameKind, b.readInt32LE(o + 4 + 4 * j))).filter(x => x && x !== "?").join(" ") || `#${i}`;
      case "career": return `${this.person(b.readInt32LE(o + 4)) || "?"}, ${b.readUInt16LE(o + 8)}`;
      case "comp_history": case "nat_comp_history": return `${this.comp(b.readInt32LE(o + 4)) || "?"}, ${b.readUInt16LE(o + 8)}`;
      default: return this.text(t.file, t.size, i) || `#${i}`;
    }
  }
}

// ---------------------------------------------------------------- links that moved together
/**
 * CM Database Builder up to 2.9 took a city, a club or a stadium out of its table and did not move three kinds of links: the city of the
 * referees, the third place of the club competitions and the second stadium of the clubs. Every such link to a later record then names the
 * record after the right one. One such link looks as good as any other, but together they show it: in every database that we know nearly
 * all referees live in a city of their nation, nearly all second stadiums and third places belong to the nation too, and after the fault
 * most do not, until the numbers go back by one (two after two deletions...). `findShift` looks for the numbers of steps that fit best.
 */
export interface LinkShift { field: "official.city" | "comp_history.third" | "club.second_stadium"; /** links that are checked */ links: number; /** links that seem moved */ moved: number; /** the first number that seems moved, and the steps at the end of the table */ from: number; steps: number;
  /** of the moved links that can be compared: in the right nation now, and after going back */ compared: number; fitNow: number; fitBack: number }
const MAX_STEPS = 60, STEP_COST = 4, MIN_GAIN = 8;
export function findShift(ids: number[], fits: (i: number, id: number) => boolean | null): Omit<LinkShift, "field"> | null {
  const order = ids.map((v, i) => i).filter(i => ids[i] >= 0).sort((a, b) => ids[a] - ids[b]);
  if (order.length < MIN_GAIN) return null;
  // the best number of steps for each group of links with the same number; it never gets smaller further down the table (every deletion adds a step)
  const groups: { id: number; at: number[] }[] = [];
  for (const i of order) { const g = groups[groups.length - 1]; if (g && g.id === ids[i]) g.at.push(i); else groups.push({ id: ids[i], at: [i] }); }
  let best = new Float64Array(MAX_STEPS + 1).fill(-Infinity); best[0] = 0;
  const came: Uint8Array[] = [];
  let plain = 0;
  for (const g of groups) {
    const next = new Float64Array(MAX_STEPS + 1), from = new Uint8Array(MAX_STEPS + 1);
    for (let d = 0; d <= MAX_STEPS; d++) {
      const stay = best[d], up = d ? next[d - 1] - STEP_COST : -Infinity;   // next holds, for now, the best way to arrive at d steps
      if (up > stay) { next[d] = up; from[d] = 1; } else next[d] = stay;
    }
    came.push(from);
    for (let d = 0; d <= MAX_STEPS; d++) if (g.id - d >= 0) { let n = 0; for (const i of g.at) if (fits(i, g.id - d)) n++; next[d] += n; if (!d) plain += n; } else next[d] = -Infinity;
    best = next;
  }
  let d = 0; for (let k = 1; k <= MAX_STEPS; k++) if (best[k] > best[d]) d = k;
  if (!d || best[d] - plain < MIN_GAIN) return null;
  const steps = d; let moved = 0, compared = 0, fitNow = 0, fitBack = 0, from = -1;
  for (let k = groups.length - 1; k >= 0; k--) {
    const g = groups[k];
    if (d) { from = g.id; for (const i of g.at) { moved++; const a = fits(i, g.id), b = fits(i, g.id - d); if (a === null && b === null) continue; compared++; if (a) fitNow++; if (b) fitBack++; } }
    while (d && came[k][d]) d--;
  }
  // going back must put nearly everything right: a database with many wrong links of another kind is not this fault
  return fitBack >= 0.8 * compared ? { links: order.length, moved, from, steps, compared, fitNow, fitBack } : null;
}
function shifts(r: Reader): LinkShift[] {
  const out: LinkShift[] = [], db = r.db, city = r.buf("city.dat"), st = r.buf("stadium.dat"), i4 = (b: Buffer, o: number) => b.readInt32LE(o);
  const cityNation = (c: number) => { const n = c >= 0 && c < r.n.city ? i4(city, c * 56 + 31) : -1; return n < r.n.nation ? n : -1; };
  const stadiumNation = (s: number) => s >= 0 && s < r.n.stadium ? cityNation(i4(st, s * 78 + 56)) : -1;
  const clubNation = (c: number) => { const cb = db.clubBuf(c); return cb ? i4(cb[0], cb[1] + S.C_NATION) : -1; };
  const same = (a: number, b: number): boolean | null => a < 0 || b < 0 ? null : a === b;
  const run = (field: LinkShift["field"], ids: number[], fits: (i: number, id: number) => boolean | null) => { const s = findShift(ids, fits); if (s) out.push({ field, ...s }); };
  { const t = TABLES.find(x => x.key === "official")!, b = r.buf(t.file), n = r.rows(t), ids = Array.from({ length: n }, (_, i) => i4(b, i * 43 + 26));
    run("official.city", ids, (i, id) => same(i4(b, i * 43 + 22), cityNation(id))); }
  { const ids = Array.from({ length: db.nDom }, (_, i) => i4(db.cbuf, i * 581 + 110));
    run("club.second_stadium", ids, (i, id) => same(clubNation(i), stadiumNation(id))); }
  { const t = TABLES.find(x => x.key === "comp_history")!, b = r.buf(t.file), n = r.rows(t), ids = Array.from({ length: n }, (_, i) => i4(b, i * 26 + 18));
    const cc = r.buf("club_comp.dat"), nations = Array.from({ length: n }, (_, i) => { const c = i4(b, i * 26 + 4); return c >= 0 && (c + 1) * 107 <= cc.length ? i4(cc, c * 107 + 93) : -1; });
    run("comp_history.third", ids, (i, id) => same(nations[i], clubNation(id))); }
  return out;
}

// ---------------------------------------------------------------- the check
const AWARD_HIST = "staff_comp_history.dat", SH = 58, AWARD_PLACES = [10, 26, 42];
/** An updater of the community wrote the lines of the award history 40 bytes apart and each line over the end of the one before, so the
 *  third place holds the start of the next line (id, award, year). True when line i is like that. */
const overwritten = (b: Buffer, i: number, n: number) => i + 1 < n && b.readInt32LE(i * SH + 40) === i + 1 && b.readInt32LE(i * SH + 44) === b.readInt32LE((i + 1) * SH + 4) && b.readUInt16LE(i * SH + 48) === b.readUInt16LE((i + 1) * SH + 8);

export function linkChecks(db: Database): LinkCheck[] {
  const r = new Reader(db), out = new Map<LinkCheckId, LinkFinding[]>((["links_box", "links_kept", "links_two_clubs", "links_kind", "links_none", "links_awards", "links_awards_third", "links_award_names", "links_np"] as LinkCheckId[]).map(k => [k, []]));
  const put = (id: LinkCheckId, f: LinkFinding) => { out.get(id)!.push(f); };
  const scan = (key: string, file: string, b: Buffer, base: number, size: number, rows: number, places: Place[], name: (i: number) => string, id?: LinkCheckId) => {
    for (const p of places) { const limit = r.n[p.target]; for (let i = 0; i < rows; i++) {
      const o = base + i * size + p.at, v = b.readInt32LE(o); if (!(v >= limit)) continue;
      put(id ?? (p.effect === "box" ? "links_box" : p.effect === "kept" ? "links_kept" : "links_none"), { file, row: i, record: name(i), field: `${key}.${p.label}`, offset: o, value: v, limit, effect: p.effect, confidence: "STRONGLY SUPPORTED", fixable: !p.need });
    } }
  };
  // 1. past the end of the table
  for (const t of TABLES) scan(t.key, t.file, r.buf(t.file), 0, t.size, r.rows(t), t.places, i => r.record(t, i));
  scan("person", "staff.dat", db.sbuf, 0, db.L.size, db.nStaff, staffPlaces(db.layout), i => r.person(i));
  if (db.layout === "v2" && db.nPf) {
    const owner = new Map<number, number>(); for (let s = 0; s < db.nStaff; s++) owner.set(db.sbuf.readInt32LE(s * db.L.size + S.LAYOUTS.v2.pf_ptr!), s);
    scan("person", "staff.dat", db.sbuf, db.pfOff, S.PREF_SIZE, db.nPf, PREFS_PLACES, i => r.person(owner.get(i) ?? -1) || `#${i}`);
  }
  { let owner: Map<number, number> | null = null;
    const name = (i: number) => { if (!owner) { owner = new Map(); for (let s = 0; s < db.nStaff; s++) owner.set(db.sbuf.readInt32LE(s * db.L.size + db.L.np_ptr), s); } return r.person(owner.get(i) ?? -1) || `#${i}`; };
    scan("person", "staff.dat", db.sbuf, db.npOff, S.NP_SIZE, db.nNp, NP_PLACES, name, "links_np"); }
  // 2. award history
  { const b = r.buf(AWARD_HIST), e = db.byTid.get(18), n = e ? Math.min(Math.max(0, e.count), Math.floor(b.length / SH)) : 0;
    const base = { file: AWARD_HIST, effect: "unused" as const, confidence: "CONFIRMED" as const };
    for (let i = 0; i < n; i++) {
      const o = i * SH, award = b.readInt32LE(o + 4), rec = `${r.awardName(award) || "?"}, ${b.readUInt16LE(o + 8)}`, over = overwritten(b, i, n);
      if (award >= r.n.award) put("links_awards", { ...base, row: i, record: rec, field: "award_history.award", offset: o + 4, value: award, limit: r.n.award, fixable: false });
      if (over) put("links_awards_third", { ...base, row: i, record: rec, field: "award_history.third", offset: o + 40, value: b.readInt32LE(o + 42), limit: r.n.first_name, fixable: true });
      AWARD_PLACES.slice(0, over ? 2 : 3).forEach((at, k) => {
        const f = b.readInt32LE(o + at), s = b.readInt32LE(o + at + 4), p = b.readInt32LE(o + at + 8), which = ["winner", "second", "third"][k];
        let bad = false;
        for (const [v, limit, what, d] of [[f, r.n.first_name, "first_name", 0], [s, r.n.second_name, "second_name", 4], [p, r.n.staff, "person", 8]] as [number, number, string, number][])
          if (v >= limit) { bad = true; put("links_awards", { ...base, row: i, record: rec, field: `award_history.${which}_${what}`, offset: o + at + d, value: v, limit, fixable: true }); }
        if (bad || p < 0 || p >= db.nStaff) return;
        const po = p * db.L.size, pf = db.sbuf.readInt32LE(po + S.S_FIRST), ps = db.sbuf.readInt32LE(po + S.S_SECOND);
        if (f === pf && s === ps) return;
        const nm = (x: number, y: number) => [db.nameText("first", x), db.nameText("second", y)].filter(x => x && x !== "?").join(" "), a = nm(f, s), c = nm(pf, ps);
        if (a && c && a !== c) put("links_award_names", { ...base, row: i, record: rec, field: `award_history.${which}_person`, offset: o + at + 8, value: p, limit: r.n.staff, fixable: false, note: `${a} ≠ ${c}` });
      });
    } }
  // 3. in the list of a club that is not theirs
  for (let c = 0; c < db.nDom + db.nNat; c++) {
    const seen = new Set<number>(), co = db.clubBuf(c)![1];
    db.rosterSlots(c).forEach((p, k) => {
      if (p < 0 || p >= db.nStaff || seen.has(p)) return; seen.add(p);
      const own = db.sbuf.readInt32LE(p * db.L.size + (c < db.nDom ? S.S_CLUB : S.S_NATION_CONTRACTED));
      if (own === c || own < 0 || own >= db.nDom + db.nNat) return;   // a person with no club at all is in "Club lists and counters"
      put("links_two_clubs", { file: c < db.nDom ? "club.dat" : "nat_club.dat", row: c < db.nDom ? c : c - db.nDom, record: db.clubName(c), field: "club.club_list", offset: co + S.ROSTER0 + 4 * k, value: p, limit: db.nStaff, effect: "kept", confidence: "PROBABLE", fixable: true, note: `${r.person(p)}: ${db.clubName(own)}` });
    });
  }
  // 4. to a record of the wrong kind: a club where a national team belongs and the other way round
  { const kind = (file: string, row: number, record: string, field: string, offset: number, v: number, note: string) => put("links_kind", { file, row, record, field, offset, value: v, limit: r.n.club, effect: "kept", confidence: "CONFIRMED", fixable: false, note });
    for (let s = 0; s < db.nStaff; s++) {
      const o = s * db.L.size, c = db.sbuf.readInt32LE(o + S.S_CLUB), t = db.sbuf.readInt32LE(o + S.S_NATION_CONTRACTED);
      if (c >= db.nDom && c < r.n.club) kind("staff.dat", s, r.person(s), "person.club", o + S.S_CLUB, c, db.clubName(c));
      if (t >= 0 && t < db.nDom) kind("staff.dat", s, r.person(s), "person.national_team", o + S.S_NATION_CONTRACTED, t, db.clubName(t));
    }
    for (const key of ["comp_history", "nat_comp_history"]) {
      const t = TABLES.find(x => x.key === key)!, b = r.buf(t.file), nat = key === "nat_comp_history";
      for (let i = 0, n = r.rows(t); i < n; i++) t.places.forEach(p => { if (p.target !== "club") return; const o = i * t.size + p.at, v = b.readInt32LE(o); if (v >= 0 && v < r.n.club && (v >= db.nDom) !== nat) kind(t.file, i, r.record(t, i), `${key}.${p.label}`, o, v, db.clubName(v)); });
    } }
  const res: LinkCheck[] = [...out].map(([id, findings]) => ({ id, findings }));
  res.splice(3, 0, { id: "links_shifted", findings: [], shifts: shifts(r) });
  return res;
}

// ---------------------------------------------------------------- the fix
/** Sets the wrong links of these checks to "no record" (in memory: the caller saves). Links that a record needs stay. Returns how many changed. */
export function fixLinks(db: Database, ids: Iterable<string>): number {
  const want = new Set(ids), r = new Reader(db); let n = 0;
  const bufs = new Map<string, Buffer>();
  const buf = (file: string): Buffer => {
    if (file === "staff.dat") return db.sbuf;
    if (["club.dat", "nat_club.dat", "nation.dat"].includes(file)) { db.dirty.add(file); return r.buf(file); }
    let b = bufs.get(file); if (!b) { b = Buffer.from(r.buf(file)); bufs.set(file, b); db.extra.set(file, b); } return b;
  };
  for (const c of linkChecks(db)) {
    if (!want.has(c.id) || c.id === "links_two_clubs") continue;
    for (const f of c.findings) {
      if (!f.fixable) continue;
      const b = buf(f.file);
      if (c.id === "links_awards_third") {   // the second half of the points of the second place and the whole third place are the start of the next line
        b.writeInt32LE(b.readInt16LE(f.offset - 2), f.offset - 2); b.fill(0xff, f.offset + 2, f.offset + 14); b.writeInt32LE(0, f.offset + 14);
      } else b.writeInt32LE(-1, f.offset);
      n++;
    }
  }
  if (want.has("links_two_clubs")) {
    for (const f of linkChecks(db).find(c => c.id === "links_two_clubs")!.findings) { const cid = f.file === "club.dat" ? f.row : db.nDom + f.row; db.updateRoster(cid, db.members().get(cid) ?? []); n++; }
  }
  if (n) db.resetMembers();
  return n;
}

// ---------------------------------------------------------------- texts of the check
export type LinkLevel = "stop" | "warn" | "info";
const FROM_CODE = " Read from the code of the game (0x5315a0, in the Rust port of cm0102.exe), not tried in the game.";
export const LINK_TEXTS: Record<LinkCheckId, { title: string; level: LinkLevel; fix: string | null; info: string; sideEffects: string }> = {
  links_box: { title: "People linked to data that does not exist", level: "stop", fix: "Clear those links",
    info: "The number of the player data, staff data or preferences of a person is past the end of that table. The game shows an error box for each and goes on without the data. The other checks need these links, so they run after this is fixed." + FROM_CODE,
    sideEffects: "The person has no such data any more. \"People whose job needs data they do not have\" then gives new data." },
  links_kept: { title: "Links past the end of a table that the game follows", level: "warn", fix: "Clear those links",
    info: "The number of another record is higher than the records of its table, and the game does not compare it: the link points to memory after the table. What is shown or used there is chance, and the game can close. Links that a record cannot do without (the nation, club or name of a person) stay: choose the right one in the editor." + FROM_CODE,
    sideEffects: "The record has \"none\" there until you choose another one." },
  links_none: { title: "Links past the end of a table that the game ignores", level: "info", fix: "Clear those links",
    info: "The number of another record is higher than the records of its table. The game compares these and takes them as \"none\", for example the favourite and disliked staff of clubs in CM 70-71 (a number just past the last person meets one of the empty people that the game adds). What the maker meant is lost: another tool changed the numbers of the people without these links." + FROM_CODE,
    sideEffects: "None in the game: it does the same when it loads the database." },
  links_awards: { title: "Award winners past the end of the names or people", level: "info", fix: "Clear those links",
    info: "The history of an award names a first name, second name, person or award that does not exist. The game only loads and saves this history and no screen shows it, so nothing happens in the game. The Awards page of this tool and an export show the line without the name.",
    sideEffects: "The place of that year has no name (or person) any more. The name was already lost." },
  links_awards_third: { title: "Award lines with their third place written over", level: "info", fix: "Clear the third place",
    info: "A community tool wrote the lines of the award history too close together, so the third place of a line holds the start of the next line (its number, award and year). Tools show a random person there. The game shows this history on no screen. Found in the updates from April 2017 on.",
    sideEffects: "These lines have no third place any more. The original third place was already lost." },
  links_award_names: { title: "Awards whose name is not the name of the linked person", level: "info", fix: null,
    info: "Each place of the award history holds a name and the number of a person. In the original database the two always agree. Here they do not: the people or the names were numbered again by a tool that left the award history behind. The database cannot say which of the two is right. The game shows this history on no screen. Choose the winner again on the Awards page if it matters.",
    sideEffects: "" },
  links_kind: { title: "Club where a national team belongs, or the other way round", level: "info", fix: null,
    info: "A person's club is a national team, his national team is a club, or the history of a competition has a club among national teams (often host 0, the first club of the table, written by a tool that meant \"none\"). Choose the right one in the editor.",
    sideEffects: "" },
  links_two_clubs: { title: "People in the list of a club that is not theirs", level: "warn", fix: "Take them out of that list",
    info: "The person belongs to one club and stands in the list of another too, so two clubs count on him. What the game does with him was not tried. The fix keeps the club of the person.",
    sideEffects: "The other club has one person less. Check that the club of the person is the right one first." },
  links_shifted: { title: "Links that a deletion moved to the wrong record", level: "warn", fix: null,
    info: "CM Database Builder up to 2.9 did not move three kinds of links when it deleted a city, a stadium or a club: the city of the referees, the second stadium of the clubs and the third place in the history of the club competitions. Every such link to a later record then names the record after the right one. Each link looks fine by itself, so this check compares all of them with their nations: it speaks up when most fit again after going back. It does not see a deletion near the end of the table or in a database with few such links, and it cannot tell which single links are wrong. Restore the backup from before the deletion (Backups & Log), or compare with the original database (Compare Databases). Builder 3.0 moves these links.",
    sideEffects: "" },
  links_np: { title: "Preferred players of staff that do not exist", level: "info", fix: "Clear those links",
    info: "Left over in the original database too (329 on 3.9.68). The game takes them as \"none\"." + FROM_CODE,
    sideEffects: "None in the game: it does the same when it loads the database." },
};
const FIELD_NAMES: Record<LinkShift["field"], string> = { "official.city": "Cities of referees", "club.second_stadium": "Second stadiums of clubs", "comp_history.third": "Third places of club competitions" };
/** one line of text for a wrong link: where, which link, its number and what it shows */
export const findingText = (f: LinkFinding): string => `${f.record} (${f.file} ${f.row}), ${f.field.split(".")[1].replace(/_/g, " ")}: ` + (f.note ?? `${f.value}, the table has ${f.limit}`);
export const shiftText = (s: LinkShift): string => `${FIELD_NAMES[s.field]}: ${s.moved} of ${s.links} links seem moved by ${s.steps === 1 ? "one deletion" : `at least ${s.steps} deletions`}. In the right nation now: ${s.fitNow} of ${s.compared}. After going back: ${s.fitBack}.`;
