import { earlierVar } from "./blueprint.ts";
import { differing, type Tx } from "./change.ts";
import { compile, computeAll, condition, scope, staysOf, type Scope, table, type Var } from "./expr.ts";
import { fail } from "./errors.ts";
import { eventOf } from "./events.ts";
import { concerned, type Moved, type Read, readings, touches } from "./links.ts";
import { type Db, Params, type SqlRow } from "./sql.ts";
import { type Blueprint, type Data, isExpression, type When } from "./types.ts";

/**
 * A total moves without its record being written. An entry of when that compares a computed field with how it was, as in left > before.left, hears of that
 * too: the seat that gets free, wherever it was given up. What such a field is made of is known from compiling it, through totals, references and links of
 * any length. So before a record is written, those whose figures it can move are found, and their figures noted as they are. Once the change stands, they
 * are worked out again, all at once, and where one is another, the entry looks at the record.
 *
 * Only what somebody compares is looked after. A workspace without such an entry does nothing here. Time passing changes no record, so nothing hears of it.
 */

/** What the entries of when compare in one collection. */
interface Watch { fields: string[]; reads: Read[] }
interface Watched { /** For each entry, the computed fields it compares. */ entries: Map<string, Set<string>>; /** For each entry, the collections those are made from. */ from: Map<string, Set<string>>; places: Map<string, Watch> }
const known = new WeakMap<Blueprint, Watched>();

function watchedIn(bp: Blueprint): Watched {
  const there = known.get(bp);
  if (there) return there;
  const found: Watched = { entries: new Map(), from: new Map(), places: new Map() };
  for (const [name, when] of Object.entries(bp.when ?? {})) {
    const [event] = [when.on].flat() as [string];
    if (eventOf(event)) continue;
    const collection = event.split(".")[0]!;
    const fields = comparedIn(bp, collection, when);
    if (!fields.size) continue;
    const { trail, reads } = readings();
    for (const field of fields) compile(field, scope({ blueprint: bp, params: new Params(), now: new Date(0), row: { collection, alias: "r" }, live: true, totals: () => null, trail }));
    found.entries.set(name, fields);
    found.from.set(name, new Set([...reads.values()].map((r) => r.collection)));
    const place = found.places.get(collection) ?? { fields: [], reads: [] };
    found.places.set(collection, { fields: [...new Set([...place.fields, ...fields])], reads: merged([...place.reads, ...reads.values()]) });
  }
  known.set(bp, found);
  return found;
}
/** Each place only once, with all that is read there. */
function merged(all: Read[]): Read[] {
  const by = Map.groupBy(all, ({ way, collection }) => JSON.stringify([way, collection]));
  return [...by.values()].map((same) => ({ ...same[0]!, fields: new Set(same.flatMap((r) => [...r.fields])) }));
}
/** The computed fields that an entry compares with how they were. */
function comparedIn(bp: Blueprint, collection: string, { if: only, id, input }: When): Set<string> {
  const fields = new Set<string>();
  const s = () => scope({ blueprint: bp, params: new Params(), now: new Date(0), row: { collection, alias: "r" }, earlier: (field) => void fields.add(field), vars: { actor: { kind: "value", value: {} }, before: earlierVar(bp, collection, null) } });
  if (only) condition(only, s());
  for (const value of [id, ...Object.values(input ?? {})]) if (isExpression(value)) compile(value.slice(1), s());
  return fields;
}

/** The entries of when that hear of a figure because records of this collection are written. */
export const hearing = (bp: Blueprint, collection: string): string[] => [...watchedIn(bp).from].flatMap(([name, from]) => (from.has(collection) ? [name] : []));

/** What this needs of the workspace. */
export interface Gauge {
  readonly db: Db;
  readonly blueprint: Blueprint;
  query(sql: string, params: Params): SqlRow[];
  over(collection: string, now: Date, vars?: Record<string, Var>, alias?: string): (params: Params) => Scope;
}

/** How many ids go into one statement. */
const AT_ONCE = 20_000;
/** For so many records one change may move a figure that somebody listens to. */
const NOTED_MAX = 50_000;

export class Figures {
  private readonly home: Gauge;
  constructor(home: Gauge) {
    this.home = home;
  }

  /** Before these records are written: notes how the figures are that this can move. */
  heed(tx: Tx, collection: string, changes: Moved[]): void {
    this.note(tx, (read) => (read.collection === collection ? changes.filter((c) => (c.before || read.way.hops.length) && touches(read, c)) : []));
  }

  /** Before these closed records are opened: what they kept until now goes on moving, and comes out as it would be by now. */
  loosen(tx: Tx, collection: string, ids: string[]): void {
    const kept = staysOf(this.home.blueprint).get(collection);
    if (!kept || !watchedIn(this.home.blueprint).places.size) return;
    let all: Moved[] | undefined;
    this.note(tx, (read) => (read.collection === collection && [...read.fields].some((f) => kept.has(f)) ? (all ??= this.asTheyAre(collection, ids)) : []));
  }
  private asTheyAre = (collection: string, ids: string[]): Moved[] =>
    this.home.db.all(`SELECT id, data FROM ${table(collection)} WHERE id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL`, JSON.stringify(ids)).map((r) => {
      const data = JSON.parse(String(r.data)) as Data;
      return { id: String(r.id), before: data, after: data };
    });

  private note(tx: Tx, moving: (read: Read) => Moved[]) {
    for (const [at, { fields, reads }] of watchedIn(this.home.blueprint).places) {
      const found = new Set<string>();
      for (const read of reads) {
        const some = moving(read);
        if (some.length) for (const id of concerned(this.home.db, this.home.blueprint, read, some)) found.add(id);
      }
      const noted = tx.figures.get(at) ?? new Map<string, Data>();
      // One that is made in this change has none to compare with until it was looked at (made).
      const fresh = [...found].filter((id) => !noted.has(id) && (tx.entries.get(`${at}/${id}`)?.before !== null || tx.ran.made.has(`${at}/${id}`)));
      if (!fresh.length) continue;
      if (noted.size + fresh.length > NOTED_MAX) fail("too_large", `This would move ${fields.join(", ")} of more than ${NOTED_MAX} records of ${at} at once, and an entry of when compares that with before`, "Change fewer records at once.");
      tx.figures.set(at, noted);
      for (const [id, values] of this.now(tx, at, fresh)) noted.set(id, values);
    }
  }

  /** The figures of a record before this change, for an entry that asks for some. */
  before(tx: Tx, entry: string, collection: string, id: string): Data {
    if (!watchedIn(this.home.blueprint).entries.has(entry)) return {};
    // What nobody noted did not move.
    return tx.figures.get(collection)?.get(id) ?? this.now(tx, collection, [id]).get(id) ?? {};
  }

  /** The records whose figures are others now than before this change, and the entries that compare one of those. */
  moved(tx: Tx): { collection: string; id: string; entries: string[] }[] {
    const { entries } = watchedIn(this.home.blueprint);
    return [...tx.figures].flatMap(([collection, noted]) => {
      const now = this.now(tx, collection, [...noted.keys()], true);
      return [...now].flatMap(([id, values]) => {
        const other = differing(noted.get(id), values);
        if (!other.length) return [];
        const those = [...entries].filter(([name, fields]) => other.some((f) => fields.has(f)) && [this.home.blueprint.when![name]!.on].flat().includes(`${collection}.update`)).map(([name]) => name);
        return those.length ? [{ collection, id, entries: those }] : [];
      });
    });
  }

  /** What is compared of these records, as it is at this moment. */
  private now(tx: Tx, collection: string, ids: string[], there = false): Map<string, Data> {
    const { fields } = watchedIn(this.home.blueprint).places.get(collection)!;
    const found = new Map<string, Data>();
    for (let i = 0; i < ids.length; i += AT_ONCE) {
      const params = new Params();
      const { values, needs, from } = computeAll(fields, this.home.over(collection, tx.now)(params));
      const rows = `(SELECT ${needs} FROM ${table(collection)} r WHERE r.id IN (SELECT value FROM ${params.each(ids.slice(i, i + AT_ONCE))})${there ? " AND r.deleted_at IS NULL" : ""} LIMIT -1)`;
      for (const r of this.home.query(`SELECT r.id AS id, ${values.map((v, n) => `${v} AS v${n}`).join(", ")} FROM ${from(rows)} r`, params))
        found.set(String(r.id), Object.fromEntries(fields.map((name, n) => [name, r[`v${n}`] ?? null])));
    }
    return found;
  }
}
