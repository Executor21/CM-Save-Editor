/*
 * Player attributes on the 1-20 scale.
 *
 * In a save, 18 attribute bytes of a player are s8 and relative to the player's OWN current ability
 * (schema.json tables.player.save.ratings; cm0102.exe 0x538bc0, 0x543540, 0x544380):
 *   x = 10 + 0.05 * (2 * raw + a),  rating = trunc(clamp((x + 0.1 x^2) / 3 + 0.5, 1, 20))
 * a is the current ability, or a tenth of it ("scaled") for some fields of a goalkeeper: crossing, dribbling,
 * finishing, marking, movement and vision when the goalkeeper rating is 20; handling and reflexes when it is below 15
 * (that is, for every outfield player). All numbers come from schema.json, so a later schema changes them.
 * One on ones, penalties and throw ins are never shown by the original game: their rule is the schema's inference.
 * The other attributes are stored as the rating itself (and in a database all of them are, 0 meaning random).
 */
import { RatingRule, Schema, ratingRule } from "../schema";
import { CMError } from "../errors";

export interface RatingContext { currentAbility: number; goalkeeper: number }

function rule(r: Schema | RatingRule): RatingRule {
  const x = "schema_version" in r ? ratingRule(r as Schema) : (r as RatingRule);
  if (!x) throw new CMError("schema.json has no rating rule", "schema_bad");
  return x;
}

/** The fields stored relative to the current ability in a save */
export function relativeFields(r: Schema | RatingRule): string[] { return rule(r).fields.map((f) => f.name); }
export function isRelativeField(r: Schema | RatingRule, field: string): boolean { return rule(r).fields.some((f) => f.name === field); }

/** true when the field uses a tenth of the ability for this player */
export function isScaled(r: Schema | RatingRule, field: string, goalkeeper: number): boolean {
  const f = rule(r).fields.find((x) => x.name === field);
  const w = f?.scaled_when;
  if (!w) return false;
  if (w.equals !== undefined && goalkeeper === w.equals) return true;
  if (w.below !== undefined && goalkeeper < w.below) return true;
  return false;
}

/** The rating of a raw byte with the ability term `a` (the current ability, or its scaled form) */
export function ratingFromRaw(r: Schema | RatingRule, raw: number, a: number): number {
  const R = rule(r);
  if (R.type === "s8" && raw > 127) raw -= 256;   // a byte read as u8
  const x = R.base + R.scale * (R.raw_factor * raw + a);
  let v = (x + R.square * x * x) * R.times + R.add;
  v = Math.min(Math.max(v, R.min), R.max);
  return Math.trunc(v);
}

/** The ability term of a field for this player */
export function abilityTerm(r: Schema | RatingRule, field: string, p: RatingContext): number {
  return isScaled(r, field, p.goalkeeper) ? p.currentAbility * rule(r).scaled_ability : p.currentAbility;
}

/** The 1-20 rating of a save's attribute byte as the game shows it. A field not stored relative is returned as it is. */
export function playerRating(r: Schema | RatingRule, field: string, raw: number, p: RatingContext): number {
  if (!isRelativeField(r, field)) return raw;
  return ratingFromRaw(r, raw, abilityTerm(r, field, p));
}

/**
 * The raw s8 byte that shows `rating` for this player, for an editor: the middle of the bytes that give that rating.
 * Returns null when no byte gives it (a very high or very low current ability can put a rating out of reach).
 */
export function rawForRating(r: Schema | RatingRule, field: string, rating: number, p: RatingContext): number | null {
  if (!isRelativeField(r, field)) return rating;
  const a = abilityTerm(r, field, p);
  let lo: number | null = null, hi: number | null = null;
  for (let raw = -128; raw <= 127; raw++) {
    if (ratingFromRaw(r, raw, a) === rating) { if (lo === null) lo = raw; hi = raw; }
  }
  return lo === null ? null : Math.round((lo + hi!) / 2);
}

/** The lowest and highest rating a field can show for this player */
export function ratingRange(r: Schema | RatingRule, field: string, p: RatingContext): [number, number] {
  if (!isRelativeField(r, field)) return [rule(r).min, rule(r).max];
  const a = abilityTerm(r, field, p);
  return [ratingFromRaw(r, -128, a), ratingFromRaw(r, 127, a)];
}
