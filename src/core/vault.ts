import type { Core } from "./core.ts";
import { fail } from "../common/errors.ts";
import { sha256 } from "../common/ids.ts";
import { type Db, recall, remember, type SqlRow, type SqlValue } from "../sql/sql.ts";
import type { Content } from "./store.ts";
import { DAY } from "../common/time.ts";
import type { Data } from "../common/types.ts";
import { ARCHIVED, MOVED } from "../version.ts";

/**
 * The files of the archive: what is the same whether old rows of the journal are in them (stacks.ts) or records that are done with (cold.ts). How a file is
 * written and read, which ids may be in it, how it is put on record, written anew without what was erased, and cleared. What is in it, and whom that concerns,
 * those two know.
 */

/** A row of something that is in a file. Each is one line there, the values in the order of the columns. */
export type Line = SqlRow;
/** What the table of either says of a file. */
export interface Kept {
  id: string;
  file: string;
  hash: string;
  /** What was erased for good and the file still has. */
  erase: unknown[];
}
/** A file that was written just now. */
export interface Written { id: string; size: number }

/** After a file has no use any more it stays this long, because the database may go back to when it had, or forth again. */
const HOLD = 31 * DAY;

// ---- What may be in a file ----

const PROBES = 7;
const hashes = (key: string): [number, number] => {
  let [a, b] = [0x811c9dc5, 0x9747b28c];
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15);
  }
  a = Math.imul(a ^ (a >>> 15), 0x85ebca6b);
  return [(a ^ (a >>> 13)) >>> 0, (b | 1) >>> 0];
};
/** One bit in ten for each key. It says no for certain, and yes wrongly for one in a hundred. */
export function filter(keys: Iterable<string>): string {
  const all = [...new Set(keys)];
  const bytes = Buffer.alloc(Math.max(8, Math.ceil((all.length * 10) / 8)));
  for (const key of all) {
    const [a, b] = hashes(key);
    for (let i = 0; i < PROBES; i++) {
      const bit = (a + i * b) % (bytes.length * 8);
      bytes[bit >> 3]! |= 1 << (bit & 7);
    }
  }
  return bytes.toString("base64");
}
export function mayHold(marks: Uint8Array, key: string): boolean {
  const [a, b] = hashes(key);
  for (let i = 0; i < PROBES; i++) {
    const bit = (a + i * b) % (marks.length * 8);
    if (!(marks[bit >> 3]! & (1 << (bit & 7)))) return false;
  }
  return true;
}

// ---- What a file says ----

async function through(body: Content, how: GenericTransformStream): Promise<Uint8Array> {
  const stream = body instanceof ReadableStream ? body : new Response(body as BodyInit).body!;
  return new Uint8Array(await new Response(stream.pipeThrough(how as ReadableWritablePair)).arrayBuffer());
}
type GenericTransformStream = { readable: ReadableStream; writable: WritableStream };
export const pack = (text: string) => through(new TextEncoder().encode(text), new CompressionStream("gzip"));
export const unpack = async (body: Content) => new TextDecoder().decode(await through(body, new DecompressionStream("gzip")));

export const textOf = (lines: Line[], columns: readonly string[]) => lines.map((l) => JSON.stringify(columns.map((c) => l[c] ?? null))).join("\n");
/** The lines of a file one by one. With a word, those without it are passed over unread, which is most of them. */
export function* linesIn(text: string, columns: readonly string[], word?: string): Generator<Line> {
  for (let from = 0; from < text.length; ) {
    const end = text.indexOf("\n", from);
    const line = text.slice(from, end < 0 ? text.length : end);
    from = end < 0 ? text.length : end + 1;
    if (word === undefined || line.includes(word)) yield Object.fromEntries((JSON.parse(line) as SqlValue[]).map((v, i) => [columns[i]!, v]));
  }
}
/** Fields go by the names they have now. */
export const renameIn = (data: Data, renames: [from: string, to: string][]) => { for (const [from, to] of renames) if (Object.hasOwn(data, from)) (data[to] = data[from]), delete data[from]; };

// ---- The files of one table ----

/** What this needs of the workspace. */
type Home = Pick<Core, "db" | "shelf" | "time" | "wake">;

export class Vault<F extends Kept> {
  private readonly home: Home;
  private readonly table: "stacks" | "cold";
  private readonly of: (row: SqlRow) => F;
  constructor(home: Home, table: "stacks" | "cold", of: (row: SqlRow) => F) {
    this.home = home;
    this.table = table;
    this.of = of;
  }
  private get db() {
    return this.home.db;
  }

  private bytes = async (f: F) => new Uint8Array(await new Response((await this.home.shelf.content(this.home.shelf.info(f.file))) as BodyInit).arrayBuffer());
  private async checked(f: F, body: Uint8Array): Promise<string> {
    const text = await unpack(body);
    return sha256(text) === f.hash ? text : fail("internal", `The archive file ${f.file} is damaged`);
  }
  text = async (f: F) => this.checked(f, await this.bytes(f));
  /** What several say. They arrive together, but are unpacked one after the other, because all of them would not fit into memory. */
  async each(files: F[], hand: (f: F, text: string) => void) {
    const bodies = await Promise.all(files.map(this.bytes));
    for (const [i, f] of files.entries()) hand(f, await this.checked(f, bodies[i]!));
  }

  /** Puts a file on record. The link keeps it from being cleared as unused. */
  keep(id: string, file: Written, name: string, store: string, at: string) {
    this.db.all("INSERT INTO files(id,name,type,size,by,at,store,used) VALUES(?,?,'application/gzip',?,'system',?,?,1)", file.id, name, file.size, at, store);
    link(this.db, id, file.id);
    this.home.shelf.endUpload(file.id);
  }
  private drop(file: string) {
    this.db.all("DELETE FROM links WHERE file = ?", file);
    this.db.all("UPDATE files SET gone = 1 WHERE id = ?", file);
  }

  /** Words of these records are erased. Goes to what the table says of each file that may have some of them, and has the files written anew soon. */
  spoil(where: string, collection: string, ids: string[], note: (row: SqlRow, there: string[]) => void) {
    let found = false;
    for (const row of this.db.all(`SELECT * FROM ${this.table} WHERE ${where}`, collection)) {
      const marks = Buffer.from(String(row.marks), "base64");
      const there = ids.filter((id) => mayHold(marks, id));
      if (there.length) note(row, there), (found = true);
    }
    if (found) this.home.wake();
  }
  /** The next file that still has something that was erased. */
  stained(): F | null {
    const row = this.db.all(`SELECT * FROM ${this.table} WHERE erase != '[]' LIMIT 1`)[0];
    return row ? this.of(row) : null;
  }
  /** Another file stands for this one now, and the old one goes. */
  replace(f: F, text: string, file: Written, name: string, store: string) {
    this.drop(f.file);
    this.keep(f.id, file, name, store, this.home.time().toISOString());
    // Something else may have been erased meanwhile.
    const left = (JSON.parse(String(this.db.all(`SELECT erase FROM ${this.table} WHERE id = ?`, f.id)[0]!.erase)) as unknown[]).slice(f.erase.length);
    this.db.all(`UPDATE ${this.table} SET file = ?, hash = ?, erase = ? WHERE id = ?`, file.id, sha256(text), JSON.stringify(left), f.id);
  }

  /** Files without use, once nobody can go back to when they had one. */
  sweep(now: Date) {
    for (const { id, file } of this.db.all(`SELECT id, file FROM ${this.table} WHERE back < ? LIMIT 50`, new Date(now.getTime() - HOLD).toISOString())) {
      this.db.all(`DELETE FROM ${this.table} WHERE id = ?`, id!);
      this.drop(String(file));
    }
  }
}

const link = (db: Db, id: string, file: string) => db.all("INSERT INTO links(collection,record,field,file) VALUES('',?,'~archive',?)", id, file);
/** The archive needs this file. Whoever deletes files has to leave it. */
export const inArchive = (db: Db, file: string) => db.all("SELECT 1 FROM links WHERE file = ? AND collection = '' AND field = '~archive'", file).length > 0;

/** From here on only an engine that knows the archive, or that records can be in it, may open this workspace. */
export const mark = (db: Db, format: typeof ARCHIVED | typeof MOVED = ARCHIVED) => remember(db, "format", String(Math.max(format, Number(recall(db, "format") ?? 0))));

/**
 * The database went back in time, the store did not. What files written since hold is in the journal again, so they only wait. One that was
 * written anew because something was erased takes the place of the old one, which is gone.
 */
export function filesAfter(db: Db, now: SqlRow[], at: string, name: "stacks" | "cold") {
  for (const row of now) {
    if (db.all(`SELECT 1 FROM ${name} WHERE id = ?`, row.id!).length) {
      // What the file has for smallest and largest may be a word of what was erased.
      if (name === "cold") db.all("UPDATE cold SET ranges = CASE WHEN renames = ? THEN ? ELSE '{}' END WHERE id = ? AND ranges != ?", row.renames!, row.ranges!, row.id!, row.ranges!);
      db.all(`UPDATE ${name} SET file = ?, hash = ?, erase = ? WHERE id = ?`, row.file!, row.hash!, row.erase!, row.id!);
    } else {
      const names = Object.keys(row);
      db.all(`INSERT INTO ${name}(${names.join()}) VALUES(${names.map(() => "?").join()})`, ...names.map((n) => (n === "back" ? row.back ?? at : row[n]!)));
    }
    db.all("DELETE FROM links WHERE collection = '' AND record = ? AND field = '~archive'", row.id!);
    link(db, String(row.id), String(row.file));
  }
  db.all("DELETE FROM meta WHERE key = 'stacks_next' OR key LIKE 'cold!_%' ESCAPE '!'");
  if (now.length) mark(db, name === "cold" ? MOVED : ARCHIVED);
}
