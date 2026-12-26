// Re-slot (old databases, 1965 to 1980): the makers of the old databases (70-71: davdav's CM84 exe + Names Editor) REUSE the exe's league slots for
// other leagues: the exe's "Finnish First Division North and South" hold the two Norwegian second groups (8 clubs), "Danish Premier Division" holds
// the East German Oberliga, "Japanese J-League 1" holds the Chilean league ... and their own exe has the league sizes changed (14 clubs in Portugal,
// 16 in Spain). The clean cm0102.exe cannot do that: it builds every league of a nation from clubs of the SAME nation in the SAME slot, with the
// size written in its code (por_prm..cpp 76 = fewer than 18 clubs, fin_first..cpp 81 = fewer than 10 in the North group ...).
//
// So the clubs are put into the slots of the clean exe by nation: for every nation that the clean database has leagues for (and that is played),
// its real clubs are sorted by the strength of their old league and dealt into the clean database's slots of that nation (same pairs of division
// and reserve division, same sizes); the missing places get new empty clubs; the rest go to the nation's lower division. Clubs of nations that the
// clean exe has no league for leave the slots (no division).
import * as fs from "fs";
import * as path from "path";
import { decodeText } from "./text";
import { KEY_SLOTS } from "./gamekeys";
import { minClubs } from "./rules";
import { UPDATE_NAMES } from "./updatenames";

const CLUB = 581, COMP = 107, NATION = 290;
const low = (s: string) => String(s ?? "").trim().toLowerCase();
const NONE = -2;
/** the national cups take their small clubs from the nation's lower division (Finnish Cup: 44 of up to 80): it must hold enough clubs */
const LOWER_CAP = 100;
/** league sizes of the exe (read from the Rust port, CM Limits file) that DIVISION_MIN_CLUBS does not have */
const EXTRA: Record<string, number> = { "norwegian first division": 16, "swedish second division east svealand": 12, "swedish second division east gotaland": 12, "swedish second division west svealand": 12, "swedish second division west gotaland": 12, "swedish second division south gotaland": 12 };

export interface ReslotCtx {
  F: Record<string, Buffer>; gameData: string; report: string[]; changed: Set<string>;
  nationName: string[]; playable: (nation: string) => boolean;
  addNewClubs: (list: { name: string; nation?: string }[]) => number;
  /** nations that keep the earlier steps of Adapt (Brazil: state leagues, USA: the twelve MLS clubs, Japan keeps its shared-league logic) */
  skip: Set<string>;
  /** the database folder (stadium.dat and city.dat: where a club plays) */
  dir?: string;
}
export interface ReslotResult { nations: number; assigned: number; fillers: number; cleared: number }

const alias = (n: string) => { const l = low(n); return l === "holland" ? "netherlands" : l === "netherlands" ? "holland" : ""; };

export function reslot(c: ReslotCtx): ReslotResult {
  const { F, report, changed } = c;
  const res: ReslotResult = { nations: 0, assigned: 0, fillers: 0, cleared: 0 };
  const g = (f: string) => path.join(c.gameData, f);
  if (!fs.existsSync(g("club.dat")) || !fs.existsSync(g("club_comp.dat")) || !fs.existsSync(g("nation.dat"))) return res;
  const rc = fs.readFileSync(g("club.dat")), rcc = fs.readFileSync(g("club_comp.dat")), rn = fs.readFileSync(g("nation.dat"));
  const rcName: string[] = []; for (let i = 0; i + COMP <= rcc.length; i += COMP) rcName.push(decodeText(rcc, i + 4, 51).trim());
  const rnName: string[] = []; for (let i = 0; i + NATION <= rn.length; i += NATION) rnName.push(decodeText(rn, i + 4, 51).trim());
  // the spellings of one competition (the exe's key names and the names of the CM0102 database) are one group
  const grp = new Map<string, number>(); let gi = 0;
  for (const [kind, alts] of KEY_SLOTS) { if (kind !== "comp") continue; gi++; for (const a of alts) grp.set(low(a), gi); }
  const oldOf = new Map<string, string>(); for (const [o, n] of UPDATE_NAMES.comp) { oldOf.set(low(n), low(o)); const k = grp.get(low(n)) ?? grp.get(low(o)); if (k) { grp.set(low(n), k); grp.set(low(o), k); } }
  const keyOf = (n: string) => { const l = low(n); const k = grp.get(l); return k ? "g" + k : "n" + l; };
  let cc = F["club_comp.dat"], cb = F["club.dat"], nb = F["nation.dat"];
  const outComp = new Map<string, number>();
  for (let r = 0; r * COMP + COMP <= cc.length; r++) { const k = keyOf(decodeText(cc, r * COMP + 4, 51)); if (!outComp.has(k)) outComp.set(k, r); }
  const outNation = new Map<string, number>();
  for (let i = 0; i * NATION + NATION <= nb.length; i++) outNation.set(low(c.nationName[i] ?? ""), i);
  const need = (n: string) => Math.max(minClubs(n), minClubs(oldOf.get(low(n)) ?? ""), EXTRA[low(n)] ?? 0);
  const nOut = cb.length / CLUB;
  const rep = (b: Buffer, r: number) => b.readInt16LE(r * CLUB + 128);
  const compRep = (r: number) => (r >= 0 && r * COMP + COMP <= cc.length ? cc.readInt16LE(r * COMP + 105) : -32768);
  const inSlot = new Set<number>(), plans: { nat: number; name: string; slots: { div: number; res: number; n: number }[]; lower: number; lowerWant: number }[] = [];
  // the lower division of a nation under a name of the database ("Soviet Lower Division"): the exe does not look for it by name
  const ownLower = (nat: number) => { for (let r = 0; r * COMP + COMP <= cc.length; r++) if (cc.readInt32LE(r * COMP + 93) === nat && /lower division$/i.test(decodeText(cc, r * COMP + 4, 51).trim())) return r; return -1; };
  // 1. the slots of every nation in the clean database
  const rDom = rc.length / CLUB;
  const orphans: { nat: number; name: string; n: number }[] = [];
  for (let n = 0; n < rnName.length; n++) {
    const nm = rnName[n], key = low(nm);
    if (c.skip.has(key)) continue;
    const on = outNation.get(key) ?? outNation.get(alias(nm)) ?? -1;
    if (on < 0 || !c.playable(c.nationName[on])) continue;
    const pairs = new Map<string, { div: number; res: number; n: number }>(); let lowerName = "", lowerWant = 0;
    for (let r = 0; r < rDom; r++) {
      if (rc.readInt32LE(r * CLUB + 83) !== n) continue;
      const d = rc.readInt32LE(r * CLUB + 87); if (d < 0 || d >= rcName.length) continue;
      const rs = rc.readInt32LE(r * CLUB + 96), dn = rcName[d];
      if (/lower division$/i.test(dn)) { if (!lowerName || /^a /i.test(lowerName)) { lowerName = dn; lowerWant = 0; } if (dn === lowerName) lowerWant++; continue; }
      const resOk = rs >= 0 && rs < rcName.length;
      const k = d + "/" + (resOk ? rs : -1), p = pairs.get(k) ?? { div: d, res: resOk ? rs : -1, n: 0 }; p.n++; pairs.set(k, p);
    }
    const slots: { div: number; res: number; n: number }[] = [];
    for (const p of pairs.values()) {
      if (/^a (premier|lower) division$|^reserve$/i.test(rcName[p.div])) continue;   // the shared leagues of the small nations of the old game
      const od = outComp.get(keyOf(rcName[p.div])), or = p.res >= 0 ? outComp.get(keyOf(rcName[p.res])) : -1;
      if (od === undefined && or === -1 && p.res < 0 && key === "japan") { orphans.push({ nat: on, name: rcName[p.div], n: p.n }); continue; }
      if (od === undefined || or === undefined) continue;
      slots.push({ div: od, res: or, n: Math.max(p.n, p.res < 0 ? need(rcName[p.div]) : 0) });
    }
    if (!slots.length) continue;
    plans.push({ nat: on, name: nm, slots, lower: lowerName ? outComp.get(keyOf(lowerName)) ?? ownLower(on) : -1, lowerWant: Math.min(lowerWant, LOWER_CAP) });
    for (const s of slots) { inSlot.add(s.div); if (s.res >= 0) inSlot.add(s.res); }
  }
  // leagues of the clean database that the output has no row for (Japanese U-18 Championship, Swedish Third Division ...): a spare row of the
  // database (no key name, no clubs) takes the name and the nation, so that the nation keeps clubs outside its main leagues (the Emperor's Cup
  // needs one club outside J1, J2, Administrative, University and Football League)
  {
    const rows = cc.length / COMP, busy = new Set<number>();
    for (let r = 0; r < nOut; r++) for (const off of [87, 91, 96]) busy.add(cb.readInt32LE(r * CLUB + off));
    const spare = (_nat: number) => { for (let r = rows - 1; r >= 0; r--) { if (busy.has(r) || inSlot.has(r)) continue; const nm = decodeText(cc, r * COMP + 4, 51); if (grp.has(low(nm)) || oldOf.has(low(nm))) continue; return r; } return -1; };
    for (const o of orphans) {
      const pl = plans.find(x => x.nat === o.nat); if (!pl) continue;
      const r = spare(o.nat); if (r < 0) continue;
      cc.fill(0, r * COMP + 4, r * COMP + 55); Buffer.from(o.name.slice(0, 50), "latin1").copy(cc, r * COMP + 4);
      busy.add(r); inSlot.add(r); pl.slots.push({ div: r, res: -1, n: o.n });
      report.push(`RESLOT ${pl.name}: row ${r} renamed "${o.name}" (the database has no row for it), ${o.n} clubs`);
    }
  }
  function rcRowOf(od: number) { // the clean row of a comp (for the reputation order): same group
    const k = keyOf(decodeText(cc, od * COMP + 4, 51));
    for (let r = 0; r < rcName.length; r++) if (keyOf(rcName[r]) === k) return r;
    return -1;
  }
  const rcRep = (r: number) => (r >= 0 ? rcc.readInt16LE(r * COMP + 105) : -32768);
  for (const p of plans) p.slots.sort((a, b) => rcRep(rcRowOf(b.div)) - rcRep(rcRowOf(a.div)) || a.div - b.div || a.res - b.res);
  const slotNations = new Set(plans.map(p => p.nat));
  // 2. clubs that sit in a slot but belong to a nation that does not use it leave it
  for (let r = 0; r < nOut; r++) {
    const o = r * CLUB, d = cb.readInt32LE(o + 87), nat = cb.readInt32LE(o + 83);
    if (d >= 0 && inSlot.has(d) && !slotNations.has(nat)) { cb.writeInt32LE(NONE, o + 87); if (inSlot.has(cb.readInt32LE(o + 91))) cb.writeInt32LE(NONE, o + 91); cb.writeInt32LE(NONE, o + 96); res.cleared++; }
  }
  // 3. deal the clubs of each nation into its slots
  const wantNew: { name: string; nation: string; div: number; res: number }[] = [];
  for (const p of plans) {
    const mine: number[] = [];
    for (let r = 0; r < nOut; r++) if (cb.readInt32LE(r * CLUB + 83) === p.nat) mine.push(r);
    mine.sort((a, b) => compRep(cb.readInt32LE(b * CLUB + 87)) - compRep(cb.readInt32LE(a * CLUB + 87)) || rep(cb, b) - rep(cb, a) || a - b);
    const used = new Set<number>(); let pos = 0, fill = 0;
    const byDiv = new Map<number, { div: number; res: number; n: number }[]>();
    for (const s of p.slots) (byDiv.get(s.div) ?? byDiv.set(s.div, []).get(s.div)!).push(s);
    const order: number[] = []; for (const s of p.slots) if (!order.includes(s.div)) order.push(s.div);
    for (const div of order) {
      const gs = byDiv.get(div)!, total = gs.reduce((a, s) => a + s.n, 0), take = mine.slice(pos, pos + total); pos += take.length;
      // deal round robin so that the groups of a league are as strong as each other
      const have = gs.map(() => 0);
      take.forEach((r, i) => { let k = i % gs.length, tries = 0; while (have[k] >= gs[k].n && tries++ < gs.length) k = (k + 1) % gs.length; have[k]++; const o = r * CLUB; cb.writeInt32LE(div, o + 87); cb.writeInt32LE(div, o + 91); cb.writeInt32LE(gs[k].res >= 0 ? gs[k].res : NONE, o + 96); used.add(r); res.assigned++; });
      gs.forEach((s, k) => { for (let j = have[k]; j < s.n; j++) wantNew.push({ name: `${decodeText(cc, div * COMP + 4, 51).trim()}${s.res >= 0 ? " " + decodeText(cc, s.res * COMP + 4, 51).trim() : ""} Filler ${++fill}`.slice(0, 50), nation: c.nationName[p.nat], div, res: s.res }); });
      // the league and its groups belong to the nation
      const nat = p.nat, cont = nb.readInt32LE(nat * NATION + 113);
      for (const x of [div, ...gs.map(s => s.res).filter(v => v >= 0)]) { cc.writeInt32LE(nat, x * COMP + 93); cc.writeInt32LE(cont, x * COMP + 89); }
    }
    let left = 0;
    for (const r of mine) if (!used.has(r)) { left++; const o = r * CLUB; cb.writeInt32LE(p.lower >= 0 ? p.lower : NONE, o + 87); cb.writeInt32LE(p.lower >= 0 ? p.lower : NONE, o + 91); cb.writeInt32LE(NONE, o + 96); }
    if (p.lower >= 0) for (let k = left; k < p.lowerWant; k++) wantNew.push({ name: `${decodeText(cc, p.lower * COMP + 4, 51).trim()} Filler ${k + 1}`.slice(0, 50), nation: c.nationName[p.nat], div: p.lower, res: NONE });
    res.nations++;
    report.push(`RESLOT ${p.name}: ${used.size} clubs in ${p.slots.length} league places of the exe (${p.slots.map(s => decodeText(cc, s.div * COMP + 4, 51).trim() + (s.res >= 0 ? "/" + decodeText(cc, s.res * COMP + 4, 51).trim() : "") + " " + s.n).join(", ")}), ${mine.length - used.size} to the lower division`);
  }
  // 4. the cups and other competitions of a played nation belong to it, and so does their history: the maker's slot of the Irish Cup was the Swiss
  // Cup (nation Switzerland, winners Swiss clubs); the game drops the clubs of nations that are not played, and a competition whose last winner is
  // gone stops the game (nir_charity..cpp 203: the Northern Irish Charity Shield needs the winner of the Irish Cup)
  {
    const natOfComp = new Map<number, number>();
    for (let r = 0; r < rcName.length; r++) {
      const nn = rcc.readInt32LE(r * COMP + 93); if (nn < 0 || nn >= rnName.length) continue;
      const on = outNation.get(low(rnName[nn])) ?? outNation.get(alias(rnName[nn])) ?? -1;
      if (on < 0 || !slotNations.has(on)) continue;
      const od = outComp.get(keyOf(rcName[r])); if (od === undefined) continue;
      natOfComp.set(od, on);
    }
    for (const p of plans) for (const s of p.slots) { natOfComp.set(s.div, p.nat); if (s.res >= 0) natOfComp.set(s.res, p.nat); }
    for (const [od, on] of natOfComp) { cc.writeInt32LE(on, od * COMP + 93); cc.writeInt32LE(nb.readInt32LE(on * NATION + 113), od * COMP + 89); }
    const best = new Map<number, number[]>();
    for (const on of slotNations) { const l: number[] = []; for (let r = 0; r < nOut; r++) if (cb.readInt32LE(r * CLUB + 83) === on && cb.readInt32LE(r * CLUB + 87) >= 0) l.push(r); l.sort((a, b) => rep(cb, b) - rep(cb, a) || a - b); best.set(on, l.slice(0, 8)); }
    const h = F["club_comp_history.dat"]; let fixed = 0;
    for (let i = 0; i + 26 <= h.length; i += 26) {
      const on = natOfComp.get(h.readInt32LE(i + 4)); if (on === undefined) continue;
      const pool = best.get(on) ?? []; if (!pool.length) continue;
      const year = h.readUInt16LE(i + 8);
      [10, 14, 18].forEach((off, k) => {
        const w = h.readInt32LE(i + off), ok = w >= 0 && w < nOut && cb.readInt32LE(w * CLUB + 83) === on;
        if (ok || (w < 0 && k === 2)) return;
        if (w < 0 && year < 1900) return;
        h.writeInt32LE(pool[(year + k * 3) % pool.length], i + off); fixed++;
      });
    }
    changed.add("club_comp_history.dat");
    report.push(`RESLOT: ${natOfComp.size} competitions of played nations got their nation back, ${fixed} winners of their history belonged to other nations or to nobody and were replaced by the nation's strongest clubs`);
  }
  changed.add("club.dat"); changed.add("club_comp.dat");
  if (wantNew.length) {
    const first = F["club.dat"].length / CLUB;
    const added = c.addNewClubs(wantNew.map(w => ({ name: w.name, nation: w.nation })));
    const b = F["club.dat"];
    for (let k = 0; k < added; k++) {
      const w = wantNew[k], o = (first + k) * CLUB; b.writeInt32LE(w.div, o + 87); b.writeInt32LE(w.div, o + 91); b.writeInt32LE(w.res >= 0 ? w.res : NONE, o + 96);
      if (low(w.nation) === "england" && b.readInt16LE(o + 128) <= 1000) b.writeInt16LE(1000, o + 128);   // the game drops weak English clubs (reputation 500 or less)
    }
    res.fillers = added;
    report.push(`RESLOT: ${added} new empty clubs fill the places that the real clubs of the database could not`);
  }
  // 5. the Leinster Senior Cup (ire_leinster_cup..cpp 157): it takes 4 clubs of the Leinster Senior League and EXACTLY the Premier and First
  // Division clubs that play in Leinster (the stadium's city: Dublin..., Bray, Longford, Dundalk, Drogheda, Athlone, Kilkenny); the clean database has
  // 12 of them for the 16 places (4 + 12): with more the game writes past its table, with fewer the places stay empty. Clubs change place with
  // clubs of the Leinster Senior League until it is 12.
  cb = F["club.dat"];   // step 4 may have made a new, longer table: the changes below must go into that one
  if (c.dir && fs.existsSync(path.join(c.dir, "stadium.dat")) && fs.existsSync(path.join(c.dir, "city.dat"))) {
    const st = fs.readFileSync(path.join(c.dir, "stadium.dat")), ct = fs.readFileSync(path.join(c.dir, "city.dat"));
    const prem = outComp.get(keyOf("Irish Premier Division")), first = outComp.get(keyOf("Irish First Division")), lg = outComp.get(keyOf("Irish Leinster Senior League"));
    const ire = outNation.get("republic of ireland");
    if (prem !== undefined && first !== undefined && lg !== undefined && ire !== undefined) {
      const inLeinster = (r: number) => { const sid = cb.readInt32LE(r * CLUB + 0x69); if (sid < 0 || (sid + 1) * 78 > st.length) return false; const ci = st.readInt32LE(sid * 78 + 0x38); if (ci < 0 || (ci + 1) * 56 > ct.length) return false; const n = decodeText(ct, ci * 56 + 4, 51).trim(); return /^Dubl/.test(n) || ["Bray", "Longford", "Dundalk", "Drogheda", "Athlone", "Kilkenny"].includes(n); };
      const top: number[] = [], lgc: number[] = [], n2 = cb.length / CLUB;
      for (let r = 0; r < n2; r++) { if (cb.readInt32LE(r * CLUB + 83) !== ire) continue; const d = cb.readInt32LE(r * CLUB + 87); if (d === prem || d === first) top.push(r); else if (d === lg) lgc.push(r); }
      const swap = (a: number, b: number) => { for (const off of [87, 91, 96]) { const t = cb.readInt32LE(a * CLUB + off); cb.writeInt32LE(cb.readInt32LE(b * CLUB + off), a * CLUB + off); cb.writeInt32LE(t, b * CLUB + off); } };
      let swapped = 0;
      const count = () => top.filter(inLeinster).length;
      while (count() > 12) {
        const x = top.filter(inLeinster).sort((a, b) => rep(cb, a) - rep(cb, b))[0], y = lgc.filter(r => !inLeinster(r)).sort((a, b) => rep(cb, b) - rep(cb, a))[0];
        if (x === undefined || y === undefined) break;
        swap(x, y); top.splice(top.indexOf(x), 1, y); lgc.splice(lgc.indexOf(y), 1, x); swapped++;
      }
      while (count() < 12) {
        const x = top.filter(r => !inLeinster(r)).sort((a, b) => rep(cb, a) - rep(cb, b))[0], y = lgc.filter(inLeinster).sort((a, b) => rep(cb, b) - rep(cb, a))[0];
        if (x === undefined || y === undefined) break;
        swap(x, y); top.splice(top.indexOf(x), 1, y); lgc.splice(lgc.indexOf(y), 1, x); swapped++;
      }
      report.push(`RESLOT Republic of Ireland: ${count()} Premier and First Division clubs play in Leinster (the Leinster Senior Cup needs exactly 12), ${swapped} clubs changed place with the Leinster Senior League`);
    }
  }
  return res;
}

/** For a finished database folder: every league place of the clean exe (for the nations the database plays) with its club count against what the clean database has. */
export function slotReport(outDir: string, gameData: string, nations: string[]): { nation: string; league: string; have: number; want: number }[] {
  const r = (d: string, f: string) => fs.readFileSync(path.join(d, f));
  const rc = r(gameData, "club.dat"), rcc = r(gameData, "club_comp.dat"), rn = r(gameData, "nation.dat");
  const oc = r(outDir, "club.dat"), occ = r(outDir, "club_comp.dat"), on = r(outDir, "nation.dat");
  const nm = (b: Buffer, size: number, n: number) => { const o: string[] = []; for (let i = 0; i + size <= b.length; i += size) o.push(decodeText(b, i + 4, n).trim()); return o; };
  const rcN = nm(rcc, COMP, 51), rnN = nm(rn, NATION, 51), ocN = nm(occ, COMP, 51), onN = nm(on, NATION, 51);
  const grp = new Map<string, number>(); let gi = 0;
  for (const [kind, alts] of KEY_SLOTS) { if (kind !== "comp") continue; gi++; for (const a of alts) grp.set(low(a), gi); }
  for (const [o, n] of UPDATE_NAMES.comp) { const k = grp.get(low(n)) ?? grp.get(low(o)); if (k) { grp.set(low(n), k); grp.set(low(o), k); } }
  const keyOf = (n: string) => grp.get(low(n)) ? "g" + grp.get(low(n)) : "n" + low(n);
  const outRow = new Map<string, number>(); ocN.forEach((n, i) => { if (!outRow.has(keyOf(n))) outRow.set(keyOf(n), i); });
  const cnt = new Map<string, number>();
  for (let i = 0; i * CLUB + CLUB <= oc.length; i++) { const k = oc.readInt32LE(i * CLUB + 83) + "/" + oc.readInt32LE(i * CLUB + 87) + "/" + oc.readInt32LE(i * CLUB + 96); cnt.set(k, (cnt.get(k) ?? 0) + 1); }
  const out: { nation: string; league: string; have: number; want: number }[] = [];
  const want = new Map<string, { nation: string; d: number; s: number; n: number }>();
  for (let i = 0; i * CLUB + CLUB <= rc.length; i++) {
    const n = rc.readInt32LE(i * CLUB + 83), d = rc.readInt32LE(i * CLUB + 87), s = rc.readInt32LE(i * CLUB + 96);
    if (d < 0 || d >= rcN.length || /lower division$/i.test(rcN[d]) || !nations.some(x => low(x) === low(rnN[n] ?? ""))) continue;
    const sOk = s >= 0 && s < rcN.length, k = n + "/" + d + "/" + (sOk ? s : -1), w = want.get(k) ?? { nation: rnN[n], d, s: sOk ? s : -1, n: 0 }; w.n++; want.set(k, w);
  }
  for (const w of want.values()) {
    const needD = Math.max(minClubs(rcN[w.d]), EXTRA[low(rcN[w.d])] ?? 0); if (/^a (premier|lower) division$|^reserve$/i.test(rcN[w.d])) continue;
    const on_ = onN.findIndex(x => low(x) === low(w.nation)), od = outRow.get(keyOf(rcN[w.d])), os = w.s >= 0 ? outRow.get(keyOf(rcN[w.s])) : -2;
    if (on_ < 0 || od === undefined || os === undefined) continue;   // a league that the exe does not look for by name and the database does not have
    let have = 0; { have = cnt.get(on_ + "/" + od + "/" + (os >= 0 ? os : -2)) ?? 0; if (os < 0) for (const [k, v] of cnt) { const [a, b] = k.split("/").map(Number); if (a === on_ && b === od && Number(k.split("/")[2]) !== -2 && w.s < 0) { /* clubs with another reserve division still count in the division */ have = Math.max(have, v); } } }
    out.push({ nation: w.nation, league: rcN[w.d] + (w.s >= 0 ? " / " + rcN[w.s] : ""), have, want: Math.max(w.n, w.s < 0 ? needD : 0) });
  }
  return out;
}
