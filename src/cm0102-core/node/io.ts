/*
 * Files on disk (Node / Electron main process only). Every write:
 *   1. writes the new bytes to a temporary file in the same folder,
 *   2. reads that file back and checks it (the caller's check, e.g. "the save opens and holds the same parts"),
 *   3. copies the file it replaces into a backup (unless backup: false),
 *   4. puts the new file in place (rename, with retries for Windows locks by antivirus / indexer).
 * Nothing is replaced when a step fails.
 */
import * as fs from "fs";
import * as path from "path";
import { CMError } from "../errors";
import { Schema, loadSchema } from "../schema";
import { SaveGame } from "../save";
import { Database, FileSource } from "../database";
import { SaveContainer } from "../container";

/** The schema.json that comes with the library (from CM 01/02 Bosman Edition 0.8.7) */
export function defaultSchema(): Schema {
  const p = path.join(__dirname, "..", "..", "..", "schema", "schema.json");
  return loadSchema(JSON.parse(fs.readFileSync(p, "utf8")));
}

/** The schema.json of a game folder (the folder of cm0102.exe), or null when it has none */
export function gameSchema(gameFolder: string): Schema | null {
  const p = path.join(gameFolder, "schema.json");
  return fs.existsSync(p) ? loadSchema(JSON.parse(fs.readFileSync(p, "utf8"))) : null;
}

function u8(b: Buffer): Uint8Array { return new Uint8Array(b.buffer, b.byteOffset, b.byteLength); }

export function openSave(file: string, schema: Schema = defaultSchema()): SaveGame {
  return SaveGame.open(u8(fs.readFileSync(file)), schema);
}

/** A FileSource over a folder; names match without regard to case (as on Windows) */
export function folderSource(dir: string): FileSource {
  let names: Map<string, string> | null = null;
  return {
    read(name: string): Uint8Array | null {
      if (!names) names = new Map(fs.readdirSync(dir).map((n) => [n.toLowerCase(), n]));
      const real = names.get(name.toLowerCase());
      return real ? u8(fs.readFileSync(path.join(dir, real))) : null;
    },
  };
}

export function openDatabase(dir: string, schema: Schema = defaultSchema()): Database {
  return new Database(folderSource(dir), schema);
}

function stamp(): string {
  const d = new Date(), p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Renames over `target`, retrying while Windows holds a lock; falls back to copying in place */
export function replaceFile(tmp: string, target: string): void {
  let last: any = null;
  for (let i = 0; i < 8; i++) {
    try { fs.renameSync(tmp, target); return; } catch (e: any) {
      last = e;
      if (!["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e;
      try { fs.chmodSync(target, 0o666); } catch { /* ignore */ }
      const t = Date.now(); while (Date.now() - t < 150 * (i + 1)) { /* wait for the lock */ }
    }
  }
  try { fs.copyFileSync(tmp, target); fs.unlinkSync(tmp); } catch (e: any) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw new CMError(`cannot write ${target} (${e.code || last?.code}): close the game and any program using the file, and check that it is not read-only`, "io_locked");
  }
}

export interface WriteOptions {
  /** copy the file it replaces into this folder first (default: a "backups" folder next to the file); false for none */
  backup?: string | false;
  /** checks the bytes read back from the temporary file; throws to stop the write */
  verify?: (written: Uint8Array) => void;
}

/** Writes a file safely (see the top of this file). Returns the path of the backup, or null. */
export function writeFileSafely(target: string, bytes: Uint8Array, opts: WriteOptions = {}): string | null {
  const dir = path.dirname(target);
  const tmp = prepare(target, bytes, opts.verify);
  let backup: string | null = null;
  if (opts.backup !== false && fs.existsSync(target)) {
    try {
      const bdir = opts.backup ?? path.join(dir, "backups");
      fs.mkdirSync(bdir, { recursive: true });
      const ext = path.extname(target);
      backup = path.join(bdir, `${path.basename(target, ext)} ${stamp()}${ext}`);
      for (let k = 2; fs.existsSync(backup); k++) backup = path.join(bdir, `${path.basename(target, ext)} ${stamp()} (${k})${ext}`);
      fs.copyFileSync(target, backup);
    } catch (e) { try { fs.unlinkSync(tmp); } catch { /* ignore */ } throw e; }   // no backup, no write: the temporary file goes too
  }
  replaceFile(tmp, target);
  return backup;
}

/** Writes the bytes to a temporary file next to `target`, reads them back and checks them. Returns its path. */
function prepare(target: string, bytes: Uint8Array, verify?: (written: Uint8Array) => void): string {
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, bytes);
  try {
    const back = u8(fs.readFileSync(tmp));
    if (back.length !== bytes.length || !Buffer.from(back).equals(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)))
      throw new CMError(`${target}: the file read back differs from what was written`, "io_verify");
    verify?.(back);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
  return tmp;
}

/**
 * Writes a save. The check opens the written file and compares every part with the save in memory.
 * `file` may be the file it was read from (then a backup is kept) or a new file.
 */
export function writeSave(save: SaveGame, file: string, opts: { backup?: string | false } = {}): string | null {
  const bytes = save.toBytes();
  return writeFileSafely(file, bytes, {
    backup: opts.backup,
    verify: (written) => {
      const c = new SaveContainer(written);
      const want = save.container.realParts();
      const got = c.realParts();
      if (got.length !== want.length) throw new CMError("the written save has a different number of parts", "io_verify");
      for (let i = 0; i < want.length; i++) {
        const w = want[i];
        if (got[i].name !== w.name || got[i].size !== w.size) throw new CMError(`the written save: part ${w.name} differs`, "io_verify");
        if (w.changed || w.data) {
          const a = c.read(w.name), b = save.container.read(w.name);
          if (!Buffer.from(a).equals(Buffer.from(b))) throw new CMError(`the written save: part ${w.name} differs`, "io_verify");
        }
      }
    },
  });
}

/**
 * Writes the changed files of a database into its folder. A backup of each file goes into
 * <folder>/backups/<date-time>/ first (unless backup: false). Returns the backup folder, or null.
 */
export function writeDatabase(db: Database, dir: string, opts: { backup?: string | false } = {}): string | null {
  const files = db.changedFiles();
  if (!files.size) return null;
  const bdir = opts.backup === false ? null : opts.backup ?? path.join(dir, "backups", stamp());
  if (bdir) {
    // the whole set first, under the files' own names, so the folder can be copied back as it is
    fs.mkdirSync(bdir, { recursive: true });
    for (const name of files.keys()) {
      const p = path.join(dir, name);
      if (fs.existsSync(p)) fs.copyFileSync(p, path.join(bdir, name));
    }
  }
  // every new file is written and read back before the first one replaces its old file
  const ready: [string, string][] = [];
  try {
    for (const [name, bytes] of files) ready.push([prepare(path.join(dir, name), bytes), path.join(dir, name)]);
  } catch (e) {
    for (const [tmp] of ready) try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
  for (const [tmp, target] of ready) replaceFile(tmp, target);
  db.clearChanged();
  return bdir;
}
