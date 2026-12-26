// Deletes clubs, stadiums and cities. Rows link by row number, so every link after a deleted row moves (links.ts has the one map of the links). A delete
// that would leave the game without something it needs is refused with the reason; what only loses a link is told before anything is written.
// One call = one backup: all of the selected rows go, or none.
import { CMError, norm } from "./binary";
import { CONFIG } from "./config";
import { Database, readJournal } from "./database";
import { KEY_SLOTS } from "./gamekeys";
import { countLinks, fileOf, moveAllLinks, moveLinks, placesTo, rowsRemoved, type LinkTarget } from "./links";
import { brazilStateProblems, japanCupProblems, mlsProblems, nationNoClubsProblems } from "./loadchecks";
import { divisionCounts, isCodeName, minClubs } from "./rules";
import { decodeText } from "./text";
import { readSetup, SETUP_FILE } from "./setup";
import { irishProblems } from "./fixers3";
import * as S from "./schema";

export type DeleteKind = "clubs" | "stadia" | "cities";
export interface DeleteOptions {
  /** stadiums and cities: everything that uses the deleted ones moves to this one (without it a used one is not deleted) */
  to?: number;
  /** clubs: "free" = the people of the club stay in the database without a club (without it a club with people is not deleted) */
  people?: "free";
}
/** why something cannot be deleted. `who`: the names (at most `MAX_WHO`) out of `n` */
export interface DeleteBlock { code: "key" | "code" | "people" | "winner" | "euro" | "division" | "league" | "used"; id: number; name: string; n: number; who: string[]; text: string }
/** what loses its link, or goes with it */
export interface DeleteEffect { code: "freed" | "moved" | "rival" | "favourite" | "career" | "places" | "second_stadium" | "nearby" | "referee" | "euro_line" | "setup_line" | "nation_empty"; n: number; text: string }
export interface DeletePlan { kind: DeleteKind; items: { id: number; name: string }[]; to: { id: number; name: string } | null; blocks: DeleteBlock[]; effects: DeleteEffect[] }
export interface DeleteResult { notes: string[]; effects: DeleteEffect[]; deleted: number; backup: string }

export const MAX_WHO = 12;
const NONE = -2, CH = 26, CO = 107, C_STADIUM = 105, C_SECOND = 110, N_CAPITAL = 122, N_STADIUM = 128, ST_CITY = 56, ST_NEARBY = 72;
const TABLE = {
  clubs: { target: "club", file: "club.dat", size: S.CLUB_SIZE, len: 51, tid: 0, one: "club", many: "clubs" },
  stadia: { target: "stadium", file: "stadium.dat", size: 78, len: 51, tid: 5, one: "stadium", many: "stadiums" },
  cities: { target: "city", file: "city.dat", size: 56, len: 26, tid: 21, one: "city", many: "cities" },
} as const satisfies Record<DeleteKind, { target: LinkTarget; file: string; size: number; len: number; tid: number; one: string; many: string }>;
const list = (a: string[], n = 4) => a.slice(0, n).join(", ") + (a.length > n ? ` and ${a.length - n} more` : "");
const s = (n: number) => n === 1 ? "" : "s";

interface Work { db: Database; ids: Set<number>; rows: number; to: number; plan: DeletePlan }

function open(dir: string, kind: DeleteKind, ids: number[], o: DeleteOptions): Work {
  const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`);
  const t = TABLE[kind]; if (!t) throw new CMError("this kind of item cannot be deleted");
  if (!ids.length || ids.some(i => !Number.isInteger(i) || i < 0)) throw new CMError("nothing selected");
  const db = new Database(dir); if (db.problems.length) throw new CMError("the database is damaged: " + db.problems.join("; "));
  const b = fileOf(db, t.file); if (!b) throw new CMError(`${t.file} is not in the database folder`);
  const rows = kind === "clubs" ? db.nDom : Math.floor(b.length / t.size), set = new Set(ids);
  const nameOf = (i: number) => decodeText(b, i * t.size + 4, t.len);
  for (const i of set) if (i >= rows) throw new CMError(`${t.one} ${i} does not exist${kind === "clubs" ? " (national teams cannot be deleted)" : ""}`);
  let to = -1;
  if (o.to !== undefined && o.to !== null && kind !== "clubs") {
    to = o.to; if (!Number.isInteger(to) || to < 0 || to >= rows) throw new CMError(`${t.one} ${to} does not exist`);
    if (set.has(to)) throw new CMError(`"${nameOf(to)}" is one of those to delete: it cannot take their place`);
  }
  return { db, ids: set, rows, to, plan: { kind, items: [...set].map(id => ({ id, name: nameOf(id) })), to: to < 0 ? null : { id: to, name: nameOf(to) }, blocks: [], effects: [] } };
}

/** what uses each stadium or city and cannot be without one */
function placeUsers(w: Work, kind: "stadia" | "cities"): Map<number, string[]> {
  const { db } = w, out = new Map<number, string[]>(), add = (id: number, who: string) => { if (w.ids.has(id)) { if (!out.has(id)) out.set(id, []); out.get(id)!.push(who); } };
  if (kind === "stadia") {
    for (let c = 0; c < db.nDom; c++) add(db.cbuf.readInt32LE(c * S.CLUB_SIZE + C_STADIUM), db.clubNames[c]);
    for (let c = 0; c < db.nNat; c++) add(db.ncbuf.readInt32LE(c * S.CLUB_SIZE + C_STADIUM), db.clubName(db.nDom + c));
    for (let i = 0; i < db.nations.length; i++) add(db.nbuf.readInt32LE(i * S.NATION_SIZE + N_STADIUM), `${db.nations[i]} (national stadium)`);
  } else {
    const st = fileOf(db, "stadium.dat"); for (let i = 0; st && (i + 1) * 78 <= st.length; i++) add(st.readInt32LE(i * 78 + ST_CITY), decodeText(st, i * 78 + 4, 51));
    for (let i = 0; i < db.nations.length; i++) add(db.nbuf.readInt32LE(i * S.NATION_SIZE + N_CAPITAL), `${db.nations[i]} (capital)`);
  }
  return out;
}

function planPlaces(w: Work, kind: "stadia" | "cities"): void {
  const { plan } = w, t = TABLE[kind], users = placeUsers(w, kind), all = [...users.values()].reduce((n, u) => n + u.length, 0), n = countLinks(w.db, t.target, w.ids);
  if (w.to < 0) for (const { id, name } of plan.items) {
    const u = users.get(id); if (!u) continue; const k = u.length;
    plan.blocks.push({ code: "used", id, name, n: k, who: u.slice(0, MAX_WHO), text: kind === "stadia"
      ? `"${name}" is the stadium of ${k} club${s(k)} / nation${s(k)}: ${list(u)}. Give them another stadium first (Clubs tab, Stadium).`
      : `"${name}" is used by ${k} stadium${s(k)} / nation${s(k)}: ${list(u)}. Move them to another city first.` });
  } else if (all) plan.effects.push({ code: "moved", n: all, text: `${all} ${kind === "stadia" ? `club${s(all)} / nation${s(all)}` : `stadium${s(all)} / nation${s(all)}`} moved to "${plan.to!.name}".` });
  const second = (n.get("club.second_stadium") ?? 0) + (n.get("nat_club.second_stadium") ?? 0) + (n.get("nat_team.second_stadium") ?? 0), near = n.get("stadium.nearby_stadium") ?? 0, refs = n.get("official.city") ?? 0;
  if (w.to >= 0) return;
  if (second) plan.effects.push({ code: "second_stadium", n: second, text: `It was the second stadium of ${second} club${s(second)}: they have no second stadium now.` });
  if (near) plan.effects.push({ code: "nearby", n: near, text: `It was the nearby stadium of ${near} other stadium${s(near)}: they have no nearby stadium now.` });
  if (refs) plan.effects.push({ code: "referee", n: refs, text: `${refs} referee${refs > 1 ? "s have" : " has"} no city now.` });
}

/** everything of the leagues that would not be there any more: looked for in the database before and after, so an old fault does not stop a delete */
function leagueFaults(db: Database): Set<string> { return new Set([mlsProblems, brazilStateProblems, japanCupProblems, irishProblems].flatMap(f => f(db))); }

function planClubs(w: Work, o: DeleteOptions): void {
  const { db, ids, plan } = w, cb = db.cbuf, nameOf = (c: number) => db.clubNames[c], block = (code: DeleteBlock["code"], id: number, n: number, who: string[], text: string) => plan.blocks.push({ code, id, name: nameOf(id), n, who: who.slice(0, MAX_WHO), text });
  const people = new Map<number, number[]>(); for (let p = 0; p < db.nStaff; p++) for (const at of new Set([db.sbuf.readInt32LE(db.so(p) + S.S_CLUB), db.sbuf.readInt32LE(db.so(p) + S.S_NATION_CONTRACTED)])) if (ids.has(at)) { if (!people.has(at)) people.set(at, []); people.get(at)!.push(p); }
  const wins = new Map<number, string[]>();
  for (const [f, compFile, base] of [["club_comp_history.dat", "club_comp.dat", 0], ["nation_comp_history.dat", "nation_comp.dat", db.comps.length]] as const) {
    const h = fileOf(db, f), cc = fileOf(db, compFile);
    for (let i = 0; h && i + CH <= h.length; i += CH) { const c = h.readInt32LE(i + 10); if (!ids.has(c)) continue; const k = h.readInt32LE(i + 4) - base; if (!wins.has(c)) wins.set(c, []); wins.get(c)!.push(`${cc && k >= 0 && (k + 1) * CO <= cc.length ? decodeText(cc, k * CO + 4, 51) : "?"}, ${h.readInt16LE(i + 8)}`); }
  }
  let freed = 0;
  for (const { id, name } of plan.items) {
    if (KEY_SLOTS.some(([k, ns]) => k === "club" && ns.some(x => norm(x) === norm(CONFIG.originalName("club", name))))) block("key", id, 1, [], `"${name}" is a club that the game looks up by name when it starts (Unable to find the club index): it cannot be deleted. Rename it or move its people instead.`);
    else if (isCodeName("club", name)) block("code", id, 1, [], `"${name}" is a club that the game looks up by name in its own rules: it cannot be deleted.`);
    const p = people.get(id) ?? [];
    if (p.length && o.people === "free") freed += p.length;
    else if (p.length) { const who = p.slice(0, MAX_WHO).map(x => db.fullName(x)); block("people", id, p.length, who, `${p.length} people work for "${name}" (${list(who.slice(0, 3), 3)}…). Delete them on the Staff tab or give them another club first.`); }
    const h = wins.get(id); if (h) block("winner", id, h.length, h, `"${name}" is a winner in the competition history (${h[0]}): the history needs its winners. Change that history line first (ClCmp tab, History).`);
  }
  // what the leagues and the nations are left with
  const before = divisionCounts(db), left = new Map(before), per = new Map<number, number>();
  for (let c = 0; c < db.nDom; c++) { const n = cb.readInt32LE(c * S.CLUB_SIZE + S.C_NATION); if (!ids.has(c)) per.set(n, (per.get(n) ?? 0) + 1); }
  for (const id of ids) { const d = cb.readInt32LE(id * S.CLUB_SIZE + S.C_DIV); if (d >= 0) left.set(d, left.get(d)! - 1); }
  const inDiv = (d: number) => plan.items.filter(x => cb.readInt32LE(x.id * S.CLUB_SIZE + S.C_DIV) === d);
  for (const [d, n] of left) { const min = minClubs(db.comps[d] ?? ""); if (n !== before.get(d) && min && n < min) { const x = inDiv(d); block("division", x[0].id, min, [db.comps[d]], `${db.comps[d]} needs ${min} clubs, or the game cannot start a new game, and would have ${n} without "${x[0].name}"${x.length > 1 ? ` and ${x.length - 1} more` : ""}. Put another club in the division first.`); } }
  const euro = fileOf(db, "euro.cfg")?.toString("latin1") ?? "", nations = new Set([...ids].map(c => cb.readInt32LE(c * S.CLUB_SIZE + S.C_NATION)).filter(n => n >= 0 && n < db.nations.length && !per.get(n)));
  for (const n of nations) {
    const x = plan.items.find(i => cb.readInt32LE(i.id * S.CLUB_SIZE + S.C_NATION) === n)!, nat = db.nations[n];
    if (euro.split(/\r?\n/).some(l => l.startsWith("*") && l.toLowerCase().includes(nat.toLowerCase()))) block("euro", x.id, 1, [nat], `"${x.name}" is the last club of ${nat}, which has a "*" line in euro.cfg: the game hangs at its start when a listed nation has no club. Keep one club, or remove the nation's lines from euro.cfg first (Config tab).`);
    else plan.effects.push({ code: "nation_empty", n: 1, text: `${nat} has no club now: do not pick it as a playable nation.` });
  }
  if (!plan.blocks.length) {
    // the rules of single leagues (MLS, Brazilian states, Emperor's Cup, Irish leagues), on a copy in memory without the clubs
    const was = leagueFaults(db), test = new Database(db.dir); cutClubs(test, ids);
    for (const f of leagueFaults(test)) if (!was.has(f)) block("league", plan.items[0].id, 1, [f], `A league of the game would miss "${plan.items[0].name}"${ids.size > 1 ? " or another of these clubs" : ""}: ${f}`);
  }
  const n = countLinks(db, "club", ids), sum = (re: RegExp) => [...n].reduce((t, [k, v]) => t + (re.test(k) ? v : 0), 0), effect = (code: DeleteEffect["code"], k: number, text: string) => { if (k) plan.effects.push({ code, n: k, text }); };
  effect("freed", freed, `${freed} people have no club now.`);
  const r = sum(/\.rival$/), f = sum(/^person\.(favourite|disliked)_club$/), ca = sum(/^career\./), pl = sum(/history\.(runner_up|third|host)$/);
  effect("rival", r, `${r} club${s(r)} lost a rival.`); effect("favourite", f, `${f} favourite or disliked club${s(f)} of people ${f === 1 ? "is" : "are"} empty now.`);
  effect("career", ca, `${ca} career line${s(ca)} of people ${ca === 1 ? "has" : "have"} no club now.`); effect("places", pl, `${pl} second, third or host place${s(pl)} in the competition history ${pl === 1 ? "is" : "are"} empty now.`);
  const e = textLines(w); effect("euro_line", e.euroGone, e.euroGone === 1 ? "Its line was taken out of euro.cfg." : `${e.euroGone} lines were taken out of euro.cfg.`); effect("setup_line", e.setupGone.length, `${e.setupGone.length} line${s(e.setupGone.length)} with the club ${e.setupGone.length === 1 ? "was" : "were"} taken out of player_setup.cfg.`);
}

/** the text files find clubs by name: without the lines of the clubs that go (a line stays when another club has the name) */
function textLines(w: Work): { euro: Buffer | null; euroGone: number; setup: Buffer | null; setupGone: string[] } {
  const { db, ids, plan } = w, stay = new Set(db.clubNames.slice(0, db.nDom).filter((_, c) => !ids.has(c))), gone = new Set(plan.items.map(x => x.name).filter(x => x && !stay.has(x)));
  const out = { euro: null as Buffer | null, euroGone: 0, setup: null as Buffer | null, setupGone: [] as string[] }; if (!gone.size) return out;
  const cut = (b: Buffer, drop: (line: string, i: number) => boolean): Buffer | null => { const a = b.toString("latin1").split("\n"), k = a.filter((l, i) => !drop(l, i)); return k.length === a.length ? null : Buffer.from(k.join("\n"), "latin1"); };
  const text = (l: string) => { const b = Buffer.from(l, "latin1"); return decodeText(b, 0, b.length).trim(); };
  const eu = fileOf(db, "euro.cfg"); if (eu) out.euro = cut(eu, l => { const g = !l.startsWith("*") && gone.has(text(l)); if (g) out.euroGone++; return g; });
  const se = fileOf(db, SETUP_FILE), f = se && readSetup(db.dir, se); if (!se || !f) return out;
  // the club of the person, and the club that a loan or a transfer goes to: without it the game shows an error box
  const drop = new Set(f.entries.filter(e => ["INJURY", "LOAN", "INT_RETIREMENT", "MISCONDUCT", "FUTURE_TRANSFER"].includes(e.type) && (gone.has(e.strs[3]) || (/^(LOAN|FUTURE_TRANSFER)$/.test(e.type) && gone.has(e.strs[4])))).map(e => e.line));
  out.setup = cut(se, (l, i) => { const g = drop.has(i); if (g) out.setupGone.push(l.trim()); return g; });
  return out;
}

/** what the delete would do and why it cannot be done; nothing is written */
export function planDelete(dir: string, kind: DeleteKind, ids: number[], o: DeleteOptions = {}): DeletePlan { return make(dir, kind, ids, o).plan; }
function make(dir: string, kind: DeleteKind, ids: number[], o: DeleteOptions): Work { const w = open(dir, kind, ids, o); if (kind === "clubs") planClubs(w, o); else planPlaces(w, kind); return w; }

/** a table without the rows `ids`, each row with its new number; rows after the counted ones stay behind */
function cutRows(b: Buffer, size: number, rows: number, ids: Set<number>): Buffer {
  const out = Buffer.alloc(b.length - ids.size * size); let k = 0;
  for (let i = 0; i < rows; i++) { if (ids.has(i)) continue; b.copy(out, k * size, i * size, (i + 1) * size); out.writeInt32LE(k, k * size); k++; }
  b.copy(out, k * size, rows * size); return out;
}
function cutClubs(db: Database, ids: Set<number>): void {
  const N = db.nDom, size = S.CLUB_SIZE;
  moveAllLinks(db, "club", rowsRemoved(ids, N + db.nNat, -1));
  for (const c of ids) { const n = db.cbuf.readInt32LE(c * size + S.C_NATION); if (n < 0 || n >= db.nations.length) continue; const p = n * S.NATION_SIZE + S.N_CLUBS; db.nbuf.writeUInt16LE(Math.max(0, db.nbuf.readUInt16LE(p) - 1), p); }
  db.cbuf = cutRows(db.cbuf, size, N, ids); db.nDom = N - ids.size; db.clubNames = db.clubNames.filter((_, c) => !ids.has(c));
  for (let c = 0; c < db.nNat; c++) db.ncbuf.writeInt32LE(db.nDom + c, c * size);   // the national teams follow the clubs in one range of numbers
  db.setIndex(TABLE.clubs.tid, db.nDom); for (const f of ["club.dat", "nat_club.dat", "nation.dat"]) db.dirty.add(f);
}
function cutPlaces(w: Work, kind: "stadia" | "cities"): void {
  const { db, ids, rows, to } = w, t = TABLE[kind];
  if (kind === "stadia" && to >= 0) {
    // the new stadium may be the other one of the same club, or the stadium itself
    for (const b of [db.cbuf, db.ncbuf]) for (let i = 0; i + S.CLUB_SIZE <= b.length; i += S.CLUB_SIZE) { const m = b.readInt32LE(i + C_STADIUM), x = b.readInt32LE(i + C_SECOND); if (x >= 0 && (ids.has(m) || ids.has(x)) && (ids.has(m) ? to : m) === (ids.has(x) ? to : x)) b.writeInt32LE(NONE, i + C_SECOND); }
    const st = fileOf(db, "stadium.dat")!; if (ids.has(st.readInt32LE(to * 78 + ST_NEARBY))) { st.writeInt32LE(NONE, to * 78 + ST_NEARBY); db.extra.set("stadium.dat", st); }
    db.dirty.add("club.dat"); db.dirty.add("nat_club.dat");
  }
  moveAllLinks(db, t.target, rowsRemoved(ids, rows, to >= 0 ? () => to : NONE));
  db.extra.set(t.file, cutRows(fileOf(db, t.file)!, t.size, rows, ids)); db.setIndex(t.tid, rows - ids.size);
}

/** Deletes the rows `ids` of one table. Refused (CMError with the first reason) when `planDelete` finds a block. */
export function deleteRows(dir: string, kind: DeleteKind, ids: number[], o: DeleteOptions = {}): DeleteResult {
  const w = make(dir, kind, ids, o), { db, plan } = w, t = TABLE[kind], n = w.ids.size;
  if (plan.blocks.length) throw new CMError(plan.blocks[0].text);
  const last = Math.max(...w.ids), after = w.rows - 1 - last, name = `"${plan.items[0].name}"`;
  if (kind === "clubs") { const e = textLines(w); cutClubs(db, w.ids); if (e.euro) db.extra.set("euro.cfg", e.euro); if (e.setup) db.extra.set(SETUP_FILE, e.setup); } else cutPlaces(w, kind);
  const backup = db.save() ?? "", c = new Database(dir), b = fileOf(c, t.file)!, want = kind === "clubs" ? db.cbuf : db.extra.get(t.file)!;
  let ok = !c.problems.length && b.equals(want) && c.nDom === db.nDom && c.nNat === db.nNat;
  for (let i = 0; ok && i < c.nNat; i++) ok = c.ncbuf.readInt32LE(i * S.CLUB_SIZE) === c.nDom + i;
  if (!ok) throw new CMError(`verification failed - restore the backup ${backup}!`);
  const what = t.one[0].toUpperCase() + t.one.slice(1);
  const first = kind === "clubs" ? n === 1 ? `Club ${name} deleted. The clubs after it and the ${db.nNat} national teams moved down by one number.` : `${n} clubs deleted. The clubs after them and the ${db.nNat} national teams have their new numbers.`
    : n === 1 ? `${what} ${name} deleted. The ${after} ${t.many} after it moved down by one number.` : `${n} ${t.many} deleted. The ${t.many} after them have their new numbers.`;
  return { notes: [first, ...plan.effects.map(e => e.text)], effects: plan.effects, deleted: n, backup };
}
