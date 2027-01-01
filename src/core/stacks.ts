import type { Core } from "./core.ts";
import { change, undone } from "./change.ts";
import { ObantoError, fail } from "../common/errors.ts";
import { newId, sha256 } from "../common/ids.ts";
import { hasOne, namedBefore, packed, recall, remember, strip, stripped, type SqlRow, type SqlValue } from "../sql/sql.ts";
import type { Cold } from "./cold.ts";
import { namesOf } from "./schema.ts";
import type { Shelf } from "./shelf.ts";
import type { Blobs } from "./store.ts";
import { DAY, duration, HOUR } from "../common/time.ts";
import type { Data } from "../common/types.ts";
import { filter, type Kept, type Line, linesIn, mark, mayHold, pack, renameIn, textOf, unpack, Vault, type Written } from "./vault.ts";

/**
 * The archive: old rows of the journal, moved out of the database into files. Where the journal ends, whoever asks for the history of a record goes on in
 * the files, a little slower and otherwise alike.
 *
 * The files are ordinary files of the workspace, so moving to another store, an export and going back in time know them already. What a file
 * holds never changes, but for what was erased for good. A row of the table stacks says what is in it: from when to when, and a filter that tells whether
 * a record or a change may be in there, in three bytes for each row.
 *
 * Nobody asks a file. What it has of the matter is put back into the journal, the usual questions are asked, and it is taken away again. So there is only one
 * place that says who may see what of the journal, and undo and restore work on what is in the archive like on everything else.
 *
 * What moves are always the oldest rows. So the journal has all that is newer than the last file, and nothing that is older.
 */

/** Rows of one file. More would save files, and take longer to look through for one record. */
export const STACK = 5000;
/** Characters of one file, before it is packed. All of it is in memory at once. */
const STACK_TEXT = 4_000_000;
/** Rows that always stay, for whoever goes on from the last ones. */
const STAY = 100;
/** Old rows that do not fill a file wait this long for more. */
const PATIENCE = 30 * DAY;
/** Files looked into at once, and at most for one answer. */
const AT_ONCE = 8;
const MOST = 32;
/** The journal of the last weeks is needed all the time: to undo, to find what was sent twice, to go back in time. */
export const JOURNAL_MIN = 90 * DAY;

export const COLUMNS = ["seq", "tx", "at", "actor", "approver", "op", "collection", "record", "version", "before", "after", "reason", "agent", "proof", "via", "work", "undoes"] as const;

/** When an id was made, from its first characters. null for one that was not made here. */
function madeAt(id: string): number | null {
  const text = /^[a-z]+_([0-9a-hjkmnp-tv-z]{9})[0-9a-z]{12}$/.exec(id)?.[1];
  return text ? [...text].reduce((n, c) => n * 32 + "0123456789abcdefghjkmnpqrstvwxyz".indexOf(c), 0) : null;
}

/** Only what concerns the matter. Most lines are passed over without reading them. */
const linesOf = (text: string, about: About = {}): Line[] => {
  const found: Line[] = [];
  for (const line of linesIn(text, COLUMNS, about.tx ?? about.id)) if (concerns(about, line)) found.push(line);
  return found;
};

// ---- The table ----

interface Stack extends Kept {
  first: number;
  last: number;
  /** Fields that got another name since it was written: collection, from, to. */
  renames: [string, string, string][];
  /** What was erased for good and the file still has: records, or only these fields of them, by the names they have in the file. */
  erase: [collection: string, record: string, fields?: Data][];
}
const stackOf = (r: SqlRow): Stack => ({
  id: String(r.id), file: String(r.file), first: Number(r.first), last: Number(r.last), hash: String(r.hash),
  renames: JSON.parse(String(r.renames)) as Stack["renames"], erase: JSON.parse(String(r.erase)) as Stack["erase"],
});

/** What a question is about: a change by its id, a record, what somebody did, or everything. */
export interface About {
  collection?: string | undefined;
  id?: string | undefined;
  by?: string | undefined;
  tx?: string | undefined;
}
const concerns = ({ collection, id, by, tx }: About, l: Line) =>
  (tx === undefined || l.tx === tx) && (id === undefined || l.record === id) && (by === undefined || l.actor === by) && (collection === undefined || l.collection === collection);

/**
 * The answer needs files first. It is no ObantoError, so whoever turns refusals into something else lets it pass, up to reaching(), which gets them
 * and asks again. Where nobody waits for files it is never thrown, and a refusal is.
 */
class Fetch extends Error {
  readonly places: string[];
  readonly get: Get;
  constructor(places: string[], get: Get) {
    super("The archive has to be read first");
    this.places = places;
    this.get = get;
  }
}
const notHere = () => fail("refused", "This is in the archive, which cannot be read from here", "Ask an AI that is connected to the workspace.");
/** Reads files and hands over what they have for each place. */
type Get = (put: (place: string, lines: Line[]) => void) => Promise<void>;
/** Characters of all that is put back for one answer, and times it may turn out that more is needed. */
const HEAVY = 25_000_000;
const TURNS = 500;

const placeOf = (about: About, stack: Stack) => JSON.stringify([stack.id, stack.hash, stack.erase.length, stack.renames.length, about.tx, about.collection, about.id, about.by]);

/** What this needs of the workspace. */
export type Cellar = Pick<Core, "db" | "blueprint" | "shelf" | "cold" | "time" | "wake">;

/** A file about to be written: what it says and what the table will say of it. */
export interface Load {
  lines: Line[];
  text: string;
}

export class Stacks {
  private readonly home: Cellar;
  private readonly vault: Vault<Stack>;
  /** Tests make smaller files. */
  limits = { rows: STACK, stay: STAY };
  constructor(home: Cellar) {
    this.home = home;
    this.vault = new Vault(home, "stacks", stackOf);
  }
  private get db() {
    return this.home.db;
  }

  /** Whether anything was ever moved out. Whoever asks whether the journal is empty has to ask this too. */
  any = () => this.db.all("SELECT 1 FROM stacks LIMIT 1").length > 0;

  // ---- Reading ----

  /** Only there while whoever asks can wait for files: what was read for this question, or why it could not be. */
  private open: Map<string, Line[] | ObantoError> | null = null;
  /** Whether whoever asks can wait. */
  get waits() {
    return this.open !== null;
  }

  /**
   * What find sees in these files. What was read for an earlier try stands at its place, which names the file as it is now and what was looked for. When
   * something was not read yet, everything stops here and begins again once it was. heed hears how many files have to be read, and may refuse.
   */
  read<F extends Kept>(vault: Vault<F>, files: F[], place: (f: F) => string, find: (f: F, text: string) => Line[], heed?: (files: number) => void): Line[] {
    const { open } = this;
    if (!open) return notHere();
    const missing = files.filter((f) => !open.has(place(f)));
    if (missing.length) throw new Fetch(missing.map(place), async (put) => (heed?.(missing.length), vault.each(missing, (f, text) => put(place(f), find(f, text)))));
    return files.flatMap((f) => {
      const lines = open.get(place(f))!;
      if (lines instanceof ObantoError) throw lines;
      return lines;
    });
  }

  /**
   * Runs what is synchronous. When that needs files, gets them and runs it again. Whatever it had written before is either taken back with its transaction or
   * has to be known as done. What went wrong with a file is heard where the file was asked for, like every other refusal.
   */
  async reaching<T>(run: () => T): Promise<Awaited<T>> {
    if (!this.any() && !this.home.cold.any()) return await run();
    const read = new Map<string, Line[] | ObantoError>();
    let heavy = 0;
    for (let turn = 0; ; turn++) {
      try {
        let result: T;
        try {
          this.open = read;
          result = run();
        } finally {
          // Nothing else may find this open.
          this.open = null;
        }
        return await result;
      } catch (e) {
        if (!(e instanceof Fetch)) throw e;
        const tooMuch = () => new ObantoError("too_large", "This needs too much of the archive", "Ask for less at once, such as a shorter time, by comparing a date or a reference of the record itself in where.");
        let problem: ObantoError | null = turn < TURNS ? null : tooMuch();
        try {
          if (!problem)
            await e.get((place, lines) => {
              if ((heavy += lines.reduce((n, l) => n + String(l.data ?? "").length + String(l.before ?? "").length + String(l.after ?? "").length + 200, 0)) > HEAVY) throw tooMuch();
              read.set(place, lines);
            });
        } catch (error) {
          if (!(error instanceof ObantoError)) console.error(error);
          problem = error instanceof ObantoError ? error : new ObantoError("internal", "The archive could not be read", "Try again in a moment.");
        }
        for (const place of e.places) if (!read.has(place)) read.set(place, problem ?? new ObantoError("internal", "The archive could not be read"));
      }
    }
  }

  /** The rows as the workspace has them now: with the names fields have now, and without what was erased. */
  private asNow(stack: Stack, lines: Line[]): Line[] {
    this.blank(stack.erase, lines);
    if (stack.renames.length)
      for (const line of lines)
        for (const col of ["before", "after"] as const) {
          const moves = line[col] === null ? [] : stack.renames.filter(([c]) => c === line.collection);
          if (!moves.length) continue;
          const data = JSON.parse(String(line[col])) as Data;
          renameIn(data, moves.map(([, from, to]) => [from, to]));
          line[col] = JSON.stringify(data);
        }
    return lines;
  }

  private blank(erase: Stack["erase"], lines: Line[]) {
    const gone = new Map<string, Data | null>();
    for (const [c, r, fields] of erase) { const key = `${c}/${r}`; gone.set(key, fields && gone.get(key) !== null ? { ...gone.get(key), ...fields } : null); }
    if (gone.size) for (const line of lines) {
      const fields = line.collection ? gone.get(`${line.collection}/${line.record}`) : undefined;
      if (fields === undefined) continue;
      line.reason = null;
      for (const col of ["before", "after"] as const) {
        if (line[col] === null) continue;
        const data = fields && (JSON.parse(String(line[col])) as Data);
        if (data) strip(data, fields);
        line[col] = data && JSON.stringify(data);
      }
    }
  }

  /** The files that may have something about this, the newest first. below: only what lies before this row. */
  private about(about: About, below = Number.MAX_SAFE_INTEGER, most = -1): Stack[] {
    const where = ["back IS NULL", "first < ?1"];
    const values: SqlValue[] = [below];
    const add = (sql: string, value: SqlValue) => where.push(sql.replace("?", `?${values.push(value)}`));
    if (about.collection !== undefined) add("EXISTS (SELECT 1 FROM json_each(collections) WHERE value = ?)", about.collection);
    if (about.by !== undefined) add("EXISTS (SELECT 1 FROM json_each(actors) WHERE value = ?)", about.by);
    const keys: string[] = [];
    if (about.tx !== undefined) {
      const at = madeAt(about.tx);
      if (at === null) return [];
      add("until >= ?", new Date(at).toISOString());
      // An import goes on for a while under one id.
      add("since <= ?", new Date(at + 7 * DAY).toISOString());
      keys.push(about.tx);
    }
    if (about.id !== undefined) keys.push(about.id);
    const found: Stack[] = [];
    // The filters are large and the first few files mostly do, so not all are read at once.
    for (let last = Number.MAX_SAFE_INTEGER; ; ) {
      const rows = this.db.all(`SELECT id, file, first, last, hash, renames, erase, marks FROM stacks WHERE ${where.join(" AND ")} AND last < ?${values.length + 1} ORDER BY last DESC LIMIT 50`, ...values, last);
      for (const r of rows) {
        const marks = keys.length ? Buffer.from(String(r.marks), "base64") : null;
        if (marks && !keys.every((k) => mayHold(marks, k))) continue;
        found.push(stackOf(r));
        if (found.length === most) return found;
      }
      if (rows.length < 50) return found;
      last = Number(rows.at(-1)!.last);
    }
  }

  /**
   * Answers from the journal, and where that ends, from the files. ask looks into what is laid open so far. floor is the newest row that may be missing, 0 for
   * none. It says whether that was enough, or null when it takes all there is. Whoever cannot wait gets what the journal has, or a refusal where that is no answer.
   */
  along<T>(about: About, below: number | undefined, ask: (floor: number) => { answer: T; enough: boolean | null }): T {
    const { open } = this;
    const first = ask(open ? this.about(about, below, 1)[0]?.last ?? 0 : 0);
    if (first.enough || (!open && first.enough === false)) return first.answer;
    const there = this.about(about, below, MOST + 1);
    if (!there.length) return first.answer;
    if (!open) return notHere();
    if (first.enough === null && there.length > MOST) return fail("too_large", "This is spread over too many files of the archive");
    // Of what concerns one record there is little in each file. Of everything, one file is mostly enough for a page.
    const step = about.id === undefined && about.tx === undefined ? 1 : AT_ONCE;
    for (let count = step; ; count += step) {
      const some = there.slice(0, count);
      const lines = this.read(this.vault, some, (s) => placeOf(about, s), (s, text) => this.asNow(s, linesOf(text, about)));
      const { answer, enough } = undone(this.db, () => (this.put(lines), ask(there[count]?.last ?? 0)));
      if (enough || count >= Math.min(there.length, step * AT_ONCE)) return answer;
    }
  }

  /** The same for one change, which is only right as a whole. */
  whole = <T>(tx: string, ask: () => T): T => this.along({ tx }, undefined, () => ({ answer: ask(), enough: null }));

  /** Whether some of this change is in the archive. */
  holds = (tx: string) => this.about({ tx }, undefined, 1).length > 0;

  /** The undo that took a change back, where that undo is in the archive itself. */
  undoneBy = (tx: string): string[] => this.db.all("SELECT u.value->>1 AS tx FROM stacks s, json_each(s.undoes) u WHERE s.back IS NULL AND u.value->>0 = ? ORDER BY s.last DESC", tx).map((r) => String(r.tx));

  private put(lines: Line[]) {
    for (const part of packed(lines, (l) => JSON.stringify(l).length))
      if (part.length === 1) this.db.all(`INSERT INTO journal(${COLUMNS.join()}) VALUES(${COLUMNS.map(() => "?").join()})`, ...COLUMNS.map((c) => part[0]![c] ?? null));
      else this.db.all(`INSERT INTO journal(${COLUMNS.join()}) SELECT ${COLUMNS.map((_, i) => `value->>${i}`).join()} FROM json_each(?) ORDER BY key`, JSON.stringify(part.map((l) => COLUMNS.map((c) => l[c] ?? null))));
  }

  // ---- Out of the journal ----

  private get age() {
    const text = this.home.blueprint.archive?.journal;
    return text === undefined ? null : duration(text)!;
  }

  /** When there may be something to do, or null. Asked after every call, so it goes by what was worked out before. */
  nextWake(): number | null {
    const { shelf } = this.home;
    const now = this.home.time().getTime();
    const at = this.stained() ? now : this.age === null ? null : Number(recall(this.db, "stacks_next") ?? 0);
    return at === null || !shelf.places.length ? null : shelf.resting() ? Math.max(at, now + 600_000) : Math.max(at, now);
  }

  /** The next file to write, or null when nothing is old enough yet. Then it is noted when that will be. */
  next(): Load | null {
    const now = this.home.time().getTime();
    const { age } = this;
    if (age === null || Number(recall(this.db, "stacks_next") ?? 0) > now) return null;
    const { from, to } = this.db.all("SELECT (SELECT min(seq) FROM journal) AS 'from', (SELECT max(seq) FROM journal) AS 'to'")[0]!;
    const old = new Date(now - age).toISOString();
    const lines: Line[] = [];
    let size = 0;
    for (let at = Number(from ?? 0); ; at = Number(lines.at(-1)!.seq) + 1) {
      const page = this.db.all(`SELECT ${COLUMNS.join()} FROM journal WHERE seq >= ? AND seq <= ? AND at < ? ORDER BY seq LIMIT 500`, at, Number(to ?? 0) - this.limits.stay, old);
      for (const line of page) {
        lines.push(line);
        size += String(line.before ?? "").length + String(line.after ?? "").length + 300;
        if (lines.length === this.limits.rows || size > STACK_TEXT) return this.load(this.unbroken(lines));
      }
      if (page.length < 500) break;
    }
    // Too few for a file, unless nothing filled it for long.
    const first = this.db.all("SELECT min(at) at FROM (SELECT at FROM journal ORDER BY seq LIMIT 1)")[0]!.at;
    const waited = first === null ? Infinity : Date.parse(String(first)) + age + PATIENCE;
    if (lines.length && waited <= now) return this.load(this.unbroken(lines));
    const full = this.db.all(`SELECT at FROM journal WHERE seq >= ? ORDER BY seq LIMIT 1 OFFSET ${this.limits.rows - 1}`, Number(from ?? 0))[0];
    remember(this.db, "stacks_next", String(Math.max(now + HOUR, Math.min(waited, full ? Date.parse(String(full.at)) + age : now + age))));
    return null;
  }

  /** A change stays in one file, unless it is larger than one, or an import that wrote for a while. */
  private unbroken(lines: Line[]): Line[] {
    const { tx, seq } = lines.at(-1)!;
    if (this.db.all("SELECT tx FROM journal WHERE seq > ? ORDER BY seq LIMIT 1", seq!)[0]?.tx !== tx) return lines;
    const whole = lines.slice(0, lines.findLastIndex((l) => l.tx !== tx) + 1);
    return whole.length ? whole : lines;
  }

  private load = (lines: Line[]): Load => ({ lines, text: textOf(lines, COLUMNS) });

  /** Looks again, because the rule is another one now. */
  replan = () => void this.db.all("DELETE FROM meta WHERE key = 'stacks_next'");

  /** The file is written and was read again. Now the rows go, unless something changed them meanwhile. false: then nothing happened. */
  move(load: Load, file: Written, store: string): boolean {
    return this.db.tx(() => {
      const { lines } = load;
      const [first, last] = [Number(lines[0]!.seq), Number(lines.at(-1)!.seq)];
      const text = textOf(this.db.all(`SELECT ${COLUMNS.join()} FROM journal WHERE seq BETWEEN ? AND ? ORDER BY seq`, first, last), COLUMNS);
      if (text !== load.text) return false;
      const at = this.home.time().toISOString();
      const id = newId("stack", this.home.time().getTime());
      const [txs, collections, actors] = ["tx", "collection", "actor"].map((c) => [...new Set(lines.flatMap((l) => (l[c] === null ? [] : [String(l[c])])))]) as [string[], string[], string[]];
      this.vault.keep(id, file, `journal-${String(lines[0]!.at).slice(0, 10)}-${String(lines.at(-1)!.at).slice(0, 10)}.jsonl.gz`, store, at);
      const marks = filter([...txs, ...lines.flatMap((l) => (l.record ? [String(l.record)] : []))]);
      this.db.all("INSERT INTO stacks(id,file,first,last,since,until,count,hash,collections,actors,undoes,marks) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        id, file.id, first, last, lines[0]!.at!, lines.at(-1)!.at!, lines.length, sha256(text), JSON.stringify(collections), JSON.stringify(actors), JSON.stringify(lines.flatMap((l) => (l.undoes ? [[l.undoes, l.tx]] : []))), marks);
      // Addresses of pages go on leading to their record.
      for (const { collection, field } of namesOf(this.home.blueprint))
        for (const l of lines) {
          if (l.collection !== collection || !l.before) continue;
          const [was, is] = [change(l).before as Data, change(l).after as Data | null];
          if (typeof was[field] !== "string") continue;
          // Every state it was in with this address, because a reader finds it only if they could see one of them. Of long texts the beginning does.
          const short = Object.fromEntries(Object.entries(was).map(([n, v]) => [n, typeof v === "string" && n !== field ? v.slice(0, 200) : v]));
          this.db.all("INSERT OR IGNORE INTO former(seq,collection,record,field,value,left,at,before) VALUES(?,?,?,?,?,?,?,?)", l.seq!, collection, l.record!, field, was[field] as string, Number(was[field] !== is?.[field]), l.at!, JSON.stringify(short));
        }
      this.db.all("DELETE FROM journal WHERE seq BETWEEN ? AND ?", first, last);
      mark(this.db);
      return true;
    });
  }

  // ---- What has to reach the files too ----

  /** A field has another name. The files stay as they are, and whoever reads them hears the new one. */
  rename(collection: string, from: string, to: string) {
    this.db.all("UPDATE stacks SET renames = json_insert(renames, '$[#]', json(?))", JSON.stringify([collection, from, to]));
    this.db.all(`UPDATE former SET before = json_remove(json_set(before,'$.${to}',json(before->'$.${from}')),'$.${from}') WHERE collection = ? AND json_type(before,'$.${from}') IS NOT NULL`, collection);
    this.db.all("UPDATE former SET field = ? WHERE collection = ? AND field = ?", to, collection, from);
  }

  /** Records are erased for good, or some fields of them. From now on no answer has that, and soon neither has the file, also one that only waits to be cleared. */
  without(collection: string, ids: string[], fields?: Data) {
    const list = JSON.stringify(ids);
    this.db.all(`DELETE FROM former WHERE collection = ?1 AND record IN (SELECT value FROM json_each(?2))${fields ? " AND field IN (SELECT key FROM json_each(?3))" : ""}`, collection, list, ...(fields ? [JSON.stringify(fields)] : []));
    if (fields) this.db.all(`UPDATE former SET before = ${stripped("before", fields, "?3")} WHERE collection = ?1 AND record IN (SELECT value FROM json_each(?2)) AND ${hasOne("before", "?3")}`, collection, list, JSON.stringify(fields));
    this.vault.spoil("EXISTS (SELECT 1 FROM json_each(collections) WHERE value = ?)", collection, ids, (row, there) => {
      const { id, renames, erase } = stackOf(row);
      const names = fields && namedBefore(fields, renames.flatMap(([c, from, to]) => (c === collection ? [[from, to]] : [])));
      this.db.all("UPDATE stacks SET erase = ? WHERE id = ?", JSON.stringify([...erase, ...there.map((r) => (names ? [collection, r, names] : [collection, r]))]), id);
    });
  }

  stained = () => this.vault.stained();
  /** What the file says without it. Its old names stay, because the rest of the table goes by them. */
  async cleaned(stack: Stack): Promise<string> {
    const lines = linesOf(await this.vault.text(stack));
    this.blank(stack.erase, lines);
    return textOf(lines, COLUMNS);
  }

  replace = (stack: Stack, text: string, file: Written, store: string) => this.db.tx(() => {
    const old = this.db.all("SELECT name FROM files WHERE id = ?", stack.file)[0];
    this.vault.replace(stack, text, file, String(old?.name ?? "journal.jsonl.gz"), store);
  });

  sweep = (now: Date) => this.vault.sweep(now);
}

/** What both parts of the archive can do: move the next file, and write one anew that has something that was erased. */
interface Part<L extends { text: string }, F> {
  next(): L | null;
  move(load: L, file: Written, store: string): boolean;
  stained(): F | null;
  cleaned(f: F): Promise<string>;
  replace(f: F, text: string, file: Written, store: string): void;
}

/** Moves what is old enough, one file after the other, and rewrites files that have something that was erased. Whoever runs the workspace calls it regularly. */
export async function shelve({ stacks, cold, shelf, time }: { stacks: Stacks; cold: Cold; shelf: Shelf; time: () => Date }, blobs: Blobs | null, budget = 10_000) {
  if (!blobs || shelf.resting() || shelf.unproven === blobs.name) return;
  const until = Date.now() + budget;
  const write = async (text: string) => {
    const body = await pack(text);
    const file = { id: newId("file", time().getTime()), size: body.byteLength };
    // On record before the content, so that what is left of a stop halfway is found and cleared.
    shelf.beginUpload(null, { ...file, name: "journal", type: "application/gzip", partSize: file.size, token: "", store: blobs.name, kind: "new", mark: "" });
    await blobs.put(file.id, body, "application/gzip", file.size);
    const back = await blobs.get(file.id);
    if (!back || (await unpack(back)) !== text) throw new Error("The file store gave back something else than was written");
    return file;
  };
  const clean = async <L extends { text: string }, F>(part: Part<L, F>) => {
    const stained = part.stained();
    if (!stained) return false;
    const text = await part.cleaned(stained);
    part.replace(stained, text, await write(text), blobs.name);
    return true;
  };
  const move = async <L extends { text: string }, F>(part: Part<L, F>) => {
    const load = part.next();
    if (!load) return false;
    const file = await write(load.text);
    if (part.move(load, file, blobs.name)) return true;
    await blobs.delete(file.id);
    shelf.endUpload(file.id);
    return true;
  };
  const bring = async () => {
    const unwanted = cold.unwanted();
    if (unwanted) await cold.bring(unwanted);
    return !!unwanted;
  };
  try {
    do {
      if (!((await clean(stacks)) || (await clean(cold)) || (await bring()) || (await move(cold)) || (await move(stacks)))) break;
    } while (Date.now() < until);
  } catch (e) {
    console.error(e);
    shelf.rest(e instanceof Error ? e.message : String(e));
  }
}
