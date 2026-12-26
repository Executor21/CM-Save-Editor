// euro.cfg: the game reads Data/euro.cfg at the start (UefaSeeding::apply_euro_cfg_order, Rust port uefa_seeding.rs). For every "*Nation" header it takes
// the FIRST European nation whose English name is IN the line (strstr), then finds the nation's first club in the table of European clubs. A header with no
// such nation, or a nation with no club, makes it read the next line (a club name) as a header: that line does not start with "*" and the game loops
// forever at the start ("Player initialisation") with no message. A header is safe when exactly one European nation name is in its line and that nation
// has clubs. ("*West Germany" holds "West Germany" and "Germany"; "*Czechoslovakia" holds "slovakia" only when capitals do not count: they do.)
import { CONFIG } from "./config";
export interface EuroNation { name: string; clubs: number; /** the name as it is written: strstr looks at capitals, so "*Czechoslovakia" does not hold "Slovakia" */ written?: string }
export interface EuroCfgResult { text: string; kept: number; dropped: { header: string; why: string }[] }
const low = (s: string) => s.trim().toLowerCase();

/** Looks at every header of the file: `nations` are the European nations of the database (name and number of clubs). Unsafe headers and their club lists are left out. */
export function filterEuroCfg(raw: string, nations: EuroNation[]): EuroCfgResult {
  const nl = raw.includes("\r\n") ? "\r\n" : "\n", out: string[] = [], dropped: { header: string; why: string }[] = [];
  let keep = false, kept = 0;
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("*")) {
      const t = low(line); let hit = nations.filter(n => n.name && t.includes(n.name));
      if (hit.length > 1 && hit.every(n => n.written)) { const same = hit.filter(n => line.includes(n.written!)); if (same.length === 1) hit = same; }
      keep = hit.length === 1 && hit[0].clubs > 0;
      if (keep) kept++; else dropped.push({ header: line.trim(), why: hit.length === 0 ? "no European nation of this name" : hit.length > 1 ? `its name holds the names of ${hit.length} nations (${hit.map(h => h.name).join(", ")})` : "the nation has no clubs" });
    }
    if (keep) out.push(line);
  }
  return { text: out.join(nl) + (out.length ? nl : ""), kept, dropped };
}

/** the European nations of a database: nation.dat (290-byte rows, name +4, continent +113) and the clubs per nation (club.dat, 581-byte rows, nation +83) */
export function euroNations(nbuf: Buffer, cbuf: Buffer, nameOf: (i: number) => string): EuroNation[] {
  const NATION = 290, CLUB = 581, count = new Map<number, number>();
  for (let r = 0; r * CLUB + CLUB <= cbuf.length; r++) { const n = cbuf.readInt32LE(r * CLUB + 83); count.set(n, (count.get(n) ?? 0) + 1); }
  const n = Math.floor(nbuf.length / NATION);
  let eng = -1; for (let i = 0; i < n; i++) if (low(CONFIG.originalName("nation", nameOf(i))) === "england") { eng = i; break; }
  if (eng < 0) return [];
  const euro = nbuf.readInt32LE(eng * NATION + 113), out: EuroNation[] = [];
  for (let i = 0; i < n; i++) if (nbuf.readInt32LE(i * NATION + 113) === euro) out.push({ name: low(nameOf(i)), clubs: count.get(i) ?? 0, written: nameOf(i).trim() });
  return out;
}
