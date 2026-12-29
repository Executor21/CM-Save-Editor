/*
 * Names for bytes of the save that schema.json leaves as "unknown_*" (or does not describe), found in cm0102.exe 3.9.68
 * and checked on real saves (see the notes at each one). A table is "extended": the same rows and bytes as the core's
 * table, with these extra fields laid over them, so a change through either is the same change.
 */
import { SaveGame, Table, Field, FieldType, RecordLayout } from "../cm0102-core/index";

type Extra = [name: string, offset: number, type: FieldType, count?: number];
const SIZE: Record<string, number> = { text: 26,  u8: 1, s8: 1, s16: 2, u16: 2, s32: 4, u32: 4, link: 4, f32: 4, f64: 8, s64: 8, date: 8 };

/** The non-playing staff attributes of nonplayer.dat +14 (21 bytes, 0-20), in their order (as CM Database Tool) */
export const NP_ATTRIBUTES = ["attacking", "business", "coaching", "coaching_gks", "coaching_technique", "directness", "discipline",
  "free_roles", "interference", "judgement", "judging_potential", "man_handling", "marking_np", "motivating", "offside",
  "patience", "physiotherapy", "pressing", "resources", "tactics", "youngsters"];

/**
 * In a save (not in the database) 8 of them are stored relative to the person's CA as s8, like the players' 18:
 * the game converts them when a new game starts and shows them with non_player_attribute_rating (cm0102.exe 0x544410,
 * the players' formula with the non-player's CA). Checked on the 4 test saves: these 8 hold -95..125, the other 13 0..20.
 */
export const NP_RELATIVE = new Set(["coaching", "coaching_gks", "judgement", "judging_potential", "man_handling", "motivating", "physiotherapy", "tactics"]);

/** Referee attributes, officials.dat +36..+42 (the names of OF_ATTR in cm0102-core; the match code is only known to read 36, 37, 40 and 41) */
export const REF_ATTRIBUTES = ["allowing_flow", "discipline", "important_matches", "pressure", "refereeing", "running_line", "time_keeping"];

export const EXTRAS: Record<string, Extra[]> = {
  // staff +34/+35: international caps and goals (0-255)
  staff: [["caps", 34, "u8"], ["international_goals", 35, "u8"]],
  // player +69: morale 1-20 (cm0102.exe staff_adjust_morale 0x544710 reads [player+0x45])
  player: [["morale", 69, "u8"]],
  non_player: NP_ATTRIBUTES.map((n, i): Extra => [n, 14 + i, NP_RELATIVE.has(n) ? "s8" : "u8"]),
  club: [
    ["last_position", 95, "u8"], ["professional_status", 100, "u8"], ["own_stadium", 109, "u8"], ["attendance", 115, "s32"], ["min_attendance", 119, "s32"],
    ["max_attendance", 123, "s32"], ["training", 127, "u8"], ["plc", 130, "u8"],
    ["liked_staff", 155, "link", 6],   // 3 favoured + 3 disliked staff (as staff_09b)
    ["rival_clubs", 179, "link", 3],
  ],
  nation: [
    ["development", 126, "u8"], ["eu", 127, "u8"], ["importance", 132, "u8"], ["league_standard", 133, "u8"],
    ["reputation", 142, "s16"], ["uefa", 224, "f64", 6],
  ],
  official: [
    ["born", 12, "date"], ["current_ability", 30, "s16"], ["potential_ability", 32, "s16"], ["reputation", 34, "s16"],
    ...REF_ATTRIBUTES.map((n, i): Extra => [n, 36 + i, "u8"]),
  ],
  // staff_comp (awards): short name 56 (as club_comp), reputation 0-20 at 99 (0 in most awards; Graeme Kelly's editor shows it as "Reputation (1-20)")
  staff_comp: [["short_name", 56, "text"], ["reputation", 99, "u8"]],
  // city +51: attraction 0-20 (as CM Database Tool's Cities tab)
  city: [["attraction", 51, "u8"]],
  stadium: [["capacity", 60, "s32"], ["seating", 64, "s32"], ["expansion", 68, "s32"], ["roof", 76, "u8"], ["heating", 77, "u8"]],
};

export function extend(t: Table, extras: Extra[] = EXTRAS[t.name] ?? []): Table {
  if (!extras.length) return t;
  const fields: Field[] = [...t.layout.fields];
  for (const [name, offset, type, count] of extras) {
    if (t.layout.byName.has(name)) continue;
    fields.push({ name, offset, type, size: SIZE[type], count: count ?? 1 });
  }
  const L: RecordLayout = { name: t.layout.name, size: t.layout.size, fields, byName: new Map(fields.map((f) => [f.name, f])) };
  const x = new Table(t.name, L, t.parts);
  x.encoding = t.encoding;
  return x;
}

/**
 * injury.dat starts with one 31-byte record for each staff id (cm0102.exe Injury::load 0x62ab00): +8 fitness and +10
 * match condition (s16, 10000 = 100 %; the shown condition is their product, Injury::get_condition 0x62c590), +14 the
 * current injury (-1: fit). The injury list follows the records; this editor does not change it.
 */
export function fitnessTable(save: SaveGame, staffRows: number): Table | null {
  if (!save.container.has("injury.dat")) return null;
  const bytes = save.container.read("injury.dat");
  if (bytes.length < staffRows * 31) return null;
  const fields: Field[] = [
    { name: "fitness", offset: 8, type: "s16", size: 2, count: 1 },
    { name: "condition", offset: 10, type: "s16", size: 2, count: 1 },
    { name: "injury", offset: 14, type: "s32", size: 4, count: 1 },   // 4 bytes in the exe (0x62c49c, 0x62e809); 0.5 to 1.0 wrote only 2
  ];
  const L: RecordLayout = { name: "fitness", size: 31, fields, byName: new Map(fields.map((f) => [f.name, f])) };
  return new Table("fitness", L, [{ name: "injury.dat", bytes, offset: 0, rows: staffRows, onChange: () => save.container.markChanged("injury.dat") }]);
}

/**
 * The injury list of injury.dat: after the fitness records come a count (u32) and that many 48-byte entries (Injury::load
 * 0x62ab00; add_injury 0x62d250 writes them): +0 the injury type (the id of schema text_files injuries; 0xff: a free slot),
 * +0x20 the date it started, +0x28 / +0x2a the days to full fitness / to light training when it began, +0x2c / +0x2e
 * the days still to go (the game ages them each day; a negative one has passed). A fitness record's `injury` (+14) is
 * the entry's index (-1: fit). The bytes between +1 and +0x1f are not named here and are never changed.
 */
export const INJURY_FREE = 0xff;
export function injuryTable(save: SaveGame, staffRows: number): Table | null {
  if (!save.container.has("injury.dat")) return null;
  const bytes = save.container.read("injury.dat");
  const at = staffRows * 31;
  if (bytes.length < at + 4) return null;
  const count = new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(at, true);
  if (count > 1_000_000 || at + 4 + count * 48 > bytes.length) return null;
  const fields: Field[] = [
    { name: "type", offset: 0, type: "u8", size: 1, count: 1 },
    { name: "start", offset: 0x20, type: "date", size: 8, count: 1 },
    { name: "days_full", offset: 0x28, type: "s16", size: 2, count: 1 },
    { name: "days_light", offset: 0x2a, type: "s16", size: 2, count: 1 },
    { name: "left_full", offset: 0x2c, type: "s16", size: 2, count: 1 },
    { name: "left_light", offset: 0x2e, type: "s16", size: 2, count: 1 },
  ];
  const L: RecordLayout = { name: "injury", size: 48, fields, byName: new Map(fields.map((f) => [f.name, f])) };
  return new Table("injury", L, [{ name: "injury.dat", bytes, offset: at + 4, rows: count, onChange: () => save.container.markChanged("injury.dat") }]);
}

/**
 * awol.dat (AWOL::save 0x418980 / load 0x418670): a u32 count, then one flag byte per staff id (bit 0: AWOL, AWOL::is_player_awol
 * 0x418f60; bit 1: has missed training, AWOL::has_missed_training 0x418ff0), then the lists of absences, missed trainings and
 * fitness incidents (counts u32, records of 12 / 13 / 17 bytes). Only the flag bytes are edited here (see Session "train_willing").
 */
export function awolTable(save: SaveGame, staffRows: number): Table | null {
  if (!save.container.has("awol.dat")) return null;
  const bytes = save.container.read("awol.dat");
  if (bytes.length < 4) return null;
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(0, true);
  if (n > staffRows + 1_000_000 || 4 + n > bytes.length) return null;
  const fields: Field[] = [{ name: "flags", offset: 0, type: "u8", size: 1, count: 1 }];
  const L: RecordLayout = { name: "awol", size: 1, fields, byName: new Map(fields.map((f) => [f.name, f])) };
  return new Table("awol", L, [{ name: "awol.dat", bytes, offset: 4, rows: n, onChange: () => save.container.markChanged("awol.dat") }]);
}
