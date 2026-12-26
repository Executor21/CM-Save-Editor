// The places in the European cups. The exe gives them by the rank of a nation (its UEFA points) and has 51 nations in mind: the first round of the Champions
// Cup takes 18 clubs, the second 19, the third 18 and the groups 16, and the UEFA Cup about 118. A round that stays short stops the new game with
// "comp_stats..cpp 1664". When nations come together (Old Nations: Ukraine and thirteen others go to the Soviet Union) fewer nations have clubs, so the others
// have to send more: four numbers of the exe change. Played in the Game Test Harness, see Knowledge file sections 42 and 49.
import { Database } from "./database";
import { CONFIG } from "./config";
import { SwapPatch } from "./swap";
import * as S from "./schema";

const NATION = S.NATION_SIZE, CLUB = S.CLUB_SIZE, low = (s: string) => s.trim().toLowerCase();
export const EURO_PLACES = "euro-places";
/** two = rank down to which a nation sends two clubs, groups = down to which one of them goes straight to the groups, mid / rest = UEFA Cup clubs of ranks 18-21 and 22-48 */
interface Numbers { two: number; groups: number; mid: number; rest: number }
const GAME: Numbers = { two: 15, groups: 9, mid: 3, rest: 2 };

/** the clubs that each round of the Champions Cup and the UEFA Cup would get; `clubs` = clubs of the nations, best nation first */
export function europeanPlaces(clubs: number[], n: Numbers = GAME): { rounds: [number, number, number, number]; uefa: number } {
  const room = [16, 18, 19, 18], got: [number, number, number, number] = [0, 0, 0, 0]; let uefa = 4;   // the holder and three places for fair play
  clubs.forEach((have, r) => {
    const want = r < 3 ? [2, 2, 0, 0] : r < 6 ? [2, 1, 0, 0] : r < n.groups ? [1, 1, 0, 0] : r < 10 ? [1, 0, 1, 0] : r < n.two ? [0, 1, 1, 0] : r < 16 ? [0, 1, 0, 0] : r < 29 ? [0, 0, 1, 0] : [0, 0, 0, 1]; let left = have;
    for (let k = 0; k < 4; k++) for (; want[k] > 0 && left > 0; want[k]--) { if (got[k] >= room[k]) { if (k < 3) want[k + 1] += want[k]; break; } got[k]++; left--; }
    uefa += Math.min(left, r < 6 ? 3 : r < 8 ? 4 : r < 15 ? 2 : r < 17 ? 3 : r < 21 ? n.mid : r < 48 ? n.rest : 1);
  });
  return { rounds: got, uefa };
}
/** The numbers of the exe that this database needs, null = those of the game are right. `short` says so when no numbers of ours are enough. */
export function euroPlacesPatch(db: Database): { patch: SwapPatch | null; short: boolean } {
  const n = db.nations.length, eng = db.nations.findIndex(x => low(CONFIG.originalName("nation", x)) === "england"); if (eng < 0) return { patch: null, short: false };
  const cont = (i: number) => db.nbuf.readInt32LE(i * NATION + 113), clubs = new Array(n).fill(0); for (let c = 0; c < db.nDom; c++) { const k = db.cbuf.readInt32LE(c * CLUB + S.C_NATION); if (k >= 0 && k < n) clubs[k]++; }
  const points = (i: number) => { let t = 0; for (let k = 0; k < 5; k++) t += db.nbuf.readDoubleLE(i * NATION + 224 + 8 * k); return t; };
  const list = Array.from({ length: n }, (_, i) => i).filter(i => cont(i) === cont(eng)).sort((a, b) => points(b) - points(a) || clubs[b] - clubs[a]).map(i => clubs[i]);
  const fits = (x: Numbers, spare: number) => { const p = europeanPlaces(list, x); return p.rounds[0] >= 16 && p.rounds[1] >= 18 && p.rounds[2] >= 19 && p.rounds[3] >= 18 && p.uefa >= 118 + spare; };
  if (fits(GAME, 1)) return { patch: null, short: false };
  const all: Numbers[] = []; for (const [two, groups] of [[15, 9], [31, 12]]) for (const [mid, rest] of [[3, 2], [3, 3], [5, 4], [5, 5]]) all.push({ two, groups, mid, rest });
  const x = all.find(v => fits(v, 3)); if (!x) return { patch: null, short: true };
  const hex = (v: number) => v.toString(16).padStart(2, "0"), bytes = ([[0x5043ed, 9, x.groups], [0x50440f, 15, x.two], [0x503d48, 15, x.two], [0x504755, 3, x.mid], [0x503da1, 3, x.mid], [0x5045f1, 2, x.rest], [0x503dac, 2, x.rest]] as const).filter(([, a, b]) => a !== b).map(([at, a, b]) => ({ at, old: hex(a), new: hex(b) })).sort((a, b) => a.at - b.at);
  return { patch: { id: EURO_PLACES, note: `${list.filter(c => c > 0).length} nations of Europe have clubs, so they send more clubs to the European cups`, bytes }, short: false };
}
