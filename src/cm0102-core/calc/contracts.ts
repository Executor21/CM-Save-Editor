/*
 * Texts of contract bytes (record "contract" of contract.dat), as CM Scout shows them (CMFunctions.pas).
 * type_and_flags: bit 0x80 part time, low 6 bits the type. transfer_status: bits 1 listed by club, 8 by request,
 * 2 for loan. squad_status_and_fluency: the high 4 bits are the squad status.
 */
export function contractTypeText(t: number): string {
  const prefix = (t & 0x80) !== 0 ? "Part Time" : "Full Time";
  const base = t & 0x3f;
  if (base === 0) return "Invalid";
  if (base === 1) return `${prefix} Monthly Contract`;
  if (base === 3 || base === 4) return "N/A";
  if (base === 5) return `${prefix} Trial Contract`;
  if (base === 6 || base === 7) return `${prefix} Loan Contract`;
  return `${prefix} Contract`;
}

export type TransferStatus = "listed_by_club" | "listed_by_request" | "listed_for_loan" | null;
export function transferStatus(s: number): TransferStatus {
  if (s & 1) return "listed_by_club";
  if (s & 8) return "listed_by_request";
  if (s & 2) return "listed_for_loan";
  return null;
}

export const SQUAD_STATUS_TEXT = [
  "Uncertain", "Indispensable To The Club", "Important First Team Player", "Used In A Squad Rotation System",
  "Backup For The First Team", "Hot Prospect For The Future", "Decent Young Player", "Not Needed By The Club", "On Trial",
];
const SQUAD_MASKS = [240, 224, 208, 192, 176, 160, 144, 128, 112];
/** Index into SQUAD_STATUS_TEXT, or -1 */
export function squadStatusIndex(s: number): number {
  for (let i = 0; i < SQUAD_MASKS.length; i++) if ((s & SQUAD_MASKS[i]) === 0) return i;
  return -1;
}
