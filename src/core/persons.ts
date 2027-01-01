import type { Core } from "./core.ts";
import { agree } from "./assent.ts";
import { rolesOf } from "../common/actors.ts";
import { stored } from "../blueprint/blueprint.ts";
import type { Entry, Tx } from "./change.ts";
import { fail } from "../common/errors.ts";
import { actorVar, namesSaid, type Node, parse, pathsOf, table } from "../sql/expr.ts";
import type { Problem } from "../blueprint/fields.ts";
import { alike } from "../common/json.ts";
import type { Rename } from "../blueprint/merge.ts";
import { beyond } from "../blueprint/rights.ts";
import { type Db, namedBefore, recall, remember } from "../sql/sql.ts";
import { type Actor, type Blueprint, type Data, isComputed, isFound, type Role } from "../common/types.ts";

/**
 * People who are records of the workspace and have keys and devices of their own. A role with `of` and `signIn` says which records they are, and until when:
 * there is no list of people beside the records, and no rights beside those of records. The owner, the AI that runs the workspace and programs stay in the
 * table members. What makes this safe is decided here, in two places:
 *
 * - whoever hands somebody a way in, or changes what decides the roles of somebody who has one, may do all that those roles can ever do (`gives()`).
 *   Otherwise the owner is asked.
 * - what decides such a role stands in the record itself, so nobody gets one because something else changed (`local()`).
 */

/** What this needs of the workspace. */
export type Town = Pick<Core, "db" | "blueprint" | "time" | "roles" | "runsWorkspace" | "invites" | "raw" | "sees" | "over" | "evaluate" | "meets" | "called" | "put" | "fits">;

type Giving = Pick<Tx, "notes" | "asks" | "actor" | "approver" | "gives" | "given"> & Partial<Pick<Tx, "input" | "due">>;
type Named = [name: string, role: Role];
const YES: Node = { t: "lit", v: true };
const NO: Node = { t: "lit", v: false };
/** For how many at once it is looked whether the actor may know of them. Of more the owner is asked. */
const SEEN_MAX = 20;
/** How many a person reads by name who get a role at once. */
const TOLD_MAX = 50;
const SAFE = new Set(["id", "createdAt", "createdBy"]);

export const ofRecords = (bp: Blueprint, collection?: string): Named[] => Object.entries(bp.roles ?? {}).filter(([, r]) => r.of && (collection === undefined || r.of === collection));
const mine = (bp: Blueprint, collection?: string): Named[] => ofRecords(bp, collection).filter(([, r]) => r.signIn);

/** The stored fields of a record that a condition goes by, through its formulas too. A path that leads out of the record is given back as it is. */
function restsOn(bp: Blueprint, collection: string, source: string | Node, seen = new Set<string>()): { fields: Set<string>; out: string[] } {
  const fields = new Set<string>(), out: string[] = [];
  const known = bp.collections[collection]?.fields ?? {};
  for (const path of pathsOf(source)) {
    const [name] = path as [string];
    const field = Object.hasOwn(known, name) ? known[name]! : null;
    if (path.length > 1 || (!field && !SAFE.has(name)) || (field && (field.type === "rollup" || isFound(field)))) out.push(path.join("."));
    else if (field && isComputed(field)) {
      if (seen.has(name)) continue;
      seen.add(name);
      const more = restsOn(bp, collection, String((field as { expr?: string }).expr), seen);
      for (const f of more.fields) fields.add(f);
      out.push(...more.out);
    } else if (field) fields.add(name);
  }
  return { fields, out };
}

/** Roles whose condition looks out of the record: somebody would get one without anybody having changed them. */
export const local = (bp: Blueprint): Problem[] => mine(bp).flatMap(([name, { of, where }]) => {
  const out = where && bp.collections[of!] ? restsOn(bp, of!, where).out : [];
  return out.length ? [{ field: `roles.${name}.where`, message: `goes by ${out.join(", ")}, which is not in the record itself. A role people sign in with depends on fields of ${of} only, so that whoever gives it is known. Write it into a field, and let \`when\` keep it if it follows from something else` }] : [];
});

/** Whether an expression goes by the time. */
function timely(bp: Blueprint, collection: string, n: Node, seen = new Set<string>()): boolean {
  switch (n.t) {
    case "lit": return false;
    case "list": return n.items.some((i) => timely(bp, collection, i, seen));
    case "unary": return timely(bp, collection, n.arg, seen);
    case "binary": return timely(bp, collection, n.left, seen) || timely(bp, collection, n.right, seen);
    case "call": return n.name === "now" || n.name === "today" || n.args.some((a) => timely(bp, collection, a, seen));
    case "path": {
      const field = bp.collections[collection]?.fields[n.path[0]!];
      if (!field || field.type !== "formula" || seen.has(n.path[0]!)) return false;
      seen.add(n.path[0]!);
      return timely(bp, collection, parse(String((field as { expr?: string }).expr)), seen);
    }
  }
}

/** A condition that holds wherever the first one holds at any time: what goes by the clock counts as met. So a role that begins tomorrow is given today. */
export function ever(bp: Blueprint, collection: string, n: Node, met = true): Node {
  if (n.t === "binary" && (n.op === "and" || n.op === "or")) return { ...n, left: ever(bp, collection, n.left, met), right: ever(bp, collection, n.right, met) };
  if (n.t === "unary" && n.op === "not") return { ...n, arg: ever(bp, collection, n.arg, !met) };
  return timely(bp, collection, n) ? (met ? YES : NO) : n;
}

/** What is put in the place of a field. undefined leaves it. */
type Put = (name: string) => Node | undefined;
function replaced(n: Node, put: Put): Node {
  switch (n.t) {
    case "lit": return n;
    case "list": return { ...n, items: n.items.map((i) => replaced(i, put)) };
    case "unary": return { ...n, arg: replaced(n.arg, put) };
    case "binary": return { ...n, left: replaced(n.left, put), right: replaced(n.right, put) };
    case "call": return { ...n, args: n.args.map((a) => replaced(a, put)) };
    case "path": return (n.path.length === 1 && put(n.path[0]!)) || n;
  }
}
const literal = (v: unknown): Node => (Array.isArray(v) ? { t: "list", items: v.map(literal) } : { t: "lit", v: (v ?? null) as never });

/** The conditions of the roles people sign in with, by collection and role, with their formulas written out, so that they can be asked without this blueprint. */
type Terms = Record<string, Record<string, Node | null>>;
function terms(bp: Blueprint): Terms {
  const out: Terms = {};
  for (const [name, { of, where }] of mine(bp)) {
    const known = bp.collections[of!]?.fields ?? {};
    const open = (n: Node): Node => replaced(n, (f) => (Object.hasOwn(known, f) && known[f]!.type === "formula" ? open(parse(String((known[f] as { expr?: string }).expr))) : undefined));
    (out[of!] ??= {})[name] = where ? open(parse(where)) : null;
  }
  return out;
}

const decidedBy = (bp: Blueprint, collection: string): string[] => [...new Set(mine(bp, collection).flatMap(([, r]) => (r.where ? [...restsOn(bp, collection, r.where).fields] : [])))];

/** What decides the roles of those who have a way in, as it is. decides is null when their record is gone. then is the same by the names the fields had before. */
export interface Standing {
  people: { collection: string; id: string; decides: Data | null; then?: Data }[];
  terms: Terms;
}
/** For going back to an earlier moment, where only the database is at hand. renames are those since that moment. */
export function standing(db: Db, renames: Rename[]): Standing {
  const body = db.all("SELECT body FROM blueprints ORDER BY rev DESC LIMIT 1")[0]?.body;
  const bp = body ? stored(body) : null;
  if (!bp) return { people: [], terms: {} };
  return { terms: terms(bp), people: [...new Set(mine(bp).map(([, r]) => r.of!))].flatMap((collection) => {
    const fields = decidedBy(bp, collection);
    const other = renames.filter((r) => r.collection === collection).map((r) => [r.from, r.to] as [string, string]);
    return db.all(`SELECT id, data, deleted_at FROM ${table(collection)} WHERE id IN (SELECT member FROM keys WHERE revoked_at IS NULL UNION SELECT member FROM passkeys)`).map((r) => {
      const data = JSON.parse(String(r.data)) as Data;
      const decides = r.deleted_at ? null : Object.fromEntries(fields.map((f) => [f, data[f] ?? null]));
      return { collection, id: String(r.id), decides, ...(decides && other.length ? { then: namedBefore(decides, other) } : {}) };
    });
  }) };
}

/** Somebody who gets roles by a change: those the actor may not give, and those they may, but did not name. */
interface Handed { collection: string; id: string; more: string[]; unsaid: string[] }

/** What was sent for a record itself. What an action or an entry of when writes was not. */
function sentIn({ op, input }: Tx, collection: string): (id: string) => Data | undefined {
  if (!["create", "update"].includes(op) || input?.collection !== collection) return () => undefined;
  const many = input.records as Data[] | undefined;
  const all = new Map((Array.isArray(many) ? many : [input]).map((r) => [r.id, r.data as Data | undefined]));
  return (id) => all.get(id);
}

/** Whether a role that somebody gets stands in what was sent: every field it goes by, or, where they had it before, those that changed. */
function stands(bp: Blueprint, collection: string, sent: Data | undefined, { before, after }: Entry, name: string, had: boolean): boolean {
  if (!sent) return false;
  const { where } = bp.roles![name]!;
  return [...(where ? restsOn(bp, collection, where).fields : [])].every((f) =>
    Object.hasOwn(sent, f) ? alike(after![f] ?? null, sent[f] ?? null) : had && alike(after![f] ?? null, before![f] ?? null));
}

export class Persons {
  private readonly home: Town;
  constructor(home: Town) {
    this.home = home;
  }

  /** Which of these roles each of these records has. always counts the clock as met. */
  private met(roles: Named[], collection: string, ids: string[], always = false, was?: Map<string, Data>): Map<string, string[]> {
    const { blueprint: bp } = this.home;
    const met = this.home.meets(collection, roles.map(([, { where }]) => (!where ? YES : always ? ever(bp, collection, parse(where)) : where)), ids, was);
    return new Map(ids.map((id) => [id, roles.filter((_, i) => met.get(id)?.[i]).map(([name]) => name)]));
  }

  /** Where the record with this id is, looked up at once in every collection people sign in with. None of these goes to the archive. */
  private find(id: string): { at: string; gone: boolean } | null {
    const places = [...new Set(mine(this.home.blueprint).map(([, r]) => r.of!))].filter((c) => this.home.blueprint.collections[c]);
    if (!places.length) return null;
    const row = this.home.db.all(places.map((c) => `SELECT '${c}' AS at, deleted_at FROM ${table(c)} WHERE id = ?1`).join(" UNION ALL "), id)[0];
    return row ? { at: String(row.at), gone: row.deleted_at !== null } : null;
  }

  /** Where somebody's record is. */
  place(id: string): string | null {
    const found = this.find(id);
    return found && !found.gone ? found.at : null;
  }

  /** Whether this is the id of a record people sign in with, be it deleted. Nobody else gets such an id. */
  taken = (id: string): boolean => this.find(id) !== null;

  /**
   * Who a record is, with the roles it has at this moment: all of them, for whoever a program speaks for, or only those somebody signs in with. null when
   * there is no such record, or no role fits it.
   */
  standing(of: string, id: string, all: Named[]): Omit<Actor, "kind"> | null {
    const row = all.length ? this.home.raw(of, id) : null;
    const roles = row && !row.deletedAt ? this.met(all, of, [id]).get(id)! : [];
    // Whatever is written down about them holds the id only, so that erasing the record is enough to forget them. called() gives the name.
    return roles.length ? { id, name: id, role: roles[0]!, ...(roles.length > 1 ? { roles } : {}), of } : null;
  }

  /** Somebody who signs in, with the roles they have at this moment, or null. */
  who(id: string): Actor | null {
    const of = this.place(id);
    const found = of ? this.standing(of, id, mine(this.home.blueprint, of)) : null;
    const actor = found && { ...found, kind: "person" as const };
    return actor && { ...actor, name: this.home.called(actor) };
  }

  /** The roles somebody has or can have as their record stands, whatever the day. */
  held(id: string): string[] {
    const of = this.place(id);
    return of ? this.met(mine(this.home.blueprint, of), of, [id], true).get(id)! : [];
  }

  /** Who of those with a way in has these roles at this moment. Nobody else could answer or be told. */
  having(names: string[]): string[] {
    const { blueprint: bp } = this.home;
    const found = new Set<string>();
    for (const [name, { of, where }] of mine(bp)) if (names.includes(name)) for (const id of this.home.fits(of!, where)) found.add(id);
    return [...found];
  }

  /** Who of these can get in, or is about to: with a key, a device, or an invitation that still works. */
  private withWayIn = (ids: string[]): string[] => this.home.db.all(
    "SELECT DISTINCT value AS id FROM json_each(?1) j WHERE EXISTS (SELECT 1 FROM keys WHERE member = j.value AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?2)) OR EXISTS (SELECT 1 FROM passkeys WHERE member = j.value)",
    JSON.stringify(ids), this.home.time().toISOString()).map((r) => String(r.id));
  /** Whether somebody has ever been in, by an AI or a device. Whoever gets a code for them now would pass for them. */
  entered = (id: string): boolean => this.home.db.all("SELECT 1 FROM keys WHERE member = ?1 AND scope NOT IN ('join','connect') UNION ALL SELECT 1 FROM passkeys WHERE member = ?1 LIMIT 1", id).length > 0;

  /** Which of these roles somebody cannot give, since they may do more than any one role of their own. */
  beyondOwn(actor: Actor, names: string[]): string[] {
    if (actor.role === "owner") return [];
    const { blueprint: bp } = this.home;
    const own = rolesOf(actor).flatMap((n) => (bp.roles?.[n] ? [[n, bare(bp.roles[n]!)] as Named] : []));
    const named = Object.values({ ...bp.collections, ...bp.actions }).flatMap(({ approver }) => (approver ? [namesSaid(approver)] : []));
    return names.filter((name) => !own.some(([mineName, role]) => !beyond([bp, role], [bp, bare(bp.roles![name]!)]).length && named.every((who) => !who.includes(name) || who.includes(mineName))));
  }

  /**
   * Nobody gives more than they have, neither themselves nor others. Asked at the end of every change, when all that it set off is there. A job gives
   * nothing by itself either: what it goes by may have been written by anybody, and the job by an AI.
   */
  gives(tx: Tx) {
    const { blueprint: bp } = this.home;
    const handed: Handed[] = [];
    for (const collection of new Set(mine(bp).map(([, r]) => r.of!))) {
      const decide = decidedBy(bp, collection);
      const moved = new Map([...tx.entries.values()].filter((e) => e.collection === collection && e.after && !(e.before && decide.every((f) => alike(e.before![f] ?? null, e.after![f] ?? null)))).map((e) => [e.record, e]));
      const ids = moved.size ? this.withWayIn([...moved.keys()]) : [];
      if (!ids.length) continue;
      const roles = mine(bp, collection);
      const beyond = new Map(roles.map(([name]) => [name, this.beyondOwn(tx.actor, [name]).length > 0]));
      const was = new Map(ids.flatMap((id) => { const { before } = moved.get(id)!; return before ? [[id, before] as const] : []; }));
      const had = was.size ? this.met(roles, collection, [...was.keys()], true, was) : null;
      const said = sentIn(tx, collection);
      for (const [id, held] of this.met(roles, collection, ids, true)) {
        const e = moved.get(id)!;
        // What decides one's own roles is for somebody else to write, even where it stays below.
        const more = held.filter((name) => id === tx.actor.id || beyond.get(name));
        handed.push({ collection, id, more, unsaid: held.filter((name) => !more.includes(name) && !stands(bp, collection, said(id), e, name, had?.get(id)?.includes(name) === true)) });
      }
    }
    this.hands(tx, handed);
  }

  /**
   * Who has which role now, to be asked for before the blueprint becomes next. was is the one that is, with its fields called as in next. Afterwards it says who has more by it: the condition is what was sent, but
   * whom it fits is in records that others wrote.
   */
  stood(was: Blueprint, next: Blueprint): (tx: Giving) => void {
    const old = this.home.blueprint;
    const [before, after] = [terms(was), terms(next)];
    // A role without a condition is for everybody of its collection, and says so itself.
    const moved = Object.entries(after).flatMap(([of, roles]) => Object.keys(roles).filter((name) => roles[name] && (!old.collections[of] || !before[of] || !alike(before[of]![name], roles[name]))));
    if (!moved.length) return () => {};
    const all = (bp: Blueprint) => mine(bp).filter(([name]) => moved.includes(name)).map((role) => {
      const { of, where } = role[1];
      return [role[0], of!, this.home.blueprint.collections[of!] ? [where, where && ever(bp, of!, parse(where))].map((w) => new Set(this.home.fits(of!, w, null))) : []] as const;
    });
    const had = new Map(all(old).map(([name, , sets]) => [name, sets]));
    return (tx) => {
      const handed = new Map<string, Handed>();
      for (const [name, collection, sets] of all(this.home.blueprint))
        for (const id of new Set(sets.flatMap((set, i) => [...set].filter((id) => !had.get(name)?.[i]?.has(id))))) {
          const h = handed.get(id) ?? { collection, id, more: [], unsaid: [] };
          handed.set(id, h);
          (this.beyondOwn(tx.actor, [name]).length ? h.more : h.unsaid).push(name);
        }
      this.hands(tx, [...handed.values()]);
    };
  }

  /** Somebody gets a way in, with all the roles they have or can have. Whether this actor may hand it out was asked before: mayInvite(). */
  admits(tx: Giving, id: string) {
    const held = this.held(id);
    // Whoever is asked for the invitation reads the roles there.
    if (tx.asks.length || tx.approver) (tx.given ??= {})[id] = held;
    else this.hands(tx, [{ collection: this.place(id)!, id, more: [], unsaid: held }]);
  }

  /**
   * People get roles. Whoever gives one and may do so says which, or the owner does: what it goes by can come from others, through an action, an entry of
   * `when` or a field they filled in before.
   */
  private hands(tx: Giving, all: Handed[]) {
    const label = (names: string[]) => [...new Set(names)].map((r) => this.home.blueprint.roles![r]!.label ?? r);
    const silent = ({ id, unsaid }: Handed) => unsaid.filter((name) => !tx.gives?.[id]?.includes(name));
    const serious = all.filter((h) => h.more.length || h.unsaid.length);
    for (const { id, more, unsaid } of serious) (tx.given ??= {})[id] = [...more, ...unsaid];
    if (tx.approver && !this.isBoss(tx.approver) && serious.some((h) => h.more.length)) fail("refused", "Only the owner can give this role", "Ask for it by itself, so that the owner decides.");
    const quiet = serious.filter((h) => silent(h).length);
    // Whoever is there and may know of it can say it. Otherwise nobody is, and the owner is asked.
    if (quiet.length && !tx.approver && !tx.asks.length && tx.input && !tx.due && !serious.some((h) => h.more.length) 
      && (this.home.runsWorkspace(tx.actor) || (quiet.length <= SEEN_MAX && quiet.every((h) => this.home.sees(tx.actor, h.collection, h.id).size)))) {
      const gives = { ...tx.gives, ...Object.fromEntries(quiet.map((h) => [h.id, h.unsaid])) };
      const roles = label(quiet.flatMap(silent)).join(", ");
      fail("refused", `This gives ${quiet.length > 1 ? `${quiet.length} people` : `"${quiet[0]!.id}"`} the role ${roles}, which does not stand in what you sent`, "If that is meant, send the same again with gives as it is in details. If not, look at the record: somebody else may have written what the role goes by.", { gives }, { entry: "error_gives", values: { roles } });
    }
    const told: Data[] = [];
    for (const h of serious) {
      const open = silent(h), roles = label([...h.more, ...h.unsaid]);
      if (h.more.length || open.length) told.push({ gives: h.id, roles });
      agree(tx, `gives ${roles.join(", ")}`, { may: !h.more.length, said: !open.length, by: null });
    }
    tx.notes.push(...told.slice(0, TOLD_MAX), ...(told.length > TOLD_MAX ? [{ gives: null, more: told.length - TOLD_MAX, roles: [...new Set(told.slice(TOLD_MAX).flatMap((n) => n.roles as string[]))] }] : []));
  }

  private isBoss = (id: string) => this.home.db.all("SELECT 1 FROM members WHERE id = ? AND role = 'owner'", id).length > 0;

  /** Whether this actor may hand somebody a way in, and whether the owner has to be asked. */
  mayInvite(actor: Actor, id: string, device: boolean): { ask: boolean } {
    // Of an owner who is a record too, the way in is that of the owner.
    const of = this.home.db.all("SELECT 1 FROM members WHERE id = ?", id).length ? null : this.place(id);
    const may = of ? this.home.invites(actor, of) : [];
    const wheres = may.flatMap((g) => g.where ?? []);
    const ok = may.length > wheres.length || (wheres.length > 0 && this.home.evaluate(wheres, this.home.over(of!, this.home.time(), { actor: actorVar(actor) }), { collection: of!, id }).includes(1));
    if (!ok) return fail("forbidden", "You may not invite this person", "can.<collection>.invite says whom a role invites.");
    return { ask: device || this.entered(id) || this.beyondOwn(actor, this.held(id)).length > 0 };
  }

  /**
   * Whether somebody is in because this one handed them the way in, or because one of those did in turn. They do not decide what this one asks for: nobody
   * else may ever have seen them. Those the owner let in, or an AI of the owner, are known.
   */
  broughtIn(id: string, by: string): boolean {
    if (!this.place(id)) return false;
    return this.home.db.all(
      `WITH RECURSIVE up(id) AS (SELECT made_by FROM keys WHERE member = ?1 AND made_by IS NOT NULL UNION SELECT k.made_by FROM keys k JOIN up ON k.member = up.id WHERE k.made_by IS NOT NULL)
       SELECT 1 FROM up WHERE id = ?2 LIMIT 1`, id, by).length > 0;
  }

  /** The language they last used. */
  speaks(id: string, accept?: string | null): string {
    if (accept && accept.slice(0, 200) !== recall(this.home.db, `lang:${id}`)) remember(this.home.db, `lang:${id}`, accept.slice(0, 200));
    return recall(this.home.db, `lang:${id}`) ?? "";
  }

  /** Takes away every way in of these. The owner stays the owner, also without a record. */
  private shut(ids: string[]): string {
    const some = JSON.stringify(ids.filter((id) => !this.home.db.all("SELECT 1 FROM members WHERE id = ?", id).length));
    for (const t of ["keys", "passkeys", "devices", "sessions", "notices"]) this.home.db.all(`DELETE FROM ${t} WHERE member IN (SELECT value FROM json_each(?))`, some);
    return some;
  }

  /** Before records are erased, or some of their fields. Where what decided a role goes, nothing says any more that somebody had left, so they are let in anew. */
  erased(collection: string, ids: string[], fields?: Data) {
    const { blueprint: bp, db } = this.home;
    if (!mine(bp, collection).length) return;
    if (fields) {
      const gone = decidedBy(bp, collection).filter((f) => Object.hasOwn(fields, f));
      const some = gone.length ? this.withWayIn(ids) : [];
      return void (some.length && this.shut(some.filter((id) => { const data = this.home.raw(collection, id)?.data; return data && gone.some((f) => !alike(data[f] ?? null, fields[f] ?? null)); })));
    }
    const some = this.shut(ids);
    db.all("DELETE FROM meta WHERE key IN (SELECT 'lang:' || value FROM json_each(?))", some);
  }

  /**
   * After the whole workspace went back to an earlier moment: what decides people's roles stays as it was just before, like the members do. Otherwise
   * whoever was let go since would be in again, with the key they had. Where the roles themselves went by something else then, whoever would have one now
   * that they did not have just before is let in anew.
   */
  restore(tx: Tx, { people, terms: after }: Standing) {
    const { blueprint: bp } = this.home;
    const out: string[] = [];
    const before = terms(bp);
    for (const { collection, id, decides, then = decides } of people) {
      const known = bp.collections[collection]?.fields;
      const now = known ? this.home.raw(collection, id) : null;
      if (!decides || !known || !now || now.deletedAt) { out.push(id); continue; }
      const fields = Object.entries(then!).filter(([f, v]) => known[f] && !alike(now.data[f] ?? null, v));
      if (fields.length) this.home.put(tx, collection, id, now, { ...now.data, ...Object.fromEntries(fields) });
      if (alike(before[collection] ?? {}, after[collection] ?? {})) continue;
      const had = (role: string) => {
        const where = after[collection]?.[role];
        if (!where) return where === null;
        // What the later blueprint went by may mean nothing to this one. Then nobody can say that they had it.
        try { return this.home.meets(collection, [replaced(where, (f) => (Object.hasOwn(decides, f) ? literal(decides[f]) : undefined))], [id]).get(id)![0]!; } catch { return false; }
      };
      if (!this.held(id).every(had)) out.push(id);
    }
    if (out.length) this.shut(out);
  }

  /** Those with a way in, for the list of the owner. */
  list = (): string[] => this.home.db.all("SELECT member FROM keys WHERE revoked_at IS NULL UNION SELECT member FROM passkeys").map((r) => String(r.member)).filter((id) => this.place(id));
}

/** A role by what it may do alone. */
const bare = ({ of: _, where: __, signIn: ___, spokenFor: ____, ...r }: Role): Role => r;
