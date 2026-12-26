// Import History: winners, runners-up and thirds of competitions, and the winners of awards, from an Excel / CSV file into the three history files.
//
// What it must not break (Knowledge file, section 34):
//  - The history is input of the game. The newest row of a competition gives the clubs of the Super Cups and of continental cups, so the last holder has to
//    be right. With `start` empty the newest row of every competition stays as it is and only years up to it are filled in. With a start year everything
//    after the last season before that start goes, and the newest row that is left is the last holder.
//  - Some competitions hold the FIRST year of the season (Greece, Turkey) and some databases hold all years moved. Nothing is "corrected": the program
//    compares the winners of the database with those of the file, finds how far the years of each competition are moved, and writes new rows in the same way.
//  - A row needs a club or national team of the database. People need only their names, so winners of awards who are not in the database can be added
//    (a name row without a nation: it must not take the names of a nation away from its new players, see Database.getName).
import * as fs from "fs";
import * as path from "path";
import * as ExcelJS from "exceljs";
import { CMError, norm, loose } from "./binary";
import { Database, readJournal } from "./database";
import { decodeText, canEncodeCp } from "./text";
import { readTable } from "./tableio";
import { wakeClub } from "./oldclubs";
import { fixHistoryWinners, historyKeyProblems } from "./loadchecks";
import * as S from "./schema";

const CH = 26, SH = 58, SC = 101, NATION = S.NATION_SIZE, COMP = S.COMP_SIZE;
const FILES = { club: "club_comp_history.dat", nation: "nation_comp_history.dat", award: "staff_comp_history.dat" } as const, TID = { club: 19, nation: 20, award: 18 } as const;
type Kind = keyof typeof FILES;

export interface HistoryArgs {
  /** year in which the game starts: later seasons go, earlier ones are filled in. Empty: the last holders stay and only the years before them are filled in */ start?: number;
  /** also put rows right that say something else than the file (only rows that the file marks as checked, or all when it marks none) */ correct?: boolean;
  /** leave out rows that the file marks as not confirmed by a second source */ onlyChecked?: boolean;
  /** default: both */ competitions?: boolean; awards?: boolean;
}
export interface HistoryLine { name: string; kind: Kind; /** years moved: stored = real + shift */ shift: number; /** how a year is stored, "1980-81 = 1980" */ stored: string; added: number; filled: number; corrected: number; removed: number; before: string; after: string; changed: boolean }
export interface HistoryPlan {
  lines: HistoryLine[]; added: number; filled: number; corrected: number; removed: number; people: number; linked: number;
  /** clubs and teams of the file that the database does not have, with the number of rows that were left out for them */ missing: { name: string; rows: number; competition: string }[];
  /** competitions and awards of the file that the database does not have */ unknown: string[];
  /** competitions whose rows do not match those of the file: nothing was taken from it */ skipped: string[];
  /** last holders that the database does not have, and who is the last one instead */ holders: { competition: string; wanted: string; year: number; instead: string }[];
  /** clubs without a nation (the game keeps old clubs so) that are the last winners or runners-up now: they get the nation of the competition */ woken: { club: string; nation: string; competition: string }[]; notes: string[];
}

// ---------------------------------------------------------------- the file
export interface FileRow { name: string; year: number; /** written as a season, "1981-82": year is the second one */ season: boolean; who: string[]; points: number[]; host: string; /** 1 confirmed, 0 not marked, -1 not confirmed or doubtful */ check: number }
export interface FileData { comps: FileRow[]; awards: FileRow[]; marked: boolean; /** rows of a list of known faults (competition|real year): only those are put right when the file has such a list */ faults: Set<string> | null; /** rows whose year cannot be read */ bad: string[] }
const plain = (s: string) => norm(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ς/g, "σ").trim();
const HEAD: [string, RegExp][] = [["comp", /^(διοργανωση|competition)\b|^διοργανωση/], ["award", /^(βραβειο|award)/], ["year", /^(ετοσ|περιοδοσ|year|season|year or season)$/], ["w0", /^(1οσ|1st|first|winner)$/], ["w1", /^(2οσ|2nd|second|runner-?\s?up)$/], ["w2", /^(3οσ|3rd|third)$/], ["host", /^(διοργανωτησ|host)$/], ["check", /^(ελεγχοσ|check(ed)?)$/], ["points", /^(βαθμοι|points|votes)( .*)?$/]];
/** "1980", or a season: "1981-82", "1981/82", "1981-1982", "81-82". Excel makes a date of "2001-02" when the cell is not text: that is read too */
export function readSeason(t: string): { year: number; season: boolean } | null {
  t = t.trim(); if (/^\d{4}$/.test(t)) return { year: Number(t), season: false };
  const m = /^(\d{4}|\d{2})\s*[-–\/]\s*(\d{4}|\d{2})(?:-01)?$/.exec(t); if (!m) return null;
  const first = m[1].length === 4 ? Number(m[1]) : (Number(m[1]) > 30 ? 1900 : 2000) + Number(m[1]), next = first + 1; return Number(m[2]) === (m[2].length === 4 ? next : next % 100) ? { year: next, season: true } : null;
}
function takeSheet(rows: string[][], out: FileData): boolean {
  const h = rows.findIndex(r => r.some(c => c.trim())); if (h < 0) return false;
  const at: Record<string, number> = {}, pts = [-1, -1, -1]; let last = -1;
  rows[h].forEach((c, i) => { const k = HEAD.find(([, re]) => re.test(plain(c)))?.[0]; if (!k) return; if (k === "points") { if (last >= 0) pts[last] = i; return; } if (!(k in at)) at[k] = i; if (/^w\d/.test(k)) last = Number(k[1]); });
  // a list of known faults: competition, real year, how sure
  const real = rows[h].findIndex(c => /^(πραγματικο ετοσ|real year)$/.test(plain(c))), sure = rows[h].findIndex(c => /^(βεβαιοτητα|certain)/.test(plain(c)));
  if ("comp" in at && real >= 0 && !("w0" in at)) { out.faults ??= new Set(); for (const r of rows.slice(h + 1)) { const y = Number(r[real]); if (Number.isInteger(y) && y > 1800 && (sure < 0 || /^(βεβαιο|yes|certain)/.test(plain(String(r[sure] ?? ""))))) out.faults.add(norm(String(r[at.comp] ?? "")) + "|" + y); } return false; }
  const award = !("comp" in at); if (!("year" in at) || !("w0" in at) || (award && !("award" in at))) return false;
  const cell = (r: string[], i: number | undefined) => (i === undefined || i < 0 ? "" : String(r[i] ?? "").trim()), name = award ? at.award : at.comp;
  for (const r of rows.slice(h + 1)) {
    const n = cell(r, name), when = readSeason(cell(r, at.year)), y = when?.year ?? 0; if (/^(not (awarded|held|played|completed)|no (winner|competition)|abandoned|cancelled|δεν )/i.test(cell(r, at.w0))) continue; if (!n) continue; if (!when || y < 1850 || y > 2100) { out.bad.push(`${n}: ${cell(r, at.year) || "-"}`); continue; }
    const c = plain(cell(r, at.check)); if (c) out.marked = true;
    const check = !c ? 0 : /^(επιβεβαιωθηκε|διορθωθηκε|προστεθηκε|confirmed|corrected|added|yes|ναι)/.test(c) ? 1 : /^(μονο στη|ελεγξτε|unconfirmed|only|no\b|οχι)/.test(c) ? -1 : 0;
    (award ? out.awards : out.comps).push({ name: n, year: y, season: when.season, who: [0, 1, 2].map(k => cell(r, at["w" + k])), points: pts.map(i => { const v = Number(cell(r, i)); return cell(r, i) && Number.isInteger(v) && Math.abs(v) <= 1000000 ? v : 0; }), host: cell(r, at.host), check });
  }
  return true;
}
const text = (v: any): string => (v === null || v === undefined ? "" : typeof v === "object" ? (Array.isArray(v.richText) ? v.richText.map((x: any) => x.text).join("") : v instanceof Date ? v.toISOString().slice(0, 10) : String(v.result ?? v.text ?? "")) : String(v));
export async function readHistoryFile(file: string): Promise<FileData> {
  const out: FileData = { comps: [], awards: [], marked: false, faults: null, bad: [] }; let ok = false;
  if (/\.xlsx$/i.test(file)) {
    const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(file);
    for (const ws of wb.worksheets) { const rows: string[][] = []; ws.eachRow(r => { const v = r.values as any[]; rows.push(Array.from({ length: Math.max(0, v.length - 1) }, (_, i) => text(v[i + 1]))); }); if (takeSheet(rows, out)) ok = true; }
  } else { const t = await readTable(file); ok = takeSheet([t.cols, ...t.rows.map(r => t.cols.map(c => String(r[c] ?? "")))], out); }
  if (!ok) throw new CMError('the file has no list of winners: the first row needs the columns "Competition" (or "Award"), "Year" and "1st"');
  if (!out.comps.length && !out.awards.length) throw new CMError("there are no data rows in the file");
  return out;
}

// ---------------------------------------------------------------- years
/** leagues that are played from spring to autumn, and cups that are decided in the second half of the year: when a game starts in July their season is still open */
const CALENDAR = new Set(["sweden", "norway", "finland", "iceland", "faroe islands", "russia", "soviet union", "belarus", "estonia", "latvia", "lithuania", "kazakhstan", "japan", "south korea", "china pr", "united states", "canada", "brazil", "chile", "peru", "ecuador", "colombia", "bolivia", "paraguay", "uruguay", "venezuela"]);
export function openAtStart(name: string, nation: string): boolean {
  return CALENDAR.has(norm(nation)) || /\b(super ?cup|supercup|shield|intercontinental|world club|club world|mercosur|merconorte|libertadores|african|arab|afro-asian|asian games|recopa|sudamericana)\b/i.test(name);
}
const GENERIC = new Set(["fc", "afc", "cf", "fk", "sfc"]), COMMON = new Set(["club", "clube", "sport", "sports", "sporting", "football", "futbol", "futebol", "deportivo", "atletico", "athletic", "city", "town", "united", "real", "association", "associacao", "esporte", "fotball", "calcio", "union", "racing"]);
const words = (s: string): string[] => norm(s).replace(/\b(football club|futebol clube|club de futbol|futbol club)\b/g, " ").split(/[^a-z0-9à-ÿ]+/).filter(w => w && !GENERIC.has(w) && !/^1[89]\d\d$/.test(w));
/** the same name in another spelling: the words without FC and a year of foundation */
const bare = (s: string) => words(s).sort().join(" ");
/** 1 the same, 0.6 a word that says something is in both ("Ajax" - "Ajax Amsterdam"), 0 nothing */
const alike = (a: string, b: string): number => { if (!a || !b) return 0; if (loose(a) === loose(b)) return 1; const x = new Set(words(a)); const w = words(b); return w.some(t => t.length >= 3 && !COMMON.has(t) && x.has(t)) || (!!w.length && w.join(" ") === [...x].join(" ")) ? 0.6 : 0; };
/** how far the years of the database are moved against the file: the move with which most winners and runners-up are the same (null: too little to tell) */
function findShift(db: Map<number, string[]>, file: Map<number, string[]>): number | null {
  const score = new Map<number, [number, number]>(), memo = new Map<string, number>(), like = (a: string, b: string) => { const k = a + "\n" + b; let v = memo.get(k); if (v === undefined) memo.set(k, (v = alike(a, b))); return v; };
  for (const [y, d] of db) for (const [r, f] of file) { const s = y - r; if (Math.abs(s) > 60) continue; const v = score.get(s) ?? [0, 0]; v[0] += like(d[0], f[0]) + (d[1] && f[1] ? like(d[1], f[1]) : 0); v[1] += (d[0] && f[0] ? 1 : 0) + (d[1] && f[1] ? 1 : 0); score.set(s, v); }
  const l = [...score].sort((x, y) => y[1][0] - x[1][0] || Math.abs(x[0]) - Math.abs(y[0])); if (!l.length) return null;
  const [s, [n, of]] = l[0]; return n >= 1.8 && n >= 0.4 * of && (l.length < 2 || n > l[1][1][0]) ? s : null;
}

// ---------------------------------------------------------------- the plan
interface Row { comp: number; year: number; buf: Buffer; isNew?: boolean }
interface Work { plan: HistoryPlan; out: Map<Kind, Buffer>; db: Database }
const read = (dir: string, f: string) => { const p = path.join(dir, f); return fs.existsSync(p) ? fs.readFileSync(p) : Buffer.alloc(0); };
/** letters that the game's text does not have lose their accent; what is still unknown goes */
const fit = (s: string): string => { let t = ""; for (const ch of s.normalize("NFC")) { if (canEncodeCp(ch.codePointAt(0)!)) t += ch; else for (const x of (({ ł: "l", Ł: "L", đ: "d", Đ: "D", ı: "i", ħ: "h" }) as Record<string, string>)[ch] ?? ch.normalize("NFD")) if (canEncodeCp(x.codePointAt(0)!)) t += x; } return t.replace(/\s+/g, " ").trim().slice(0, 50); };

function build(dir: string, data: FileData, a: HistoryArgs): Work {
  const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`);
  const db = new Database(dir); if (db.problems.length) throw new CMError("the database has problems: " + db.problems.join("; "));
  if (a.start !== undefined && !(Number.isInteger(a.start) && a.start >= 1900 && a.start <= 2100)) throw new CMError("the start year must be a whole number 1900-2100");
  const plan: HistoryPlan = { lines: [], added: 0, filled: 0, corrected: 0, removed: 0, people: 0, linked: 0, missing: [], unknown: [], skipped: [], holders: [], woken: [], notes: [] }, out = new Map<Kind, Buffer>();
  const cc = read(dir, "club_comp.dat"), nc = read(dir, "nation_comp.dat"), sc = read(dir, "staff_comp.dat"), nClubComp = Math.floor(cc.length / COMP), nNatComp = Math.floor(nc.length / COMP);
  const rowsOf = (kind: Kind): Row[] => { const b = read(dir, FILES[kind]), z = kind === "award" ? SH : CH, l: Row[] = []; for (let i = 0; i + z <= b.length; i += z) l.push({ comp: b.readInt32LE(i + 4), year: b.readUInt16LE(i + 8), buf: Buffer.from(b.subarray(i, i + z)) }); return l; };
  const missing = new Map<string, { name: string; rows: number; competition: string }>(), unknown = new Set<string>();
  const miss = (name: string, competition: string) => { const k = norm(name), m = missing.get(k); if (m) m.rows++; else missing.set(k, { name, rows: 1, competition }); };
  const group = (rows: FileRow[]) => { const m = new Map<string, Map<number, FileRow>>(), dup = new Map<string, Set<number>>(); for (const r of rows) { if (a.onlyChecked && data.marked && r.check < 1 && r.check !== 0) continue; const k = norm(r.name); let g = m.get(k); if (!g) m.set(k, (g = new Map())); const o = g.get(r.year); if (o && o.who[0] !== r.who[0] && r.check < 0) { (dup.get(k) ?? dup.set(k, new Set()).get(k)!).add(r.year); continue; } g.set(r.year, r); } for (const [k, ys] of dup) for (const y of ys) if (m.get(k)!.get(y)!.check < 0) m.get(k)!.delete(y); return m; };

  /** a Super Cup of the season 1981-82 is played in 1981 */
  const atStart = (m: Map<number, FileRow> | undefined, first: boolean) => (m && first && [...m.values()].some(r => r.season) ? new Map([...m.values()].map(r => (r.season ? { ...r, year: r.year - 1, season: false } : r)).map(r => [r.year, r] as [number, FileRow])) : m);

  // ---- competitions
  const clubKeys = new Map<string, number[]>(), addKey = (m: Map<string, number[]>, k: string, i: number) => { if (!k) return; const l = m.get(k); if (!l) m.set(k, [i]); else if (!l.includes(i)) l.push(i); };
  db.clubNames.forEach((n, i) => { addKey(clubKeys, loose(n), i); addKey(clubKeys, loose(db.clubShort[i]), i); });
  const natKeys = new Map<string, number>(); db.nations.forEach((n, i) => { if (!natKeys.has(loose(n))) natKeys.set(loose(n), i); });
  const clubNat = (c: number) => (c >= 0 && c < db.nDom ? db.cbuf.readInt32LE(c * S.CLUB_SIZE + S.C_NATION) : -1), clubRep = (c: number) => db.cbuf.readInt16LE(c * S.CLUB_SIZE + S.C_REP);
  const longKeys = new Map<string, number[]>(), bareKeys = new Map<string, number[]>(), learnt = new Map<string, number>();
  db.clubNames.forEach((n, i) => { addKey(longKeys, loose(n), i); addKey(bareKeys, bare(n), i); });
  const best = (l: number[], name: string, nat: number): number => { const v = (c: number) => (nat >= 0 && clubNat(c) === nat ? 4e6 : 0) + (norm(db.clubNames[c]) === norm(name) ? 2e6 : 0) + (clubNat(c) >= 0 ? 1e6 : 0) + clubRep(c); return l.slice().sort((x, y) => v(y) - v(x) || x - y)[0]; };
  /** the long name; else, among the clubs of the nation of the competition, a name learnt from the years that both have, the short name, or the name without "FC" when one club has it */
  const findClub = (name: string, nat: number): number => {
    const key = loose(name); if (!key) return -1; const long = longKeys.get(key), home = (l?: number[]) => (l ?? []).filter(c => nat < 0 || clubNat(c) === nat);
    if (long && (nat < 0 || home(long).length)) return best(nat < 0 ? long : home(long), name, nat);
    const k = learnt.get(nat + "|" + key) ?? (nat < 0 ? learnt.get("*|" + key) : undefined); if (k !== undefined && k >= 0) return k;
    for (const m of [clubKeys.get(key), bareKeys.get(bare(name))]) { const l = home(m); if (l.length === 1) return l[0]; }
    return long ? best(long, name, nat) : -1;
  };
  const half = Math.floor(db.nNat / 2), label = (kind: Kind, r: Row | undefined): string => { if (!r) return ""; const w = r.buf.readInt32LE(10), u = r.buf.readInt32LE(14); return `${r.year}: ${db.clubName(w) || "-"}${u >= 0 ? " / " + db.clubName(u) : ""}`; };
  const newest = (l: Row[]) => l.reduce<Row | undefined>((m, r) => (r.year < 1800 || (m && r.year < m.year) ? m : r), undefined);

  if (a.competitions !== false && (data.comps.length || a.start !== undefined)) {
    const files = group(data.comps), used = new Set<string>();
    for (const kind of ["club", "nation"] as const) {
      const rows = rowsOf(kind), base = kind === "club" ? 0 : nClubComp, n = kind === "club" ? nClubComp : nNatComp, b = kind === "club" ? cc : nc, mine = new Map<number, Row[]>();
      for (const r of rows) { const l = mine.get(r.comp); if (l) l.push(r); else mine.set(r.comp, [r]); }
      const todo = Array.from({ length: n }, (_, i) => { const name = decodeText(b, i * COMP + 4, 51), nat = b.readInt32LE(i * COMP + 93); return { id: base + i, name, nat, old: mine.get(base + i) ?? [], file: atStart(files.get(norm(name)), openAtStart(name, db.nationName(nat))) }; }).filter(c => c.name && (c.file || (c.old.length && a.start !== undefined)));
      const u21 = (c: { name: string; old: Row[] }) => { const won = c.old.map(r => r.buf.readInt32LE(10)).filter(w => w >= db.nDom); return won.length ? won.filter(w => w >= db.nDom + half).length * 2 > won.length : /under|u-?2[13]/i.test(c.name); };
      const teamOf = (c: { name: string; nat: number; old: Row[] }, under: boolean) => (nm: string): number => { if (!nm) return -1; if (kind === "club") return findClub(nm, c.nat); const k = natKeys.get(loose(nm)); return k === undefined ? -1 : db.nDom + (under ? half : 0) + k; };
      // the years first: with them the names that the file writes differently can be learnt from the years that both have
      const shifts = new Map<number, number | null>(), tally = new Map<string, number>(), pairs = new Map<string, Map<number, number>>();
      const teams = (r: Row) => [10, 14].map(o => db.clubName(r.buf.readInt32LE(o))), vote = (k: string, s: number, n: number) => tally.set(k + "|" + s, (tally.get(k + "|" + s) ?? 0) + n);
      for (const c of todo) { const s = c.file && c.old.length ? findShift(new Map(c.old.map(r => [r.year, teams(r)] as [number, string[]])), new Map([...c.file.values()].map(r => [r.year, r.who] as [number, string[]]))) : null; shifts.set(c.id, s); if (s !== null) { vote("*", s, c.old.length); vote(String(c.nat), s, c.old.length); } }
      /** a competition without rows of its own counts its years as the others of its nation do */
      const usual = (nat: number): number => { for (const k of [String(nat), "*"]) { const l = [...tally].filter(x => x[0].startsWith(k + "|")).sort((x, y) => y[1] - x[1])[0]; if (l) return Number(l[0].slice(k.length + 1)); } return 0; };
      if (kind === "club") {
        for (const c of todo) {
          const s = shifts.get(c.id); if (!c.file || s === null || s === undefined) continue;
          for (const r of c.old) { const x = c.file.get(r.year - s); if (!x) continue; const ids = [10, 14].map(o => r.buf.readInt32LE(o)), got = [0, 1].map(k => findClub(x.who[k], c.nat)); for (const k of [0, 1]) { if (!x.who[k] || got[k] >= 0 || ids[k] < 0 || ids[k] >= db.nDom) continue; const w = alike(x.who[k], db.clubNames[ids[k]]) ? 2 : got[1 - k] >= 0 && got[1 - k] === ids[1 - k] ? 1 : 0; if (!w) continue; const q = c.nat + "|" + loose(x.who[k]), m = pairs.get(q) ?? new Map<number, number>(); pairs.set(q, m); m.set(ids[k], (m.get(ids[k]) ?? 0) + w); } }
        }
        for (const [q, m] of pairs) { const l = [...m].sort((x, y) => y[1] - x[1]), t = l.reduce((z, x) => z + x[1], 0); if (l[0][1] < 2 || l[0][1] < 0.8 * t) continue; learnt.set(q, l[0][0]); const all = "*|" + q.slice(q.indexOf("|") + 1); learnt.set(all, (learnt.get(all) ?? l[0][0]) === l[0][0] ? l[0][0] : -1); }
      }
      const done = new Map<number, Row[]>();
      for (const c of todo) {
        used.add(norm(c.name)); const known = shifts.get(c.id), nation = db.nationName(c.nat), s = known ?? (openAtStart(c.name, nation) ? 0 : usual(c.nat)), team = teamOf(c, u21(c)), last = newest(c.old);   // a cup at the start of the season has the same year in both ways of counting
        const cap = a.start !== undefined ? a.start + s - (openAtStart(c.name, nation) ? 1 : 0) : last ? last.year : Math.max(...[...mine.values()].flat().map(r => (r.year < 2200 ? r.year : 0)), 0) - 1;
        const keep = c.old.filter(r => r.year <= cap), line: HistoryLine = { name: c.name, kind, shift: s, stored: kind === "nation" || openAtStart(c.name, nation) ? `1980 = ${1980 + s}` : `1980-81 = ${1981 + s}`, added: 0, filled: 0, corrected: 0, removed: c.old.length - keep.length, before: label(kind, last), after: "", changed: false }, have = new Map<number, Row[]>();
        for (const r of keep) { const l = have.get(r.year); if (l) l.push(r); else have.set(r.year, [r]); }
        // the game asks for the last holder of a national competition also when it was first played after the start (Confederations Cup, 1992: message "fifa_confed 881")
        const only = kind === "nation" && a.start !== undefined && !keep.length && !c.file && last ? { comp: c.id, year: a.start - 1, buf: Buffer.from(last.buf) } : null; if (only) { only.buf.writeUInt16LE(only.year, 8); keep.push(only); line.removed--; }
        // years in both that do not fit: another competition, or years that cannot be read. No year in both (the rows here begin after the last one of the file): nothing speaks against it
        const both = !!c.file && c.old.some(r => [-1, 0, 1].some(k => c.file!.has(r.year + k)));
        if (c.file && known === null && both) plan.skipped.push(c.name);
        else if (c.file) for (const x of c.file.values()) {
          const y = x.year + s, ids = x.who.map(team), was = have.get(y); if (y > cap || y < 1) continue;
          if (!was) {
            if (!x.who[0]) continue;   // not held, or not known
            if (ids[0] < 0) { miss(x.who[0], c.name); continue; }
            const r = Buffer.alloc(CH); r.writeInt32LE(c.id, 4); r.writeUInt16LE(y, 8); [10, 14, 18].forEach((o, k) => r.writeInt32LE(ids[k], o)); r.writeInt32LE(kind === "nation" ? natKeys.get(loose(x.host)) !== undefined ? db.nDom + natKeys.get(loose(x.host))! : -1 : -1, 22);
            [1, 2].forEach(k => { if (x.who[k] && ids[k] < 0) miss(x.who[k], c.name); }); keep.push({ comp: c.id, year: y, buf: r, isNew: true }); line.added++; continue;
          }
          // the newest row stays as it is when the last holders stay
          if (was.length > 1 || (a.start === undefined && y === last?.year)) continue;
          const r = was[0].buf, now = [10, 14, 18].map(o => r.readInt32LE(o)), same = (k: number) => now[k] === ids[k]; let put = 0, fix = 0;
          const trust = !!a.correct && ids[0] >= 0 && (data.faults ? data.faults.has(norm(c.name) + "|" + x.year) : !data.marked || x.check === 1);
          for (const k of [0, 1, 2]) { if (ids[k] < 0 || same(k) || ids.indexOf(ids[k]) !== k) continue; if (now[k] < 0 && !now.includes(ids[k]) && (k === 0 ? same(1) : same(0))) { r.writeInt32LE(ids[k], 10 + 4 * k); put++; } else if (trust && now[k] >= 0 && k < 2) { r.writeInt32LE(ids[k], 10 + 4 * k); fix++; } }
          if (fix) { const t = r.readInt32LE(18); if (t >= 0 && (t === r.readInt32LE(10) || t === r.readInt32LE(14))) r.writeInt32LE(ids[2], 18); line.corrected++; } else if (put) line.filled++;
        }
        line.after = label(kind, newest(keep)); line.changed = line.before !== line.after;
        // the winner of the last season before the start is in the file, but the database does not have the club
        if (a.start !== undefined && c.file && known !== null) { const want = c.file.get(cap - s); if (want?.who[0] && (newest(keep)?.year ?? 0) < cap) plan.holders.push({ competition: c.name, wanted: want.who[0], year: want.year, instead: "" }); }
        if (line.added || line.filled || line.corrected || line.removed) { done.set(c.id, keep.sort((x, y) => x.year - y.year)); plan.lines.push(line); }
      }
      if (done.size) { const l = [...rows.filter(r => !done.has(r.comp)), ...[...done.values()].flat()]; if (!l.length) throw new CMError("a competition history table cannot be left completely empty"); out.set(kind, Buffer.concat(l.map(r => r.buf))); }
    }
    for (const k of files.keys()) if (!used.has(k)) unknown.add([...files.get(k)!.values()][0].name);
  }

  // ---- awards
  if (a.awards !== false && sc.length && (data.awards.length || a.start !== undefined)) {
    const files = group(data.awards), used = new Set<string>(), rows = rowsOf("award"), mine = new Map<number, Row[]>();
    for (const r of rows) { const l = mine.get(r.comp); if (l) l.push(r); else mine.set(r.comp, [r]); }
    const nameAt = (r: Row, k: number): string => { const p = 10 + 16 * k, s = r.buf.readInt32LE(p + 8); if (s >= 0 && s < db.nStaff) return db.fullName(s); return [db.nameText("first", r.buf.readInt32LE(p)), db.nameText("second", r.buf.readInt32LE(p + 4))].filter(x => x && x !== "?").join(" "); };
    const people = new Map<string, number[]>(); for (let i = 0; i < db.nStaff; i++) { const o = db.so(i), both = `${db.nameText("first", db.sbuf.readInt32LE(o + S.S_FIRST))} ${db.nameText("second", db.sbuf.readInt32LE(o + S.S_SECOND))}`; addKey(people, loose(both), i); addKey(people, loose(db.fullName(i)), i); }
    const nameRow = { first: new Map<string, number>(), second: new Map<string, number>() }; for (const k of ["first", "second"] as const) db.nameList[k].forEach((t, i) => { if (t && !nameRow[k].has(t)) nameRow[k].set(t, i); });
    const id = (k: "first" | "second", t: string): number => { let i = nameRow[k].get(t); if (i === undefined) { i = db.getName(k, t, -1); nameRow[k].set(t, i); } return i; };
    /** a person: the one of the database when only one has the name and the age fits, else the name alone */
    const put = (r: Buffer, k: number, who: string, year: number, points: number) => {
      const p = 10 + 16 * k, nm = fit(who); r.writeInt32LE(-1, p); r.writeInt32LE(-1, p + 4); r.writeInt32LE(-1, p + 8); r.writeInt32LE(points, p + 12); if (!nm) return;
      const l = (people.get(loose(nm)) ?? []).filter(i => { const o = db.so(i), y = db.sbuf.readInt16LE(o + S.S_DOB + 2) || db.sbuf.readInt16LE(o + S.S_YOB); return y > 1800 && year - y >= 15 && year - y <= 75; });
      if (l.length === 1 && loose(nm)) { const o = db.so(l[0]); let f = db.sbuf.readInt32LE(o + S.S_FIRST), s = db.sbuf.readInt32LE(o + S.S_SECOND); if (f < 0 && s < 0) s = id("second", nm); r.writeInt32LE(f, p); r.writeInt32LE(s, p + 4); r.writeInt32LE(l[0], p + 8); plan.linked++; return; }
      const i = nm.indexOf(" "); r.writeInt32LE(id("first", i < 0 ? nm : nm.slice(0, i)), p); if (i > 0) r.writeInt32LE(id("second", nm.slice(i + 1)), p + 4); plan.people++;
    };
    const max = Math.max(...rows.map(r => (r.year < 2200 ? r.year : 0)), 0), done = new Map<number, Row[]>();
    const todo = Array.from({ length: Math.floor(sc.length / SC) }, (_, i) => { const name = decodeText(sc, i * SC + 4, 51); return { id: i, name, old: mine.get(i) ?? [], file: files.get(norm(name)) }; }).filter(c => c.name && (c.file || (c.old.length && a.start !== undefined)));
    const shifts = new Map<number, number | null>(), tally = new Map<number, number>();
    for (const c of todo) { const s = c.file && c.old.length ? findShift(new Map(c.old.map(r => [r.year, [nameAt(r, 0)]] as [number, string[]])), new Map([...c.file.values()].map(r => [r.year, [fit(r.who[0])]] as [number, string[]]))) : null; shifts.set(c.id, s); if (s !== null) tally.set(s, (tally.get(s) ?? 0) + c.old.length); }
    const usual = [...tally].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0;
    for (const c of todo) {
      used.add(norm(c.name)); const s = shifts.get(c.id) ?? usual, last = newest(c.old);
      // awards of a season are given before a July start, those of a calendar year after it: only the first ones have the newest year of the database
      const season = !!last && last.year === max, cap = a.start !== undefined ? a.start + s - (season ? 0 : 1) : Math.max(last?.year ?? 0, max - 2);
      const keep = c.old.filter(r => r.year <= cap), say = (r: Row | undefined) => (r ? `${r.year}: ${nameAt(r, 0) || "-"}` : ""), line: HistoryLine = { name: c.name, kind: "award", shift: s, stored: `1980 = ${1980 + s}`, added: 0, filled: 0, corrected: 0, removed: c.old.length - keep.length, before: say(last), after: "", changed: false };
      if (c.file) for (const x of c.file.values()) {
        const y = x.year + s, was = keep.filter(r => r.year === y); if (y > cap || y < 1 || !fit(x.who[0])) continue;
        if (!was.length) { const r = Buffer.alloc(SH); r.writeInt32LE(c.id, 4); r.writeUInt16LE(y, 8); [0, 1, 2].forEach(k => put(r, k, x.who[k], x.year, x.points[k])); keep.push({ comp: c.id, year: y, buf: r, isNew: true }); line.added++; continue; }
        if (was.length > 1 || was[0].isNew) continue;
        // places that are empty, and people of whom the database has only the first name ("Marco" for Marco van Basten)
        let put1 = 0; for (const k of [0, 1, 2]) { const now = nameAt(was[0], k), nw = fit(x.who[k]); if (!nw || loose(now) === loose(nw)) continue; const part = !!now && was[0].buf.readInt32LE(18 + 16 * k) < 0 && !now.includes(" ") && loose(nw.split(" ")[0]) === loose(now); if (part || (!now && (k === 0 || loose(nameAt(was[0], 0)) === loose(fit(x.who[0]))))) { put(was[0].buf, k, x.who[k], x.year, was[0].buf.readInt32LE(22 + 16 * k) || x.points[k]); put1++; } }
        if (put1) line.filled++;
      }
      const now = newest(keep); line.after = say(now); line.changed = line.before !== line.after;
      if (line.added || line.filled || line.removed) { done.set(c.id, keep.sort((x, y) => x.year - y.year)); plan.lines.push(line); }
    }
    if (done.size) { const l = [...rows.filter(r => !done.has(r.comp)), ...[...done.values()].flat()]; if (!l.length) throw new CMError("the award history table cannot be left completely empty"); l.forEach((r, i) => r.buf.writeInt32LE(i, 0)); out.set("award", Buffer.concat(l.map(r => r.buf))); }
    for (const k of files.keys()) if (!used.has(k)) unknown.add([...files.get(k)!.values()][0].name);
  }

  // ---- row numbers: the national history carries on after the club history
  if (out.has("club") || out.has("nation")) {
    const c = Buffer.from(out.get("club") ?? read(dir, FILES.club)), n = Buffer.from(out.get("nation") ?? read(dir, FILES.nation)), k = c.length / CH;
    for (let i = 0; i < k; i++) c.writeInt32LE(i, i * CH); for (let i = 0; i < n.length / CH; i++) n.writeInt32LE(k + i, i * CH);
    out.set("club", c); if (n.length) out.set("nation", n);
  }
  for (const [kind, b] of out) { db.extra.set(FILES[kind], b); if (db.byTid.has(TID[kind])) db.setIndex(TID[kind], b.length / (kind === "award" ? SH : CH)); }
  // competitions that the game asks for a last winner must have one (they did not exist yet, or their clubs are not in the database)
  if (out.has("club") && (a.start !== undefined || historyKeyProblems(db).length)) {
    let n = 0; for (const w of ["hist_key", "hist_more"] as const) n += fixHistoryWinners(db, w, a.start !== undefined ? a.start - 1 : undefined).added;
    if (n) { plan.notes.push(`${n} competitions that the game asks for a last winner have none before the start: they get the best known clubs of the database as holders.`); for (const k of ["club", "nation"] as const) if (db.extra.has(FILES[k])) out.set(k, db.extra.get(FILES[k])!); }
    // who holds what after that
    const last = new Map<string, Row>(), b = out.get("club")!; for (let i = 0; i + CH <= b.length; i += CH) { const r = { comp: b.readInt32LE(i + 4), year: b.readUInt16LE(i + 8), buf: b.subarray(i, i + CH) }, nm = db.compName(r.comp), o = last.get(nm); if (r.year >= 1800 && (!o || r.year >= o.year)) last.set(nm, r); }
    for (const l of plan.lines) if (l.kind === "club") { l.after = label("club", last.get(l.name)); l.changed = l.before !== l.after; }
  }
  // The game takes the last holders into its cups. A club without a nation gets no players there, and the first match stops with "virtual_staff..cpp 195" (Kastoria, Greek Cup 1980)
  if (out.has("club")) {
    const b = out.get("club")!, changed = new Set(plan.lines.filter(l => l.kind === "club" && (l.changed || l.removed)).map(l => l.name)), last = new Map<number, number>(), home = new Map<number, Map<number, number>>(), compNat = (c: number) => (c >= 0 && c < nClubComp ? cc.readInt32LE(c * COMP + 93) : -1);
    for (let i = 0; i + CH <= b.length; i += CH) {
      const c = b.readInt32LE(i + 4), p = last.get(c), n = compNat(c); if (p === undefined || b.readUInt16LE(p + 8) <= b.readUInt16LE(i + 8)) last.set(c, i);
      if (n >= 0 && n < db.nations.length) for (const k of [10, 14, 18]) { const w = b.readInt32LE(i + k); if (w < 0 || w >= db.nDom || clubNat(w) >= 0) continue; const m = home.get(w) ?? home.set(w, new Map()).get(w)!; m.set(n, (m.get(n) ?? 0) + 1); }
    }
    for (const [c, i] of last) { if (!changed.has(db.compName(c))) continue; for (const k of [10, 14]) {
      const w = b.readInt32LE(i + k); if (w < 0 || w >= db.nDom || clubNat(w) >= 0) continue; const n = [...(home.get(w) ?? [])].sort((x, y) => y[1] - x[1])[0]?.[0]; if (n === undefined) continue;
      wakeClub(db, w, n); plan.woken.push({ club: db.clubNames[w], nation: db.nations[n], competition: db.compName(c) });
    } }
    if (plan.woken.length) plan.notes.push(`${plan.woken.length} old clubs without a nation are last winners or runners-up now and get their nation back, because the game takes them into its cups: ${plan.woken.map(x => `${x.club} (${x.nation})`).join(", ")}.`);
  }
  for (const x of plan.holders) x.instead = plan.lines.find(l => l.name === x.competition && l.kind !== "award")?.after ?? "";
  for (const l of plan.lines) { plan.added += l.added; plan.filled += l.filled; plan.corrected += l.corrected; plan.removed += l.removed; }
  plan.lines.sort((x, y) => x.name.localeCompare(y.name)); plan.missing = [...missing.values()].sort((x, y) => y.rows - x.rows || x.name.localeCompare(y.name)); plan.unknown = [...unknown].sort((x, y) => x.localeCompare(y));
  if (data.bad.length) plan.notes.push(`${data.bad.length} rows were left out, their year cannot be read (${data.bad.slice(0, 5).join(", ")}${data.bad.length > 5 ? "…" : ""}): write 1980 or 1980-81.`);
  const moved = plan.lines.filter(l => l.shift && (l.added || l.filled || l.corrected)); if (moved.length) plan.notes.push(`${moved.length} competitions or awards count their years in another way here (${moved.slice(0, 6).map(l => `${l.name} ${l.shift > 0 ? "+" : ""}${l.shift}`).join(", ")}${moved.length > 6 ? "…" : ""}): the new rows follow it.`);
  return { plan, out, db };
}

/** what Import History would do; nothing is written */
export async function previewHistory(dir: string, file: string, a: HistoryArgs = {}): Promise<HistoryPlan> { return build(dir, await readHistoryFile(file), a).plan; }
/** writes it, as one change */
export async function importHistory(dir: string, file: string, a: HistoryArgs = {}): Promise<{ notes: string[]; backup: string; plan: HistoryPlan }> { return importHistoryData(dir, await readHistoryFile(file), a); }
/** the same with rows that are not in a file */
export function importHistoryData(dir: string, data: FileData, a: HistoryArgs = {}): { notes: string[]; backup: string; plan: HistoryPlan } {
  const { plan, out, db } = build(dir, data, a);
  if (!out.size) return { notes: ["Nothing to do: the history has all of it."], backup: "", plan };
  const names = { first: db.nameList.first.length, second: db.nameList.second.length }, backup = db.save() ?? "", c = new Database(dir);
  if (c.problems.length) throw new CMError(`verification failed (${c.problems.join("; ")}) - restore the backup ${backup}!`);
  for (const [kind, b] of out) {
    if (!read(dir, FILES[kind]).equals(b)) throw new CMError(`verification failed for the history - restore the backup ${backup}!`);
    const t = c.byTid.get(TID[kind]); if (t && t.count !== b.length / (kind === "award" ? SH : CH)) throw new CMError(`verification failed: index.dat counts ${t.count} rows in ${FILES[kind]} - restore the backup ${backup}!`);
  }
  if (c.nameList.first.length !== names.first || c.nameList.second.length !== names.second) throw new CMError(`verification failed for the names - restore the backup ${backup}!`);
  return { notes: [`${plan.added} rows were added, ${plan.filled} filled in, ${plan.corrected} corrected and ${plan.removed} removed.`, ...plan.notes], backup, plan };
}
