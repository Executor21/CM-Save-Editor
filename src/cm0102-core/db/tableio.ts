import * as fs from "fs";
import ExcelJS from "exceljs";
import { CMError, replaceFile } from "./binary";
import { ALIASES, HIDDEN, POSITIONS, NP_ATTR_NAMES } from "./schema";
import { Row } from "./rows";
import { InRow } from "./importer";
import { fastReadXlsx } from "./fastxlsx";
import { writeFastXlsx } from "./fastxlsxwrite";

export const DATE_COLS = new Set(["dob", "contract_start", "contract_end"]);
/** ISO (YYYY-MM-DD) -> DD/MM/YYYY; anything else is returned unchanged */
export function dmy(v: string): string { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return m ? `${m[3]}/${m[2]}/${m[1]}` : v; }

/** how the last CSV file was read; the import adds a note when it was not UTF-8 */
export let lastCsvEncoding = "utf-8";
/** UTF-8 (with or without BOM) when valid; otherwise an ANSI file (Excel "CSV") is read as Windows-1253 (Greek) or Windows-1252 (Western), whichever gives more letters of that script */
export function decodeCsv(buf: Buffer): string {
  lastCsvEncoding = "utf-8";
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { /* not UTF-8 */ }
  const greek = new TextDecoder("windows-1253").decode(buf), west = new TextDecoder("windows-1252").decode(buf);
  // a Greek ANSI word read as Windows-1252 is made (almost) only of accented letters (Ðáðáäïðïõëïò); real Western words have only an occasional accent
  const words = west.match(/[A-Za-z\u00c0-\u00ff]{3,}/g) || [];
  const greekWords = words.filter(w => (w.match(/[\u00c0-\u00ff]/g) || []).length / w.length >= 0.7).length;
  if (greekWords > 0 && /[\u0386-\u03ce]/.test(greek)) { lastCsvEncoding = "windows-1253"; return greek; }
  lastCsvEncoding = "windows-1252"; return west;
}
export type Delimiter = ";" | "," | "\t";

function csvEscape(v: string, d: string): string {
  return /["\r\n]/.test(v) || v.includes(d) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function parseCsv(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const nl = text.search(/\r?\n/);
  const first = (nl < 0 ? text : text.slice(0, nl)).replace(/"(?:[^"]|"")*"/g, "");   // separators inside quotes do not count
  const delim = [";", ",", "\t"].map(d => [d, first.split(d).length] as [string, number]).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cur = "", q = false, i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i += 2; continue; } q = false; i++; continue; }
      cur += ch; i++; continue;
    }
    if (ch === '"' && cur === "") { q = true; i++; continue; }
    if (ch === delim) { row.push(cur); cur = ""; i++; continue; }
    if (ch === "\r") { i++; continue; }
    if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; i++; continue; }
    cur += ch; i++;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  if (q) throw new CMError("the CSV file has an unclosed quote");
  return rows;
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) {
    if (isNaN(v.getTime())) throw new CMError("the sheet contains an invalid date cell");
    return v.toISOString().slice(0, 10);
  }
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "string") return v;
  const o = v as any;
  if (o.result !== undefined) return cellText(o.result);
  if (o.richText) return o.richText.map((r: any) => r.text).join("");
  if (o.text !== undefined) return String(o.text);
  if (o.error) throw new CMError(`the sheet contains an Excel error value (${o.error})`);
  return String(v);
}

function normHeader(h: string): string {
  const k = String(h).trim().toLowerCase().split(/\s+/).filter(Boolean).join(" ");
  return ALIASES[k] ?? k.replace(/ /g, "_");
}

/** builds the rows one by one, so that very large sheets do not need two copies in memory */
class RowCollector {
  head: string[] | null = null; rows: InRow[] = [];
  private pool = new Map<string, string>();   // identical cell texts (attribute values, nations, clubs...) share one string: far less memory and GC work
  private intern(v: string): string {
    if (v.length > 24) return v;
    const k = this.pool.get(v); if (k !== undefined) return k;
    this.pool.set(v, v); return v;
  }
  private ctor: (new (v: string[]) => InRow) | null = null;
  add(r: string[]) {
    if (!this.head) { this.head = r.map(normHeader); return; }
    if (!r.some(c => String(c).trim() !== "")) return;
    const head = this.head;
    if (!this.ctor) {
      // rows are built by a generated constructor with constant property names: V8 keeps such objects in "fast mode" (one shared shape, compact) -
      // objects filled by o[name] = ... with ~90 different keys degrade to slow dictionaries (several times the memory and GC time)
      this.ctor = new Function("v", head.map((h, i) => (h ? `this[${JSON.stringify(h)}]=v[${i}];` : "")).join("")) as any;
    }
    const v: string[] = new Array(head.length);
    for (let i = 0; i < head.length; i++) v[i] = head[i] ? this.intern(String(r[i] ?? "").trim()) : "";
    this.rows.push(new this.ctor!(v));
  }
  result(): { cols: string[]; rows: InRow[] } {
    if (!this.head) throw new CMError("the file is empty");
    return { cols: this.head, rows: this.rows };
  }
}

export async function readTable(path: string, onRows?: (n: number) => void): Promise<{ cols: string[]; rows: InRow[] }> {
  lastCsvEncoding = "utf-8";
  const col = new RowCollector();
  if (path.toLowerCase().endsWith(".xlsx")) {
    // fast path: plain XML scan of the first sheet (several times quicker and lighter than ExcelJS); anything unusual falls back to ExcelJS below
    if (!process.env.CM_SLOW_XLSX) try {
      const fast = new RowCollector(); let n = 0, width = 0;
      const ok = await fastReadXlsx(path, cells => {
        if (!width) { if (!cells.some(v => v.trim() !== "")) return; width = cells.length; }
        while (cells.length < width) cells.push("");
        fast.add(cells); if (++n % 3000 === 0) onRows?.(n);
      });
      if (ok) return fast.result();
    } catch (e) { if (e instanceof CMError) throw e; /* fall back */ }
    // streaming reader: works for sheets with hundreds of thousands of rows
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(path, { sharedStrings: "cache", styles: "cache", hyperlinks: "ignore", worksheets: "emit", entries: "emit" });
    let width = 0, found = false;
    for await (const ws of reader as any) {
      found = true;
      for await (const row of ws) {
        const vals = row.values as any[];
        if (!width) {
          if (!vals.some((v: any) => v !== null && v !== undefined && String(v).trim() !== "")) continue;
          width = vals.length - 1;
        }
        const r: string[] = [];
        for (let c = 1; c <= width; c++) r.push(cellText(vals[c]));
        col.add(r);
        if (col.rows.length % 3000 === 0) onRows?.(col.rows.length);
      }
      break;                                   // first sheet only
    }
    if (!found) throw new CMError("the workbook has no sheets");
    return col.result();
  }
  for (const r of parseCsv(decodeCsv(fs.readFileSync(path)))) col.add(r);
  return col.result();
}

export interface ColGroup { key: string; color: string; level: number }
const G = (key: string, color: string, level = 0): ColGroup => ({ key, color, level });
const TECH = new Set(["corners", "crossing", "dribbling", "finishing", "freekicks", "heading", "leftfoot", "longshots", "marking", "passing", "penalties", "rightfoot", "tackling", "technique", "throwins"]);
const MENTAL = new Set(["aggression", "anticipation", "bravery", "consistency", "decisions", "dirtiness", "flair", "importantmatches", "leadership", "movement", "positioning", "teamwork", "versatility", "vision", "workrate"]);
const PHYS = new Set(["acceleration", "agility", "balance", "injuryproneness", "jumping", "naturalfitness", "pace", "stamina", "strength"]);
const GK = new Set(["handling", "oneonones", "reflexes"]);
const HIDDEN_SET = new Set(HIDDEN), POS_SET = new Set(POSITIONS.map(x => x[0])), NP_SET = new Set(NP_ATTR_NAMES);
/** which block of columns a column belongs to (header colour + Excel outline level, so blocks can be collapsed) */
export function groupOf(c: string): ColGroup {
  if (["_row", "_status", "_problems"].includes(c)) return G("check", "FFB03A2E");
  if (["staff_id", "first_name", "second_name", "common_name", "dob", "year_of_birth"].includes(c)) return G("identity", "FF1F3A5F");
  if (c.startsWith("nation")) return G("nationality", "FF2F5D8A");
  if (["club", "club_id", "club_job", "club_job_name", "contract_start", "contract_end", "value", "wage", "caps", "goals", "squad_number", "classification"].includes(c)) return G("club", "FF2E6B4F");
  if (["ca", "pa", "home_rep", "current_rep", "world_rep"].includes(c)) return G("rating", "FF7A5C1F");
  if (HIDDEN_SET.has(c)) return G("hidden", "FF5E3A73", 1);
  if (POS_SET.has(c)) return G("positions", "FF8A3B3B", 1);
  if (GK.has(c)) return G("goalkeeping", "FF3B6F8A", 1);
  if (TECH.has(c)) return G("technical", "FF2F6F6F", 1);
  if (MENTAL.has(c)) return G("mental", "FF6F5A2F", 1);
  if (PHYS.has(c)) return G("physical", "FF4F6F2F", 1);
  if (NP_SET.has(c)) return G("staffratings", "FF2F5F7F", 1);
  if (c.startsWith("model_") || c === "formation") return G("model", "FF5A5A5A", 1);
  return G("other", "FF3A4660");
}

export interface RowStyle { fill?: string; cells?: Set<string> }
export interface WriteOptions { onProgress?: (done: number, total: number) => void; rowStyle?: (index: number) => RowStyle | undefined; sheets?: { name: string; cols: string[]; rows: Row[] }[] }

export async function writeTable(path: string, cols: string[], rows: Row[], delimiter: Delimiter = ";", sheetName = "Data", opts: WriteOptions = {}): Promise<void> {
  const total = rows.length;
  if (path.toLowerCase().endsWith(".xlsx")) {
    const tmp = path + ".tmp";
    if (!process.env.CM_SLOW_XLSX) {
      const groups = cols.map(groupOf);
      const toRow = (r: Row) => {
        const o: Record<string, any> = {};
        for (const c of cols) {
          const v = r[c];
          if (v === undefined || v === "") continue;
          o[c] = DATE_COLS.has(c) && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10))) : v;
        }
        return o;
      };
      function* conv(rs: Row[]) { for (const r of rs) yield toRow(r); }
      const sheetsOut = [{ name: sheetName, cols, headerColors: groups.map(g => g.color), levels: groups.map(g => g.level), widths: cols.map(c => Math.max(8, Math.min(28, c.length + 3))), dateCols: DATE_COLS, freezeX: cols.includes("staff_id") ? 1 : 0, filter: true, rows: conv(rows), rowFill: opts.rowStyle, onProgress: (k: number) => opts.onProgress?.(k, total) } as any];
      for (const extra of opts.sheets ?? []) sheetsOut.push({ name: extra.name, cols: extra.cols, widths: extra.cols.map(() => 60), boldHeader: true, rows: extra.rows } as any);
      await writeFastXlsx(tmp, sheetsOut);
      replaceFile(tmp, path);
      opts.onProgress?.(total, total);
      return;
    }
    // streaming writer: rows go to disk as they are produced
    const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: tmp, useStyles: true, useSharedStrings: false });
    wb.creator = "CM Database Tool";
    const groups = cols.map(groupOf);
    const ws = wb.addWorksheet(sheetName, { views: [{ state: "frozen", xSplit: cols.includes("staff_id") ? 1 : 0, ySplit: 1 }], properties: { outlineLevelCol: 1 } as any });
    ws.columns = cols.map((c, i) => ({ key: c, width: Math.max(8, Math.min(28, c.length + 3)), outlineLevel: groups[i].level, style: DATE_COLS.has(c) ? { numFmt: "dd/mm/yyyy" } : {} }));
    const head = ws.addRow(cols);
    cols.forEach((_c, i) => {
      const cell = head.getCell(i + 1);
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: groups[i].color } };
      cell.alignment = { horizontal: "center" };
    });
    head.commit();
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    let n = 0;
    for (const r of rows) {
      const vals = cols.map(c => {
        const v = r[c];
        if (v === undefined || v === "") return null;
        if (DATE_COLS.has(c) && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
          const [y, m, d] = v.split("-").map(Number);
          return new Date(Date.UTC(y, m - 1, d));
        }
        return v;
      });
      const row = ws.addRow(vals);
      const st = opts.rowStyle?.(n);
      if (st) cols.forEach((c, i) => {
        const color = st.cells?.has(c) ? "FFFF9C9C" : st.fill;
        if (color) row.getCell(i + 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: color } };
      });
      row.commit();
      if (++n % 2000 === 0) opts.onProgress?.(n, total);
    }
    await ws.commit();
    for (const extra of opts.sheets ?? []) {
      const w2 = wb.addWorksheet(extra.name);
      w2.columns = extra.cols.map(c => ({ key: c, width: 60 }));
      const h2 = w2.addRow(extra.cols); h2.font = { bold: true }; h2.commit();
      for (const r of extra.rows) w2.addRow(extra.cols.map(c => r[c] ?? null)).commit();
      await w2.commit();
    }
    await wb.commit();
    replaceFile(tmp, path);
    opts.onProgress?.(total, total);
    return;
  }
  const lines = [cols.map(c => csvEscape(c, delimiter)).join(delimiter)];
  let k = 0;
  for (const r of rows) { lines.push(cols.map(c => csvEscape(DATE_COLS.has(c) ? dmy(String(r[c] ?? "")) : String(r[c] ?? ""), delimiter)).join(delimiter)); if (++k % 5000 === 0) opts.onProgress?.(k, total); }
  const tmp = path + ".tmp";
  fs.writeFileSync(tmp, "\ufeff" + lines.join("\r\n") + "\r\n", "utf8");
  replaceFile(tmp, path);
}
