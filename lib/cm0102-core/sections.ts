/*
 * Sectioned save parts (schema.json save.sectioned_parts, e.g. contract.dat and scout_manager.dat): a row of
 * sections, read in order. A section is a value, a count and its records, a fixed number of records, or a group
 * that repeats (schema.json save.sectioned_parts_note).
 */
import { CMError } from "./errors";
import { Schema, Section, ScalarType, scalarSize, recordLayout, RecordLayout } from "./schema";
import { readValue } from "./table";
import { Table } from "./table";

export interface ParsedSection {
  name: string;
  /** byte offset of the section in the part (of its count, when it has one) */
  offset: number;
  /** for a value section: its value; for a counted section: the count */
  value?: number | bigint;
  /** records: their layout, the offset of the first and the number of rows */
  layout?: RecordLayout;
  recordsOffset?: number;
  rows?: number;
  /** a group: one list of sections per repeat */
  repeats?: ParsedSection[][];
  /** false for an optional section the part ends before, or a section whose if_field condition fails */
  present: boolean;
}

export interface ParsedPart { name: string; sections: ParsedSection[]; end: number }

function scalar(bytes: Uint8Array, at: number, t: ScalarType): number | bigint {
  return readValue(bytes, at, { type: t, size: scalarSize(t) }) as number | bigint;
}

/** Reads the layout of a sectioned part. Throws when the bytes do not match the sections exactly. */
export function parseSectionedPart(schema: Schema, partName: string, bytes: Uint8Array): ParsedPart {
  const def = schema.save.sectioned_parts?.[partName];
  if (!def) throw new CMError(`schema.json does not describe the part ${partName}`, "schema_part");
  let at = 0;
  const need = (n: number, what: string) => {
    if (at + n > bytes.length) throw new CMError(`${partName}: the part ends inside ${what} (byte ${at})`, "section_bad");
  };
  const fieldOf = (siblings: ParsedSection[], ref: string): number => {
    const [sec, field] = ref.split(".");
    const s = siblings.find((x) => x.name === sec);
    if (!s || !s.layout || s.recordsOffset === undefined || !s.rows) throw new CMError(`${partName}: ${ref} is not before its use`, "section_bad");
    const f = s.layout.byName.get(field);
    if (!f) throw new CMError(`${partName}: ${ref} is not a field`, "section_bad");
    return Number(readValue(bytes, s.recordsOffset + f.offset, f));
  };
  const readList = (sections: Section[]): ParsedSection[] => {
    const out: ParsedSection[] = [];
    for (const s of sections) {
      const p: ParsedSection = { name: s.name, offset: at, present: true };
      if (s.optional && at >= bytes.length) { p.present = false; out.push(p); continue; }
      if (s.if_field !== undefined && fieldOf(out, s.if_field) < (s.if_at_least ?? 0)) { p.present = false; out.push(p); continue; }
      if (s.value) {
        need(scalarSize(s.value), s.name);
        p.value = scalar(bytes, at, s.value);
        at += scalarSize(s.value);
      } else {
        let n: number;
        if (s.count) {
          need(scalarSize(s.count), s.name);
          p.value = scalar(bytes, at, s.count);
          n = Number(p.value);
          at += scalarSize(s.count);
        } else if (s.rows !== undefined) n = s.rows;
        else if (s.count_field) n = fieldOf(out, s.count_field);
        else throw new CMError(`${partName}: section ${s.name} has no count`, "section_bad");
        if (n < 0) throw new CMError(`${partName}: section ${s.name} has the count ${n}`, "section_bad");
        if (s.group) {
          p.repeats = [];
          for (let k = 0; k < n; k++) p.repeats.push(readList(s.group));
        } else if (s.record) {
          const L = recordLayout(schema, s.record);
          need(n * L.size, s.name);
          p.layout = L; p.recordsOffset = at; p.rows = n;
          at += n * L.size;
        }
      }
      out.push(p);
    }
    return out;
  };
  const sections = readList(def.sections);
  if (at !== bytes.length) throw new CMError(`${partName}: ${bytes.length - at} bytes after the last section`, "section_bad");
  return { name: partName, sections, end: at };
}

/** A table over the records of one section (edits change the part's bytes in place) */
export function sectionTable(part: ParsedPart, bytes: Uint8Array, section: ParsedSection | string, onChange?: () => void): Table {
  const s = typeof section === "string" ? part.sections.find((x) => x.name === section) : section;
  if (!s || !s.layout || s.recordsOffset === undefined || s.rows === undefined) throw new CMError(`${part.name}: no records in section ${String(typeof section === "string" ? section : section.name)}`, "section_bad");
  return new Table(`${part.name}:${s.name}`, s.layout, [{ name: part.name, bytes, offset: s.recordsOffset, rows: s.rows, onChange }]);
}
