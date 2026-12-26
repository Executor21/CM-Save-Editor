export type NameKind = 'first' | 'second' | 'common';
export type LayoutName = 'v1' | 'v2';
export type Layout = LayoutInfo;
export type Kind = 'i' | 'h' | 'b' | 'B';
export type Scope = 's' | 'p' | 'n' | 'c';
export interface Field { name: string; scope: Scope; kind: Kind; off: number; lo: number; hi: number }
export interface LayoutInfo { size: number; pl_ptr: number; np_ptr: number; pf_ptr: number | null }

export const KNOWN_SIZES: Record<string, number> = {
  "club.dat": 581,
  "nat_club.dat": 581,
  "nation.dat": 290,
  "continent.dat": 198,
  "officials.dat": 43,
  "stadium.dat": 78,
  "staff_comp.dat": 101,
  "city.dat": 56,
  "club_comp.dat": 107,
  "nation_comp.dat": 107,
  "first_names.dat": 60,
  "second_names.dat": 60,
  "common_names.dat": 60,
  "staff_history.dat": 17,
  "staff_comp_history.dat": 58,
  "club_comp_history.dat": 26,
  "nation_comp_history.dat": 26
};
export const NAME_SIZE = 60;
export const CLUB_SIZE = 581;
export const NATION_SIZE = 290;
export const COMP_SIZE = 107;
export const OFFICIAL_SIZE = 43;
export const NP_SIZE = 68;
export const PL_SIZE = 70;
export const PREF_SIZE = 52;
export const USED_FILES = new Set<string>([
  "club.dat",
  "nat_club.dat",
  "nation.dat",
  "first_names.dat",
  "second_names.dat",
  "common_names.dat",
  "club_comp.dat"
]);
export const T_STAFF = 6;
export const T_NONPLAYER = 9;
export const T_PLAYER = 10;
export const T_PREFS = 22;
export const T_NAME: Record<NameKind, number> = { first: 13, second: 14, common: 15 };
export const NAME_FILE: Record<NameKind, string> = { first: "first_names.dat", second: "second_names.dat", common: "common_names.dat" };
export const S_ID = 0;
export const S_FIRST = 4;
export const S_SECOND = 8;
export const S_COMMON = 12;
export const S_DOB = 16;
export const S_YOB = 24;
export const S_NATION1 = 26;
export const S_NATION2 = 30;
export const S_CAPS = 34;
export const S_GOALS = 35;
export const S_NATION_CONTRACTED = 36;
export const S_JOB_NATION = 40;
export const S_CLUB = 57;
export const S_JOB_CLUB = 61;
export const S_JOINED = 62;
export const S_EXPIRY = 70;
export const S_WAGE = 78;
export const S_VALUE = 82;
export const S_HIDDEN = 86;
export const S_SQUAD_TYPE = 94;
export const S_CLASS = 95;
export const S_VALUATION = 96;
export const JOB_PLAYER = 11;
export const LAYOUTS: Record<LayoutName, LayoutInfo> = {
  v1: { size: 157, pl_ptr: 145, np_ptr: 153, pf_ptr: null },
  v2: { size: 110, pl_ptr: 97, pf_ptr: 101, np_ptr: 105 }
};
export const HIDDEN = [
  "adaptability",
  "ambition",
  "determination",
  "loyalty",
  "pressure",
  "professionalism",
  "sportsmanship",
  "temperament"
];
export const P_SQUADNO = 4;
export const P_CA = 5;
export const P_PA = 7;
export const P_HOME = 9;
export const P_CUR = 11;
export const P_WORLD = 13;
export const POSITIONS: [string, number][] = [
  ["gk", 15],
  ["sw", 16],
  ["d", 17],
  ["dm", 18],
  ["m", 19],
  ["am", 20],
  ["st", 21],
  ["wb", 22],
  ["right", 23],
  ["left", 24],
  ["centre", 25],
  ["fr", 26]
];
export const ATTR_NAMES = [
  "acceleration",
  "aggression",
  "agility",
  "anticipation",
  "balance",
  "bravery",
  "consistency",
  "corners",
  "crossing",
  "decisions",
  "dirtiness",
  "dribbling",
  "finishing",
  "flair",
  "freekicks",
  "handling",
  "heading",
  "importantmatches",
  "injuryproneness",
  "jumping",
  "leadership",
  "leftfoot",
  "longshots",
  "marking",
  "movement",
  "naturalfitness",
  "oneonones",
  "pace",
  "passing",
  "penalties",
  "positioning",
  "reflexes",
  "rightfoot",
  "stamina",
  "strength",
  "tackling",
  "teamwork",
  "technique",
  "throwins",
  "versatility",
  "vision",
  "workrate"
];
export const ATTRS: [string, number][] = ATTR_NAMES.map((n: string, i: number) => [n, 27 + i] as [string, number]);
export const NP_CA = 4;
export const NP_PA = 6;
export const NP_HOME = 8;
export const NP_CUR = 10;
export const NP_WORLD = 12;
export const NP_ATTR0 = 14;
export const NP_PREF0 = 35;
export const NP_FORMATION = 67;
/** favourite / disliked clubs and people: in the preferences record (v2) or inside the staff record (v1), six ids each */
export const PREF_CLUBS = 4;
export const PREF_STAFF = 28;
export const V1_PREF_CLUBS = 97;
export const V1_PREF_STAFF = 121;
export const NP_ATTR_NAMES = [
  "attacking",
  "business",
  "coaching",
  "coaching_gks",
  "coaching_technique",
  "directness",
  "discipline",
  "free_roles",
  "interference",
  "judgement",
  "judging_potential",
  "man_handling",
  "marking_np",
  "motivating",
  "offside",
  "patience",
  "physiotherapy",
  "pressing",
  "resources",
  "tactics",
  "youngsters"
];
export const NP_PREF_NAMES = ["pref_gk", "pref_sw", "pref_d", "pref_dm", "pref_m", "pref_am", "pref_st", "pref_wb"];
export const C_NAME = 4;
export const C_SHORT = 56;
export const C_NATION = 83;
export const C_DIV = 87;
export const C_LASTDIV = 91;
export const C_LASTPOS = 95;
export const C_RESDIV = 96;
export const C_PROSTATUS = 100;
export const C_CASH = 101;
export const C_ATT = 115;
export const C_MINATT = 119;
export const C_MAXATT = 123;
export const C_TRAINING = 127;
export const C_REP = 128;
export const C_PLC = 130;
export const C_FAVSTAFF = 155;
export const C_DISSTAFF = 167;
export const ROSTER0 = 191;
export const ROSTER_N = 71;
export const R_CHAIR = 0;
export const R_DIR = 1;
export const R_MAN = 4;
export const R_ASS = 5;
export const R_SQUAD = 6;
export const R_COACH = 56;
export const R_SCOUT = 61;
export const R_PHYSIO = 68;
export const SQUAD_SIZE = 50;
export const N_NAME = 4;
export const N_CLUBS = 134;
export const N_STAFF = 136;
const F = (name: string, scope: Scope, kind: Kind, off: number, lo: number, hi: number): Field => ({ name, scope, kind, off, lo, hi });
export const STAFF_FIELDS: Field[] = [
  F("value", "s", "i", S_VALUE, 0, 2 ** 31 - 1),
  F("wage", "s", "i", S_WAGE, 0, 2 ** 31 - 1),
  F("caps", "s", "B", S_CAPS, 0, 255),
  F("goals", "s", "B", S_GOALS, 0, 255),
  ...HIDDEN.map((n: string, i: number) => F(n, "s", "B", S_HIDDEN + i, 0, 20))
];
export const PLAYER_FIELDS: Field[] = [
  F("squad_number", "p", "b", P_SQUADNO, 0, 99),
  F("ca", "p", "h", P_CA, 0, 200),
  F("pa", "p", "h", P_PA, -2, 200),
  F("home_rep", "p", "h", P_HOME, -1, 200),
  F("current_rep", "p", "h", P_CUR, -1, 200),
  F("world_rep", "p", "h", P_WORLD, -1, 200),
  ...POSITIONS.map(([n, o]: [string, number]) => F(n, "p", "B", o, 0, 20)),
  ...ATTRS.map(([n, o]: [string, number]) => F(n, "p", "B", o, 0, 20))
];
export const NONPLAYER_FIELDS: Field[] = [
  F("ca", "n", "h", NP_CA, -1, 200),
  F("pa", "n", "h", NP_PA, -2, 200),
  F("home_rep", "n", "h", NP_HOME, 0, 200),
  F("current_rep", "n", "h", NP_CUR, -1, 200),
  F("world_rep", "n", "h", NP_WORLD, -1, 200),
  ...NP_ATTR_NAMES.map((n: string, i: number) => F(n, "n", "B", NP_ATTR0 + i, 0, 20)),
  ...NP_PREF_NAMES.map((n: string, i: number) => F(n, "n", "i", NP_PREF0 + 4 * i, -2e9, 2e9)),
  F("formation_preferred", "n", "b", NP_FORMATION, -1, 127)
];
export const CLUB_FIELDS: Field[] = [
  F("last_position", "c", "b", C_LASTPOS, 0, 50),
  F("professional_status", "c", "b", C_PROSTATUS, 0, 3),
  F("cash", "c", "i", C_CASH, -99999999, 149999999),
  F("attendance", "c", "i", C_ATT, 0, 999999999),
  F("min_attendance", "c", "i", C_MINATT, 0, 999999999),
  F("max_attendance", "c", "i", C_MAXATT, 0, 999999999),
  F("training", "c", "b", C_TRAINING, 0, 20),
  F("plc", "c", "b", C_PLC, -1, 0)
];
export const JOB_NAMES: Record<number, string> = {
  1: "Chairman",
  5: "Manager",
  6: "Assistant Manager",
  8: "Coach",
  9: "Scout",
  10: "Physio",
  11: "Player",
  12: "Player/Manager",
  13: "Player/Assistant Manager",
  14: "Player/Reserve Manager",
  15: "Player/Coach"
};
export const STAFF_BASE_COLS = [
  "staff_id",
  "first_name",
  "second_name",
  "common_name",
  "dob",
  "year_of_birth",
  "nation1",
  "nation1_id",
  "nation2",
  "nation2_id",
  "club",
  "club_id",
  "club_job",
  "club_job_name",
  "contract_start",
  "contract_end",
  ...STAFF_FIELDS.map((f: Field) => f.name)
];
export const PLAYER_COLS = [...STAFF_BASE_COLS, ...PLAYER_FIELDS.map((f: Field) => f.name)];
export const NONPLAYER_COLS = [...STAFF_BASE_COLS, ...NONPLAYER_FIELDS.map((f: Field) => f.name)];
export const ALL_STAFF_COLS = [...STAFF_BASE_COLS, "is_player", "is_nonplayer"];
export const CLUB_COLS = [
  "club_id",
  "long_name",
  "short_name",
  "nation",
  "nation_id",
  "division",
  "division_id",
  "last_division",
  "last_division_id",
  "reserve_division",
  "reserve_division_id",
  "reputation",
  ...CLUB_FIELDS.map((f: Field) => f.name)
];
export const READONLY_STAFF = ["first_name", "second_name", "common_name"];
export const ALIASES: Record<string, string> = {
  "first name": "first_name",
  "second name": "second_name",
  "common name": "common_name",
  "contract start": "contract_start",
  "contract end": "contract_end",
  "date joined club": "contract_start",
  "est. value": "value",
  "int caps": "caps",
  "int goals": "goals",
  "center": "centre",
  "right foot": "rightfoot",
  "left foot": "leftfoot",
  "current ability": "ca",
  "potential ability": "pa",
  "world reputation": "world_rep",
  "home reputation": "home_rep",
  "current reputation": "current_rep",
  "squad no.": "squad_number",
  "squad no": "squad_number",
  "club id": "club_id",
  "club long name": "long_name",
  "long name": "long_name",
  "short name": "short_name",
  "division id": "division_id",
  "reserve division id": "reserve_division_id",
  "last division id": "last_division_id",
  "reputation(0-20)": "reputation",
  "min attendance": "min_attendance",
  "max attendance": "max_attendance",
  "last position": "last_position",
  "professional status": "professional_status",
  "staff id": "staff_id",
  "date of birth": "dob",
  "nation 1": "nation1",
  "nation 2": "nation2"
};
export const REP_TABLE = [0, 0, 35e3, 1e5, 15e4, 2e5, 3e5, 35e4, 4e5, 45e4, 475e3, 525e3, 575e3, 625e3, 7e5, 75e4, 775e3, 825e3, 875e3, 95e4, 1e6, 11e5, 12e5, 13e5, 14e5, 15e5, 16e5, 17e5, 18e5, 19e5, 2e6, 21e5, 21e5, 22e5, 22e5, 23e5, 23e5, 24e5, 24e5, 25e5, 25e5, 26e5, 26e5, 27e5, 27e5, 28e5, 28e5, 29e5, 29e5, 3e6, 3e6, 31e5, 31e5, 32e5, 34e5, 35e5, 36e5, 37e5, 39e5, 4e6, 42e5, 42e5, 45e5, 45e5, 47e5, 47e5, 48e5, 5e6, 52e5, 52e5, 54e5, 54e5, 55e5, 58e5, 58e5, 6e6, 6e6, 62e5, 63e5, 65e5, 65e5, 67e5, 67e5, 68e5, 7e6, 7e6, 72e5, 72e5, 75e5, 75e5, 75e5, 8e6, 8e6, 85e5, 85e5, 9e6, 9e6, 95e5, 95e5, 1e7, 1e7, 105e5, 11e6, 12e6, 12e6, 125e5, 13e6, 135e5, 14e6, 145e5, 15e6, 155e5, 16e6, 17e6, 17e6, 175e5, 18e6, 185e5, 19e6, 2e7, 2e7, 21e6, 22e6, 23e6, 24e6, 25e6, 255e5, 27e6, 28e6, 29e6, 3e7, 315e5, 32e6, 33e6, 35e6, 35e6, 36e6, 375e5, 38e6, 4e7, 4e7, 405e5, 42e6, 44e6, 44e6, 45e6, 48e6, 48e6, 48e6, 495e5, 5e7, 52e6, 52e6, 54e6, 54e6, 55e6, 56e6, 6e7, 6e7, 6e7, 6e7, 64e6, 64e6, 64e6, 64e6, 65e6, 7e7, 7e7, 7e7, 7e7, 7e7, 72e6, 72e6, 75e6, 75e6, 75e6, 8e7, 8e7, 8e7, 8e7, 8e7, 81e6, 85e6, 85e6, 9e7, 9e7, 1e8, 1e8, 1e8, 1e8, 1e8, 11e7, 11e7, 11e7, 11e7, 117e6, 12e7, 128e6, 18e7, 18e7, 18e7];
