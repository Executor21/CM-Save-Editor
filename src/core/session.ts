/*
 * An editing session over one saved game: what the window sees (search, a person, a club), the edits it asks for
 * (checked, applied in memory, kept with their old values for undo), the list of pending changes, and saving.
 * No Electron and no file system here, so the tests drive it directly.
 */
import {
  SaveGame, Table, Field, RecordLayout, Schema, CmDate, CMError, staffName, ratingContext, playerRating, rawForRating, ratingRange,
  isRelativeField, isScaled, ageOn, cmDateToYmd, ymdToCmDate, shortPosition, positionRatingsOf, POSITION_FIELDS,
  canEncodeText, compareCmDates, ratingFromRaw, sectionTable,
} from "../cm0102-core/index";
import { writePls, readPls, PlsPerson } from "./pls";
import { injuryName } from "./injuryNames";
import { Discipline, Suspension } from "./discipline";
import { saveLinks, saveShifts, SaveLink } from "./savelinks";
import { extend, awolTable, fitnessTable, injuryTable, INJURY_FREE, NP_ATTRIBUTES, NP_RELATIVE, REF_ATTRIBUTES } from "./layouts";
export { NP_ATTRIBUTES, NP_RELATIVE, REF_ATTRIBUTES };

export const APP_NAME = "CM Save Editor";

/**
 * European registration = staff +0x6d (schema staff.b6d), found in cm0102.exe 3.9.68: EUROPE_RULES::get_ineligibility_code 0x5832e0
 * returns 0 (can play) only when it is 2 ("registered"), else 8; SQUAD_MANAGER::select_euro_registered_players 0x85aae0 sets 2 for
 * the club's picked players (1 for a human club's pending pick, 4 for a pending one that becomes 2), skips a player whose marks
 * have bit 3 or 4 (0x18: cup-tied / loan marks), and SQUAD_MANAGER::process_euro_registration 0x85a9b0 clears it to 0 for
 * everybody at the first stage of a season. 0 in every test save (taken before the August registration).
 */
export const EURO_REGISTERED = 2;
export const EURO_TIED = 0x18;
/** awol.dat flag byte, bit 1: the player has missed training (AWOL::has_missed_training 0x418ff0, clear_missed_training 0x4197c0) */
export const AWOL_MISSED_TRAINING = 2;

export type TableKey = "staff" | "player" | "non_player" | "club" | "finance" | "contract" | "prefs" | "nation" | "official"
  | "stadium" | "club_comp" | "fitness" | "staff_comp" | "city" | "injury" | "awol" | "comp_history" | "discipline";
/** `clear`: the link check empties a link (value -1), also in a field that has no box in the window */
export interface Edit { t: TableKey; row: number; field: string; index?: number; value: any; clear?: boolean }
interface Applied { t: TableKey; row: number; field: string; index?: number; before: any; after: any }
interface Batch { label: string; edits: Applied[] }

/** The fields the editor may change, with their allowed range (null: the type's own range, checked by the core) */
type Rule = [number, number] | "date" | "text" | "nation" | "nation?" | "club?" | "staff?" | "colour?" | "float" | null;
const EDITABLE: Record<TableKey, Record<string, Rule>> = {
  staff: {
    born: "date", contract_end: "date", nation: "nation", nation2: "nation?", value: [0, 2_000_000_000],
    adaptability: [1, 20], ambition: [1, 20], determination: [1, 20], loyalty: [1, 20], pressure: [1, 20],
    professionalism: [1, 20], sportsmanship: [1, 20], temperament: [1, 20], caps: [0, 255], international_goals: [0, 255],
    b6d: [0, 255],   // European registration mark (see EURO_*)
  },
  player: {
    current_ability: [1, 200], potential_ability: [1, 200], morale: [1, 20],
    home_reputation: [0, 10000], current_reputation: [0, 10000], world_reputation: [0, 10000],
  },
  non_player: {
    current_ability: [1, 200], potential_ability: [1, 200],
    home_reputation: [0, 10000], current_reputation: [0, 10000], world_reputation: [0, 10000],
    ...Object.fromEntries(NP_ATTRIBUTES.map((f) => [f, (NP_RELATIVE.has(f) ? [-128, 127] : [0, 20]) as [number, number]])),
  },
  club: {
    name: "text", short_name: "text", reputation: [0, 10000], professional_status: [1, 3], own_stadium: [0, 1], training: [0, 20], plc: [0, 255],
    attendance: [0, 200_000], min_attendance: [0, 200_000], max_attendance: [0, 200_000], last_position: [0, 30],
    liked_staff: "staff?", rival_clubs: "club?", colours: "colour?",
    // the club's lists of people: only Validate changes them (it empties slots with a bad or repeated id)
    chairman: "staff?", directors: "staff?", manager: "staff?", assistant: "staff?", squad: "staff?", coaches: "staff?", scouts: "staff?", physios: "staff?",
  },
  staff_comp: { reputation: [0, 20], colours: "colour?" },
  city: { attraction: [0, 20] },
  prefs: { clubs: "club?", staff: "staff?" },
  nation: { eu: [0, 2], development: [0, 3], importance: [0, 4], league_standard: [0, 20], reputation: [0, 10000], uefa: "float", rivals: "nation?" },
  official: {
    born: "date", current_ability: [1, 200], potential_ability: [1, 200], reputation: [0, 10000],
    ...Object.fromEntries(REF_ATTRIBUTES.map((f) => [f, [1, 20] as [number, number]])),
  },
  stadium: { capacity: [0, 200_000], seating: [0, 200_000], expansion: [0, 200_000], roof: [0, 255], heating: [0, 255] },
  club_comp: { level: [0, 20], colours: "colour?" },
  fitness: { fitness: [0, 10000], condition: [0, 10000], injury: [-1, 32767] },
  injury: { type: [0, 255] },
  awol: { flags: [0, 255] },
  comp_history: {},
  discipline: { suspensions_removed: [0, 1] },
  finance: { balance: [-2_000_000_000, 2_000_000_000], this_month_other_income: null, this_month_other_costs: null },
  contract: {
    wage: [0, 2_000_000], signing_on_fee: [0, 2_000_000_000], goal_bonus: [-1, 2_000_000], assist_bonus: [-1, 2_000_000],
    clean_sheet_bonus: [-1, 2_000_000], clause_non_promotion: [0, 2], clause_minimum_fee: [0, 2], clause_non_playing: [0, 2],
    clause_relegation: [0, 2], clause_manager_job: [0, 2], release_clause_fee: [0, 2_000_000_000],
    start_date: "date", end_date: "date", type_and_flags: [0, 255], transfer_status: [0, 255],
    squad_status_and_fluency: [0, 255], leaving_on_free: [0, 1], happiness: [-100, 100], grievance_flags: null, event_flags: null,
    unknown_3e: [0, 255], unknown_3f: [0, 255],   // missed / played in a row (see contractView)
  },
};
for (const f of POSITION_FIELDS) EDITABLE.player[f] = [0, 20];   // 0 is common in saves (about half the players have 0 in some positions)

export const ATTRIBUTE_GROUPS: Record<string, string[]> = {
  technical: ["corners", "crossing", "dribbling", "finishing", "free_kicks", "heading", "long_shots", "marking", "passing",
    "penalties", "tackling", "technique", "throw_ins"],
  mental: ["aggression", "anticipation", "bravery", "consistency", "decisions", "dirtiness", "flair", "important_matches",
    "leadership", "movement", "positioning", "teamwork", "versatility", "vision", "work_rate"],
  physical: ["acceleration", "agility", "balance", "injury_proneness", "jumping", "natural_fitness", "pace", "stamina",
    "strength", "left_foot", "right_foot"],
  goalkeeping: ["handling", "one_on_ones", "reflexes"],
};
export const ATTRIBUTES = Object.values(ATTRIBUTE_GROUPS).flat();
/** shown in grey: the game does not show them (but this editor always does) */
export const HIDDEN = new Set(["consistency", "dirtiness", "important_matches", "injury_proneness", "versatility", "adaptability",
  "ambition", "loyalty", "pressure", "professionalism", "sportsmanship", "temperament"]);
for (const f of ATTRIBUTES) EDITABLE.player[f] = null;   // relative bytes: s8; the others are checked below as 1-20
/** attributes where a high value is bad for the player */
export const BAD_HIGH = new Set(["injury_proneness", "dirtiness"]);
export const CHARACTER = ["adaptability", "ambition", "determination", "loyalty", "pressure", "professionalism", "sportsmanship", "temperament"];

function norm(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/ø/g, "o").replace(/æ/g, "ae").replace(/ß/g, "ss").replace(/ł/g, "l").replace(/đ/g, "d");
}
const same = (a: any, b: any) => JSON.stringify(a, big) === JSON.stringify(b, big);
function big(_k: string, v: any) { return typeof v === "bigint" ? v.toString() : v; }
/** a link without a record: none, or a number past the end of its table */
const none = (v: number) => (v >= 0 ? `#${v}` : "—");
const num = (v: any) => (typeof v === "bigint" ? Number(v) : v);
function ymd(d: CmDate) { const r = cmDateToYmd(d); return r ? { ...r, text: `${String(r.day).padStart(2, "0")}/${String(r.month).padStart(2, "0")}/${r.year}` } : null; }

export interface SearchHit { kind: "person" | "club"; row: number; name: string; detail: string; club?: string; nation?: string; ca?: number; age?: number; pos?: string }

export class Session {
  readonly staff: Table; readonly player: Table; readonly club: Table; readonly nation: Table;
  readonly nonPlayer: Table | null; readonly finance: Table | null; readonly contract: Table | null;
  readonly prefs: Table | null; readonly official: Table | null; readonly stadium: Table | null; readonly clubComp: Table;
  readonly fitness: Table | null; readonly injuries: Table | null; readonly awol: Table | null;
  readonly compHistory: Table | null; readonly staffComp: Table; readonly city: Table | null; readonly colour: Table | null;
  /** discipline.dat as in the file, and one mark for each staff id: 1 = without his bans. The part is written again from both. */
  private bans: Discipline | null = null;
  readonly discipline: Table | null;
  private fitnessOf = new Map<number, number>();   // staff row -> fitness record (staff id)
  /** the person of each entry of the injury list, as the save was opened (a cured injury no longer names him) */
  private readonly staffOfInjury = new Map<number, number>();
  private staffOfPrefs = new Map<number, number>();
  private names: string[] = [];            // display name of each staff row
  private keys: string[] = [];             // search form of it
  private staffOfPlayer = new Map<number, number>();
  private staffOfNonPlayer = new Map<number, number>();
  private contractsOf = new Map<number, number[]>();
  private clubKeys: string[] = [];
  private done: Batch[] = [];
  private undone: Batch[] = [];
  readonly clubRowsInClubDat: number;

  constructor(readonly save: SaveGame, public file: string) {
    this.staff = extend(save.table("staff"));
    this.player = extend(save.table("player"));
    this.club = extend(save.table("club"));
    this.nation = extend(save.table("nation"));
    const has = (n: string) => save.tableNames().includes(n);
    this.nonPlayer = has("non_player") ? extend(save.table("non_player")) : null;
    this.prefs = has("preferences") ? save.table("preferences") : null;
    this.official = has("official") ? extend(save.table("official")) : null;
    this.stadium = has("stadium") ? extend(save.table("stadium")) : null;
    this.clubComp = save.table("club_comp");
    this.compHistory = has("comp_history") ? save.table("comp_history") : null;
    this.staffComp = extend(save.table("staff_comp"));
    this.city = has("city") ? extend(save.table("city")) : null;
    this.colour = has("colour") ? save.table("colour") : null;
    this.fitness = fitnessTable(save, this.staff.length);
    this.injuries = this.fitness ? injuryTable(save, this.staff.length) : null;
    this.awol = awolTable(save, this.staff.length);
    this.discipline = this.openDiscipline();
    this.finance = has("finance") ? save.table("finance") : null;
    this.contract = save.container.has("contract.dat") ? save.contracts() : null;
    this.clubRowsInClubDat = this.club.parts[0].rows;
    this.index();
  }

  private index(): void {
    const s = this.staff;
    for (let r = 0; r < s.length; r++) {
      const n = staffName(this.save, r);
      this.names.push(n);
      const first = this.nameOf(r, "first_name"), second = this.nameOf(r, "second_name");
      this.keys.push(norm(`${n} ${first} ${second}`));
      const p = s.link(r, "player", this.player);
      if (p >= 0) this.staffOfPlayer.set(p, r);
      if (this.nonPlayer) { const q = s.link(r, "non_player", this.nonPlayer); if (q >= 0) this.staffOfNonPlayer.set(q, r); }
      if (this.prefs) { const q = s.link(r, "prefs", this.prefs); if (q >= 0) this.staffOfPrefs.set(q, r); }
      if (this.fitness) { const id = s.get(r, "id"); if (id >= 0 && id < this.fitness.length) { this.fitnessOf.set(r, id); const e = this.injuries ? this.fitness.get(id, "injury") as number : -1; if (e >= 0) this.staffOfInjury.set(e, r); } }
    }
    if (this.contract) {
      for (let c = 0; c < this.contract.length; c++) {
        const who = this.contract.link(c, "staff", s);
        if (who < 0) continue;
        const l = this.contractsOf.get(who) ?? [];
        l.push(c);
        this.contractsOf.set(who, l);
      }
    }
    for (let c = 0; c < this.club.length; c++) this.clubKeys.push(norm(`${this.club.get(c, "name")} ${this.club.get(c, "short_name")}`));
  }

  private nameOf(staffRow: number, field: string): string {
    const t = this.save.table(field);
    const r = this.staff.link(staffRow, field, t);
    return r < 0 ? "" : (t.get(r, "name") as string);
  }
  private tableOf(t: TableKey): Table {
    const x = this.tableIf(t);
    if (!x) throw new CMError(`this save has no ${t} data`, "table");
    return x;
  }
  private tableIf(t: TableKey): Table | null {
    return { staff: this.staff, player: this.player, non_player: this.nonPlayer, club: this.club, finance: this.finance, contract: this.contract,
      prefs: this.prefs, nation: this.nation, official: this.official, stadium: this.stadium, club_comp: this.clubComp, fitness: this.fitness, injury: this.injuries, awol: this.awol,
      staff_comp: this.staffComp, city: this.city, comp_history: this.compHistory, discipline: this.discipline }[t];
  }
  clubName(row: number): string { return row >= 0 && row < this.club.length ? String(this.club.get(row, "name")) : ""; }
  nationName(row: number): string { return row >= 0 && row < this.nation.length ? String(this.nation.get(row, "name")) : ""; }
  get gameDate(): CmDate { return this.save.gameDate; }

  // ---------------------------------------------------------------- information
  info() {
    const c = this.save.container;
    return {
      file: this.file, compressed: c.compressed, bosman: this.save.isBosman, edited: this.save.isEdited,
      gameRelease: this.save.gameRelease, gameDate: ymd(this.gameDate),
      people: this.staff.length, players: this.player.length, clubs: this.clubRowsInClubDat, nations: this.nation.length,
      contracts: this.contract ? this.contractsOf.size : 0,
      missing: [!this.contract && "contract.dat", !this.finance && "finance.dat", !this.nonPlayer && "nonplayer.dat"].filter(Boolean),
      problems: this.save.problems.map((p) => p.message),
    };
  }

  nations(): { row: number; name: string; eu: boolean }[] {
    const out: { row: number; name: string; eu: boolean }[] = [];
    for (let r = 0; r < this.nation.length; r++) { const n = this.nationName(r); if (n) out.push({ row: r, name: n, eu: this.nation.get(r, "eu") === 2 }); }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  // ---------------------------------------------------------------- search
  private byName: number[] | null = null;     // everybody, A to Z (names do not change while a save is open)

  /** Everybody whose name has all the words: names that start with the first word first, then by ability. No text: everybody, A to Z. */
  findPeople(text: string): { row: number; name: string }[] {
    const words = norm(text).split(/\s+/).filter(Boolean);
    if (!words.length) {
      if (!this.byName) {
        const key = this.names.map(norm);
        this.byName = [...key.keys()].filter((r) => key[r].trim()).sort((a, b) => (key[a] < key[b] ? -1 : key[a] > key[b] ? 1 : a - b));
      }
      return this.byName.map((row) => ({ row, name: this.names[row] }));
    }
    const out: { row: number; name: string; rank: number; ca: number }[] = [];
    for (let r = 0; r < this.keys.length; r++) {
      if (!words.every((w) => this.keys[r].includes(w))) continue;
      out.push({ row: r, name: this.names[r], rank: norm(this.names[r]).split(" ").some((p) => p.startsWith(words[0])) ? 0 : 1, ca: this.abilityOf(r) ?? -1 });
    }
    return out.sort((a, b) => a.rank - b.rank || b.ca - a.ca).map(({ row, name }) => ({ row, name }));
  }

  private abilityOf(r: number): number | undefined {
    const p = this.staff.link(r, "player", this.player);
    if (p >= 0) return this.player.get(p, "current_ability");
    const q = this.nonPlayer ? this.staff.link(r, "non_player", this.nonPlayer) : -1;
    return q >= 0 ? this.nonPlayer!.get(q, "current_ability") : undefined;
  }

  /** List items (as search gives them) for staff rows, e.g. a shortlist */
  hitsOf(rows: number[]): SearchHit[] { const t = this.gameDate; return rows.filter((r) => r >= 0 && r < this.staff.length).map((r) => this.personHit(r, t)); }

  private personHit(r: number, today: CmDate): SearchHit {
    const s = this.staff;
    const p = s.link(r, "player", this.player);
    const ca = this.abilityOf(r), pos = p >= 0 ? shortPosition(positionRatingsOf((f) => this.player.get(p, f))) : undefined;
    return {
      kind: "person", row: r, name: this.names[r], detail: p >= 0 ? "player" : "staff", pos,
      club: this.clubName(s.link(r, "club", this.club)), nation: this.nationName(s.link(r, "nation", this.nation)),
      ca, age: ageOn(s.get(r, "born"), today),
    };
  }

  // ---------------------------------------------------------------- a person
  person(r: number) {
    const s = this.staff;
    if (!(r >= 0 && r < s.length)) throw new CMError(`no person ${r}`, "row");
    const today = this.gameDate;
    const p = s.link(r, "player", this.player);
    const q = this.nonPlayer ? s.link(r, "non_player", this.nonPlayer) : -1;
    const clubRow = s.link(r, "club", this.club);
    const natClub = s.link(r, "national_club", this.club);
    const out: any = {
      row: r, id: s.get(r, "id"), name: this.names[r], first: this.nameOf(r, "first_name"), second: this.nameOf(r, "second_name"), common: this.nameOf(r, "common_name"),
      born: ymd(s.get(r, "born")), age: ageOn(s.get(r, "born"), today),
      nation: s.link(r, "nation", this.nation), nation2: s.link(r, "nation2", this.nation),
      club: clubRow >= 0 ? { row: clubRow, name: this.clubName(clubRow) } : null, clubJob: s.get(r, "club_job"),
      nationalClub: natClub >= 0 ? { row: natClub, name: this.clubName(natClub) } : null, nationalJob: s.get(r, "national_job"),
      clubManager: (() => { if (clubRow < 0) return null; const m = this.club.get(clubRow, "manager"); return m >= 0 && m < s.length ? { row: m, name: this.names[m] } : null; })(),
      joined: ymd(s.get(r, "date_joined")), contractEnd: ymd(s.get(r, "contract_end")),
      value: s.get(r, "value"), dbWage: s.get(r, "wage"),
      character: Object.fromEntries(CHARACTER.map((f) => [f, s.get(r, f)])),
      caps: s.get(r, "caps"), international_goals: s.get(r, "international_goals"),
      player: p >= 0 ? this.playerView(p) : null,
      nonPlayer: q >= 0 ? this.nonPlayerView(q) : null,
      fitness: this.fitnessOf.has(r) ? { row: this.fitnessOf.get(r)!, fitness: this.fitness!.get(this.fitnessOf.get(r)!, "fitness"), condition: this.fitness!.get(this.fitnessOf.get(r)!, "condition"), injured: this.injuryOf(r) !== null, injury: this.injuryOf(r) } : null,
      suspensions: this.suspensionsOf(r), euro: this.euroOf(r), missedTraining: this.missedTrainingOf(r),
      prefs: this.prefsView(r),
      contracts: (this.contractsOf.get(r) ?? []).map((c) => this.contractView(c)),
      offers: this.offersFor(r),
    };
    return out;
  }

  /** The person's European registration (staff +0x6d): see EURO_REGISTERED */
  euroOf(r: number): { mark: number; registered: boolean; tied: boolean } {
    const m = this.staff.get(r, "b6d") as number;
    return { mark: m, registered: m === EURO_REGISTERED, tied: (m & EURO_TIED) !== 0 };
  }
  /** AWOL flag byte of a person (awol.dat, indexed by staff id): bit 1 = has missed training */
  missedTrainingOf(r: number): boolean {
    if (!this.awol) return false;
    const id = this.staff.get(r, "id") as number;
    return id >= 0 && id < this.awol.length && (((this.awol.get(id, "flags") as number) & AWOL_MISSED_TRAINING) !== 0);
  }

  /** Favoured and disliked clubs and people (Preferences.dat: clubs 0-2 favoured, 3-5 disliked; staff the same) */
  prefsView(r: number) {
    if (!this.prefs) return null;
    const q = this.staff.link(r, "prefs", this.prefs);
    if (q < 0) return null;
    const club = (i: number) => { const c = this.prefs!.get(q, "clubs", i); return { value: c, row: c >= 0 && c < this.club.length ? c : -1, name: this.clubName(c) }; };
    const who = (i: number) => { const w = this.prefs!.get(q, "staff", i); return { value: w, row: w >= 0 && w < this.staff.length ? w : -1, name: w >= 0 && w < this.staff.length ? this.names[w] : "" }; };
    return { row: q, clubs: [0, 1, 2, 3, 4, 5].map(club), staff: [0, 1, 2, 3, 4, 5].map(who) };
  }

  /** A short entry for a person picked in a list (name, club) */
  personName(r: number): string { return r >= 0 && r < this.staff.length ? this.names[r] : ""; }

  private abilities(t: Table, row: number) {
    return Object.fromEntries(["current_ability", "potential_ability", "home_reputation", "current_reputation", "world_reputation"].map((f) => [f, t.get(row, f)]));
  }

  playerView(p: number): any {
    const P = this.player, schema = this.save.schema;
    const ctx = ratingContext(P, p);
    const attrs: Record<string, any> = {};
    for (const f of ATTRIBUTES) {
      const raw = P.get(p, f) as number;
      const rel = isRelativeField(schema, f);
      attrs[f] = rel
        ? { raw, rating: playerRating(schema, f, raw, ctx), relative: true, range: ratingRange(schema, f, ctx), scaled: isScaled(schema, f, ctx.goalkeeper) }
        : { raw, rating: raw, relative: false, range: [1, 20], scaled: false };
    }
    const positions = Object.fromEntries(POSITION_FIELDS.map((f) => [f, P.get(p, f)]));
    return { row: p, ...this.abilities(P, p), morale: P.get(p, "morale"), goalkeeper: ctx.goalkeeper, positions, position: shortPosition(positionRatingsOf((f) => P.get(p, f))), attrs };
  }

  /** The person (staff row) of a non-player record, -1 if none */
  staffOfNonPlayerRow(q: number): number { return this.staffOfNonPlayer.get(q) ?? -1; }

  /** A non-player: abilities and the 21 attributes (8 of them stored relative to CA, see NP_RELATIVE) as raw and 1-20 */
  nonPlayerView(q: number): any {
    const N = this.nonPlayer!, schema = this.save.schema;
    const ca = N.get(q, "current_ability") as number;
    const attrs: Record<string, any> = {};
    for (const f of NP_ATTRIBUTES) {
      const raw = N.get(q, f) as number;
      attrs[f] = NP_RELATIVE.has(f)
        ? { raw, rating: ratingFromRaw(schema, raw, ca), relative: true, range: [ratingFromRaw(schema, -128, ca), ratingFromRaw(schema, 127, ca)] }
        : { raw, rating: raw, relative: false, range: [0, 20] };
    }
    return { row: q, ...this.abilities(N, q), attrs };
  }
  /** The edit that shows `rating` for a non-player attribute (clamped to what his CA allows); `ca`: a CA he will have */
  npRatingEdit(q: number, f: string, rating: number, ca?: number): Edit {
    if (!NP_RELATIVE.has(f)) return { t: "non_player", row: q, field: f, value: Math.min(Math.max(rating, 0), 20) };
    const schema = this.save.schema;
    const a = ca ?? (this.nonPlayer!.get(q, "current_ability") as number);
    const lo = ratingFromRaw(schema, -128, a), hi = ratingFromRaw(schema, 127, a);
    if (rating >= hi) return { t: "non_player", row: q, field: f, value: 127 };
    if (rating <= lo) return { t: "non_player", row: q, field: f, value: -128 };
    let first: number | null = null, last = 0;
    for (let raw = -128; raw <= 127; raw++) if (ratingFromRaw(schema, raw, a) === rating) { if (first === null) first = raw; last = raw; }
    return { t: "non_player", row: q, field: f, value: first === null ? this.nonPlayer!.get(q, f) : Math.round((first + last) / 2) };
  }
  /** A new CA for a non-player; with keepRatings the 8 relative attributes move so he shows the same 1-20 */
  npAbilityEdits(q: number, ca: number, keepRatings: boolean): Edit[] {
    const out: Edit[] = [{ t: "non_player", row: q, field: "current_ability", value: ca }];
    if (!keepRatings) return out;
    const v = this.nonPlayerView(q);
    for (const f of NP_RELATIVE) {
      const e = this.npRatingEdit(q, f, v.attrs[f].rating, ca);
      if (e.value !== v.attrs[f].raw) out.push(e);
    }
    return out;
  }

  contractView(c: number) {
    const C = this.contract!;
    const o = C.read(c);
    const clubRow = C.link(c, "club", this.club);
    return {
      row: c, club: clubRow >= 0 ? { row: clubRow, name: this.clubName(clubRow) } : null,
      wage: o.wage, signing_on_fee: o.signing_on_fee, goal_bonus: o.goal_bonus, assist_bonus: o.assist_bonus, clean_sheet_bonus: o.clean_sheet_bonus,
      clause_minimum_fee: o.clause_minimum_fee, clause_relegation: o.clause_relegation, clause_non_promotion: o.clause_non_promotion,
      clause_non_playing: o.clause_non_playing, clause_manager_job: o.clause_manager_job, release_clause_fee: o.release_clause_fee,
      start_date: ymd(o.start_date), end_date: ymd(o.end_date), type_and_flags: o.type_and_flags, transfer_status: o.transfer_status,
      squad_status_and_fluency: o.squad_status_and_fluency, leaving_on_free: o.leaving_on_free,
      happiness: o.happiness, grievance_flags: o.grievance_flags, event_flags: o.event_flags,
      // contract +0x3f / +0x3e: games in a row that he was picked / not picked after a match (CONTRACT_MANAGER::update_after_match 0x4ca6d0, found by reading the code and the saves; the game has no screen that shows them)
      played_in_a_row: o.unknown_3f, missed_in_a_row: o.unknown_3e,
    };
  }

  // ---------------------------------------------------------------- injuries
  /** The current injury of a person (his fitness record's +14 names an entry of the injury list), or null when he is fit */
  injuryOf(staffRow: number): { entry: number; type: number; name: string; started: { year: number; month: number; day: number } | null; daysFull: number; daysLight: number; leftFull: number; leftLight: number } | null {
    const f = this.fitnessOf.get(staffRow);
    const I = this.injuries;
    if (f === undefined || !I) return null;
    const e = this.fitness!.get(f, "injury") as number;
    if (!(e >= 0 && e < I.length)) return null;
    const type = I.get(e, "type") as number;
    if (type === INJURY_FREE) return null;
    return { entry: e, type, name: injuryName(type), started: cmDateToYmd(I.get(e, "start")), daysFull: I.get(e, "days_full"), daysLight: I.get(e, "days_light"), leftFull: I.get(e, "left_full"), leftLight: I.get(e, "left_light") };
  }

  /** Everyone who is injured now: the list of the Injuries window (club -1: all clubs) */
  injuryList(club = -1): { row: number; name: string; club: string; clubRow: number; age: number; ca?: number; injury: NonNullable<ReturnType<Session["injuryOf"]>> }[] {
    const out: any[] = [];
    if (!this.injuries) return out;
    const today = this.gameDate;
    for (const [r] of this.fitnessOf) {
      const inj = this.injuryOf(r);
      if (!inj) continue;
      const c = this.staff.link(r, "club", this.club);
      if (club >= 0 && c !== club) continue;
      const p = this.staff.link(r, "player", this.player);
      out.push({ row: r, name: this.names[r], club: this.clubName(c), clubRow: c, age: ageOn(this.staff.get(r, "born"), today), ca: p >= 0 ? this.player.get(p, "current_ability") : undefined, injury: inj });
    }
    out.sort((a, b) => b.injury.leftFull - a.injury.leftFull || a.name.localeCompare(b.name));
    return out;
  }

  /**
   * The edits that end a person's injury, as Injury::end_player_injury 0x62e700 does: his record's entry index becomes -1 and
   * the entry is a free slot (type 0xff). Only injuries are touched; fitness and condition stay (the Custom Command "fitness" sets them).
   */
  healEdits(staffRow: number): Edit[] {
    const inj = this.injuryOf(staffRow);
    if (!inj) return [];
    return [{ t: "fitness", row: this.fitnessOf.get(staffRow)!, field: "injury", value: -1 }, { t: "injury", row: inj.entry, field: "type", value: INJURY_FREE }];
  }

  // ---------------------------------------------------------------- suspensions
  private openDiscipline(): Table | null {
    const c = this.save.container, part = "discipline.dat";
    if (!c.has(part)) return null;
    this.bans = Discipline.read(c.read(part), this.staff.length);
    if (!this.bans) return null;
    const marks = new Uint8Array(this.staff.length);
    const f: Field = { name: "suspensions_removed", offset: 0, type: "u8", size: 1, count: 1 };
    const layout: RecordLayout = { name: "discipline", size: 1, fields: [f], byName: new Map([[f.name, f]]) };
    const row = new Map(this.bans.people().map((id) => [id, -1]));
    for (let r = 0; r < this.staff.length; r++) { const id = this.staff.get(r, "id"); if (row.has(id)) row.set(id, r); }
    const nationsOf = (id: number) => { const r = row.get(id) ?? -1; return r < 0 ? [] : ["nation", "nation2"].map((k) => this.staff.link(r, k, this.nation)).filter((n) => n >= 0).map((n) => this.nation.get(n, "id") as number); };
    const onChange = () => c.write(part, this.bans!.without([...row.keys()].filter((id) => marks[id]), nationsOf));
    return new Table("discipline", layout, [{ name: part, bytes: marks, offset: 0, rows: marks.length, onChange }]);
  }

  /** What a person still has to serve (empty: not suspended) */
  suspensionsOf(staffRow: number): (Suspension & { fromText?: string })[] {
    const id = this.staff.get(staffRow, "id") as number;
    if (!this.discipline || !(id >= 0 && id < this.discipline.length) || this.discipline.get(id, "suspensions_removed")) return [];
    return this.bans!.suspensions(id, this.gameDate).map((x) => (x.from ? { ...x, fromText: ymd(x.from)?.text } : x));
  }

  /** Everyone who is suspended: the list of the Suspensions window (club -1: all clubs) */
  suspensionList(club = -1): { row: number; name: string; club: string; clubRow: number; suspensions: ReturnType<Session["suspensionsOf"]> }[] {
    if (!this.discipline) return [];
    const ids = new Set(this.bans!.people()), out: ReturnType<Session["suspensionList"]> = [];
    for (let r = 0; r < this.staff.length; r++) {
      if (!ids.has(this.staff.get(r, "id"))) continue;
      const c = this.staff.link(r, "club", this.club);
      if (club >= 0 && c !== club) continue;
      const suspensions = this.suspensionsOf(r);
      if (suspensions.length) out.push({ row: r, name: this.names[r], club: this.clubName(c), clubRow: c, suspensions });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  unbanEdits(staffRow: number): Edit[] {
    return this.suspensionsOf(staffRow).length ? [{ t: "discipline", row: this.staff.get(staffRow, "id"), field: "suspensions_removed", value: 1 }] : [];
  }

  // ---------------------------------------------------------------- shortlist (.pls)
  /** The bytes of a game shortlist for these people (staff rows). Only people with player data count: the game's lists hold players. */
  plsBytes(rows: number[], interested = false): Uint8Array {
    const nameId = (r: number, f: string) => { const t = this.save.table(f); const l = this.staff.link(r, f, t); return l < 0 ? -1 : (t.get(l, "id") as number); };
    const people: PlsPerson[] = [];
    const seen = new Set<number>();
    for (const r of rows) {
      if (seen.has(r) || !(r >= 0 && r < this.staff.length) || this.staff.link(r, "player", this.player) < 0) continue;
      seen.add(r);
      people.push({ staffId: this.staff.get(r, "id") as number, firstId: nameId(r, "first_name"), secondId: nameId(r, "second_name"), commonId: nameId(r, "common_name"), born: this.staff.get(r, "born") as CmDate });
    }
    return writePls(people, interested);
  }

  /** The staff rows of a list file's people, found by their staff id; `missing` counts the ones this save does not have */
  plsRows(bytes: Uint8Array): { rows: number[]; missing: number } {
    const people = readPls(bytes);
    const byId = new Map<number, number>();
    for (let r = 0; r < this.staff.length; r++) byId.set(this.staff.get(r, "id") as number, r);
    const rows: number[] = []; let missing = 0;
    for (const p of people) { const r = byId.get(p.staffId); if (r === undefined) missing++; else rows.push(r); }
    return { rows, missing };
  }

  /** Contract offers of other clubs for a person still in contract.dat (offers and held offers), with their state */
  offersFor(staffRow: number): { club: string; agreed: boolean }[] {
    if (!this.contract) return [];
    const out: { club: string; agreed: boolean }[] = [];
    try {
      const p = this.save.sectioned("contract.dat"), b = this.save.container.read("contract.dat");
      for (const sec of ["offers", "held_offers"]) {
        const t = sectionTable(p, b, sec, () => this.save.container.markChanged("contract.dat"));
        for (let r = 0; r < t.length; r++) if (t.get(r, "staff") === staffRow) out.push({ club: this.clubName(t.get(r, "club")), agreed: t.get(r, "state") === 2 });
      }
    } catch { /* an older layout: nothing to show */ }
    return out;
  }

  /**
   * Re-signs a player: a new end date for his main contract, and he no longer leaves on a free (the game sets
   * leaving_on_free when he refuses to renew, cm0102.exe 0x4c8a4d, and clears "at his own request" with it).
   */
  resignEdits(k: number, end: { year: number; month: number; day: number }, wage?: number): Edit[] {
    const C = this.contract!;
    if ((C.get(k, "type_and_flags") & 63) === 6) throw new CMError("a loan cannot be re-signed here", "value");
    const out: Edit[] = [{ t: "contract", row: k, field: "end_date", value: end }, { t: "contract", row: k, field: "leaving_on_free", value: 0 }];
    const ts = C.get(k, "transfer_status") as number;
    if (ts & 8) out.push({ t: "contract", row: k, field: "transfer_status", value: ts & ~8 });
    const type = C.get(k, "type_and_flags") as number;
    if ([1, 3, 4, 5].includes(type & 63)) out.push({ t: "contract", row: k, field: "type_and_flags", value: (type & ~63) | 2 });
    if (wage !== undefined) out.push({ t: "contract", row: k, field: "wage", value: wage });
    return out;
  }

  // ---------------------------------------------------------------- a club
  clubView(c: number) {
    const C = this.club;
    if (!(c >= 0 && c < C.length)) throw new CMError(`no club ${c}`, "row");
    const today = this.gameDate;
    const people: SearchHit[] = [];
    for (let r = 0; r < this.staff.length; r++) {
      if (this.staff.get(r, "club") === c || this.staff.get(r, "national_club") === c) {
        const h = this.personHit(r, today);
        const job = this.staff.get(r, "club") === c ? this.staff.get(r, "club_job") : this.staff.get(r, "national_job");
        people.push({ ...h, detail: String(job) });
      }
    }
    // players first (by ability), then the staff
    const staffJob = (h: SearchHit) => (h.detail === "player" || Number(h.detail) >= 11 ? 0 : 1);
    people.sort((a, b) => staffJob(a) - staffJob(b) || (b.ca ?? -1) - (a.ca ?? -1));
    let finance: any = null;
    if (this.finance && c < this.finance.length && this.finance.link(c, "club", C) === c) {
      const F = this.finance;
      finance = {
        balance: num(F.get(c, "balance")), weekly_wage_bill: F.get(c, "weekly_wage_bill"), highest_wage: F.get(c, "highest_wage"),
        this_month_other_income: F.get(c, "this_month_other_income"), this_month_other_costs: F.get(c, "this_month_other_costs"),
      };
    }
    const comp = this.save.table("club_comp");
    const div = C.link(c, "division", comp);
    const staffSlot = (i: number) => { const w = C.get(c, "liked_staff", i); return { value: w, row: w >= 0 && w < this.staff.length ? w : -1, name: w >= 0 && w < this.staff.length ? this.names[w] : "" }; };
    const rival = (i: number) => { const x = C.get(c, "rival_clubs", i); return { value: x, row: x >= 0 && x < C.length ? x : -1, name: this.clubName(x) }; };
    let stadium: any = null;
    if (this.stadium) {
      const st = C.link(c, "stadium", this.stadium);
      if (st >= 0) {
        const city = this.city ? this.stadium.link(st, "city", this.city) : -1;
        stadium = { row: st, name: this.stadium.get(st, "name"), ...Object.fromEntries(["capacity", "seating", "expansion", "roof", "heating"].map((f) => [f, this.stadium!.get(st, f)])),
          ownStadium: C.get(c, "own_stadium"), city: city >= 0 ? { row: city, name: this.city!.get(city, "name"), attraction: this.city!.get(city, "attraction") } : null };
      }
    }
    return {
      unhappy: this.unhappyAt(c),
      row: c, national: c >= this.clubRowsInClubDat, name: C.get(c, "name"), short_name: C.get(c, "short_name"),
      reputation: C.get(c, "reputation"), nation: this.nationName(C.link(c, "nation", this.nation)), nationRow: C.link(c, "nation", this.nation),
      division: div >= 0 ? comp.get(div, "name") : "", finance, people,
      ...Object.fromEntries(["professional_status", "training", "plc", "attendance", "min_attendance", "max_attendance", "last_position"].map((f) => [f, C.get(c, f)])),
      likedStaff: [0, 1, 2, 3, 4, 5].map(staffSlot), rivals: [0, 1, 2].map(rival), stadium, colours: C.get(c, "colours"),
    };
  }

  /**
   * Club unhappiness: the people with a main contract at the club who are unhappy (happiness below 0, any grievance, or a transfer
   * request), worst first. "Clear grievances" (Custom Command "happy") sets happiness to at least 0 and clears the grievance bits.
   */
  unhappyAt(c: number): { row: number; name: string; happiness: number; grievances: number; request: boolean; listed: boolean }[] {
    const out: { row: number; name: string; happiness: number; grievances: number; request: boolean; listed: boolean }[] = [];
    if (!this.contract) return out;
    for (let r = 0; r < this.staff.length; r++) {
      if (this.staff.get(r, "club") !== c) continue;
      for (const k of this.contractsOf.get(r) ?? []) {
        if ((this.contract.get(k, "type_and_flags") & 63) === 6 || this.contract.link(k, "club", this.club) !== c) continue;
        const h = this.contract.get(k, "happiness") as number, g = (this.contract.get(k, "grievance_flags") as number) >>> 0;
        const ts = this.contract.get(k, "transfer_status") as number;
        const grievances = g.toString(2).split("").filter((b) => b === "1").length;
        if (h < 0 || grievances || (ts & 8)) out.push({ row: r, name: this.names[r], happiness: h, grievances, request: (ts & 8) !== 0, listed: (ts & 1) !== 0 });
        break;
      }
    }
    return out.sort((a, b) => a.happiness - b.happiness || b.grievances - a.grievances);
  }

  // ---------------------------------------------------------------- lists for the left panel
  /** Clubs of a nation (-1: every nation), best reputation first; national teams of that nation last */
  clubsOf(nation: number) {
    const out: { row: number; name: string; national: boolean; division: string; reputation: number }[] = [];
    const comp = this.save.table("club_comp");
    for (let c = 0; c < this.club.length; c++) {
      if (nation >= 0 && this.club.get(c, "nation") !== nation) continue;
      const name = this.clubName(c);
      if (!name) continue;
      const div = this.club.link(c, "division", comp);
      out.push({ row: c, name, national: c >= this.clubRowsInClubDat, division: div >= 0 ? String(comp.get(div, "name")) : "", reputation: this.club.get(c, "reputation") });
    }
    return out.sort((a, b) => Number(a.national) - Number(b.national) || b.reputation - a.reputation || a.name.localeCompare(b.name));
  }

  /** Nations with the number of their clubs */
  nationList() {
    const clubs = new Map<number, number>();
    for (let c = 0; c < this.clubRowsInClubDat; c++) { const n = this.club.get(c, "nation"); clubs.set(n, (clubs.get(n) ?? 0) + 1); }
    return this.nations().map((n) => ({ ...n, clubs: clubs.get(n.row) ?? 0 }));
  }

  nationView(n: number) {
    if (!(n >= 0 && n < this.nation.length)) throw new CMError(`no nation ${n}`, "row");
    const N = this.nation;
    const cont = this.save.table("continent");
    const ct = N.link(n, "continent", cont);
    let people = 0, players = 0;
    for (let r = 0; r < this.staff.length; r++) if (this.staff.get(r, "nation") === n) { people++; if (this.staff.link(r, "player", this.player) >= 0) players++; }
    const teams = this.clubsOf(n);
    const stadium = this.save.table("stadium");
    const st = N.link(n, "stadium", stadium);
    return {
      row: n, name: N.get(n, "name"), short: N.get(n, "second_name"), code: N.get(n, "code"), nationality: N.get(n, "nationality"),
      continent: ct >= 0 ? cont.get(ct, "name") : "", stadium: st >= 0 ? stadium.get(st, "name") : "",
      people, players, clubs: teams.filter((t) => !t.national), national: teams.filter((t) => t.national),
      ...Object.fromEntries(["eu", "development", "importance", "league_standard", "reputation"].map((f) => [f, N.get(n, f)])),
      uefa: N.get(n, "uefa"),
      rivals: [0, 1, 2].map((i) => { const x = N.get(n, "rivals", i); return { value: x, row: x >= 0 && x < N.length ? x : -1, name: this.nationName(x) }; }),
    };
  }

  /** Referees (officials.dat): name, nation */
  referees() {
    const O = this.save.table("official");
    const out: { row: number; name: string; nation: string }[] = [];
    const nm = (r: number, f: string) => { const t = this.save.table(f); const x = O.link(r, f, t); return x < 0 ? "" : String(t.get(x, "name")); };
    for (let r = 0; r < O.length; r++) {
      const name = `${nm(r, "first_name")} ${nm(r, "second_name")}`.trim();
      if (name) out.push({ row: r, name, nation: this.nationName(O.link(r, "nation", this.nation)) });
    }
    return out.sort((a, b) => a.nation.localeCompare(b.nation) || a.name.localeCompare(b.name));
  }

  /** One referee with what can be edited */
  refereeView(r: number) {
    const O = this.official;
    if (!O || !(r >= 0 && r < O.length)) throw new CMError(`no referee ${r}`, "row");
    const nm = (f: string) => { const t = this.save.table(f); const x = O.link(r, f, t); return x < 0 ? "" : String(t.get(x, "name")); };
    return {
      row: r, name: `${nm("first_name")} ${nm("second_name")}`.trim(), nation: this.nationName(O.link(r, "nation", this.nation)), nationRow: O.link(r, "nation", this.nation),
      born: ymd(O.get(r, "born")), age: ageOn(O.get(r, "born"), this.gameDate),
      ...Object.fromEntries(["current_ability", "potential_ability", "reputation", ...REF_ATTRIBUTES].map((f) => [f, O.get(r, f)])),
    };
  }

  /** The colours of colour.dat: name and RGB */
  colours(): { row: number; name: string; rgb: string }[] {
    const T = this.colour;
    if (!T) return [];
    const out: { row: number; name: string; rgb: string }[] = [];
    for (let r = 0; r < T.length; r++) { const b = T.rowBytes(r); out.push({ row: r, name: String(T.get(r, "name")), rgb: `rgb(${b[55]},${b[56]},${b[57]})` }); }
    return out;
  }

  /** One competition: "award" (staff_comp.dat), "club" (club_comp.dat) or "nation" (nation_comp.dat, after the club rows) */
  compView(r: number, kind = "club") {
    const C = kind === "award" ? this.staffComp : this.clubComp;
    if (!(r >= 0 && r < C.length)) throw new CMError(`no competition ${r}`, "row");
    return { row: r, kind, name: C.get(r, "name"), short_name: C.get(r, "short_name"), level: C.get(r, kind === "award" ? "reputation" : "level"), colours: C.get(r, "colours") };
  }

  /** The rows of each kind of competition, in file order (for |< << >> >|) */
  compRows() {
    const named = (T: Table, a: number, b: number) => { const o: number[] = []; for (let r = a; r < b; r++) if (String(T.get(r, "name"))) o.push(r); return o; };
    const n = this.clubComp.parts[0].rows;
    return { award: named(this.staffComp, 0, this.staffComp.length), club: named(this.clubComp, 0, n), nation: named(this.clubComp, n, this.clubComp.length) };
  }

  /** Edits that set the reputation of every competition of a kind (awards: 0-20; competitions: level 0-20) */
  compAllEdits(kind: string, value: number): Edit[] {
    const rows = (this.compRows() as any)[kind] as number[];
    return rows.map((r) => kind === "award" ? { t: "staff_comp", row: r, field: "reputation", value } : { t: "club_comp", row: r, field: "level", value });
  }

  /** Every referee's attributes (and CA, PA, reputation with `abilities`) to the maximum */
  refereesMaxEdits(abilities: boolean): Edit[] {
    const O = this.official!;
    const out: Edit[] = [];
    for (let r = 0; r < O.length; r++) {
      for (const f of REF_ATTRIBUTES) out.push({ t: "official", row: r, field: f, value: 20 });
      if (abilities) out.push({ t: "official", row: r, field: "current_ability", value: 200 }, { t: "official", row: r, field: "potential_ability", value: 200 }, { t: "official", row: r, field: "reputation", value: 10000 });
    }
    return out;
  }
  /** Min / max for one referee: the 7 attributes, or CA, PA and reputation */
  refereePresetEdits(r: number, mode: "min" | "max", group: "attributes" | "abilities"): Edit[] {
    const hi = mode === "max";
    if (group === "attributes") return REF_ATTRIBUTES.map((f) => ({ t: "official", row: r, field: f, value: hi ? 20 : 1 }));
    return [{ t: "official", row: r, field: "current_ability", value: hi ? 200 : 1 }, { t: "official", row: r, field: "potential_ability", value: hi ? 200 : 1 }, { t: "official", row: r, field: "reputation", value: hi ? 10000 : 0 }];
  }

  // ---------------------------------------------------------------- attributes clipboard
  /** What "Copy player attributes" keeps: the 1-20 ratings a player shows, his positions and character */
  copyAttributes(r: number) {
    const p = this.staff.link(r, "player", this.player);
    if (p < 0) throw new CMError("not a player", "value");
    const v = this.playerView(p);
    return {
      from: this.names[r], ratings: Object.fromEntries(ATTRIBUTES.map((f) => [f, v.attrs[f].rating])), positions: v.positions,
      character: Object.fromEntries(CHARACTER.map((f) => [f, this.staff.get(r, f)])),
      current_ability: v.current_ability, potential_ability: v.potential_ability,
    };
  }
  /** Gives a player the copied 1-20 ratings (as close as his own CA allows), positions and character; with `abilities` also CA and PA */
  pasteEdits(r: number, c: ReturnType<Session["copyAttributes"]>, abilities: boolean): Edit[] {
    const p = this.staff.link(r, "player", this.player);
    if (p < 0) throw new CMError("not a player", "value");
    const out: Edit[] = [];
    if (abilities) out.push({ t: "player", row: p, field: "current_ability", value: c.current_ability }, { t: "player", row: p, field: "potential_ability", value: c.potential_ability });
    // the ratings are worked out with the CA he will have
    const ctx = { ...ratingContext(this.player, p), currentAbility: abilities ? c.current_ability : this.player.get(p, "current_ability") };
    if (c.positions?.goalkeeper !== undefined) ctx.goalkeeper = c.positions.goalkeeper;
    const schema = this.save.schema;
    for (const f of ATTRIBUTES) {
      const want = c.ratings[f];
      if (typeof want !== "number") continue;
      if (!isRelativeField(schema, f)) { out.push({ t: "player", row: p, field: f, value: want }); continue; }
      const [lo, hi] = ratingRange(schema, f, ctx);
      const raw = rawForRating(schema, f, Math.min(Math.max(want, lo), hi), ctx);
      if (raw !== null) out.push({ t: "player", row: p, field: f, value: raw });
    }
    for (const f of POSITION_FIELDS) if (typeof c.positions?.[f] === "number") out.push({ t: "player", row: p, field: f, value: c.positions[f] });
    for (const f of CHARACTER) if (typeof c.character?.[f] === "number") out.push({ t: "staff", row: r, field: f, value: c.character[f] });
    return out;
  }

  // ---------------------------------------------------------------- CSV
  /** A CSV (";" separated, as Excel in Greek/European settings reads it) of people: details, abilities, positions, 1-20 attributes */
  csv(rows: number[], kind: "players" | "staff"): string {
    const q = (v: unknown) => { const t = String(v ?? ""); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const today = this.gameDate;
    const lines: string[] = [];
    if (kind === "players") {
      lines.push(["Name", "Club", "Nation", "Second nation", "Born", "Age", "Position", "CA", "PA", "Home rep", "Current rep", "World rep", "Morale", "Value", ...POSITION_FIELDS, ...ATTRIBUTES, ...CHARACTER].join(";"));
      for (const r of rows) {
        const p = this.staff.link(r, "player", this.player);
        if (p < 0) continue;
        const v = this.playerView(p);
        lines.push([this.names[r], this.clubName(this.staff.link(r, "club", this.club)), this.nationName(this.staff.link(r, "nation", this.nation)), this.nationName(this.staff.link(r, "nation2", this.nation)),
          ymd(this.staff.get(r, "born"))?.text, ageOn(this.staff.get(r, "born"), today), v.position, v.current_ability, v.potential_ability, v.home_reputation, v.current_reputation, v.world_reputation, v.morale,
          this.staff.get(r, "value"), ...POSITION_FIELDS.map((f) => v.positions[f]), ...ATTRIBUTES.map((f) => v.attrs[f].rating), ...CHARACTER.map((f) => this.staff.get(r, f))].map(q).join(";"));
      }
    } else {
      lines.push(["Name", "Club", "Job", "Nation", "Born", "Age", "CA", "PA", "Home rep", "Current rep", "World rep", ...NP_ATTRIBUTES, ...CHARACTER].join(";"));
      for (const r of rows) {
        const q2 = this.nonPlayer ? this.staff.link(r, "non_player", this.nonPlayer) : -1;
        if (q2 < 0) continue;
        const N = this.nonPlayer!;
        lines.push([this.names[r], this.clubName(this.staff.link(r, "club", this.club)), this.staff.get(r, "club_job"), this.nationName(this.staff.link(r, "nation", this.nation)),
          ymd(this.staff.get(r, "born"))?.text, ageOn(this.staff.get(r, "born"), today), ...["current_ability", "potential_ability", "home_reputation", "current_reputation", "world_reputation"].map((f) => N.get(q2, f)),
          ...((v) => NP_ATTRIBUTES.map((f) => v.attrs[f].rating))(this.nonPlayerView(q2)),
          ...CHARACTER.map((f) => this.staff.get(r, f))].map(q).join(";"));
      }
    }
    return lines.join("\r\n") + "\r\n";
  }

  // ---------------------------------------------------------------- validate (as Graeme Kelly's editor: club.dat, nat_club.dat, Preferences.dat)
  /**
   * Checks the people and clubs that clubs and preferences point to. A club list may hold ids past the last person:
   * those are the game's own virtual players (VIRTUAL_STAFF, cm0102.exe 0x90d140: fill-in players for matches and the
   * viewed club), which the game removes itself; they are counted but left alone. Fixed: a person twice in one list
   * of a club (not in two lists: player-managers and player-coaches are), ids below -1, and in Preferences ids past the people / clubs and repeats. Returns the counts and the edits.
   */
  validate() {
    const C = this.club, S = this.staff, P = this.prefs;
    const lists = ["chairman", "directors", "manager", "assistant", "squad", "coaches", "scouts", "physios"];
    const edits: Edit[] = [];
    const rep = { clubs: this.clubRowsInClubDat, nationalTeams: C.length - this.clubRowsInClubDat, clubBad: 0, clubDup: 0, natBad: 0, natDup: 0, virtual: 0, wrongClub: 0, prefs: P?.length ?? 0, prefStaffBad: 0, prefStaffDup: 0, prefClubBad: 0, prefClubDup: 0 };
    for (let c = 0; c < C.length; c++) {
      const nat = c >= this.clubRowsInClubDat;
      for (const f of lists) {
        if (!C.hasField(f)) continue;
        // a repeat only inside one list: a player-coach (job 15) or player-manager (job 12) is rightly in two lists
        const seen = new Set<number>();
        const n = C.field(f).count;
        for (let i = 0; i < n; i++) {
          const x = C.get(c, f, i) as number;
          if (x === -1) continue;
          if (x < -1) { nat ? rep.natBad++ : rep.clubBad++; edits.push({ t: "club", row: c, field: f, index: n > 1 ? i : undefined, value: -1 }); continue; }
          if (x >= S.length) { rep.virtual++; continue; }
          if (seen.has(x)) { nat ? rep.natDup++ : rep.clubDup++; edits.push({ t: "club", row: c, field: f, index: n > 1 ? i : undefined, value: -1 }); continue; }
          seen.add(x);
          if (!nat && f === "squad" && S.get(x, "club") !== c) rep.wrongClub++;
        }
      }
    }
    // Places per club (the fixed lists of the club record: 50 players, 5 coaches, 7 scouts, 3 physios, 3 directors, 1 chairman / manager /
    // assistant; cm0102.exe). A person whose job says he works at a club but who is in no place of its list is a "no place" person: the game
    // can stop when the club picks its team or lists its staff. Fixed by a free place of the right list; none free = the club is full (report).
    const places = this.placeCheck(edits);
    if (P) {
      for (let r = 0; r < P.length; r++) {
        const ss = new Set<number>(), cs = new Set<number>();
        for (let i = 0; i < 6; i++) {
          const x = P.get(r, "staff", i) as number;
          if (x !== -1) {
            if (x < -1 || x >= S.length) { rep.prefStaffBad++; edits.push({ t: "prefs", row: r, field: "staff", index: i, value: -1 }); }
            else if (ss.has(x)) { rep.prefStaffDup++; edits.push({ t: "prefs", row: r, field: "staff", index: i, value: -1 }); }
            else ss.add(x);
          }
          const y = P.get(r, "clubs", i) as number;
          if (y !== -1) {
            if (y < -1 || y >= C.length) { rep.prefClubBad++; edits.push({ t: "prefs", row: r, field: "clubs", index: i, value: -1 }); }
            else if (cs.has(y)) { rep.prefClubDup++; edits.push({ t: "prefs", row: r, field: "clubs", index: i, value: -1 }); }
            else cs.add(y);
          }
        }
      }
    }
    const links = saveLinks(this.save, (t) => this.tableIf(t)), shifts = saveShifts((t) => this.tableIf(t));
    for (const l of links) if (l.fixable) edits.push({ t: l.t, row: l.row, field: l.field, index: l.index, value: -1, clear: true });
    return { ...rep, ...places, links: links.map((l) => ({ ...l, who: this.linkOwner(l) })), shifts, fixes: edits.length, edits };
  }

  /** Whose link it is, for the report: the record, and where a click on it leads */
  private linkOwner(l: SaveLink) {
    const who = this.whoOf(l.t, l.row);
    return { ...who, name: who.name || `#${l.row}` };
  }

  /**
   * Club job -> the lists the club record must hold him in (checked on 0102.sav: every person of jobs 1-6, 8-11 and 15 is in exactly these
   * lists, apart from 3 people). 12 / 13 (player-manager / -assistant) are inferred from 15 (coach + squad).
   */
  static readonly JOB_LISTS: Record<number, string[]> = {
    1: ["chairman"], 2: ["directors"], 3: ["directors"], 4: ["directors"], 5: ["manager"], 6: ["assistant"], 8: ["coaches"], 9: ["scouts"], 10: ["physios"],
    11: ["squad"], 12: ["manager", "squad"], 13: ["assistant", "squad"], 15: ["coaches", "squad"],
  };

  /** Places per club (the fixed sizes of the lists in the club record) */
  readonly limits: Record<string, number> = { chairman: 1, directors: 3, manager: 1, assistant: 1, squad: 50, coaches: 5, scouts: 7, physios: 3 };

  /** Per-club place limits: people without a place and lists with no free place. Pushes the edits that fix them. */
  private placeCheck(edits: Edit[]) {
    const C = this.club, S = this.staff, nClubs = this.clubRowsInClubDat;
    const lists = Object.keys(this.limits);
    // the places taken so far, counting the edits already made by validate (slots emptied for a repeat)
    const emptied = new Set(edits.filter((e: any) => e.t === "club").map((e: any) => `${e.row}|${e.field}|${e.index ?? 0}`));
    const members = new Map<string, Set<number>>(), free = new Map<string, number[]>();
    for (let c = 0; c < nClubs; c++) for (const f of lists) {
      if (!C.hasField(f)) continue;
      const n = C.field(f).count, set = new Set<number>(), fr: number[] = [];
      for (let i = 0; i < n; i++) {
        const x = C.get(c, f, i) as number;
        if (emptied.has(`${c}|${f}|${i}`) || x < 0) fr.push(i); else set.add(x);
      }
      members.set(c + "|" + f, set); free.set(c + "|" + f, fr);
    }
    const out = { noPlace: 0, noPlaceFixable: 0, noPlaceFull: 0, fullLists: 0 };
    for (let r = 0; r < S.length; r++) {
      const c = S.get(r, "club") as number;
      if (c < 0 || c >= nClubs) continue;
      const need = Session.JOB_LISTS[S.get(r, "club_job") as number];
      if (!need) continue;
      for (const f of need) {
        const m = members.get(c + "|" + f);
        if (!m || m.has(r)) continue;
        out.noPlace++;
        const fr = free.get(c + "|" + f)!;
        if (fr.length) {
          const i = fr.shift()!;
          m.add(r);
          edits.push({ t: "club", row: c, field: f, index: this.club.field(f).count > 1 ? i : undefined, value: r });
          out.noPlaceFixable++;
        } else out.noPlaceFull++;
      }
    }
    for (const [k, fr] of free) if (fr.length === 0 && this.limits[k.split("|")[1]] > 1) out.fullLists++;
    return out;
  }

  /** The people of a club's lists (players first), as in "Squad & Staff List" */
  squadOf(c: number) { return this.clubView(c).people; }

  /** Club and national competitions, and the staff awards */
  competitions() {
    const C = this.save.table("club_comp"), A = this.save.table("staff_comp"), cont = this.save.table("continent");
    const where = (t: Table, r: number) => this.nationName(t.link(r, "nation", this.nation)) || (() => { const c = t.link(r, "continent", cont); return c >= 0 ? String(cont.get(c, "name")) : ""; })();
    const out: { kind: "club" | "nation" | "award"; row: number; name: string; where: string }[] = [];
    const clubRows = C.parts[0].rows;
    for (let r = 0; r < C.length; r++) { const n = String(C.get(r, "name")); if (n) out.push({ kind: r < clubRows ? "club" : "nation", row: r, name: n, where: where(C, r) }); }
    for (let r = 0; r < A.length; r++) { const n = String(A.get(r, "name")); if (n) out.push({ kind: "award", row: r, name: n, where: where(A, r) }); }
    return out;
  }

  /** The people of a club for the list: players first */
  peopleOf(c: number) { return this.clubView(c).people; }

  // ---------------------------------------------------------------- edits
  /** Checks and applies a batch of edits as one step of undo. Returns the number of fields that changed. */
  apply(label: string, edits: Edit[]): number {
    const applied: Applied[] = [];
    // check all first: nothing changes when one edit is wrong
    for (const e of edits) this.check(e);
    try {
      for (const e of edits) {
        const t = this.tableOf(e.t);
        const before = t.get(e.row, e.field, e.index);
        const after = this.coerce(e);
        if (same(before, after)) continue;
        t.set(e.row, e.field, after, e.index);
        applied.push({ t: e.t, row: e.row, field: e.field, index: e.index, before, after });
        // a new date of birth: the record's age follows (as the game counts it)
        if (e.t === "staff" && e.field === "born") {
          const ab = this.staff.get(e.row, "age"), aa = ageOn(after, this.gameDate);
          if (ab !== aa) { this.staff.set(e.row, "age", aa); applied.push({ t: "staff", row: e.row, field: "age", before: ab, after: aa }); }
        }
        // the end of a main contract: the person's record holds the same date (equal in every contract of the test saves)
        if (e.t === "contract" && e.field === "end_date" && (this.contract!.get(e.row, "type_and_flags") & 63) !== 6) {
          const w = this.contract!.link(e.row, "staff", this.staff);
          if (w >= 0 && same(this.staff.get(w, "contract_end"), before)) {
            this.staff.set(w, "contract_end", after);
            applied.push({ t: "staff", row: w, field: "contract_end", before, after });
          }
        }
      }
    } catch (err) {
      for (const a of applied.reverse()) this.tableOf(a.t).set(a.row, a.field, a.before, a.index);
      throw err;
    }
    if (applied.length) { this.done.push({ label, edits: applied }); this.undone = []; }
    return applied.length;
  }

  private check(e: Edit): void {
    if (e.clear) {
      const t = this.tableOf(e.t);
      if (e.value !== -1 || t.field(e.field).type !== "link") throw new CMError(`${e.t}.${e.field} is not a link to empty`, "field");
      t.locate(e.row);
      return;
    }
    const rule = EDITABLE[e.t]?.[e.field];
    if (rule === undefined) throw new CMError(`${e.t}.${e.field} cannot be edited here`, "field");
    const t = this.tableOf(e.t);
    if (!(Number.isInteger(e.row) && e.row >= 0 && e.row < t.length)) throw new CMError(`${e.t}: no row ${e.row}`, "row");
    const v = e.value;
    if (rule === "date") {
      if (!v || ![v.year, v.month, v.day].every(Number.isInteger)) throw new CMError(`${e.field}: not a date`, "value");
      ymdToCmDate(v.year, v.month, v.day);
    } else if (rule === "text") {
      const f = t.field(e.field);
      const s = String(v ?? "").trim();
      if (!s) throw new CMError(`${e.field}: empty`, "value");
      if (s.length >= f.size) throw new CMError(`${e.field}: at most ${f.size - 1} letters`, "value");
      if (!canEncodeText(s)) throw new CMError(`${e.field}: letters the game cannot show`, "value");
    } else if (rule === "nation" || rule === "nation?" || rule === "club?" || rule === "staff?" || rule === "colour?") {
      const n = rule.startsWith("nation") ? this.nation.length : rule === "club?" ? this.club.length : rule === "colour?" ? (this.colour?.length ?? 0) : this.staff.length;
      const ok = Number.isInteger(v) && v >= -1 && v < n && !(rule === "nation" && v < 0);
      if (!ok) throw new CMError(`${e.field}: ${v} is not a ${rule.replace("?", "")}`, "value");
    } else if (rule === "float") {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1000) throw new CMError(`${e.field}: not a number from 0 to 1000`, "value");
    } else {
      if (typeof v !== "number" || !Number.isInteger(v)) throw new CMError(`${e.field}: not a whole number`, "value");
      let range = rule;
      if (e.t === "player" && ATTRIBUTES.includes(e.field)) range = isRelativeField(this.save.schema, e.field) ? [-128, 127] : [1, 20];
      if (range && (v < range[0] || v > range[1])) throw new CMError(`${e.field}: ${v} is outside ${range[0]}..${range[1]}`, "value");
    }
  }

  private coerce(e: Edit): any {
    const rule = e.clear ? null : EDITABLE[e.t][e.field];
    if (rule === "date") return ymdToCmDate(e.value.year, e.value.month, e.value.day);
    if (rule === "text") return String(e.value).trim();
    if (e.t === "finance" && e.field === "balance") return BigInt(e.value);
    return e.value;
  }

  /** The edits that show `rating` for an attribute of a player (the middle raw byte of that rating) */
  ratingEdit(p: number, field: string, rating: number): Edit {
    const schema = this.save.schema;
    if (!isRelativeField(schema, field)) return { t: "player", row: p, field, value: rating };
    const ctx = ratingContext(this.player, p);
    const [lo, hi] = ratingRange(schema, field, ctx);
    const want = Math.min(Math.max(rating, lo), hi);
    const raw = rawForRating(schema, field, want, ctx);
    if (raw === null) throw new CMError(`${field}: ${rating} cannot be shown with this current ability`, "value");
    return { t: "player", row: p, field, value: raw };
  }

  /** A new current ability. keepRatings: the raw bytes move so that every attribute shows the same 1-20 as before. */
  abilityEdits(p: number, ca: number, keepRatings: boolean): Edit[] {
    const out: Edit[] = [{ t: "player", row: p, field: "current_ability", value: ca }];
    if (!keepRatings) return out;
    const schema = this.save.schema;
    const before = ratingContext(this.player, p);
    const after = { ...before, currentAbility: ca };
    for (const f of ATTRIBUTES) {
      if (!isRelativeField(schema, f)) continue;
      const shown = playerRating(schema, f, this.player.get(p, f), before);
      const [lo, hi] = ratingRange(schema, f, after);
      const raw = rawForRating(schema, f, Math.min(Math.max(shown, lo), hi), after);
      if (raw !== null && raw !== this.player.get(p, f)) out.push({ t: "player", row: p, field: f, value: raw });
    }
    return out;
  }

  // ---------------------------------------------------------------- min / max / random
  /** The edit that shows `rating` (clamped to what this player's CA allows) for an attribute */
  private ratingTo(p: number, f: string, rating: number): Edit {
    const schema = this.save.schema;
    if (!isRelativeField(schema, f)) return { t: "player", row: p, field: f, value: Math.min(Math.max(rating, 1), 20) };
    const ctx = ratingContext(this.player, p);
    const [lo, hi] = ratingRange(schema, f, ctx);
    const want = Math.min(Math.max(rating, lo), hi);
    if (want === hi && rating >= hi) return { t: "player", row: p, field: f, value: 127 };
    if (want === lo && rating <= lo) return { t: "player", row: p, field: f, value: -128 };
    return { t: "player", row: p, field: f, value: rawForRating(schema, f, want, ctx) ?? this.player.get(p, f) };
  }

  /**
   * Min all / Max all / Random for a person. Max = the best value (for injury proneness and dirtiness that is 1), Min =
   * the worst. Random follows the ability: the bytes stored relative to CA get a random byte around 0 (a player of that
   * CA), the others a rating around the one CA gives; "pa" does the same for the level of PA. Keepers' goalkeeping and
   * outfield players' goalkeeping get low values.
   * group: technical, mental, physical, goalkeeping, character, staff (non-playing attributes), all.
   */
  presetEdits(r: number, mode: "min" | "max" | "random" | "random_pa", group = "all", rnd: () => number = Math.random): Edit[] {
    const out: Edit[] = [];
    const between = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
    const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
    const schema = this.save.schema;
    const p = this.staff.link(r, "player", this.player);
    const q = this.nonPlayer ? this.staff.link(r, "non_player", this.nonPlayer) : -1;
    const ability = p >= 0 ? this.player : q >= 0 ? this.nonPlayer : null;
    const row = p >= 0 ? p : q;
    const ca = ability ? (ability.get(row, "current_ability") as number) : 100;
    const level = ability && mode === "random_pa" ? Math.max(ca, ability.get(row, "potential_ability") as number) : ca;
    const base = clamp(ratingFromRaw(schema, 0, level), 1, 20);
    if (p >= 0) {
      const ctx = ratingContext(this.player, p);
      const keeper = ctx.goalkeeper >= 15;
      for (const [g, fields] of Object.entries(ATTRIBUTE_GROUPS)) {
        if (group !== "all" && group !== g) continue;
        for (const f of fields) {
          const bad = BAD_HIGH.has(f);
          if (mode === "min" || mode === "max") { out.push(this.ratingTo(p, f, (mode === "max") !== bad ? 20 : 1)); continue; }
          if (g === "goalkeeping" && !keeper) { out.push(this.ratingTo(p, f, between(1, 4))); continue; }
          if (bad) { out.push(this.ratingTo(p, f, between(1, 10))); continue; }
          if (isRelativeField(schema, f)) {
            const scaled = isScaled(schema, f, ctx.goalkeeper) ? 0.1 : 1;
            out.push({ t: "player", row: p, field: f, value: clamp(between(-20, 20) + Math.round(((level - ca) * scaled) / 2), -128, 127) });
          } else out.push(this.ratingTo(p, f, clamp(base + between(-4, 3), 1, 20)));
        }
      }
    }
    if (q >= 0 && (group === "all" || group === "staff")) {
      for (const f of NP_ATTRIBUTES) {
        const v = mode === "max" ? 20 : mode === "min" ? 1 : clamp(base + between(-4, 3), 1, 20);
        out.push(this.npRatingEdit(q, f, v));
      }
    }
    if (group === "all" || group === "character") {
      for (const f of CHARACTER) out.push({ t: "staff", row: r, field: f, value: mode === "max" ? 20 : mode === "min" ? 1 : between(5, 20) });
    }
    return out;
  }

  // ---------------------------------------------------------------- commands for many people
  /** The people of a scope: a club's players (or everyone of it), the players of a nationality, or every player */
  scopePeople(scope: { kind: "club" | "nation" | "all" | "person" | "rows"; row?: number; rows?: number[]; everyone?: boolean; firstTeam?: boolean }): number[] {
    if (scope.kind === "rows") return [...new Set(scope.rows ?? [])].filter((r) => Number.isInteger(r) && r >= 0 && r < this.staff.length);
    if (scope.kind === "person") return scope.row !== undefined && scope.row >= 0 && scope.row < this.staff.length ? [scope.row] : [];
    const out = this.scopeAll(scope);
    if (!scope.firstTeam || !this.contract) return out;
    // first team: leave out those whose main contract is a reserves contract (type_and_flags bit 6)
    return out.filter((r) => !(this.contractsOf.get(r) ?? []).some((k) => (this.contract!.get(k, "type_and_flags") & 63) !== 6 && (this.contract!.get(k, "type_and_flags") & 64) !== 0));
  }
  private scopeAll(scope: { kind: string; row?: number; everyone?: boolean }): number[] {
    const out: number[] = [];
    for (let r = 0; r < this.staff.length; r++) {
      const isPlayer = this.staff.link(r, "player", this.player) >= 0;
      if (scope.kind === "club") {
        const at = this.staff.get(r, "club") === scope.row;
        if (at && (scope.everyone || isPlayer)) out.push(r);
      } else if (scope.kind === "nation") {
        if ((scope.everyone || isPlayer) && this.staff.get(r, "nation") === scope.row) out.push(r);
      } else if (scope.everyone || isPlayer) out.push(r);
    }
    return out;
  }

  /** The edits of bulk commands for a list of people (see BULK for the names) */
  bulkEdits(people: number[], commands: string[], keepRatings: boolean, rnd: () => number = Math.random): Edit[] {
    const out: Edit[] = [];
    for (const r of people) {
      const p = this.staff.link(r, "player", this.player);
      const club = this.staff.link(r, "club", this.club);
      for (const c of commands) {
        if (c === "fitness" && this.fitnessOf.has(r)) {
          const f = this.fitnessOf.get(r)!;
          out.push({ t: "fitness", row: f, field: "fitness", value: 10000 }, { t: "fitness", row: f, field: "condition", value: 10000 });
        } else if (c === "heal") out.push(...this.healEdits(r));
        else if (c === "unban") out.push(...this.unbanEdits(r));
        else if (c === "morale" && p >= 0) out.push({ t: "player", row: p, field: "morale", value: 20 });
        else if (c === "attr_max" || c === "attr_min" || c === "attr_random" || c === "attr_random_pa") {
          const mode = ({ attr_max: "max", attr_min: "min", attr_random: "random", attr_random_pa: "random_pa" } as const)[c];
          for (const g of ["technical", "mental", "physical", "goalkeeping", "staff"]) out.push(...this.presetEdits(r, mode, g, rnd));
        } else if (c === "ca_pa" && p >= 0) {
          const pa = this.player.get(p, "potential_ability") as number;
          if (pa > (this.player.get(p, "current_ability") as number)) out.push(...this.abilityEdits(p, pa, keepRatings));
        } else if (c === "character") for (const f of CHARACTER) out.push({ t: "staff", row: r, field: f, value: 20 });
        else if (c === "two_footed" && p >= 0) out.push(this.ratingTo(p, "left_foot", 20), this.ratingTo(p, "right_foot", 20));
        else if (c === "injury_free" && p >= 0) out.push(this.ratingTo(p, "injury_proneness", 1));
        else if (c === "consistency" && p >= 0) out.push(this.ratingTo(p, "consistency", 20));
        else if (c === "strong_pacey" && p >= 0) out.push(this.ratingTo(p, "strength", 20), this.ratingTo(p, "pace", 20), this.ratingTo(p, "acceleration", 20));
        else if (c === "injury_prone" && p >= 0) out.push(this.ratingTo(p, "injury_proneness", 20));
        else if (c === "morale_low" && p >= 0) out.push({ t: "player", row: p, field: "morale", value: 1 });
        else if (c === "mental") out.push(...this.presetEdits(r, "max", "mental", rnd));
        else if (c === "abilities_200") {
          if (p >= 0) out.push(...this.abilityEdits(p, 200, keepRatings), { t: "player", row: p, field: "potential_ability", value: 200 });
          const q = this.nonPlayer ? this.staff.link(r, "non_player", this.nonPlayer) : -1;
          if (q >= 0) out.push(...this.npAbilityEdits(q, 200, keepRatings), { t: "non_player", row: q, field: "potential_ability", value: 200 });
        } else if (c === "reputations") {
          const q = this.nonPlayer ? this.staff.link(r, "non_player", this.nonPlayer) : -1;
          for (const [t, row] of [["player", p], ["non_player", q]] as [TableKey, number][]) {
            if (row >= 0) for (const f of ["home_reputation", "current_reputation", "world_reputation"]) out.push({ t, row, field: f, value: 10000 });
          }
        } else if (c === "happy" && this.contract) {
          for (const k of this.contractsOf.get(r) ?? []) {
            if ((this.contract.get(k, "type_and_flags") & 63) === 6) continue;
            if ((this.contract.get(k, "happiness") as number) < 0) out.push({ t: "contract", row: k, field: "happiness", value: 0 });
            if (this.contract.get(k, "grievance_flags")) out.push({ t: "contract", row: k, field: "grievance_flags", value: 0 });
          }
        } else if ((c === "like_manager" || c === "dislike_manager") && this.prefs && club >= 0) {
          const m = this.club.get(club, "manager") as number;
          const q = this.staff.link(r, "prefs", this.prefs);
          if (q < 0 || !(m >= 0 && m < this.staff.length) || m === r) continue;
          const cur = this.prefs.get(q, "staff") as number[];
          const [keep, drop] = c === "like_manager" ? [0, 3] : [3, 0];
          if (!cur.slice(keep, keep + 3).includes(m)) {
            const free = [0, 1, 2].map((i) => keep + i).find((i) => !(cur[i] >= 0 && cur[i] < this.staff.length)) ?? keep;
            out.push({ t: "prefs", row: q, field: "staff", index: free, value: m });
          }
          for (let i = drop; i < drop + 3; i++) if (cur[i] === m) out.push({ t: "prefs", row: q, field: "staff", index: i, value: -1 });
        }
        else if (c === "psycho" && p >= 0) out.push(this.ratingTo(p, "aggression", 20), this.ratingTo(p, "dirtiness", 20), { t: "staff", row: r, field: "temperament", value: 1 });
        else if (c === "register_euro" && p >= 0) {
          const m = this.staff.get(r, "b6d") as number;
          if (m !== EURO_REGISTERED && (m & EURO_TIED) === 0) out.push({ t: "staff", row: r, field: "b6d", value: EURO_REGISTERED });
        } else if (c === "unregister_euro" && p >= 0) {
          const m = this.staff.get(r, "b6d") as number;
          if (m === EURO_REGISTERED || m === 1 || m === 4) out.push({ t: "staff", row: r, field: "b6d", value: 0 });
        } else if (c === "train_willing" && this.awol) {
          const id = this.staff.get(r, "id") as number;
          if (id >= 0 && id < this.awol.length) {
            const f = this.awol.get(id, "flags") as number;
            if (f & AWOL_MISSED_TRAINING) out.push({ t: "awol", row: id, field: "flags", value: f & ~AWOL_MISSED_TRAINING });
          }
        }
        else if (c === "terminate" && this.contract) {
          // as Graeme Kelly's "Terminate Contract": the contract ends the day after the save's date and he leaves on a free
          const t = cmDateToYmd(this.gameDate);
          if (!t) continue;
          const d = new Date(Date.UTC(t.year, t.month - 1, t.day + 1));
          const end = { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
          for (const k of this.contractsOf.get(r) ?? []) {
            if ((this.contract.get(k, "type_and_flags") & 63) === 6) continue;
            out.push({ t: "contract", row: k, field: "end_date", value: end }, { t: "contract", row: k, field: "leaving_on_free", value: 1 });
          }
        }
        else if ((c === "contract_1" || c === "contract_2") && this.contract) {
          for (const k of this.contractsOf.get(r) ?? []) {
            if ((this.contract.get(k, "type_and_flags") & 63) === 6) continue;
            const e = cmDateToYmd(this.contract.get(k, "end_date"));
            if (!e || e.year < 1900) continue;
            const y = e.year + (c === "contract_1" ? 1 : 2);
            out.push({ t: "contract", row: k, field: "end_date", value: { year: y, month: e.month, day: e.month === 2 && e.day === 29 ? 28 : e.day } });
          }
        } else if ((c === "list" || c === "unlist") && this.contract) {
          for (const k of this.contractsOf.get(r) ?? []) {
            if ((this.contract.get(k, "type_and_flags") & 63) === 6) continue;
            const ts = this.contract.get(k, "transfer_status") as number;
            out.push({ t: "contract", row: k, field: "transfer_status", value: c === "list" ? ts | 1 : ts & ~1 });
          }
        } else if ((c === "like_club" || c === "dislike_club") && this.prefs && club >= 0) {
          const q = this.staff.link(r, "prefs", this.prefs);
          if (q < 0) continue;
          const cur = this.prefs.get(q, "clubs") as number[];
          const [keep, drop] = c === "like_club" ? [0, 3] : [3, 0];
          if (!cur.slice(keep, keep + 3).includes(club)) {
            const free = [0, 1, 2].map((i) => keep + i).find((i) => !(cur[i] >= 0 && cur[i] < this.club.length)) ?? keep;
            out.push({ t: "prefs", row: q, field: "clubs", index: free, value: club });
          }
          for (let i = drop; i < drop + 3; i++) if (cur[i] === club) out.push({ t: "prefs", row: q, field: "clubs", index: i, value: -1 });
        }
      }
    }
    return out;
  }

  /** A new bank balance; the difference also goes into this month's other income / costs (so the report adds up) */
  balanceEdits(c: number, balance: number, booked: boolean): Edit[] {
    const F = this.finance!;
    const out: Edit[] = [{ t: "finance", row: c, field: "balance", value: balance }];
    if (!booked) return out;
    const d = balance - num(F.get(c, "balance"));
    const clamp = (x: number) => Math.min(Math.max(x, -2_147_483_648), 2_147_483_647);
    if (d > 0) out.push({ t: "finance", row: c, field: "this_month_other_income", value: clamp(F.get(c, "this_month_other_income") + d) });
    if (d < 0) out.push({ t: "finance", row: c, field: "this_month_other_costs", value: clamp(F.get(c, "this_month_other_costs") - d) });
    return out;
  }

  undo(): string | null {
    const b = this.done.pop();
    if (!b) return null;
    for (const a of [...b.edits].reverse()) this.tableOf(a.t).set(a.row, a.field, a.before, a.index);
    this.undone.push(b);
    return b.label;
  }
  redo(): string | null {
    const b = this.undone.pop();
    if (!b) return null;
    for (const a of b.edits) this.tableOf(a.t).set(a.row, a.field, a.after, a.index);
    this.done.push(b);
    return b.label;
  }
  get canUndo() { return this.done.length > 0; }
  get canRedo() { return this.undone.length > 0; }

  private raw() {
    const m = new Map<string, { t: TableKey; row: number; field: string; index?: number; from: any; to: any; label: string }>();
    for (const b of this.done) for (const a of b.edits) {
      const k = `${a.t}|${a.row}|${a.field}|${a.index ?? ""}`;
      const hit = m.get(k);
      if (hit) { hit.to = a.after; hit.label = b.label; } else m.set(k, { t: a.t, row: a.row, field: a.field, index: a.index, from: a.before, to: a.after, label: b.label });
    }
    for (const [k, c] of m) if (same(c.from, c.to)) m.delete(k);
    return m;
  }

  /** Every field that differs from the file on disk: who, what, from, to */
  changes() {
    return [...this.raw()].map(([key, c]) => ({
      key, t: c.t, row: c.row, field: c.field, index: c.index, label: c.label, who: this.whoOf(c.t, c.row),
      from: this.show(c.t, c.row, c.field, c.from), to: this.show(c.t, c.row, c.field, c.to),
    }));
  }

  /** Puts fields back to their values in the file, as one step of undo (no keys: every field) */
  revert(keys?: string[]): number {
    const m = this.raw();
    const edits: Applied[] = [];
    for (const k of keys ?? [...m.keys()]) {
      const c = m.get(k);
      if (!c) continue;
      const t = this.tableOf(c.t);
      const before = t.get(c.row, c.field, c.index);
      t.set(c.row, c.field, c.from, c.index);
      edits.push({ t: c.t, row: c.row, field: c.field, index: c.index, before, after: c.from });
    }
    if (edits.length) { this.done.push({ label: "revert", edits }); this.undone = []; }
    return edits.length;
  }

  get dirty(): boolean { return this.raw().size > 0; }

  private whoOf(t: TableKey, row: number): { kind: "person" | "club" | "nation" | "referee" | "comp"; row: number; name: string; ck?: "award" | "club" | "nation" } {
    if (t === "club" || t === "finance") return { kind: "club", row, name: this.clubName(row) };
    if (t === "nation") return { kind: "nation", row, name: this.nationName(row) };
    if (t === "official") return { kind: "referee", row, name: this.refereeView(row).name };
    if (t === "club_comp") return { kind: "comp", ck: row < this.clubComp.parts[0].rows ? "club" : "nation", row, name: String(this.clubComp.get(row, "name")) };
    if (t === "comp_history") {
      const c = this.compHistory!.link(row, "comp", this.clubComp), y = new DataView(this.compHistory!.rowBytes(row).slice().buffer).getUint16(8, true);
      return { kind: "comp", ck: c < this.clubComp.parts[0].rows ? "club" : "nation", row: c, name: `${c >= 0 ? this.clubComp.get(c, "name") : "?"}, ${y}` };
    }
    if (t === "staff_comp") return { kind: "comp", ck: "award", row, name: String(this.staffComp.get(row, "name")) };
    if (t === "city") return { kind: "club", row: -1, name: String(this.city!.get(row, "name")) };
    if (t === "stadium") {
      for (let c = 0; c < this.club.length; c++) if (this.club.get(c, "stadium") === row) return { kind: "club", row: c, name: `${this.clubName(c)} (${this.stadium!.get(row, "name")})` };
      return { kind: "club", row: -1, name: String(this.stadium!.get(row, "name")) };
    }
    let s = row;
    if (t === "prefs") s = this.staffOfPrefs.get(row) ?? -1;
    if (t === "fitness") { s = -1; for (const [r, f] of this.fitnessOf) if (f === row) { s = r; break; } }
    if (t === "discipline") { s = -1; for (let r = 0; r < this.staff.length; r++) if (this.staff.get(r, "id") === row) { s = r; break; } }
    if (t === "injury") s = this.staffOfInjury.get(row) ?? -1;
    if (t === "player") s = this.staffOfPlayer.get(row) ?? -1;
    if (t === "non_player") s = this.staffOfNonPlayer.get(row) ?? -1;
    if (t === "contract") s = this.contract!.link(row, "staff", this.staff);
    return { kind: "person", row: s, name: s >= 0 ? this.names[s] : `#${row}` };
  }

  private show(t: TableKey, row: number, field: string, v: any): string {
    if (v && typeof v === "object" && "leap" in v) return ymd(v)?.text ?? "";
    if (typeof v === "bigint") return v.toString();
    const target = typeof v === "number" && v >= 0 ? this.tableOf(t).layout.byName.get(field)?.target : undefined;
    if (target && this.save.tableNames().includes(target) && v >= this.save.table(target).length) return `#${v}`;   // past the end of its table
    if (v === -1 && this.tableOf(t).layout.byName.get(field)?.type === "link") return "—";
    if (target === "staff") return this.personName(v) || none(v);
    if (target === "club") return this.clubName(v) || none(v);
    if (field === "nation" || field === "nation2" || (t === "nation" && field === "rivals")) return this.nationName(v) || none(v);
    if ((t === "prefs" && field === "clubs") || field === "rival_clubs") return this.clubName(v) || none(v);
    if ((t === "prefs" && field === "staff") || field === "liked_staff") return this.personName(v) || none(v);
    if (t === "discipline") return v ? "—" : this.bans!.suspensions(row, this.gameDate).map((x) => (x.matches !== null ? `${x.matches} Match${x.matches === 1 ? "" : "es"}` : `${x.days} Day${x.days === 1 ? "" : "s"}`)).join(", ");
    if (t === "injury" && field === "type") return v === INJURY_FREE ? "—" : injuryName(v);
    if (t === "fitness" && field === "injury") return v < 0 ? "—" : `#${v}`;
    if (t === "fitness") return `${(v / 100).toFixed(0)} %`;
    if (field === "colours") return this.colour && v >= 0 && v < this.colour.length ? String(this.colour.get(v, "name")) : none(v);
    if (typeof v === "number" && !Number.isInteger(v)) return String(Math.round(v * 1000) / 1000);
    if (t === "player" && ATTRIBUTES.includes(field) && isRelativeField(this.save.schema, field)) {
      // the rating this byte shows with the player's current ability now
      return `${playerRating(this.save.schema, field, v, ratingContext(this.player, row))} (raw ${v})`;
    }
    return String(v);
  }

  /** Called after the file is written: the session's edits are now the file's own */
  saved(): void {
    this.done = []; this.undone = [];
    if (this.discipline) (this as { discipline: Table | null }).discipline = this.openDiscipline();
  }

  /** Marks a Bosman Edition save as edited (bosman_edited.dat), when asked and only for Bosman saves */
  markIfBosman(version: string): boolean {
    if (!this.save.isBosman) return false;
    this.save.markEdited(`${APP_NAME} ${version}`);
    return true;
  }
}

export { compareCmDates };
