import { type Problem, record } from "./fields.ts";
import { type Blueprint, type Data, type Field, type Grant, isComputed, isExpression, isFound, isSystemField } from "./types.ts";

export const NAME = /^[a-z][a-z0-9_]{0,39}$/;
export const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

type Shape = Record<string, "string" | "boolean" | "number" | "object" | "array" | "any">;
const COMMON: Shape = {
  type: "string", label: "string", description: "string", required: "boolean", default: "any",
  unique: "boolean", locked: "boolean",
};
const FIELD_SHAPES: Record<Field["type"], Shape> = {
  text: { maxLength: "number", pattern: "string" },
  markdown: { maxLength: "number", pattern: "string" },
  number: { integer: "boolean", min: "number", max: "number" },
  boolean: {}, date: {}, datetime: {}, json: {},
  select: { options: "array", labels: "object", multiple: "boolean" },
  ref: { to: "string", multiple: "boolean", match: "string", sort: "string", make: "boolean" },
  member: { multiple: "boolean" },
  file: { accept: "array", multiple: "boolean" },
  list: { fields: "object" },
  formula: { expr: "string" },
  rollup: { from: "string", via: "string", op: "string", field: "string", where: "string" },
};

export const kindOf = (value: unknown) =>
  Array.isArray(value) ? "array" : value === null ? "null" : typeof value;

/** Whether a part of a blueprint has the settings it may have. It writes down every mistake and goes on. */
export function shapes(problems: Problem[]) {
  const bad = (field: string, message: string) => void problems.push({ field, message });

  function shape(at: string, value: unknown, allowed: Shape, need: string[] = []): value is Data {
    if (kindOf(value) !== "object") {
      bad(at || "blueprint", "must be an object");
      return false;
    }
    let ok = true;
    const data = value as Data;
    for (const [key, v] of Object.entries(data)) {
      const want = Object.hasOwn(allowed, key) ? allowed[key] : undefined;
      if (!want) {
        bad(at ? `${at}.${key}` : key, `there is no such setting (you can use: ${Object.keys(allowed).join(", ")})`);
        ok = false;
      } else if (want !== "any" && kindOf(v) !== want) {
        bad(at ? `${at}.${key}` : key, `must be ${want}${want === "array" && typeof v === "string" ? `, such as ${JSON.stringify([v])}` : ""}`);
        ok = false;
      }
    }
    for (const key of need)
      if (data[key] === undefined) {
        bad(at ? `${at}.${key}` : key, "is required");
        ok = false;
      }
    return ok;
  }
  const entries = (at: string, value: unknown, pattern: RegExp): [string, unknown][] => {
    if (value === undefined) return [];
    if (kindOf(value) !== "object") {
      bad(at, "must be an object");
      return [];
    }
    return Object.entries(value as Data).filter(([name]) => {
      if (pattern.test(name)) return true;
      bad(`${at}.${name}`, `names start with a ${pattern === NAME ? "lowercase letter and use lowercase letters" : "letter and use letters"}, digits and _, up to 40 characters. Put the display name in label`);
      return false;
    });
  };
  return { bad, shape, entries };
}

/** What every check of a part is given. had is the blueprint before this one. */
export interface Check extends ReturnType<typeof shapes> { bp: Blueprint; had?: Blueprint }

export function fieldsShape(check: Check, at: string, fields: unknown, where: "collection" | "input" | "list") {
  const { bp, bad, shape, entries } = check;
  for (const [name, value] of entries(at, fields, FIELD_NAME)) {
    const path = `${at}.${name}`;
    if (/^(and|or|not|in|true|false|null)$/.test(name)) {
      bad(path, "is a word used in expressions, so a field cannot have this name");
      continue;
    }
    if (where === "input" && ["id", "version", "reason", "requestId", "preview", "gives"].includes(name)) {
      bad(path, "every action already takes an argument with this name");
      continue;
    }
    if (where === "collection" && isSystemField(name)) {
      bad(path, "Obanto adds a field with this name to every record");
      continue;
    }
    const type = (value as Data | null)?.type as Field["type"];
    if (typeof type !== "string" || !Object.hasOwn(FIELD_SHAPES, type)) {
      bad(`${path}.type`, `must be one of ${Object.keys(FIELD_SHAPES).join(" / ")}`);
      continue;
    }
    if (!shape(path, value, { ...COMMON, ...FIELD_SHAPES[type] })) continue;
    const field = value as unknown as Field;
    if (where !== "collection" && (isComputed(field) || field.unique || field.locked))
      bad(path, "formula, rollup, unique and locked only work on fields of a collection");
    if (isComputed(field) && (field.required || field.unique || field.locked || field.default !== undefined))
      bad(path, "a computed field cannot be required, unique or locked, or have a default");
    if (field.type === "select" && (!field.options?.length || field.options.some((o) => typeof o !== "string")))
      bad(`${path}.options`, "needs at least one option, as text");
    if (field.type === "select" && Object.entries(field.labels ?? {}).some(([o, l]) => !field.options?.includes(o) || typeof l !== "string"))
      bad(`${path}.labels`, "must map options to their display names");
    if ((field.type === "ref" && !bp.collections[field.to]) || (field.type === "rollup" && !bp.collections[field.from]))
      bad(path, `there is no collection "${field.type === "ref" ? field.to : field.from}"`);
    if (field.type === "formula" && !field.expr) bad(`${path}.expr`, "is required");
    if (field.type === "ref" && field.match === undefined) for (const key of ["sort", "make"] as const) if (field[key] !== undefined) bad(`${path}.${key}`, "goes with match");
    if (isFound(field)) {
      if (where !== "collection") bad(`${path}.match`, "only works in the fields of a collection");
      if (!field.match.trim()) bad(`${path}.match`, "is empty. Say which record of to it is, such as \"customer == this.customer\"");
      for (const key of ["multiple", "default", "required"] as const) if (field[key] !== undefined) bad(`${path}.${key}`, key === "required" ? `does not go with match, which finds nothing when nothing fits. Refuse that with a rule: { "check": "${name} != null", "message": "…" }` : `does not go with match, because nobody writes this field${key === "default" ? ". For a first value that people may change, use default without match" : ""}`);
    }
    if (field.type === "list") {
      if (where === "list") bad(path, "a list cannot contain a list");
      else fieldsShape(check, `${path}.fields`, field.fields ?? null, "list");
    }
    if ("pattern" in field && field.pattern) {
      try {
        if (field.pattern.length > 200) throw new Error();
        new RegExp(field.pattern, "u");
      } catch {
        bad(`${path}.pattern`, "must be a regular expression of up to 200 characters");
      }
    }
    if (field.default !== undefined && !isExpression(field.default)) {
      const found: Problem[] = [];
      record({ v: { ...field, required: false } as Field }, { v: field.default }, { zone: bp.timezone ?? "UTC" }, found);
      if (found[0]) bad(`${path}.default`, found[0].message);
    }
  }
}

export function checksShape({ bad, shape }: Check, at: string, list: unknown) {
  if (list === undefined) return;
  if (!Array.isArray(list)) return bad(at, "must be an array");
  list.forEach((c, i) => shape(`${at}[${i}]`, c, { check: "string", message: "string" }, ["check", "message"]));
}

/** Whether a grant has a person asked. */
export const asksIn = (p: unknown) => p === "ask" || !!(p as Grant | undefined)?.ask;

export function approverShape({ bad }: Check, at: string, approver: string | undefined, asked: boolean) {
  if (approver === undefined) return;
  if (!isExpression(approver) && !/^[a-z0-9][a-z0-9_-]*$/.test(approver)) bad(`${at}.approver`, `is the id of a member, a role, or an expression that gives an id, such as "=${/^[\w.]+$/.test(approver) ? approver : "target.team.head"}"`);
  if (!asked) bad(`${at}.approver`, "goes with ask. Without one, nobody is asked");
}

/** An action on a record needs to know which. */
export function targeted({ bp, bad }: Check, at: string, run: string, id: string | undefined, own?: string[]) {
  const action = bp.actions?.[run];
  if (!action) bad(`${at}.run`, "there is no such action");
  else if (!action.on && id !== undefined) bad(`${at}.id`, `is not allowed, because ${run} does not work on a record`);
  else if (action.on && id === undefined && !own?.every((c) => c === action.on)) bad(`${at}.id`, `is required: which record of ${action.on}, such as "=customer"`);
  if (id !== undefined && !isExpression(id)) bad(`${at}.id`, 'is an expression and starts with "="');
}
