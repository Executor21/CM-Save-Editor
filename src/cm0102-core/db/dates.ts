import { CMError } from "./binary";
import { isLeapYear, cmDateToYmd, ymdToCmDate, isValidYmd } from "../calc/dates";

export const isLeap = isLeapYear;

export function iso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Same logic as the Transfer Tool (Date::validate + Date::get). "" = no date. */
export function dateGet(buf: Buffer, off: number): string {
  let day = buf.readInt16LE(off);
  const year = buf.readInt16LE(off + 2);
  let leap = buf.readInt32LE(off + 4);
  if (year <= 1900 || year > 9000) return "";
  if (leap < 0 || leap > 1) leap = 0;
  if (leap === 1 && !isLeap(year)) {
    leap = 0;
    if (day > 58) day -= 1;
  } else if (leap === 0 && isLeap(year)) {
    leap = 1;
    if (day > 58) day += 1;
  }
  day = Math.max(0, Math.min(day, leap ? 365 : 364));
  const r = cmDateToYmd({ day, year, leap })!;  // the day is inside the year and the flag agrees with it: always a date
  return iso(r.year, r.month, r.day);
}

export function dayOfYear(y: number, m: number, d: number): number {
  return ymdToCmDate(y, m, d).day;
}

export function dateSet(buf: Buffer, off: number, isoDate: string): void {
  const [y, m, d] = isoDate.split("-").map(Number);
  buf.writeInt16LE(dayOfYear(y, m, d), off);
  buf.writeInt16LE(y, off + 2);
  buf.writeInt32LE(isLeap(y) ? 1 : 0, off + 4);
}

export function validParts(y: number, m: number, d: number): boolean {
  return y >= 100 && y <= 9999 && isValidYmd(y, m, d);   // (years below 100 never were dates here)
}

/** Accepts YYYY-MM-DD, DD.MM.YYYY, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YY. Returns ISO. */
export function parseDate(input: string): string {
  const s = String(input).trim();
  if (/^\d{5}(\.0+)?$/.test(s) && +s >= 10000 && +s <= 80000) {
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400000); // Excel serial date
    return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  let y: number, mo: number, d: number;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  else if ((m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2})$/.exec(s))) { d = +m[1]; mo = +m[2]; y = +m[3]; y += y >= 69 ? 1900 : 2000; }
  else throw new CMError(`bad date "${s}" (use DD/MM/YYYY)`);
  if (!validParts(y, mo, d)) throw new CMError(`bad date "${s}" (that day does not exist)`);
  return iso(y, mo, d);
}
