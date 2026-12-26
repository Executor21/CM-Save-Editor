/*
 * Broken links of a saved game: numbers of other records that lead nowhere or to the wrong kind of record. The places come from the one
 * map of the shared library (cm0102-core db/links.ts), the same that CM Database Tool uses. A save keeps its tables with the same records
 * as a database, and the game turns the numbers into addresses with the same function when it loads either (0x5315a0, called by
 * load_database 0x528540), so what it does with a number past the end of a table is the same too.
 *
 * What differs in a save, and is therefore not reported here:
 *  - the lists of people of a club may hold numbers past the last person: the game's own virtual players (see Session.validate);
 *  - nation_comp_history.dat: the game sorts all histories together and cuts the last rows off for this file, so it holds clubs too.
 * The favourite and disliked clubs and people (Preferences.dat) are checked by Session.validate, with their repeats.
 */
import { SaveGame, Table, CMError } from "../cm0102-core/index";
import { TABLES, staffPlaces, NP_PLACES, type Place, type Target, type LinkEffect } from "../cm0102-core/db/links";
import { findShift, type LinkShift } from "../cm0102-core/db/linkcheck";
import type { TableKey } from "./session";

/** what the game does with the number: LinkEffect of the library, "wrong" = a record of the wrong kind, "unknown" = not examined */
export type SaveLinkEffect = LinkEffect | "wrong" | "unknown";
export interface SaveLink {
  t: TableKey; row: number; field: string; index?: number;
  /** the name of the place in the map, for the window: "club.stadium" */ place: string;
  value: number; /** records of the table it points to */ limit: number;
  effect: SaveLinkEffect;
  /** the record can do without it: the fix sets it to "none" */ fixable: boolean;
}
export type SaveShift = Omit<LinkShift, "field"> & { field: "official.city" | "club.second_stadium" };

const KEYS: Record<string, TableKey> = {
  club: "club", nat_club: "club", nation: "nation", stadium: "stadium", official: "official", award: "staff_comp", comp: "club_comp", nat_comp: "club_comp",
  comp_history: "comp_history", nat_comp_history: "comp_history", city: "city",
};
const TARGETS: Record<Exclude<Target, "club" | "staff">, string> = {
  stadium: "stadium", city: "city", nation: "nation", continent: "continent", colour: "colour", comp: "club_comp", award: "staff_comp", player: "player",
  non_player: "non_player", preferences: "preferences", first_name: "first_name", second_name: "second_name", common_name: "common_name",
};
/** numbers past the last person are normal here */
const VIRTUAL = new Set(["club_list", "selected"]);

/** The field of a table that holds the link at this byte of the record (the last one that fits: the editor's own names come after the schema's) */
function fieldAt(t: Table, at: number): { field: string; index?: number } {
  for (let i = t.layout.fields.length - 1; i >= 0; i--) {
    const f = t.layout.fields[i], d = at - f.offset;
    if (f.type === "link" && d >= 0 && d < f.count * 4 && d % 4 === 0) return { field: f.name, index: f.count > 1 ? d / 4 : undefined };
  }
  throw new CMError(`${t.name}: no link at byte ${at}`, "field");
}

export function saveLinks(save: SaveGame, tableOf: (t: TableKey) => Table | null): SaveLink[] {
  const names = new Set(save.tableNames()), out: SaveLink[] = [];
  // a table that the save does not have gives NaN: nothing is past its end
  const count = (n: string) => (names.has(n) ? save.table(n).length : NaN);
  const limit = { club: count("club"), staff: count("staff"), ...Object.fromEntries(Object.entries(TARGETS).map(([k, n]) => [k, count(n)])) } as Record<Target, number>;
  const scan = (key: string, t: TableKey, file: string, places: Place[]) => {
    const T = tableOf(t);
    if (!T) return;
    let start = 0;
    for (const part of T.parts) {
      if (part.name === file) for (const p of places) {
        if (VIRTUAL.has(p.label)) continue;
        const { field, index } = fieldAt(T, p.at);
        for (let i = 0; i < part.rows; i++) {
          const value = T.get(start + i, field, index) as number;
          if (value >= limit[p.target]) out.push({ t, row: start + i, field, index, place: `${key}.${p.label}`, value, limit: limit[p.target], effect: p.effect, fixable: !p.need });
        }
      }
      start += part.rows;
    }
  };
  for (const t of TABLES) if (KEYS[t.key]) scan(t.key, KEYS[t.key], t.file, t.places);
  scan("person", "staff", "staff.dat", staffPlaces("v2"));   // a save holds the people in the short form of staff.dat
  scan("person", "non_player", "nonplayer.dat", NP_PLACES);
  // the contracts and the finances: only a save has them
  const own = (t: TableKey, field: string, target: Target) => {
    const T = tableOf(t);
    if (T) for (let r = 0; r < T.length; r++) {
      const value = T.get(r, field) as number;
      if (value >= limit[target]) out.push({ t, row: r, field, place: `${t}.${field}`, value, limit: limit[target], effect: "unknown", fixable: false });
    }
  };
  own("contract", "staff", "staff"); own("contract", "club", "club"); own("finance", "club", "club");
  // a national team where a club belongs, and the other way round
  const S = tableOf("staff")!, C = tableOf("club")!, clubs = C.parts[0].rows;
  for (let r = 0; r < S.length; r++) {
    const c = S.get(r, "club") as number, n = S.get(r, "national_club") as number;
    if (c >= clubs && c < C.length) out.push({ t: "staff", row: r, field: "club", place: "person.club", value: c, limit: clubs, effect: "wrong", fixable: false });
    if (n >= 0 && n < clubs) out.push({ t: "staff", row: r, field: "national_club", place: "person.national_team", value: n, limit: clubs, effect: "wrong", fixable: false });
  }
  return out;
}

/** The database of the game was damaged by a deletion of CM Database Builder up to 2.9 (see findShift in the library): the links are a row off */
export function saveShifts(tableOf: (t: TableKey) => Table | null): SaveShift[] {
  const city = tableOf("city"), stadium = tableOf("stadium"), club = tableOf("club"), official = tableOf("official"), out: SaveShift[] = [];
  if (!city || !stadium || !club) return out;
  const cityNation = (c: number) => (c >= 0 && c < city.length ? city.get(c, "nation") as number : -1);
  const stadiumNation = (s: number) => (s >= 0 && s < stadium.length ? cityNation(stadium.get(s, "city") as number) : -1);
  const fits = (a: number, b: number) => (a < 0 || b < 0 ? null : a === b);
  const all = (n: number, get: (i: number) => number) => Array.from({ length: n }, (_, i) => get(i));
  if (official) {
    const s = findShift(all(official.length, (i) => official.get(i, "city")), (i, id) => fits(official.get(i, "nation"), cityNation(id)));
    if (s) out.push({ field: "official.city", ...s });
  }
  const second = club.layout.fields.find((f) => f.offset === 110 && f.type === "link");
  if (second) {
    const s = findShift(all(club.parts[0].rows, (i) => club.get(i, second.name)), (i, id) => fits(club.get(i, "nation"), stadiumNation(id)));
    if (s) out.push({ field: "club.second_stadium", ...s });
  }
  return out;
}
