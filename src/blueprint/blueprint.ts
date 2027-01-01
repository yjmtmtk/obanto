import { RECORDS_MIN, staysHere } from "../core/cold.ts";
import { JOURNAL_MIN } from "../core/stacks.ts";
import { ObantoError, fail } from "../common/errors.ts";
import { actorVar, compile, computeAll, daysOf, namesNobody, scope, type Scope, sentVar, type Var } from "../sql/expr.ts";
import { type Problem, record } from "./fields.ts";
import { parseLimit, writtenOut } from "./rights.ts";
import { type Check, FIELD_NAME, kindOf, NAME, shapes } from "./shape.ts";
import { collections } from "./collections.ts";
import { actions } from "./actions.ts";
import { roles } from "./roles.ts";
import { jobs, when } from "./triggers.ts";
import { apps, hooks, inbox } from "./outside.ts";
import { Params } from "../sql/sql.ts";
import { DAY, duration, HOUR, offsetMinutes } from "../common/time.ts";
import { checkLinks, linkScope } from "../core/links.ts";
import { eventOf, happenedVar, happens, kindOfWhen } from "../core/events.ts";
import { checkLocks } from "../core/locks.ts";
import { type Action, type Blueprint, type Collection, type Data, type Field, type Grant, isComputed, isExpression, isFound, type Trigger } from "../common/types.ts";

export const EMPTY: Blueprint = { name: "New workspace", collections: {} };

/**
 * A blueprint as it was stored, perhaps by an earlier version. What there is no more is left out here, so that nothing else has to know that it ever was:
 * entries of when about something that does not happen any more, such as member.join, invite of a role, both until 0.60, shortcuts of a role until 0.35, and plugins until 0.34. gone hears what that was.
 */
export function stored(body: unknown, gone: (path: string) => void = () => {}): Blueprint {
  const bp = JSON.parse(String(body)) as Blueprint;
  for (const [name, { on }] of Object.entries(bp.when ?? {}))
    if (![on].flat().every((event) => happens(bp, event))) {
      delete bp.when![name];
      gone(`when.${name}`);
    }
  for (const [at, of, key] of [["", bp, "plugins"], ...Object.entries(bp.roles ?? {}).flatMap(([name, role]) => ["invite", "shortcuts"].map((key) => [`roles.${name}.`, role, key]))] as [string, Data, string][])
    if (Object.hasOwn(of, key)) {
      delete of[key];
      gone(`${at}${key}`);
    }
  return writtenOut(bp);
}

/**
 * Checks a blueprint. Returns every mistake at once, because one at a time costs an AI many round trips.
 * Expressions are compiled to SQL here, so unknown names and typos are found before anything runs.
 */
export function validate(input: unknown): Blueprint {
  const problems: Problem[] = [];
  const { bad, shape, entries } = shapes(problems);
  shape("", input, {
    name: "string", description: "string", timezone: "string", collections: "object",
    actions: "object", roles: "object", hooks: "object", jobs: "object", when: "object", inbox: "object", apps: "object", agentLimit: "string", session: "string", sessionMax: "string", invitations: "string", connections: "string", keepFiles: "string", archive: "object",
  }, ["name", "collections"]);
  if (kindOf((input as Data | null)?.collections) !== "object") throwProblems(problems);
  const bp = structuredClone(input) as unknown as Blueprint;
  try {
    offsetMinutes(new Date(), bp.timezone ?? "UTC");
  } catch {
    bad("timezone", `there is no time zone "${bp.timezone}" (such as Asia/Tokyo)`);
    bp.timezone = "UTC";
  }

  // Everything below looks into them.
  const before = problems.length;
  for (const [name, c] of Object.entries(bp.collections)) for (const [what, part] of [["", c], [".fields", c?.fields]] as const) if (kindOf(part) !== "object") { bad(`collections.${name}${what}`, "must be an object"); break; }
  if (problems.length > before) throwProblems(problems);

  // A name that is not there is not there, also when it is one that every object has, such as toString.
  for (const map of [bp.collections, bp.actions, bp.roles, ...Object.values(bp.collections).map((c) => c.fields)]) if (kindOf(map) === "object") Object.setPrototypeOf(map, null);
  // Each writes down what is wrong with its part, in this order.
  try {
    parts({ bp, bad, shape, entries });
  } catch (e) {
    // Where a part has another shape than it may have, what looks into it later can only stumble. What is wrong is written down by then.
    if (e instanceof ObantoError || !problems.length) throw e;
  }
  // Compiling expressions over a broken shape would only list follow-on mistakes.
  if (problems.length) throwProblems(problems);
  expressions(bp, bad);
  if (problems.length) throwProblems(problems);
  return bp;
}

function parts(check: Check) {
  const { bp, bad, shape, entries } = check;
  collections(check);
  actions(check);
  roles(check);
  for (const [at, value] of [["keepFiles", bp.keepFiles], ...Object.entries(bp.collections).map(([n, c]) => [`collections.${n}.keepFiles`, c?.keepFiles])] as [string, unknown][])
    if (typeof value === "string" && !(keepMs(value) >= DAY)) bad(at, "is written like 90d, at least 1d, or forever");
  if (bp.archive !== undefined && shape("archive", bp.archive, { journal: "string", records: "object" }) && bp.archive.journal !== undefined && !((duration(bp.archive.journal) ?? 0) >= JOURNAL_MIN))
    bad("archive.journal", "is written like 365d, at least 90d");
  for (const [name, value] of entries("archive.records", bp.archive?.records, NAME)) {
    const at = `archive.records.${name}`;
    if (!shape(at, value, { after: "string", when: "string" }, ["after"])) continue;
    if (!((duration((value as { after: string }).after) ?? 0) >= RECORDS_MIN)) bad(`${at}.after`, "is written like 90d, at least 30d");
  }
  for (const key of ["session", "sessionMax"] as const) {
    const ms = typeof bp[key] === "string" ? duration(bp[key]) : 0;
    if (ms === null || ms < 0 || ms > SESSION_MAX_MS) bad(key, "is written like 8h, from 0m to 7d");
  }
  if (typeof bp.invitations === "string" && !(invitedMs(bp.invitations) >= HOUR && invitedMs(bp.invitations) <= INVITED_MAX_MS)) bad("invitations", "is written like 7d, from 1h to 90d");
  if (typeof bp.connections === "string" && !(connectedMs(bp.connections) >= DAY)) bad("connections", "is written like 90d, at least 1d, or forever");
  if (typeof bp.agentLimit === "string" && !parseLimit(bp.agentLimit)) bad("agentLimit", "is written like 1000/hour (second minute hour day)");
  hooks(check);
  jobs(check);
  when(check);
  inbox(check);
  apps(check);
}

const throwProblems = (problems: Problem[]): never =>
  fail("invalid", `The blueprint has ${problems.length} ${problems.length === 1 ? "mistake" : "mistakes"}`, "Fix every place in details, then send it again.", problems);

/** Names become part of SQL. Everything else in a blueprint from elsewhere can wait until someone changes it. */
export function wellNamed(bp: Blueprint) {
  for (const [name, c] of Object.entries(bp?.collections ?? {}))
    for (const [text, pattern] of [[name, NAME], ...Object.keys(c?.fields ?? {}).map((f) => [f, FIELD_NAME] as const)] as const)
      if (!pattern.test(text)) fail("invalid", `"${text.slice(0, 80)}" in ${name.slice(0, 80)} is no name for a collection or a field`);
}

/** hears gives, for each place with an expression, what is to hear about it. */
export function expressions(bp: Blueprint, bad: (field: string, message: string) => void, hears?: (at: string) => Pick<Scope, "reads" | "zoned" | "given" | "chosen">) {
  const now = new Date();
  const someone = actorVar({ id: "x", name: "x", role: "x", kind: "agent" });
  const trying = (at: string, run: () => unknown): boolean => {
    try {
      run();
      return true;
    } catch (e) {
      if (!(e instanceof ObantoError)) throw e;
      bad(at, e.hint ? `${e.message} (${e.hint})` : e.message);
      return false;
    }
  };
  const attempt = (at: string, source: string, make: Partial<Scope>, condition = false) =>
    trying(at, () => compile(source, scope({ blueprint: bp, params: new Params(), now, strict: true, ...hears?.(at), ...make }), false, condition));
  /** An expression that has to say yes or no. */
  const asks = (at: string, source: string, make: Partial<Scope>) => attempt(at, source, make, true);
  const row = (collection: string) => ({ row: { collection, alias: "r" } });
  /** An expression that gives the id of a member. A notice to nobody does no harm, so it is only told, see silentTells. */
  const person = (at: string, value: string, vars: Record<string, Var>, on?: string) => trying(at, () => {
    compile(value.slice(1), scope({ blueprint: bp, params: new Params(), now, strict: true, ...hears?.(at), vars, ...(on ? row(on) : {}) }));
    const why = namesNobody(value.slice(1), bp, on, vars);
    if (why && (hears || !at.endsWith(".tell"))) bad(at, why);
  });
  /** What something that runs by itself hands to its action. */
  const given = (at: string, trigger: Trigger & { id?: string }, make: Partial<Scope>) => {
    const fields = bp.actions?.[trigger.run]?.input ?? {};
    if (trigger.id) attempt(`${at}.id`, trigger.id.slice(1), make);
    values(`${at}.input`, trigger.input ?? {}, fields, make);
    for (const [name, field] of Object.entries(fields))
      if (field.required && field.default === undefined && trigger.input?.[name] === undefined) bad(`${at}.input.${name}`, `is required by ${trigger.run}`);
  };
  const values = (at: string, set: Data, fields: Record<string, Field>, make: Partial<Scope>) => {
    for (const [name, value] of Object.entries(set)) {
      const field = fields[name];
      if (!field) bad(`${at}.${name}`, `there is no such field (fields: ${Object.keys(fields).join(", ")})`);
      else if (isComputed(field)) bad(`${at}.${name}`, "a computed field cannot be written");
      else if (isFound(field)) bad(`${at}.${name}`, "it finds its record by itself with match, so nothing can write it");
      else if (isExpression(value)) attempt(`${at}.${name}`, value.slice(1), make);
      else {
        const found: Problem[] = [];
        record({ v: { ...field, required: false } as Field }, { v: value }, { zone: bp.timezone ?? "UTC" }, found);
        if (found[0]) bad(`${at}.${name}`, `${found[0].message} (an expression starts with "=")`);
      }
    }
  };

  for (const [name, c] of Object.entries(bp.collections)) {
    const at = `collections.${name}`;
    const computed: string[] = [];
    for (const [f, field] of Object.entries(c.fields)) {
      if (isExpression(field.default)) attempt(`${at}.fields.${f}.default`, field.default.slice(1), { vars: { actor: someone }, ...row(name) });
      if (field.type === "rollup") {
        const via = bp.collections[field.from]!.fields[field.via];
        if (via?.type !== "ref" || via.to !== name)
          bad(`${at}.fields.${f}.via`, `must be a ref field in ${field.from} that points to ${name}`);
        if (!["count", "sum", "min", "max"].includes(field.op)) bad(`${at}.fields.${f}.op`, "must be count, sum, min or max");
        else if ((field.op !== "count") !== (field.field !== undefined))
          bad(`${at}.fields.${f}.field`, "is required for sum, min and max, and not allowed for count");
      }
      if (isFound(field)) {
        const place = `${at}.fields.${f}`;
        const make = linkScope({ collection: name, def: field });
        if (trying(`${place}.match`, () => compile(field.match, scope({ blueprint: bp, params: new Params(), now, strict: true, ...hears?.(place), ...make }), false, true)))
          for (const key of sorted(field.sort)) attempt(hears ? place : `${place}.sort`, key.replace(/^-/, ""), make);
      }
      if (isComputed(field) && attempt(`${at}.fields.${f}`, f, row(name))) computed.push(f);
    }
    // Reading a record computes all of them at once, so together they have to fit too.
    if (!hears && computed.length) trying(`${at}.fields`, () => computeAll(computed, scope({ blueprint: bp, params: new Params(), now, strict: true, ...row(name) })));
    c.rules?.forEach((r, i) => asks(`${at}.rules[${i}].check`, r.check, row(name)));
    if (c.lock) asks(`${at}.lock.when`, c.lock.when, row(name));
    if (c.erase?.when !== undefined) asks(`${at}.erase.when`, c.erase.when, row(name));
    c.unique?.forEach((u, i) => { if (!Array.isArray(u) && u.where) asks(`${at}.unique[${i}].where`, u.where, row(name)); });
    c.noOverlap?.forEach((rule, i) => { 
      if (rule.where) asks(`${at}.noOverlap[${i}].where`, rule.where, row(name));
      if (hears) for (const end of ["from", "to"] as const) if (rule[end]) attempt(`${at}.noOverlap[${i}].${end}`, rule[end], row(name));
      if (typeof rule.max !== "string") return;
      const others = new Set<string>();
      const place = `${at}.noOverlap[${i}].max`;
      attempt(place, rule.max, { ...row(name), reads: (c, f, how, asked) => {
        hears?.(place).reads?.(c, f, how, asked);
        if (c === name && !rule.by?.includes(f)) others.add(f);
      } });
      if (others.size) bad(place, `can only use the fields in by, because all records with the same ones share it. It uses ${[...others].join(", ")}`);
    });
    for (const [verb, ask] of Object.entries(c.ask ?? {}))
      if (typeof ask === "string") asks(`${at}.ask.${verb}`, ask, { vars: { actor: someone, before: beforeVar(c, null) }, ...row(name) });
    if (isExpression(c.approver)) person(`${at}.approver`, c.approver, { actor: someone, before: beforeVar(c, null) }, name);
  }
  if (!hears) checkLinks(bp, bad);
  if (!hears) checkLocks(bp, bad);
  for (const [name, rule] of Object.entries(bp.archive?.records ?? {})) {
    const why = staysHere(bp, name);
    if (why && !hears) bad(`archive.records.${name}`, `cannot be: ${why}`);
    if (rule?.when && bp.collections[name]) asks(`archive.records.${name}.when`, rule.when, row(name));
  }
  for (const [name, a] of Object.entries(bp.actions ?? {})) {
    const at = `actions.${name}`;
    const input: Var = { kind: "value", value: {}, fields: a.input ?? {} };
    const vars: Record<string, Var> = { actor: someone, input };
    if (a.on) vars.target = { kind: "row", collection: a.on, id: null };
    const own = a.on ? row(a.on) : {};
    a.require?.forEach((r, i) => asks(`${at}.require[${i}].check`, r.check, { vars, ...own }));
    if (typeof a.ask === "string") asks(`${at}.ask`, a.ask, { vars, ...own });
    if (isExpression(a.approver)) person(`${at}.approver`, a.approver, vars, a.on);
    for (const [f, field] of Object.entries(a.input ?? {}))
      if (isExpression(field.default)) attempt(`${at}.input.${f}.default`, field.default.slice(1), { vars: { actor: someone, ...(vars.target ? { target: vars.target } : {}) }, ...own });
    a.steps.forEach((step, i) => {
      const path = `${at}.steps[${i}]`;
      const local = { ...vars };
      if (typeof step.each === "object") {
        const { from, where, sort } = step.each;
        if (where) asks(`${path}.each.where`, where, { vars, ...row(from) });
        for (const key of sorted(sort)) attempt(`${path}.each.sort`, key.replace(/^-/, ""), row(from));
        local.item = { kind: "row", collection: from, id: null };
      } else if (step.each) {
        const field = listOf(bp, a, step.each);
        const days = field ? null : spanOf(step.each);
        if (field && !step.each.startsWith("input.")) attempt(`${path}.each`, step.each, { vars, ...own });
        for (const end of days ?? []) attempt(`${path}.each`, end, { vars, ...own });
        if (field) local.item = { kind: "value", value: {}, fields: field.fields };
        else if (days) local.item = { kind: "value", value: {}, fields: DAY_FIELDS };
        else bad(`${path}.each`, "must be a list, such as input.lines, target.lines or input.product.parts, or days(from, to), or records, such as { \"from\": \"members\", \"where\": \"active\" }");
      }
      if (step.if) asks(`${path}.if`, step.if, { vars: local, ...own });
      if (step.unless && step.create) asks(`${path}.unless`, step.unless, { vars: local, ...row(step.create) });
      const other = step.find ?? step.update ?? (typeof step.delete === "string" ? step.delete : undefined);
      if (other) asks(`${path}.where`, step.where!, { vars: local, ...row(other) });
      if (step.find) for (const key of sorted(step.sort)) attempt(`${path}.sort`, key.replace(/^-/, ""), row(step.find));
      if (isExpression(step.tell)) person(`${path}.tell`, step.tell, local, a.on);
      for (const key of ["title", "text", "once"] as const) {
        const value = step[key];
        if (isExpression(value)) attempt(`${path}.${key}`, value.slice(1), { vars: local, ...own });
      }
      if (step.list) {
        const { from, where, line, sort } = step.list;
        asks(`${path}.list.where`, where, { vars: local, ...row(from) });
        if (isExpression(line)) attempt(`${path}.list.line`, line.slice(1), { vars: local, ...row(from) });
        for (const key of sorted(sort)) attempt(`${path}.list.sort`, key.replace(/^-/, ""), row(from));
      }
      const into = step.create ?? step.update ?? a.on;
      if (step.set && into)
        values(`${path}.set`, step.set, bp.collections[into]!.fields, {
          vars: local,
          ...(step.create ? {} : row(into)),
        });
      if (step.as) vars[step.as] = { kind: "row", collection: (step.create ?? step.find)!, id: null };
    });
    for (const [key, value] of Object.entries(a.answer ?? {})) if (isExpression(value)) attempt(`${at}.answer.${key}`, value.slice(1), { vars, ...own });
  }
  for (const [name, role] of Object.entries(bp.roles ?? {})) {
    const at = `roles.${name}`;
    const vars = { actor: someone };
    if (role.of && role.where) asks(`${at}.where`, role.where, row(role.of));
    for (const [c, grants] of Object.entries(role.can ?? {}))
      if (typeof grants === "object")
        for (const [verb, p] of Object.entries(grants))
          if (typeof p === "object") {
            if (p.where) asks(`${at}.can.${c}.${verb}.where`, p.where, { vars, ...row(c) });
            if (typeof (p as Grant).ask === "string") asks(`${at}.can.${c}.${verb}.ask`, (p as Grant).ask as string, { vars, ...row(c) });
          }
    for (const [a, p] of Object.entries(role.run ?? {}))
      if (typeof p === "object") {
        const action = bp.actions?.[a];
        const make: Partial<Scope> = {
          vars: { ...vars, input: { kind: "value", value: {}, fields: action?.input ?? {} } },
          ...(action?.on ? row(action.on) : {}),
        };
        if (p.where && !action?.on) bad(`${at}.run.${a}.where`, "where only works on an action with on");
        else if (p.where) asks(`${at}.run.${a}.where`, p.where, make);
        if (typeof p.ask === "string") asks(`${at}.run.${a}.ask`, p.ask, make);
      }
  }
  for (const [name, hook] of Object.entries(bp.hooks ?? {})) {
    for (const event of [hook.on].flat()) {
      const [head, verb] = event.split(".") as [string, string];
      const on = head === "run" ? bp.actions?.[verb]?.on : event === "ask.create" ? undefined : head;
      const make: Partial<Scope> = { vars: { actor: someone, ...(event === "ask.create" ? { ask: ASK } : {}) }, ...(on ? row(on) : {}) };
      if (hook.when) asks(`hooks.${name}.when`, hook.when, make);
      walk(hook.body, (e) => attempt(`hooks.${name}.body`, e.slice(1), make));
    }
  }
  for (const [name, job] of Object.entries(bp.jobs ?? {})) {
    const on = bp.actions?.[job.run]?.on;
    const make = { vars: JOB_VARS, ...(on ? row(on) : {}) };
    if (job.where && on) asks(`jobs.${name}.where`, job.where, make);
    given(`jobs.${name}`, job, make);
  }
  for (const [name, when] of Object.entries(bp.when ?? {})) {
    const collection = [when.on].flat()[0]!.split(".")[0]!;
    const kind = kindOfWhen(when);
    const make: Partial<Scope> = kind === null
      ? { vars: { actor: someone, before: earlierVar(bp, collection, null) }, ...row(collection) }
      // Only when all of them are about a record do its fields have a name here.
      : { vars: { happened: happenedVar(kind), ...(kind === "out" ? { actor: someone } : {}) }, ...([when.on].flat().every((e) => eventOf(e)!.record) ? row(collection) : {}) };
    if (when.if) asks(`when.${name}.if`, when.if, make);
    given(`when.${name}`, when, make);
  }
  for (const [name, inbox] of Object.entries(bp.inbox ?? {})) {
    const sent = sentVar({}, new Params());
    const make = { sent, vars: { sent } };
    if (inbox.if) asks(`inbox.${name}.if`, inbox.if, make);
    if (inbox.once) attempt(`inbox.${name}.once`, inbox.once, make);
    given(`inbox.${name}`, inbox, make);
  }
}

/** What the expressions of a job know about it: the time it was due, also when it runs later. */
const JOB_VARS: Record<string, Var> = { job: { kind: "value", value: {}, fields: { due: { type: "datetime" } } } };

/** What item. is in a step that repeats over days: the date, and which one it is, from 1. */
export const DAY_FIELDS: Record<string, Field> = { date: { type: "date" }, number: { type: "number" } };
export const sorted = (sort: string | undefined) => (sort ?? "").split(",").map((k) => k.trim()).filter(Boolean);

/** The list that "each" goes through: of the input, of the record, or of a record that one of them refers to. */
export function listOf(bp: Blueprint, action: Action, each: string): (Field & { type: "list" }) | null {
  const [from, ...names] = each.split(".");
  let fields = from === "input" ? action.input : from === "target" && action.on ? bp.collections[action.on]?.fields : undefined;
  let found: Field | undefined;
  for (const [i, name] of names.entries()) {
    found = fields && Object.hasOwn(fields, name) ? fields[name] : undefined;
    fields = found?.type === "ref" && !found.multiple ? bp.collections[found.to]?.fields : undefined;
    if (!found || (i < names.length - 1 && !fields)) return null;
  }
  return found?.type === "list" ? found : null;
}

const spanOf = (each: string) => {
  try {
    return daysOf(each);
  } catch {
    return null;
  }
};

function walk(value: unknown, visit: (expression: string) => void) {
  if (isExpression(value)) visit(value);
  else if (value && typeof value === "object") for (const v of Object.values(value)) walk(v, visit);
}

export const SESSION = "8h";
export const SESSION_MAX = "24h";
const SESSION_MAX_MS = 7 * DAY;

const INVITED = "7d";
const INVITED_MAX_MS = 90 * DAY;
/** How long an invitation works, and every link that registers a device. */
export const invitedMs = (text: string | undefined) => duration(text ?? INVITED)!;
const CONNECTED = "90d";
/** A connection ends when nobody has used it for this long. */
export const connectedMs = (text: string | undefined) => (text === "forever" ? Infinity : duration(text ?? CONNECTED)!);

/** Values such as ask.url in the messages about a request. */
export const ASK: Var = {
  kind: "value", value: {},
  fields: { id: { type: "text" }, url: { type: "text" }, title: { type: "text" }, reason: { type: "text" } },
};

/** Values before the change, such as before.price. */
export const beforeVar = (c: Collection, data: Data | null): Var => ({
  kind: "value", value: data ?? {}, fields: Object.fromEntries(Object.entries(c.fields).filter(([, f]) => !isComputed(f))),
});
/** The same for an entry of when, which can also name computed fields as they were (figures.ts). */
export const earlierVar = (bp: Blueprint, collection: string, data: Data | null): Var => ({ kind: "value", value: data ?? {}, fields: bp.collections[collection]!.fields, of: collection });

/** How long the content of a file stays after its last use ends. */
const KEEP_FILES = "90d";
export const keepMs = (text: string | undefined) => (text === "forever" ? Infinity : duration(text ?? KEEP_FILES)!);

