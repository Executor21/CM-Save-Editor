// The result of the check as a file (xlsx or csv): one line for each finding, with everything that is known about it.
import { Check } from "./validate";
import { LinkFinding, findingText, shiftText } from "./linkcheck";
import { writeTable } from "./tableio";

export const REPORT_COLUMNS = ["severity", "check", "finding", "file", "record", "field", "file_offset", "value", "table_size", "confidence", "correction", "side_effects", "explanation"] as const;
export type ReportColumn = typeof REPORT_COLUMNS[number];
/** the words of the screen, so that the report has its language (what is missing stays English) */
export interface ReportTexts { columns?: Partial<Record<ReportColumn, string>>; checks?: Record<string, { title?: string; info?: string; fix?: string; sideEffects?: string }>; severity?: Partial<Record<Check["level"], string>>; byHand?: string;
  /** the lines of a check as the screen shows them, in the order of Check.items */ items?: Record<string, string[]> }

export async function edCheckReport(checks: Check[], file: string, texts: ReportTexts = {}): Promise<number> {
  const col = (c: ReportColumn) => texts.columns?.[c] ?? c, out: Record<string, string>[] = [];
  for (const c of checks) {
    const t = texts.checks?.[c.id] ?? {}, fix = c.fix ? t.fix ?? c.fix : "", hand = texts.byHand ?? "By hand";
    const add = (finding: string, more: Partial<Record<ReportColumn, string | number>> = {}) => {
      const r: Record<ReportColumn, string | number> = { severity: texts.severity?.[c.level] ?? c.level, check: t.title ?? c.title, finding, file: "", record: "", field: "", file_offset: "", value: "", table_size: "", confidence: "", correction: fix || hand, side_effects: fix ? t.sideEffects ?? c.sideEffects ?? "" : "", explanation: t.info ?? c.info, ...more };
      out.push(Object.fromEntries(REPORT_COLUMNS.map(k => [col(k), String(r[k])])));
    };
    if (c.shifts?.length) for (const [i, s] of c.shifts.entries()) add(texts.items?.[c.id]?.[i] ?? shiftText(s), { file: s.field === "official.city" ? "officials.dat" : s.field === "club.second_stadium" ? "club.dat" : "club_comp_history.dat", field: s.field, confidence: "PROBABLE" });
    else if (c.links?.length) for (const [i, f] of (c.links as LinkFinding[]).entries()) add(texts.items?.[c.id]?.[i] ?? findingText(f), { file: f.file, record: `${f.row}`, field: f.field, file_offset: f.offset, value: f.value, table_size: f.limit, confidence: f.confidence, ...(fix && !f.fixable ? { correction: hand, side_effects: "" } : {}) });
    else for (const x of c.items) if (x) add(x);
  }
  await writeTable(file, REPORT_COLUMNS.map(col), out, ";", "Check");
  return out.length;
}
