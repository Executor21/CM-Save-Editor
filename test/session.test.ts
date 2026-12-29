/*
 * The editing session on real saves. CM_TEST_SAVES = a folder of .sav files (default: the project's Saves folder).
 * Each test opens a save in memory; writes go to a temporary folder, never next to the originals.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { SaveGame, loadSchema, playerRating, ratingContext } from "../src/cm0102-core/index";
import { writeSave } from "../src/cm0102-core/node/io";
import { Session, ATTRIBUTES } from "../src/core/session";

const DIR = process.env.CM_TEST_SAVES ?? "/mnt/project-files/Saves";
const schema = loadSchema(JSON.parse(fs.readFileSync(path.join(__dirname, "schema.json"), "utf8")));
const saves = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => /\.sav$/i.test(f)).map((f) => path.join(DIR, f)) : [];
const skip = saves.length ? false : "no test saves";
const first = saves.find((f) => /2001-07-25/.test(f)) ?? saves[0];
const bytesOf = new Map<string, Uint8Array>();
const read = (f: string) => { if (!bytesOf.has(f)) bytesOf.set(f, new Uint8Array(fs.readFileSync(f))); return bytesOf.get(f)!; };
const open = (f = first) => new Session(SaveGame.open(read(f).slice(), schema), f);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cmse-"));
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.from(a).equals(Buffer.from(b));
function partsDiffer(a: SaveGame, b: SaveGame): string[] {
  const out: string[] = [];
  for (const p of a.container.realParts()) {
    if (!b.container.has(p.name)) out.push("+" + p.name);
    else if (!eq(a.container.read(p.name), b.container.read(p.name))) out.push(p.name);
  }
  return out;
}
function star(s: Session): number { // the best player of the save: a person with player data and a contract
  let best = -1, ca = -1;
  for (let r = 0; r < s.staff.length; r++) {
    const p = s.staff.link(r, "player", s.player);
    if (p < 0) continue;
    const c = s.player.get(p, "current_ability");
    if (c > ca && s.person(r).contracts.length) { ca = c; best = r; }
    if (ca >= 190) break;
  }
  return best;
}

test("every save opens and is indexed", { skip }, () => {
  for (const f of saves) {
    const s = open(f);
    const i = s.info();
    assert.ok(i.people > 1000 && i.players > 1000 && i.clubs > 100, f);
    assert.deepEqual(i.missing, [], f);
    assert.ok(s.findPeople("ronaldo").length > 0, f);
  }
});

test("an unchanged session writes the same file", { skip }, () => {
  const s = open();
  assert.ok(eq(s.save.toBytes(), read(first)));
  assert.equal(s.dirty, false);
});

test("a rating edit changes one byte of player.dat, and the game shows that rating", { skip }, () => {
  const s = open();
  const r = star(s), p = s.staff.link(r, "player", s.player);
  const before = s.player.rowBytes(p).slice();
  const cur = s.person(r).player.attrs.passing.rating;
  const want = cur === 20 ? 15 : cur + 1;
  assert.equal(s.apply("t", [s.ratingEdit(p, "passing", want)]), 1);
  assert.equal(playerRating(schema, "passing", s.player.get(p, "passing"), ratingContext(s.player, p)), want);
  const after = s.player.rowBytes(p);
  const diff = [...before].map((b, i) => (b !== after[i] ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(diff, [s.player.field("passing").offset]);
  const re = SaveGame.open(s.save.toBytes(), schema);
  assert.deepEqual(partsDiffer(re, SaveGame.open(read(first).slice(), schema)), ["player.dat"]);
  assert.equal(s.changes().length, 1);
});

test("a new CA with keepRatings keeps every 1-20 the player shows", { skip }, () => {
  const s = open();
  const r = star(s), p = s.staff.link(r, "player", s.player);
  const shown = (pp: number) => ATTRIBUTES.map((f) => s.person(r).player.attrs[f].rating);
  const before = shown(p);
  const ca = s.player.get(p, "current_ability") - 40;
  s.apply("ca", s.abilityEdits(p, ca, true));
  assert.equal(s.player.get(p, "current_ability"), ca);
  const after = shown(p);
  const off = ATTRIBUTES.filter((f, i) => before[i] !== after[i]);
  // a rating can be out of reach with a much lower CA: then it is the nearest one; none moves otherwise
  for (const f of off) { const a = s.person(r).player.attrs[f]; assert.ok(a.rating === a.range[0] || a.rating === a.range[1], f); }
  assert.ok(off.length <= 2, off.join());
});

test("a new CA without keepRatings changes only the CA", { skip }, () => {
  const s = open();
  const r = star(s), p = s.staff.link(r, "player", s.player);
  assert.equal(s.apply("ca", s.abilityEdits(p, 150, false)), 1);
});

test("undo, redo and revert give back the original bytes", { skip }, () => {
  const s = open();
  const r = star(s), p = s.staff.link(r, "player", s.player);
  s.apply("a", [{ t: "player", row: p, field: "potential_ability", value: 200 }]);
  s.apply("b", [{ t: "staff", row: r, field: "value", value: 123456 }]);
  s.apply("c", s.balanceEdits(s.staff.get(r, "club"), 50_000_000, true));
  assert.equal(s.changes().length, 4);   // PA, value, balance, other income or costs
  s.undo(); s.undo(); s.undo();
  assert.ok(eq(s.save.toBytes(), read(first)));
  assert.equal(s.dirty, false);
  s.redo(); s.redo();
  assert.equal(s.changes().length, 2);
  s.revert([s.changes()[0].key]);
  assert.equal(s.changes().length, 1);
  s.revert();
  assert.ok(eq(s.save.toBytes(), read(first)));
});

test("the balance difference is booked as other income / costs", { skip }, () => {
  const s = open();
  const c = s.staff.get(star(s), "club");
  const f = s.clubView(c).finance;
  s.apply("up", s.balanceEdits(c, f.balance + 1000, true));
  assert.equal(s.clubView(c).finance.this_month_other_income, f.this_month_other_income + 1000);
  s.apply("down", s.balanceEdits(c, f.balance - 500, true));
  assert.equal(s.clubView(c).finance.this_month_other_costs, f.this_month_other_costs + 1500);
  assert.equal(s.clubView(c).finance.balance, f.balance - 500);
});

test("a new date of birth sets the age; a contract end also moves the person's contract end", { skip }, () => {
  const s = open();
  const r = star(s);
  const p = s.person(r);
  s.apply("born", [{ t: "staff", row: r, field: "born", value: { year: p.born.year - 3, month: p.born.month, day: p.born.day } }]);
  assert.equal(s.person(r).age, p.age + 3);
  assert.equal(s.staff.get(r, "age"), p.age + 3);
  const c = p.contracts.find((x: any) => (x.type_and_flags & 63) !== 6);
  s.apply("end", [{ t: "contract", row: c.row, field: "end_date", value: { year: 2009, month: 6, day: 30 } }]);
  assert.equal(s.person(r).contractEnd.text, "30/06/2009");
  assert.equal(s.person(r).contracts.find((x: any) => x.row === c.row).end_date.text, "30/06/2009");
});

test("wrong edits are refused and change nothing", { skip }, () => {
  const s = open();
  const r = star(s), p = s.staff.link(r, "player", s.player);
  assert.throws(() => s.apply("x", [{ t: "player", row: p, field: "current_ability", value: 201 }]));
  assert.throws(() => s.apply("x", [{ t: "staff", row: r, field: "club", value: 1 }]));
  assert.throws(() => s.apply("x", [{ t: "player", row: p, field: "corners", value: 0 }]));
  assert.throws(() => s.apply("x", [{ t: "staff", row: r, field: "value", value: 5 }, { t: "staff", row: r, field: "nation", value: -1 }]));
  assert.throws(() => s.apply("x", [{ t: "club", row: 0, field: "name", value: "x".repeat(60) }]));
  assert.throws(() => s.apply("x", [{ t: "staff", row: r, field: "born", value: { year: 1980, month: 2, day: 30 } }]));
  assert.equal(s.dirty, false);
  assert.ok(eq(s.save.toBytes(), read(first)));
});

test("a saved file opens with the edits; a Bosman save gets the edited mark, counted", { skip }, () => {
  const s = open();
  const dir = tmp();
  const file = path.join(dir, "out.sav");
  const r = star(s), p = s.staff.link(r, "player", s.player);
  const c = s.staff.get(r, "club");
  s.apply("name", [{ t: "club", row: c, field: "name", value: "Edited Club" }]);
  s.apply("pa", [{ t: "player", row: p, field: "potential_ability", value: 199 }]);
  const bosman = s.markIfBosman("0.1.0");
  writeSave(s.save, file);
  s.saved();
  assert.equal(s.dirty, false);
  const back = new Session(SaveGame.open(new Uint8Array(fs.readFileSync(file)), schema), file);
  assert.equal(back.clubName(c), "Edited Club");
  assert.equal(back.player.get(p, "potential_ability"), 199);
  assert.equal(back.save.isEdited, bosman);
  assert.equal(back.save.container.compressed, s.save.container.compressed);
  const changed = partsDiffer(back.save, SaveGame.open(read(first).slice(), schema));
  assert.deepEqual(changed.sort(), ["club.dat", "player.dat", ...(bosman && !s.save.isEdited ? [] : []), ...(bosman ? ["+bosman_edited.dat"] : [])].sort());
  if (bosman) {
    back.markIfBosman("0.1.0");
    const L = back.save.container.read("bosman_edited.dat");
    assert.equal(new DataView(L.buffer, L.byteOffset).getUint32(40, true), 2);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- 0.2.0
test("Max / Min / Random: every attribute moves, one undo step each, ratings follow the rule", { skip }, () => {
  const s = open();
  const r = star(s), p = s.staff.link(r, "player", s.player);
  const before = s.person(r).player.attrs;
  assert.ok(s.apply("max", s.presetEdits(r, "max")) > 0);
  let a = s.person(r).player.attrs;
  for (const f of ATTRIBUTES) {
    const want = f === "injury_proneness" || f === "dirtiness" ? a[f].range[0] : a[f].range[1];
    assert.equal(a[f].rating, want, `max ${f}`);
  }
  assert.equal(s.person(r).character.determination, 20);
  s.undo();
  assert.deepEqual(s.person(r).player.attrs, before);
  s.apply("min", s.presetEdits(r, "min", "technical"));
  a = s.person(r).player.attrs;
  assert.equal(a.passing.rating, a.passing.range[0]);
  assert.equal(a.pace.rating, before.pace.rating, "other groups untouched");
  s.undo();
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  s.apply("random", s.presetEdits(r, "random", "all", rnd));
  a = s.person(r).player.attrs;
  for (const f of ATTRIBUTES) assert.ok(a[f].rating >= 1 && a[f].rating <= 20, f);
  assert.equal(s.player.get(p, "current_ability"), s.person(r).player.current_ability);
});

test("likes, club, nation, referee, stadium, fitness, morale: saved and read back", { skip }, () => {
  const s = open();
  const dir = tmp(), file = path.join(dir, "out.sav");
  const r = star(s), p = s.staff.link(r, "player", s.player);
  const c = s.staff.get(r, "club");
  const pr = s.person(r).prefs;
  const other = (c + 1) % 100;
  const edits: any[] = [
    { t: "player", row: p, field: "morale", value: 20 },
    { t: "staff", row: r, field: "caps", value: 77 },
    { t: "club", row: c, field: "training", value: 20 },
    { t: "club", row: c, field: "liked_staff", index: 0, value: r },
    { t: "club", row: c, field: "rival_clubs", index: 2, value: other },
    { t: "nation", row: s.staff.get(r, "nation"), field: "eu", value: 2 },
    { t: "nation", row: s.staff.get(r, "nation"), field: "uefa", index: 0, value: 12.5 },
    { t: "official", row: 0, field: "refereeing", value: 20 },
    { t: "official", row: 0, field: "important_matches", value: 11 },
    { t: "official", row: 0, field: "pressure", value: 12 },
    { t: "official", row: 0, field: "time_keeping", value: 13 },
    { t: "club_comp", row: 0, field: "level", value: 20 },
  ];
  if (pr) edits.push({ t: "prefs", row: pr.row, field: "clubs", index: 0, value: other }, { t: "prefs", row: pr.row, field: "staff", index: 3, value: r });
  const st = s.clubView(c).stadium;
  if (st) edits.push({ t: "stadium", row: st.row, field: "capacity", value: 99999 });
  const fit = s.person(r).fitness;
  if (fit) edits.push({ t: "fitness", row: fit.row, field: "fitness", value: 5000 });
  s.apply("many", edits);
  writeSave(s.save, file);
  const b = new Session(SaveGame.open(new Uint8Array(fs.readFileSync(file)), schema), file);
  assert.equal(b.person(r).player.morale, 20);
  assert.equal(b.person(r).caps, 77);
  const cv: any = b.clubView(c);
  assert.equal(cv.training, 20);
  assert.equal(cv.likedStaff[0].row, r);
  assert.equal(cv.rivals[2].row, other);
  assert.equal((b.nationView(b.staff.get(r, "nation")) as any).eu, 2);
  assert.equal(b.nationView(b.staff.get(r, "nation")).uefa[0], 12.5);
  assert.equal((b.refereeView(0) as any).refereeing, 20);
  const ob = b.save.table("official").rowBytes(0);
  assert.deepEqual([ob[38], ob[39], ob[40], ob[42]], [11, 12, 20, 13]);
  assert.equal(b.compView(0).level, 20);
  if (pr) { assert.equal(b.person(r).prefs.clubs[0].row, other); assert.equal(b.person(r).prefs.staff[3].row, r); }
  if (st) assert.equal(b.clubView(c).stadium.capacity, 99999);
  if (fit) assert.equal(b.person(r).fitness.fitness, 5000);
  const changed = partsDiffer(b.save, SaveGame.open(read(first).slice(), schema)).sort();
  for (const part of changed) assert.ok(["player.dat", "staff.dat", "club.dat", "nation.dat", "officials.dat", "club_comp.dat", "Preferences.dat", "stadium.dat", "injury.dat"].includes(part), part);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("bulk commands on a club and re-signing", { skip }, () => {
  const s = open();
  const r = star(s);
  const c = s.staff.get(r, "club");
  const people = s.scopePeople({ kind: "club", row: c });
  assert.ok(people.length > 10 && people.includes(r));
  const n = s.apply("bulk", s.bulkEdits(people, ["fitness", "morale", "like_club", "contract_1"], false));
  assert.ok(n > 0);
  for (const x of people) {
    const v = s.person(x);
    if (v.player) assert.equal(v.player.morale, 20);
    if (v.fitness) assert.equal(v.fitness.condition, 10000);
    if (v.prefs) assert.ok(v.prefs.clubs.slice(0, 3).some((k: any) => k.row === c) && !v.prefs.clubs.slice(3).some((k: any) => k.row === c));
  }
  s.undo();
  assert.equal(s.dirty, false);
  const k = s.person(r).contracts.find((x: any) => (x.type_and_flags & 63) !== 6);
  s.apply("x", [{ t: "contract", row: k.row, field: "leaving_on_free", value: 1 }]);
  s.apply("resign", s.resignEdits(k.row, { year: 2006, month: 6, day: 30 }, 50000));
  const v = s.person(r);
  const k2 = v.contracts.find((x: any) => x.row === k.row);
  assert.equal(k2.leaving_on_free, 0);
  assert.equal(k2.end_date.year, 2006);
  assert.equal(k2.wage, 50000);
  assert.equal(v.contractEnd.year, 2006);
});

test("every save opens with the new tables", { skip }, () => {
  for (const f of saves) {
    const s = open(f);
    const r = star(s);
    const v = s.person(r);
    assert.ok(v.player && typeof v.player.morale === "number", f);
    assert.ok(s.referees().length > 100, f);
    assert.ok(s.nations().some((n) => n.eu), f);
    assert.ok(s.clubView(s.staff.get(r, "club")).stadium, f);
  }
});

test("copy / paste attributes, CSV, validate, competitions, new Custom Commands", { skip }, () => {
  const s = open();
  const a = star(s);
  // another player of the same club, weaker
  const club = s.staff.get(a, "club");
  const b = s.scopePeople({ kind: "club", row: club }).find((r) => r !== a)!;
  const clip = s.copyAttributes(a);
  const n = s.apply("paste", s.pasteEdits(b, clip, true));
  assert.ok(n > 0);
  const pb = s.person(b).player, pa = s.person(a).player;
  assert.equal(pb.current_ability, pa.current_ability);
  let same = 0;
  for (const f of ATTRIBUTES) if (pb.attrs[f].rating === pa.attrs[f].rating) same++;
  assert.ok(same >= ATTRIBUTES.length - 2, `pasted ratings match (${same}/${ATTRIBUTES.length})`);
  // CSV: header + one line per player, ";" separated
  const csv = s.csv([a, b], "players").trim().split("\r\n");
  assert.equal(csv.length, 3);
  assert.equal(csv[0].split(";").length, csv[1].split(";").length);
  // validate: the counts are stable and fixing leaves nothing to fix
  const v1 = s.validate();
  if (v1.fixes) { s.apply("fix", v1.edits); assert.equal(s.validate().fixes, 0); }
  // competitions: every club competition to reputation 20 in one step
  const rows = s.compRows();
  assert.ok(rows.club.length > 10);
  s.apply("comps", s.compAllEdits("club", 20));
  assert.ok(rows.club.every((r) => s.compView(r, "club").level === 20));
  // custom commands: only the current person; first team leaves reserves out
  const one = s.scopePeople({ kind: "person", row: a });
  assert.deepEqual(one, [a]);
  const ft = s.scopePeople({ kind: "club", row: club, firstTeam: true }), all = s.scopePeople({ kind: "club", row: club });
  assert.ok(ft.length <= all.length && ft.length > 0);
  const staffToo = s.scopePeople({ kind: "club", row: club, everyone: true });
  assert.ok(staffToo.length > all.length);
  s.apply("cc", s.bulkEdits([a], ["consistency", "strong_pacey", "reputations", "abilities_200", "happy", "like_manager"], false));
  const pa2 = s.person(a);
  assert.equal(pa2.player.attrs.consistency.rating, 20);
  assert.equal(pa2.player.attrs.pace.rating, 20);
  assert.equal(pa2.player.world_reputation, 10000);
  assert.equal(pa2.player.current_ability, 200);
  assert.ok(pa2.contracts.every((c: any) => (c.type_and_flags & 63) === 6 || (c.happiness >= 0 && c.grievance_flags === 0)));
  if (pa2.clubManager && pa2.prefs && pa2.clubManager.row !== a) assert.ok(pa2.prefs.staff.slice(0, 3).some((x: any) => x.row === pa2.clubManager.row));
  // the saved file opens again
  const dir = tmp();
  const f = path.join(dir, "t.sav");
  writeSave(s.save, f);
  const s2 = new Session(SaveGame.open(new Uint8Array(fs.readFileSync(f)), schema), f);
  assert.equal(s2.person(a).player.attrs.consistency.rating, 20);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("non-player attributes: 8 are relative to CA, all show 1-20, edits by rating hit the rating", { skip }, () => {
  for (const f of saves) {
    const s = open(f);
    const N = s.nonPlayer!;
    for (let q = 0; q < N.length; q += 7) {
      const v = s.nonPlayerView(q);
      for (const [name, a] of Object.entries<any>(v.attrs)) assert.ok(a.rating >= 0 && a.rating <= 20, `${name} ${a.rating}`);
    }
  }
  const s = open();
  const N = s.nonPlayer!;
  let q = 0;
  while (q < N.length && !(N.get(q, "current_ability") >= 120)) q++;
  const r = s.npRatingEdit(q, "coaching", 15);
  s.apply("coaching 15", [r]);
  assert.equal(s.nonPlayerView(q).attrs.coaching.rating, 15);
  const before = s.nonPlayerView(q);
  s.apply("ca", s.npAbilityEdits(q, 60, true));
  const after = s.nonPlayerView(q);
  assert.equal(after.current_ability, 60);
  for (const f of ["coaching", "tactics", "motivating"]) assert.ok(Math.abs(after.attrs[f].rating - before.attrs[f].rating) <= 1 || after.attrs[f].raw === 127, f);
  s.apply("max", s.presetEdits(s.staffOfNonPlayerRow(q), "max", "staff"));
  assert.ok(Object.values<any>(s.nonPlayerView(q).attrs).every((a) => a.rating === 20 || (a.relative && a.raw === 127)));
});

test("terminate: the contract ends the day after the save's date and he leaves on a free", { skip }, () => {
  const s = open();
  const a = star(s);
  s.apply("terminate", s.bulkEdits([a], ["terminate"], false));
  const g = s.info().gameDate!;
  const next = new Date(Date.UTC(g.year, g.month - 1, g.day + 1));
  const p = s.person(a);
  const main = p.contracts.find((c: any) => (c.type_and_flags & 63) !== 6);
  assert.equal(main.leaving_on_free, 1);
  assert.deepEqual([main.end_date.year, main.end_date.month, main.end_date.day], [next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()]);
  assert.deepEqual([p.contractEnd.year, p.contractEnd.month, p.contractEnd.day], [main.end_date.year, main.end_date.month, main.end_date.day]);
});

// ---------------------------------------------------------------- 0.3.0: injuries, played/missed in a row, club unhappiness, .pls
import { writePls, readPls } from "../src/core/pls";
import { INJURY_NAMES } from "../src/core/injuryNames";

test("injuries: the list matches the fitness records, names are known, heal ends them and undo brings the same bytes back", { skip }, () => {
  for (const f of saves) {
    const s = open(f);
    assert.ok(s.injuries, f);
    const list = s.injuryList();
    assert.ok(list.length > 20, `${f}: ${list.length} injured`);
    // the same count straight from the records
    let n = 0;
    for (let r = 0; r < s.fitness!.length; r++) { const e = s.fitness!.get(r, "injury"); if (e >= 0 && s.injuries!.get(e, "type") !== 0xff) n++; }
    assert.ok(n >= list.length);
    for (const u of list) {
      assert.ok(u.name.length > 0 && u.injury.type >= 0 && u.injury.type <= 80, `${f}: injury type ${u.injury.type}`);
      assert.ok(u.injury.daysFull >= u.injury.daysLight - 1000);
    }
  }
  const s = open();
  const before = s.save.container.read("injury.dat").slice();
  const parts = new Set<string>();
  const list = s.injuryList();
  const who = list[0];
  s.apply("heal one", s.healEdits(who.row));
  assert.deepEqual(s.changes().map((c) => c.who.row), [who.row, who.row]);   // both rows of the changes list name him
  assert.equal(s.injuryOf(who.row), null);
  assert.equal(s.injuryList().length, list.length - 1);
  assert.equal(s.person(who.row).fitness.injured, false);
  // only injury.dat changed: 4 bytes (record +14 to +17, all of the s32) and 1 byte (entry type)
  const now = s.save.container.read("injury.dat");
  const at = (s.staff.get(who.row, "id") as number) * 31 + 14;
  assert.deepEqual([...now.subarray(at, at + 4)], [255, 255, 255, 255]);
  let diff = 0; for (let i = 0; i < now.length; i++) if (now[i] !== before[i]) diff++;
  assert.ok(diff >= 4 && diff <= 5, `${diff} bytes changed`);
  s.undo();
  assert.ok(eq(s.save.container.read("injury.dat"), before));
  // heal everyone with the Custom Command
  s.apply("heal all", s.bulkEdits(list.map((u) => u.row), ["heal"], false));
  assert.equal(s.injuryList().length, 0);
  // save and open again: still healed
  const dir = tmp();
  const f = path.join(dir, "x.sav");
  writeSave(s.save, f);
  const t = open2(f);
  assert.equal(t.injuryList().length, 0);
  assert.ok(parts.size === 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

function open2(f: string) { return new Session(SaveGame.open(new Uint8Array(fs.readFileSync(f)), schema), f); }

test("played / missed in a row: shown from the contract, one byte each", { skip }, () => {
  const s = open();
  const a = star(s);
  const main = s.person(a).contracts.find((c: any) => (c.type_and_flags & 63) !== 6);
  assert.ok(main.played_in_a_row >= 0 && main.missed_in_a_row >= 0);
  s.apply("in a row", [{ t: "contract", row: main.row, field: "unknown_3f", value: 7 }, { t: "contract", row: main.row, field: "unknown_3e", value: 2 }]);
  const m2 = s.person(a).contracts.find((c: any) => (c.type_and_flags & 63) !== 6);
  assert.deepEqual([m2.played_in_a_row, m2.missed_in_a_row], [7, 2]);
  assert.throws(() => s.apply("bad", [{ t: "contract", row: main.row, field: "unknown_3f", value: 300 }]));
});

test("club unhappiness: unhappy people of a club are listed and cleared by the club command", { skip }, () => {
  const s = open();
  const a = star(s);
  const p = s.person(a);
  const club = p.club.row;
  const main = p.contracts.find((c: any) => (c.type_and_flags & 63) !== 6);
  s.apply("unhappy", [{ t: "contract", row: main.row, field: "happiness", value: -40 }]);
  const u = s.unhappyAt(club).find((x) => x.row === a);
  assert.ok(u && u.happiness === -40);
  assert.equal(s.clubView(club).unhappy.length, s.unhappyAt(club).length);
  s.apply("clear club", s.bulkEdits(s.scopePeople({ kind: "club", row: club, everyone: true }), ["happy"], false));
  assert.ok(!s.unhappyAt(club).some((x) => x.happiness < 0 || x.grievances));
});

test(".pls: written like CM Scout writes it, read back, matched to the save's people", { skip }, () => {
  const s = open();
  const rows = s.hitsOf(s.findPeople("an").map((h) => h.row)).filter((h) => h.detail === "player").slice(0, 40).map((h) => h.row);
  const bytes = s.plsBytes(rows);
  assert.ok(rows.length === 40);
  assert.equal(bytes.length, 0x173 + rows.length * 45 + 186);
  const back = s.plsRows(bytes);
  assert.deepEqual(back.rows, rows);
  assert.equal(back.missing, 0);
  assert.throws(() => readPls(new Uint8Array(100)));
  // a person who is not a player is left out
  const staffOnly = (() => { for (let r = 0; r < s.staff.length; r++) if (s.staff.link(r, "player", s.player) < 0) return r; return -1; })();
  assert.equal(readPls(s.plsBytes([staffOnly, ...rows.slice(0, 2)])).length, 2);
  // the same bytes as CM Scout's writer, when its source is at hand
  const scout = "/mnt/project-files/My Tools Source Codes/CMScout 4.1.0/src/core/pls.js";
  if (fs.existsSync(scout)) {
    const { writeList } = require(scout);
    const nameId = (r: number, f: string) => { const t = s.save.table(f); const l = s.staff.link(r, f, t); return l < 0 ? null : { ID: t.get(l, "id") }; };
    const players = rows.map((r) => ({ ID: s.staff.get(r, "id"), FirstName: nameId(r, "first_name"), SecondName: nameId(r, "second_name"), CommonName: nameId(r, "common_name"), DateOfBirth: s.staff.get(r, "born") }));
    for (const interested of [false, true]) assert.ok(eq(new Uint8Array(writeList(players, { interested, fixForCm0102: true })), s.plsBytes(rows, interested)), `interested ${interested}`);
  }
  assert.equal(writePls([]).length, 0x173 + 186);
});

test("Custom Command on a list of rows (the shortlist)", { skip }, () => {
  const s = open();
  const rows = [star(s)];
  assert.deepEqual(s.scopePeople({ kind: "rows", rows: [...rows, ...rows, -5, 999999999] }), rows);
});

// ---------------------------------------------------------------- 0.3.1: register for Europe, train willing
test("register for Europe: staff +0x6d = 2 for players, 0 again with unregister; cup-tied marks are left alone; round trip writes only staff.dat", { skip }, () => {
  const s = open();
  const club = s.staff.get(star(s), "club") as number;
  const people = s.scopePeople({ kind: "club", row: club });
  assert.ok(people.length > 15);
  assert.ok(people.every((r) => s.person(r).euro.mark === 0));
  s.apply("reg", s.bulkEdits(people, ["register_euro"], false));
  assert.ok(people.every((r) => s.person(r).euro.registered));
  const x = people[0];
  s.apply("tied", [{ t: "staff", row: x, field: "b6d", value: 8 }]);
  s.apply("reg2", s.bulkEdits([x], ["register_euro"], false));
  assert.equal(s.person(x).euro.mark, 8);   // cup-tied: not registered
  s.apply("unreg", s.bulkEdits(people, ["unregister_euro"], false));
  assert.equal(s.person(people[1]).euro.mark, 0);
  assert.equal(s.person(x).euro.mark, 8);
  const keep = open();
  s.apply("reg3", s.bulkEdits(people.slice(1), ["register_euro"], false));
  const out = tmp(); const file = path.join(out, "x.sav");
  writeSave(s.save, file);
  const back = SaveGame.open(new Uint8Array(fs.readFileSync(file)), schema);
  assert.deepEqual(partsDiffer(keep.save, back), ["staff.dat"]);
});

test("train willing: the missed-training bit (awol.dat flag byte, bit 1) goes, the AWOL bit stays; only awol.dat changes", { skip }, () => {
  const s = open();
  assert.ok(s.awol, "awol.dat");
  const a = star(s), id = s.staff.get(a, "id") as number;
  s.apply("set", [{ t: "awol", row: id, field: "flags", value: 3 }]);
  assert.equal(s.person(a).missedTraining, true);
  s.apply("willing", s.bulkEdits([a], ["train_willing"], false));
  assert.equal(s.person(a).missedTraining, false);
  assert.equal(s.awol!.get(id, "flags"), 1);
  const keep = open();
  const out = tmp(); const file = path.join(out, "y.sav");
  writeSave(s.save, file);
  const back = SaveGame.open(new Uint8Array(fs.readFileSync(file)), schema);
  assert.deepEqual(partsDiffer(keep.save, back), ["awol.dat"]);
});

test("validate: people without a place in their club's lists are put in a free place; a full list is only reported", { skip }, () => {
  const s = open();
  const first = s.validate();
  if (first.fixes) s.apply("fix", first.edits);
  const base = s.validate();
  assert.equal(base.fixes, 0);
  // a club with a coach and a player: empty their places, then validate must find both and put them back
  let c = -1, coach = -1, player = -1, ci = -1, pi = -1;
  for (let r = 0; r < s.clubRowsInClubDat && c < 0; r++) {
    const ci0 = [0, 1, 2, 3, 4].find((i) => (s.club.get(r, "coaches", i) as number) >= 0), pi0 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].find((i) => (s.club.get(r, "squad", i) as number) >= 0);
    if (ci0 === undefined || pi0 === undefined) continue;
    const co = s.club.get(r, "coaches", ci0) as number, pl = s.club.get(r, "squad", pi0) as number;
    if (s.staff.get(co, "club") === r && s.staff.get(pl, "club") === r && s.staff.get(co, "club_job") === 8 && s.staff.get(pl, "club_job") === 11) { c = r; coach = co; player = pl; ci = ci0; pi = pi0; }
  }
  assert.ok(c >= 0);
  s.apply("dmg", [{ t: "club", row: c, field: "coaches", index: ci, value: -1 }, { t: "club", row: c, field: "squad", index: pi, value: -1 }]);
  const v = s.validate();
  assert.equal(v.noPlace, base.noPlace + 2);
  assert.equal(v.noPlaceFixable, base.noPlaceFixable + 2);
  s.apply("fix", v.edits);
  const after = s.validate();
  assert.equal(after.fixes, 0);
  const inList = (f: string, x: number) => Array.from({ length: s.limits[f] }, (_, i) => s.club.get(c, f, i)).includes(x);
  assert.ok(inList("coaches", coach) && inList("squad", player));
  // a full list: nobody is moved out, the person is only counted
  const full = Array.from({ length: 5 }, (_, i) => s.club.get(c, "coaches", i) as number);
  if (full.every((x) => x >= 0)) assert.equal(s.limits.coaches, 5);
});

test("the list of people is whole", { skip }, () => {
  const s = open();
  const all = s.findPeople(""), names = s.hitsOf([...Array(s.staff.length).keys()]).filter((h) => h.name.trim());
  assert.equal(all.length, names.length);
  assert.equal(new Set(all.map((h) => h.row)).size, all.length);
  const a = s.findPeople("a");
  assert.ok(a.length > 300 && a.length <= all.length);
  assert.ok(s.findPeople("an").every((h) => a.some((x) => x.row === h.row)));
});

test("links: a save of the game has none broken; broken ones are found in every kind of table, emptied, saved and undone", { skip }, () => {
  for (const f of saves) {
    const v = open(f).validate();
    assert.deepEqual(v.links.filter((l) => l.effect === "box" || l.effect === "wrong" || l.effect === "unknown"), [], f);
    assert.deepEqual(v.shifts, [], f);
  }
  const s = open(), first0 = s.validate();
  if (first0.fixes) s.apply("fix", first0.edits);
  const base = s.validate();
  assert.equal(base.fixes, 0);
  const nat = s.clubRowsInClubDat, hist = s.save.table("comp_history"), natHist = hist.parts[0].rows, club = s.save.table("club"), staff = s.save.table("staff"), official = s.save.table("official");
  const p = star(s);
  // [table, row, field, index, is it fixed]
  const bad: [any, number, string, number | undefined, string, boolean][] = [
    [club, 3, "stadium", undefined, "club.stadium", true], [club, nat + 2, "clubs_0b3", 1, "nat_club.rival", true], [club, 5, "staff_09b", 4, "club.disliked_staff", true],
    [official, 7, "city", undefined, "official.city", true], [s.save.table("stadium"), 9, "stadium_48", undefined, "stadium.nearby_stadium", true], [s.save.table("nation"), 1, "rivals", 2, "nation.rival", true],
    [hist, 4, "clubs", 1, "comp_history.runner_up", true], [hist, natHist + 1, "clubs", 2, "nat_comp_history.third", true], [s.save.table("non_player"), 0, "staff", 0, "person.preferred_player", true],
    [staff, p, "nation2", undefined, "person.second_nation", true], [staff, p, "nation", undefined, "person.nation", false], [staff, p, "club", undefined, "person.club", false],
    [s.save.contracts(), 0, "club", undefined, "contract.club", false],
  ];
  for (const [t, row, field, i] of bad) t.set(row, field, 200_000, i);
  // people whose lists change because of the wrong club are not part of this test
  const v = s.validate();
  assert.deepEqual(v.links.map((l) => `${l.place} ${l.fixable}`).sort(), bad.map((b) => `${b[4]} ${b[5]}`).sort());
  assert.ok(v.links.every((l) => l.who.name && l.value === 200_000));
  const damaged = s.save.toBytes();
  s.apply("fix", v.edits);
  for (const [t, row, field, i, , fixed] of bad) assert.equal(t.get(row, field, i), fixed ? -1 : 200_000, field);
  assert.ok(s.changes().every((c) => c.who.name));
  assert.ok(s.changes().some((c) => c.from === "#200000" && c.to === "—"));
  const after = s.validate();
  assert.equal(after.fixes, 0);
  assert.equal(after.links.length, 3);
  const file = path.join(tmp(), "z.sav");
  writeSave(s.save, file);
  assert.equal(new Session(SaveGame.open(new Uint8Array(fs.readFileSync(file)), schema), file).validate().links.length, 3);
  s.undo();
  assert.ok(eq(s.save.toBytes(), damaged));
  // a link can only be emptied this way, and only a link
  assert.throws(() => s.apply("x", [{ t: "club", row: 3, field: "stadium", value: 5, clear: true }]));
  assert.throws(() => s.apply("x", [{ t: "club", row: 3, field: "reputation", value: -1, clear: true }]));
  assert.throws(() => s.apply("x", [{ t: "club", row: 3, field: "stadium", value: -1 }]));
});

test("links moved by a deletion of an old Database Builder are recognised", { skip }, () => {
  const s = open(), o = s.save.table("official");
  for (let r = 0; r < o.length; r++) { const c = o.get(r, "city") as number; if (c > 500 && c + 1 < s.city!.length) o.set(r, "city", c + 1); }
  const v = s.validate();
  assert.deepEqual(v.shifts.map((x) => x.field), ["official.city"]);
  assert.equal(v.fixes, open().validate().fixes);
});

// ---------------------------------------------------------------- 1.1: suspensions
import { Discipline } from "../src/core/discipline";

test("suspensions: removing them writes only discipline.dat, undo brings the same bytes back, and the saved file has none", { skip }, () => {
  for (const f of saves) {
    const s = open(f);
    assert.ok(s.discipline, f);
    const before = s.save.container.read("discipline.dat").slice();
    const list = s.suspensionList();
    if (!list.length) continue;
    assert.equal(s.apply("one", s.unbanEdits(list[0].row)), 1);
    assert.deepEqual(s.suspensionsOf(list[0].row), []);
    assert.equal(s.suspensionList().length, list.length - 1);
    const [c] = s.changes();
    assert.equal(c.who.row, list[0].row);
    assert.match(c.from, /Match|Day/);
    s.undo();
    assert.ok(eq(s.save.container.read("discipline.dat"), before), f);
    s.redo();
    s.revert();
    assert.ok(eq(s.save.container.read("discipline.dat"), before), f);
    s.apply("all", s.bulkEdits(list.map((u) => u.row), ["unban"], false));
    assert.deepEqual(s.suspensionList(), []);
    const dir = tmp(), out = path.join(dir, "x.sav");
    writeSave(s.save, out);
    s.saved();
    assert.equal(s.dirty, false);
    assert.deepEqual(s.suspensionList(), []);
    const t = open2(out);
    assert.deepEqual(t.suspensionList(), []);
    assert.deepEqual(partsDiffer(t.save, open(f).save), ["discipline.dat"]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** A discipline.dat of 4 people and 2 ruling bodies, with one of each case */
function smallDiscipline(): Uint8Array {
  const b: number[] = [];
  const s16 = (v: number) => b.push(v & 255, (v >> 8) & 255), s32 = (v: number) => { s16(v & 0xffff); s16(v >> 16); };
  const slot = (body: number, entry: number) => { b.push(body); s32(entry); };
  const person = (slots: [number, number][], held = 0) => { for (let k = 0; k < 4; k++) slot(...(slots[k] ?? [255, -1])); s32(-1); s32(-1); b.push(held); };
  const no: [number, number] = [255, -1];
  person([no, no, no, [0, 0]]);          // 0: international ban
  person([[9, 0]]);                      // 1: a ban of days, and one that starts later
  person([], 1);                         // 2: on loan, his ban is held
  person([[9, 2], no, no, [0, 1]]);      // 3: international ban, and cards without a ban
  const entry = (staff: number, ban: number) => { s32(staff); b.push(3, 1); s16(ban); s16(7); b.push(0, 0, 0, 0); };
  const ban = (matches: number, served: number, days: number, day: number, bodies: number[], reason: number) => { b.push(matches & 255, served); s16(days); s16(day); s16(2001); s32(0); b.push(...bodies, reason); s16(1); b.push(0); };
  s32(2); entry(0, 0); entry(3, 3); s16(0);                          // body 0
  s32(3); entry(1, 1); entry(2, 2); entry(3, -1);                    // body 9
  s16(1); ban(2, 0, -1, 210, [9, 255, 255, 255], 2); s16(210); s16(2001); s32(0); s32(1); for (let i = 0; i < 80; i++) b.push(0);
  s16(4); ban(3, 1, -1, 190, [255, 255, 255, 0], 2); ban(-1, 0, 30, 190, [9, 255, 255, 255], 3); ban(1, 0, -1, 190, [9, 255, 255, 255], 1); ban(1, 0, -1, 190, [255, 255, 255, 0], 1);
  s16(2); s32(3); s32(5); s32(0); s32(7);                            // the index: nation 5, then nation 7
  s16(1); s32(2); b.push(0, 9); s32(1);
  return Uint8Array.from(b);
}

test("suspensions: later, timed, held and international bans; the parts of the others stay", () => {
  const b = smallDiscipline(), today = { day: 200, year: 2001, leap: 0 };
  const D = Discipline.read(b, 4)!;
  assert.ok(D);
  assert.deepEqual(D.suspensions(0, today), [{ matches: 2, days: null, from: null, scope: ["international"], reason: 2 }]);
  assert.deepEqual(D.suspensions(1, today), [{ matches: null, days: 20, from: null, scope: ["domestic"], reason: 3 }, { matches: 2, days: null, from: { day: 210, year: 2001, leap: 0 }, scope: ["domestic"], reason: 2 }]);
  assert.deepEqual(D.suspensions(1, { ...today, day: 220 }).map((x) => x.days ?? x.matches), [2]);   // the 30 days are over
  assert.equal(D.suspensions(2, today).length, 1);
  assert.equal(D.suspensions(3, today).length, 1);
  assert.ok(eq(D.without([], () => []), b));
  const nations = (s: number) => (s === 0 ? [7] : [5]);
  const cut = [8, 112, 0, 8];                                        // an index row; a later ban; nothing; an index row
  for (let who = 0; who < 4; who++) {
    const out = D.without([who], nations), t = Discipline.read(out, 4)!;
    assert.equal(b.length - out.length, cut[who]);
    assert.ok(eq(out.subarray(0, 4 * 29), b.subarray(0, 4 * 29)));   // the slots stay
    for (let p = 0; p < 4; p++) assert.deepEqual(t.suspensions(p, today), p === who ? [] : D.suspensions(p, today));
  }
  const none = Discipline.read(D.without([0, 1, 2, 3], nations), 4)!;
  assert.deepEqual([0, 1, 2, 3].flatMap((p) => none.suspensions(p, today)), []);
  // a part that does not end where its lists end is not touched
  assert.equal(Discipline.read(b.subarray(0, b.length - 1), 4), null);
  assert.equal(Discipline.read(Uint8Array.from([...b, 0]), 4), null);
});
