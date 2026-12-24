/*
 * Positions of a player from the position and side ratings (1-20; 15 or more means the player can play there).
 * The text follows CM Scout (CMFunctions.pas): "D/DM RC", "Defender/Defensive Midfielder (Right/Central)".
 * Field names are those of schema.json's player record.
 */
export interface PositionRatings {
  goalkeeper: number; sweeper: number; defender: number; defensive_midfielder: number; midfielder: number;
  attacking_midfielder: number; attacker: number; wing_back: number; right_side: number; left_side: number; centre: number; free_role: number;
}

export const POSITION_FIELDS: (keyof PositionRatings)[] = [
  "goalkeeper", "sweeper", "defender", "defensive_midfielder", "midfielder", "attacking_midfielder", "attacker", "wing_back",
  "right_side", "left_side", "centre", "free_role",
];

/** a rating of 15 or more: the player can play there */
export const NATURAL = 15;

function parts(p: PositionRatings, long: boolean): string[] {
  const ok = (v: number) => v >= NATURAL;
  const out: string[] = [];
  if (ok(p.goalkeeper)) out.push(long ? "Goalkeeper" : "GK");
  if (ok(p.sweeper)) out.push(long ? "Sweeper" : "SW");
  if (ok(p.defender)) out.push(long ? "Defender" : "D");
  if (ok(p.defensive_midfielder)) out.push(long ? "Defensive Midfielder" : "DM");
  if (ok(p.midfielder) && !ok(p.defensive_midfielder) && !ok(p.attacking_midfielder)) out.push(long ? "Midfielder" : "M");
  const amRule = !ok(p.defensive_midfielder) && (!ok(p.attacker) || ok(p.midfielder));
  if ((ok(p.attacking_midfielder) && amRule) || (ok(p.wing_back) && amRule)) out.push(long ? "Attacking Midfielder" : "AM");
  if (ok(p.attacker)) {
    const fwd = ok(p.attacking_midfielder) || ok(p.left_side) || ok(p.right_side) || ok(p.free_role);
    out.push(fwd ? (long ? "Forward" : "F") : (long ? "Striker" : "S"));
  }
  return out;
}

/** "GK", "D/DM RC", "AM/F LC" */
export function shortPosition(p: PositionRatings): string {
  let r = parts(p, false).join("/");
  if (p.goalkeeper < NATURAL) {
    let sides = "";
    if (p.right_side >= NATURAL) sides += "R";
    if (p.left_side >= NATURAL) sides += "L";
    if (p.centre >= NATURAL) sides += "C";
    r = `${r} ${sides}`;
  }
  return r;
}

/** "Goalkeeper", "Defender/Defensive Midfielder (Right/Central)" */
export function fullPosition(p: PositionRatings): string {
  let r = parts(p, true).join("/");
  if (p.goalkeeper < NATURAL) {
    const s: string[] = [];
    if (p.right_side >= NATURAL) s.push("Right");
    if (p.left_side >= NATURAL) s.push("Left");
    if (p.centre >= NATURAL) s.push("Central");
    r += ` (${s.join("/")})`;
  }
  return r;
}

/** The position ratings of a row of a player table */
export function positionRatingsOf(get: (field: string) => number): PositionRatings {
  const o = {} as PositionRatings;
  for (const f of POSITION_FIELDS) o[f] = get(f);
  return o;
}
