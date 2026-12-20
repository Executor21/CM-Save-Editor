/*
 * CM scout lists (.pls) of the game: a shortlist (File > Shortlist in the game's player screens) that holds players by their
 * staff id and names. The layout and the compatibility fix are those of CM Scout (src/core/pls.js there, a port of Scout 2.00's
 * TScoutList.WriteList + CMScout_PLSFixer32), so a list written here loads in the game as one written by CM Scout does.
 *
 *   0x000  6   signature 9E 4A 02 00, then 01 01 (the fix changes 01 04 into 01 01)
 *   0x006..0x16B  names and flags, all zero after the fix
 *   0x16F  4   player count N
 *   0x173  N * 45  { int32 firstNameId, secondNameId, commonNameId, staffId; 8 bytes date; 20 bytes; 0xFF }
 *   end-186 186 trailer (flags, defaults)
 */
export const PLS_HEADER = 0x173, PLS_RECORD = 45, PLS_TRAILER = 186, PLS_COUNT_AT = 0x16f;
const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)));
const TRAILER_END = hex("8100141484a8aa4410000000000000000000800000000000ffffffffff01ffffffffff0005010101010101010101010101010101010101010101010101010101010101011414141414141414141414141414141414141414141414141414141414141400000101010101010101010101011414141414141414141414140000000000000000000000000000000000000000000000000000000000000000000000008100000004000000ffff00000000010001fffffffff2fffff2");
const TRAILER_INTERESTED = hex("810014148428ab4410000000000000000000800000000000ffffffffff01ffffffffff0005010101010101010101010101010101010101010101010101010101010101011414141414141414141414141414141414141414141414141414141414141400000101010101010101010101011414141414141414141414140000000000000000000000000000000000000000000000000000000000000000000000008100000004000000ffff00000000010001fffffffff2fffff2");

export interface PlsPerson { staffId: number; firstId: number; secondId: number; commonId: number; born?: { day: number; year: number; leap: number } }

/** A list for the game: every person with his staff id and the ids of his three names (-1: none) */
export function writePls(people: PlsPerson[], interested = false): Uint8Array {
  const n = people.length;
  const out = new Uint8Array(PLS_HEADER + n * PLS_RECORD + PLS_TRAILER);
  const dv = new DataView(out.buffer);
  out.set([0x9e, 0x4a, 0x02, 0x00, 0x01, 0x01], 0);
  out[0x16b] = 0xfa;   // the one byte of Scout's fixed header that the fix leaves (7E 68 00 00 are cleared, FA 00 00 00 stay)
  dv.setInt32(PLS_COUNT_AT, n, true);
  let o = PLS_HEADER;
  for (const p of people) {
    dv.setInt32(o, p.firstId, true); dv.setInt32(o + 4, p.secondId, true); dv.setInt32(o + 8, p.commonId, true); dv.setInt32(o + 12, p.staffId, true);
    // the date of birth (day of year, year, leap) as CM Scout writes it; bytes 24.. hold day 205 of 2001 and zeros, as after its PLSFixer
    if (p.born) { dv.setUint16(o + 16, p.born.day & 0xffff, true); dv.setUint16(o + 18, p.born.year & 0xffff, true); dv.setInt32(o + 20, p.born.leap | 0, true); }
    out.set([0xcd, 0x00, 0xd1, 0x07], o + 24);
    out[o + 44] = 0xff;
    o += PLS_RECORD;
  }
  const tail = out.length - PLS_TRAILER;
  out.set(interested ? TRAILER_INTERESTED : TRAILER_END, tail);
  out[tail + 170] = 0;
  return out;
}

/** The people of a list file (any .pls the game or CM Scout wrote). Throws when the file is not a scout list. */
export function readPls(bytes: Uint8Array): PlsPerson[] {
  if (bytes.length < PLS_HEADER + PLS_TRAILER) throw new Error("not a CM scout list (file too small)");
  const sig = [0x9e, 0x4a, 0x02, 0x00];
  for (let i = 0; i < 4; i++) if (bytes[i] !== sig[i]) throw new Error("not a CM scout list (wrong signature)");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const n = dv.getUint32(PLS_COUNT_AT, true);
  if (n >= 0x80000000 || bytes.length !== PLS_HEADER + n * PLS_RECORD + PLS_TRAILER) throw new Error("not a CM scout list (the size does not fit the player count)");
  const out: PlsPerson[] = [];
  for (let i = 0, o = PLS_HEADER; i < n; i++, o += PLS_RECORD) {
    out.push({ firstId: dv.getInt32(o, true), secondId: dv.getInt32(o + 4, true), commonId: dv.getInt32(o + 8, true), staffId: dv.getInt32(o + 12, true) });
  }
  return out;
}
