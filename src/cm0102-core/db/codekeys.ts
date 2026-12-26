// The 17 names that the CM 01/02 Bosman Edition 0.8.10 schema.json lists in needed_names with the reason "code": the game
// finds the record by name and its code uses it ("The load shows no box without it, but the code that uses it can fail").
// The schema holds only hashes (first 16 hex digits of SHA-256 of the lower-cased windows-1252 name); the names are the
// ones CM Start Year 1.9 matched against the texts of cm0102.exe (data/names.json "code"). Each entry is one key of the
// game: its names are alternatives. The 1,263 "load" names are in gamekeys.ts (KEY_SLOTS).
import type { KeyKind } from "./rules";
export const CODE_SLOTS: [KeyKind, string[]][] = [
  ["club", ["Godoy Cruz de Mendoza", "Godoy Cruz Antonio Tomba"]], ["club", ["Elgin City"]], ["club", ["Peterhead"]],
  ["club", ["C.P. Mérida"]], ["club", ["C.P. Mérida B", "C.P. Mérida Promesas"]],
  ["comp", ["Northern Irish Group A"]], ["comp", ["Northern Irish Group B"]], ["comp", ["Northern Irish Group C"]], ["comp", ["Northern Irish Group D"]],
  ["comp", ["turkish football writers' association cup", "turkish sports writers' association cup"]],
  ["award", ["Belgian First Division Player of the Year"]], ["award", ["Belgian Second Division Player of the Year"]],
  ["colour", ["Red 4"]], ["colour", ["Green 5"]], ["colour", ["Cyan 1"]], ["colour", ["Cyan 2"]], ["colour", ["Amber"]],
];
