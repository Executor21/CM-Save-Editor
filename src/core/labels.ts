/*
 * Texts shared by the main process and the window: jobs, contract types, squad status, clauses.
 * Each text is [Greek, English].
 */
export type Txt = [string, string];

/** staff club_job / national_job (cm0102.exe table 0x52daa0; names as CM Database Tool and the game screens) */
export const JOBS: Record<number, Txt> = {
  0: ["Χωρίς ρόλο", "No job"],
  1: ["Πρόεδρος", "Chairman"],
  2: ["Διευθυντής", "Director"],
  3: ["Διευθυντής", "Director"],
  4: ["Διευθυντής", "Director"],
  5: ["Προπονητής (manager)", "Manager"],
  6: ["Βοηθός προπονητή", "Assistant Manager"],
  7: ["Προπονητής εφεδρικών", "Reserve Team Manager"],
  8: ["Προπονητής (coach)", "Coach"],
  9: ["Σκάουτερ", "Scout"],
  10: ["Φυσιοθεραπευτής", "Physio"],
  11: ["Παίκτης", "Player"],
  12: ["Παίκτης/Manager", "Player/Manager"],
  13: ["Παίκτης/Βοηθός", "Player/Assistant Manager"],
  14: ["Παίκτης/Εφεδρικών", "Player/Reserve Manager"],
  15: ["Παίκτης/Coach", "Player/Coach"],
};

/** contract type_and_flags, bits 0-5 (schema.json record contract) */
export const CONTRACT_TYPES: Record<number, Txt> = {
  1: ["Μηνιαίο (rolling)", "Rolling (monthly)"],
  2: ["Κανονικό", "Normal"],
  3: ["Έληξε", "Expired"],
  4: ["Ελεύθερος", "Free"],
  5: ["Δοκιμαστικό", "Trial"],
  6: ["Δανεισμός", "Loan"],
};

/** contract squad_status_and_fluency, high 4 bits */
export const SQUAD_STATUS: Txt[] = [
  ["Κανένα", "None"],
  ["Αναντικατάστατος", "Indispensable To The Club"],
  ["Βασικός", "Important First Team Player"],
  ["Rotation", "Used In A Squad Rotation System"],
  ["Αναπληρωματικός", "Backup For The First Team"],
  ["Ελπίδα για το μέλλον", "Hot Prospect For The Future"],
  ["Καλός νέος παίκτης", "Decent Young Player"],
  ["Δεν τον χρειάζεται ο σύλλογος", "Not Needed By The Club"],
];

/** clause bytes of a contract: 0 none, 1 in the contract, 2 triggered */
export const CLAUSES: [string, Txt][] = [
  ["clause_minimum_fee", ["Ελάχιστο ποσό αποδέσμευσης", "Minimum fee release"]],
  ["clause_relegation", ["Αποδέσμευση σε υποβιβασμό", "Relegation release"]],
  ["clause_non_promotion", ["Αποδέσμευση αν δεν ανέβει", "Non-promotion release"]],
  ["clause_non_playing", ["Αποδέσμευση αν δεν παίζει", "Non-playing release"]],
  ["clause_manager_job", ["Αποδέσμευση για θέση manager", "Manager job release"]],
];
export const CLAUSE_STATE: Txt[] = [["Όχι", "No"], ["Ναι", "Yes"], ["Ενεργοποιήθηκε", "Triggered"]];
