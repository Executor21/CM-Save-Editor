// Fast streaming .xlsx writer: the sheet XML is generated directly and deflated into a zip while it is produced.
// Supports what this program needs: header colours, outline levels, frozen panes, filter, dd/mm/yyyy dates, per-row / per-cell fills, extra sheets.
import * as fs from "fs";
import * as zlib from "zlib";

type Cell = string | number | Date | null | undefined | boolean;
export interface FastSheet { name: string; cols: string[]; headerColors?: string[]; levels?: number[]; widths?: number[]; dateCols?: Set<string>; freezeX?: number; filter?: boolean;
  rows: Iterable<Record<string, any>>; rowFill?: (index: number) => { fill?: string; cells?: Set<string> } | undefined; onProgress?: (n: number) => void; boldHeader?: boolean }

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (zlib as any).crc32 ? (b: Buffer, prev: number) => (zlib as any).crc32(b, prev) as number
  : (b: Buffer, prev: number) => { let c = ~prev >>> 0; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };

class Zip {
  private out: fs.WriteStream; private pos = 0; private central: Buffer[] = []; private count = 0;
  constructor(file: string) { this.out = fs.createWriteStream(file); }
  private put(b: Buffer): Promise<void> { this.pos += b.length; return this.out.write(b) ? Promise.resolve() : new Promise(r => this.out.once("drain", () => r())); }
  /** writes one entry; `produce` is given a function that appends text */
  async entry(name: string, produce: (w: (s: string) => Promise<void> | void) => Promise<void> | void): Promise<void> {
    const nameB = Buffer.from(name, "utf8"), offset = this.pos;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0808, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12); lh.writeUInt16LE(nameB.length, 26);
    await this.put(lh); await this.put(nameB);
    const def = zlib.createDeflateRaw({ level: 1 });
    let crc = 0, size = 0, csize = 0; const pending: Promise<void>[] = [];
    def.on("data", (c: Buffer) => { csize += c.length; pending.push(this.put(c)); });
    const ended = new Promise<void>(r => def.on("end", () => r()));
    let buf: string[] = [], len = 0;
    const flush = async () => {
      if (!len) return; const b = Buffer.from(buf.join(""), "utf8"); buf = []; len = 0;
      crc = crc32(b, crc); size += b.length;
      if (!def.write(b)) await new Promise<void>(r => def.once("drain", () => r()));
      if (pending.length > 64) await Promise.all(pending.splice(0));
    };
    await produce(async s => { buf.push(s); len += s.length; if (len > 1 << 20) await flush(); });
    await flush(); def.end(); await ended; await Promise.all(pending);
    const dd = Buffer.alloc(16); dd.writeUInt32LE(0x08074b50, 0); dd.writeUInt32LE(crc >>> 0, 4); dd.writeUInt32LE(csize, 8); dd.writeUInt32LE(size, 12);
    await this.put(dd);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0808, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(csize, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(nameB.length, 28);
    ch.writeUInt32LE(offset, 42);
    this.central.push(Buffer.concat([ch, nameB])); this.count++;
  }
  async finish(): Promise<void> {
    const start = this.pos; let size = 0;
    for (const c of this.central) { await this.put(c); size += c.length; }
    const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(this.count, 8); e.writeUInt16LE(this.count, 10); e.writeUInt32LE(size, 12); e.writeUInt32LE(start, 16);
    await this.put(e);
    await new Promise<void>((res, rej) => { this.out.once("error", rej); this.out.end(() => res()); });
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;");
const BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;
function colName(i: number): string { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; }
const dateSerial = (d: Date) => Math.round(d.getTime() / 86400000) + 25569;

export async function writeFastXlsx(file: string, sheets: FastSheet[]): Promise<void> {
  // -- styles: xf index per (kind, fill)
  const fills: string[] = [], fillIdx = new Map<string, number>(), xfs: string[] = [], xfIdx = new Map<string, number>();
  const fillOf = (argb: string) => { let i = fillIdx.get(argb); if (i === undefined) { i = fills.length + 2; fillIdx.set(argb, i); fills.push(`<fill><patternFill patternType="solid"><fgColor rgb="${argb}"/><bgColor indexed="64"/></patternFill></fill>`); } return i; };
  const xf = (date: boolean, fill: string | null, header: boolean, boldOnly = false): number => {
    const k = `${date ? 1 : 0}|${fill ?? ""}|${header ? 1 : 0}|${boldOnly ? 1 : 0}`; let i = xfIdx.get(k);
    if (i === undefined) {
      i = xfs.length; xfIdx.set(k, i);
      const font = header ? 1 : boldOnly ? 2 : 0, fid = fill ? fillOf(fill) : 0;
      const attrs = `numFmtId="${date ? 164 : 0}" fontId="${font}" fillId="${fid}" borderId="0" xfId="0"${date ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${fid ? ' applyFill="1"' : ""}`;
      xfs.push(header ? `<xf ${attrs} applyAlignment="1"><alignment horizontal="center"/></xf>` : `<xf ${attrs}/>`);
    }
    return i;
  };
  xf(false, null, false);   // index 0 = default
  const sheetXml: ((w: (s: string) => Promise<void> | void) => Promise<void>)[] = sheets.map(sh => async w => {
    const n = sh.cols.length;
    const dateIdx = sh.cols.map(c => !!sh.dateCols?.has(c));
    const colXf = dateIdx.map(d => d ? xf(true, null, false) : 0);
    let x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
    x += `<sheetPr><outlinePr summaryBelow="0" summaryRight="0"/></sheetPr><dimension ref="A1"/>`;
    const fx = sh.freezeX ?? 0;
    x += `<sheetViews><sheetView workbookViewId="0"${sh === sheets[0] ? ' tabSelected="1"' : ""}><pane${fx ? ` xSplit="${fx}"` : ""} ySplit="1" topLeftCell="${colName(fx)}2" activePane="${fx ? "bottomRight" : "bottomLeft"}" state="frozen"/></sheetView></sheetViews>`;
    x += `<sheetFormatPr defaultRowHeight="15"${sh.levels?.some(l => l) ? ' outlineLevelCol="1"' : ""}/>`;
    x += "<cols>" + sh.cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${sh.widths?.[i] ?? 12}" customWidth="1"${sh.levels?.[i] ? ` outlineLevel="${sh.levels[i]}"` : ""}${colXf[i] ? ` style="${colXf[i]}"` : ""}/>`).join("") + "</cols><sheetData>";
    // header row
    x += '<row r="1">';
    sh.cols.forEach((c, i) => { const s = sh.headerColors ? xf(false, sh.headerColors[i], true) : xf(false, null, false, true); x += `<c r="${colName(i)}1" s="${s}" t="inlineStr"><is><t>${esc(c.replace(BAD, ""))}</t></is></c>`; });
    x += "</row>";
    await w(x);
    const names = sh.cols.map((_c, i) => colName(i));
    let r = 0;
    for (const row of sh.rows) {
      const st = sh.rowFill?.(r); r++;
      let line = `<row r="${r + 1}">`;
      for (let i = 0; i < n; i++) {
        const c = sh.cols[i], v = row[c] as Cell;
        const fill = st ? (st.cells?.has(c) ? "FFFF9C9C" : st.fill ?? null) : null;
        if ((v === undefined || v === null || v === "") && !fill) continue;
        const s = fill ? xf(dateIdx[i], fill, false) : colXf[i];
        const ref = names[i] + (r + 1), sa = s ? ` s="${s}"` : "";
        if (v === undefined || v === null || v === "") line += `<c r="${ref}"${sa}/>`;
        else if (typeof v === "number") line += `<c r="${ref}"${sa}><v>${v}</v></c>`;
        else if (v instanceof Date) line += `<c r="${ref}"${sa}><v>${dateSerial(v)}</v></c>`;
        else if (typeof v === "boolean") line += `<c r="${ref}"${sa} t="b"><v>${v ? 1 : 0}</v></c>`;
        else { const t = String(v).replace(BAD, ""); line += `<c r="${ref}"${sa} t="inlineStr"><is><t${/^\s|\s$|\n/.test(t) ? ' xml:space="preserve"' : ""}>${esc(t)}</t></is></c>`; }
      }
      line += "</row>";
      await w(line);
      if (r % 2000 === 0) sh.onProgress?.(r);
    }
    x = "</sheetData>";
    if (sh.filter) x += `<autoFilter ref="A1:${colName(n - 1)}1"/>`;
    x += '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>';
    await w(x);
  });

  const zip = new Zip(file);
  // The sheets are produced first into the zip stream; styles.xml depends on the styles seen, so it is written last (zip order does not matter)
  await zip.entry("[Content_Types].xml", w => w('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheets.map((_s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'));
  await zip.entry("_rels/.rels", w => w('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'));
  await zip.entry("xl/workbook.xml", w => w('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>' +
    sheets.map((s, i) => `<sheet name="${esc(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + "</sheets></workbook>"));
  await zip.entry("xl/_rels/workbook.xml.rels", w => w('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets.map((_s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`));
  for (let i = 0; i < sheets.length; i++) await zip.entry(`xl/worksheets/sheet${i + 1}.xml`, sheetXml[i]);
  await zip.entry("xl/styles.xml", w => w('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>' +
    '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    `<fills count="${fills.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.join("")}</fills>` +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`));
  await zip.finish();
}
