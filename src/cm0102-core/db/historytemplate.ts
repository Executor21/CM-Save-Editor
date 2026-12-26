// An empty Excel file for Import History (historyimport.ts reads it): the columns, a few examples, a guide and the names of the database.
import * as fs from "fs";
import * as path from "path";
import ExcelJS from "exceljs";
import { Database } from "./database";
import { decodeText } from "./text";
import * as S from "./schema";

const GUIDE: Record<"en" | "el", [string, string][]> = {
  en: [
    ["What To Do", "Write one season per row: competitions in the sheet Competitions, awards in the sheet Awards. Keep the first row of each sheet. Then in CM Database Builder: Tools > Import History."],
    ["Examples", "The rows in blue are examples with real results. Delete them or leave them: they do no harm."],
    ["Competition, Award", "Needed. Exactly as in the sheets Competition Names and Award Names (there is a list in the cell)."],
    ["Season", "Needed. The whole season, 1981-82, or one year for what is played within a year (World Cup, awards, Swedish league). One year alone for a league or a cup means the year in which the season ends. How the database stores it (Greece: 1981 for 1981-82, England: 1982) is found by the program, and you see it before anything is written."],
    ["1st, 2nd, 3rd", "1st is needed, the other two may stay empty. A club, a nation or a person, depending on the row. The sheet Club Names has the clubs of the database."],
    ["Host", "Only for competitions of national teams: the nation that held it. May stay empty."],
    ["Points", "Only for awards: the votes of each one. May stay empty."],
    ["Checked", "Yes or No, may stay empty. Used by the choice \"Only Rows Marked As Checked\"."],
    ["People Who Are Not In The Database", "Write first name and surname as usual. They go in as a name only, no new person is made."],
    ["Clubs That Are Not In The Database", "Their season is left out, and you see which ones before anything is written."],
    ["A Few Seasons Only", "For each competition also write two or three seasons that the database has already. With them the program sees that it is the same competition and how its years are counted."],
    ["CSV", "One list per file, with the same columns."],
  ],
  el: [
    ["Τι Κάνεις", "Γράψε μία χρονιά σε κάθε γραμμή: τις διοργανώσεις στο φύλλο Competitions, τα βραβεία στο φύλλο Awards. Η πρώτη γραμμή κάθε φύλλου μένει όπως είναι. Μετά, στο CM Database Builder: Εργαλεία > Εισαγωγή Ιστορικού."],
    ["Παραδείγματα", "Οι μπλε γραμμές είναι παραδείγματα με πραγματικά αποτελέσματα. Σβήσ' τες ή άφησέ τες, δεν πειράζουν."],
    ["Competition, Award", "Χρειάζεται. Ακριβώς όπως στα φύλλα Competition Names και Award Names (υπάρχει λίστα μέσα στο κελί)."],
    ["Season", "Χρειάζεται. Ολόκληρη η περίοδος, 1981-82, ή ένα έτος για όσα παίζονται μέσα στον χρόνο (Μουντιάλ, βραβεία, σουηδικό πρωτάθλημα). Σκέτο έτος σε πρωτάθλημα ή κύπελλο σημαίνει το έτος που τελειώνει η περίοδος. Πώς το αποθηκεύει η βάση (Ελλάδα: 1981 για την 1981-82, Αγγλία: 1982) το βρίσκει το πρόγραμμα, και το βλέπεις πριν γραφτεί οτιδήποτε."],
    ["1st, 2nd, 3rd", "Ο 1ος χρειάζεται, οι άλλοι δύο μπορούν να μείνουν κενοί. Ομάδα, χώρα ή άτομο, ανάλογα με τη γραμμή. Στο φύλλο Club Names είναι οι ομάδες της βάσης."],
    ["Host", "Μόνο για διοργανώσεις εθνικών ομάδων: η χώρα που τη φιλοξένησε. Μπορεί να μείνει κενό."],
    ["Points", "Μόνο για βραβεία: οι ψήφοι του καθενός. Μπορεί να μείνει κενό."],
    ["Checked", "Yes ή No, μπορεί να μείνει κενό. Το χρησιμοποιεί η επιλογή «Μόνο Γραμμές Που Έχουν Ελεγχθεί»."],
    ["Άτομα Που Δεν Είναι Στη Βάση", "Γράψε κανονικά όνομα και επώνυμο, με λατινικά γράμματα. Μπαίνουν μόνο ως όνομα, δεν φτιάχνεται νέο άτομο."],
    ["Ομάδες Που Δεν Είναι Στη Βάση", "Η χρονιά τους δεν μπαίνει, και βλέπεις ποιες είναι πριν γραφτεί οτιδήποτε."],
    ["Μόνο Λίγες Χρονιές", "Για κάθε διοργάνωση γράψε και δύο-τρεις χρονιές που έχει ήδη η βάση. Από αυτές το πρόγραμμα καταλαβαίνει ότι είναι η ίδια διοργάνωση και πώς μετρά τις χρονιές της."],
    ["CSV", "Μία λίστα σε κάθε αρχείο, με τις ίδιες στήλες."],
  ],
};
export const HISTORY_COLUMNS = {
  competitions: ["Competition", "Season", "1st", "2nd", "3rd", "Host", "Checked"],
  awards: ["Award", "Season", "1st", "Points 1st", "2nd", "Points 2nd", "3rd", "Points 3rd", "Checked"],
};
type Cells = (string | number)[];
const COMP_EXAMPLES: Cells[] = [["English FA Cup", "1979-80", "West Ham United", "Arsenal", "", "", "Yes"], ["Greek Cup", "1979-80", "Kastoria", "Iraklis Salonika", "", "", "Yes"], ["FIFA World Cup", "1978", "Argentina", "Holland", "Brazil", "Argentina", "Yes"]];
const AWARD_EXAMPLES: Cells[] = [["European Footballer of the Year", "1978", "Kevin Keegan", 87, "Hans Krankl", 81, "Rob Rensenbrink", 50, "Yes"]];
const BLUE = "FF1F5FA8", AWARD_SIZE = 101, LAST = 20000;

export async function historyTemplate(dir: string, file: string, lang: "en" | "el" = "en"): Promise<{ file: string }> {
  if (!/\.xlsx$/i.test(file)) file += ".xlsx";
  const db = new Database(dir), wb = new ExcelJS.Workbook();
  const names = (f: string, size: number): string[] => { const p = path.join(dir, f), b = fs.existsSync(p) ? fs.readFileSync(p) : Buffer.alloc(0); return Array.from({ length: Math.floor(b.length / size) }, (_, i) => decodeText(b, i * size + 4, 51)); };
  const sort = (l: string[]) => [...new Set(l.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const comps = sort([...names("club_comp.dat", S.COMP_SIZE), ...names("nation_comp.dat", S.COMP_SIZE)]), awards = sort(names("staff_comp.dat", AWARD_SIZE));
  const head = (r: ExcelJS.Row) => r.eachCell(c => { c.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLUE } }; });
  const how = wb.addWorksheet(lang === "el" ? "Οδηγίες" : "Instructions"); how.columns = [{ width: 38 }, { width: 110 }];
  for (const g of GUIDE[lang]) { const r = how.addRow(g); r.getCell(1).font = { name: "Calibri", size: 11, bold: true }; r.eachCell(c => { c.alignment = { wrapText: true, vertical: "top" }; }); if (g[1].length > 110) r.height = g[1].length > 220 ? 47 : 32; }
  const list = (name: string, cols: string[], rows: Cells[], from: string, known: string[]) => {
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] }), end = String.fromCharCode(64 + cols.length), rules = (ws as any).dataValidations;
    ws.columns = cols.map(c => ({ width: c === "Competition" || c === "Award" ? 42 : /^\d|^Host$/.test(c) ? 28 : 12 })); ws.getColumn(2).numFmt = "@"; head(ws.addRow(cols));   // text: Excel would make a date of 2001-02
    for (const r of rows) if (known.includes(String(r[0]))) ws.addRow(r.map(v => (v === "" ? null : v))).eachCell(c => { c.font = { name: "Calibri", size: 11, color: { argb: BLUE } }; });
    if (known.length) rules.add(`A2:A${LAST}`, { type: "list", allowBlank: true, showErrorMessage: false, formulae: [`'${from}'!$A$2:$A$${known.length + 1}`] });
    rules.add(`${end}2:${end}${LAST}`, { type: "list", allowBlank: true, showErrorMessage: false, formulae: ['"Yes,No"'] });
  };
  list("Competitions", HISTORY_COLUMNS.competitions, COMP_EXAMPLES, "Competition Names", comps);
  list("Awards", HISTORY_COLUMNS.awards, AWARD_EXAMPLES, "Award Names", awards);
  const lists: [string, string[]][] = [["Competition Names", comps], ["Award Names", awards], ["Club Names", sort(db.clubNames.slice(0, db.nDom))], ["Nation Names", sort(db.nations.slice())]];
  for (const [name, l] of lists) { const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] }); ws.columns = [{ width: 60 }]; head(ws.addRow(["Name"])); for (const n of l) ws.addRow([n]); }
  await wb.xlsx.writeFile(file); return { file };
}
