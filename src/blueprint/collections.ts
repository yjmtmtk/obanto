import { record, type Problem } from "./fields.ts";
import { approverShape, asksIn, type Check, checksShape, fieldsShape, kindOf, NAME } from "./shape.ts";
import { DAY, duration } from "../common/time.ts";
import { type Collection, type Data, isComputed, isExpression, isFound, isSystemField, type ReadLimits } from "../common/types.ts";

const INDEX_MAX = 8;
/** The same for the fields of similar. */
const SIMILAR_MAX = 5;

/** Whether the collections of a blueprint are written as they may be. What its expressions say comes later, see expressions(). */
export function collections(check: Check) {
  const { bp, bad, shape, entries } = check;
  for (const [name, value] of entries("collections", bp.collections, NAME)) {
    const at = `collections.${name}`;
    if (!shape(at, value, {
      label: "string", description: "string", fields: "object", rules: "array", unique: "array", noOverlap: "array", sort: "string", title: "string", index: "array", single: "boolean", lock: "object", ask: "object", approver: "string", faceId: "boolean", keepFiles: "string", search: "boolean", similar: "array", reads: "any", erase: "object",
    }, ["fields"])) continue;
    const c = value as unknown as Collection;
    if (c.ask && shape(`${at}.ask`, c.ask, { create: "any", update: "any", delete: "any" }))
      for (const [verb, ask] of Object.entries(c.ask)) if (ask !== true && typeof ask !== "string") bad(`${at}.ask.${verb}`, "must be true or an expression");
    approverShape(check, at, c.approver, !!c.ask || Object.values(bp.roles ?? {}).some((r) => Object.values((r?.can?.[name] ?? {}) as Data).some(asksIn)));
    fieldsShape(check, `${at}.fields`, c.fields, "collection");
    readsShape(check, `${at}.reads`, c);
    if (c.erase !== undefined) eraseShape(check, `${at}.erase`, c);
    checksShape(check, `${at}.rules`, c.rules);
    lockShape(check, `${at}.lock`, name, c);
    uniqueShape(check, `${at}.unique`, c);
    noOverlapShape(check, `${at}.noOverlap`, c);
    indexShape(check, `${at}.index`, c);
    similarShape(check, `${at}.similar`, c);
    const named = c.title === undefined ? undefined : Object.hasOwn(c.fields, c.title) ? c.fields[c.title]! : null;
    if (named === null) bad(`${at}.title`, `there is no field ${c.title}`);
    else if ( named && named.type !== "text" && (named.type !== "ref" || named.multiple)) bad(`${at}.title`, "must be a text field of this collection, or a ref to one record");
    for (const key of (c.sort ?? "").split(",").filter(Boolean)) {
      const field = key.trim().replace(/^-/, "");
      if (!c.fields[field] && !isSystemField(field)) bad(`${at}.sort`, `there is no field ${field}`);
    }
  }
}

function readsShape({ bp, bad, shape }: Check, at: string, c: Collection) {
  if (c.reads !== undefined && (c.reads as unknown) !== true && shape(at, c.reads, { limit: "any", tell: "number", keep: "string" })) {
    const { limit, tell, keep } = c.reads as ReadLimits;
    const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 1;
    if (limit !== undefined && !count(limit)) {
      if (!limit || typeof limit !== "object" || Array.isArray(limit) || !Object.values(limit).every(count)) bad(`${at}.limit`, 'is how many different records a day, such as 300, or by role: { "*": 300, "banto": 2000 }');
      else for (const role of Object.keys(limit)) if (role !== "*" && role !== "banto" && (role === "public" || !Object.hasOwn(bp.roles ?? {}, role))) bad(`${at}.limit.${role}`, role === "owner" ? "the owner in person is never stopped. For their AI, use banto" : role === "public" ? "what visitors read is open to all, and is not counted" : "there is no such role");
    }
    if (tell !== undefined && !count(tell)) bad(`${at}.tell`, "is a whole number, 1 or more");
    if (keep !== undefined && !((duration(keep) ?? 0) >= DAY)) bad(`${at}.keep`, "is written like 365d, at least 1d");
  }
}

function eraseShape({ bp, bad, shape }: Check, at: string, c: Collection) {
  const rule = c.erase!;
  if (!shape(at, c.erase, { when: "string", wait: "string", fields: "array", instead: "object", deleted: "string" })) return;
  if (rule.when === undefined && rule.deleted === undefined) bad(at, `needs when, a condition such as "leftOn < add(today(), -60, 'months')", or deleted, such as "30d", for records that were deleted`);
  for (const key of ["wait", "deleted"] as const) if (rule[key] !== undefined && !((duration(rule[key]) ?? 0) >= DAY)) bad(`${at}.${key}`, "is written like 30d, at least 1d");
  for (const key of ["wait", "fields"] as const) if (rule[key] !== undefined && rule.when === undefined) bad(`${at}.${key}`, "goes with when");
  if (rule.when !== undefined && c.single && !rule.fields) bad(at, "would erase the only record. Name the fields to empty in fields");
  if (rule.instead !== undefined && !rule.fields) bad(`${at}.instead`, "goes with fields");
  if (!Array.isArray(rule.fields)) return;
  if (!rule.fields.length) bad(`${at}.fields`, "names no field. Leave it out to erase whole records");
  const alone = (f: string) => c.fields[f]!.unique || (Array.isArray(c.unique) && c.unique.some((u) => ((Array.isArray(u) ? u : u?.fields) ?? []).includes(f)));
  const instead = (kindOf(rule.instead) === "object" ? rule.instead : {}) as Data;
  for (const f of rule.fields) {
    const field = Object.hasOwn(c.fields, f) ? c.fields[f] : undefined;
    if (!field) bad(`${at}.fields`, `there is no field ${f}`);
    else if (isComputed(field) || isFound(field)) bad(`${at}.fields`, `${f} is written by nobody. Name the fields it comes from`);
    else if (field.required && !Object.hasOwn(instead, f)) bad(`${at}.fields`, `${f} is required, so it cannot be empty. Say what stands there afterwards: "instead": { "${f}": "(erased)" }`);
  }
  for (const [f, value] of Object.entries(instead)) {
    const path = `${at}.instead.${f}`;
    const field = Object.hasOwn(c.fields, f) ? c.fields[f] : undefined;
    if (!rule.fields.includes(f) || !field) bad(path, "goes with a field named in fields");
    else if (isExpression(value)) bad(path, "is a fixed value. An expression could bring back what is to go");
    else if (["ref", "member", "file"].includes(field.type)) bad(path, `a ${field.type} can only be emptied`);
    else if (alone(f)) bad(path, "is unique, so several records cannot have the same value there. Let it be emptied");
    else {
      const found: Problem[] = [];
      const kept = record({ v: field }, { v: value }, { zone: bp.timezone ?? "UTC" }, found);
      if (found[0]) bad(path, found[0].message);
      else instead[f] = kept.v;
    }
  }
}

function lockShape({ bp, bad, shape }: Check, at: string, name: string, c: Collection) {
  if (c.lock && shape(at, c.lock, { when: "string", with: "array", except: "array", message: "string" }, ["when"])) {
    // What belongs to it may in turn have what belongs to that: the orders of a bill, and the lines of those orders.
    const inside = new Set([name, ...(c.lock.with ?? []).map((w) => String(w).split(".")[0]!)]);
    c.lock.with?.forEach((w, i) => {
      const [from, via, ...more] = String(w).split(".") as [string, string];
      const other = Object.hasOwn(bp.collections, from) ? bp.collections[from]?.fields : undefined;
      const field = other && Object.hasOwn(other, via ?? "") ? other[via] : undefined;
      if (more.length || field?.type !== "ref" || field.multiple || !inside.has(field.to)) bad(`${at}.with[${i}]`, `must be a collection and its ref to ${[...inside].join(" or ")}, such as "orders.bill"`);
    });
    c.lock.except?.forEach((f, i) => {
      const field = Object.hasOwn(c.fields, f) ? c.fields[f] : undefined;
      if (!field || isComputed(field) || isFound(field)) bad(`${at}.except[${i}]`, field ? "is written by nobody. Name fields that people write" : `there is no field ${f}`);
    });
  }
}

function uniqueShape({ bad, shape }: Check, at: string, c: Collection) {
  c.unique?.forEach((entry, i) => {
    if (!Array.isArray(entry) && !shape(`${at}[${i}]`, entry, { fields: "array", where: "string", message: "string" }, ["fields"])) return;
    const set = Array.isArray(entry) ? entry : entry.fields;
    if (!Array.isArray(set) || !set.length || set.some((f) => !c.fields[f] || isComputed(c.fields[f]!)))
      bad(`${at}[${i}]`, "must be an array of this collection's field names, or { fields, where, message }");
  });
}

function noOverlapShape({ bp, bad, shape }: Check, at: string, c: Collection) {
  if (Array.isArray(c.noOverlap)) c.noOverlap.forEach((rule, i) => {
    const path = `${at}[${i}]`;
    if (!shape(path, rule, { by: "array", from: "string", to: "string", where: "string", message: "string", max: "any", amount: "string", closed: "object" }, ["from", "to", "message"])) return;
    if (rule.by?.some((f) => !c.fields[f] || isComputed(c.fields[f]!) || "multiple" in c.fields[f]! && c.fields[f].multiple)) bad(`${path}.by`, "must be an array of this collection's field names, with one value each");
    const [from, to] = [c.fields[rule.from]?.type, c.fields[rule.to]?.type];
    if ((to !== "formula" && from !== to) || (from !== "date" && from !== "datetime")) bad(path, `from (${rule.from}) must be a stored date or datetime field, not a formula, so that what is in the way is found at once. to (${rule.to}) is a field of the same type, or a formula that gives one. If the time stands in another record, such as the job, give from a default that takes it, such as =job.startsAt, and a when on that record that moves it along`);
    else if (rule.from === rule.to) bad(`${path}.to`, `must be another field than from: what ends as it starts takes no time. For one a day, use "unique": [["${[...(rule.by ?? []), rule.from].join('", "')}"]]`);
    if (rule.max !== undefined) {
      if (typeof rule.max !== "string" && !(typeof rule.max === "number" && rule.max >= 0)) bad(`${path}.max`, "must be a number or an expression, such as kind.count");
      if (to === "formula") bad(`${path}.to`, "must be a stored field with max, so that a busy calendar stays fast. Give that field a default such as =add(startsAt, minutes, 'minutes')");
    }
    if (rule.closed && shape(`${path}.closed`, rule.closed, { in: "string", from: "string", to: "string", message: "string" }, ["in", "from"])) {
      const other = bp.collections[rule.closed.in]?.fields;
      const types = [rule.closed.from, rule.closed.to].filter((n) => n !== undefined).map((n) => other?.[n]?.type);
      if (!other) bad(`${path}.closed.in`, `there is no collection "${rule.closed.in}"`);
      else if (types.some((t) => t !== types[0] || (t !== "date" && (t !== "datetime" || from === "date")))) bad(`${path}.closed`, from === "date" ? "from and to must be date fields there, because days are booked here" : "from and to must both be date fields, or both datetime fields, of that collection");
      else if (types[0] === "datetime" && !rule.closed.to) bad(`${path}.closed.to`, "is required with times. Only days can do without");
    }
    if (rule.amount !== undefined && (rule.max === undefined || c.fields[rule.amount]?.type !== "number")) bad(`${path}.amount`, "must be a number field of this collection, and goes with max");
  });
}

function indexShape({ bad }: Check, at: string, c: Collection) {
  if ((c.index?.length ?? 0) > INDEX_MAX) bad(at, `takes up to ${INDEX_MAX}, because each makes every change a little slower`);
  c.index?.forEach((set, i) => {
    const plain = (f: unknown) => {
      const field = typeof f === "string" ? f.replace(/^-/, "") : "";
      const def = Object.hasOwn(c.fields, field) ? c.fields[field] : undefined;
      return def ? !isComputed(def) && !["markdown", "json", "list"].includes(def.type) && !("multiple" in def && def.multiple) : isSystemField(field);
    };
    if (!Array.isArray(set) || !set.length || set.length > 6 || !set.every(plain) || new Set(set.map((f) => f.replace(/^-/, ""))).size < set.length)
      bad(`${at}[${i}]`, 'must be up to 6 stored fields with one value each: first those compared with ==, then the order, such as ["group", "-price"]');
  });
}

function similarShape({ bad }: Check, at: string, c: Collection) {
  c.similar?.forEach((name, i) => {
    if (typeof name !== "string" || !Object.hasOwn(c.fields, name) || c.fields[name]!.type !== "text") bad(`${at}[${i}]`, "must be a text field of this collection");
    else if (c.similar!.indexOf(name) < i) bad(`${at}[${i}]`, `names ${name} twice`);
  });
  if ((c.similar?.length ?? 0) > SIMILAR_MAX) bad(at, `takes up to ${SIMILAR_MAX}, because each makes every change a little slower`);
}
