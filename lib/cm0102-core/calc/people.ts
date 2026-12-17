/*
 * Helpers over the staff, player and name tables that a save and a database share (schema.json names).
 */
import { Table } from "../table";
import { CmDate, ageOn } from "./dates";
import { RatingContext } from "./ratings";

export interface Tables { table(name: string): Table }

/** "Common" or "First Second", as the game shows a name */
export function staffName(t: Tables, staffRow: number, order: "first second" | "second, first" = "first second"): string {
  const staff = t.table("staff");
  const nameOf = (field: string, table: string) => {
    const nt = t.table(table);
    const r = staff.link(staffRow, field, nt);
    return r < 0 ? "" : (nt.get(r, "name") as string);
  };
  const common = nameOf("common_name", "common_name");
  if (common) return common;
  const first = nameOf("first_name", "first_name"), second = nameOf("second_name", "second_name");
  if (order === "second, first") return first && second ? `${second}, ${first}` : second || first;
  return `${first} ${second}`.trim();
}

/** The player row of a staff row, or -1 */
export function playerRowOf(t: Tables, staffRow: number): number {
  return t.table("staff").link(staffRow, "player", t.table("player"));
}

/** The age of a staff member on a date (the game's rule, dates.ts ageOn) */
export function staffAge(t: Tables, staffRow: number, today: CmDate): number {
  return ageOn(t.table("staff").get(staffRow, "born") as CmDate, today);
}

/** What the rating functions need of a player row */
export function ratingContext(players: Table, playerRow: number): RatingContext {
  return { currentAbility: players.get(playerRow, "current_ability"), goalkeeper: players.get(playerRow, "goalkeeper") };
}
