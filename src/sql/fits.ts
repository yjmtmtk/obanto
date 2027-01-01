import { CHOICES, CONDITIONS, COMPUTED_DEPTH, fieldAt, kindOf, type Node, parse, type Var, YES_NO } from "./expr.ts";
import type { Blueprint, Field } from "../common/types.ts";

/**
 * Whether what stands together in an expression can mean anything. SQLite compares and computes whatever it gets: a number is never '3', a text is above
 * every number, and a name counts as 0. So a rule can be accepted and then never do what it says. Whatever is wrong for every record, whatever they hold,
 * is refused here, where somebody still reads the answer. What is in use already goes on as it was.
 */

/** What a value is, as far as the blueprint tells before looking at any value. */
type Sort =
  | { is: "number" | "yes or no" | "time" }
  /** options are all it can say, form is how it is always written. digits is text that also counts as a number, such as the year. most is how many characters it can have. */
  | { is: "text"; options?: string[]; form?: string; digits?: true; most?: number }
  /** The id of a record in this collection, or of something else. */
  | { is: "id"; of?: string }
  /** Several values of one sort, or lines with fields of their own. */
  | { is: "list"; each: Sort | null };

interface Place { blueprint: Blueprint; collection: string | undefined; vars: Record<string, Var> }
/** Kept as text in the database. */
const TEXTS = new Set(["text", "id", "time"]);
const OF_TIME = new Set(["date", "time", "month", "year", "weekday", "add", "days"]);
const OF_TEXT = new Set(["lower", "upper", "trim", "replace", "startsWith", "last", "fold"]);
const FORMS: Record<string, string> = { year: "2026", month: "2026-01", time: "09:30" };
const known = new WeakMap<Blueprint, Map<string, Sort | null>>();

function sortOfField(field: Field, at: string | undefined, name: string, bp: Blueprint, depth: number): Sort | null {
  if ("multiple" in field && field.multiple) return { is: "list", each: sortOfField({ ...field, multiple: false } as Field, at, name, bp, depth) };
  switch (field.type) {
    case "text": case "markdown": return { is: "text" };
    case "number": return { is: "number" };
    case "boolean": return { is: "yes or no" };
    case "date": case "datetime": return { is: "time" };
    case "select": return { is: "text", ...(field.options.length ? { options: field.options } : {}) };
    case "ref": return { is: "id", of: field.to };
    case "member": case "file": return { is: "id" };
    case "list": return { is: "list", each: null };
    case "json": return null;
  }
  // Computed ones are worked out once, however often they are named.
  const all = known.get(bp) ?? new Map<string, Sort | null>();
  known.set(bp, all);
  const key = `${at}.${name}`;
  if (all.has(key)) return all.get(key)!;
  if (depth > COMPUTED_DEPTH) return null;
  let sort: Sort | null = { is: "number" };
  if (field.type === "formula") sort = sortOf(parse(field.expr), { blueprint: bp, collection: at, vars: {} }, depth + 1);
  else if (field.op === "min" || field.op === "max") sort = field.field ? sortOf(parse(field.field), { blueprint: bp, collection: field.from, vars: {} }, depth + 1) : null;
  if (!depth) all.set(key, sort);
  return sort;
}

function sortOf(n: Node, place: Place, depth = 0): Sort | null {
  const { blueprint, collection, vars } = place;
  switch (n.t) {
    case "lit": return typeof n.v === "number" ? { is: "number" } : typeof n.v === "boolean" ? { is: "yes or no" } : n.v === null ? null : { is: "text", options: [n.v] };
    case "list": return null;
    case "unary": return { is: n.op === "not" ? "yes or no" : "number" };
    case "binary": return CONDITIONS.has(n.op) ? { is: "yes or no" } : { is: n.op === "&" ? "text" : "number" };
    case "path": {
      const { field, at, name } = fieldAt(n.path, blueprint, collection, vars);
      if (field) return sortOfField(field, at, name, blueprint, depth);
      if (!at) return null;
      return name === "id" ? { is: "id", of: at } : name === "version" ? { is: "number" } : /By$/.test(name) ? { is: "id" } : /At$/.test(name) ? { is: "time" } : null;
    }
  }
  if (YES_NO.has(n.name)) return { is: "yes or no" };
  if (["weekday", "days", "len", "abs", "round", "floor"].includes(n.name)) return { is: "number" };
  if (["now", "today", "date", "add"].includes(n.name)) return { is: "time" };
  if (Object.hasOwn(FORMS, n.name)) return { is: "text", form: FORMS[n.name]!, ...(n.name === "year" ? { digits: true } : {}) };
  if (n.name === "last" && n.args[1]?.t === "lit") return { is: "text", most: Number(n.args[1].v) };
  if (["lower", "upper", "trim", "replace", "last", "fold"].includes(n.name)) return { is: "text" };
  if (!CHOICES.has(n.name)) return null;
  // One of several values is known only where all of them are alike. A time is said by the others.
  if (kindOf(n, blueprint, collection, vars, depth)?.startsWith("date")) return { is: "time" };
  const from = (n.name === "if" ? n.args.slice(1) : n.args).filter((a) => a.t !== "lit" || a.v !== null).map((a) => sortOf(a, place, depth));
  const [first] = from;
  if (!first || from.some((s) => s?.is !== first.is)) return null;
  if (first.is !== "text") return first.is === "id" || first.is === "list" ? null : first;
  return from.every((s) => s?.is === "text" && s.options) ? { is: "text", options: from.flatMap((s) => (s as { options: string[] }).options) } : { is: "text" };
}

const written = (n: Node): string =>
  n.t === "path" ? n.path.join(".") : n.t === "lit" ? (typeof n.v === "string" ? `'${n.v}'` : String(n.v)) : n.t === "call" ? `${n.name}(${n.args.map(written).join(", ")})` : "what stands there";
const named = (sort: Sort) => ({ number: "a number", "yes or no": "yes or no", time: "a time", text: "text", id: "the id of something", list: "a list" })[sort.is];

/** Throws, by broken, when a part of an expression can never do what it says. condition is set where yes or no is asked for. summed is set where it is added up. closed is set where the options of a field are all there is to compare with. */
export function assertFits(node: Node, place: Place, how: { condition: boolean; closed: boolean; summed: boolean }, broken: (why: string, hint?: string) => never): void {
  const sort = (n: Node) => sortOf(n, place);
  const is = (n: Node, ...sorts: Sort["is"][]) => sorts.includes(sort(n)?.is as Sort["is"]);

  function yesOrNo(n: Node) {
    const found = sort(n);
    if (!found || found.is === "number" || found.is === "yes or no") return;
    broken(`${written(n)} is ${named(found)}, not yes or no`, `To ask whether there is something, use not empty(${n.t === "path" ? written(n) : "…"}).`);
  }

  /** Whether two values can ever be the same, or one above the other. */
  function together(left: Node, right: Node, op: string) {
    const [a, b] = [sort(left), sort(right)];
    if (!a || !b) return;
    const list = a.is === "list" ? left : b.is === "list" ? right : null;
    if (list) {
      if (a.is === "list" && b.is === "list" && /^[=!]/.test(op)) {
        if (!a.each !== !b.each) broken(`${written(left)} and ${written(right)} are lists of something else, so only empty ones are the same`);
        return a.each && b.each ? same(left, a.each, right, b.each) : undefined;
      }
      const each = (a.is === "list" ? a : b as Sort & { is: "list" }).each;
      return broken(`${written(list)} is a list, so it cannot be compared with one value`, each ? `has(${written(list)}, value) tells whether a value is in it, len(${written(list)}) how many there are, empty(${written(list)}) whether there are none.` : `len(${written(list)}) tells how many lines there are, empty(${written(list)}) whether there are none.`);
    }
    for (const [x, y, n, m] of [[a, b, left, right], [b, a, right, left]] as const) {
      if (how.closed && x.is === "yes or no" && m.t === "lit" && typeof m.v === "number" && m.v !== 0 && m.v !== 1) broken(`${written(n)} is yes or no, never ${m.v}`, "Compare it with true or false.");
      if (how.closed && n.t === "call" && n.name === "weekday" && m.t === "lit" && typeof m.v === "number" && /^[=!]/.test(op) && ![1, 2, 3, 4, 5, 6, 7].includes(m.v)) broken(`${written(n)} is never ${m.v}`, "1 is Monday, 7 is Sunday.");
      if (!TEXTS.has(x.is) || meant(n, place, m) !== n || meant(m, place, n) !== m) continue;
      if (y.is !== "number" && y.is !== "yes or no") continue;
      const said = n.t === "lit" ? String(n.v) : "";
      broken(`${written(m)} is ${named(y)} and ${written(n)} is ${named(x)}, so they cannot be compared`,
        n.t === "lit" ? (said === "" ? "For empty, use == null." : y.is === "yes or no" ? "Use true or false, without quotes." : undefined)
          : m.t === "lit" ? `Put it in quotes, such as '${(x.is === "text" && !x.digits && x.form) || String(m.v)}'.` : undefined);
    }
    same(left, a, right, b, /^[<>]/.test(op));
  }

  /** Whether two values that are both text in the database can ever be the same, or tell which one comes first. */
  function same(left: Node, a: Sort, right: Node, b: Sort, ordered = false) {
    for (const [n, x, m, y] of [[left, a, right, b], [right, b, left, a]] as const) {
      if (n.t === "lit") {
        // Whoever looks for something that is not there gets nothing, which is right.
        if (!how.closed || ordered || m.t === "lit" || typeof n.v !== "string") continue;
        if (n.v !== "" && y.is === "id" && y.of && !/^\w+_[0-9a-z]{21}$/.test(n.v)) broken(`${written(m)} is the id of a record of ${y.of}, never '${n.v}'`, m.t === "path" && m.path.at(-1) !== "id" ? `Follow it to a field, such as ${written(m)}.name.` : undefined);
        if (n.v === "" ? y.is === "id" || y.is === "time" || (y.is === "text" && (y.form || y.options)) : y.is === "text" && !mayBe(y, n.v))
          broken(`${written(m)} is never '${n.v}'`, n.v === "" ? "For empty, use == null." : y.is === "text" && y.options ? `It can be: ${y.options.slice(0, 50).join(", ")}` : y.is === "text" && y.most !== undefined ? `It has at most ${y.most} characters.` : `It is written like '${(y as { form: string }).form}'.`);
        continue;
      }
      if (m.t === "lit" || (x.is === "text" && !x.options && !x.form) || (y.is === "text" && !y.options && !y.form)) continue;
      // The options of a choice may be the names of members.
      const never = x.is === "id" ? (y.is === "id" ? !!x.of && !!y.of && x.of !== y.of : !!x.of || y.is === "time" || !!(y as { form?: string }).form)
        : x.is === "time" ? y.is === "text" && !(y.options?.some((o) => /^\d{4}-\d\d-\d\d/.test(o)))
        : x.is === "text" && y.is === "text" && !(x.options ? x.options.some((o) => mayBe(y, o)) : y.options ? y.options.some((o) => mayBe(x, o)) : x.form === y.form);
      // A day comes after the month before it, written the same way.
      if (never && !(ordered && dated(x) && dated(y))) broken(`${written(n)} is ${exactly(x)} and ${written(m)} ${exactly(y)}, so they are never the same${ordered ? " and neither comes first" : ""}`, x.is === "id" && y.is === "id" ? "Follow a reference to what they have in common, such as order.customer." : undefined);
    }
  }
  const dated = (sort: Sort) => sort.is === "time" || (sort.is === "text" && !!sort.form && sort.form !== FORMS.time);
  const mayBe = (sort: Sort & { is: "text" }, text: string) => (sort.most !== undefined ? [...text].length <= sort.most : sort.options ? sort.options.includes(text) : !sort.form || sort.form.replace(/\d/g, "0") === text.replace(/\d/g, "0"));
  const exactly = (sort: Sort) => (sort.is === "id" && sort.of ? `a record of ${sort.of}` : sort.is === "text" && sort.form ? `written like '${sort.form}'` : sort.is === "text" && sort.options ? `one of ${sort.options.slice(0, 20).join(", ")}` : named(sort));

  function inList(list: Node, item: Node) {
    const found = sort(list);
    if (!found) return;
    if (found.is === "list") {
      if (!found.each) return broken(`${written(list)} has lines with fields of their own, so no single value is in it`, "Records that others count, look up or compare are better in a collection of their own.");
      return within(list, found.each, item);
    }
    // A choice that took several before may still be asked for as if it did.
    if (found.is === "id" || (found.is === "text" && found.options)) return within(list, found, item);
    broken(`${written(list)} is ${named(found)}, not a list`, found.is === "text" ? `contains(${written(list)}, part) looks for a part of a text.` : "Compare it with ==.");
  }

  /** Whether something can be one of the values in a list, which are of this sort. */
  function within(list: Node, each: Sort, item: Node) {
    const one = sort(item);
    if (!one) return;
    if (!TEXTS.has(one.is)) broken(`${written(item)} is ${named(one)}, and ${written(list)} holds ${each.is === "id" ? "ids" : "text"}`, item.t === "lit" ? `Put it in quotes, such as '${String(item.v)}'.` : undefined);
    same(list, each, item, one);
  }

  function look(n: Node): void {
    if (n.t === "list") return n.items.forEach(look);
    if (n.t === "unary") {
      look(n.arg);
      return n.op === "not" ? yesOrNo(n.arg) : counts(n.arg, "-");
    }
    if (n.t === "call") {
      n.args.forEach(look);
      return fitsCall(n.name, n.args);
    }
    if (n.t !== "binary") return;
    look(n.left);
    look(n.right);
    if (n.op === "and" || n.op === "or") return yesOrNo(n.left), yesOrNo(n.right);
    if (n.op === "in") {
      if (is(n.left, "list")) return broken(`${written(n.left)} is a list, so it is not one of several values itself`, `Ask for each: has(${written(n.left)}, 'a') or has(${written(n.left)}, 'b').`);
      return n.right.t === "list" ? n.right.items.forEach((item) => together(n.left, item, "==")) : inList(n.right, n.left);
    }
    if (/^[=!<>]/.test(n.op)) return together(n.left, n.right, n.op);
    if (n.op !== "&") for (const side of [n.left, n.right]) counts(side, n.op);
  }

  /** Whether something can be computed with. A text field may hold a number, so only what adds to one is refused: that is meant to join. */
  function counts(n: Node, op: string) {
    const found = sort(n);
    if (!found || found.is === "number" || found.is === "yes or no" || (found.is === "text" && (found.digits || (op !== "+" && n.t !== "lit" && !found.form && (found.options?.some((o) => /^-?\d/.test(o)) ?? true))))) return;
    if (found.is === "time" && op !== "-") return;
    broken(`${written(n)} is ${named(found)}, which counts as nothing with ${op}`, found.is === "text" ? "To join texts, use &. A text that holds a number becomes one with * 1." : found.is === "list" ? `len(${written(n)}) is how many there are.` : undefined);
  }

  function fitsCall(name: string, args: Node[]) {
    const [first, second] = args as [Node | undefined, Node | undefined];
    if (!first) return;
    if (name === "if") return yesOrNo(first);
    if (name === "has") return second && inList(first, second);
    if (name === "min" || name === "max") return args.slice(1).forEach((a) => together(first, a, "<"));
    const found = sort(first);
    if (!found) return;
    const no = (hint?: string) => broken(`${name}() has no use for ${written(first)}, which is ${named(found)}`, hint);
    if (OF_TIME.has(name)) {
      for (const n of name === "days" ? args : [first]) if (is(n, "number", "yes or no", "id", "list")) broken(`${name}() takes a time, and ${written(n)} is ${named(sort(n)!)}`);
      if (name === "add" && second && (is(second, "time", "id", "list") || (second.t === "lit" && typeof second.v === "string"))) broken(`add() takes a number second, and ${written(second)} is ${named(sort(second)!)}`);
    } else if (OF_TEXT.has(name)) found.is === "list" && no();
    else if (["abs", "round", "floor"].includes(name)) (["time", "id", "list"].includes(found.is) || first.t === "lit" && found.is === "text") && no();
    else if (name === "contains" && found.is === "list" && found.each) no(`has(${written(first)}, value) tells whether a value is in it.`);
  }

  look(node);
  if (how.condition) yesOrNo(node);
  if (how.summed) counts(node, "+");
}

/**
 * What somebody means who writes '5' beside a number, 'true' beside yes or no, or 2026 beside a year: the same as in a field that takes one. Anything else
 * stays as it is written.
 */
export function meant(n: Node, place: Place, beside: Node): Node {
  if (n.t !== "lit" || beside.t === "lit" || (typeof n.v !== "string" && typeof n.v !== "number")) return n;
  if (typeof n.v === "string" && !/^(-?\d+(\.\d+)?|true|false)$/.test(n.v)) return n;
  const other = sortOf(beside, place);
  if (typeof n.v === "number") return other?.is === "text" && other.digits && /^\d{4}$/.test(String(n.v)) ? { t: "lit", v: String(n.v) } : n;
  if (n.v === "true" || n.v === "false") return other?.is === "yes or no" ? { t: "lit", v: n.v === "true" } : n;
  return other?.is === "number" ? { t: "lit", v: Number(n.v) } : n;
}

/** Whether a value is a list, so that its length is how many there are. null where only the value itself can tell, such as what another service sent. */
export function isList(n: Node, place: Place): boolean | null {
  if (n.t !== "path") return sortOf(n, place)?.is === "list";
  const { vars, blueprint, collection } = place;
  const sent = n.path.length === 1 ? !!vars.sent : Object.hasOwn(vars, n.path[0]!) && vars[n.path[0]!]!.kind === "sent";
  if (sent || fieldAt(n.path, blueprint, collection, vars).field?.type === "json") return null;
  return sortOf(n, place)?.is === "list";
}
