import * as fs from "fs";
import * as path from "path";
import { CMError, getK, setK, norm, replaceFile } from "./binary";
import { decodeText, encodeText } from "./text";
import * as S from "./schema";
import { progress, trace } from "./progress";

export interface Table { pos: number; name: string; tid: number; count: number; offset: number; version: number }
export type Member = [number, number]; // [staff id, job]

const HDR = 8, ENT = 67;

export class Database {
  dir: string;
  index: Buffer;
  tables: Table[] = [];
  byTid = new Map<number, Table>();
  problems: string[] = [];
  badFiles = new Set<string>();
  layout!: "v1" | "v2";
  L!: S.Layout;
  sbuf!: Buffer;
  tail!: Buffer;
  nStaff = 0; nNp = 0; nPl = 0; nPf = 0;
  nbuf: Buffer; cbuf: Buffer; ncbuf: Buffer;
  nDom: number; nNat: number;
  names: Record<S.NameKind, Buffer>;
  nameList: Record<S.NameKind, string[]>;
  nations: string[];
  nationId = new Map<string, number>();
  clubNames: string[];
  clubShort: string[];
  clubId = new Map<string, number>();
  comps: string[];
  compId = new Map<string, number>();
  dirty = new Set<string>();
  /** other whole files to write on save() (same backup / journal / atomic replace), e.g. staff_history.dat from the editor */
  extra = new Map<string, Buffer>();
  private _members: Map<number, Member[]> | null = null;

  constructor(dir: string) {
    this.dir = dir;
    const ip = path.join(dir, "index.dat");
    if (!fs.existsSync(ip)) throw new CMError(`index.dat not found in ${dir}`);
    trace(`open database ${dir}`);
    this.index = fs.readFileSync(ip);
    trace("read index.dat");
    if (this.index.length < HDR) throw new CMError("index.dat has an unexpected size");
    const nEnt = Math.floor((this.index.length - HDR) / ENT);
    // some releases (e.g. the 2008 updates) end index.dat with a few zero bytes: tolerated and kept as they are
    if (this.index.subarray(HDR + nEnt * ENT).some(b => b !== 0)) throw new CMError("index.dat has an unexpected size");
    for (let i = 0; i < nEnt; i++) {
      const e = HDR + i * ENT;
      const t: Table = {
        pos: i, name: decodeText(this.index, e, 51), tid: this.index.readInt32LE(e + 51),
        count: this.index.readInt32LE(e + 55), offset: this.index.readInt32LE(e + 59), version: this.index.readInt32LE(e + 63),
      };
      this.tables.push(t);
    }
    for (const t of this.tables) if (!this.byTid.has(t.tid)) this.byTid.set(t.tid, t);
    this.problems = this.validate();
    trace(`sizes checked${this.problems.length ? ": " + this.problems.join("; ") : ""}`);
    this.badFiles = new Set(this.problems.map(p => p.split(":")[0]));
    this.loadStaff();
    trace("read staff.dat");
    this.nbuf = this.need("nation.dat");
    this.cbuf = this.need("club.dat");
    this.ncbuf = this.need("nat_club.dat");
    // the clubs are the rows index.dat counts: a few databases (October 2003, 2004T, Summer 2004, September 2005) have 1-3 extra rows
    // after them, which are not clubs (the first national team is the row after the last counted club)
    const clubTable = this.tables.find(t => t.name === "club.dat");
    const clubRows = this.cbuf.length / S.CLUB_SIZE;
    this.nDom = clubTable && clubTable.count > 0 && clubTable.count <= clubRows ? clubTable.count : clubRows;
    this.nNat = this.ncbuf.length / S.CLUB_SIZE;
    this.names = { first: this.need("first_names.dat"), second: this.need("second_names.dat"), common: this.need("common_names.dat") };
    this.nameList = { first: this.readNames("first"), second: this.readNames("second"), common: this.readNames("common") };
    this.nations = [];
    for (let i = 0; i < this.nbuf.length / S.NATION_SIZE; i++) this.nations.push(decodeText(this.nbuf, i * S.NATION_SIZE + S.N_NAME, 51));
    this.nations.forEach((n, i) => { if (!this.nationId.has(norm(n))) this.nationId.set(norm(n), i); });
    this.clubNames = []; this.clubShort = [];
    for (let i = 0; i < this.nDom; i++) {
      this.clubNames.push(decodeText(this.cbuf, i * S.CLUB_SIZE + S.C_NAME, 51));
      this.clubShort.push(decodeText(this.cbuf, i * S.CLUB_SIZE + S.C_SHORT, 26));
    }
    this.clubNames.forEach((n, i) => { if (!this.clubId.has(norm(n))) this.clubId.set(norm(n), i); });
    this.clubShort.forEach((n, i) => { if (!this.clubId.has(norm(n))) this.clubId.set(norm(n), i); });
    const cc = this.readFile("club_comp.dat");
    this.comps = [];
    for (let i = 0; i < Math.floor(cc.length / S.COMP_SIZE); i++) this.comps.push(decodeText(cc, i * S.COMP_SIZE + 4, 51));
    this.comps.forEach((n, i) => { if (!this.compId.has(norm(n))) this.compId.set(norm(n), i); });
    trace("database open");
  }

  // -- files ------------------------------------------------------------------
  p(n: string): string { return path.join(this.dir, n); }
  readFile(n: string): Buffer {
    const p = this.p(n);
    if (!fs.existsSync(p)) throw new CMError(`missing file ${n}`);
    const t0 = Date.now(), b = fs.readFileSync(p);
    trace(`read ${n} (${b.length} bytes) in ${Date.now() - t0} ms`);
    return b;
  }
  private need(n: string): Buffer {
    if (this.badFiles.has(n)) throw new CMError(`${n} is damaged: ${this.problems.filter(x => x.startsWith(n)).join("; ")}`);
    return Buffer.from(this.readFile(n));
  }
  private validate(): string[] {
    const out: string[] = [];
    const by = new Map<string, Table[]>();
    for (const t of this.tables) { if (!by.has(t.name)) by.set(t.name, []); by.get(t.name)!.push(t); }
    for (const [name, ts] of by) {
      const p = this.p(name);
      if (!fs.existsSync(p)) { out.push(`${name}: file missing`); continue; }
      if (!S.USED_FILES.has(name)) continue;
      const size = fs.statSync(p).size;
      const rs = S.KNOWN_SIZES[name];
      if (rs && ts[0].count * rs !== size && !(size > ts[0].count * rs && (size - ts[0].count * rs) % rs === 0)) // extra whole records at the end (seen in several community databases) are tolerated
        out.push(`${name}: index.dat says ${ts[0].count} x ${rs} = ${ts[0].count * rs} bytes, file is ${size} bytes (damaged / truncated)`);
    }
    return out;
  }

  // -- staff.dat ----------------------------------------------------------------
  private loadStaff(): void {
    if (!this.tables.some(t => t.name === "staff.dat")) throw new CMError("index.dat has no staff.dat");
    const sp = this.p("staff.dat");
    if (!fs.existsSync(sp)) throw new CMError("staff.dat missing");
    const size = fs.statSync(sp).size;
    const base = this.byTid.get(S.T_STAFF), np = this.byTid.get(S.T_NONPLAYER), pl = this.byTid.get(S.T_PLAYER), pf = this.byTid.get(S.T_PREFS);
    if (!base || !np || !pl) throw new CMError("index.dat: staff tables not found");
    const n = base.count;
    let lay: "v1" | "v2", ok: boolean, end: number;
    if (pf && base.offset === 0) {
      lay = "v2";
      ok = np.offset === n * 110 && pl.offset === np.offset + np.count * S.NP_SIZE &&
        pf.offset === pl.offset + pl.count * S.PL_SIZE && pf.count >= 0 && size >= pf.offset + pf.count * S.PREF_SIZE; // the preferences table can have more or fewer rows than staff (CM 70-71 v3: 10653 for 10555 people); each person links to his row
      end = pf.offset + pf.count * S.PREF_SIZE;
    } else {
      lay = "v1";
      ok = np.offset === n * 157 && pl.offset === np.offset + np.count * S.NP_SIZE && size === pl.offset + pl.count * S.PL_SIZE;
      end = size;
    }
    if (!ok) {
      const msg = `staff.dat: size/layout does not match index.dat (file is ${size} bytes)`;
      this.problems.push(msg); this.badFiles.add("staff.dat");
      throw new CMError("staff.dat is damaged: " + msg);
    }
    this.layout = lay; this.L = S.LAYOUTS[lay];
    const all = fs.readFileSync(sp);
    this.sbuf = Buffer.from(all.subarray(0, end));
    this.tail = Buffer.from(all.subarray(end));
    this.nStaff = n; this.nNp = np.count; this.nPl = pl.count; this.nPf = pf ? pf.count : 0;
  }

  get npOff(): number { return this.nStaff * this.L.size; }
  get plOff(): number { return this.npOff + this.nNp * S.NP_SIZE; }
  get pfOff(): number { return this.plOff + this.nPl * S.PL_SIZE; }

  so(sid: number): number {
    if (!(sid >= 0 && sid < this.nStaff) || !Number.isInteger(sid)) throw new CMError(`staff id ${sid} does not exist`);
    return sid * this.L.size;
  }
  /** offset of the 12 preference numbers of a person (favourite clubs 3, disliked clubs 3, favourite people 3, disliked people 3), or -1. The original
   *  database (157-byte people) keeps them inside the person's record; the databases of the Updater have a table of their own. */
  prefsOff(sid: number): number {
    const o = this.so(sid); if (this.L.pf_ptr === null) return o + S.V1_PREF_CLUBS;
    const p = this.sbuf.readInt32LE(o + this.L.pf_ptr); return p >= 0 && p < this.nPf ? this.pfOff + p * S.PREF_SIZE + S.PREF_CLUBS : -1;
  }
  /** offset of the player record of a staff member, or -1 */
  po(sid: number): number {
    const ptr = this.sbuf.readInt32LE(this.so(sid) + this.L.pl_ptr);
    if (ptr < 0) return -1;
    if (ptr >= this.nPl) throw new CMError(`staff ${sid} has an invalid player pointer`);
    return this.plOff + ptr * S.PL_SIZE;
  }
  /** offset of the non-player record of a staff member, or -1 */
  nOff(sid: number): number {
    const ptr = this.sbuf.readInt32LE(this.so(sid) + this.L.np_ptr);
    if (ptr < 0) return -1;
    if (ptr >= this.nNp) throw new CMError(`staff ${sid} has an invalid non-player pointer`);
    return this.npOff + ptr * S.NP_SIZE;
  }
  hasNp(sid: number): boolean { return this.sbuf.readInt32LE(this.so(sid) + this.L.np_ptr) >= 0; }

  // -- names / clubs / nations ------------------------------------------------------
  private readNames(k: S.NameKind): string[] {
    const b = this.names[k], out: string[] = [];
    for (let i = 0; i < b.length / S.NAME_SIZE; i++) out.push(decodeText(b, i * S.NAME_SIZE, 51));
    return out;
  }
  nameText(k: S.NameKind, idx: number): string {
    if (idx < 0) return "";
    const l = this.nameList[k];
    return idx < l.length ? l[idx] : "?";
  }
  clubName(cid: number): string {
    if (cid >= 0 && cid < this.nDom) return this.clubNames[cid];
    if (cid >= this.nDom && cid < this.nDom + this.nNat) return decodeText(this.ncbuf, (cid - this.nDom) * S.CLUB_SIZE + S.C_NAME, 51);
    return "";
  }
  nationName(i: number): string { return i >= 0 && i < this.nations.length ? this.nations[i] : ""; }
  compName(i: number): string { return i >= 0 && i < this.comps.length ? this.comps[i] : ""; }
  clubBuf(cid: number): [Buffer, number] | null {
    if (cid >= 0 && cid < this.nDom) return [this.cbuf, cid * S.CLUB_SIZE];
    if (cid >= this.nDom && cid < this.nDom + this.nNat) return [this.ncbuf, (cid - this.nDom) * S.CLUB_SIZE];
    return null;
  }
  fullName(sid: number): string {
    const o = this.so(sid), b = this.sbuf;
    const common = this.nameText("common", b.readInt32LE(o + S.S_COMMON));
    return common || `${this.nameText("first", b.readInt32LE(o + S.S_FIRST))} ${this.nameText("second", b.readInt32LE(o + S.S_SECOND))}`.trim();
  }

  // -- rosters (same rules as the Transfer Tool) ------------------------------------
  members(): Map<number, Member[]> {
    if (!this._members) {
      const m = new Map<number, Member[]>();
      for (let sid = 0; sid < this.nStaff; sid++) {
        const o = sid * this.L.size;
        for (const [ptr, job] of [[S.S_CLUB, S.S_JOB_CLUB], [S.S_NATION_CONTRACTED, S.S_JOB_NATION]]) {
          const c = this.sbuf.readInt32LE(o + ptr);
          if (c >= 0) { if (!m.has(c)) m.set(c, []); m.get(c)!.push([sid, this.sbuf.readInt8(o + job)]); }
        }
      }
      this._members = m;
    }
    return this._members;
  }
  resetMembers(): void { this._members = null; }

  /** returns the 71 roster slots and the staff ids that did not fit */
  static buildRoster(members: Member[]): { slots: number[]; failed: number[] } {
    const s: number[] = new Array(S.ROSTER_N).fill(-1);
    const failed: number[] = [];
    const firstFree = (a: number, n: number): number | null => { for (let i = a; i < a + n; i++) if (s[i] < 0) return i; return null; };
    const put = (sid: number, idx: number | null): boolean => { if (idx === null) return false; s[idx] = sid; return true; };
    // reserve team managers (7) are placed last: in the SI databases a 7 holds the assistant place when no assistant (6 or 13) has it,
    // and has no place of his own otherwise
    const ordered = [...members].sort((a, b) => (a[1] === 7 ? 1 : 0) - (b[1] === 7 ? 1 : 0));
    for (const [sid, job] of ordered) {
      let ok = false;
      if (job === 16 || job === 17) ok = true; // retired player / media pundit: no place in the club's roster
      else if (job === 1) ok = put(sid, s[S.R_CHAIR] < 0 ? S.R_CHAIR : null);
      else if (job === 2 || job === 3 || job === 4) ok = put(sid, firstFree(S.R_DIR, 3));
      else if (job === 5) ok = put(sid, s[S.R_MAN] < 0 ? S.R_MAN : null);
      else if (job === 7) ok = s[S.R_ASS] < 0 ? put(sid, S.R_ASS) : true; // assistant place when free, else no place of his own
      else if (job === 6) ok = put(sid, s[S.R_ASS] < 0 ? S.R_ASS : null);
      else if (job === 8) ok = put(sid, firstFree(S.R_COACH, 5));
      else if (job === 9) ok = put(sid, firstFree(S.R_SCOUT, 7));
      else if (job === 10) ok = put(sid, firstFree(S.R_PHYSIO, 3));
      else if (job === 11) ok = put(sid, firstFree(S.R_SQUAD, S.SQUAD_SIZE));
      else if (job === 12 || job === 14 || job === 13) {
        const slot = job === 13 ? S.R_ASS : S.R_MAN;
        if (s[slot] < 0) { s[slot] = sid; ok = put(sid, firstFree(S.R_SQUAD, S.SQUAD_SIZE)); }
      } else if (job === 15) {
        const a = put(sid, firstFree(S.R_COACH, 5));
        ok = put(sid, firstFree(S.R_SQUAD, S.SQUAD_SIZE)) && a;
      }
      if (!ok) failed.push(sid);
    }
    return { slots: s, failed };
  }

  rosterSlots(cid: number): number[] {
    const cb = this.clubBuf(cid);
    if (!cb) return new Array(S.ROSTER_N).fill(-1);
    const [buf, o] = cb;
    return Array.from({ length: S.ROSTER_N }, (_, i) => buf.readInt32LE(o + S.ROSTER0 + 4 * i));
  }

  /** Minimal roster edit: drop people who left (squad list closed up, order kept), place newcomers in the first free slot. */
  updateRoster(cid: number, members: Member[]): void {
    const cur = this.rosterSlots(cid);
    const want = new Map(members);
    const s = cur.map(x => (want.has(x) ? x : -1));
    // someone who stays but changed job (player -> coach, coach -> player/coach...) leaves the places of his old job
    // and is placed again as a newcomer
    const held = Database.sectionsHeld(s);
    for (const [sid, job] of members) if (held.has(sid) && !Database.sectionsFit(job, held.get(sid)!)) for (let i = 0; i < s.length; i++) if (s[i] === sid) s[i] = -1;
    const sq = s.slice(S.R_SQUAD, S.R_SQUAD + S.SQUAD_SIZE).filter(x => x >= 0);
    while (sq.length < S.SQUAD_SIZE) sq.push(-1);
    for (let i = 0; i < S.SQUAD_SIZE; i++) s[S.R_SQUAD + i] = sq[i];
    const have = new Set(s.filter(x => x >= 0));
    const nw = members.filter(([sid]) => !have.has(sid));
    if (nw.length) {
      const newIds = new Set(nw.map(([sid]) => sid));
      const kept: Member[] = s.filter(x => x >= 0).map(sid => [sid, want.get(sid)!] as Member);
      const full = Database.buildRoster([...kept, ...nw]).slots;
      for (let i = 0; i < S.ROSTER_N; i++) if (s[i] < 0 && full[i] >= 0 && newIds.has(full[i])) s[i] = full[i];
    }
    // the minimal edit must end up with exactly the people a fresh layout would hold; otherwise (e.g. an assistant arriving where a reserve manager already
    // sits in the assistant place) use the fresh layout
    const fresh = Database.buildRoster(members).slots;
    const a = new Set(s.filter(x => x >= 0)), b = new Set(fresh.filter(x => x >= 0));
    if (a.size !== b.size || [...a].some(x => !b.has(x))) { this.writeRoster(cid, fresh); return; }
    const hs = Database.sectionsHeld(s);
    if (members.some(([sid, job]) => hs.has(sid) && !Database.sectionsFit(job, hs.get(sid)!))) { this.writeRoster(cid, fresh); return; }
    this.writeRoster(cid, s);
  }
  /** the roster section of a slot */
  static section(i: number): string {
    return i === S.R_CHAIR ? "chair" : i < S.R_MAN ? "dir" : i === S.R_MAN ? "man" : i === S.R_ASS ? "ass" : i < S.R_COACH ? "squad" : i < S.R_SCOUT ? "coach" : i < S.R_PHYSIO ? "scout" : "physio";
  }
  static sectionsHeld(slots: number[]): Map<number, Set<string>> {
    const m = new Map<number, Set<string>>();
    slots.forEach((sid, i) => { if (sid >= 0) { if (!m.has(sid)) m.set(sid, new Set()); m.get(sid)!.add(Database.section(i)); } });
    return m;
  }
  /** do the sections a person holds match what his job takes? */
  static sectionsFit(job: number, held: Set<string>): boolean {
    const need: Record<number, string[]> = { 1: ["chair"], 2: ["dir"], 3: ["dir"], 4: ["dir"], 5: ["man"], 6: ["ass"], 8: ["coach"], 9: ["scout"], 10: ["physio"], 11: ["squad"],
      12: ["man", "squad"], 13: ["ass", "squad"], 14: ["man", "squad"], 15: ["coach", "squad"], 16: [], 17: [] };
    if (job === 7) return held.size === 0 || (held.size === 1 && held.has("ass"));
    const n = need[job]; if (!n) return true;
    return n.length === held.size && n.every(x => held.has(x));
  }

  writeRoster(cid: number, slots: number[]): void {
    const cb = this.clubBuf(cid);
    if (!cb) return;
    const [buf, o] = cb;
    slots.forEach((v, i) => buf.writeInt32LE(v, o + S.ROSTER0 + 4 * i));
    this.dirty.add(cid < this.nDom ? "club.dat" : "nat_club.dat");
  }

  // -- derived data check -----------------------------------------------------------
  // The last byte of a name row (+59) is NOT a use count: it is the weight the game uses when it makes up the name of a new
  // (regen) player. cm0102.exe 0x539b90 / 0x539c60 draw 3 or 20 random rows of the nation and keep the one with the highest
  // weight. The SI databases hold weights (e.g. "Adrian" 1 although more than 127 people use it), so the tool never
  // recounts or changes them.
  private derivedCounts() {
    const ns = new Array(this.nations.length).fill(0), nc = new Array(this.nations.length).fill(0);
    for (let sid = 0; sid < this.nStaff; sid++) {
      const n = this.sbuf.readInt32LE(sid * this.L.size + S.S_NATION1);
      if (n >= 0 && n < ns.length) ns[n]++;
    }
    for (let cid = 0; cid < this.nDom; cid++) {
      const n = this.cbuf.readInt32LE(cid * S.CLUB_SIZE + S.C_NATION);
      if (n >= 0 && n < nc.length) nc[n]++;
    }
    return { ns, nc };
  }

  /** the club's stored list differs from what its people take: someone missing or extra, or someone in the places of another job */
  rosterDiffers(cid: number, members: Member[]): boolean {
    const want = Database.buildRoster(members).slots, have = this.rosterSlots(cid);
    const a = new Set(have.filter(x => x >= 0)), b = new Set(want.filter(x => x >= 0));
    if (a.size !== b.size || [...a].some(x => !b.has(x))) return true;
    const hs = Database.sectionsHeld(have);
    return members.some(([sid, job]) => hs.has(sid) && !Database.sectionsFit(job, hs.get(sid)!));
  }
  derivedProblems(): { rosters: number; names: number; nations: number } {
    const out = { rosters: 0, names: 0, nations: 0 };
    const mem = this.members();
    for (let cid = 0; cid < this.nDom + this.nNat; cid++) {
      if (this.rosterDiffers(cid, mem.get(cid) ?? [])) out.rosters++;
    }
    const { ns, nc } = this.derivedCounts();
    for (let i = 0; i < this.nations.length; i++)
      if (this.nbuf.readInt32LE(i * S.NATION_SIZE + S.N_STAFF) !== ns[i] || this.nbuf.readInt16LE(i * S.NATION_SIZE + S.N_CLUBS) !== nc[i]) out.nations++;
    return out;
  }

  /** Recomputes the club rosters (minimal edit) and the nation counters from the people (name weights are left alone). Call save() afterwards. */
  repairDerived(): { rosters: number; names: number; nations: number } {
    const fixed = { rosters: 0, names: 0, nations: 0 };
    const mem = this.members();
    for (let cid = 0; cid < this.nDom + this.nNat; cid++) {
      const members = mem.get(cid) ?? [];
      if (this.rosterDiffers(cid, members)) { this.updateRoster(cid, members); fixed.rosters++; }
    }
    const { ns, nc } = this.derivedCounts();
    for (let i = 0; i < this.nations.length; i++) {
      const o = i * S.NATION_SIZE;
      if (this.nbuf.readInt32LE(o + S.N_STAFF) !== ns[i] || this.nbuf.readInt16LE(o + S.N_CLUBS) !== nc[i]) {
        this.nbuf.writeInt32LE(ns[i], o + S.N_STAFF); this.nbuf.writeInt16LE(nc[i], o + S.N_CLUBS);
        this.dirty.add("nation.dat"); fixed.nations++;
      }
    }
    return fixed;
  }

  // -- name tables ---------------------------------------------------------------------
  private nameMap: Partial<Record<S.NameKind, Map<string, number>>> = {};
  private nameBack: Partial<Record<S.NameKind, Buffer>> = {};
  nameIndex(kind: S.NameKind, text: string, nation: number): number | null {
    let m = this.nameMap[kind];
    if (!m) {   // lookup table text+nation -> first index (built once; a linear scan per new person made big imports quadratic)
      m = new Map<string, number>(); const b = this.names[kind], l = this.nameList[kind];
      for (let i = 0; i < b.length / S.NAME_SIZE; i++) { const k = b.readInt32LE(i * S.NAME_SIZE + 55) + "|" + l[i]; if (!m.has(k)) m.set(k, i); }
      this.nameMap[kind] = m;
    }
    const r = m.get(nation + "|" + text);
    return r === undefined ? null : r;
  }
  /** appends one name record; the table grows in large steps (Buffer.concat for every new name copied the whole table each time) */
  private appendName(kind: S.NameKind, rec: Buffer): void {
    const cur = this.names[kind], need = cur.length + rec.length;
    let back = this.nameBack[kind];
    if (!back || back.length < need || back.buffer !== cur.buffer || cur.byteOffset !== back.byteOffset) {
      back = Buffer.alloc(Math.max(need * 2, 1 << 20)); cur.copy(back, 0); this.nameBack[kind] = back;
    }
    rec.copy(back, cur.length);
    this.names[kind] = back.subarray(0, need);
  }
  // The game (0x539750) keeps ONE run of rows for each nation, the last one, and gives the names of that run to the nation's new players;
  // with 10 or fewer first names or 100 or fewer second names there it takes names of other nations. So a new row at the end of the table
  // must not carry a nation that has its names elsewhere: it gets nation -1, which the game skips (the SI database has such rows too).
  // Fault found by maxevans60 (CM 01/02 Bosman Edition, F248).
  private nameNations: Partial<Record<S.NameKind, Set<number>>> = {};
  private rowNation(kind: S.NameKind, i: number): number {
    const n = this.names[kind].readInt32LE(i * S.NAME_SIZE + 55);
    return n >= 0 && n < this.nations.length ? n : -1;
  }
  /** the runs of rows of each nation, in table order, as the game counts them (rows without a nation do not end a run) */
  nameRuns(kind: S.NameKind): Map<number, number[][]> {
    const out = new Map<number, number[][]>(), rows = this.names[kind].length / S.NAME_SIZE;
    let cur = -1, run: number[] = [];
    for (let i = 0; i < rows; i++) {
      const n = this.rowNation(kind, i); if (n < 0) continue;
      if (n !== cur) { run = []; cur = n; const l = out.get(n); if (l) l.push(run); else out.set(n, [run]); }
      run.push(i);
    }
    return out;
  }
  /** nations whose names are in several places of the table, so that the game uses only a small part of them */
  splitNames(kind: S.NameKind): { nation: number; runs: number[][]; longest: number; total: number; used: number }[] {
    const out = [];
    for (const [nation, runs] of this.nameRuns(kind)) {
      if (runs.length < 2) continue;
      const longest = Math.max(...runs.map(r => r.length)), total = runs.reduce((a, r) => a + r.length, 0), used = runs[runs.length - 1].length;
      if (used < longest || used * 2 < total) out.push({ nation, runs, longest, total, used });
    }
    return out;
  }
  private writeNameNation(kind: S.NameKind, i: number, nation: number): void {
    this.names[kind].writeInt32LE(nation, i * S.NAME_SIZE + 55);
    this.dirty.add(S.NAME_FILE[kind]); delete this.nameMap[kind]; delete this.nameNations[kind];
  }
  /** Puts the names of such nations right: the longest run keeps the nation and the other rows lose it. When no run has half of the names
   *  they are copied into one new run. No row moves, so everybody keeps his name. Returns the number of nations (per table). */
  repairNames(): number {
    let fixed = 0;
    for (const kind of ["first", "second", "common"] as S.NameKind[]) for (const { nation, runs, longest, total } of this.splitNames(kind)) {
      const keep = longest * 2 >= total ? runs.filter(r => r.length === longest).pop()! : null;
      for (const r of runs) if (r !== keep) for (const i of r) this.writeNameNation(kind, i, -1);
      if (!keep) this.copyNames(kind, nation, runs.flat());
      fixed++;
    }
    return fixed;
  }
  private addName(kind: S.NameKind, text: string, nation: number, weight: number): number {
    const idx = this.names[kind].length / S.NAME_SIZE, rec = Buffer.alloc(S.NAME_SIZE);
    encodeText(text, 51).copy(rec, 0);
    rec.writeInt32LE(idx, 51); rec.writeInt32LE(nation, 55); rec.writeInt8(weight, 59);
    this.appendName(kind, rec);
    this.nameList[kind].push(text);
    const key = nation + "|" + text, m = this.nameMap[kind]; if (m && !m.has(key)) m.set(key, idx);
    if (nation >= 0) this.nameNations[kind]?.add(nation);
    this.dirty.add(S.NAME_FILE[kind]);
    return idx;
  }
  /** copies rows to the end of the table as names of one nation, each text once */
  private copyNames(kind: S.NameKind, nation: number, rows: number[]): void {
    const seen = new Set<string>();
    for (const i of rows) {
      const t = this.nameList[kind][i]; if (!t || seen.has(t)) continue;
      seen.add(t); this.addName(kind, t, nation, this.names[kind].readInt8(i * S.NAME_SIZE + 59));
    }
  }
  /** Gives a nation without names of its own the first and second names of another one, with their weights, in one run (East Germany gets those of Germany),
   *  so that the game can name its new players. People keep their name rows. Returns the number of new rows. */
  copyNationNames(from: number, to: number): number {
    let n = 0;
    for (const kind of ["first", "second"] as S.NameKind[]) {
      const runs = this.nameRuns(kind), src = runs.get(from)?.slice(-1)[0]; if (!src || (runs.get(to)?.slice(-1)[0]?.length ?? 0) > src.length / 2) continue;
      for (const r of runs.get(to) ?? []) for (const i of r) this.writeNameNation(kind, i, -1);
      const rows = this.names[kind].length; this.copyNames(kind, to, src); n += (this.names[kind].length - rows) / S.NAME_SIZE;
    }
    return n;
  }
  /** Before many people are added: a nation that has no names yet, or fewer than it gets now (a new nation), gets them in one run. */
  reserveNames(want: { kind: S.NameKind; text: string; nation: number }[]): void {
    for (const kind of ["first", "second", "common"] as S.NameKind[]) {
      const by = new Map<number, Set<string>>();
      for (const w of want) if (w.kind === kind && w.text && w.nation >= 0 && w.nation < this.nations.length && this.nameIndex(kind, w.text, w.nation) === null) {
        const l = by.get(w.nation); if (l) l.add(w.text); else by.set(w.nation, new Set([w.text]));
      }
      if (!by.size) continue;
      const runs = this.nameRuns(kind);
      for (const [nation, texts] of by) {
        const old = (runs.get(nation) ?? []).flat(); if (old.length >= texts.size) continue;
        for (const i of old) this.writeNameNation(kind, i, -1);
        this.copyNames(kind, nation, old);
        for (const t of texts) this.addName(kind, t, nation, 1);
      }
    }
  }
  /** Gives a name row another nation when that leaves the names of every nation together, else no nation (-1). Returns what was written. */
  setNameNation(kind: S.NameKind, i: number, nation: number): number {
    if (this.rowNation(kind, i) === nation) return nation;
    const parts = () => { let n = 0; for (const r of this.nameRuns(kind).values()) n += r.length - 1; return n; };
    this.writeNameNation(kind, i, -1);
    if (nation < 0) return -1;
    const before = parts(); this.writeNameNation(kind, i, nation);
    if (parts() <= before) return nation;
    this.writeNameNation(kind, i, -1); return -1;
  }
  getName(kind: S.NameKind, text: string, nation: number): number {
    if (!text) return -1;
    const idx = this.nameIndex(kind, text, nation) ?? this.nameIndex(kind, text, -1);
    if (idx !== null) return idx;
    let own = this.nameNations[kind];
    const rows = this.names[kind].length / S.NAME_SIZE;
    if (!own) { own = new Set(); for (let i = 0; i < rows; i++) { const n = this.rowNation(kind, i); if (n >= 0) own.add(n); } this.nameNations[kind] = own; }
    const valid = nation >= 0 && nation < this.nations.length;
    const here = valid && (!own.has(nation) || this.rowNation(kind, rows - 1) === nation);   // its first name, or the table ends with its names
    return this.addName(kind, text, here ? nation : -1, 1);   // weight 1, the lowest weight of the SI databases
  }
  /** one person fewer uses this name: nothing to change, the name row keeps its weight (see derivedCounts) */
  dropName(_kind: S.NameKind, _idx: number): void { /* the weight is not a use count */ }
  bumpNation(nid: number, delta: number): void {
    if (nid >= 0 && nid < this.nations.length) {
      const o = nid * S.NATION_SIZE + S.N_STAFF;
      this.nbuf.writeInt32LE(Math.max(0, this.nbuf.readInt32LE(o) + delta), o);
      this.dirty.add("nation.dat");
    }
  }

  // -- saving ----------------------------------------------------------------------------
  setIndex(tid: number, count?: number, offset?: number): void {
    const t = this.byTid.get(tid);
    if (!t) throw new CMError(`index.dat has no table ${tid}`);
    if (count !== undefined) t.count = count;
    if (offset !== undefined) t.offset = offset;
    const e = HDR + t.pos * ENT + 55;
    this.index.writeInt32LE(t.count, e); this.index.writeInt32LE(t.offset, e + 4); this.index.writeInt32LE(t.version, e + 8);
  }
  syncIndex(): void {
    this.setIndex(S.T_STAFF, this.nStaff, 0);
    this.setIndex(S.T_NONPLAYER, this.nNp, this.npOff);
    this.setIndex(S.T_PLAYER, this.nPl, this.plOff);
    if (this.layout === "v2") this.setIndex(S.T_PREFS, this.nPf, this.pfOff);
    // name tables: the game reads only as many names as index.dat says, so a new name beyond that count is never shown
    for (const k of ["first", "second", "common"] as S.NameKind[])
      if (this.byTid.has(S.T_NAME[k])) this.setIndex(S.T_NAME[k], this.names[k].length / S.NAME_SIZE);
  }

  /** Writes only changed files (atomically). Returns the backup folder or null when nothing changed. */
  /** Builder: checked before every write (throws when the change would make the game stop at its start); `after` runs when the write is done */
  static guard: ((db: Database) => void) | null = null;
  static after: ((db: Database) => void) | null = null;
  save(backup = true, keepJournal = false): string | null {
    this.syncIndex();
    if (Database.guard) Database.guard(this);
    const files = new Map<string, Buffer>([["staff.dat", Buffer.concat([this.sbuf, this.tail])], ["index.dat", this.index]]);
    for (const [fn, buf] of [["club.dat", this.cbuf], ["nat_club.dat", this.ncbuf], ["nation.dat", this.nbuf],
      ["first_names.dat", this.names.first], ["second_names.dat", this.names.second], ["common_names.dat", this.names.common]] as [string, Buffer][])
      if (this.dirty.has(fn)) files.set(fn, buf);
    for (const [fn, buf] of this.extra) files.set(fn, buf);
    const changed = new Map<string, Buffer>();
    let t0 = Date.now();
    for (const [name, data] of files) {
      const p = this.p(name);
      const old = fs.existsSync(p) ? fs.readFileSync(p) : null;
      if (!old || !old.equals(data)) changed.set(name, data);
    }
    trace(`save: compared ${files.size} files with the disk in ${Date.now() - t0} ms, ${changed.size} changed`);
    if (!changed.size) return null;
    const d = new Date(), z = (n: number) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;   // never ends with a dot (Windows cannot open such a path)
    let bdir = path.join(this.dir, "cm0102db_backup", stamp);
    for (let i = 1; fs.existsSync(bdir); i++) bdir = path.join(this.dir, "cm0102db_backup", `${stamp}_${i}`);   // never reuse (and overwrite) the backup of an earlier write in the same second
    if (backup) {
      fs.mkdirSync(bdir, { recursive: true });
      for (const name of changed.keys()) if (fs.existsSync(this.p(name))) { t0 = Date.now(); fs.copyFileSync(this.p(name), path.join(bdir, name)); trace(`save: backup of ${name} in ${Date.now() - t0} ms`); }
      // journal: present while the files are being replaced; an interrupted write leaves it behind
      fs.writeFileSync(path.join(this.dir, JOURNAL), JSON.stringify({ backup: path.basename(bdir), started: new Date().toISOString(), files: [...changed.keys()] }));
    }
    let wi = 0;
    for (const [name, data] of changed) {
      progress("save", wi++, changed.size, true);
      const tmp = this.p(name + ".cm0102db.tmp");
      t0 = Date.now();
      const fd = fs.openSync(tmp, "w");
      fs.writeSync(fd, data); const tw = Date.now(); fs.fsyncSync(fd); fs.closeSync(fd); const ts = Date.now();
      replaceFile(tmp, this.p(name));
      trace(`save: ${name} (${data.length} bytes) write ${tw - t0} ms, flush ${ts - tw} ms, replace ${Date.now() - ts} ms`);
    }
    progress("save", changed.size, changed.size, true);
    if (backup && !keepJournal) clearJournal(this.dir);
    trace("save: done");
    if (Database.after) Database.after(this);
    return backup ? bdir : "";
  }
}

/** marker file that exists while a write is in progress (or was interrupted) */
export const JOURNAL = "cm0102db_writing.json";
export function readJournal(dir: string): { backup: string; started: string; files: string[] } | null {
  try { return JSON.parse(fs.readFileSync(path.join(dir, JOURNAL), "utf8")); } catch { return null; }
}
export function clearJournal(dir: string): void { try { fs.unlinkSync(path.join(dir, JOURNAL)); } catch { /* not there */ } }
