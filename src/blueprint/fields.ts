import type { Entry, Say, Told } from "../common/errors.ts";
import { type Messages, tell, type Voice, voice } from "../common/messages.ts";
import { isDate, normalizeDateTime } from "../common/time.ts";
import { type Data, type Field, isFound } from "../common/types.ts";

export interface Problem {
  field: string;
  message: string;
  /** The same for whoever reads it in another language. */
  say?: Say;
}
/** Checks that need more than the value, such as other records and files, come from the caller. */
export interface Lookup {
  zone: string;
  record?: (collection: string, id: string) => boolean;
  member?: (id: string) => boolean;
  file?: (id: string, accept?: string[]) => Entry | null;
  /** Visitors of a site read these messages in their own language. Programs get English. */
  speak?: Voice;
}

const english = voice("en");
const typeName = (field: Field): Say => ({ entry: `type_${field.type}` });
/** What is wrong with a field. A program may hear it with other values than people, such as the codes of a choice. */
const wrong = (field: string, look: Lookup, entry: string, values: Record<string, Told> = {}, codes = values): Problem =>
  ({ field, message: tell({ entry, values: codes }, look.speak ?? english), say: { entry, values } });
const length = (text: string) => [...text].length;

/** A form can only send text. A number or a yes written in full means the same, and anything else is refused as before. */
const meant = (field: Field, value: unknown) => {
  if (typeof value !== "string") return value;
  if (field.type === "number" && /^-?\d{1,15}(\.\d{1,10})?$/.test(value)) return Number(value);
  if (field.type === "boolean" && (value === "true" || value === "false")) return value === "true";
  return value;
};

function one(field: Field, given: unknown, look: Lookup, path: string, out: Problem[]): unknown {
  const value = meant(field, given);
  const bad = (entry: keyof Messages, values?: Record<string, Told>, codes?: Record<string, Told>) => {
    out.push(wrong(path, look, entry, values, codes));
    return value;
  };
  const other = () => bad("mustBe", { type: typeName(field) });
  switch (field.type) {
    case "text":
    case "markdown": {
      if (typeof value !== "string") return other();
      if (value.includes("\0")) return bad("badCharacter");
      const max = field.maxLength ?? (field.type === "text" ? 2000 : 200_000);
      if (length(value) > max) return bad("tooLong", { max, n: length(value) });
      if (field.pattern && value && !new RegExp(`^(?:${field.pattern})$`, "u").test(value))
        return bad("badForm");
      return value;
    }
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) return other();
      if (field.integer && !Number.isSafeInteger(value)) return bad("whole_number");
      if (field.min !== undefined && value < field.min) return bad("atLeast", { n: field.min });
      if (field.max !== undefined && value > field.max) return bad("atMost", { n: field.max });
      return value;
    case "boolean":
      return typeof value === "boolean" ? value : other();
    case "date":
      return typeof value === "string" && isDate(value) ? value : other();
    case "datetime": {
      const at = typeof value === "string" ? normalizeDateTime(value, look.zone) : null;
      return at ?? other();
    }
    case "select":
      if (typeof value !== "string") return other();
      return field.options.includes(value) ? value : bad("oneOf", { options: field.options.map((o) => field.labels?.[o] ?? o).join(" / ") }, (look.speak ?? english).lang === "en" ? { options: field.options.join(" / ") } : undefined);
    case "ref":
      if (typeof value !== "string") return other();
      return !look.record || look.record(field.to, value)
        ? value
        : bad("noRecord", { collection: field.to, id: value });
    case "member":
      if (typeof value !== "string") return other();
      return !look.member || look.member(value) ? value : bad("noMember", { id: value });
    case "file": {
      if (typeof value !== "string") return other();
      const problem = look.file?.(value, field.accept);
      if (problem) out.push(wrong(path, look, problem.entry, problem.values));
      return value;
    }
    case "list": {
      if (!Array.isArray(value)) return other();
      if (value.length > 500) return bad("atMostItems", { n: 500 });
      return value.map((item, i) => {
        if (item === null || typeof item !== "object" || Array.isArray(item)) {
          out.push(wrong(`${path}[${i}]`, look, "mustBe", { type: { entry: "type_object" } }));
          return item;
        }
        return record(field.fields, item as Data, look, out, `${path}[${i}].`);
      });
    }
    case "json":
      if (JSON.stringify(value).length > 200_000) return bad("tooBig");
      return value;
    case "formula":
    case "rollup":
      return bad("isComputed");
  }
}

const isEmpty = (value: unknown) =>
  value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);

export function fieldValue(field: Field, value: unknown, look: Lookup, path: string, out: Problem[]): unknown {
  if (value === undefined || value === null) return null;
  if ("multiple" in field && field.multiple) {
    if (!Array.isArray(value)) {
      out.push(wrong(path, look, "mustBeList", { type: typeName(field) }));
      return value;
    }
    if (value.length > 200) out.push(wrong(path, look, "atMostItems", { n: 200 }));
    return [...new Set(value)].map((item, i) => one(field, item, look, `${path}[${i}]`, out));
  }
  return one(field, value, look, path, out);
}

/** Checks the values of one record and returns them in one form. Collects every problem in out instead of stopping at the first. */
export function record(
  fields: Record<string, Field>,
  data: Data,
  look: Lookup,
  out: Problem[],
  prefix = "",
  lookFor = (_name: string): Lookup => look,
): Data {
  const clean: Data = {};
  for (const [name, value] of Object.entries(data)) {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    if (!field)
      out.push(wrong(prefix + name, look, "noField", { fields: Object.keys(fields).join(", ") || { entry: "none" } }));
    else if (isFound(field)) out.push(wrong(prefix + name, look, "isFound"));
    else clean[name] = fieldValue(field, value, lookFor(name), prefix + name, out);
  }
  for (const [name, field] of Object.entries(fields)) {
    if (field.required && isEmpty(clean[name]) && !out.some((p) => p.field === prefix + name))
      out.push(wrong(prefix + name, look, "required"));
  }
  return clean;
}

/** Turns a value from SQLite back into the field's type. SQLite has neither booleans nor arrays. */
export function fromSql(field: Field | undefined, value: unknown): unknown {
  if (value === null || value === undefined || !field) return value ?? null;
  if (field.type === "boolean" && typeof value === "number") return value !== 0;
  const nested = field.type === "list" || field.type === "json" || ("multiple" in field && field.multiple);
  if (nested && typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

/** JSON Schema for the arguments of MCP tools. */
export function jsonSchema(field: Field): Record<string, unknown> {
  const description = [field.label, field.description].filter(Boolean).join(": ");
  const base = description ? { description } : {};
  const item = ((): Record<string, unknown> => {
    switch (field.type) {
      case "text":
      case "markdown":
        return {
          type: "string",
          ...(field.maxLength ? { maxLength: field.maxLength } : {}),
          ...(field.pattern ? { pattern: `^(?:${field.pattern})$` } : {}),
        };
      case "number":
        return {
          type: field.integer ? "integer" : "number",
          ...(field.min !== undefined ? { minimum: field.min } : {}),
          ...(field.max !== undefined ? { maximum: field.max } : {}),
        };
      case "boolean":
        return { type: "boolean" };
      case "date":
        return { type: "string", format: "date" };
      case "datetime":
        return { type: "string", format: "date-time" };
      case "select":
        return { type: "string", enum: field.options };
      case "ref":
        return { type: "string", description: `id of a record in ${field.to}` };
      case "member":
        return { type: "string", description: "id of a member" };
      case "file":
        return { type: "string", description: "id of a file" };
      case "list":
        return { type: "array", items: objectSchema(field.fields) };
      default:
        return {};
    }
  })();
  if ("multiple" in field && field.multiple) return { type: "array", items: item, ...base };
  return { ...item, ...(description && item.description ? { description: `${description} (${item.description})` } : base) };
}

function objectSchema(fields: Record<string, Field>): Record<string, unknown> {
  const required = Object.entries(fields)
    .filter(([, f]) => f.required && f.default === undefined)
    .map(([name]) => name);
  return {
    type: "object",
    properties: Object.fromEntries(Object.entries(fields).map(([name, f]) => [name, jsonSchema(f)])),
    ...(required.length ? { required } : {}),
    additionalProperties: false,
  };
}
