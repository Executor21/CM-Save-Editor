import { app, BrowserWindow, dialog, ipcMain, shell, Menu, nativeImage } from "electron";
import * as fs from "fs";
import * as path from "path";
import { SaveGame, loadSchema, Schema } from "../cm0102-core/index";
import { writeSave } from "../cm0102-core/node/io";
import { Session, Edit, APP_NAME } from "../core/session";

let win: BrowserWindow | null = null;
// dates in the window as day/month/year, whatever the Windows language
app.commandLine.appendSwitch("lang", "en-GB");
let session: Session | null = null;
let clipboard: any = null;   // "Copy player attributes": kept while the app runs, also across saves

// ---------------------------------------------------------------- settings
interface Settings { lang: "el" | "en"; theme: "dark" | "light"; markBosman: boolean; keepRatings: boolean; bookBalance: boolean; plsInterested: boolean; recent: string[] }
const DEFAULTS: Settings = { lang: "en", theme: "dark", markBosman: true, keepRatings: false, bookBalance: true, plsInterested: false, recent: [] };
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
let settings: Settings = { ...DEFAULTS };
function loadSettings(): void {
  try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), "utf8")) }; } catch { settings = { ...DEFAULTS }; }
}
function storeSettings(): void {
  try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch { /* not fatal */ }
}

// ---------------------------------------------------------------- schema
/** The game's own schema.json when the save sits in a Bosman Edition folder, else the copy that comes with the app */
function schemaFor(file: string): { schema: Schema; source: string } {
  const dir = path.dirname(file);
  for (const p of [path.join(dir, "game", "schema.json"), path.join(dir, "schema.json"), path.join(dir, "..", "game", "schema.json")]) {
    try { if (fs.existsSync(p)) return { schema: loadSchema(JSON.parse(fs.readFileSync(p, "utf8"))), source: p }; } catch { /* use ours */ }
  }
  return { schema: loadSchema(JSON.parse(fs.readFileSync(path.join(__dirname, "schema.json"), "utf8"))), source: "built-in" };
}

// ---------------------------------------------------------------- the calls of the window
function need(): Session { if (!session) throw new Error("no save is open"); return session; }
let schemaSource = "built-in";
function info() { return { ...need().info(), schema: schemaSource }; }
function state() {
  const s = session;
  return s ? { open: true, file: s.file, dirty: s.dirty, canUndo: s.canUndo, canRedo: s.canRedo, changes: s.changes().length } : { open: false };
}

const calls: Record<string, (...a: any[]) => any> = {
  settings: () => settings,
  setSettings: (patch: Partial<Settings>) => { settings = { ...settings, ...patch }; storeSettings(); buildMenu(); return settings; },
  open: (file: string) => {
    const { schema, source } = schemaFor(file);
    const save = SaveGame.open(new Uint8Array(fs.readFileSync(file)), schema);
    session = new Session(save, file);
    schemaSource = source;
    settings.recent = [file, ...settings.recent.filter((f) => f !== file)].slice(0, 8);
    storeSettings();
    win?.setTitle(`${APP_NAME} - ${path.basename(file)}`);
    buildMenu();
    return info();
  },
  close: () => { session = null; win?.setTitle(APP_NAME); buildMenu(); return true; },
  info,
  state,
  nations: () => need().nations(),
  findPeople: (q: string) => need().findPeople(q),
  person: (r: number) => need().person(r),
  club: (c: number) => need().clubView(c),
  clubsOf: (n: number) => need().clubsOf(n),
  nationList: () => need().nationList(),
  nation: (n: number) => need().nationView(n),
  referees: () => need().referees(),
  referee: (r: number) => need().refereeView(r),
  comp: (r: number, kind?: string) => need().compView(r, kind),
  compRows: () => need().compRows(),
  compAll: (label: string, kind: string, v: number) => { const s = need(); return s.apply(label, s.compAllEdits(kind, v)); },
  colours: () => need().colours(),
  refereesMax: (label: string, abilities: boolean) => { const s = need(); return s.apply(label, s.refereesMaxEdits(abilities)); },
  refereePreset: (label: string, r: number, mode: "min" | "max", group: "attributes" | "abilities") => { const s = need(); return s.apply(label, s.refereePresetEdits(r, mode, group)); },
  validate: () => { const { edits, ...rep } = need().validate(); return rep; },
  validateFix: (label: string) => { const s = need(); return s.apply(label, s.validate().edits); },
  copyAttrs: (r: number) => { clipboard = need().copyAttributes(r); return clipboard.from; },
  clipboardFrom: () => clipboard?.from ?? null,
  pasteAttrs: (label: string, r: number, abilities: boolean) => { const s = need(); if (!clipboard) throw new Error("nothing copied"); return s.apply(label, s.pasteEdits(r, clipboard, abilities)); },
  exportCsv: (file: string, rows: number[], kind: "players" | "staff") => { fs.writeFileSync(file, "\ufeff" + need().csv(rows, kind), "utf8"); return file; },
  squad: (c: number) => need().squadOf(c),
  hits: (rows: number[]) => need().hitsOf(rows),
  injuries: (club?: number) => need().injuryList(club ?? -1),
  heal: (label: string, rows: number[]) => { const s = need(); return s.apply(label, rows.flatMap((r) => s.healEdits(r))); },
  suspensions: (club?: number) => { const s = need(); return { known: s.discipline !== null, list: s.suspensionList(club ?? -1) }; },
  unban: (label: string, rows: number[]) => { const s = need(); return s.apply(label, rows.flatMap((r) => s.unbanEdits(r))); },
  exportPls: (file: string, rows: number[], interested: boolean) => { const b = need().plsBytes(rows, interested); fs.writeFileSync(file, b); return { file, players: (new DataView(b.buffer, b.byteOffset, b.length)).getUint32(0x16f, true) }; },
  importPls: (file: string) => { const s = need(); const r = s.plsRows(new Uint8Array(fs.readFileSync(file))); return { ...r, hits: s.hitsOf(r.rows) }; },
  preset: (label: string, r: number, mode: "min" | "max" | "random" | "random_pa", group: string) => { const s = need(); return s.apply(label, s.presetEdits(r, mode, group)); },
  scope: (scope: any) => need().scopePeople(scope).length,
  bulk: (label: string, scope: any, commands: string[]) => { const s = need(); return s.apply(label, s.bulkEdits(s.scopePeople(scope), commands, settings.keepRatings)); },
  personName: (r: number) => need().personName(r),
  resign: (label: string, k: number, end: any, wage?: number) => { const s = need(); return s.apply(label, s.resignEdits(k, end, wage)); },
  competitions: () => need().competitions(),
  peopleOf: (c: number) => need().peopleOf(c),
  apply: (label: string, edits: Edit[]) => need().apply(label, edits),
  rating: (label: string, p: number, field: string, rating: number) => { const s = need(); return s.apply(label, [s.ratingEdit(p, field, rating)]); },
  npRating: (label: string, q: number, field: string, rating: number) => { const s = need(); return s.apply(label, [s.npRatingEdit(q, field, rating)]); },
  npAbility: (label: string, q: number, ca: number) => { const s = need(); return s.apply(label, s.npAbilityEdits(q, ca, settings.keepRatings)); },
  ability: (label: string, p: number, ca: number) => { const s = need(); return s.apply(label, s.abilityEdits(p, ca, settings.keepRatings)); },
  balance: (label: string, c: number, v: number) => { const s = need(); return s.apply(label, s.balanceEdits(c, v, settings.bookBalance)); },
  undo: () => need().undo(),
  redo: () => need().redo(),
  changes: () => need().changes(),
  revert: (keys?: string[]) => need().revert(keys),
  save: (target?: string) => {
    const s = need();
    const file = target || s.file;
    const marked = settings.markBosman ? s.markIfBosman(app.getVersion()) : false;
    const backup = writeSave(s.save, file);
    s.saved();
    if (target) {
      s.file = target;
      win?.setTitle(`${APP_NAME} - ${path.basename(target)}`);
    }
    return { file, backup, marked };
  },
};

let writing = false;
async function call(fn: string, args: unknown[]): Promise<{ ok: true; result: unknown } | { ok: false; error: string }> {
  const f = calls[fn];
  if (!f) return { ok: false, error: `unknown call ${fn}` };
  if (fn === "save") writing = true;
  try { const result = f(...args); if (fn !== "settings" && fn !== "state") setTimeout(buildMenu, 0); return { ok: true, result }; } catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; } finally { if (fn === "save") writing = false; }
}

// ---------------------------------------------------------------- window
function refocus(): void { if (win && !win.isDestroyed()) { win.blur(); win.focus(); win.webContents.focus(); } }

// ---------------------------------------------------------------- in-app message box
// The question is shown by the page in the app's own style; the answer is the index of the pressed button (cancelId on Escape).
interface AskOpts { type: "question" | "warning" | "info"; buttons: string[]; defaultId: number; cancelId: number; message: string; detail: string }
let askSeq = 0;
function askUi(o: AskOpts): Promise<number> {
  if (!win || win.isDestroyed()) return Promise.resolve(o.cancelId);
  const id = ++askSeq;
  return new Promise((resolve) => {
    ipcMain.once("ask:answer:" + id, (_e, r) => resolve(Number.isInteger(r) && r >= 0 && r < o.buttons.length ? r : o.cancelId));
    win!.webContents.send("ask", { id, ...o });
    win!.focus();
  });
}

// ---------------------------------------------------------------- menu bar
// Built here in the language and theme of the settings; every item sends an action to the page ("menu" channel).
const send = (action: string) => { if (win && !win.isDestroyed()) win.webContents.send("menu", action); };
function buildMenu(): void {
  const L = (el: string, en: string) => (settings.lang === "el" ? el : en);
  const open = !!session, dirty = !!session?.dirty;
  const item = (el: string, en: string, action: string, accelerator?: string, enabled = true): Electron.MenuItemConstructorOptions =>
    ({ label: L(el, en), accelerator, enabled, click: () => send(action) });
  const recent: Electron.MenuItemConstructorOptions[] = settings.recent.slice(0, 8).map((f) => ({ label: f.replace(/&/g, "&&"), click: () => send("openFile:" + f) }));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: L("&Αρχείο", "&File"), submenu: [
      item("Άνοιγμα save…", "&Open Save…", "open", "CmdOrCtrl+O"),
      { label: L("Πρόσφατα", "&Recent"), enabled: recent.length > 0, submenu: recent.length ? recent : [{ label: "—", enabled: false }] },
      { type: "separator" },
      item("Αποθήκευση", "&Save", "save", "CmdOrCtrl+S", dirty),
      item("Αποθήκευση ως…", "Save &As…", "saveAs", "CmdOrCtrl+Shift+S", open),
      item("Πληροφορίες save", "Save &Information", "home", undefined, open),
      { type: "separator" },
      item("Κλείσιμο save", "&Close Save", "close", undefined, open),
      { label: L("Έξοδος", "E&xit"), click: () => { if (win && !win.isDestroyed()) win.close(); } },
    ] },
    { label: L("&Επεξεργασία", "&Edit"), submenu: [
      item("Αναίρεση", "&Undo", "undo", "CmdOrCtrl+Z", !!session?.canUndo),
      item("Επανάληψη", "&Redo", "redo", "CmdOrCtrl+Y", !!session?.canRedo),
      { type: "separator" },
      { role: "cut", label: L("Αποκοπή", "Cu&t") }, { role: "copy", label: L("Αντιγραφή", "&Copy") }, { role: "paste", label: L("Επικόλληση", "&Paste") },
      { type: "separator" },
      item("Αλλαγές που δεν αποθηκεύτηκαν", "Unsaved &Changes", "changes", undefined, open),
      item("Επαναφορά όλων", "Re&vert All", "revertAll", undefined, dirty),
      { type: "separator" },
      item("Αναζήτηση προσώπου", "&Find Person", "find", "CmdOrCtrl+F", open),
    ] },
    { label: L("&Λίστα", "&List"), submenu: [
      item("Παίκτες / προσωπικό", "&Players / Staff", "mode:people", "F2", open), item("Σύλλογοι", "&Clubs", "mode:clubs", "F3", open),
      item("Έθνος…", "&Nation…", "mode:nations", "F4", open), item("Διαιτητές", "&Referees", "mode:referees", "F5", open),
      item("Διοργανώσεις", "C&ompetitions", "mode:comps", "F6", open),
      item("Τραυματίες…", "&Injuries…", "injuries", "F7", open),
      item("Τιμωρίες…", "S&uspensions…", "suspensions", "F9", open),
      item("Shortlist", "&Shortlist", "mode:short", "F8", open),
      { type: "separator" },
      item("Κλείσιμο παραθύρου / πίσω", "Close Window / &Back", "back", "Alt+Left", open),
    ] },
    { label: L("Ε&ργαλεία", "&Tools"), submenu: [
      item("Custom Command (πολλοί μαζί)…", "&Custom Command…", "bulk", "CmdOrCtrl+B", open),
      item("Έλεγχος και διόρθωση save…", "Check And &Fix Save…", "validate", undefined, open),
      item("Export παικτών της λίστας σε CSV…", "Export List's &Players To CSV…", "csv:players", undefined, open),
      item("Export προσωπικού της λίστας σε CSV…", "Export List's &Staff To CSV…", "csv:staff", undefined, open),
      { type: "separator" },
      item("Άνοιγμα shortlist (.pls)…", "Open Shortlist (&.pls)…", "shortOpen", undefined, open),
      item("Αποθήκευση λίστας ως .pls…", "Save List As .&pls…", "shortSave", undefined, open),
      item("Το τρέχον πρόσωπο στη shortlist", "Add Current Person To &Shortlist", "shortAdd", undefined, open),
      item("Άδειασμα shortlist", "C&lear Shortlist", "shortClear", undefined, open),
      { type: "separator" },
      item("Ρυθμίσεις", "&Settings", "settings"),
    ] },
    { label: L("&Προβολή", "&View"), submenu: [
      { label: L("Σκούρο θέμα", "&Dark Theme"), type: "radio", checked: settings.theme !== "light", click: () => send("theme:dark") },
      { label: L("Ανοιχτό θέμα", "&Light Theme"), type: "radio", checked: settings.theme === "light", click: () => send("theme:light") },
      { type: "separator" },
      { label: "Ελληνικά", type: "radio", checked: settings.lang === "el", click: () => send("lang:el") },
      { label: "English", type: "radio", checked: settings.lang === "en", click: () => send("lang:en") },
      { type: "separator" },
      { role: "zoomIn", label: L("Μεγέθυνση", "Zoom &In") }, { role: "zoomOut", label: L("Σμίκρυνση", "Zoom &Out") }, { role: "resetZoom", label: L("Κανονικό μέγεθος", "&Actual Size") },
    ] },
    { label: L("&Βοήθεια", "&Help"), submenu: [item("Οδηγίες", "&Guide", "help", "F1"), { type: "separator" }, item("Σχετικά με το CM Save Editor", "&About CM Save Editor", "about")] },
  ]));
}

let closeNow = false;
function createWindow(): void {
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 1040, minHeight: 660, backgroundColor: settings.theme === "light" ? "#f2f5fa" : "#0f1626", title: APP_NAME,
    icon: nativeImage.createFromPath(path.join(__dirname, "..", "renderer", "icon.png")),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.on("close", (e) => {
    if (!win || closeNow) return;
    if (writing) { e.preventDefault(); return; }
    if (session && session.dirty) {
      e.preventDefault();
      const el = settings.lang === "el";
      void askUi({
        type: "warning", defaultId: 0, cancelId: 0,
        buttons: el ? ["Μείνε", "Κλείσιμο χωρίς αποθήκευση"] : ["Stay", "Close without saving"],
        message: el ? "Υπάρχουν αλλαγές που δεν αποθηκεύτηκαν στο save." : "There are changes that are not saved to the save file.",
        detail: el ? "Αν κλείσεις τώρα, χάνονται." : "If you close now they are lost.",
      }).then((r) => { if (r === 1 && win && !win.isDestroyed()) { closeNow = true; win.close(); } else refocus(); });
    }
  });
  buildMenu();
  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  if (process.env.CM_DEVTOOLS) win.webContents.openDevTools({ mode: "detach" });
}

app.whenReady().then(() => {
  loadSettings();
  ipcMain.handle("dialog:open", async (_e, title: string) => {
    const r = await dialog.showOpenDialog(win!, { title, filters: [{ name: "Championship Manager saves", extensions: ["sav"] }], properties: ["openFile"] });
    refocus();
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle("dialog:openPls", async (_e, title: string) => {
    const r = await dialog.showOpenDialog(win!, { title, filters: [{ name: "CM scout list (*.pls)", extensions: ["pls"] }], properties: ["openFile"] });
    refocus();
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle("dialog:save", async (_e, title: string, defaultPath: string, csv?: boolean | "pls") => {
    const r = await dialog.showSaveDialog(win!, { title, defaultPath, filters: csv === "pls" ? [{ name: "CM scout list (*.pls)", extensions: ["pls"] }] : csv ? [{ name: "CSV", extensions: ["csv"] }] : [{ name: "Championship Manager saves", extensions: ["sav"] }] });
    refocus();
    return r.canceled ? null : r.filePath;
  });
  ipcMain.handle("core:call", (_e, fn: string, args: unknown[]) => call(fn, args));
  ipcMain.handle("shell:show", (_e, p: string) => { shell.showItemInFolder(p); });
  ipcMain.handle("app:version", () => app.getVersion().replace(/\.0$/, ""));
  ipcMain.handle("shell:url", async (_e, u: string) => { if (/^https:\/\/github\.com\/Executor21\//.test(String(u))) await shell.openExternal(String(u)); });
  createWindow();
  // a save passed on the command line (or dropped on the exe) opens at start
  const arg = process.argv.slice(1).find((a) => /\.sav$/i.test(a) && fs.existsSync(a));
  if (arg) win!.webContents.once("did-finish-load", () => win!.webContents.send("open:file", arg));
});
app.on("window-all-closed", () => app.quit());
