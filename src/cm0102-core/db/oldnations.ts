// Old Nations: Russia becomes the Soviet Union again, Germany West Germany, and so on, in the database that is open.
//
// How it works:
//  - The CM0102 database still has the rows of the old nations, switched off: no continent, no clubs, no people. An old nation takes the place of the
//    present one by a change of NAMES between the two rows, so every number that points at a nation (clubs, people, the exe's own lists) stays right.
//    The exe looks for both names, so both come back as `renames` (Russia -> Soviet Union and Soviet Union -> Russia).
//  - The titles of the national teams go by year: the World Cup of 1954 belongs to West Germany, the European Championship of 1996 to Germany. The newest
//    row of a competition always stays with the nation that plays, because the game invites the holder.
//  - With "merge" the clubs, people, cities and competitions of the nations of today come to the old one (Ukraine, Georgia ... to the Soviet Union). The
//    emptied nations stay in the database: the exe needs at least 51 nations in Europe.
//  - Yugoslavia is still a nation in the database, so it only gathers. East Germany is made from the clubs of its cities.
// The league (sizes, places) is dealt afterwards, see redealLeague and swapNations in swap.ts.
import * as fs from "fs";
import * as path from "path";
import { CMError, norm } from "./binary";
import { Database, readJournal } from "./database";
import { decodeText, encodeText } from "./text";
import { CONFIG } from "./config";
import { isCodeName } from "./rules";
import { euroNations, filterEuroCfg } from "./eurocfg";
import { placeFor } from "./places";
import { placeOfNation } from "./swap";
import * as S from "./schema";

const CLUB = S.CLUB_SIZE, NATION = S.NATION_SIZE, COMP = S.COMP_SIZE, SC = 101, CH = 26, CITY = 56, OF = 43;
const N_SHORT = 56, N_THREE = 83, N_NATIONALITY = 87, N_CONTINENT = 113, N_REP = 142, N_RIVALS = 272;
const low = (s: string) => String(s ?? "").trim().toLowerCase();

type Texts = [name: string, short: string, three: string, nationality: string];
interface Old {
  key: string; old: Texts; /** names that the nation of today can have; empty: the old nation is still there */ today: string[]; from: number; to: number; /** nations that belonged to it */ parts: string[];
  /** changes in the names of its competitions and awards, the first one that fits */ names: [RegExp, string][];
}
const OLD: Old[] = [
  { key: "soviet", old: ["Soviet Union", "Soviet Union", "USR", "Soviet"], today: ["Russia"], from: 1922, to: 1991,
    parts: ["Ukraine", "Belarus", "Estonia", "Latvia", "Lithuania", "Moldova", "Georgia", "Armenia", "Azerbaijan", "Kazakhstan", "Uzbekistan", "Turkmenistan", "Tajikistan", "Kyrgyzstan"],
    names: [[/^Russian Premier Division/i, "Soviet Top League"], [/^Russian First Division/i, "Soviet First League"], [/^Russian Second Division/i, "Soviet Second League"], [/^Russian\b/i, "Soviet"]] },
  { key: "west", old: ["West Germany", "W Germany", "FRG", "West German"], today: ["Germany"], from: 1949, to: 1990, parts: [],
    names: [[/^German First Division/i, "German Bundesliga"], [/^German Second Division/i, "German 2. Bundesliga"], [/^German Regional Division West\/Southwest$/i, "German Oberliga West"], [/^German Regional Division (?=(East|North|South)$)/i, "German Oberliga "], [/^German Regional$/i, "German Oberliga"],
      [/^German Cup$/i, "DFB-Pokal"], [/^German League Cup$/i, "DFB-Ligapokal"], [/^German (?=\w+ of the Year$)/i, "West German "]] },
  { key: "east", old: ["East Germany", "E Germany", "GDR", "East German"], today: [], from: 1949, to: 1990, parts: [], names: [] },
  { key: "czechoslovakia", old: ["Czechoslovakia", "Czechoslovakia", "CZE", "Czechoslovak"], today: ["Czech Republic", "Czechia"], from: 1918, to: 1992, parts: ["Slovakia"],
    names: [[/^Czech First Division/i, "Czechoslovak First League"], [/^Czech Second Division/i, "Czechoslovak Second League"], [/^Czech FA Cup$/i, "Czechoslovak Cup"], [/^Czech\b/i, "Czechoslovak"]] },
  { key: "yugoslavia", old: ["Yugoslavia", "Yugoslavia", "YUG", "Yugoslav"], today: [], from: 1918, to: 1992,
    parts: ["Croatia", "Slovenia", "Bosnia-Herzegovina", "Bosnia and Herzegovina", "Bosnia & Herzegovina", "FYR of Macedonia", "FYR Macedonia", "North Macedonia", "Macedonia", "Serbia", "Serbia and Montenegro", "Serbia & Montenegro", "Montenegro", "Kosovo"], names: [] },
  { key: "zaire", old: ["Zaire", "Zaire", "ZAI", "Zairean"], today: ["Democratic Republic of Congo", "DR Congo", "Congo DR", "Democratic Republic of the Congo"], from: 1971, to: 1997, parts: [], names: [[/^(DR Congo|Congolese|Congo DR)\b/i, "Zairean"]] },
];

/** Cities of East Germany that have clubs in the databases of 1970 to 2026. The coordinates of the city table are too rough for a border, so they are listed. */
const EAST_CITIES = ("Altenburg|Altlüdersdorf|Amsdorf|Anklam|Apolda|Arnstadt|Aschersleben|Aue|Auerbach|Bad Langensalza|Bautzen|Berlin (East)|Bernau|Bernburg|Bischofswerda|Bitterfeld|Blankenburg|Böhlen|Borna|Brandenburg|Braunsbedra|Burg|Calbe|Chemnitz|Coswig|Cottbus|Dessau|Dippoldiswalde|Döbeln|Dresden|Ebersbach-Neugersdorf|Eberswalde|Eilenburg|Eisenach|Eisenhüttenstadt|Eisleben|Elsterwerda|Erfurt|Espenhain|Falkensee|Finkenkrug|" +
  "Frankfurt (Oder)|Frankfurt an der Oder|Frankfurt/Oder|Freiberg|Freital|Friedland|Fürstenwalde|Gera|Glauchau|Görlitz|Gotha|Gransee|Greifswald|Greiz|Grimma|Gröditz|Guben|Güstrow|Halberstadt|Haldensleben|Halle|Halle (Saale)|Heidenau|Hennigsdorf|Hettstedt|Hohenstein-Ernstthal|Hoyerswerda|Ilmenau|Jena|Kahla|Kamenz|Karl-Marx-Stadt|Köthen|Lauchhammer|Leinefelde|Leinefelde-Worbis|Leipzig|Limbach-Oberfrohna|Luckenwalde|Ludwigsfelde|Magdeburg|" +
  "Malchow|Markkleeberg|Markranstädt|Meerane|Meiningen|Meißen|Merseburg|Meuselwitz|Mühlberg|Mühlberg/Elbe|Mühlhausen|Neubrandenburg|Neugersdorf|Neuruppin|Neustadt (Dosse)|Neustadt/Dosse|Neustadt in Sachsen|Neustrelitz|Nordhausen|Oranienburg|Papendorf|Parchim|Pasewalk|Pirna|Pirna-Copitz|Plauen|Pößneck|Polz|Potsdam|Prenzlau|Pulsnitz|Radebeul|Rathenow|Reichenbach|Reichenbrand|Riesa|Rodewisch|Rostock|Rudisleben|Rudolstadt|Saalfeld|" +
  "Sangerhausen|Schkeuditz|Schmalkalden|Schönberg|Schönebeck|Schöneiche|Schwedt|Schwerin|Senftenberg|Sievenhagen|Sömmerda|Sondershausen|Sonneberg|Stendal|Stralsund|Strasburg|Strausberg|Suhl|Thale|Tiefenort|Torgelow|Ueckermünde|Veilsdorf|Velten|Völpke|Wanzleben|Wanzleben-Börde|Waren|Warnemünde|Weida|Weimar|Weißenfels|Werdau|Wernigerode|Wismar|Wittenberg|Wittenberge|Wolfen|Zeitz|Zittau|Zschopau|Zwickau").split("|").map(norm);
/** clubs that the city does not settle: Berlin was divided, and one club has no city */
const EAST_CLUBS = /^(adlershofer|sg adlershof|fc berlin$|(berliner )?fc dynamo|bfc dynamo|köpenicker|sv (sparta )?lichtenberg|bsg |1\. ?fc union berlin|union berlin|vfb fortuna biesdorf|1\. ?fc lok(omotive)? leipzig|vsg altglienicke|sc borea|sv empor berlin|weißenseer|(bsv )?eintracht mahlsdorf)/i;

// ---------------------------------------------------------------- what is there
export interface OldNationChoice {
  key: string; name: string; /** the nation that gets the name, "" = none */ today: string;
  /** ready: not done yet; named: it has its name, but nations of today can still come to it; done: nothing to do; no: not possible */ state: "ready" | "named" | "done" | "no"; why: string;
  parts: { name: string; clubs: number; people: number }[]; clubs: number; /** names of its competitions and awards that would change */ names: { kind: "comp" | "award"; from: string; to: string }[];
  /** the nation whose place in the game suits it, when it has no league of its own */ place: string;
}
export interface OldNationArgs {
  key: string; /** the nations of today that belonged to it come to it */ merge?: boolean; /** competitions and awards get their old names */ rename?: boolean; /** other names: present name -> new name */ names?: Record<string, string>;
  /** it takes the league of `place` */ league?: boolean;
}
export interface OldNationRename { kind: "nation" | "comp" | "award"; from: string; to: string }
export interface OldNationResult {
  nation: string; renames: OldNationRename[]; /** clubs that came to it */ joined: number[]; /** the nation that lost clubs to it (Germany, when East Germany is made) */ source: string; clubs: number; people: number; cities: number; competitions: number; titles: number;
  parts: string[]; /** competitions that still belong to a nation that gave its clubs but has a place in the game */ left: string[]; notes: string[]; backup: string;
}
const row = (db: Database, names: string[]): number => { for (const n of names) { const i = db.nationId.get(norm(n)); if (i !== undefined) return i; } return -1; };
const clubNation = (db: Database, c: number) => db.cbuf.readInt32LE(c * CLUB + S.C_NATION);
const file = (dir: string, f: string): Buffer => { const p = path.join(dir, f); return fs.existsSync(p) ? Buffer.from(fs.readFileSync(p)) : Buffer.alloc(0); };
function counts(db: Database): { clubs: number[]; people: number[] } {
  const clubs = db.nations.map(() => 0), people = db.nations.map(() => 0);
  for (let c = 0; c < db.nDom; c++) { const n = clubNation(db, c); if (n >= 0 && n < clubs.length) clubs[n]++; }
  for (let s = 0; s < db.nStaff; s++) { const n = db.sbuf.readInt32LE(s * db.L.size + S.S_NATION1); if (n >= 0 && n < people.length) people[n]++; }
  return { clubs, people };
}
/** the German clubs that played in East Germany */
function eastClubs(db: Database, dir: string, germany: number): number[] {
  const st = file(dir, "stadium.dat"), ci = file(dir, "city.dat"), east = new Set(EAST_CITIES), out: number[] = [];
  for (let c = 0; c < db.nDom; c++) {
    if (clubNation(db, c) !== germany) continue;
    const s = db.cbuf.readInt32LE(c * CLUB + 105), k = s >= 0 && (s + 1) * 78 <= st.length ? st.readInt32LE(s * 78 + 56) : -1, city = k >= 0 && (k + 1) * CITY <= ci.length ? norm(decodeText(ci, k * CITY + 4, 26)) : "";
    if (east.has(city) || EAST_CLUBS.test(db.clubNames[c].trim())) out.push(c);
  }
  return out;
}
/** the new names of the competitions and awards of a nation; those that the exe's code needs, or that are taken, stay */
function newNames(o: Old, dir: string, nation: number): { kind: "comp" | "award"; id: number; from: string; to: string }[] {
  const out: { kind: "comp" | "award"; id: number; from: string; to: string }[] = [];
  for (const [kind, b, size, nat] of [["comp", file(dir, "club_comp.dat"), COMP, 93], ["award", file(dir, "staff_comp.dat"), SC, 87]] as const) {
    const taken = new Set<string>(); for (let i = 0; (i + 1) * size <= b.length; i++) taken.add(norm(decodeText(b, i * size + 4, 51)));
    for (let i = 0; (i + 1) * size <= b.length; i++) {
      if (b.readInt32LE(i * size + nat) !== nation) continue; const from = decodeText(b, i * size + 4, 51).trim(), r = o.names.find(([re]) => re.test(from)); if (!r) continue;
      const to = from.replace(r[0], r[1]); if (to === from || to.length > 50 || taken.has(norm(to)) || isCodeName(kind, CONFIG.originalName(kind, from))) continue; taken.add(norm(to)); out.push({ kind, id: i, from, to });
    }
  }
  return out;
}
interface Found { o: Old; active: number; passive: number; state: OldNationChoice["state"]; why: string; parts: number[] }
function find(db: Database, dir: string, o: Old, n: { clubs: number[]; people: number[] }): Found {
  const passive = row(db, [o.old[0]]), today = row(db, o.today), parts = o.parts.map(p => row(db, [p])).filter((i, k, l) => i >= 0 && l.indexOf(i) === k && (n.clubs[i] > 0 || n.people[i] > 0)), no = (why: string): Found => ({ o, active: -1, passive, state: "no", why, parts });
  if (o.today.length) {
    if (passive >= 0 && n.clubs[passive] > 0) return { o, active: passive, passive: -1, state: parts.length ? "named" : "done", why: parts.length ? "" : `${o.old[0]} is in the database already`, parts };
    if (today < 0 || (!n.clubs[today] && !n.people[today])) return no(`the database has no ${o.today[0]} with clubs`);
    return { o, active: today, passive, state: "ready", why: "", parts };
  }
  if (passive < 0) return no(`the database has no row for ${o.old[0]}`);
  if (o.key === "yugoslavia") return { o, active: passive, passive: -1, state: parts.length ? "ready" : n.clubs[passive] ? "done" : "no", why: parts.length ? "" : n.clubs[passive] ? "Yugoslavia is in the database already, with all of its clubs" : "the database has no clubs of Yugoslavia", parts };
  if (n.clubs[passive] > 0) return { o, active: passive, passive: -1, state: "done", why: `${o.old[0]} is in the database already`, parts };
  const g = row(db, ["West Germany"]), germany = g >= 0 && n.clubs[g] > 0 ? g : row(db, ["Germany"]);
  if (germany < 0 || !n.clubs[germany]) return no("the database has no Germany with clubs"); if (!eastClubs(db, dir, germany).length) return no("the database has no clubs of East German cities");
  return { o, active: germany, passive, state: "ready", why: "", parts };
}
/** every old nation and what can be done with it in this database */
export function oldNationChoices(dir: string): OldNationChoice[] {
  const db = new Database(dir), n = counts(db);
  return OLD.map(o => {
    const f = find(db, dir, o, n), ok = f.state === "ready" || f.state === "named", target = ok ? db.nations[f.active] : "", p = placeFor(o.old[0]);
    let place = ""; if (ok && p && row(db, [p.slot]) >= 0) try { if ((o.key === "east" || !placeOfNation(dir, target)) && low(placeOfNation(dir, p.slot)) === low(p.slot)) place = p.slot; } catch { /* no league then */ }
    return { key: o.key, name: o.old[0], today: ok && o.key !== "yugoslavia" && f.state === "ready" ? target : "", state: f.state, why: f.why, parts: f.parts.map(i => ({ name: db.nations[i], clubs: n.clubs[i], people: n.people[i] })),
      clubs: !ok ? 0 : o.key === "east" ? eastClubs(db, dir, f.active).length : n.clubs[f.active], names: ok ? newNames(o, dir, f.active).map(({ kind, from, to }) => ({ kind, from, to })) : [], place };
  });
}

// ---------------------------------------------------------------- the change
const setText = (b: Buffer, o: number, n: number, t: string) => { if (t.length > n - 1) throw new CMError(`"${t}" is longer than ${n - 1} letters`); encodeText(t, n).copy(b, o); };
/** euro.cfg in blocks: a "*Nation" line and its clubs */
function euroBlocks(raw: string): { nl: string; blocks: { head: string; lines: string[] }[] } {
  const nl = raw.includes("\r\n") ? "\r\n" : "\n", blocks: { head: string; lines: string[] }[] = [];
  for (const l of raw.split(/\r?\n/)) { if (l.startsWith("*")) blocks.push({ head: l.slice(1).trim(), lines: [] }); else if (blocks.length && l.trim()) blocks[blocks.length - 1].lines.push(l); }
  return { nl, blocks };
}

/** Writes one old nation, as one change of the database. `before` is called with everything that goes outside the database, before anything is written:
 *  the names that the exe has to look for, and the text of euro.cfg (null = it stays as it is). */
export function writeOldNation(dir: string, a: OldNationArgs, before: (renames: OldNationRename[], euro: string | null) => void = () => undefined): OldNationResult {
  const j = readJournal(dir); if (j) throw new CMError(`an earlier write to this database was interrupted - restore the backup ${j.backup} first`);
  const o = OLD.find(x => x.key === a.key); if (!o) throw new CMError(`unknown old nation "${a.key}"`);
  const db = new Database(dir); if (db.problems.length) throw new CMError("the database is damaged: " + db.problems.join("; "));
  const n0 = counts(db), f = find(db, dir, o, n0); if (f.state === "no" || f.state === "done") throw new CMError(f.why);
  const east = o.key === "east", target = east ? f.passive : f.active, parts = a.merge ? f.parts : [], N = db.nations.length, size = db.L.size, res: OldNationResult = { nation: o.old[0], renames: [], joined: [], source: "", clubs: 0, people: 0, cities: 0, competitions: 0, titles: 0, parts: parts.map(i => db.nations[i]), left: [], notes: [], backup: "" };
  if (f.state === "named" && !parts.length) throw new CMError(`${o.old[0]} is in the database already`);
  const nb = db.nbuf, cc = file(dir, "club_comp.dat"), sc = file(dir, "staff_comp.dat"), ci = file(dir, "city.dat"), of = file(dir, "officials.dat"), ch = file(dir, "club_comp_history.dat"), nch = file(dir, "nation_comp_history.dat"), dirty = new Set<string>();
  const was = db.nations.slice(), nationTexts: [number, number][] = [[4, 51], [N_SHORT, 26], [N_THREE, 4], [N_NATIONALITY, 26]], teamTexts: [number, number][] = [[S.C_NAME, 51], [S.C_SHORT, 26]];

  // ---- the names of the two rows
  const names = a.rename ? newNames(o, dir, f.active) : [];
  if (f.state === "ready" && o.today.length) {
    const today = was[f.active], put = (i: number, t: Texts) => { nationTexts.forEach(([at, len], k) => setText(nb, i * NATION + at, len, t[k])); for (const k of [i, N + i]) if (k < db.nNat) teamTexts.forEach(([at, len], x) => setText(db.ncbuf, k * CLUB + at, len, t[x])); db.nations[i] = t[0]; };
    const now = nationTexts.map(([at, len]) => decodeText(nb, f.active * NATION + at, len)) as Texts;
    put(f.active, o.old); if (f.passive >= 0) put(f.passive, now); db.dirty.add("nat_club.dat");
    res.renames.push({ kind: "nation", from: today, to: o.old[0] }); if (f.passive >= 0) res.renames.push({ kind: "nation", from: o.old[0], to: today });
    if (f.passive >= 0) {
      // the few people who already have the old nation belong to the row that plays
      for (let s = 0; s < db.nStaff; s++) { const at = s * size, one = db.sbuf.readInt32LE(at + S.S_NATION1), two = db.sbuf.readInt32LE(at + S.S_NATION2); if (one === f.passive) db.sbuf.writeInt32LE(f.active, at + S.S_NATION1); if (two === f.passive) db.sbuf.writeInt32LE(f.active, at + S.S_NATION2); if (one === f.passive || two === f.passive) { if (db.sbuf.readInt32LE(at + S.S_NATION1) === db.sbuf.readInt32LE(at + S.S_NATION2)) db.sbuf.writeInt32LE(-1, at + S.S_NATION2); } }
      // titles by year; the newest row of a competition stays with the row that plays
      const teams = new Map<number, [number, number]>(); for (const u of [0, N]) for (const i of [f.active, f.passive]) teams.set(db.nDom + u + i, [db.nDom + u + f.active, db.nDom + u + f.passive]);
      for (const [name, b] of [["nation_comp_history.dat", nch], ["club_comp_history.dat", ch]] as const) {
        const last = new Map<number, number>(); for (let i = 0; i + CH <= b.length; i += CH) { const c = b.readInt32LE(i + 4), y = b.readUInt16LE(i + 8); if (y < 2200) last.set(c, Math.max(last.get(c) ?? 0, y)); }
        for (let i = 0; i + CH <= b.length; i += CH) { const y = b.readUInt16LE(i + 8), mine = (y >= o.from && y <= o.to) || y >= last.get(b.readInt32LE(i + 4))!; for (const k of [10, 14, 18, 22]) { const v = b.readInt32LE(i + k), t = teams.get(v); if (!t) continue; if (mine) res.titles++; const w = t[mine ? 0 : 1]; if (w !== v) { b.writeInt32LE(w, i + k); dirty.add(name); } } }
      }
    }
  }

  // ---- competitions and awards
  for (const x of names) {
    const wish = a.names?.[x.from]?.trim(), to = wish === undefined ? x.to : wish || x.from; if (to === x.from) continue;
    if (/[^\x20-\x7e\u00a0-\u00ff]/.test(to)) throw new CMError(`"${to}": only letters of the Western alphabet fit (the exe's text is 8-bit)`);
    const [b, z, fn] = x.kind === "comp" ? [cc, COMP, "club_comp.dat"] : [sc, SC, "staff_comp.dat"]; for (let i = 0; (i + 1) * z <= b.length; i++) if (i !== x.id && norm(decodeText(b, i * z + 4, 51)) === norm(to)) throw new CMError(`"${to}" is in the database already: choose another name for "${x.from}"`);
    const old = decodeText(b, x.id * z + 56, 26).trim(), adj = (s: string) => s.replace(/^(Russian|German|West German|Czech|Czechoslovak|Soviet)\s+/i, ""); setText(b, x.id * z + 4, 51, to);
    if (norm(old) === norm(x.from) && to.length <= 25) setText(b, x.id * z + 56, 26, to); else if (x.kind === "comp" && norm(old) === norm(adj(x.from)) && adj(to).length <= 25) setText(b, x.id * z + 56, 26, adj(to));
    else if (x.kind === "comp") { const s = old.replace(/^Premier Division/, "Top League").replace(/^First Division/, o.key === "west" ? "Bundesliga" : "First League").replace(/^Second Division/, o.key === "west" ? "2. Bundesliga" : "Second League").replace(/^Regional Division/, "Oberliga"); if (o.key !== "zaire" && s !== old && s.length <= 25) setText(b, x.id * z + 56, 26, s); }
    dirty.add(fn); res.renames.push({ kind: x.kind, from: x.from, to });
  }

  // ---- clubs, people, cities and competitions of the nations of today
  const from = new Set(parts), holds = new Set(parts.filter(i => { try { return !!placeOfNation(dir, was[i]); } catch { return false; } }));
  const eastSet = new Set(east ? eastClubs(db, dir, f.active) : []);
  if (east) {
    res.source = was[f.active]; const g = f.active * NATION, e = target * NATION, texts = [[4, 0], [N_SHORT, 1], [N_THREE, 2], [N_NATIONALITY, 3]] as const;
    // the row of Germany is the model (continent, region, weather, weight of its matches); reputation and points are those that the makers of old databases gave it
    Buffer.from(nb.subarray(g + N_CONTINENT, g + NATION)).copy(nb, e + N_CONTINENT); for (const [at, k] of texts) setText(nb, e + at, at === 4 ? 51 : at === N_THREE ? 4 : 26, o.old[k]);
    nb.writeInt16LE(5000, e + N_REP); for (let k = 0; k < 3; k++) nb.writeInt32LE(-1, e + N_RIVALS + 4 * k); nb.writeInt32LE(f.active, e + N_RIVALS); for (let k = 0; k < 6; k++) nb.writeDoubleLE(nb.readDoubleLE(e + 224 + 8 * k) / 2, e + 224 + 8 * k); nb.writeDoubleLE(nb.readDoubleLE(e + 168) / 2, e + 168);
    [[target, 5000], [N + target, 1500]].forEach(([t, r]) => { db.ncbuf.writeInt16LE(r, t * CLUB + S.C_REP); teamTexts.forEach(([at, len], x) => setText(db.ncbuf, t * CLUB + at, len, o.old[x])); });
    const home = db.cbuf, big = [...eastSet].filter(c => home.readInt32LE(c * CLUB + 105) >= 0).sort((x, y) => home.readInt16LE(y * CLUB + S.C_REP) - home.readInt16LE(x * CLUB + S.C_REP))[0]; if (big !== undefined) nb.writeInt32LE(home.readInt32LE(big * CLUB + 105), e + 128);
    db.dirty.add("nat_club.dat"); db.copyNationNames(f.active, target);
  } else if (nb.readInt32LE(target * NATION + N_CONTINENT) < 0) {
    // a row that a newer database has switched off (Yugoslavia): it gets the place on the map of its best known part
    const model = parts.slice().sort((x, y) => n0.clubs[y] - n0.clubs[x])[0]; if (model === undefined) throw new CMError(`${o.old[0]} has no clubs in the database: tick the nations that belonged to it`);
    const t = target * NATION, keep = Buffer.from(nb.subarray(t, t + N_CONTINENT)); nb.copy(nb, t, model * NATION, model * NATION + NATION); keep.copy(nb, t); db.copyNationNames(model, target);
  }
  const moved = (n: number) => from.has(n), joined = res.joined;
  for (let c = 0; c < db.nDom; c++) if (moved(clubNation(db, c)) || eastSet.has(c)) { db.cbuf.writeInt32LE(target, c * CLUB + S.C_NATION); if (east) { for (const k of [S.C_DIV, S.C_LASTDIV, S.C_RESDIV]) db.cbuf.writeInt32LE(-2, c * CLUB + k); } joined.push(c); }
  res.clubs = joined.length; if (joined.length) db.dirty.add("club.dat");
  if (from.size || east) for (let s = 0; s < db.nStaff; s++) {
    const at = s * size, one = db.sbuf.readInt32LE(at + S.S_NATION1), two = db.sbuf.readInt32LE(at + S.S_NATION2);
    if (east ? one === f.active && eastSet.has(db.sbuf.readInt32LE(at + S.S_CLUB)) : moved(one)) { db.sbuf.writeInt32LE(target, at + S.S_NATION1); res.people++; }
    if (moved(two)) db.sbuf.writeInt32LE(target, at + S.S_NATION2);
    if ((moved(one) || moved(two)) && db.sbuf.readInt32LE(at + S.S_NATION1) === db.sbuf.readInt32LE(at + S.S_NATION2)) db.sbuf.writeInt32LE(-1, at + S.S_NATION2);
  }
  const move = (b: Buffer, z: number, at: number, fn: string, test: (n: number, i: number) => boolean): number => { let k = 0; for (let i = 0; (i + 1) * z <= b.length; i++) if (test(b.readInt32LE(i * z + at), i)) { b.writeInt32LE(target, i * z + at); dirty.add(fn); k++; } return k; };
  if (east) { const own = new Set(EAST_CITIES); res.cities = move(ci, CITY, 31, "city.dat", (n, i) => n === f.active && own.has(norm(decodeText(ci, i * CITY + 4, 26)))); }
  else if (from.size) {
    res.cities = move(ci, CITY, 31, "city.dat", moved); move(of, OF, 22, "officials.dat", moved);
    // the league code asks for the competitions of the nation that has the place: they move when the place has changed hands (takeCompetitions)
    res.competitions = move(cc, COMP, 93, "club_comp.dat", n => moved(n) && !holds.has(n)); move(sc, SC, 87, "staff_comp.dat", n => moved(n) && !holds.has(n)); res.left = [...holds].map(i => was[i]);
  }
  // newer databases keep the Yugoslav Cup without a nation, only for its winners: when the nation gets a league, its cup is its own again
  if (a.league || holds.size) { const own = new Set(Object.values(placeFor(o.old[0])?.names ?? {}).map(norm)); move(cc, COMP, 93, "club_comp.dat", (n, i) => n < 0 && own.has(norm(decodeText(cc, i * COMP + 4, 51)))); }
  for (let i = 0; i < N; i++) for (let k = 0; k < 3; k++) { const at = i * NATION + N_RIVALS + 4 * k; if (from.has(nb.readInt32LE(at)) && !from.has(i)) nb.writeInt32LE(-1, at); }
  // without clubs they must not keep their rank in the European cups: the places of a rank without clubs are lost
  for (const i of from) for (let k = 0; k < 6; k++) nb.writeDoubleLE(0, i * NATION + 224 + 8 * k);
  const n1 = counts(db); for (const i of [target, f.active, f.passive, ...parts]) if (i >= 0) { nb.writeInt32LE(n1.people[i], i * NATION + S.N_STAFF); nb.writeInt16LE(n1.clubs[i], i * NATION + S.N_CLUBS); }
  db.dirty.add("nation.dat");
  for (const [fn, b] of [["club_comp.dat", cc], ["staff_comp.dat", sc], ["city.dat", ci], ["officials.dat", of], ["club_comp_history.dat", ch], ["nation_comp_history.dat", nch]] as const) if (dirty.has(fn)) db.extra.set(fn, b);

  // ---- euro.cfg: the clubs that enter the European cups, under the English name of their nation
  let euro: string | null = null; const cfg = path.join(dir, "euro.cfg");
  if (fs.existsSync(cfg)) {
    const raw = fs.readFileSync(cfg, "latin1"), { nl, blocks } = euroBlocks(raw), id = new Map(was.map((n, i) => [norm(n), i] as [string, number])), rep = (l: string) => { const c = db.clubId.get(norm(l)); return c === undefined ? -1 : db.cbuf.readInt16LE(c * CLUB + S.C_REP); };
    const out: { head: string; lines: string[] }[] = []; let mine: { head: string; lines: string[] } | null = null, extra: string[] = [];
    for (const b of blocks) {
      const i = id.get(norm(b.head)) ?? -1; if (from.has(i)) { extra.push(...b.lines); if (!mine) out.push(mine = { head: db.nations[target], lines: [] }); continue; }
      if (east && i === f.active) { const [e, w] = [b.lines.filter(l => eastSet.has(db.clubId.get(norm(l)) ?? -1)), b.lines.filter(l => !eastSet.has(db.clubId.get(norm(l)) ?? -1))]; out.push({ head: b.head, lines: w }); if (e.length) out.push({ head: db.nations[target], lines: e }); continue; }
      if (i === target) { if (mine) mine.lines = b.lines; else out.push(mine = { head: db.nations[target], lines: b.lines.slice() }); } else out.push(b);
    }
    if (mine && extra.length) mine.lines = [...mine.lines.map((l, i) => [l, Math.max(rep(l), ...mine!.lines.slice(i + 1).map(rep))] as [string, number]), ...extra.map(l => [l, rep(l)] as [string, number])].sort((x, y) => y[1] - x[1]).map(x => x[0]);
    const text = filterEuroCfg(out.map(b => ["*" + b.head, ...b.lines].join(nl)).join(nl) + nl, euroNations(nb, db.cbuf, i => db.nations[i])); for (const d of text.dropped) res.notes.push(`euro.cfg: ${d.header.slice(1)} is left out (${d.why}).`);
    if (text.text !== raw) euro = text.text;
  }
  before(res.renames, euro); res.backup = db.save() ?? "";
  const c = new Database(dir), bad: string[] = [], n2 = counts(c); if (c.problems.length) bad.push(...c.problems);
  if (norm(c.nations[target]) !== norm(o.old[0]) || !n2.clubs[target]) bad.push(`${o.old[0]} has no clubs`); for (const i of parts) if (n2.clubs[i] || n2.people[i]) bad.push(`${c.nations[i]} still has clubs or people`);
  for (const i of [target, f.active, ...parts]) if (c.nbuf.readInt16LE(i * NATION + S.N_CLUBS) !== n2.clubs[i] || c.nbuf.readInt32LE(i * NATION + S.N_STAFF) !== n2.people[i]) bad.push(`the counters of ${c.nations[i]} are wrong`);
  if (bad.length) throw new CMError(`verification failed (${bad[0]}) - restore the backup ${res.backup}!`);
  return res;
}

/** the competitions of nations that have no clubs any more come to the nation that has them (after their place in the game has changed hands) */
export function takeCompetitions(dir: string, nation: string, parts: string[]): { competitions: number; backup: string } {
  const db = new Database(dir), to = row(db, [nation]), from = new Set(parts.map(p => row(db, [p]))); let n = 0; if (to < 0) throw new CMError(`nation "${nation}" is not in the database`);
  for (const [fn, z, at] of [["club_comp.dat", COMP, 93], ["staff_comp.dat", SC, 87]] as const) { const b = file(dir, fn); let any = false; for (let i = 0; (i + 1) * z <= b.length; i++) if (from.has(b.readInt32LE(i * z + at))) { b.writeInt32LE(to, i * z + at); any = true; n++; } if (any) db.extra.set(fn, b); }
  return { competitions: n, backup: n ? db.save() ?? "" : "" };
}
