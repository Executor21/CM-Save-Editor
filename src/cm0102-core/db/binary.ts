export type Kind = "i" | "h" | "b" | "B";

export function getK(kind: Kind, buf: Buffer, off: number): number {
  switch (kind) {
    case "i": return buf.readInt32LE(off);
    case "h": return buf.readInt16LE(off);
    case "b": return buf.readInt8(off);
    default: return buf.readUInt8(off);
  }
}

export function setK(kind: Kind, buf: Buffer, off: number, v: number): void {
  switch (kind) {
    case "i": buf.writeInt32LE(v, off); break;
    case "h": buf.writeInt16LE(v, off); break;
    case "b": buf.writeInt8(v, off); break;
    default: buf.writeUInt8(v, off);
  }
}

export class CMError extends Error {
  constructor(msg: string) { super(msg); this.name = "CMError"; }
}

const SPECIAL: Record<string, string> = { "ß": "ss", "æ": "ae", "œ": "oe", "ø": "o", "đ": "d", "ð": "d", "þ": "th", "ł": "l", "ı": "i" };
/** case-, accent- and whitespace-insensitive key (so "Atlético Sport Aviação" == "Atletico Sport Aviacao") */
export function norm(s: string): string {
  const f = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[ßæœøđðþłı]/g, c => SPECIAL[c]);
  return f.split(/\s+/).filter(Boolean).join(" ");
}
/** even looser key: letters and digits a-z0-9 only (unknown / odd characters dropped) */
export function loose(s: string): string { return norm(s).replace(/[^a-z0-9]/g, ""); }

/** Replace `target` by `tmp` robustly on Windows (antivirus/indexer locks, read-only flag, EPERM/EBUSY). */
import * as fsx from "fs";
import { trace } from "./progress";
export function replaceFile(tmp: string, target: string): void {
  let last: any = null;
  for (let i = 0; i < 8; i++) {
    try { fsx.renameSync(tmp, target); return; } catch (e: any) {
      last = e;
      if (!["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e;
      trace(`replace ${target}: ${e.code}, try ${i + 2}`);
      try { fsx.chmodSync(target, 0o666); } catch { /* ignore */ }
      const t = Date.now(); while (Date.now() - t < 150 * (i + 1)) { /* wait for the lock to clear */ }
    }
  }
  try {   // fallback: overwrite the target in place
    fsx.copyFileSync(tmp, target); try { fsx.unlinkSync(tmp); } catch { /* ignore */ }
    return;
  } catch (e: any) {
    try { fsx.unlinkSync(tmp); } catch { /* ignore */ }
    throw new CMError(`Cannot write ${target} (${e.code || last?.code}). The file is locked or protected: close the CM 01/02 Editor/game and any program using this folder, check that the file is not read-only and that Windows "Controlled folder access"/antivirus is not blocking the program (the Desktop is a protected folder - try a copy of the database in another folder, e.g. C:\\CM).`);
  }
}
