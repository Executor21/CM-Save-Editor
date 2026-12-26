// Fast streaming reader for the first worksheet of an .xlsx file (plain XML scan instead of a full SAX/DOM workbook model).
// Returns null when the file uses something unexpected, so that the caller can fall back to the general ExcelJS reader.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const unzipper = require("unzipper");

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function unesc(s: string): string {
  if (s.indexOf("\r") >= 0) s = s.replace(/\r\n?/g, "\n");   // XML parsers normalise line breaks
  return s.indexOf("&") < 0 ? s : s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (m, e: string) => {
    if (e[0] === "#") { const c = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(c) ? String.fromCodePoint(c) : m; }
    return ENT[e] ?? m;
  });
}
function colIndex(ref: string): number {   // "AB12" -> 27 (0-based)
  let n = 0;
  for (let i = 0; i < ref.length; i++) { const c = ref.charCodeAt(i); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); }
  return n - 1;
}
async function eachChunk(entry: any, fn: (text: string) => void): Promise<void> {
  const dec = new TextDecoder("utf-8");
  await new Promise<void>((resolve, reject) => {
    const s = entry.stream();
    s.on("data", (b: Buffer) => { try { fn(dec.decode(b, { stream: true })); } catch (e) { s.destroy(); reject(e); } });
    s.on("end", () => { try { fn(dec.decode()); resolve(); } catch (e) { reject(e); } });
    s.on("error", reject);
  });
}

async function sharedStrings(entry: any): Promise<string[]> {
  const out: string[] = []; let buf = "";
  const siRe = /<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g;
  const tRe = /<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g;
  await eachChunk(entry, text => {
    buf += text; siRe.lastIndex = 0; let m: RegExpExecArray | null, last = 0;
    while ((m = siRe.exec(buf))) {
      last = siRe.lastIndex;
      let t = ""; const body = m[1] ?? "";
      if (body.indexOf("<rPh") >= 0) { /* phonetic runs are not part of the text */ }
      const clean = body.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
      tRe.lastIndex = 0; let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(clean))) t += unesc(tm[1] ?? "");
      out.push(t);
    }
    buf = buf.slice(last);
  });
  return out;
}

/** indexes (s="...") of the cell formats that show dates */
function dateStyles(xml: string): Set<number> {
  const custom = new Map<number, string>();
  for (const m of xml.matchAll(/<numFmt\b[^>]*?numFmtId="(\d+)"[^>]*?formatCode="([^"]*)"/g)) custom.set(Number(m[1]), unesc(m[2]));
  const isDateCode = (c: string) => /[dmyh]/i.test(c.replace(/"[^"]*"|\[[^\]]*\]|\\.|_.|\*./g, "")) && !/^general$/i.test(c);
  const out = new Set<number>();
  const cx = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
  if (!cx) return out;
  let i = 0;
  for (const m of cx[1].matchAll(/<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g)) {
    const id = /numFmtId="(\d+)"/.exec(m[1]); const n = id ? Number(id[1]) : 0;
    if ((n >= 14 && n <= 22) || (n >= 45 && n <= 47) || (custom.has(n) && isDateCode(custom.get(n)!))) out.add(i);
    i++;
  }
  return out;
}
function serialToIso(v: string): string {
  const n = Number(v); if (!Number.isFinite(n)) return v;
  const d = new Date(Math.round((n - 25569) * 86400000));
  return isNaN(d.getTime()) ? v : d.toISOString().slice(0, 10);
}

export async function fastReadXlsx(path: string, onRow: (cells: string[]) => void): Promise<boolean> {
  const dir = await unzipper.Open.file(path);
  const files: any[] = dir.files;
  const find = (p: string) => files.find(f => f.path.toLowerCase() === p);
  // first worksheet = the first sheet of the workbook, resolved through its relationship id
  let sheetPath = "xl/worksheets/sheet1.xml";
  const wbE = find("xl/workbook.xml"), relE = find("xl/_rels/workbook.xml.rels");
  if (wbE && relE) {
    const wb = (await wbE.buffer()).toString("utf8"), rel = (await relE.buffer()).toString("utf8");
    const sm = /<sheet\b[^>]*?r:id="([^"]+)"/.exec(wb);
    if (sm) {
      const re = new RegExp(`<Relationship\\b[^>]*?Id="${sm[1]}"[^>]*?>`).exec(rel);
      const tm = re && /Target="([^"]+)"/.exec(re[0]);
      if (tm) sheetPath = tm[1].startsWith("/") ? tm[1].slice(1) : "xl/" + tm[1];
    }
  }
  const sheet = find(sheetPath.toLowerCase());
  if (!sheet) return false;
  const stE = find("xl/styles.xml");
  const dstyles = stE ? dateStyles((await stE.buffer()).toString("utf8")) : new Set<number>();
  const sstE = find("xl/sharedstrings.xml");
  const sst = sstE ? await sharedStrings(sstE) : [];

  const rowRe = /<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g;
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let buf = "";
  await eachChunk(sheet, text => {
    buf += text; rowRe.lastIndex = 0; let m: RegExpExecArray | null, last = 0;
    while ((m = rowRe.exec(buf))) {
      last = rowRe.lastIndex;
      const body = m[1] ?? "", cells: string[] = [];
      cellRe.lastIndex = 0; let c: RegExpExecArray | null, next = 0;
      while ((c = cellRe.exec(body))) {
        const attrs = c[1], inner = c[2] ?? "";
        const rm = /\br="([A-Z]+)\d+"/.exec(attrs), tm = /\bt="([^"]+)"/.exec(attrs);
        const idx = rm ? colIndex(rm[1]) : next; next = idx + 1;
        let v = "";
        if (inner) {
          const t = tm ? tm[1] : "n";
          if (t === "inlineStr") { const parts = inner.match(/<t\b[^>]*?>([\s\S]*?)<\/t>/g) ?? []; v = parts.map(p => unesc(p.replace(/^<t\b[^>]*>|<\/t>$/g, ""))).join(""); }
          else {
            const vm = /<v>([\s\S]*?)<\/v>/.exec(inner);
            if (vm) {
              if (t === "s") v = sst[parseInt(vm[1], 10)] ?? "";
              else if (t === "b") v = vm[1] === "1" ? "1" : "0";
              else if (t === "e") v = "";
              else { v = unesc(vm[1]); if (dstyles.size && (t === "n" || t === "d")) { const sm = /\bs="(\d+)"/.exec(attrs); if (sm && dstyles.has(Number(sm[1]))) v = serialToIso(v); } }
            }
          }
        }
        while (cells.length < idx) cells.push("");
        cells[idx] = v;
      }
      onRow(cells);
    }
    buf = buf.slice(last);
  });
  return true;
}
