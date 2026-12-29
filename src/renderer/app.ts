/*
 * The window of CM Save Editor, laid out like the classic save game editors of CM 01/02: the list of people (or clubs
 * and their squads) on the left, the tabs Staff Details / Attributes 1 / Attributes 2 / Contract / Referees /
 * Competitions on the right, Edit Club and Edit Nation as windows over it. Every value comes from the main process
 * (window.cm.call); every edit goes back there, is checked and applied in memory, and shows in the list of changes
 * until the save is written.
 */
import { JOBS, CONTRACT_TYPES, SQUAD_STATUS, CLAUSES, Txt } from "../core/labels";

declare const cm: {
  url(u: string): Promise<void>;
  pickOpen(title: string): Promise<string | null>;
  pickSave(title: string, defaultPath: string, csv?: boolean | "pls"): Promise<string | null>;
  pickPls(title: string): Promise<string | null>;
  call(fn: string, ...args: unknown[]): Promise<{ ok: boolean; result?: any; error?: string }>;
  show(p: string): Promise<void>;
  version(): Promise<string>;
  onDrop(fn: (p: string) => void): void;
  onOpenFile(fn: (p: string) => void): void;
  onMenu(fn: (action: string) => void): void;
  onAsk(fn: (q: { id: number; type: string; buttons: string[]; defaultId: number; cancelId: number; message: string; detail: string }) => void): void;
  answer(id: number, r: number): void;
};

// ---------------------------------------------------------------- state
type Tab = "details" | "attr1" | "attr2" | "contract" | "referees" | "comps";
type Page = "home" | "changes" | "settings" | "help" | "about" | null;
type Modal = { kind: "club" | "nation"; row: number } | { kind: "custom" } | { kind: "validate" } | { kind: "injuries" } | { kind: "suspensions" } | null;
type View = any;
const S: {
  lang: "el" | "en"; settings: any; info: any; state: any; nations: { row: number; name: string; eu: boolean }[]; version: string; cache: Record<string, any>;
  listMode: "people" | "clubs" | "short"; q: string; short: number[]; shortFrom: string; squad: number; listRows: number[];
  person: number; tab: Tab; sub: Record<string, string>; page: Page; modal: Modal;
  ref: number; refQ: string; comp: Record<string, number>; clipFrom: string | null;
} = {
  lang: "en", settings: {}, info: null, state: { open: false }, nations: [], version: "", cache: {},
  listMode: "people", q: "", short: [], shortFrom: "", squad: -1, listRows: [],
  person: -1, tab: "details", sub: { attr1: "player", contract: "details", comps: "club" }, page: "home", modal: null,
  ref: -1, refQ: "", comp: { award: -1, club: -1, nation: -1 }, clipFrom: null,
};

const L = (el: string, en: string) => (S.lang === "el" ? el : en);
const T = (t: Txt | undefined) => (t ? (S.lang === "el" ? t[0] : t[1]) : "");
const $ = (id: string) => document.getElementById(id)!;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const money = (n: number) => (n ?? 0).toLocaleString(S.lang === "el" ? "el-GR" : "en-GB");

async function call(fn: string, ...args: unknown[]): Promise<any> {
  const r = await cm.call(fn, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.result;
}

function toast(text: string, bad = false): void {
  const t = $("toast");
  t.textContent = text;
  t.className = "toast" + (bad ? " bad" : "");
  clearTimeout((toast as any).timer);
  (toast as any).timer = setTimeout(() => t.classList.add("hidden"), bad ? 7000 : 3500);
}
async function busy<X>(text: string, f: () => Promise<X>): Promise<X> {
  $("busyText").textContent = text;
  $("busy").classList.remove("hidden");
  await new Promise((r) => setTimeout(r, 30));   // let the overlay paint before a long call
  try { return await f(); } finally { $("busy").classList.add("hidden"); }
}
declare function longList(body: HTMLElement, o: { total: number; row: (i: number) => HTMLElement; scroller?: HTMLElement; key?: string; sig?: string; current?: number }): { show(i: number): void; refresh(): void };
type Hit = { row: number; name: string; pos?: string; club: string; nation: string };
/** Details of the people whose rows are in the page: asked for together, kept until the next change */
let waiting = new Map<number, ((h: Hit) => void)[]>();
function withHit(row: number, put: (h: Hit) => void): void {
  const known: Map<number, Hit> = S.cache.hits ?? (S.cache.hits = new Map());
  const h = known.get(row);
  if (h) { put(h); return; }
  if (!waiting.size) queueMicrotask(async () => {
    const asked = waiting; waiting = new Map();
    let hits: Hit[] = [];
    try { hits = await call("hits", [...asked.keys()]); } catch { return; }   // the save was closed meanwhile
    for (const x of hits) { known.set(x.row, x); for (const f of asked.get(x.row) ?? []) f(x); }
  });
  waiting.set(row, [...(waiting.get(row) ?? []), put]);
}
async function cached(key: string, f: () => Promise<any>): Promise<any> { if (!(key in S.cache)) S.cache[key] = await f(); return S.cache[key]; }

// ---------------------------------------------------------------- labels of fields
const FIELD: Record<string, Txt> = {
  time_keeping: ["Timekeeping", "Timekeeping"],
  born: ["Ημ. γέννησης", "Date of birth"], age: ["Ηλικία", "Age"], nation: ["Εθνικότητα", "Nationality"], nation2: ["2η εθνικότητα", "Second nationality"],
  value: ["Αξία", "Value"], contract_end: ["Λήξη συμβολαίου", "Contract end"],
  current_ability: ["Current Ability (CA)", "Current Ability (CA)"], potential_ability: ["Potential Ability (PA)", "Potential Ability (PA)"],
  home_reputation: ["Φήμη (εγχώρια)", "Home reputation"], current_reputation: ["Φήμη (τρέχουσα)", "Current reputation"], world_reputation: ["Φήμη (παγκόσμια)", "World reputation"],
  name: ["Όνομα", "Name"], short_name: ["Σύντομο όνομα", "Short name"], reputation: ["Φήμη", "Reputation"],
  balance: ["Ταμείο", "Bank balance"], this_month_other_income: ["Λοιπά έσοδα μήνα", "Other income this month"], this_month_other_costs: ["Λοιπά έξοδα μήνα", "Other costs this month"],
  wage: ["Μισθός / εβδομάδα", "Wage / week"], signing_on_fee: ["Bonus υπογραφής", "Signing-on fee"], goal_bonus: ["Bonus γκολ", "Goal bonus"],
  assist_bonus: ["Bonus ασίστ", "Assist bonus"], clean_sheet_bonus: ["Bonus clean sheet", "Clean sheet bonus"], release_clause_fee: ["Ποσό ρήτρας", "Release clause fee"],
  start_date: ["Έναρξη", "Start"], end_date: ["Λήξη", "End"], type_and_flags: ["Τύπος συμβολαίου", "Contract type"], transfer_status: ["Μεταγραφική κατάσταση", "Transfer status"],
  squad_status_and_fluency: ["Ρόλος στο ρόστερ", "Squad status"], leaving_on_free: ["Φεύγει ελεύθερος (Bosman)", "Leaving on a free (Bosman)"],
  ...Object.fromEntries(CLAUSES.map(([k, t]) => [k, t])),
  professional_status: ["Καθεστώς", "Status"], training: ["Προπονητικές εγκαταστάσεις", "Training facilities"], attendance: ["Μέση προσέλευση", "Average attendance"],
  min_attendance: ["Ελάχιστη προσέλευση", "Minimum attendance"], max_attendance: ["Μέγιστη προσέλευση", "Maximum attendance"], last_position: ["Περσινή θέση", "Last season's position"],
  capacity: ["Χωρητικότητα", "Capacity"], seating: ["Καθίσματα", "Seating"], expansion: ["Δυνατότητα επέκτασης", "Expansion capacity"], roof: ["Σκεπή", "Roof"], heating: ["Θέρμανση γηπέδου", "Under-soil heating"],
  morale: ["Ηθικό", "Morale"], caps: ["Συμμετοχές εθνικής", "International caps"], international_goals: ["Γκολ εθνικής", "International goals"],
  fitness: ["Fitness", "Fitness"], injury: ["Τραυματισμός", "Injury"], suspensions_removed: ["Τιμωρία", "Suspension"], type: ["Είδος τραυματισμού", "Injury type"], condition: ["Match condition", "Match condition"], eu: ["Μέλος ΕΕ / ΕΟΧ", "EU / EEA member"], development: ["Επίπεδο ανάπτυξης", "State of development"],
  importance: ["Σημασία", "Game importance"], league_standard: ["Επίπεδο πρωταθλήματος", "League standard"], uefa: ["Συντελεστής UEFA", "UEFA coefficient"],
  rivals: ["Αντίπαλος", "Rival"], rival_clubs: ["Αντίπαλος", "Rival"], liked_staff: ["Αγαπημένο / αντιπαθές πρόσωπο", "Favourite / disliked person"],
  clubs: ["Αγαπημένος / αντιπαθής σύλλογος", "Favourite / disliked club"], staff: ["Αγαπημένο / αντιπαθές πρόσωπο", "Favourite / disliked person"], level: ["Φήμη", "Reputation"],
};
/** links that only the check of the save empties: their names in Unsaved Changes, by table where the field name means something else there */
const LINK_FIELD: Record<string, string> = { "club.nation": "nation", stadium_06e: "second_stadium", comp_060: "reserve_division", national_club: "national_team", player: "player_data", non_player: "staff_data", prefs: "preferences",
  stadium_48: "nearby_stadium", "comp_history.clubs": "winner", "non_player.staff": "preferred_player", nation2: "second_nation", "club_comp.nation": "nation", "staff_comp.nation": "nation", "city.nation": "nation",
  stadium: "stadium", division: "division", last_division: "last_division", continent: "continent", city: "city", common_name: "common_name", comp: "competition" };
const POS: Record<string, string> = {
  goalkeeper: "Goalkeeper", sweeper: "Sweeper", defender: "Defender", defensive_midfielder: "Defensive Midfielder", midfielder: "Midfielder",
  attacking_midfielder: "Attacking Midfielder", attacker: "Attacker", wing_back: "Wing Back", right_side: "Right Side", left_side: "Left Side", centre: "Centre", free_role: "Free Role",
};
const GROUPS: [string, Txt, string[]][] = [
  ["technical", ["Τεχνικά", "Technical"], ["corners", "crossing", "dribbling", "finishing", "free_kicks", "heading", "long_shots", "marking", "passing", "penalties", "tackling", "technique", "throw_ins"]],
  ["mental", ["Πνευματικά", "Mental"], ["aggression", "anticipation", "bravery", "consistency", "decisions", "dirtiness", "flair", "important_matches", "leadership", "movement", "positioning", "teamwork", "versatility", "vision", "work_rate"]],
  ["physical", ["Σωματικά", "Physical"], ["acceleration", "agility", "balance", "injury_proneness", "jumping", "natural_fitness", "pace", "stamina", "strength", "left_foot", "right_foot"]],
  ["goalkeeping", ["Τερματοφύλακα", "Goalkeeping"], ["handling", "one_on_ones", "reflexes"]],
];
const HIDDEN = new Set(["consistency", "dirtiness", "important_matches", "injury_proneness", "versatility", "adaptability", "ambition", "loyalty", "pressure", "professionalism", "sportsmanship", "temperament"]);
const CHARACTER = ["adaptability", "ambition", "determination", "loyalty", "pressure", "professionalism", "sportsmanship", "temperament"];
const attrTitle = (f: string) => f.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ").replace("One On Ones", "One on Ones");
const title = (f: string) => FIELD[f] ? T(FIELD[f]) : f.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ").replace("One On Ones", "One on Ones").replace("Work Rate", "Work Rate");
const capital = (x: string) => x[0].toUpperCase() + x.slice(1);
const tone = (v: number) => (v <= 5 ? "r1" : v <= 9 ? "r2" : v <= 13 ? "r3" : v <= 16 ? "r4" : "r5");

// ---------------------------------------------------------------- inputs
type Commit = (v: any) => Promise<void>;
let changedKeys = new Set<string>();   // "t|row|field|" of pending changes, to mark fields

function num(value: number, min: number, max: number, commit: Commit, cls = "num"): HTMLInputElement {
  const i = document.createElement("input");
  i.type = "number"; i.className = `in ${cls}`; i.min = String(min); i.max = String(max); i.value = String(value);
  const go = async () => {
    const v = Number(i.value);
    if (i.value === "" || !Number.isInteger(v) || v < min || v > max) { toast(L(`Δώσε ακέραιο από ${min} έως ${max}.`, `Enter a whole number from ${min} to ${max}.`), true); i.value = String(value); return; }
    if (v === value) return;
    await commit(v);
  };
  i.addEventListener("change", go);
  i.addEventListener("keydown", (e) => { if (e.key === "Enter") i.blur(); if (e.key === "Escape") { i.value = String(value); i.blur(); } });
  return i;
}
/** A date as three boxes, day / month / year (as the classic editors): the change is sent when all three make a real date */
function dateIn(v: { year: number; month: number; day: number } | null, commit: Commit): HTMLElement {
  const w = document.createElement("div"); w.className = "datein";
  const box = (val: number | undefined, max: number, cls: string, ph: string) => {
    const i = document.createElement("input"); i.type = "text"; i.inputMode = "numeric"; i.className = `in ${cls}`; i.placeholder = ph;
    i.maxLength = cls === "y" ? 4 : 2; i.value = val !== undefined ? String(val) : "";
    i.addEventListener("keydown", (e) => { if (e.key === "Enter") i.blur(); if (e.key === "Escape") { reset(); i.blur(); } });
    i.addEventListener("focus", () => i.select());
    return i;
  };
  const d = box(v?.day, 31, "d", L("ΗΗ", "DD")), m = box(v?.month, 12, "m", L("ΜΜ", "MM")), y = box(v?.year, 9999, "y", L("ΕΕΕΕ", "YYYY"));
  const reset = () => { d.value = v ? String(v.day) : ""; m.value = v ? String(v.month) : ""; y.value = v ? String(v.year) : ""; };
  const go = async () => {
    if (w.contains(document.activeElement)) return;   // still typing in one of the three boxes
    const dd = Number(d.value), mm = Number(m.value), yy = Number(y.value);
    if (v && dd === v.day && mm === v.month && yy === v.year) return;
    const real = Number.isInteger(dd) && Number.isInteger(mm) && Number.isInteger(yy) && yy >= 1900 && yy <= 2100 && mm >= 1 && mm <= 12 && dd >= 1
      && dd <= new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    if (!real) { toast(L("Μη έγκυρη ημερομηνία: μέρα / μήνας / έτος (1900-2100).", "Not a valid date: day / month / year (1900-2100)."), true); reset(); return; }
    await commit({ year: yy, month: mm, day: dd });
  };
  for (const i of [d, m, y]) i.addEventListener("blur", () => setTimeout(go, 0));
  w.append(d, html(`<span class="sep">/</span>`), m, html(`<span class="sep">/</span>`), y);
  return w;
}
function sel(options: [number, string][], value: number, commit: Commit): HTMLSelectElement {
  const s = document.createElement("select");
  s.className = "in";
  for (const [v, t] of options) { const o = document.createElement("option"); o.value = String(v); o.textContent = t; s.appendChild(o); }
  if (!options.some(([v]) => v === value)) { const o = document.createElement("option"); o.value = String(value); o.textContent = `(${value})`; s.appendChild(o); }
  s.value = String(value);
  s.addEventListener("change", () => commit(Number(s.value)));
  return s;
}
function txt(value: string, max: number, commit: Commit): HTMLInputElement {
  const i = document.createElement("input");
  i.className = "in wide"; i.value = value; i.maxLength = max;
  i.addEventListener("change", () => { if (i.value.trim() && i.value !== value) void commit(i.value.trim()); else i.value = value; });
  i.addEventListener("keydown", (e) => { if (e.key === "Enter") i.blur(); });
  return i;
}
function check(label: string, on: boolean, commit: (v: boolean) => Promise<void>): HTMLLabelElement {
  const l = document.createElement("label");
  l.className = "chk";
  const c = document.createElement("input"); c.type = "checkbox"; c.checked = on;
  c.addEventListener("change", () => commit(c.checked));
  l.append(c, document.createTextNode(label));
  return l;
}
function fld(label: string, control: Node | string, key?: string): HTMLDivElement {
  const d = document.createElement("div");
  d.className = "fld" + (key && changedKeys.has(key) ? " chg" : "");
  const l = document.createElement("label"); l.textContent = label;
  d.appendChild(l);
  if (typeof control === "string") { const s = document.createElement("span"); s.className = "ro"; s.innerHTML = control; d.appendChild(s); }
  else d.appendChild(control);
  return d;
}
function card(heading: string, ...kids: Node[]): HTMLDivElement {
  const c = document.createElement("div");
  c.className = "card";
  if (heading) { const h = document.createElement("h3"); h.textContent = heading; c.appendChild(h); }
  c.append(...kids);
  return c;
}
function grid(...kids: Node[]): HTMLDivElement { const g = document.createElement("div"); g.className = "form"; g.append(...kids); return g; }
function html(s: string): HTMLElement { const d = document.createElement("div"); d.innerHTML = s; return d.firstElementChild as HTMLElement ?? d; }
const BAD_HIGH = new Set(["injury_proneness", "dirtiness"]);
const STATUS: [number, Txt][] = [[1, ["Επαγγελματικός", "Professional"]], [2, ["Ημι-επαγγελματικός", "Semi-professional"]], [3, ["Ερασιτεχνικός", "Amateur"]]];
// ---------------------------------------------------------------- edits
const k = (t: string, row: number, f: string, i?: number) => `${t}|${row}|${f}|${i ?? ""}`;
async function edit(label: string, fn: string, ...args: unknown[]): Promise<void> {
  try {
    const n = await call(fn, label, ...args);
    if (!n) toast(L("Καμία αλλαγή.", "Nothing changed."));
  } catch (e: any) {
    toast(L("Η αλλαγή δεν έγινε: ", "Not changed: ") + e.message, true);
  }
  await refresh();
}
const set = (label: string, t: string, row: number, field: string, value: unknown) => edit(label, "apply", [{ t, row, field, value }]);

async function refresh(): Promise<void> {
  S.cache = {};
  if (S.state.open) {
    S.state = await call("state");
    changedKeys = new Set(S.state.changes ? (await call("changes")).flatMap((c: any) => [`${c.t}|${c.row}|${c.field}|`, `${c.t}|${c.row}|${c.field}|${c.index ?? ""}`]) : []);
    S.clipFrom = await call("clipboardFrom");
  }
  await renderAll();
}

// ---------------------------------------------------------------- navigation
/** Older views by kind: a person opens in the tabs, a club or nation in its window, the rest are pages */
function go(v: View): void {
  if (v.kind === "person") { selectPerson(v.row); return; }
  if (v.kind === "club" || v.kind === "nation") { openModal({ kind: v.kind, row: v.row }); return; }
  if (v.kind === "referee") { S.ref = v.row; S.tab = "referees"; S.page = null; S.modal = null; void renderAll(); return; }
  if (v.kind === "comp") { S.sub.comps = v.ck ?? "club"; S.comp[S.sub.comps] = v.row; S.tab = "comps"; S.page = null; S.modal = null; void renderAll(); return; }
  if (v.kind === "bulk") { openModal({ kind: "custom" }); return; }
  S.page = v.kind; S.modal = null;
  void renderAll();
}
function selectPerson(row: number): void { S.person = row; S.page = null; S.modal = null; if (S.tab === "referees" || S.tab === "comps") S.tab = "details"; void renderAll(); }
function openModal(m: Modal): void { S.modal = m; void renderAll(); }
function closeModal(): void { S.modal = null; void renderAll(); }
function goBack(): void { if (S.modal) closeModal(); else if (S.page && S.state.open) { S.page = null; void renderAll(); } }
async function renderAll(): Promise<void> { renderStatus(); await Promise.all([renderList(), renderMain(), renderModal()]); }

// ---------------------------------------------------------------- menu bar (native, built by the main process)
function onMenu(a: string): void {
  if (document.querySelector(".askwrap")) return;   // a question is open: the menu waits for its answer
  if (a.startsWith("openFile:")) { void openFile(a.slice(9)); return; }
  if (a.startsWith("theme:")) { void setTheme(a.slice(6) === "light" ? "light" : "dark"); return; }
  if (a.startsWith("lang:")) { void setLang(a.slice(5) === "en" ? "en" : "el"); return; }
  if (!S.state.open && !["open", "settings", "help", "about", "home"].includes(a)) return;
  if (a === "csv:players" || a === "csv:staff") { void exportCsv(a.slice(4) as "players" | "staff"); return; }
  const acts: Record<string, () => unknown> = {
    open: () => openFile(), save: () => { if (S.state.dirty) return doSave(false); }, saveAs: () => doSave(true), home: () => go({ kind: "home" }),
    close: closeFile, undo, redo, changes: () => go({ kind: "changes" }), revertAll, back: goBack,
    find: () => setListMode("people", true), "mode:people": () => setListMode("people", true), "mode:clubs": () => setListMode("clubs", true),
    "mode:nations": async () => { const n = await pick("nation", L("Έθνος", "Nation")); if (n !== null && n >= 0) openModal({ kind: "nation", row: n }); },
    "mode:short": () => setListMode("short", false), "mode:referees": () => showTab("referees"), "mode:comps": () => showTab("comps"),
    injuries: () => openModal({ kind: "injuries" }), suspensions: () => openModal({ kind: "suspensions" }),
    shortOpen: openShortlist, shortSave: saveShortlist, shortAdd: addToShortlist, shortClear: () => { S.short = []; S.shortFrom = ""; void renderList(); },
    bulk: () => openModal({ kind: "custom" }), validate: () => openModal({ kind: "validate" }),
    settings: () => go({ kind: "settings" }), help: () => go({ kind: "help" }), about: () => go({ kind: "about" }),
  };
  void acts[a]?.();
}
async function setTheme(t: "dark" | "light"): Promise<void> {
  document.documentElement.dataset.theme = t;
  S.settings = await call("setSettings", { theme: t });
  await renderAll();
}
async function setLang(l: "el" | "en"): Promise<void> {
  S.lang = l; document.documentElement.lang = l;
  S.settings = await call("setSettings", { lang: l });
  await renderAll();
}
function showTab(t: Tab): void { S.tab = t; S.page = null; S.modal = null; void renderAll(); }

// ---------------------------------------------------------------- the list on the left (people, or clubs and a club's squad)
function setListMode(m: "people" | "clubs" | "short", focus = false): void {
  S.listMode = m; S.squad = -1; S.q = "";
  void renderList().then(() => { if (focus) { const i = document.querySelector<HTMLInputElement>("#listpane input.search"); i?.focus(); } });
}
function showSquad(club: number): void { S.listMode = "clubs"; S.squad = club; void renderList(); }

let listToken = 0;
async function renderList(): Promise<void> {
  const pane = $("listpane");
  const token = ++listToken;
  const items = document.createElement("div"); items.className = "items";
  const keepScroll = pane.querySelector(".items")?.scrollTop ?? 0;
  const sameList = pane.dataset.list === listKey();
  const foot = document.createElement("div"); foot.className = "listfoot";
  const count = html(`<div class="count"></div>`);
  if (!S.state.open) {
    pane.innerHTML = "";
    items.innerHTML = `<p class="hint">${L("Άνοιξε ένα save από το μενού Αρχείο ή σύρε το εδώ.", "Open a save from the File menu or drop it here.")}</p>`;
    pane.append(items);
    return;
  }
  const rows: number[] = [], made: (() => HTMLElement)[] = [];   // every row of the list; longList makes the ones near the view
  const item = (name: string, extra: string, onclick: () => void, sel: boolean, cls = "") => {
    const d = document.createElement("div");
    d.className = "item" + (sel ? " sel" : "") + (cls ? " " + cls : "");
    d.innerHTML = `<span class="n">${esc(name)}</span><span class="x">${esc(extra)}</span>`;
    d.onclick = onclick;
    return d;
  };
  const add = (...a: Parameters<typeof item>) => { made.push(() => item(...a)); };
  const addPerson = (row: number, name: string) => {
    rows.push(row);
    made.push(() => {
      const d = item(name, "", () => selectPerson(row), S.person === row);
      withHit(row, (h) => { d.lastElementChild!.textContent = [h.pos ?? "", h.club].filter(Boolean).join(" · "); });
      return d;
    });
  };
  const grp = (t: string) => { made.push(() => html(`<div class="item grp">${esc(t)}</div>`)); };
  const norm = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  if (S.listMode === "people") {
    const found: { row: number; name: string }[] = await cached(`find:${S.q}`, () => call("findPeople", S.q));
    if (token !== listToken) return;
    for (const h of found) addPerson(h.row, h.name);
    count.textContent = L(`${found.length} πρόσωπα`, `${found.length} matching items`);
  } else if (S.listMode === "short") {
    const hits: any[] = S.short.length ? await call("hits", S.short) : [];
    if (token !== listToken) return;
    for (const h of hits) addPerson(h.row, h.name);
    if (!hits.length) items.appendChild(html(`<p class="hint">${L("Η shortlist είναι άδεια. Άνοιξε ένα .pls (Εργαλεία) ή πρόσθεσε το τρέχον πρόσωπο.", "The shortlist is empty. Open a .pls (Tools) or add the current person.")}</p>`));
    count.textContent = L(`${hits.length} στη shortlist`, `${hits.length} in the shortlist`) + (S.shortFrom ? ` · ${S.shortFrom}` : "");
  } else if (S.squad >= 0) {
    const people: any[] = await cached(`people:${S.squad}`, () => call("peopleOf", S.squad));
    const clubs: any[] = await cached("clubs:-1", () => call("clubsOf", -1));
    if (token !== listToken) return;
    add(L("◂ Όλοι οι σύλλογοι", "◂ All clubs"), "", () => { S.squad = -1; void renderList(); }, false, "backitem");
    const cname = clubs.find((c) => c.row === S.squad)?.name ?? "";
    add(cname, "Edit Club", () => openModal({ kind: "club", row: S.squad }), S.modal?.kind === "club" && (S.modal as any).row === S.squad, "head");
    const pl = people.filter((h) => Number(h.detail) >= 11), st = people.filter((h) => Number(h.detail) < 11);
    if (pl.length) grp(`${L("Παίκτες", "Players")} (${pl.length})`);
    for (const h of pl) { rows.push(h.row); add(h.name, `${h.pos ?? ""} · ${h.ca ?? ""}`, () => selectPerson(h.row), S.person === h.row); }
    if (st.length) grp(`${L("Προσωπικό", "Staff")} (${st.length})`);
    for (const h of st) { rows.push(h.row); add(h.name, T(JOBS[Number(h.detail)]), () => selectPerson(h.row), S.person === h.row); }
    count.textContent = L(`${people.length} πρόσωπα · Squad & Staff List`, `${people.length} matching items · Squad & Staff List`);
  } else {
    const clubs: any[] = await cached("clubs:-1", () => call("clubsOf", -1));
    if (token !== listToken) return;
    const list = clubs.filter((c) => !S.q || norm(c.name).includes(norm(S.q)));
    for (const c of list) add(c.name, c.national ? L("εθνική", "national") : c.division, () => showSquad(c.row), false);
    count.textContent = L(`${list.length} σύλλογοι`, `${list.length} matching items`);
  }
  S.listRows = rows;
  const body = document.createElement("div");
  if (made.length) items.prepend(body);
  // the search box, Players/Staff vs Clubs, Search
  const input = document.createElement("input"); input.className = "in search"; input.type = "search"; input.spellcheck = false; input.value = S.q;
  input.placeholder = S.listMode === "people" ? L("Όνομα παίκτη ή προσώπου…", "Player or staff name…") : L("Όνομα συλλόγου…", "Club name…");
  let tm: any = null;
  const runSearch = () => { clearTimeout(tm); S.q = input.value.trim(); if (S.listMode === "clubs") S.squad = -1; void renderList(); };
  input.addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(runSearch, 260); });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") runSearch(); });
  const radios = document.createElement("div"); radios.className = "radios";
  for (const [m, t] of [["people", L("Παίκτες / προσωπικό", "Players/Staff")], ["clubs", L("Σύλλογοι", "Clubs")], ["short", L("Shortlist", "Shortlist")]] as const) {
    const l = document.createElement("label"); l.className = "chk";
    const r = document.createElement("input"); r.type = "radio"; r.name = "listmode"; r.checked = S.listMode === m;
    r.onchange = () => setListMode(m, true);
    l.append(r, document.createTextNode(t));
    radios.appendChild(l);
  }
  const brow = document.createElement("div"); brow.className = "row nowrap";
  brow.append(btn(L("Αναζήτηση", "Search"), runSearch, "mini grow"), btn("Custom Command…", () => openModal({ kind: "custom" }), "mini grow"));
  foot.append(count, input, radios, brow);
  if (token !== listToken) return;
  const focused = document.activeElement as HTMLInputElement | null;
  const hadFocus = !!focused && pane.contains(focused) && focused.tagName === "INPUT" && focused.type === "search";
  const caret = hadFocus ? focused!.selectionStart : null;
  pane.innerHTML = "";
  pane.append(items, foot);
  pane.dataset.list = listKey();
  if (made.length) longList(body, { total: made.length, row: (i) => made[i](), scroller: items }).refresh();
  if (sameList) items.scrollTop = keepScroll;
  if (hadFocus) { input.focus(); if (caret !== null) input.setSelectionRange(caret, caret); }
}
function listKey(): string { return `${S.listMode}|${S.q}|${S.squad}|${S.listMode === "short" ? S.short.join(",") : ""}`; }

// ---------------------------------------------------------------- open / save
/** What points to rows of the file that was open: the shortlist, the scope of the Custom Command and the club of the Injuries window */
function forgetFile(): void { S.short = []; S.shortFrom = ""; customScope = null; injuryClub = -1; bansClub = -1; }
async function openFile(file?: string | null): Promise<void> {
  if (S.state.dirty && !(await confirmUi(L("Υπάρχουν αλλαγές που δεν αποθηκεύτηκαν.", "There are unsaved changes."), L("Άνοιγμα χωρίς αυτές", "Open without them"), L("Αν ανοίξεις άλλο save, χάνονται.", "If you open another save they are lost.")))) return;
  file = file ?? (await cm.pickOpen(L("Άνοιγμα save", "Open save")));
  if (!file) return;
  try {
    S.info = await busy(L("Άνοιγμα save…", "Opening save…"), () => call("open", file));
    S.nations = await call("nations");
    S.state = await call("state");
    S.settings = await call("settings");
    S.cache = {}; S.q = ""; S.squad = -1; S.person = -1; S.ref = -1; S.comp = { award: -1, club: -1, nation: -1 };
    S.page = null; S.modal = null; S.tab = "details"; S.listMode = "people";
    forgetFile();
    changedKeys = new Set();
    await refresh();
    document.querySelector<HTMLInputElement>("#listpane input.search")?.focus();
  } catch (e: any) {
    toast(L("Δεν άνοιξε: ", "Could not open: ") + e.message, true);
  }
}
async function closeFile(): Promise<void> {
  if (S.state.dirty && !(await confirmUi(L("Υπάρχουν αλλαγές που δεν αποθηκεύτηκαν.", "There are unsaved changes."), L("Κλείσιμο χωρίς αυτές", "Close without them")))) return;
  await call("close");
  S.state = { open: false }; S.info = null; S.cache = {}; S.person = -1; S.modal = null; S.page = "home"; forgetFile();
  await renderAll();
}
async function doSave(as: boolean): Promise<void> {
  let target: string | null = null;
  if (as) { target = await cm.pickSave(L("Αποθήκευση ως", "Save as"), S.state.file); if (!target) return; }
  try {
    const r = await busy(L("Αποθήκευση και έλεγχος…", "Saving and checking…"), () => call("save", target ?? undefined));
    S.info = await call("info");
    toast(L("Αποθηκεύτηκε. ", "Saved. ") + (r.backup ? L("Το προηγούμενο αρχείο κρατήθηκε στο: ", "The previous file was kept in: ") + r.backup : ""));
  } catch (e: any) {
    toast(L("Δεν αποθηκεύτηκε (το αρχείο δεν άλλαξε): ", "Not saved (the file was not changed): ") + e.message, true);
  }
  await refresh();
}
async function exportCsv(kind: "players" | "staff"): Promise<void> {
  let rows = S.listRows;
  if (!rows.length && S.person >= 0) rows = [S.person];
  if (!rows.length) { toast(L("Η λίστα αριστερά είναι άδεια: ψάξε πρόσωπα ή άνοιξε το ρόστερ ενός συλλόγου.", "The list on the left is empty: search for people or open a club's squad."), true); return; }
  const base = String(S.state.file).replace(/\.sav$/i, "") + (kind === "players" ? " players.csv" : " staff.csv");
  const f = await cm.pickSave(kind === "players" ? L("Export παικτών σε CSV", "Export players to CSV") : L("Export προσωπικού σε CSV", "Export staff to CSV"), base, true);
  if (!f) return;
  try { await call("exportCsv", f, rows, kind); toast(L("Γράφτηκε: ", "Written: ") + f); } catch (e: any) { toast(e.message, true); }
}

// ---------------------------------------------------------------- shortlist (.pls)
async function openShortlist(): Promise<void> {
  const f = await cm.pickPls(L("Άνοιγμα shortlist (.pls)", "Open a shortlist (.pls)"));
  if (!f) return;
  try {
    const r = await call("importPls", f);
    S.short = r.rows; S.shortFrom = f.replace(/^.*[\\/]/, "");
    S.listMode = "short"; S.squad = -1; S.q = "";
    await renderAll();
    toast(L(`${r.rows.length} παίκτες από τη λίστα` + (r.missing ? ` (${r.missing} δεν υπάρχουν σε αυτό το save)` : "") + ".", `${r.rows.length} players from the list` + (r.missing ? ` (${r.missing} are not in this save)` : "") + "."), r.rows.length === 0);
  } catch (e: any) { toast(e.message, true); }
}
async function saveShortlist(): Promise<void> {
  const rows = S.listMode === "short" ? S.short : S.listRows;
  if (!rows.length) { toast(L("Η λίστα αριστερά είναι άδεια: ψάξε παίκτες ή άνοιξε ρόστερ ή shortlist.", "The list on the left is empty: search for players, open a squad or a shortlist."), true); return; }
  const base = String(S.state.file).replace(/\.sav$/i, "") + " shortlist.pls";
  const f = await cm.pickSave(L("Αποθήκευση λίστας ως .pls", "Save the list as .pls"), base, "pls");
  if (!f) return;
  try {
    const r = await call("exportPls", f, rows, !!S.settings.plsInterested);
    toast(L(`Γράφτηκε: ${f} (${r.players} παίκτες)`, `Written: ${f} (${r.players} players)`));
  } catch (e: any) { toast(e.message, true); }
}
function addToShortlist(): void {
  if (S.person < 0) { toast(L("Διάλεξε πρώτα ένα πρόσωπο.", "Pick a person first."), true); return; }
  if (!S.short.includes(S.person)) S.short = [...S.short, S.person];
  S.shortFrom = S.shortFrom || L("δική σου", "yours");
  toast(L(`Στη shortlist: ${S.short.length}`, `In the shortlist: ${S.short.length}`));
  if (S.listMode === "short") void renderList();
}

// ---------------------------------------------------------------- the right side: a page, or the tabs
let lastMain = "";
async function renderMain(): Promise<void> {
  const main = $("main");
  try {
    let el: HTMLElement;
    const page = !S.state.open ? (S.page && S.page !== "changes" ? S.page : "home") : S.page;
    if (page) {
      el = document.createElement("div"); el.className = "page";
      if (S.state.open) el.appendChild(btn(L("← Πίσω στον editor", "← Back to the editor"), () => { S.page = null; void renderAll(); }, "small"));
      el.appendChild(page === "home" ? home() : page === "settings" ? settingsView() : page === "help" ? helpView() : page === "about" ? aboutView() : await changesView());
    } else el = await tabsView();
    const key = JSON.stringify([page, S.person, S.tab, S.sub, S.ref, S.comp]);
    const content = main.querySelector(".content");
    const keep = key === lastMain && content ? content.scrollTop : 0;
    lastMain = key;
    main.innerHTML = "";
    main.appendChild(el);
    const c2 = main.querySelector(".content");
    if (c2) c2.scrollTop = keep;
  } catch (e: any) {
    main.innerHTML = `<div class="msg bad">${esc(e.message)}</div>`;
  }
}

const TABS: [Tab, string][] = [["details", "Staff Details"], ["attr1", "Attributes 1"], ["attr2", "Attributes 2"], ["contract", "Contract"], ["referees", "Referees"], ["comps", "Competitions"]];
async function tabsView(): Promise<HTMLElement> {
  const d = document.createElement("div"); d.className = "tabsview";
  const tb = document.createElement("div"); tb.className = "tabs";
  for (const [t, label] of TABS) { const b = document.createElement("button"); b.textContent = label; if (t === S.tab) b.className = "on"; b.onclick = () => showTab(t); tb.appendChild(b); }
  d.appendChild(tb);
  const content = document.createElement("div"); content.className = "content";
  d.appendChild(content);
  if (S.tab === "referees") { content.appendChild(await refereesTab()); return d; }
  if (S.tab === "comps") { content.appendChild(await compsTab()); return d; }
  if (S.person < 0) {
    content.appendChild(startHere());
    return d;
  }
  const p = await call("person", S.person);
  const who = p.name;
  const head = document.createElement("div"); head.className = "phead";
  head.innerHTML = `<b>${esc(p.name)}</b><span>${esc(p.club?.name ?? L("Χωρίς σύλλογο", "No club"))}</span><span>${esc(T(JOBS[p.clubJob]))}</span>${p.player ? `<span>${esc(p.player.position)}</span><span>CA ${p.player.current_ability} / PA ${p.player.potential_ability}</span>` : ""}<span>${p.age} ${L("ετών", "years")}</span>`;
  d.insertBefore(head, tb);
  if (S.tab === "details") content.appendChild(detailsTab(p, who));
  else if (S.tab === "attr1") content.appendChild(attr1Tab(p, who));
  else if (S.tab === "attr2") content.appendChild(attr2Tab(p, who));
  else content.appendChild(contractTab(p, who));
  return d;
}

/** A framed group (as a Windows group box): legend and content */
function box(legend: string, ...kids: (Node | null | false)[]): HTMLElement {
  const f = document.createElement("fieldset"); f.className = "box";
  if (legend) { const l = document.createElement("legend"); l.textContent = legend; f.appendChild(l); }
  for (const k2 of kids) if (k2) f.appendChild(k2);
  return f;
}
function form(cols: 1 | 2 | 3, ...kids: Node[]): HTMLElement { const g = document.createElement("div"); g.className = `form c${cols}`; g.append(...kids); return g; }
function subTabs(key: string, tabs: [string, string][], onchange?: () => void): HTMLElement {
  const tb = document.createElement("div"); tb.className = "tabs sub";
  if (!tabs.some(([k2]) => k2 === S.sub[key])) S.sub[key] = tabs[0][0];
  for (const [k2, label] of tabs) { const b = document.createElement("button"); b.textContent = label; if (k2 === S.sub[key]) b.className = "on"; b.onclick = () => { S.sub[key] = k2; onchange?.(); void renderMain(); }; tb.appendChild(b); }
  return tb;
}
function two(...kids: HTMLElement[]): HTMLElement { const d = document.createElement("div"); d.className = "two"; d.append(...kids); return d; }
function wideTwo(...kids: HTMLElement[]): HTMLElement { const d = two(...kids); d.classList.add("attrs"); return d; }
function stack(...kids: (Node | null | false)[]): HTMLElement { const d = document.createElement("div"); d.className = "stack"; for (const k2 of kids) if (k2) d.appendChild(k2); return d; }

// ---------------------------------------------------------------- Staff Details
function detailsTab(p: any, who: string): HTMLElement {
  const row = p.row;
  const natOpts: [number, string][] = S.nations.map((n) => [n.row, n.name + (n.eu ? L(" (ΕΕ)", " (EU)") : "")]);
  const eu = [p.nation, p.nation2].some((n) => S.nations.find((x) => x.row === n)?.eu);
  const clubLink = p.club ? (() => { const a = html(`<a class="link">${esc(p.club.name)}</a>`); a.onclick = () => openModal({ kind: "club", row: p.club.row }); return a; })() : "—";
  const natTeam = p.nationalClub ? (() => { const a = html(`<a class="link">${esc(p.nationalClub.name)} (${esc(T(JOBS[p.nationalJob]))})</a>`); a.onclick = () => openModal({ kind: "club", row: p.nationalClub.row }); return a; })() : "—";
  const details = box("Staff Details", form(2,
    fld(L("Όνομα", "First name"), esc(p.first)), fld(L("Επώνυμο", "Second name"), esc(p.second)),
    fld(L("Κοινό όνομα", "Common name"), esc(p.common || "—")), fld(L("Ηλικία", "Age"), String(p.age)),
    fld(L("Ημ. γέννησης", "Date of birth"), dateIn(p.born, (v) => set(`${who}: ${title("born")}`, "staff", row, "born", v)), k("staff", row, "born")),
    fld(L("Αξία (£)", "Value (£)"), num(p.value, 0, 2_000_000_000, (v) => set(`${who}: ${title("value")}`, "staff", row, "value", v), "money"), k("staff", row, "value")),
    fld(L("Εθνικότητα", "Nationality"), sel(natOpts, p.nation, (v) => set(`${who}: ${title("nation")}`, "staff", row, "nation", v)), k("staff", row, "nation")),
    fld(L("2η εθνικότητα", "Second nationality"), sel([[-1, "—"], ...natOpts], p.nation2, (v) => set(`${who}: ${title("nation2")}`, "staff", row, "nation2", v)), k("staff", row, "nation2")),
    fld(L("Κοινοτικός (EU)", "EU national"), eu ? `<span class="chip ok">${L("Ναι", "Yes")}</span>` : `<span class="chip warn">${L("Όχι", "No")}</span>`),
    fld(L("Στον σύλλογο από", "Joined"), esc(p.joined?.text ?? "—")),
    ...(p.player ? [
      fld(L("Εγγεγραμμένος στην Ευρώπη", "Euro Registered?"), check("", p.euro.registered, async (on) => {
        if (on && p.euro.tied) { toast(L("Έχει σήμα «cup-tied» (bits 8/16 του +0x6d): δεν μπορεί να εγγραφεί.", "He carries a cup-tied mark (bits 8/16 of +0x6d): he cannot be registered."), true); return; }
        await set(`${who}: Euro Registered`, "staff", row, "b6d", on ? 2 : p.euro.mark === 2 || p.euro.mark === 1 || p.euro.mark === 4 ? 0 : p.euro.mark);
      }), k("staff", row, "b6d")),
      ...(p.missedTraining ? [fld(L("Έχασε προπόνηση", "Missed training"), `<span class="chip warn">${L("Ναι (το καθαρίζει η εντολή «train willing»)", "Yes (cleared by the \"train willing\" command)")}</span>`)] : []),
    ] : []),
    fld(L("Συμμετοχές εθνικής", "International caps"), num(p.caps, 0, 255, (v) => set(`${who}: caps`, "staff", row, "caps", v)), k("staff", row, "caps")),
    fld(L("Γκολ εθνικής", "International goals"), num(p.international_goals, 0, 255, (v) => set(`${who}: ${L("γκολ εθνικής", "international goals")}`, "staff", row, "international_goals", v)), k("staff", row, "international_goals")),
    fld(L("Σύλλογος", "Club"), clubLink), fld(L("Ρόλος", "Job"), esc(T(JOBS[p.clubJob]))),
    fld(L("Εθνική ομάδα", "National team"), natTeam),
  ), html(`<p class="hint">${L("Κοινοτικός: εθνικότητα ή 2η εθνικότητα χώρας της ΕΕ (σημειώνονται «ΕΕ»). Ποια χώρα είναι στην ΕΕ αλλάζει στο Edit Nation.",
    "EU national: nationality or second nationality of an EU nation (marked \"EU\"). Which nations are in the EU is set in Edit Nation.")}</p>`));

  const cmds = document.createElement("div"); cmds.className = "cmds";
  cmds.append(btn("Custom Command…", () => openModal({ kind: "custom" })));
  if (p.club) cmds.append(btn(`Edit Club`, () => openModal({ kind: "club", row: p.club.row })), btn(L("Ρόστερ στη λίστα", "Squad & Staff List"), () => showSquad(p.club.row)));
  if (p.nation >= 0) cmds.append(btn(`Edit Nation: ${S.nations.find((n) => n.row === p.nation)?.name ?? ""}`, () => openModal({ kind: "nation", row: p.nation })));
  if (p.nation2 >= 0) cmds.append(btn(`Edit Nation: ${S.nations.find((n) => n.row === p.nation2)?.name ?? ""}`, () => openModal({ kind: "nation", row: p.nation2 })));
  let withCa = false;
  if (p.player) {
    cmds.append(btn(L("Αντιγραφή attributes στο clipboard", "Copy Player Attributes to Clipboard"), async () => { const f = await call("copyAttrs", row); S.clipFrom = f; toast(L(`Αντιγράφηκαν τα attributes του ${f}.`, `Copied the attributes of ${f}.`)); await renderMain(); }));
    const paste = btn(S.clipFrom ? L(`Επικόλληση attributes από ${S.clipFrom}`, `Paste Player Attributes from ${S.clipFrom}`) : L("Επικόλληση attributes από clipboard", "Paste Player Attributes from Clipboard"),
      () => edit(`${who}: ${L("επικόλληση attributes από", "attributes pasted from")} ${S.clipFrom}${withCa ? " + CA/PA" : ""}`, "pasteAttrs", row, withCa));
    paste.disabled = !S.clipFrom;
    cmds.append(paste, check(L("μαζί με CA / PA", "with CA / PA"), false, async (on) => { withCa = on; }));
  }
  cmds.append(btn(L("Export παικτών της λίστας σε CSV", "Export Player Details/Attributes to CSV"), () => exportCsv("players")),
    btn(L("Export προσωπικού της λίστας σε CSV", "Export Staff Details/Attributes to CSV"), () => exportCsv("staff")),
    btn(L("Έλεγχος save…", "Check Save…"), () => openModal({ kind: "validate" })));
  const right = stack(box(L("Εντολές", "Commands"), cmds));
  if (p.player) {
    const pl = p.player, r = pl.row;
    right.appendChild(box(L("Θέσεις (0-20, 15+ φυσική θέση)", "Positions (0-20, 15+ natural)"), form(2, ...Object.keys(POS).map((f) =>
      fld(POS[f], num(pl.positions[f], 0, 20, (v) => set(`${who}: ${POS[f]}`, "player", r, f, v)), k("player", r, f))))));
  }
  return two(details, right);
}

// ---------------------------------------------------------------- Attributes 1: player / non-player / playing condition
const ALPHA = GROUPS.flatMap(([, , f]) => f).sort((a, b) => attrTitle(a).localeCompare(attrTitle(b)));
function attr1Tab(p: any, who: string): HTMLElement {
  const d = document.createElement("div");
  const subs: [string, string][] = [];
  if (p.player) subs.push(["player", "Player"]);
  if (p.nonPlayer) subs.push(["nonplayer", "Non-Player"]);
  subs.push(["condition", "Playing Condition"]);
  d.appendChild(subTabs("attr1", subs));
  const sub = S.sub.attr1;
  if (sub === "player" && p.player) {
    const pl = p.player, r = pl.row;
    const grid3 = document.createElement("div"); grid3.className = "attrgrid";
    const per = Math.ceil(ALPHA.length / 3);
    for (let c = 0; c < 3; c++) {
      const col = document.createElement("div");
      col.appendChild(html(`<div class="attr ahead"><span></span><span>1-20</span><span>raw</span></div>`));
      for (const f of ALPHA.slice(c * per, (c + 1) * per)) {
        const a = pl.attrs[f];
        const line = document.createElement("div");
        line.className = "attr" + (HIDDEN.has(f) ? " hid" : "") + (changedKeys.has(k("player", r, f)) ? " chg" : "");
        const lab = document.createElement("span"); lab.className = "lab"; lab.textContent = attrTitle(f) + (a.scaled ? " *" : "");
        if (HIDDEN.has(f)) lab.title = L("Κρυφό στο παιχνίδι", "Hidden in the game");
        const rating = num(a.rating, a.range[0], a.range[1], (v) => edit(`${who}: ${attrTitle(f)}`, "rating", r, f, v));
        rating.classList.add(tone(BAD_HIGH.has(f) ? 21 - a.rating : a.rating));
        rating.title = L(`Εφικτό με αυτό το CA: ${a.range[0]}-${a.range[1]}`, `Possible with this CA: ${a.range[0]}-${a.range[1]}`);
        const raw = a.relative ? num(a.raw, -128, 127, (v) => set(`${who}: ${attrTitle(f)} (raw)`, "player", r, f, v), "num raw") : html(`<span class="raw small">=</span>`);
        line.append(lab, rating, raw);
        col.appendChild(line);
      }
      grid3.appendChild(col);
    }
    const left = box(L("Attributes παίκτη", "Player Attributes"), grid3, html(`<p class="hint">${L(
      "1-20: ό,τι δείχνει το παιχνίδι. raw: η τιμή στο save, σε σχέση με το CA (όπου υπάρχει). Σκιασμένα: κρυφά στο παιχνίδι. *: για αυτόν τον παίκτη μετράει το 1/10 του CA. Injury Proneness και Dirtiness: το 1 είναι το καλό.",
      "1-20: what the game shows. raw: the value in the save, relative to CA (where it is). Shaded: hidden in the game. *: for this player a tenth of CA counts. Injury Proneness and Dirtiness: 1 is the good value.")}</p>`));
    d.appendChild(wideTwo(left, abilitiesBox(p, who, "player", pl)));
  } else if (sub === "nonplayer" && p.nonPlayer) {
    const np = p.nonPlayer, r = np.row;
    const keys = Object.keys(NP_TITLES).sort((a, b) => T(NP_TITLES[a]).localeCompare(T(NP_TITLES[b])));
    const grid3 = document.createElement("div"); grid3.className = "attrgrid np";
    const per = Math.ceil(keys.length / 3);
    for (let c = 0; c < 3; c++) {
      const col = document.createElement("div");
      col.appendChild(html(`<div class="attr ahead"><span></span><span>1-20</span><span>raw</span></div>`));
      for (const f of keys.slice(c * per, (c + 1) * per)) {
        const a = np.attrs[f];
        const line = document.createElement("div");
        line.className = "attr" + (changedKeys.has(k("non_player", r, f)) ? " chg" : "");
        const lab = document.createElement("span"); lab.className = "lab"; lab.textContent = T(NP_TITLES[f]);
        const v = a.relative
          ? num(a.rating, a.range[0], a.range[1], (x) => edit(`${who}: ${T(NP_TITLES[f])}`, "npRating", r, f, x))
          : num(a.raw, 0, 20, (x) => set(`${who}: ${T(NP_TITLES[f])}`, "non_player", r, f, x));
        v.classList.add(tone(a.rating));
        if (a.relative) v.title = L(`Εφικτό με αυτό το CA: ${a.range[0]}-${a.range[1]}`, `Possible with this CA: ${a.range[0]}-${a.range[1]}`);
        const raw = a.relative ? num(a.raw, -128, 127, (x) => set(`${who}: ${T(NP_TITLES[f])} (raw)`, "non_player", r, f, x), "num raw") : html(`<span class="raw small">=</span>`);
        line.append(lab, v, raw);
        col.appendChild(line);
      }
      grid3.appendChild(col);
    }
    d.appendChild(wideTwo(box(L("Attributes προσωπικού", "Non-Player Attributes"), grid3,
      html(`<p class="hint">${L("Για προπονητές, σκάουτερ, φυσιοθεραπευτές, προέδρους. Στο save, 8 από αυτά (Coaching, Coaching GKs, Judging Ability, Judging Potential, Man Management, Motivating, Physiotherapy, Tactics) αποθηκεύονται σε σχέση με το CA, όπως των παικτών: 1-20 είναι ό,τι δείχνει το παιχνίδι, raw η τιμή στο save. Τα υπόλοιπα 0-20. Directness, Free Roles, Marking, Offside, Pressing, Attacking: η τακτική που προτιμά.",
        "For managers, coaches, scouts, physios, chairmen. In a save, 8 of them (Coaching, Coaching GKs, Judging Ability, Judging Potential, Man Management, Motivating, Physiotherapy, Tactics) are stored relative to CA, like the players' ones: 1-20 is what the game shows, raw the value in the save. The rest are 0-20. Directness, Free Roles, Marking, Offside, Pressing, Attacking: the tactics he prefers.")}</p>`)),
      abilitiesBox(p, who, "non_player", np)));
  } else {
    if (!p.fitness) { d.appendChild(html(`<div class="msg warn">${L("Το save δεν έχει injury.dat για αυτό το πρόσωπο.", "The save has no injury.dat record for this person.")}</div>`)); return d; }
    const fr = p.fitness.row;
    const pct = (f: "fitness" | "condition") => num(Math.round(p.fitness[f] / 100), 0, 100, (v) => set(`${who}: ${f}`, "fitness", fr, f, v * 100));
    const bar = document.createElement("div"); bar.className = "presets";
    bar.appendChild(btn(L("Πλήρης φυσική κατάσταση", "Full fitness"), () => edit(`${who}: ${L("πλήρης φυσική κατάσταση", "full fitness")}`, "apply", [
      { t: "fitness", row: fr, field: "fitness", value: 10000 }, { t: "fitness", row: fr, field: "condition", value: 10000 }]), "mini"));
    const inj = p.fitness.injury;
    if (inj) bar.appendChild(btn(L("Θεραπεία τραυματισμού", "Heal injury"), () => edit(`${who}: ${L("θεραπεία", "healed")} (${inj.name})`, "heal", [p.row]), "mini"));
    const bans: Ban[] = p.suspensions;
    if (bans.length) bar.appendChild(btn(L("Διαγραφή τιμωρίας", "Remove suspension"), () => edit(`${who}: ${L("διαγραφή τιμωρίας", "suspension removed")}`, "unban", [p.row]), "mini"));
    const mc = p.contracts.find((c: any) => (c.type_and_flags & 63) !== 6);
    const inRow = mc ? [
      fld(L("Συνεχόμενοι αγώνες που έπαιξε", "Matches played in a row"), num(mc.played_in_a_row, 0, 255, (v) => set(`${who}: ${L("έπαιξε στη σειρά", "played in a row")}`, "contract", mc.row, "unknown_3f", v)), k("contract", mc.row, "unknown_3f")),
      fld(L("Συνεχόμενοι αγώνες που έχασε", "Matches missed in a row"), num(mc.missed_in_a_row, 0, 255, (v) => set(`${who}: ${L("έχασε στη σειρά", "missed in a row")}`, "contract", mc.row, "unknown_3e", v)), k("contract", mc.row, "unknown_3e")),
    ] : [];
    const days = (n: number) => (n > 0 ? L(`${n} μέρες`, `${n} days`) : L("τελείωσε", "over"));
    d.appendChild(box("Playing Condition", form(1,
      fld(L("Fitness (%)", "Fitness (%)"), pct("fitness"), k("fitness", fr, "fitness")),
      fld(L("Match condition (%)", "Match condition (%)"), pct("condition"), k("fitness", fr, "condition")),
      fld(L("Τραυματίας", "Injured"), inj ? `<span class="chip bad">${esc(inj.name)}</span>` : L("Όχι", "No")),
      ...(inj ? [
        fld(L("Μέχρι να ξαναπροπονηθεί", "Until light training"), days(inj.leftLight)),
        fld(L("Μέχρι πλήρη φυσική κατάσταση", "Until full fitness"), days(inj.leftFull)),
        fld(L("Από", "Since"), `${String(inj.started?.day ?? "").padStart(2, "0")}/${String(inj.started?.month ?? "").padStart(2, "0")}/${inj.started?.year ?? ""}`),
      ] : []),
      fld(L("Τιμωρημένος", "Suspended"), bans.length ? bans.map((b) => `<span class="chip bad">${esc(banText(b))}</span>`).join(" ") : L("Όχι", "No"), k("discipline", p.id, "suspensions_removed")),
      ...inRow,
    ), bar, html(`<p class="hint">${L("Η κατάσταση που δείχνει το παιχνίδι = fitness × match condition. Η θεραπεία τελειώνει τον τραυματισμό (δεν αλλάζει το fitness). Οι «συνεχόμενοι αγώνες» είναι τα bytes +0x3f / +0x3e του συμβολαίου, όπως τα διαβάζει ο κώδικας του παιχνιδιού μετά από κάθε αγώνα: δεν υπάρχει οθόνη του παιχνιδιού που να τα δείχνει.", "The condition the game shows = fitness × match condition. Heal ends the injury (it does not change fitness). The \"in a row\" counters are bytes +0x3f / +0x3e of the contract, as the game's code updates them after each match; no screen of the game shows them.")}</p>`)));
  }
  return d;
}

/** "Reputations & Abilities": CA, PA, the 3 reputations, morale, and Max All / Min All / Random CA / Random PA */
function abilitiesBox(p: any, who: string, t: "player" | "non_player", ab: any): HTMLElement {
  const r = ab.row;
  const ca = t === "player" ? num(ab.current_ability, 1, 200, (v) => edit(`${who}: CA`, "ability", r, v)) : num(ab.current_ability, 1, 200, (v) => edit(`${who}: CA`, "npAbility", r, v));
  const group = t === "player" ? "all" : "staff";
  const run = (mode: string, label: string) => edit(`${who}: ${label}`, "preset", p.row, mode, group);
  const pr = document.createElement("div"); pr.className = "presets col";
  pr.append(btn("Max All", () => run("max", "Max All"), "mini"), btn("Min All", () => run("min", "Min All"), "mini"),
    btn("Random CA", () => run("random", "Random CA"), "mini"), btn("Random PA", () => run("random_pa", "Random PA"), "mini"));
  return stack(box("Reputations & Abilities", form(1,
    fld("Current Ability", ca, k(t, r, "current_ability")),
    fld("Potential Ability", num(ab.potential_ability, 1, 200, (v) => set(`${who}: PA`, t, r, "potential_ability", v)), k(t, r, "potential_ability")),
    ...["current_reputation", "home_reputation", "world_reputation"].map((f) => fld(f === "current_reputation" ? "Current Reputation" : f === "home_reputation" ? "Home Reputation" : "World Reputation",
      num(ab[f], 0, 10000, (v) => set(`${who}: ${title(f)}`, t, r, f, v)), k(t, r, f))),
    ...(t === "player" ? [fld(L("Ηθικό (Morale 1-20)", "Morale (1-20)"), num(p.player.morale, 1, 20, (v) => set(`${who}: morale`, "player", r, "morale", v)), k("player", r, "morale"))] : []),
  ), pr, html(`<p class="hint">${t === "player" ? (S.settings.keepRatings
    ? L("Αλλαγή CA: τα 1-20 μένουν ίδια (Ρυθμίσεις).", "CA change: the 1-20 stay the same (Settings).")
    : L("Αλλαγή CA: 18 attributes αλλάζουν μαζί, όπως στο παιχνίδι (Ρυθμίσεις).", "CA change: 18 attributes move with it, as in the game (Settings).")) + " " : ""}${L(
    "Max All: τα καλύτερα. Min All: τα χειρότερα. Random CA / PA: τυχαία, ανάλογα με το CA ή το PA. Φήμη 0-10000.", "Max All: the best. Min All: the worst. Random CA / PA: random values that fit CA or PA. Reputation 0-10000.")}</p>`)));
}

// ---------------------------------------------------------------- Attributes 2: preferences and mental attributes
function attr2Tab(p: any, who: string): HTMLElement {
  const row = p.row;
  const pr = p.prefs;
  let prefsBox: HTMLElement;
  if (!pr) prefsBox = box("Preferences", html(`<p class="sub">${L("Αυτό το πρόσωπο δεν έχει εγγραφή στο Preferences.dat (το παιχνίδι δεν του έδωσε).", "This person has no Preferences.dat record (the game gave him none).")}</p>`));
  else {
    const list = (field: "clubs" | "staff", from: number, legend: string, kind: "club" | "person") => {
      const d = document.createElement("div"); d.className = "plist";
      d.appendChild(html(`<div class="ltitle">${esc(legend)}</div>`));
      for (let i = from; i < from + 3; i++) {
        const cur = pr[field][i];
        const line = document.createElement("div"); line.className = "fld" + (changedKeys.has(k("prefs", pr.row, field, i)) ? " chg" : "");
        line.appendChild(html(`<label>${i - from + 1}.</label>`));
        line.appendChild(slot(kind, cur, legend, (v) => edit(`${who}: ${legend} ${i - from + 1}`, "apply", [{ t: "prefs", row: pr.row, field, index: i, value: v }])));
        d.appendChild(line);
      }
      return d;
    };
    const grid4 = document.createElement("div"); grid4.className = "slots";
    grid4.append(list("clubs", 0, L("Αγαπημένοι σύλλογοι", "Favourite Clubs"), "club"), list("clubs", 3, L("Αντιπαθείς σύλλογοι", "Disliked Clubs"), "club"),
      list("staff", 0, L("Αγαπημένα πρόσωπα", "Favourite Staff"), "person"), list("staff", 3, L("Αντιπαθή πρόσωπα", "Disliked Staff"), "person"));
    const one = (cmd: string, label: string) => edit(`${who}: ${label}`, "bulk", { kind: "person", row }, [cmd]);
    const bar = document.createElement("div"); bar.className = "presets";
    const clear = [...[0, 1, 2, 3, 4, 5].map((i) => ({ t: "prefs", row: pr.row, field: "clubs", index: i, value: -1 })), ...[0, 1, 2, 3, 4, 5].map((i) => ({ t: "prefs", row: pr.row, field: "staff", index: i, value: -1 }))];
    bar.append(btn(L("Καθάρισμα όλων", "Clear All"), () => edit(`${who}: ${L("καθάρισμα αγαπημένων / αντιπαθών", "likes / dislikes cleared")}`, "apply", clear), "mini"));
    if (p.club) bar.append(btn(L("Αγαπά τον σύλλογο", "Likes Club"), () => one("like_club", L("αγαπά τον σύλλογο", "likes club")), "mini"),
      btn(L("Αντιπαθεί τον σύλλογο", "Dislikes Club"), () => one("dislike_club", L("αντιπαθεί τον σύλλογο", "dislikes club")), "mini"));
    if (p.clubManager && p.clubManager.row !== row) bar.append(btn(L("Αγαπά τον manager", "Likes Manager"), () => one("like_manager", L("αγαπά τον manager", "likes manager")), "mini"),
      btn(L("Αντιπαθεί τον manager", "Dislikes Manager"), () => one("dislike_manager", L("αντιπαθεί τον manager", "dislikes manager")), "mini"));
    prefsBox = box("Preferences", bar, grid4, html(`<p class="hint">${L("Τα κοιτάει το παιχνίδι όταν αποφασίζει για μεταγραφή ή συμβόλαιο και στα σχόλιά του. «Αλλαγή…» ανοίγει αναζήτηση, ✕ αδειάζει τη θέση.",
      "The game looks at these when he decides on a transfer or a contract, and in what he says. \"Change…\" opens a search, ✕ empties the slot.")}</p>`));
  }
  const mental = box(L("Mental attributes (χαρακτήρας)", "Mental Attributes"), presetBar(row, who, "character", ""), form(1, ...CHARACTER.map((f) => {
    const l = title(f) + (HIDDEN.has(f) ? L(" (κρυφό)", " (hidden)") : "");
    const i = num(p.character[f], 1, 20, (v) => set(`${who}: ${title(f)}`, "staff", row, f, v));
    i.classList.add(tone(p.character[f]));
    return fld(l, i, k("staff", row, f));
  })));
  return two(prefsBox, mental);
}

// ---------------------------------------------------------------- Contract: details, unhappiness, loan
function contractTab(p: any, who: string): HTMLElement {
  const d = document.createElement("div");
  d.appendChild(subTabs("contract", [["details", "Contract Details"], ["unhappy", "Unhappiness"], ["loan", "Loan Contract"]]));
  const main = p.contracts.find((c: any) => (c.type_and_flags & 63) !== 6);
  const loan = p.contracts.find((c: any) => (c.type_and_flags & 63) === 6);
  const sub = S.sub.contract;
  if (sub === "unhappy") {
    if (!main) { d.appendChild(html(`<div class="msg warn">${L("Δεν έχει συμβόλαιο σε σύλλογο.", "No club contract.")}</div>`)); return d; }
    const r = main.row;
    const bits = Number(main.grievance_flags) >>> 0;
    const n = bits.toString(2).split("").filter((b) => b === "1").length;
    const bar = document.createElement("div"); bar.className = "presets";
    bar.append(btn(L("Κανένα παράπονο", "Clear All Grievances"), () => edit(`${who}: ${L("κανένα παράπονο", "grievances cleared")}`, "bulk", { kind: "person", row: p.row }, ["happy"]), "mini"));
    d.appendChild(box("Unhappiness", form(1,
      fld(L("Ικανοποίηση (−100 έως 100)", "Happiness (−100 to 100)"), num(main.happiness, -100, 100, (v) => set(`${who}: ${L("ικανοποίηση", "happiness")}`, "contract", r, "happiness", v)), k("contract", r, "happiness")),
      fld(L("Παράπονα (grievances)", "Grievances"), n ? `<span class="chip bad">${n}</span> <span class="small">0x${bits.toString(16)}</span>` : `<span class="chip ok">0</span>`),
      fld(L("Ζήτησε μεταγραφή", "Transfer request"), (main.transfer_status & 8) ? `<span class="chip bad">${L("Ναι", "Yes")}</span>` : L("Όχι", "No")),
    ), bar, html(`<p class="hint">${L("Αρνητικό = δυσαρεστημένος. Με παράπονα και χαμηλή ικανοποίηση ο παίκτης ζητά μεταγραφή. «Κανένα παράπονο»: ικανοποίηση τουλάχιστον 0 και σβήνουν τα παράπονα (όπως όταν το παιχνίδι μηδενίζει το συμβόλαιο). Το «ζήτησε μεταγραφή» βγαίνει στο Contract Details.",
      "Negative = unhappy. With grievances and low happiness a player asks for a transfer. \"Clear All Grievances\": happiness at least 0 and no grievances (as when the game resets the contract). \"Transfer request\" is cleared in Contract Details.")}</p>`)));
    return d;
  }
  const c = sub === "loan" ? loan : main;
  if (!c) { d.appendChild(html(`<div class="msg warn">${sub === "loan" ? L("Δεν είναι δανεικός.", "Not on loan.") : L("Δεν έχει συμβόλαιο σε σύλλογο.", "No club contract.")}</div>`)); return d; }
  const r = c.row;
  const lab = (f: string) => `${who}: ${title(f)}`;
  const sc = (f: string, v: number) => set(lab(f), "contract", r, f, v);
  const isLoan = (c.type_and_flags & 63) === 6;
  const money2 = (f: string, max = 2_000_000_000) => num(c[f], 0, max, (v) => sc(f, v), "money");
  const bonus = (f: string, name: string) => {
    const line = document.createElement("div"); line.className = "fld" + (changedKeys.has(k("contract", r, f)) ? " chg" : "");
    line.appendChild(html(`<label>${esc(name)}</label>`));
    const w = document.createElement("div"); w.className = "inline";
    const on = c[f] >= 0;
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = on; cb.onchange = () => sc(f, cb.checked ? 0 : -1);
    w.append(cb);
    if (on) w.append(num(c[f], 0, 2_000_000, (v) => sc(f, v), "money"));
    line.appendChild(w);
    return line;
  };
  const dates = form(1,
    fld(L("Έναρξη", "Start Date"), dateIn(c.start_date, (v) => set(lab("start_date"), "contract", r, "start_date", v)), k("contract", r, "start_date")),
    fld(L("Λήξη", "Expires"), dateIn(c.end_date, (v) => set(lab("end_date"), "contract", r, "end_date", v)), k("contract", r, "end_date")),
    fld(L("Φεύγει ελεύθερος (Bosman)", "Leaving On Bosman"), check("", c.leaving_on_free === 1, (on) => sc("leaving_on_free", on ? 1 : 0)), k("contract", r, "leaving_on_free")),
    fld(L("Τύπος", "Type"), sel(Object.entries(CONTRACT_TYPES).map(([v, t]) => [Number(v), T(t)]), c.type_and_flags & 63, (v) => sc("type_and_flags", (c.type_and_flags & ~63) | v)), k("contract", r, "type_and_flags")),
  );
  const flags = document.createElement("div"); flags.className = "inline";
  flags.append(check(L("Μερικής απασχόλησης", "Part time"), (c.type_and_flags & 128) !== 0, (on) => sc("type_and_flags", (c.type_and_flags & ~128) | (on ? 128 : 0))),
    check(L("Εφεδρικοί", "Reserves"), (c.type_and_flags & 64) !== 0, (on) => sc("type_and_flags", (c.type_and_flags & ~64) | (on ? 64 : 0))));
  dates.appendChild(fld("", flags));
  const acts = document.createElement("div"); acts.className = "presets col";
  if (!isLoan) {
    acts.append(btn(L("Λύση συμβολαίου (Terminate)", "Terminate Contract"), async () => {
      const t = S.info?.gameDate;
      if (!(await confirmUi(L(`Λύση συμβολαίου του ${who};`, `Terminate the contract of ${who}?`), L("Λύση συμβολαίου", "Terminate"),
        L(`Το συμβόλαιο λήγει την επόμενη μέρα από την ημερομηνία του save (${t?.text ?? ""}) και φεύγει ελεύθερος (Bosman).`, `The contract ends the day after the save's date (${t?.text ?? ""}) and he leaves on a free (Bosman).`)))) return;
      await edit(`${who}: ${L("λύση συμβολαίου", "contract terminated")}`, "bulk", { kind: "person", row: p.row }, ["terminate"]);
    }, "mini danger"));
    acts.append(btn(L("Παράταση 1 χρόνο", "Extend Contract By 1 Year"), () => edit(`${who}: ${L("παράταση 1 χρόνο", "contract +1 year")}`, "bulk", { kind: "person", row: p.row }, ["contract_1"]), "mini"));
    let years = 3, wage = c.wage;
    const ys = sel([1, 2, 3, 4, 5].map((y): [number, string] => [y, `${y} ${L(y === 1 ? "χρόνο" : "χρόνια", y === 1 ? "year" : "years")}`]), years, async (v) => { years = v; });
    ys.classList.add("short");
    const ws = num(c.wage, 0, 2_000_000, async (v) => { wage = v; }, "money");
    const today = S.info?.gameDate;
    const resign = btn(L("Ανανέωση (re-sign)", "Re-sign"), async () => {
      const y = (today?.year ?? c.end_date?.year ?? 2001) + years;
      await edit(`${who}: ${L("ανανέωση συμβολαίου ως", "re-signed until")} 30/06/${y}`, "resign", r, { year: y, month: 6, day: 30 }, wage);
    }, "mini primary");
    acts.append(html(`<div class="small">${L("Ανανέωση από σήμερα:", "Re-sign from today:")}</div>`), ys, html(`<div class="small">${L("μισθός / εβδομάδα", "wage / week")}</div>`), ws, resign);
  }
  const top = box(isLoan ? `${L("Δανεισμός", "Loan")}: ${c.club?.name ?? "—"}` : `Contract Details: ${c.club?.name ?? "—"}`,
    two(form(1,
      fld(L("Μισθός / εβδομάδα (£)", "Weekly Wage (£)"), money2("wage", 2_000_000), k("contract", r, "wage")),
      bonus("goal_bonus", "Goal Bonus"), bonus("assist_bonus", "Assist Bonus"), bonus("clean_sheet_bonus", "Clean Sheet Bonus"),
      fld(L("Ποσό ρήτρας (£)", "Release Fee (£)"), money2("release_clause_fee"), k("contract", r, "release_clause_fee")),
      fld(L("Bonus υπογραφής (£)", "Signing-on Fee (£)"), money2("signing_on_fee"), k("contract", r, "signing_on_fee")),
    ), stack(dates, acts)));
  if (main?.leaving_on_free && !isLoan) top.prepend(html(`<div class="msg warn">${L("Φεύγει ελεύθερος στη λήξη (κανόνας Bosman). «Ανανέωση» το σβήνει.", "He leaves on a free at the end (Bosman rule). \"Re-sign\" clears it.")}</div>`));
  const agreed = (p.offers ?? []).filter((o: any) => o.agreed);
  if (agreed.length && !isLoan) top.appendChild(html(`<div class="msg bad">${L("Έχει ήδη συμφωνήσει με: ", "He has already agreed terms with: ")}${esc(agreed.map((o: any) => o.club).join(", "))}. ${L("Αυτή η συμφωνία δεν αλλάζει από εδώ.", "That agreement cannot be changed here.")}</div>`));
  d.appendChild(top);
  // clauses: in the contract, and "Active?" (triggered)
  const cl = document.createElement("div"); cl.className = "clauses";
  const ORDER: [string, string][] = [["clause_non_promotion", "Non-Promotion Release Clause"], ["clause_minimum_fee", "Minimum Fee Release Clause"], ["clause_non_playing", "Non-Playing Release Clause"],
    ["clause_relegation", "Relegation Release Clause"], ["clause_manager_job", "Manager Job Release Clause"]];
  for (const [f, en] of ORDER) {
    const v = c[f];
    const line = document.createElement("div"); line.className = "cl" + (changedKeys.has(k("contract", r, f)) ? " chg" : "");
    const gr = T(CLAUSES.find(([x]) => x === f)![1]);
    line.append(check(S.lang === "el" ? gr : en, v >= 1, (on) => sc(f, on ? 1 : 0)));
    const act = check(L("Ενεργή;", "Active?"), v === 2, (on) => sc(f, on ? 2 : 1));
    if (v < 1) act.classList.add("dis"), (act.querySelector("input") as HTMLInputElement).disabled = true;
    line.append(act);
    cl.appendChild(line);
  }
  const ts = document.createElement("div"); ts.className = "inline wrap";
  const bit = (b: number, t: string) => check(t, (c.transfer_status & b) !== 0, (on) => sc("transfer_status", (c.transfer_status & ~b) | (on ? b : 0)));
  ts.append(bit(1, L("Στη λίστα από τον σύλλογο", "Transfer Listed By Club")), bit(8, L("Με δική του αίτηση", "Transfer Listed By Request")), bit(2, L("Για δανεισμό", "Listed For Loan")));
  const sq = c.squad_status_and_fluency;
  const squad = sel(SQUAD_STATUS.map((t, i) => [i, S.lang === "el" ? `${t[0]} (${t[1]})` : t[1]]), sq >> 4, (v) => sc("squad_status_and_fluency", (v << 4) | (sq & 15)));
  squad.classList.add("wide");
  d.appendChild(box(L("Ρήτρες και μεταγραφική κατάσταση", "Clauses and transfer status"), cl, ts, form(1, fld(L("Ρόλος στο ρόστερ", "Squad status"), squad, k("contract", r, "squad_status_and_fluency"))),
    html(`<p class="hint">${L("Ρήτρα: τικ = υπάρχει στο συμβόλαιο· «Ενεργή;» = έχει ενεργοποιηθεί. Ποσά σε λίρες. Η λήξη του κύριου συμβολαίου αλλάζει και στα στοιχεία του προσώπου.",
      "Clause: ticked = in the contract; \"Active?\" = triggered. Amounts in pounds. The end of the main contract also changes in the person's record.")}</p>`)));
  if (p.club && !isLoan) {
    const club = p.club;
    const bar = document.createElement("div"); bar.className = "presets";
    const run = async (cmds: string[], label: string) => {
      const n = await call("scope", { kind: "club", row: club.row });
      if (!(await confirmUi(L(`${label}: ${n} παίκτες του ${club.name};`, `${label}: ${n} players of ${club.name}?`), L("Ναι", "Yes")))) return;
      await edit(`${club.name}: ${label}`, "bulk", { kind: "club", row: club.row }, cmds);
    };
    bar.append(btn(L("Όλο το ρόστερ στη λίστα μεταγραφών", "Place Entire Squad On The Transfer List"), () => run(["list"], L("όλοι στη λίστα μεταγραφών", "entire squad transfer listed")), "mini"),
      btn(L("Όλο το ρόστερ εκτός λίστας", "Take Entire Squad Off The Transfer List"), () => run(["unlist"], L("όλοι εκτός λίστας μεταγραφών", "entire squad off the transfer list")), "mini"),
      btn(L("Λύση συμβολαίων όλων των παικτών", "Terminate Contracts Of Entire Playing Staff"), () => run(["terminate"], L("λύση συμβολαίων όλων", "contracts of entire squad terminated")), "mini danger"),
      btn(L("Παράταση 1 χρόνο σε όλους", "Extend Entire Squad By 1 Year"), () => run(["contract_1"], L("παράταση 1 χρόνο σε όλους", "entire squad +1 year")), "mini"));
    d.appendChild(box(`${L("Όλο το ρόστερ", "Entire squad")}: ${club.name}`, bar));
  }
  return d;
}

// ---------------------------------------------------------------- in-app questions (no Windows message boxes)
function askChoice(msg: string, detail: string, buttons: string[], defaultId = 0, cancelId = 0, kind = "question"): Promise<number> {
  return new Promise((res) => {
    document.querySelector(".askwrap")?.remove();
    const wrap = document.createElement("div"); wrap.className = "askwrap";
    const box = document.createElement("div"); box.className = "askbox card";
    const top = document.createElement("div"); top.className = "row nowrap";
    top.innerHTML = `<span class="askicon ${kind}">${kind === "warning" ? "!" : kind === "info" ? "i" : "?"}</span><div class="askmsg">${esc(msg)}</div>`;
    box.appendChild(top);
    if (detail) box.appendChild(html(`<div class="askdetail small">${esc(detail)}</div>`));
    const row = document.createElement("div"); row.className = "row askbtns";
    const done = (v: number) => { wrap.remove(); document.removeEventListener("keydown", key, true); res(v); };
    const btns = buttons.map((b, i) => btn(b, () => done(i), i === defaultId ? "primary" : kind === "warning" ? "danger" : ""));
    row.append(...btns);
    box.appendChild(row);
    wrap.appendChild(box);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); done(cancelId); } };
    document.addEventListener("keydown", key, true);
    document.body.appendChild(wrap);
    btns[defaultId]?.focus();
  });
}
const confirmUi = async (msg: string, yes: string, detail = "") => (await askChoice(msg, detail, [L("Άκυρο", "Cancel"), yes], 0, 0, "warning")) === 1;

async function undo(): Promise<void> { const l = await call("undo"); if (l) toast(L("Αναιρέθηκε: ", "Undone: ") + l); await refresh(); }
async function redo(): Promise<void> { const l = await call("redo"); if (l) toast(L("Ξανά: ", "Redone: ") + l); await refresh(); }
async function revertAll(): Promise<void> { if (await confirmUi(L("Να γυρίσουν όλες οι αλλαγές πίσω;", "Revert every change?"), L("Επαναφορά όλων", "Revert all"))) { await call("revert"); await refresh(); } }
function renderStatus(): void {
  const st = $("status");
  st.innerHTML = "";
  if (!S.state.open) { st.innerHTML = `<span>${L("Δεν έχει ανοίξει save", "No save open")}</span><span class="spacer"></span><span>v${esc(S.version)}</span>`; return; }
  const name = String(S.state.file).split(/[\\/]/).pop();
  st.innerHTML = `<b>${esc(name)}</b><span>${esc(S.info?.gameDate?.text ?? "")}</span><span>${S.info?.bosman ? `Bosman Edition ${esc(S.info.gameRelease ?? "")}` : "CM 01/02"}</span>`
    + `<span class="${S.state.changes ? "chg" : ""}">${S.state.changes ? L(`${S.state.changes} αλλαγές δεν αποθηκεύτηκαν`, `${S.state.changes} unsaved changes`) : L("Καμία αλλαγή", "No changes")}</span><span class="spacer"></span>`;
  const u = btn("↶", undo, "tool"); u.title = L("Αναίρεση (Ctrl+Z)", "Undo (Ctrl+Z)"); u.disabled = !S.state.canUndo;
  const r = btn("↷", redo, "tool"); r.title = L("Επανάληψη (Ctrl+Y)", "Redo (Ctrl+Y)"); r.disabled = !S.state.canRedo;
  const c = btn(L("Αλλαγές", "Changes"), () => go({ kind: "changes" }));
  const sv = btn(L("Αποθήκευση", "Save"), () => doSave(false), "primary");
  sv.disabled = !S.state.dirty;
  st.append(u, r, c, sv);
}
function btn(label: string, onclick: () => unknown, cls = ""): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = "btn " + cls; b.textContent = label;
  b.onclick = () => { void onclick(); };
  return b;
}
function home(): HTMLElement {
  const d = document.createElement("div");
  d.innerHTML = `<h1>CM Save Editor</h1><p class="sub">${L(
    "Επεξεργασία saved games του Championship Manager 01/02 και του CM 01/02 Bosman Edition. Οι αλλαγές μένουν στη μνήμη μέχρι να πατήσεις Αποθήκευση· τότε το αρχείο γράφεται, ελέγχεται και το παλιό κρατιέται ως αντίγραφο.",
    "Edit Championship Manager 01/02 and CM 01/02 Bosman Edition saved games. Changes stay in memory until you press Save; then the file is written, checked, and the old one is kept as a backup.")}</p>`;
  const drop = html(`<div class="drop">${L("Σύρε ένα .sav εδώ ή", "Drop a .sav here or")} </div>`);
  drop.appendChild(btn(L("Άνοιγμα save…", "Open save…"), () => openFile(), "primary"));
  d.appendChild(card(L("Άνοιγμα", "Open"), drop));
  const rec: string[] = S.settings.recent ?? [];
  if (rec.length) {
    const t = html(`<table class="list"><tbody></tbody></table>`);
    for (const f of rec) { const tr = document.createElement("tr"); tr.innerHTML = `<td>${esc(f)}</td>`; tr.onclick = () => openFile(f); t.querySelector("tbody")!.appendChild(tr); }
    d.appendChild(card(L("Πρόσφατα", "Recent"), t));
  }
  if (S.state.open && S.info) {
    const i = S.info;
    const yes = (b: boolean) => (b ? L("Ναι", "Yes") : L("Όχι", "No"));
    const g = grid(
      fld(L("Αρχείο", "File"), esc(i.file)), fld(L("Ημερομηνία παιχνιδιού", "Game date"), esc(i.gameDate?.text)),
      fld(L("Παιχνίδι", "Game"), i.bosman ? `Bosman Edition ${esc(i.gameRelease ?? "")}` : "CM 01/02"),
      fld(L("Συμπιεσμένο", "Compressed"), yes(i.compressed)), fld(L("Σημάδι επεξεργασίας", "Edited mark"), yes(i.edited)),
      fld(L("Πρόσωπα", "People"), money(i.people)), fld(L("Παίκτες", "Players"), money(i.players)), fld(L("Σύλλογοι", "Clubs"), money(i.clubs)),
      fld(L("Συμβόλαια", "Contracts"), money(i.contracts)), fld("schema.json", esc(i.schema === "built-in" ? L("της εφαρμογής", "built-in") : i.schema)),
    );
    const c = card(L("Το save", "The save"), g);
    if (i.missing?.length) c.appendChild(html(`<div class="msg warn">${L("Λείπουν από το save: ", "Missing from the save: ")}${esc(i.missing.join(", "))}</div>`));
    if (i.problems?.length) c.appendChild(html(`<div class="msg warn">${esc(i.problems.join("; "))}</div>`));
    const row = document.createElement("div"); row.className = "row"; row.style.marginTop = "12px";
    row.append(btn(L("Αποθήκευση ως…", "Save as…"), () => doSave(true)), btn(L("Δείξε στον φάκελο", "Show in folder"), () => cm.show(i.file)));
    c.appendChild(row);
    d.appendChild(c);
  }
  return d;
}

function settingsView(): HTMLElement {
  const d = document.createElement("div");
  d.innerHTML = `<h1>${L("Ρυθμίσεις", "Settings")}</h1><p class="sub"></p>`;
  const st = S.settings;
  const opt = (key: string, t: string, desc: string) => {
    const l = html(`<label class="opt"><input type="checkbox"><div><div>${esc(t)}</div><div class="d">${esc(desc)}</div></div></label>`);
    const c = l.querySelector("input")!; c.checked = !!st[key];
    c.onchange = async () => { S.settings = await call("setSettings", { [key]: c.checked }); };
    return l;
  };
  const lang = document.createElement("div"); lang.className = "row";
  for (const [code, name] of [["el", "Ελληνικά"], ["en", "English"]] as const) {
    lang.appendChild(btn(name, () => setLang(code), S.lang === code ? "primary" : ""));
  }
  const theme = document.createElement("div"); theme.className = "row";
  for (const [t, name] of [["dark", L("Σκούρο", "Dark")], ["light", L("Ανοιχτό", "Light")]] as const) {
    theme.appendChild(btn(name, async () => { await setTheme(t); await renderAll(); }, (S.settings.theme ?? "dark") === t ? "primary" : ""));
  }
  d.append(
    card(L("Γλώσσα", "Language"), lang),
    card(L("Θέμα", "Theme"), theme),
    card(L("Επεξεργασία", "Editing"),
      opt("keepRatings", L("Κράτα τα 1-20 ίδια όταν αλλάζει το CA", "Keep the 1-20 ratings when CA changes"),
        L("Στο save, 18 attributes αποθηκεύονται σε σχέση με το CA. Αν είναι ενεργό, μια αλλαγή του CA μετακινεί και αυτά, ώστε ο παίκτης να δείχνει τα ίδια 1-20. Αν όχι, αλλάζουν όπως θα άλλαζαν στο παιχνίδι.",
          "In a save 18 attributes are stored relative to CA. When on, a CA change also moves them so the player shows the same 1-20; when off they shift as they would in the game.")),
      opt("bookBalance", L("Η αλλαγή στο ταμείο γράφεται και στα λοιπά έσοδα/έξοδα του μήνα", "A balance change is also booked as other income/costs this month"),
        L("Έτσι η οικονομική κατάσταση του συλλόγου βγαίνει σωστή.", "So the club's financial report adds up."))),
    card(L("Shortlist (.pls)", "Shortlist (.pls)"),
      opt("plsInterested", L("Σημάδι «ενδιαφέρον» στις λίστες που γράφονται", "Mark players as \"interested\" in the lists written"),
        L("Όπως η αντίστοιχη επιλογή του CM Scout: το παιχνίδι δείχνει τους παίκτες της λίστας ως «ενδιαφέρον».", "Like the same option of CM Scout: the game shows the listed players as \"interested\"."))),
    card(L("Αποθήκευση", "Saving"),
      opt("markBosman", L("Σημάδι «edited save» στα saves του Bosman Edition", "\"Edited save\" mark in Bosman Edition saves"),
        L("Γράφει το μικρό μέρος bosman_edited.dat. Το Bosman Edition το δείχνει στα μηνύματα λάθους, ώστε οι developers του να ξέρουν ότι το save έχει πειραχτεί. Το κανονικό CM 01/02 δεν επηρεάζεται.",
          "Writes the small part bosman_edited.dat. Bosman Edition shows it in its error messages so its developers know the save was edited. Plain CM 01/02 is not affected."))),
  );
  return d;
}
// ---------------------------------------------------------------- pickers (a club, a person, a nation)
async function pick(kind: "club" | "person" | "nation", heading: string): Promise<number | null> {
  return new Promise((res) => {
    document.querySelector(".askwrap")?.remove();
    const wrap = document.createElement("div"); wrap.className = "askwrap";
    const box = document.createElement("div"); box.className = "askbox card pickbox";
    box.appendChild(html(`<h3>${esc(heading)}</h3>`));
    const input = document.createElement("input"); input.className = "in search"; input.type = "search"; input.spellcheck = false;
    input.placeholder = L("Φίλτρο…", "Filter…");
    const list = document.createElement("div"); list.className = "items picklist";
    const done = (v: number | null) => { wrap.remove(); document.removeEventListener("keydown", key, true); res(v); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); done(null); } };
    const norm = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    let token = 0;
    const fill = async () => {
      const t = ++token, q = input.value.trim();
      let rows: { row: number; name: string; extra: string }[] = [];
      if (kind === "person") {
        rows = (await cached(`find:${q}`, () => call("findPeople", q))).map((h: any) => ({ row: h.row, name: h.name, extra: "" }));
      } else if (kind === "club") {
        const all: any[] = await cached("clubs:-1", () => call("clubsOf", -1));
        rows = all.filter((c) => !q || norm(c.name).includes(norm(q))).map((c) => ({ row: c.row, name: c.name, extra: c.national ? L("εθνική", "national") : c.division }));
      } else rows = S.nations.filter((n) => !q || norm(n.name).includes(norm(q))).map((n) => ({ row: n.row, name: n.name, extra: n.eu ? L("ΕΕ", "EU") : "" }));
      if (t !== token) return;
      if (!rows.length) { list.innerHTML = `<p class="hint">${L("Τίποτα.", "Nothing.")}</p>`; return; }
      const body = document.createElement("div");
      list.replaceChildren(body); list.scrollTop = 0;
      longList(body, { total: rows.length, scroller: list, row: (i) => {
        const r = rows[i], d = document.createElement("div"); d.className = "item";
        d.innerHTML = `<span class="n">${esc(r.name)}</span><span class="x">${esc(r.extra)}</span>`;
        if (kind === "person") withHit(r.row, (h) => { d.lastElementChild!.textContent = [h.club, h.nation].filter(Boolean).join(" · "); });
        d.onclick = () => done(r.row);
        return d;
      } }).refresh();
    };
    let tm: any = null;
    input.addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(fill, 200); });
    const row = document.createElement("div"); row.className = "row askbtns";
    row.append(btn(L("Κανένας / κενό", "None / empty"), () => done(-1)), btn(L("Άκυρο", "Cancel"), () => done(null)));
    box.append(input, list, row);
    wrap.appendChild(box);
    document.addEventListener("keydown", key, true);
    document.body.appendChild(wrap);
    input.focus();
    void fill();
  });
}

/** One link slot: the name (a link to it), Change…, and ✕ to empty it */
function slot(kind: "club" | "person" | "nation", cur: { value: number; row: number; name: string }, heading: string, commit: (v: number) => Promise<void>): HTMLElement {
  const d = document.createElement("div"); d.className = "slot";
  if (cur.row >= 0) {
    const a = html(`<a class="link">${esc(cur.name || "#" + cur.row)}</a>`);
    a.onclick = () => go(kind === "club" ? { kind: "club", row: cur.row } : kind === "person" ? { kind: "person", row: cur.row } : { kind: "nation", row: cur.row });
    d.appendChild(a);
  } else d.appendChild(html(`<span class="small">—</span>`));
  const ch = btn(L("Αλλαγή…", "Change…"), async () => { const v = await pick(kind, heading); if (v !== null && v !== cur.row) { if (v < 0 && cur.value < 0) return; await commit(v); } }, "mini");
  d.appendChild(ch);
  if (cur.row >= 0) d.appendChild(btn("✕", () => commit(-1), "mini"));
  return d;
}

function presetBar(r: number, who: string, group: string, label: string): HTMLElement {
  const bar = document.createElement("div"); bar.className = "presets";
  if (label) bar.appendChild(html(`<span class="small">${esc(label)}</span>`));
  const run = (mode: string, t: string) => edit(`${who}: ${t}${group === "all" ? "" : " (" + group + ")"}`, "preset", r, mode, group);
  bar.append(
    btn("Min", () => run("min", "Min"), "mini"),
    btn("Max", () => run("max", "Max"), "mini"),
    btn(L("Τυχαία (CA)", "Random (CA)"), () => run("random", L("Τυχαία (CA)", "Random (CA)")), "mini"),
    btn(L("Τυχαία (PA)", "Random (PA)"), () => run("random_pa", L("Τυχαία (PA)", "Random (PA)")), "mini"),
  );
  return bar;
}
const natName = (row: number) => { const n = S.nations.find((x) => x.row === row); return n ? n.name + (n.eu ? L(" (ΕΕ)", " (EU)") : "") : ""; };
const NP_TITLES: Record<string, Txt> = {
  attacking: ["Attacking", "Attacking"], business: ["Business", "Business"], coaching: ["Coaching", "Coaching"], coaching_gks: ["Coaching GKs", "Coaching GKs"],
  coaching_technique: ["Coaching Technique", "Coaching Technique"], directness: ["Directness", "Directness"], discipline: ["Discipline", "Discipline"],
  free_roles: ["Free Roles", "Free Roles"], interference: ["Interference", "Interference"], judgement: ["Judging Ability", "Judging Ability"],
  judging_potential: ["Judging Potential", "Judging Potential"], man_handling: ["Man Management", "Man Management"], marking_np: ["Marking", "Marking"],
  motivating: ["Motivating", "Motivating"], offside: ["Offside", "Offside"], patience: ["Patience", "Patience"], physiotherapy: ["Physiotherapy", "Physiotherapy"],
  pressing: ["Pressing", "Pressing"], resources: ["Resources", "Resources"], tactics: ["Tactics", "Tactics"], youngsters: ["Working With Youngsters", "Working With Youngsters"],
};
const REF_TITLES: Record<string, Txt> = {
  allowing_flow: ["Allowing Flow", "Allowing Flow"], discipline: ["Discipline", "Discipline"], important_matches: ["Important Matches", "Important Matches"], pressure: ["Pressure", "Pressure"],
  refereeing: ["Refereeing", "Refereeing"], running_line: ["Running Line", "Running Line"], time_keeping: ["Timekeeping", "Timekeeping"],
};

// ---------------------------------------------------------------- Referees (own list on the right)
async function refereesTab(): Promise<HTMLElement> {
  const refs: any[] = await cached("referees", () => call("referees"));
  if (S.ref < 0 && refs.length) S.ref = refs[0].row;
  const norm = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const list = document.createElement("div"); list.className = "reflist";
  const input = document.createElement("input"); input.className = "in search"; input.type = "search"; input.placeholder = L("Όνομα ή χώρα…", "Name or nation…"); input.value = S.refQ;
  const items = document.createElement("div"); items.className = "items";
  const fill = () => {
    items.innerHTML = "";
    const q = norm(S.refQ);
    const shown = refs.filter((r) => !q || norm(`${r.name} ${r.nation}`).includes(q));
    for (const r of shown) {
      const d = document.createElement("div"); d.className = "item" + (r.row === S.ref ? " sel" : "");
      d.innerHTML = `<span class="n">${esc(r.name)}</span><span class="x">${esc(r.nation)}</span>`;
      d.onclick = () => { S.ref = r.row; void renderMain(); };
      items.appendChild(d);
    }
    cnt.textContent = L(`${shown.length} διαιτητές`, `${shown.length} referees`);
  };
  const cnt = html(`<div class="count small"></div>`);
  input.addEventListener("input", () => { S.refQ = input.value; fill(); });
  list.append(input, cnt, items);
  fill();
  let left: HTMLElement;
  if (S.ref >= 0) {
    const r = await call("referee", S.ref);
    const row = S.ref;
    const so = (f: string, v: any, t = title(f)) => set(`${r.name}: ${t}`, "official", row, f, v);
    const pre = (group: "attributes" | "abilities") => {
      const b = document.createElement("div"); b.className = "presets";
      b.append(btn("Min", () => edit(`${r.name}: Min`, "refereePreset", row, "min", group), "mini"), btn("Max", () => edit(`${r.name}: Max`, "refereePreset", row, "max", group), "mini"));
      return b;
    };
    let withAb = false;
    const all = document.createElement("div"); all.className = "presets";
    all.append(btn(L("Μέγιστα attributes σε όλους τους διαιτητές", "Give All Referees Maximum Attributes"), async () => {
      if (!(await confirmUi(L(`Μέγιστα attributes σε ${refs.length} διαιτητές;`, `Maximum attributes for ${refs.length} referees?`), L("Ναι", "Yes")))) return;
      await edit(L("Όλοι οι διαιτητές: μέγιστα attributes", "All referees: maximum attributes") + (withAb ? " + CA/PA" : ""), "refereesMax", withAb);
    }, "mini"), check(L("και CA / PA / φήμη", "and CA / PA / reputation"), false, async (on) => { withAb = on; }));
    left = stack(
      box(`${r.name} · ${r.nation} · ${r.age} ${L("ετών", "years")}`, form(1,
        fld(L("Ημ. γέννησης", "Date of birth"), dateIn(r.born, (v) => so("born", v)), k("official", row, "born")),
        fld("Current Ability", num(r.current_ability, 1, 200, (v) => so("current_ability", v)), k("official", row, "current_ability")),
        fld("Potential Ability", num(r.potential_ability, 1, 200, (v) => so("potential_ability", v)), k("official", row, "potential_ability")),
        fld(L("Φήμη (0-10000)", "Reputation (0-10000)"), num(r.reputation, 0, 10000, (v) => so("reputation", v)), k("official", row, "reputation")),
      ), pre("abilities")),
      box(L("Attributes (1-20)", "Attributes (1-20)"), form(1, ...Object.keys(REF_TITLES).map((f) => fld(T(REF_TITLES[f]), num(r[f], 1, 20, (v) => so(f, v, T(REF_TITLES[f]))), k("official", row, f)))), pre("attributes"),
        html(`<p class="hint">${L("Για τα Important Matches, Pressure και Timekeeping δεν έχει βρεθεί κώδικας του παιχνιδιού που να τα χρησιμοποιεί στον αγώνα.", "No code of the game has been found that uses Important Matches, Pressure and Timekeeping in a match.")}</p>`)),
      box("", all),
    );
  } else left = html(`<div class="empty">${L("Δεν υπάρχουν διαιτητές στο save.", "No referees in the save.")}</div>`);
  const d = document.createElement("div"); d.className = "reftab";
  d.append(left, list);
  return d;
}

// ---------------------------------------------------------------- Competitions: awards, club, international
async function compsTab(): Promise<HTMLElement> {
  const d = document.createElement("div");
  d.appendChild(subTabs("comps", [["award", L("Βραβεία", "Awards")], ["club", L("Συλλόγων", "Club")], ["nation", L("Εθνικών ομάδων", "International")]]));
  const kind = S.sub.comps;
  const rows: any = await cached("compRows", () => call("compRows"));
  const list: number[] = rows[kind] ?? [];
  if (!list.length) { d.appendChild(html(`<div class="empty">${L("Τίποτα εδώ.", "Nothing here.")}</div>`)); return d; }
  if (!list.includes(S.comp[kind])) S.comp[kind] = list[0];
  const i = list.indexOf(S.comp[kind]);
  const goTo = (j: number) => { S.comp[kind] = list[Math.max(0, Math.min(list.length - 1, j))]; void renderMain(); };
  const nav = document.createElement("div"); nav.className = "presets";
  nav.append(btn("|<", () => goTo(0), "mini"), btn("<<", () => goTo(i - 1), "mini"), html(`<span class="small">${i + 1} / ${list.length}</span>`), btn(">>", () => goTo(i + 1), "mini"), btn(">|", () => goTo(list.length - 1), "mini"));
  const all: any[] = await cached("competitions", () => call("competitions"));
  const jump = sel(all.filter((c) => c.kind === kind).map((c): [number, string] => [c.row, `${c.name}${c.where ? " · " + c.where : ""}`]), S.comp[kind], async (v) => goTo(list.indexOf(v)));
  jump.classList.add("wide");
  nav.append(jump);
  const c = await call("comp", S.comp[kind], kind);
  const t = kind === "award" ? "staff_comp" : "club_comp", f = kind === "award" ? "reputation" : "level";
  const colours: any[] = await cached("colours", () => call("colours"));
  const colourSel = (idx: number, label: string) => {
    const w = document.createElement("div"); w.className = "inline";
    const cur = c.colours?.[idx] ?? -1;
    const s2 = sel([[-1, "—"], ...colours.map((x): [number, string] => [x.row, x.name])], cur, (v) => edit(`${c.name}: ${label}`, "apply", [{ t, row: c.row, field: "colours", index: idx, value: v }]));
    const sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = colours.find((x) => x.row === cur)?.rgb ?? "transparent";
    w.append(sw, s2);
    return fld(label, w, k(t, c.row, "colours", idx));
  };
  d.appendChild(nav);
  d.appendChild(two(box(c.name, form(1,
    fld(L("Σύντομο όνομα", "Short name"), esc(c.short_name || "—")),
    fld(L("Φήμη (0-20)", "Reputation (0-20)"), num(c.level, 0, 20, (x) => set(`${c.name}: ${L("φήμη", "reputation")}`, t, c.row, f, x)), k(t, c.row, f)),
    colourSel(0, L("Χρώμα γραμμάτων", "Foreground colour")), colourSel(1, L("Χρώμα φόντου", "Background colour")),
  )), box("", btn(L("Φήμη 20 σε όλες αυτής της κατηγορίας", "Set All Reputations To 20"), async () => {
    if (!(await confirmUi(L(`Φήμη 20 σε ${list.length};`, `Reputation 20 for ${list.length}?`), L("Ναι", "Yes")))) return;
    await edit(`${L("Όλες", "All")} (${kind}): ${L("φήμη 20", "reputation 20")}`, "compAll", kind, 20);
  }), html(`<p class="hint">${L("Φήμη: πόσο μετράει η διοργάνωση ή το βραβείο (0-20). Τα χρώματα είναι του colour.dat.", "Reputation: how much the competition or award counts (0-20). Colours come from colour.dat.")}</p>`))));
  return d;
}

// ---------------------------------------------------------------- windows over the editor
let lastModal = "";
async function renderModal(): Promise<void> {
  const old = document.querySelector(".modalwrap");
  const m = S.modal;
  if (!m || !S.state.open) { old?.remove(); lastModal = ""; return; }
  const key = JSON.stringify(m);
  const keep = key === lastModal ? old?.querySelector(".mbody")?.scrollTop ?? 0 : 0;
  lastModal = key;
  let titleText = "", body: HTMLElement;
  try {
    if (m.kind === "club") { const c = await call("club", m.row); titleText = `Edit Club: ${c.name}`; body = await editClub(c); }
    else if (m.kind === "nation") { const n = await call("nation", m.row); titleText = `Edit Nation: ${n.name}`; body = editNation(n); }
    else if (m.kind === "custom") { titleText = "Custom Command"; body = await customCommand(); }
    else if (m.kind === "suspensions") { titleText = L("Τιμωρίες", "Suspensions"); body = await suspensionsView(); }
    else if (m.kind === "injuries") { titleText = L("Τραυματίες", "Injuries"); body = await injuriesView(); }
    else { titleText = L("Έλεγχος και διόρθωση του save", "Check And Fix The Save"); body = await validateView(); }
  } catch (e: any) { body = html(`<div class="msg bad">${esc(e.message)}</div>`); }
  if (S.modal !== m) return;   // changed while loading
  const wrap = document.createElement("div"); wrap.className = "modalwrap";
  const mb = document.createElement("div"); mb.className = "modalbox";
  const bar = document.createElement("div"); bar.className = "mtitle";
  bar.appendChild(html(`<span>${esc(titleText)}</span>`));
  bar.appendChild(btn("✕", closeModal, "mini"));
  const b = document.createElement("div"); b.className = "mbody"; b.appendChild(body);
  mb.append(bar, b);
  wrap.appendChild(mb);
  wrap.addEventListener("mousedown", (e) => { if (e.target === wrap) closeModal(); });
  document.querySelector(".modalwrap")?.remove();
  document.body.appendChild(wrap);
  b.scrollTop = keep;
}

const KITS = () => [L("Εντός: γράμματα", "Home: text"), L("Εντός: φανέλα", "Home: shirt"), L("Εντός: ρίγα", "Home: trim"), L("Εκτός: γράμματα", "Away: text"), L("Εκτός: φανέλα", "Away: shirt"), L("Εκτός: ρίγα", "Away: trim")];
async function editClub(c: any): Promise<HTMLElement> {
  const row = c.row, who = c.name;
  const sc = (f: string, v: number) => set(`${who}: ${title(f)}`, "club", row, f, v);
  const acts = document.createElement("div"); acts.className = "presets";
  acts.append(btn(L("Ρόστερ στη λίστα", "Squad & Staff List"), () => { showSquad(row); closeModal(); }, "mini"));
  if (c.nationRow >= 0) acts.append(btn(`Edit Nation: ${c.nation}`, () => openModal({ kind: "nation", row: c.nationRow }), "mini"));
  acts.append(btn("Custom Command…", () => { customScope = { kind: "club", row }; openModal({ kind: "custom" }); }, "mini"));
  const general = box(L("Γενικά", "General"), form(1,
    fld(L("Όνομα", "Name"), txt(c.name, 50, (v) => set(`${who}: ${title("name")}`, "club", row, "name", v)), k("club", row, "name")),
    fld(L("Σύντομο όνομα", "Short name"), txt(c.short_name, 25, (v) => set(`${who}: ${title("short_name")}`, "club", row, "short_name", v)), k("club", row, "short_name")),
    fld(L("Χώρα / κατηγορία", "Nation / division"), esc([c.nation, c.division].filter(Boolean).join(" · "))),
    fld(L("Φήμη (0-10000)", "Reputation (0-10000)"), num(c.reputation, 0, 10000, (v) => sc("reputation", v)), k("club", row, "reputation")),
    ...(c.national ? [] : [
      fld(title("professional_status"), sel(STATUS.map(([v, t]) => [v, T(t)]), c.professional_status, (v) => sc("professional_status", v)), k("club", row, "professional_status")),
      fld(L("Προπονητικές εγκαταστάσεις (0-20)", "Training facilities (0-20)"), num(c.training, 0, 20, (v) => sc("training", v)), k("club", row, "training")),
      fld("PLC", check(L("Εισηγμένη", "Listed company"), c.plc !== 0, (on) => sc("plc", on ? 255 : 0)), k("club", row, "plc")),
      fld(title("last_position"), num(c.last_position, 0, 30, (v) => sc("last_position", v)), k("club", row, "last_position")),
    ]),
  ));
  const parts: HTMLElement[] = [general];
  if (c.finance && !c.national) {
    const f = c.finance;
    const quick = document.createElement("div"); quick.className = "presets";
    for (const [m, t] of [[1_000_000, "+1M"], [10_000_000, "+10M"], [100_000_000, "+100M"]] as [number, string][]) {
      quick.appendChild(btn(`£ ${t}`, () => edit(`${who}: ${title("balance")} ${t}`, "balance", row, Math.min(f.balance + m, 2_000_000_000)), "mini"));
    }
    parts.push(box(L("Οικονομικά", "Finances"), form(1,
      fld(L("Ταμείο (£)", "Bank balance (£)"), num(f.balance, -2_000_000_000, 2_000_000_000, (v) => edit(`${who}: ${title("balance")}`, "balance", row, v), "money"), k("finance", row, "balance")),
      fld(L("Μισθολόγιο / εβδομάδα", "Wage bill / week"), `£ ${money(f.weekly_wage_bill)}`),
      fld(L("Υψηλότερος μισθός", "Highest wage"), `£ ${money(f.highest_wage)}`),
    ), quick, html(`<p class="hint">${L("Όριο ±2 δισ. λίρες (4 bytes στο παιχνίδι).", "Limit ±2 billion pounds (4 bytes in the game).")}</p>`)));
  }
  if (c.stadium) {
    const st = c.stadium;
    const ss = (f: string, v: number) => set(`${st.name}: ${title(f)}`, "stadium", st.row, f, v);
    parts.push(box(`${L("Γήπεδο", "Stadium")}: ${st.name}`, form(1,
      fld(L("Δικό του γήπεδο", "Owns the stadium"), check("", st.ownStadium !== 0, (on) => sc("own_stadium", on ? 1 : 0)), k("club", row, "own_stadium")),
      fld(title("capacity"), num(st.capacity, 0, 200_000, (v) => ss("capacity", v), "money"), k("stadium", st.row, "capacity")),
      fld(title("seating"), num(st.seating, 0, 200_000, (v) => ss("seating", v), "money"), k("stadium", st.row, "seating")),
      fld(title("expansion"), num(st.expansion, 0, 200_000, (v) => ss("expansion", v), "money"), k("stadium", st.row, "expansion")),
      fld(title("roof"), check("", st.roof !== 0, (on) => ss("roof", on ? 255 : 0)), k("stadium", st.row, "roof")),
      fld(title("heating"), check("", st.heating !== 0, (on) => ss("heating", on ? 255 : 0)), k("stadium", st.row, "heating")),
      ...(c.national ? [] : [
        fld(title("attendance"), num(c.attendance, 0, 200_000, (v) => sc("attendance", v), "money"), k("club", row, "attendance")),
        fld(title("min_attendance"), num(c.min_attendance, 0, 200_000, (v) => sc("min_attendance", v), "money"), k("club", row, "min_attendance")),
        fld(title("max_attendance"), num(c.max_attendance, 0, 200_000, (v) => sc("max_attendance", v), "money"), k("club", row, "max_attendance")),
      ]),
      ...(st.city ? [fld(`${L("Ελκυστικότητα πόλης", "City attraction")} (${st.city.name}, 0-20)`, num(st.city.attraction, 0, 20, (v) => set(`${st.city.name}: ${L("ελκυστικότητα", "attraction")}`, "city", st.city.row, "attraction", v)), k("city", st.city.row, "attraction"))] : []),
    ), html(`<p class="hint">${L("Το γήπεδο και η πόλη μπορεί να είναι κοινά με άλλους συλλόγους.", "Other clubs may share the stadium and the city.")}</p>`)));
  }
  const colours: any[] = await cached("colours", () => call("colours"));
  if (colours.length && Array.isArray(c.colours)) {
    const kit = form(1, ...KITS().map((label, i) => {
      const cur = c.colours[i];
      const w = document.createElement("div"); w.className = "inline";
      const sw = document.createElement("span"); sw.className = "swatch"; sw.style.background = colours.find((x) => x.row === cur)?.rgb ?? "transparent";
      w.append(sw, sel([[-1, "—"], ...colours.map((x): [number, string] => [x.row, x.name])], cur, (v) => edit(`${who}: ${label}`, "apply", [{ t: "club", row, field: "colours", index: i, value: v }])));
      return fld(label, w, k("club", row, "colours", i));
    }));
    parts.push(box(L("Φανέλες", "Kits"), kit));
  }
  if (!c.national) {
    const un: any[] = c.unhappy ?? [];
    const wrap = document.createElement("div");
    wrap.appendChild(html(un.length
      ? `<div class="tbl"><table><thead><tr><th>${L("Όνομα", "Name")}</th><th>${L("Ικανοποίηση", "Happiness")}</th><th>${L("Παράπονα", "Grievances")}</th><th></th></tr></thead><tbody>${un.map((u) => `<tr><td>${esc(u.name)}</td><td class="${u.happiness < 0 ? "old" : ""}">${u.happiness}</td><td>${u.grievances}</td><td>${u.request ? `<span class="chip bad">${L("ζητά μεταγραφή", "wants to leave")}</span>` : ""}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="msg ok">${L("Κανείς δεν είναι δυσαρεστημένος.", "Nobody is unhappy.")}</div>`));
    const bar2 = document.createElement("div"); bar2.className = "presets";
    const clear = btn(L("Κανένα παράπονο σε όλο τον σύλλογο", "Clear all grievances (whole club)"), () => edit(`${who}: ${L("κανένα παράπονο", "grievances cleared")}`, "bulk", { kind: "club", row, everyone: true }, ["happy"]), "mini");
    clear.disabled = !un.length;
    bar2.appendChild(clear);
    parts.push(box(L("Δυσαρέσκεια συλλόγου", "Club unhappiness"), wrap, bar2, html(`<p class="hint">${L("Όσοι έχουν ικανοποίηση κάτω από 0, παράπονα ή αίτημα μεταγραφής στο συμβόλαιό τους με τον σύλλογο. Το κουμπί βάζει ικανοποίηση τουλάχιστον 0 και σβήνει τα παράπονα. Το αίτημα μεταγραφής αλλάζει στο συμβόλαιο του παίκτη.", "People whose contract with the club has happiness below 0, grievances or a transfer request. The button sets happiness to at least 0 and clears the grievances. A transfer request is changed in the player's contract.")}</p>`)));
  }
  const favS = L("Αγαπημένο πρόσωπο", "Favourite staff"), disS = L("Αντιπαθές πρόσωπο", "Disliked staff"), riv = L("Αντίπαλος", "Rival");
  const ls = (i: number, v: number) => edit(`${who}: ${i < 3 ? favS : disS} ${i % 3 + 1}`, "apply", [{ t: "club", row, field: "liked_staff", index: i, value: v }]);
  const rv = (i: number, v: number) => edit(`${who}: ${riv} ${i + 1}`, "apply", [{ t: "club", row, field: "rival_clubs", index: i, value: v }]);
  parts.push(box(L("Αγαπημένα / αντιπαθή πρόσωπα", "Favourite / disliked staff"), form(1,
    ...c.likedStaff.map((x: any, i: number) => fld(`${i < 3 ? favS : disS} ${i % 3 + 1}`, slot("person", x, i < 3 ? favS : disS, (v) => ls(i, v)), k("club", row, "liked_staff", i))))));
  parts.push(box(L("Αντίπαλοι", "Rivals"), form(1, ...c.rivals.map((x: any, i: number) => fld(`${riv} ${i + 1}`, slot("club", x, riv, (v) => rv(i, v)), k("club", row, "rival_clubs", i))))));
  const d = document.createElement("div");
  d.append(acts);
  const cols = document.createElement("div"); cols.className = "mcols";
  cols.append(...parts);
  d.append(cols);
  return d;
}

function editNation(n: any): HTMLElement {
  const row = n.row;
  const sn = (f: string, v: number) => set(`${n.name}: ${title(f)}`, "nation", row, f, v);
  const eu: [number, string][] = [[2, L("Ναι (ΕΕ / ΕΟΧ)", "Yes (EU / EEA)")], [1, L("Όχι", "No")], [0, L("Δεν έχει οριστεί", "Not set")]];
  const dev: [number, string][] = [[1, L("Ανεπτυγμένη", "Developed")], [2, L("Αναπτυσσόμενη", "Developing")], [3, L("Φτωχή", "Poor")], [0, L("Δεν έχει οριστεί", "Not set")]];
  const acts = document.createElement("div"); acts.className = "presets";
  n.national.forEach((t: any, i: number) => acts.append(btn(`${L("Εθνική ομάδα", "National team")}: ${t.name}${n.national.length > 1 ? ` (${i + 1})` : ""}`, () => openModal({ kind: "club", row: t.row }), "mini")));
  acts.append(btn("Custom Command…", () => { customScope = { kind: "nation", row }; openModal({ kind: "custom" }); }, "mini"));
  const uefa = form(1, ...(n.uefa as number[]).map((v, i) => {
    const inp = document.createElement("input"); inp.type = "number"; inp.step = "0.001"; inp.className = "in num"; inp.value = String(Math.round(v * 1000) / 1000);
    inp.addEventListener("change", () => { const x = Number(inp.value); if (Number.isFinite(x) && x >= 0 && x <= 1000) void edit(`${n.name}: UEFA ${i + 1}`, "apply", [{ t: "nation", row, field: "uefa", index: i, value: x }]); });
    return fld(`${L("Σεζόν", "Season")} ${i + 1}`, inp, k("nation", row, "uefa", i));
  }));
  const riv = L("Αντίπαλη χώρα", "Rival nation");
  const d = document.createElement("div");
  d.append(acts);
  const cols = document.createElement("div"); cols.className = "mcols";
  cols.append(
    box(L("Στοιχεία", "Details"), form(1,
      fld(L("Όνομα", "Name"), esc(n.name)), fld(L("Ήπειρος / κωδικός", "Continent / code"), esc(`${n.continent} · ${n.code}`)), fld(L("Εθνικό γήπεδο", "National stadium"), esc(n.stadium || "—")),
      fld(L("Μέλος ΕΕ / ΕΟΧ", "EU / EEA member"), sel(eu, n.eu, (v) => sn("eu", v)), k("nation", row, "eu")),
      fld(L("Φήμη (0-10000)", "Reputation (0-10000)"), num(n.reputation, 0, 10000, (v) => sn("reputation", v)), k("nation", row, "reputation")),
      fld(L("Επίπεδο ανάπτυξης", "State of development"), sel(dev, n.development, (v) => sn("development", v)), k("nation", row, "development")),
      fld(L("Σημασία (0-4)", "Game importance (0-4)"), num(n.importance, 0, 4, (v) => sn("importance", v)), k("nation", row, "importance")),
      fld(L("Επίπεδο πρωταθλήματος (0-20)", "League standard (0-20)"), num(n.league_standard, 0, 20, (v) => sn("league_standard", v)), k("nation", row, "league_standard")),
      fld(L("Πρόσωπα / παίκτες / σύλλογοι", "People / players / clubs"), `${money(n.people)} / ${money(n.players)} / ${money(n.clubs.length)}`),
    ), html(`<p class="hint">${L("Μέλος ΕΕ: οι παίκτες αυτής της εθνικότητας (ή 2ης) μετράνε ως κοινοτικοί.", "EU member: players of this nationality (or second) count as EU nationals.")}</p>`)),
    box(L("Συντελεστές UEFA (6 σεζόν)", "UEFA coefficients (6 seasons)"), uefa),
    box(L("Αντίπαλοι", "Rivals"), form(1, ...n.rivals.map((x: any, i: number) => fld(`${riv} ${i + 1}`, slot("nation", x, riv, (v) => edit(`${n.name}: ${riv} ${i + 1}`, "apply", [{ t: "nation", row, field: "rivals", index: i, value: v }])), k("nation", row, "rivals", i))))),
  );
  d.append(cols);
  return d;
}

// ---------------------------------------------------------------- Custom Command (many people at once)
let customScope: { kind: "club" | "nation" | "all" | "short"; row?: number } | null = null;
const customPicked = new Set<string>();
const customOpts = { firstTeam: false, person: false, staff: false };
const CUSTOM: [string, Txt, boolean?][] = [
  ["ca_pa", ["Ίδιο CA με το PA (equalise abilities)", "Equalise abilities (CA up to PA)"]],
  ["consistency", ["Consistency 20", "Consistency To 20"]],
  ["abilities_200", ["CA και PA 200", "Abilities to 200"]],
  ["injury_free", ["Injury proneness 1", "Set all player's injury proneness to 1"]],
  ["strong_pacey", ["Δυνατοί και γρήγοροι (Strength, Pace, Acceleration 20)", "Make players strong and pacey"]],
  ["fitness", ["Fitness 100%", "Set fitness to 100%"]],
  ["heal", ["Θεραπεία τραυματισμών (όλοι γίνονται υγιείς)", "Heal injuries (everyone injured is fit again)"]],
  ["unban", ["Διαγραφή τιμωριών", "Remove suspensions"]],
  ["reputations", ["Φήμη 10000", "Reputations to 10000"]],
  ["mental", ["Mental attributes στο μέγιστο", "Mental attributes to 20"]],
  ["morale", ["Ηθικό 20", "Set players morale to 20"]],
  ["character", ["Χαρακτήρας 20 (Attributes 2)", "Character to 20 (Attributes 2)"]],
  ["attr_max", ["Max All", "Max All attributes"]],
  ["attr_random", ["Random CA", "Random attributes by CA"]],
  ["attr_random_pa", ["Random PA", "Random attributes by PA"]],
  ["train_willing", ["Όλοι προπονούνται πρόθυμα (καθαρίζει «έχασε προπόνηση»)", "Make all players train willing (clears \"missed training\")"]],
  ["register_euro", ["Εγγραφή ομάδας στην Ευρώπη (Euro Registered)", "Register whole team for Europe"]],
  ["unregister_euro", ["Διαγραφή ομάδας από την Ευρώπη", "Unregister whole squad for Europe"]],
  ["happy", ["Κανένα παράπονο", "Clear all grievances"]],
  ["like_manager", ["Αγαπούν τον manager τους", "Make all players like their current manager"]],
  ["like_club", ["Αγαπούν τον σύλλογό τους", "Make all players like their current club"]],
  ["contract_1", ["Παράταση συμβολαίων 1 χρόνο", "Extend all contracts by 1 year"]],
  ["contract_2", ["Παράταση συμβολαίων 2 χρόνια", "Extend all contracts by 2 years"]],
  ["two_footed", ["Και με τα δύο πόδια", "Make all players two-footed"]],
  ["unlist", ["Εκτός λίστας μεταγραφών", "Take all off the transfer list"]],
  ["morale_low", ["Ηθικό 1", "Set all player's morale to 1"], true],
  ["psycho", ["Ψυχάκηδες", "Make all player's 'Psychos'"], true],
  ["injury_prone", ["Injury proneness 20", "Make all player's injury prone = 20"], true],
  ["dislike_manager", ["Αντιπαθούν τον manager τους", "Make all player's dislike their current manager"], true],
  ["dislike_club", ["Αντιπαθούν τον σύλλογό τους", "Make all player's dislike their current club"], true],
  ["attr_min", ["Min All", "Min All attributes"], true],
  ["list", ["Όλοι στη λίστα μεταγραφών", "Place all on the transfer list"], true],
  ["terminate", ["Λύση συμβολαίων (λήξη αύριο, φεύγουν ελεύθεροι)", "Terminate contracts (end tomorrow, leave on a free)"], true],
];
async function customCommand(): Promise<HTMLElement> {
  const d = document.createElement("div");
  let p: any = null;
  if (S.person >= 0) p = await call("person", S.person);
  if (!customScope) customScope = p?.club ? { kind: "club", row: p.club.row } : S.squad >= 0 ? { kind: "club", row: S.squad } : { kind: "all" };
  const clubs: any[] = await cached("clubs:-1", () => call("clubsOf", -1));
  const scopeSel = sel([[1, L("Σύλλογος", "Club")], [2, L("Εθνικότητα", "Nationality")], [0, L("Όλο το save", "The whole save")], ...(S.short.length ? [[3, `Shortlist (${S.short.length})`] as [number, string]] : [])],
    customScope.kind === "club" ? 1 : customScope.kind === "nation" ? 2 : customScope.kind === "short" ? 3 : 0, async (v) => {
      customScope = v === 3 ? { kind: "short" } : v === 0 ? { kind: "all" } : v === 1 ? { kind: "club", row: p?.club?.row ?? S.squad ?? clubs[0]?.row ?? 0 } : { kind: "nation", row: p?.nation ?? S.nations[0]?.row ?? 0 };
      if ((customScope.row ?? 0) < 0) customScope.row = v === 1 ? clubs[0]?.row ?? 0 : S.nations[0]?.row ?? 0;
      await renderModal();
    });
  const where = document.createElement("div"); where.className = "presets";
  where.append(scopeSel);
  if (customScope.kind === "club") where.append(slot("club", { value: customScope.row!, row: customScope.row!, name: clubs.find((c) => c.row === customScope!.row)?.name ?? "" }, L("Σύλλογος", "Club"), async (v) => { if (v >= 0) { customScope = { kind: "club", row: v }; await renderModal(); } }));
  if (customScope.kind === "nation") where.append(slot("nation", { value: customScope.row!, row: customScope.row!, name: natName(customScope.row!) }, L("Εθνικότητα", "Nationality"), async (v) => { if (v >= 0) { customScope = { kind: "nation", row: v }; await renderModal(); } }));
  const scope = () => customOpts.person && S.person >= 0 ? { kind: "person", row: S.person } : customScope!.kind === "short" ? { kind: "rows", rows: S.short } : { ...customScope, everyone: customOpts.staff, firstTeam: customOpts.firstTeam };
  const count: number = await call("scope", scope());
  const opts = document.createElement("div"); opts.className = "inline wrap";
  const opt = (key: keyof typeof customOpts, label: string, dis = false) => {
    const c = check(label, customOpts[key], async (on) => { customOpts[key] = on; await renderModal(); });
    if (dis) { c.classList.add("dis"); (c.querySelector("input") as HTMLInputElement).disabled = true; }
    return c;
  };
  opts.append(opt("firstTeam", L("Μόνο πρώτη ομάδα (όχι εφεδρικοί)", "First team squad only?")),
    opt("person", p ? L(`Μόνο ο ${p.name}`, `Current person only? (${p.name})`) : L("Μόνο το τρέχον πρόσωπο", "Current person only?"), !p),
    opt("staff", L("Και το προσωπικό (όπου ταιριάζει)", "Staff too (where applicable)?")));
  d.append(box(L("Σε ποιους", "On whom"), where, opts, html(`<div class="small">${L(`${count} πρόσωπα`, `${count} people`)}</div>`)));
  const list = document.createElement("div"); list.className = "cclist";
  for (const [id, t, bad] of CUSTOM) {
    const l = document.createElement("label"); l.className = "chk line" + (bad ? " bad" : "");
    const c = document.createElement("input"); c.type = "checkbox"; c.checked = customPicked.has(id);
    c.onchange = () => { if (c.checked) customPicked.add(id); else customPicked.delete(id); };
    l.append(c, document.createTextNode(S.lang === "el" ? `${t[0]}` : t[1]));
    if (bad) l.appendChild(html(`<span class="chip bad">${L("κακή", "bad")}</span>`));
    list.appendChild(l);
  }
  const row = document.createElement("div"); row.className = "presets";
  row.append(btn("OK", async () => {
    const cmds = CUSTOM.map(([id]) => id).filter((id) => customPicked.has(id));
    if (!cmds.length) { toast(L("Διάλεξε τουλάχιστον μία εντολή.", "Choose at least one command."), true); return; }
    const names = cmds.map((c) => T(CUSTOM.find((b) => b[0] === c)![1])).join(", ");
    if (!(await confirmUi(L(`Να τρέξουν σε ${count} πρόσωπα;`, `Run on ${count} people?`), L("Εκτέλεση", "Run"), names))) return;
    const n = await busy(L("Εκτέλεση…", "Running…"), () => call("bulk", `Custom Command: ${names}`, scope(), cmds));
    toast(L(`Άλλαξαν ${n} τιμές. Αναίρεση με Ctrl+Z.`, `${n} values changed. Undo with Ctrl+Z.`));
    S.modal = null;
    await refresh();
  }, "primary"), btn(L("Άκυρο", "Cancel"), closeModal), btn(L("Καθάρισμα επιλογών", "Clear choices"), async () => { customPicked.clear(); await renderModal(); }));
  d.append(box(L("Εντολές", "Commands"), list), row,
    html(`<p class="hint">${L("Όλες οι αλλαγές μπαίνουν στη λίστα αλλαγών και αναιρούνται με ένα Ctrl+Z. Οι «κακές» χαλάνε τους παίκτες.", "Every change goes into the list of changes and one Ctrl+Z undoes them. The \"bad\" ones make players worse.")}</p>`));
  return d;
}

// ---------------------------------------------------------------- Injuries
let injuryClub = -1;
async function injuriesView(): Promise<HTMLElement> {
  const d = document.createElement("div");
  const list: any[] = await call("injuries", injuryClub);
  const clubs: any[] = await cached("clubs:-1", () => call("clubsOf", -1));
  const pickClub = document.createElement("div"); pickClub.className = "presets";
  pickClub.append(sel([[-1, L("Όλοι οι σύλλογοι", "All clubs")], ...(injuryClub >= 0 ? [[injuryClub, clubs.find((c) => c.row === injuryClub)?.name ?? ""] as [number, string]] : [])], injuryClub, async (v) => { injuryClub = v; await renderModal(); }),
    btn(L("Διάλεξε σύλλογο…", "Pick a club…"), async () => { const c = await pick("club", L("Σύλλογος", "Club")); if (c !== null) { injuryClub = c; await renderModal(); } }, "mini"));
  const body = list.length
    ? `<div class="tbl"><table><thead><tr><th>${L("Όνομα", "Name")}</th><th>${L("Σύλλογος", "Club")}</th><th>${L("Τραυματισμός", "Injury")}</th><th>${L("Ξανά προπόνηση", "Light training")}</th><th>${L("Πλήρης κατάσταση", "Full fitness")}</th><th></th></tr></thead><tbody>${list.map((u, i) => `<tr><td><a href="#" data-p="${u.row}">${esc(u.name)}</a></td><td>${esc(u.club)}</td><td>${esc(u.injury.name)}</td><td>${u.injury.leftLight > 0 ? u.injury.leftLight : "–"}</td><td>${u.injury.leftFull > 0 ? u.injury.leftFull : "–"}</td><td><button class="btn mini" data-h="${i}">${L("Θεραπεία", "Heal")}</button></td></tr>`).join("")}</tbody></table></div>`
    : `<div class="msg ok">${L("Κανείς δεν είναι τραυματίας.", "Nobody is injured.")}</div>`;
  const t = html(`<div>${body}</div>`);
  t.querySelectorAll<HTMLAnchorElement>("a[data-p]").forEach((a) => { a.onclick = (e) => { e.preventDefault(); S.tab = "attr1"; S.sub.attr1 = "condition"; selectPerson(Number(a.dataset.p)); }; });
  t.querySelectorAll<HTMLButtonElement>("button[data-h]").forEach((b) => { b.onclick = async () => { const u = list[Number(b.dataset.h)]; await edit(`${u.name}: ${L("θεραπεία", "healed")} (${u.injury.name})`, "heal", [u.row]); }; });
  const row = document.createElement("div"); row.className = "presets";
  const all = btn(L(`Θεραπεία όλων (${list.length})`, `Heal all (${list.length})`), async () => {
    if (!(await confirmUi(L(`Να γίνουν υγιείς ${list.length} παίκτες;`, `Heal ${list.length} players?`), L("Θεραπεία", "Heal"), L("Μπαίνει στη λίστα αλλαγών και αναιρείται με Ctrl+Z.", "It goes in the list of changes and Ctrl+Z undoes it.")))) return;
    await edit(L("Θεραπεία τραυματισμών", "Heal injuries"), "heal", list.map((u) => u.row));
  }, "primary");
  all.disabled = !list.length;
  row.append(all, btn(L("Κλείσιμο", "Close"), closeModal));
  d.append(box(L("Σύλλογος", "Club"), pickClub), box(L(`Τραυματίες (${list.length})`, `Injured (${list.length})`), t), row,
    html(`<p class="hint">${L("Η θεραπεία κάνει τον τραυματισμό «ελεύθερη θέση» της λίστας τραυματισμών και βγάζει τον παίκτη από αυτόν, όπως όταν το παιχνίδι τελειώνει έναν τραυματισμό. Νέους τραυματισμούς δεν δημιουργεί αυτή η έκδοση.", "Heal turns the injury into a free slot of the injury list and takes the player off it, as the game does when an injury ends. This version does not create new injuries.")}</p>`));
  return d;
}

// ---------------------------------------------------------------- Suspensions
interface Ban { matches: number | null; days: number | null; fromText?: string; scope: string[]; reason: number }
const SCOPE: Record<string, Txt> = { all: ["Όλοι οι αγώνες", "All Matches"], domestic: ["Στη χώρα", "Domestic"], league: ["Πρωτάθλημα", "League"], cup: ["Κύπελλο", "Cup"],
  national: ["Εθνικό πρωτάθλημα", "National League"], regional: ["Τοπικά πρωταθλήματα", "Regional Leagues"], continental: ["Ηπειρωτικές διοργανώσεις", "Continental"], international: ["Εθνικές ομάδες", "International"] };
const REASON: Txt[] = [["Πόντοι ποινής", "Disciplinary Points"], ["Κίτρινες κάρτες", "Yellow Cards"], ["Κόκκινη κάρτα", "Red Card"], ["Ανάρμοστη συμπεριφορά", "Misconduct"],
  ["Κίτρινες κάρτες στη σειρά", "Yellow Cards In A Row"], ["Απαγορευμένη ουσία", "Banned Substance"], ["Πλαστό διαβατήριο", "False Passport"]];
const banLength = (b: Ban) => b.matches !== null ? (b.matches === 1 ? L("1 αγώνας", "1 Match") : L(`${b.matches} αγώνες`, `${b.matches} Matches`)) : b.days === 1 ? L("1 μέρα", "1 Day") : L(`${b.days} μέρες`, `${b.days} Days`);
const banScope = (b: Ban) => b.scope.map((s) => T(SCOPE[s])).join(", ") + (b.fromText ? L(`, από ${b.fromText}`, `, From ${b.fromText}`) : "");
const banText = (b: Ban) => `${banLength(b)} (${banScope(b)})`;
let bansClub = -1;
async function suspensionsView(): Promise<HTMLElement> {
  const d = document.createElement("div");
  const { known, list }: { known: boolean; list: any[] } = await call("suspensions", bansClub);
  if (!known) { d.append(html(`<div class="msg warn">${L("Οι τιμωρίες αυτού του save δεν διαβάζονται με σιγουριά, οπότε δεν αλλάζουν από εδώ.", "The suspensions of this save cannot be read with certainty, so they are not changed here.")}</div>`), btn(L("Κλείσιμο", "Close"), closeModal)); return d; }
  const clubs: any[] = await cached("clubs:-1", () => call("clubsOf", -1));
  const pickClub = document.createElement("div"); pickClub.className = "presets";
  pickClub.append(sel([[-1, L("Όλοι οι σύλλογοι", "All clubs")], ...(bansClub >= 0 ? [[bansClub, clubs.find((c) => c.row === bansClub)?.name ?? ""] as [number, string]] : [])], bansClub, async (v) => { bansClub = v; await renderModal(); }),
    btn(L("Διάλεξε σύλλογο…", "Pick a club…"), async () => { const c = await pick("club", L("Σύλλογος", "Club")); if (c !== null) { bansClub = c; await renderModal(); } }, "mini"));
  const cell = (u: any, f: (b: Ban) => string) => u.suspensions.map((b: Ban) => esc(f(b))).join("<br>");
  const t = html(`<div>${list.length
    ? `<div class="tbl"><table><thead><tr><th>${L("Όνομα", "Name")}</th><th>${L("Σύλλογος", "Club")}</th><th>${L("Απομένουν", "Still To Serve")}</th><th>${L("Πού ισχύει", "Where")}</th><th>${L("Αιτία", "Reason")}</th><th></th></tr></thead><tbody>${list.map((u, i) => `<tr><td><a href="#" data-p="${u.row}">${esc(u.name)}</a></td><td>${esc(u.club)}</td><td>${cell(u, banLength)}</td><td>${cell(u, banScope)}</td><td>${cell(u, (b) => (REASON[b.reason] ? T(REASON[b.reason]) : "–"))}</td><td><button class="btn mini" data-h="${i}">${L("Διαγραφή", "Remove")}</button></td></tr>`).join("")}</tbody></table></div>`
    : `<div class="msg ok">${L("Κανείς δεν είναι τιμωρημένος.", "Nobody is suspended.")}</div>`}</div>`);
  t.querySelectorAll<HTMLAnchorElement>("a[data-p]").forEach((a) => { a.onclick = (e) => { e.preventDefault(); S.tab = "attr1"; S.sub.attr1 = "condition"; selectPerson(Number(a.dataset.p)); }; });
  t.querySelectorAll<HTMLButtonElement>("button[data-h]").forEach((b) => { b.onclick = async () => { const u = list[Number(b.dataset.h)]; await edit(`${u.name}: ${L("διαγραφή τιμωρίας", "suspension removed")}`, "unban", [u.row]); }; });
  const row = document.createElement("div"); row.className = "presets";
  const all = btn(L(`Διαγραφή όλων (${list.length})`, `Remove all (${list.length})`), async () => {
    if (!(await confirmUi(L(`Να σβηστούν οι τιμωρίες ${list.length} παικτών;`, `Remove the suspensions of ${list.length} players?`), L("Διαγραφή", "Remove"), L("Μπαίνει στη λίστα αλλαγών και αναιρείται με Ctrl+Z.", "It goes in the list of changes and Ctrl+Z undoes it.")))) return;
    await edit(L("Διαγραφή τιμωριών", "Remove suspensions"), "unban", list.map((u) => u.row));
  }, "primary");
  all.disabled = !list.length;
  row.append(all, btn(L("Κλείσιμο", "Close"), closeModal));
  d.append(box(L("Σύλλογος", "Club"), pickClub), box(L(`Τιμωρημένοι (${list.length})`, `Suspended (${list.length})`), t), row,
    html(`<p class="hint">${L("Σβήνονται όλες οι τιμωρίες του παίκτη, όπως όταν το παιχνίδι δέχεται μια έφεση. Οι κάρτες του μένουν, οπότε η επόμενη μπορεί να φέρει νέα τιμωρία.", "All suspensions of the player go, as when the game accepts an appeal. His cards stay, so the next one can bring a new suspension.")}</p>`));
  return d;
}

// ---------------------------------------------------------------- first page of an open save
/** What can be done and how, until a person is chosen */
function startHere(): HTMLElement {
  const d = document.createElement("div"); d.className = "start";
  const item = (what: string, how: string, button: string, act: () => unknown) => {
    const r = html(`<div class="srow"><div><b>${esc(what)}</b><div class="hint">${esc(how)}</div></div></div>`);
    r.appendChild(btn(button, act)); return r;
  };
  d.append(html(`<h1>${L("Τι θέλεις να αλλάξεις;", "What Do You Want To Change?")}</h1>`), card("",
    item(L("Έναν παίκτη ή προπονητή", "A Player Or Coach"), L("Γράψε το όνομα στη λίστα αριστερά και κάνε κλικ πάνω του.", "Type the name in the list on the left and click it."), L("Βρες πρόσωπο", "Find A Person"), () => setListMode("people", true)),
    item(L("Έναν σύλλογο", "A Club"), L("Διάλεξε τον σύλλογο αριστερά. Το Edit Club έχει χρήματα, γήπεδο και φήμη.", "Choose the club on the left. Edit Club has its money, stadium and reputation."), L("Βρες σύλλογο", "Find A Club"), () => setListMode("clubs", true)),
    item(L("Πολλούς μαζί", "Many At Once"), L("Διάλεξε τι θα γίνει και σε ποιους: έναν σύλλογο, μια εθνικότητα ή όλους.", "Choose what to do and to whom: a club, a nationality or everybody."), "Custom Command", () => openModal({ kind: "custom" })),
    item(L("Τραυματίες", "Injuries"), L("Δες ποιοι είναι τραυματίες και θεράπευσέ τους.", "See who is injured and heal them."), L("Τραυματίες", "Injuries"), () => openModal({ kind: "injuries" })),
    item(L("Τιμωρίες", "Suspensions"), L("Δες ποιοι είναι τιμωρημένοι και σβήσε τις τιμωρίες τους.", "See who is suspended and remove their suspensions."), L("Τιμωρίες", "Suspensions"), () => openModal({ kind: "suspensions" })),
    item(L("Έλεγχος του save", "Check The Save"), L("Βρίσκει ό,τι είναι χαλασμένο μέσα στο save και το διορθώνει με ένα κουμπί.", "Finds what is broken inside the save and fixes it with one button."), L("Έλεγχος", "Check"), () => openModal({ kind: "validate" })),
  ), html(`<p class="hint">${L("Άλλαξε μια τιμή και πάτα Enter. Τίποτα δεν γράφεται στο αρχείο μέχρι να πατήσεις Αποθήκευση, και το παλιό save κρατιέται ως αντίγραφο. Το Ctrl+Z αναιρεί.", "Change a value and press Enter. Nothing is written to the file until you press Save, and the old save is kept as a backup. Ctrl+Z takes a change back.")}</p>`));
  return d;
}

// ---------------------------------------------------------------- Validate
/** The links of the save by name (the places of cm0102-core db/links.ts) */
const LINK: Record<string, Txt> = {
  first_name: ["μικρό όνομα", "first name"], second_name: ["επώνυμο", "second name"], common_name: ["παρατσούκλι", "common name"], nation: ["έθνος", "nation"], second_nation: ["2η εθνικότητα", "second nationality"],
  national_team: ["εθνική ομάδα", "national team"], club: ["σύλλογος", "club"], player_data: ["στοιχεία παίκτη", "player data"], staff_data: ["στοιχεία προσωπικού", "staff data"], preferences: ["προτιμήσεις", "preferences"],
  preferred_player: ["παίκτης που προτιμά", "preferred player"], stadium: ["γήπεδο", "stadium"], second_stadium: ["δεύτερο γήπεδο", "second stadium"], rival: ["αντίπαλος", "rival"], division: ["κατηγορία", "division"],
  last_division: ["περσινή κατηγορία", "last division"], reserve_division: ["κατηγορία εφεδρικών", "reserve division"], colour: ["χρώμα", "colour"], favourite_staff: ["αγαπημένο πρόσωπο", "favourite person"],
  disliked_staff: ["αντιπαθές πρόσωπο", "disliked person"], continent: ["ήπειρος", "continent"], city: ["πόλη", "city"], nearby_stadium: ["κοντινό γήπεδο", "nearby stadium"], competition: ["διοργάνωση", "competition"],
  winner: ["νικητής", "winner"], runner_up: ["φιναλίστ", "runner-up"], third: ["τρίτος", "third place"], host: ["διοργανωτής", "host"], staff: ["πρόσωπο", "person"],
};
function validateLinks(list: any[]): HTMLElement {
  const box2 = document.createElement("div"); box2.className = "vlist"; box2.style.height = `${Math.min(list.length * 30 + 2, 240)}px`;
  const body = document.createElement("div"); box2.appendChild(body);
  longList(body, { total: list.length, scroller: box2, row: (i) => {
    const x = list[i], d = document.createElement("div"), what = LINK[x.place.split(".")[1]];
    d.className = "item";
    d.innerHTML = `<a class="link">${esc(x.who.name)}</a><span>${esc(what ? T(what) : x.place)}</span><span class="old">${x.effect === "wrong" ? L("λάθος είδος ομάδας", "wrong kind of team") : L(`#${x.value}, υπάρχουν ${x.limit}`, `#${x.value}, only ${x.limit} exist`)}</span>`;
    const a = d.querySelector("a") as HTMLElement;
    if (x.who.row >= 0) a.onclick = () => { closeModal(); go(x.who.kind === "comp" ? { kind: "comp", row: x.who.row, ck: x.who.ck } : { kind: x.who.kind, row: x.who.row } as View); };
    else a.className = "";
    return d;
  } });
  return box2;
}
async function validateView(): Promise<HTMLElement> {
  const v = await busy(L("Έλεγχος…", "Checking…"), () => call("validate"));
  const d = document.createElement("div"); d.className = "validate";
  const links = v.links as any[], of = (fixable: boolean, ...e: string[]) => links.filter((x) => x.fixable === fixable && e.includes(x.effect));
  type Row = [count: number, what: string, then: string, list?: any[]];
  const show = (r: Row[]) => r.filter((x) => x[0] > 0);
  const boxed = of(true, "box"), kept = of(true, "kept"), ignored = of(true, "none"), needed = of(false, "box", "kept", "none"), wrong = of(false, "wrong"), unknown = of(false, "unknown");
  const fixes = show([
    [boxed.length, L("Πρόσωπα που δείχνουν σε στοιχεία που δεν υπάρχουν. Το παιχνίδι βγάζει μήνυμα λάθους όταν φορτώνει.", "People linked to data that does not exist. The game shows an error box when it loads."), L("Ο σύνδεσμος αδειάζει.", "The link is emptied."), boxed],
    [kept.length, L("Σύνδεσμοι σε κάτι που δεν υπάρχει. Το παιχνίδι τους ακολουθεί: μπορεί να δείξει άσχετα πράγματα ή να κλείσει.", "Links to something that does not exist. The game follows them: it can show nonsense or close."), L("Ο σύνδεσμος αδειάζει.", "The link is emptied."), kept],
    [ignored.length, L("Σύνδεσμοι σε κάτι που δεν υπάρχει, αλλά το παιχνίδι τους αγνοεί.", "Links to something that does not exist, but the game ignores them."), L("Ο σύνδεσμος αδειάζει.", "The link is emptied."), ignored],
    [v.noPlaceFixable, L("Άνθρωποι που δουλεύουν σε σύλλογο αλλά λείπουν από τη λίστα του.", "People who work at a club but are missing from its list."), L("Μπαίνουν σε ελεύθερη θέση.", "They get a free place.")],
    [v.clubBad + v.natBad, L("Άκυρες θέσεις στις λίστες των ομάδων.", "Invalid places in the lists of teams."), L("Η θέση αδειάζει.", "The place is emptied.")],
    [v.clubDup + v.natDup, L("Το ίδιο πρόσωπο δύο φορές στην ίδια λίστα ομάδας.", "The same person twice in one list of a team."), L("Μένει μία φορά.", "One of them stays.")],
    [v.prefStaffBad + v.prefClubBad, L("Αγαπημένα ή αντιπαθή (πρόσωπα, σύλλογοι) που δεν υπάρχουν.", "Favourites or dislikes (people, clubs) that do not exist."), L("Η θέση αδειάζει.", "The place is emptied.")],
    [v.prefStaffDup + v.prefClubDup, L("Το ίδιο αγαπημένο ή αντιπαθές δύο φορές.", "The same favourite or dislike twice."), L("Μένει μία φορά.", "One of them stays.")],
  ]);
  const shifted = (v.shifts as any[]).map((s): Row => [s.moved, s.field === "official.city"
    ? L("Πόλεις διαιτητών που έχουν μετακινηθεί σε λάθος πόλη.", "Cities of referees that moved to the wrong city.") : L("Δεύτερα γήπεδα συλλόγων που έχουν μετακινηθεί σε λάθος γήπεδο.", "Second stadiums of clubs that moved to the wrong stadium."),
    L("Η βάση του παιχνιδιού είχε χαλάσει από διαγραφή σε παλιό CM Database Builder (έως 2.9). Δεν διορθώνεται μέσα στο save.", "The database of this game was damaged by a deletion in an old CM Database Builder (up to 2.9). It cannot be repaired inside the save.")]);
  const reports = show([
    [needed.length, L("Σύνδεσμοι σε κάτι που δεν υπάρχει, αλλά είναι απαραίτητοι.", "Links to something that does not exist, but that the record needs."), L("Κλικ στο όνομα και διάλεξε το σωστό, όπου υπάρχει κουτάκι.", "Click the name and choose the right one, where there is a box for it."), needed],
    [wrong.length, L("Εθνική ομάδα στη θέση συλλόγου, ή το αντίθετο.", "A national team in the place of a club, or the other way round."), L("Το save δεν λέει ποιο είναι το σωστό.", "The save does not say which one is right."), wrong],
    [unknown.length, L("Συμβόλαια ή οικονομικά για κάτι που δεν υπάρχει.", "Contracts or finances of something that does not exist."), L("Δεν ξέρουμε τι κάνει το παιχνίδι με αυτά, γι' αυτό δεν τα αλλάζουμε.", "We do not know what the game does with them, so they are not changed."), unknown],
    [v.noPlaceFull, L("Άνθρωποι που λείπουν από τη λίστα του συλλόγου τους, αλλά η λίστα είναι γεμάτη.", "People missing from their club's list, but the list is full."), L("Άδειασε πρώτα μια θέση μέσα στο παιχνίδι.", "Free a place in the game first.")],
    ...shifted,
  ]);
  const table = (rows: Row[]) => {
    const t = document.createElement("div");
    for (const [n, what, then, list] of rows) {
      const r = html(`<div class="vrow"><b class="vcount">${n}</b><div><div>${esc(what)}</div><div class="hint">${esc(then)}</div></div></div>`);
      if (list) {
        const det = document.createElement("details"); det.innerHTML = `<summary>${L("Δες ποια", "Show Them")}</summary>`;
        det.addEventListener("toggle", () => { if (det.open && det.children.length === 1) det.appendChild(validateLinks(list)); });
        r.lastElementChild!.appendChild(det);
      }
      t.appendChild(r);
    }
    return t;
  };
  const row = document.createElement("div"); row.className = "presets";
  if (v.fixes) row.append(btn(L(`Διόρθωση (${v.fixes})`, `Fix (${v.fixes})`), async () => {
    try {
      const n = await call("validateFix", L("Validate: διόρθωση", "Validate: fix"));
      toast(L(`Διορθώθηκαν ${n}. Πάτα Αποθήκευση για να γραφτούν στο save. Αναίρεση με Ctrl+Z.`, `${n} fixed. Press Save to write them to the save. Undo with Ctrl+Z.`));
    } catch (e: any) { toast(L("Η διόρθωση δεν έγινε: ", "Not fixed: ") + e.message, true); }
    await refresh();
  }, "primary"));
  row.append(btn(L("Κλείσιμο", "Close"), closeModal));
  d.append(html(v.fixes
    ? `<div class="msg warn">${L(`Βρέθηκαν <b>${v.fixes}</b> πράγματα που διορθώνονται. Πάτα <b>Διόρθωση</b> και μετά <b>Αποθήκευση</b>. Μέχρι την αποθήκευση το αρχείο δεν αλλάζει, και με Ctrl+Z τα παίρνεις πίσω.`, `Found <b>${v.fixes}</b> things that can be fixed. Press <b>Fix</b> and then <b>Save</b>. The file does not change until you save, and Ctrl+Z takes it back.`)}</div>`
    : reports.length ? `<div class="msg ok">${L("Δεν υπάρχει κάτι που να διορθώνεται αυτόματα. Δες παρακάτω τι βρέθηκε.", "There is nothing to fix automatically. See below what was found.")}</div>`
      : `<div class="msg ok">${L("Όλα καλά. Δεν βρέθηκε κανένα πρόβλημα στο save.", "All good. No problem was found in this save.")}</div>`), row);
  if (fixes.length) d.append(box(L("Διορθώνονται με το κουμπί", "Fixed By The Button"), table(fixes)));
  if (reports.length) d.append(box(L("Μόνο για να το ξέρεις", "Only For Your Information"), table(reports)));
  const line = (a: string, b: string | number) => `<tr><td>${esc(a)}</td><td>${b}</td></tr>`;
  const more = document.createElement("details"); more.className = "vmore";
  more.innerHTML = `<summary>${L("Τι ελέγχθηκε", "What Was Checked")}</summary><table><tbody>
    ${line(L("Σύλλογοι / εθνικές ομάδες", "Clubs / national teams"), `${v.clubs} / ${v.nationalTeams}`)}
    ${line(L("Εγγραφές με αγαπημένα και αντιπαθή", "Records of favourites and dislikes"), v.prefs)}
    ${line(L("Θέσεις ανά σύλλογο", "Places per club"), L("ρόστερ 50, προπονητές 5, scouts 7, φυσιοθεραπευτές 3, διευθυντές 3, πρόεδρος / μάνατζερ / βοηθός 1", "squad 50, coaches 5, scouts 7, physios 3, directors 3, chairman / manager / assistant 1"))}
    ${line(L("Γεμάτες λίστες συλλόγων (φυσιολογικό)", "Full lists of clubs (normal)"), v.fullLists)}
    ${line(L("Εικονικοί παίκτες του παιχνιδιού (φυσιολογικό, δεν πειράζονται)", "The game's own virtual players (normal, left alone)"), v.virtual)}
    ${line(L("Παίκτες στο ρόστερ άλλου συλλόγου (συχνά φυσιολογικό)", "Players in another club's squad (often normal)"), v.wrongClub)}
    ${line(L("Σύνδεσμοι", "Links"), L("ονόματα, έθνη, σύλλογοι, γήπεδα, πόλεις, χρώματα, διοργανώσεις, διαιτητές, βραβεία, ιστορικό διοργανώσεων, συμβόλαια, οικονομικά", "names, nations, clubs, stadiums, cities, colours, competitions, referees, awards, competition history, contracts, finances"))}
  </tbody></table>`;
  d.append(more);
  return d;
}

function helpView(): HTMLElement {
  const d = document.createElement("div");
  d.className = "help";
  d.innerHTML = `<h1>${L("Πώς δουλεύει", "How it works")}</h1>` + card("", html(`<div>${L(`
    <h3>1. Άνοιξε ένα save</h3><p>Αρχείο → Άνοιγμα save (Ctrl+O), ή σύρε το .sav στο παράθυρο. Ανοίγουν και συμπιεσμένα saves.</p>
    <h3>2. Η λίστα αριστερά</h3><p><b>Παίκτες / προσωπικό</b>: γράψε όνομα και Enter. <b>Σύλλογοι</b>: διάλεξε σύλλογο και η λίστα δείχνει το ρόστερ του (Squad &amp; Staff List). Κλικ σε πρόσωπο για να το ανοίξεις.</p>
    <h3>3. Οι καρτέλες</h3><p><b>Staff Details</b>: στοιχεία, εθνικότητες, θέσεις, εντολές (Edit Club, Edit Nation, αντιγραφή/επικόλληση attributes, CSV). <b>Attributes 1</b>: Player (1-20 και raw, τα κρυφά σκιασμένα, Max All / Min All / Random CA / Random PA), Non-Player, Playing Condition. <b>Attributes 2</b>: αγαπημένα / αντιπαθή, mental. <b>Contract</b>: συμβόλαιο, ρήτρες, λίστα μεταγραφών, ανανέωση, Unhappiness, Loan. <b>Referees</b>, <b>Competitions</b>.</p>
    <h3>4. Άλλαξε τιμές</h3><p>Γράψε στο κουτάκι και Enter ή κλικ αλλού. Μια πορτοκαλί τελεία δείχνει ό,τι άλλαξε.</p>
    <h3>5. Πολλοί μαζί</h3><p>Custom Command (Ctrl+B): διάλεξε εντολές και σε ποιους (σύλλογος, εθνικότητα, όλο το save, ή μόνο το τρέχον πρόσωπο).</p>
    <h3>5β. Τραυματίες, τιμωρίες, shortlist</h3><p>Λίστα > Τραυματίες (F7): όλοι οι τραυματίες, Θεραπεία ενός ή όλων. Λίστα > Τιμωρίες (F9): όλοι οι τιμωρημένοι, Διαγραφή για έναν ή για όλους. Εργαλεία: άνοιγμα / αποθήκευση shortlist (.pls) και «στη shortlist» για το τρέχον πρόσωπο. Η shortlist φαίνεται αριστερά (Shortlist, F8) και το Custom Command μπορεί να τρέξει πάνω της.</p>
    <h3>6. Έλεγχος του save</h3><p>Εργαλεία > Έλεγχος και διόρθωση save: βρίσκει συνδέσμους σε πρόσωπα, συλλόγους, γήπεδα κ.λπ. που δεν υπάρχουν, και ανθρώπους που λείπουν από τη λίστα του συλλόγου τους. Ένα κουμπί διορθώνει ό,τι διορθώνεται.</p>
    <h3>7. Αποθήκευσε</h3><p>Αποθήκευση (Ctrl+S). Μέχρι τότε το αρχείο δεν αλλάζει· το παλιό κρατιέται ως αντίγραφο. Αναίρεση: Ctrl+Z.</p>`, `
    <h3>1. Open a save</h3><p>File → Open save (Ctrl+O), or drop the .sav on the window. Compressed saves open too.</p>
    <h3>2. The list on the left</h3><p><b>Players/Staff</b>: type a name and press Enter. <b>Clubs</b>: choose a club and the list shows its squad (Squad &amp; Staff List). Click a person to open them.</p>
    <h3>3. The tabs</h3><p><b>Staff Details</b>: details, nationalities, positions, commands (Edit Club, Edit Nation, copy/paste attributes, CSV). <b>Attributes 1</b>: Player (1-20 and raw, hidden ones shaded, Max All / Min All / Random CA / Random PA), Non-Player, Playing Condition. <b>Attributes 2</b>: likes / dislikes, mental. <b>Contract</b>: contract, clauses, transfer list, re-sign, Unhappiness, Loan. <b>Referees</b>, <b>Competitions</b>.</p>
    <h3>4. Change values</h3><p>Type in a box and press Enter or click elsewhere. An orange dot marks what changed.</p>
    <h3>5. Many at once</h3><p>Custom Command (Ctrl+B): choose commands and on whom (a club, a nationality, the whole save, or only the current person).</p>
    <h3>5b. Injuries, suspensions, shortlist</h3><p>List > Injuries (F7): everyone injured, Heal one or all. List > Suspensions (F9): everyone suspended, Remove for one or all. Tools: open / save a shortlist (.pls) and "add to shortlist" for the current person. The shortlist shows on the left (Shortlist, F8) and Custom Command can run on it.</p>
    <h3>6. Check the save</h3><p>Tools > Check And Fix Save: finds links to people, clubs, stadiums and so on that do not exist, and people missing from their club's list. One button fixes what can be fixed.</p>
    <h3>7. Save</h3><p>Save (Ctrl+S). Until then the file does not change; the old one is kept as a backup. Undo: Ctrl+Z.</p>`)}</div>`)).outerHTML;
  return d;
}

// ---------------------------------------------------------------- start
async function start(): Promise<void> {
  S.version = await cm.version();
  S.settings = await call("settings");
  S.lang = S.settings.lang === "el" ? "el" : "en";
  document.documentElement.lang = S.lang;
  document.documentElement.dataset.theme = S.settings.theme === "light" ? "light" : "dark";
  document.addEventListener("keydown", (e) => {
    if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); goBack(); }
    if (e.key === "Escape" && S.modal && !document.querySelector(".askwrap")) { e.preventDefault(); closeModal(); }
  });
  cm.onMenu(onMenu);
  // for the UI checks (scripts drive the window through these)
  (window as any).cmse = { onMenu, openFile, selectPerson, showTab, openModal, closeModal, setListMode, showSquad, pick, go, S, renderAll };
  cm.onAsk(async (q) => cm.answer(q.id, await askChoice(q.message, q.detail, q.buttons, q.defaultId, q.cancelId, q.type)));
  cm.onDrop((p) => { if (/\.sav$/i.test(p)) void openFile(p); else toast(L("Σύρε ένα αρχείο .sav.", "Drop a .sav file."), true); });
  cm.onOpenFile((p) => void openFile(p));
  await renderAll();
}
void start();
function aboutView(): HTMLElement {
  const d = document.createElement("div");
  d.innerHTML = `<div class="head"><img class="biglogo" src="icon.png" alt=""><div><h1>CM Save Editor</h1><div class="meta"><span>${L("Έκδοση", "Version")} ${esc(S.version)}</span></div></div></div>`;
  d.appendChild(card("", html(`<p>${L("Επεξεργασία saved games του Championship Manager 01/02 και του CM 01/02 Bosman Edition. Χρησιμοποιεί το schema.json του Bosman Edition για τη μορφή του save.",
    "Edits Championship Manager 01/02 and CM 01/02 Bosman Edition saved games. Uses the Bosman Edition schema.json for the save layout.")}</p>`)));
  const op = html(`<div><p>${L("Ελεύθερο λογισμικό ανοιχτού κώδικα (άδεια MIT): ο καθένας μπορεί να πάρει τον κώδικα.", "Free and open source software (MIT license): everyone can take the code.")}<br><a href="#" class="link" id="aboutRepo">github.com/Executor21/CM-Save-Editor</a></p><p class="sub">© 2026 Executor21</p></div>`);
  op.querySelector("#aboutRepo")!.addEventListener("click", (ev) => { ev.preventDefault(); void cm.url("https://github.com/Executor21/CM-Save-Editor"); });
  d.appendChild(card("", op));
  return d;
}
// ---------------------------------------------------------------- changes
async function changesView(): Promise<HTMLElement> {
  const list: any[] = await call("changes");
  const d = document.createElement("div");
  d.innerHTML = `<h1>${L("Αλλαγές που δεν αποθηκεύτηκαν", "Unsaved changes")}</h1><p class="sub">${L(
    "Ό,τι διαφέρει από το αρχείο στον δίσκο. Γράφονται όλα μαζί με την Αποθήκευση.", "Everything that differs from the file on disk. All are written together when you Save.")}</p>`;
  if (!list.length) { d.appendChild(html(`<div class="msg ok">${L("Καμία αλλαγή.", "No changes.")}</div>`)); return d; }
  const t = html(`<table><thead><tr><th>${L("Ποιος", "Who")}</th><th>${L("Πεδίο", "Field")}</th><th>${L("Ήταν", "Was")}</th><th></th><th>${L("Γίνεται", "Becomes")}</th><th></th></tr></thead><tbody></tbody></table>`);
  const tb = t.querySelector("tbody")!;
  for (const c of list) {
    const tr = document.createElement("tr");
    const lk = LINK_FIELD[`${c.t}.${c.field}`] ?? (FIELD[c.field] ? undefined : LINK_FIELD[c.field]);
    const fname = lk ? capital(c.field === "clubs" ? L("ομάδα", "team") : T(LINK[lk])) : POS[c.field] ?? (c.t === "player" && !FIELD[c.field] ? attrTitle(c.field) : title(c.field));
    tr.innerHTML = `<td><a class="link">${esc(c.who.name)}</a></td><td>${esc(fname)}${c.index !== undefined && c.index !== null && c.index !== "" ? ` ${Number(c.index) + 1}` : ""}${c.t === "contract" ? ` <span class="small">(${L("συμβόλαιο", "contract")})</span>` : c.t === "finance" ? ` <span class="small">(${L("οικονομικά", "finances")})</span>` : c.t === "stadium" ? ` <span class="small">(${L("γήπεδο", "stadium")})</span>` : ""}</td><td class="old">${esc(c.from)}</td><td class="arrow">→</td><td class="new">${esc(c.to)}</td><td></td>`;
    (tr.querySelector("a") as HTMLElement).onclick = () => { if (c.who.row >= 0) go(c.who.kind === "comp" ? { kind: "comp", row: c.who.row, ck: c.who.ck } : { kind: c.who.kind, row: c.who.row } as View); };
    tr.lastElementChild!.appendChild(btn(L("Επαναφορά", "Revert"), async () => { await call("revert", [c.key]); await refresh(); }, "small"));
    tb.appendChild(tr);
  }
  const row = document.createElement("div"); row.className = "row"; row.style.marginTop = "14px";
  row.append(
    btn(L(`Αποθήκευση (${list.length})`, `Save (${list.length})`), () => doSave(false), "primary"),
    btn(L("Αποθήκευση ως…", "Save as…"), () => doSave(true)),
    btn(L("Επαναφορά όλων", "Revert all"), revertAll, "danger"),
  );
  d.append(card("", t, row));
  return d;
}
