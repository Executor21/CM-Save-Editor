/*
 * What a game exe is: the original cm0102.exe 3.9.68, a changed build of it (CM0102Patcher, Saturn patch, the retro
 * databases' own exes), the launcher of CM 01/02 Bosman Edition, or something else. Bytes only (renderer-safe).
 *
 * - start year: the original holds the year a new game starts as a 2-byte value at file offset 0x13386 (2001);
 *   CM0102Patcher's "Change start year" (and our CM Start Year) writes it there and at 108 other places.
 * - names: data/keysites.ts gives, for each name the original looks up at a load, the file offsets of the 4-byte
 *   addresses that point at its text. A changed build keeps those places; the text they point at now is the name
 *   that exe looks for (CM Database Tool 3.0.18 gameexe.ts). When fewer than half of them point at a text, the exe is
 *   not a build of 3.9.68 (e.g. cm9900.exe of CM 99/00) and nothing is read from it.
 */
import { sha256Hex } from "./sha256";
import { KEY_SITES } from "./data/keysites";
import { NeededEntry } from "./names";

/** SHA-256 of the original cm0102.exe 3.9.68 (also the game/cm0102.exe that CM 01/02 Bosman Edition runs) */
export const ORIGINAL_EXE_SHA256 = "0c78e7da6d0bcb4603fa179449bbe6d1b6b5e1c627a22c445d14d489bd9bff86";
/** SHA-256 of cm0102_GDI.exe 3.9.68, SI's build of the same game for GDI (it ships next to cm0102.exe) */
export const ORIGINAL_GDI_EXE_SHA256 = "0e50572c292bdfb9de8b3e087dd29043a13bcd0985ed198c9011e5a0f694388b";
/** size of the original cm0102.exe; CM0102Patcher's "expand" makes it larger */
export const ORIGINAL_EXE_SIZE = 7192576;
/** file offset of the start year (u16) in cm0102.exe 3.9.68 */
export const START_YEAR_OFFSET = 0x13386;

export type ExeKind = "original" | "changed" | "bosman" | "other";

export interface ExeInfo {
  size: number;
  sha256: string;
  /** original: the untouched 3.9.68; changed: a build of 3.9.68 with patches; bosman: the Bosman Edition launcher */
  kind: ExeKind;
  /** cm0102_GDI.exe 3.9.68 (kind "original"; its code is laid out differently, so no start year is read from it) */
  gdi: boolean;
  /** CM0102Patcher expanded the exe (it is larger than the original) */
  expanded: boolean;
  /** the year a new game starts (a build of 3.9.68), else null */
  startYear: number | null;
  /** ProductName / ProductVersion of the version resource, when the exe has them */
  productName: string | null;
  productVersion: string | null;
}

interface Section { va: number; vsize: number; raw: number; rawSize: number }
function peSections(b: Uint8Array): { base: number; secs: Section[] } | null {
  try {
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (d.getUint16(0, true) !== 0x5a4d) return null;
    const pe = d.getUint32(0x3c, true);
    if (d.getUint32(pe, true) !== 0x4550) return null;
    const n = d.getUint16(pe + 6, true), opt = d.getUint16(pe + 20, true), base = d.getUint32(pe + 24 + 28, true), s = pe + 24 + opt;
    const secs: Section[] = [];
    for (let i = 0; i < n; i++) {
      const o = s + i * 40;
      secs.push({ vsize: d.getUint32(o + 8, true), va: d.getUint32(o + 12, true), rawSize: d.getUint32(o + 16, true), raw: d.getUint32(o + 20, true) });
    }
    return { base, secs };
  } catch { return null; }
}

/** The text (latin1, 2-119 printable bytes ending in 0) at a file offset, or null */
function textAt(b: Uint8Array, off: number): string | null {
  let e = off;
  while (e < b.length && e - off < 120 && b[e] !== 0) e++;
  if (e - off < 2 || e - off >= 120 || e >= b.length) return null;
  let s = "";
  for (let i = off; i < e; i++) { if (b[i] < 0x20 || b[i] === 0x7f) return null; s += String.fromCharCode(b[i]); }
  return s;
}

/** A value of the version resource (UTF-16 key, then the value) */
function versionValue(b: Uint8Array, key: string): string | null {
  const pat: number[] = [];
  for (const ch of key + "\0") pat.push(ch.charCodeAt(0), 0);
  outer: for (let i = 0; i + pat.length < b.length; i++) {
    for (let k = 0; k < pat.length; k++) if (b[i + k] !== pat[k]) continue outer;
    let p = i + pat.length;
    while (p % 4 && p < b.length) p++;
    while (p + 1 < b.length && b[p] === 0 && b[p + 1] === 0 && p < i + pat.length + 8) p += 2;
    let s = "";
    for (; p + 1 < b.length && (b[p] || b[p + 1]) && s.length < 64; p += 2) s += String.fromCharCode(b[p] | (b[p + 1] << 8));
    if (s) return s;
  }
  return null;
}

let siteList: [string, number[]][] | null = null;
function sites(): [string, number[]][] { return (siteList ??= Object.entries(KEY_SITES)); }

/** For each name of data/keysites.ts, the text that the exe now has at those places ([] none); null: not a 3.9.68 build */
function siteTexts(b: Uint8Array): Map<string, string[]> | null {
  const pe = peSections(b);
  if (!pe) return null;
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const offOf = (va: number) => { for (const s of pe.secs) { const r = va - pe.base - s.va; if (r >= 0 && r < s.rawSize) return s.raw + r; } return -1; };
  let all = 0, good = 0;
  const out = new Map<string, string[]>();
  for (const [name, offs] of sites()) {
    const got = new Set<string>();
    for (const site of offs) {
      all++;
      if (site + 4 > b.length) continue;
      const off = offOf(d.getUint32(site, true));
      if (off < 0) continue;
      const t = textAt(b, off);
      if (t === null) continue;
      good++; got.add(t);
    }
    out.set(name, [...got]);
  }
  return all && good * 2 >= all ? out : null;
}

const infoCache = new WeakMap<Uint8Array, { info: ExeInfo; sites: Map<string, string[]> | null }>();
function analyse(b: Uint8Array) {
  const hit = infoCache.get(b);
  if (hit) return hit;
  const sha256 = sha256Hex(b);
  const productName = versionValue(b, "ProductName"), productVersion = versionValue(b, "ProductVersion");
  let kind: ExeKind, st: Map<string, string[]> | null = null;
  const gdi = sha256 === ORIGINAL_GDI_EXE_SHA256;
  if (sha256 === ORIGINAL_EXE_SHA256 || gdi) kind = "original";
  else if (/bosman/i.test(productName ?? "") || /bosman/i.test(versionValue(b, "FileDescription") ?? "")) kind = "bosman";
  else { st = siteTexts(b); kind = st ? "changed" : "other"; }
  let startYear: number | null = null;
  if ((kind === "original" || kind === "changed") && !gdi && b.length > START_YEAR_OFFSET + 2) startYear = b[START_YEAR_OFFSET] | (b[START_YEAR_OFFSET + 1] << 8);
  const info: ExeInfo = { size: b.length, sha256, kind, gdi, expanded: kind !== "bosman" && kind !== "other" && b.length > ORIGINAL_EXE_SIZE, startYear, productName, productVersion };
  const r = { info, sites: st };
  infoCache.set(b, r);
  return r;
}

/** What an exe is (see the top of this file) */
export function exeInfo(bytes: Uint8Array): ExeInfo { return analyse(bytes).info; }

/**
 * For each entry of `entries` (neededNames(schema)), the names that the exe looks for: null where it looks for the
 * entry's own names (the original exe, or names this file cannot place), [] where it no longer looks. Returns null for
 * an exe that is not a build of 3.9.68 (nothing can be said) and for the original (it looks for every name).
 */
export function exeNeededNames(bytes: Uint8Array, entries: NeededEntry[]): (string[] | null)[] | null {
  const { info, sites: st } = analyse(bytes);
  if (info.kind !== "changed" || !st) return null;   // the original looks for every name
  return entries.map((e) => {
    const placed = e.names.filter((n) => st.has(n));
    if (!placed.length) return null;
    const got = new Set<string>();
    for (const n of placed) for (const t of st.get(n)!) got.add(t);
    // names without a place in data/keysites.ts (alternatives of the game's code) stay as they are
    if (got.size) for (const n of e.names) if (!st.has(n)) got.add(n);
    return [...got];
  });
}
