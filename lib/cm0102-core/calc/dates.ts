/*
 * The date of the game files (schema.json type "date", 8 bytes): day of the year (s16, 0 for 1 January), year (u16),
 * leap (u32, not 0 in a leap year).
 */
import { CMError } from "../errors";

export interface CmDate { day: number; year: number; leap: number }
export interface Ymd { year: number; month: number; day: number }

export function isLeapYear(y: number): boolean { return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0); }

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** The date the record holds, as year / month / day. The month table follows the record's own leap flag, as the
 *  game's does. Returns null for a day outside the year (a field that holds no date). */
export function cmDateToYmd(d: CmDate): Ymd | null {
  const leap = d.leap !== 0;
  let day = d.day;
  if (day < 0 || day > (leap ? 365 : 364)) return null;
  for (let m = 0; m < 12; m++) {
    const n = MONTH_DAYS[m] + (m === 1 && leap ? 1 : 0);
    if (day < n) return { year: d.year, month: m + 1, day: day + 1 };
    day -= n;
  }
  return null;
}

/** The record form of a date. Throws when the day does not exist. */
export function ymdToCmDate(year: number, month: number, day: number): CmDate {
  if (!isValidYmd(year, month, day)) throw new CMError(`${day}/${month}/${year} is not a date`, "date_bad");
  let doy = day - 1;
  for (let m = 0; m < month - 1; m++) doy += MONTH_DAYS[m] + (m === 1 && isLeapYear(year) ? 1 : 0);
  return { day: doy, year, leap: isLeapYear(year) ? 1 : 0 };
}

export function isValidYmd(y: number, m: number, d: number): boolean {
  if (![y, m, d].every(Number.isInteger) || y < 1 || y > 65535 || m < 1 || m > 12 || d < 1) return false;
  return d <= MONTH_DAYS[m - 1] + (m === 2 && isLeapYear(y) ? 1 : 0);
}

/** true when the leap flag agrees with the year and the day lies in it */
export function isConsistentCmDate(d: CmDate): boolean {
  return (d.leap !== 0) === isLeapYear(d.year) && d.day >= 0 && d.day <= (isLeapYear(d.year) ? 365 : 364);
}

/** -1, 0 or 1: the order of two dates (year, then day of the year, as the game compares them) */
export function compareCmDates(a: CmDate, b: CmDate): number {
  return a.year !== b.year ? Math.sign(a.year - b.year) : Math.sign(a.day - b.day);
}

/** "DD/MM/YYYY" (or the order you name), "" when the field holds no date */
export function formatCmDate(d: CmDate, order: "dmy" | "mdy" | "ymd" = "dmy", sep = "/"): string {
  const r = cmDateToYmd(d);
  if (!r) return "";
  const dd = String(r.day).padStart(2, "0"), mm = String(r.month).padStart(2, "0"), yy = String(r.year).padStart(4, "0");
  return order === "dmy" ? [dd, mm, yy].join(sep) : order === "mdy" ? [mm, dd, yy].join(sep) : [yy, mm, dd].join(sep);
}

/** Reads DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY, YYYY-MM-DD and DD.MM.YY (69-99 -> 19xx). */
export function parseDate(text: string): CmDate {
  const s = String(text).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return ymdToCmDate(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/.exec(s);
  if (m) {
    let y = +m[3];
    if (m[3].length === 2) y += y >= 69 ? 1900 : 2000;
    return ymdToCmDate(y, +m[2], +m[1]);
  }
  throw new CMError(`"${s}" is not a date (use DD/MM/YYYY)`, "date_bad");
}

/**
 * Age in whole years on `today`, as the game shows it (database_get_staff_age, cm0102.exe 0x53ab90): the year
 * difference, less one when the birthday (day of the year) comes after today's day of the year; above 127 it is 127.
 * Note: the game compares days of the year, so when one of the two years is a leap year a birthday after
 * 28 February counts one day early or late.
 */
export function ageOn(born: CmDate, today: CmDate): number {
  let age = ((today.year - born.year) << 16) >> 16;
  if (born.day > today.day) age--;
  return age > 127 ? 127 : age;
}
